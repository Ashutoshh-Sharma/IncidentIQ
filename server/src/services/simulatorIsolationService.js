const { Event } = require('../models');

const LEGACY_SIMULATOR_EVENT_MARKERS = [
  { source: 'simulator' },
  { 'attributes.simulated': true },
  { 'attributes.simulationRunId': { $exists: true, $nin: [null, ''] } }
];

function buildLegacySimulatorEventFilter() {
  return {
    $and: [
      {
        $or: [{ simulationRunId: null }, { simulationRunId: { $exists: false } }]
      },
      { $or: LEGACY_SIMULATOR_EVENT_MARKERS }
    ]
  };
}

function buildNonSimulatorEventScopeFilter() {
  return {
    $and: [
      {
        $or: [{ simulationRunId: null }, { simulationRunId: { $exists: false } }]
      },
      { $nor: LEGACY_SIMULATOR_EVENT_MARKERS }
    ]
  };
}

async function findLegacySimulatorIncidentIds(environment, incidentIds) {
  const incidentFilter = { $ne: null };
  if (incidentIds && incidentIds.length > 0) {
    incidentFilter.$in = incidentIds;
  }

  return Event.distinct('incidentId', {
    environment,
    incidentId: incidentFilter,
    ...buildLegacySimulatorEventFilter()
  });
}

async function filterLegacySimulatorIncidents(incidents, environment, simulationRunId) {
  if (simulationRunId || incidents.length === 0) {
    return incidents;
  }

  const candidateIds = incidents.map((incident) =>
    incident && incident._id ? incident._id : incident
  );
  const legacyIds = await findLegacySimulatorIncidentIds(environment, candidateIds);
  const legacyIdSet = new Set(legacyIds.map((id) => String(id)));

  return incidents.filter((incident) => {
    const id = incident && incident._id ? incident._id : incident;
    return !legacyIdSet.has(String(id));
  });
}

async function incidentHasLegacySimulatorEvent(incidentId) {
  return Boolean(
    await Event.exists({
      incidentId,
      ...buildLegacySimulatorEventFilter()
    })
  );
}

module.exports = {
  buildLegacySimulatorEventFilter,
  buildNonSimulatorEventScopeFilter,
  findLegacySimulatorIncidentIds,
  filterLegacySimulatorIncidents,
  incidentHasLegacySimulatorEvent
};
