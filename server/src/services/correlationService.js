const { Event, Incident } = require('../models');
const { getDirectNeighbors } = require('../config/topology');
const {
  buildNonSimulatorEventScopeFilter,
  filterLegacySimulatorIncidents,
  incidentHasLegacySimulatorEvent
} = require('./simulatorIsolationService');

const ACTIVE_INCIDENT_STATUSES = ['open', 'investigating', 'mitigated'];

const DEDUP_WINDOW_MS = 2 * 60 * 1000;
const KEY_MATCH_WINDOW_MS = 30 * 60 * 1000;
const SERVICE_WINDOW_MS = 10 * 60 * 1000;
const RETROACTIVE_TRIGGER_WINDOW_MS = 15 * 60 * 1000;

const COLLAPSIBLE_CATEGORIES = new Set(['error', 'metric_anomaly']);
const FAILURE_QUALIFYING_CATEGORIES = new Set([
  'error',
  'metric_anomaly',
  'dependency',
  'infra'
]);
const FAILURE_QUALIFYING_SEVERITIES = new Set(['medium', 'high', 'critical']);

const STATUS_PRIORITY = {
  investigating: 3,
  open: 2,
  mitigated: 1
};

const INCIDENT_SEVERITY_RANK = {
  sev1: 4,
  sev2: 3,
  sev3: 2,
  sev4: 1
};

const EVENT_TO_INCIDENT_SEVERITY = {
  critical: 'sev1',
  high: 'sev2',
  medium: 'sev3',
  low: 'sev4',
  info: 'sev4'
};

const LOWER_SEVERITIES_FOR = {
  sev1: ['sev2', 'sev3', 'sev4'],
  sev2: ['sev3', 'sev4'],
  sev3: ['sev4'],
  sev4: []
};

function mapEventSeverityToIncidentSeverity(eventSeverity) {
  return EVENT_TO_INCIDENT_SEVERITY[eventSeverity] || 'sev4';
}

function isFailureQualifyingEvent(normalized) {
  return (
    FAILURE_QUALIFYING_SEVERITIES.has(normalized.severity) ||
    FAILURE_QUALIFYING_CATEGORIES.has(normalized.category)
  );
}

function getCorrelationTokens(normalized) {
  return [normalized.namespacedTraceId, normalized.namespacedCorrelationKey].filter(Boolean);
}

/**
 * Partition correlation queries by simulationRunId:
 * - Simulated events match only their exact simulationRunId.
 * - Genuine non-simulator events (null) match only incidents/events with null or missing simulationRunId.
 */
function buildSimulationScopeFilter(simulationRunId) {
  if (simulationRunId) {
    return { simulationRunId };
  }
  return {
    $or: [{ simulationRunId: null }, { simulationRunId: { $exists: false } }]
  };
}

function buildEventSimulationScopeFilter(simulationRunId) {
  if (simulationRunId) {
    return { simulationRunId };
  }
  return buildNonSimulatorEventScopeFilter();
}

/**
 * Total-order deterministic winner comparator when multiple active incidents match in a tier.
 * Never merges competing incidents.
 */
function compareCandidateIncidents(a, b, occurredAtMs, isTier1 = false) {
  if (isTier1) {
    const aTrace = a.matchedByTraceId ? 1 : 0;
    const bTrace = b.matchedByTraceId ? 1 : 0;
    if (aTrace !== bTrace) return bTrace - aTrace;
  }

  const aDelta = Math.abs(occurredAtMs - new Date(a.lastEventAt).getTime());
  const bDelta = Math.abs(occurredAtMs - new Date(b.lastEventAt).getTime());
  if (aDelta !== bDelta) return aDelta - bDelta;

  const aStatus = STATUS_PRIORITY[a.status] || 0;
  const bStatus = STATUS_PRIORITY[b.status] || 0;
  if (aStatus !== bStatus) return bStatus - aStatus;

  const aSev = INCIDENT_SEVERITY_RANK[a.severity] || 0;
  const bSev = INCIDENT_SEVERITY_RANK[b.severity] || 0;
  if (aSev !== bSev) return bSev - aSev;

  const aLast = new Date(a.lastEventAt).getTime();
  const bLast = new Date(b.lastEventAt).getTime();
  if (aLast !== bLast) return bLast - aLast;

  return String(a._id).localeCompare(String(b._id));
}

function selectWinningIncident(candidates, occurredAt, isTier1 = false) {
  if (!candidates || candidates.length === 0) return null;
  const occurredAtMs = occurredAt.getTime();
  const sorted = [...candidates].sort((a, b) =>
    compareCandidateIncidents(a, b, occurredAtMs, isTier1)
  );
  return sorted[0];
}

/**
 * Escalate incident severity atomically if the incoming event maps to a higher severity.
 * Never auto-downgrades severity.
 */
async function escalateIncidentSeverityIfNeeded(incidentId, eventSeverity) {
  const mappedSeverity = mapEventSeverityToIncidentSeverity(eventSeverity);
  const lowerSeverities = LOWER_SEVERITIES_FOR[mappedSeverity] || [];
  if (lowerSeverities.length === 0) return;

  await Incident.updateOne(
    { _id: incidentId, severity: { $in: lowerSeverities } },
    { $set: { severity: mappedSeverity } }
  );
}

/**
 * Tier 0: Check for an active incident event with identical fingerprint within ±2 minutes.
 * Only applies to error and metric_anomaly categories.
 */
async function attemptRepeatNoiseDeduplication(normalized, explicitIncidentId = null) {
  if (!COLLAPSIBLE_CATEGORIES.has(normalized.category)) {
    return null;
  }

  const windowStart = new Date(normalized.occurredAt.getTime() - DEDUP_WINDOW_MS);
  const windowEnd = new Date(normalized.occurredAt.getTime() + DEDUP_WINDOW_MS);
  const simScope = buildSimulationScopeFilter(normalized.simulationRunId);
  const eventScope = buildEventSimulationScopeFilter(normalized.simulationRunId);

  let targetIncident = null;

  if (explicitIncidentId) {
    if (
      !normalized.simulationRunId &&
      (await incidentHasLegacySimulatorEvent(explicitIncidentId))
    ) {
      return null;
    }
    targetIncident = await Incident.findOne({
      _id: explicitIncidentId,
      status: { $in: ACTIVE_INCIDENT_STATUSES },
      ...simScope
    }).lean();
    if (!targetIncident) return null;
  } else {
    const matchingEvents = await Event.find({
      environment: normalized.environment,
      fingerprint: normalized.fingerprint,
      category: normalized.category,
      incidentId: { $ne: null },
      lastSeenAt: { $gte: windowStart, $lte: windowEnd },
      ...eventScope
    })
      .select('incidentId')
      .lean();

    if (matchingEvents.length === 0) return null;

    const candidateIncidentIds = [
      ...new Set(matchingEvents.map((e) => String(e.incidentId)))
    ];
    if (candidateIncidentIds.length === 0) return null;
    const eligibleIncidentIds = await filterLegacySimulatorIncidents(
      candidateIncidentIds,
      normalized.environment,
      normalized.simulationRunId
    );
    if (eligibleIncidentIds.length === 0) return null;
    const activeIncidents = await Incident.find({
      _id: { $in: eligibleIncidentIds },
      environment: normalized.environment,
      status: { $in: ACTIVE_INCIDENT_STATUSES },
      ...simScope
    }).lean();

    targetIncident = selectWinningIncident(activeIncidents, normalized.occurredAt, false);
    if (!targetIncident) return null;
  }

  const deduplicatedEvent = await Event.findOneAndUpdate(
    {
      incidentId: targetIncident._id,
      fingerprint: normalized.fingerprint,
      category: normalized.category,
      lastSeenAt: { $gte: windowStart, $lte: windowEnd },
      ...eventScope
    },
    {
      $inc: { occurrenceCount: 1 },
      $max: { lastSeenAt: normalized.occurredAt }
    },
    {
      returnDocument: 'after',
      sort: { lastSeenAt: -1 }
    }
  ).lean();

  if (!deduplicatedEvent) {
    return null;
  }

  await escalateIncidentSeverityIfNeeded(targetIncident._id, normalized.severity);

  const tokens = getCorrelationTokens(normalized);
  const incidentUpdate = {
    $inc: { eventCount: 1 },
    $min: { startedAt: normalized.occurredAt },
    $max: { lastEventAt: normalized.occurredAt }
  };
  if (tokens.length > 0) {
    incidentUpdate.$addToSet = { correlationKeys: { $each: tokens } };
  }

  const updatedIncident = await Incident.findByIdAndUpdate(targetIncident._id, incidentUpdate, {
    returnDocument: 'after'
  }).lean();

  return {
    event: deduplicatedEvent,
    incident: updatedIncident,
    reason:
      'Tier 0 repeat-noise deduplication: collapsed matching fingerprint within 2-minute window'
  };
}

/**
 * Evaluate Tiers 1 -> 2 -> 3 strictly in priority order against active incidents
 * in the same environment. Resolved incidents are never eligible.
 */
async function findMatchingActiveIncident(normalized) {
  const occurredAt = normalized.occurredAt;
  const tokens = getCorrelationTokens(normalized);
  const simScope = buildSimulationScopeFilter(normalized.simulationRunId);

  // Tier 1: Namespaced traceId or correlationKey within ±30 minutes of lastEventAt
  if (tokens.length > 0) {
    const tier1Start = new Date(occurredAt.getTime() - KEY_MATCH_WINDOW_MS);
    const tier1End = new Date(occurredAt.getTime() + KEY_MATCH_WINDOW_MS);

    const tier1Candidates = await Incident.find({
      environment: normalized.environment,
      status: { $in: ACTIVE_INCIDENT_STATUSES },
      correlationKeys: { $in: tokens },
      lastEventAt: { $gte: tier1Start, $lte: tier1End },
      ...simScope
    }).lean();
    const eligibleTier1Candidates = await filterLegacySimulatorIncidents(
      tier1Candidates,
      normalized.environment,
      normalized.simulationRunId
    );

    if (eligibleTier1Candidates.length > 0) {
      const annotated = eligibleTier1Candidates.map((c) => ({
        ...c,
        matchedByTraceId: Boolean(
          normalized.namespacedTraceId &&
            Array.isArray(c.correlationKeys) &&
            c.correlationKeys.includes(normalized.namespacedTraceId)
        )
      }));
      const winner = selectWinningIncident(annotated, occurredAt, true);
      const deltaSec = Math.round(
        Math.abs(occurredAt.getTime() - new Date(winner.lastEventAt).getTime()) / 1000
      );
      const signalLabel = winner.matchedByTraceId ? 'namespacedTraceId' : 'namespacedCorrelationKey';
      return {
        tier: 1,
        incident: winner,
        candidateCount: eligibleTier1Candidates.length,
        reason: `Tier 1 ${signalLabel} match (delta ${deltaSec}s; 1 of ${eligibleTier1Candidates.length} active candidates)`
      };
    }
  }

  const windowStartBound = new Date(occurredAt.getTime() + SERVICE_WINDOW_MS);
  const windowEndBound = new Date(occurredAt.getTime() - SERVICE_WINDOW_MS);

  // Tier 2: Same service within [startedAt - 10m, lastEventAt + 10m]
  const tier2Candidates = await Incident.find({
    environment: normalized.environment,
    status: { $in: ACTIVE_INCIDENT_STATUSES },
    affectedServices: normalized.service,
    startedAt: { $lte: windowStartBound },
    lastEventAt: { $gte: windowEndBound },
    ...simScope
  }).lean();
  const eligibleTier2Candidates = await filterLegacySimulatorIncidents(
    tier2Candidates,
    normalized.environment,
    normalized.simulationRunId
  );

  if (eligibleTier2Candidates.length > 0) {
    const winner = selectWinningIncident(eligibleTier2Candidates, occurredAt, false);
    const deltaSec = Math.round(
      Math.abs(occurredAt.getTime() - new Date(winner.lastEventAt).getTime()) / 1000
    );
    return {
      tier: 2,
      incident: winner,
      candidateCount: eligibleTier2Candidates.length,
      reason: `Tier 2 same-service temporal match on ${normalized.service} (delta ${deltaSec}s; 1 of ${eligibleTier2Candidates.length} active candidates)`
    };
  }

  // Tier 3: Direct upstream/downstream topology neighbor within [startedAt - 10m, lastEventAt + 10m]
  const neighbors = getDirectNeighbors(normalized.service);
  if (neighbors.length > 0) {
    const tier3Candidates = await Incident.find({
      environment: normalized.environment,
      status: { $in: ACTIVE_INCIDENT_STATUSES },
      affectedServices: { $in: neighbors },
      startedAt: { $lte: windowStartBound },
      lastEventAt: { $gte: windowEndBound },
      ...simScope
    }).lean();
    const eligibleTier3Candidates = await filterLegacySimulatorIncidents(
      tier3Candidates,
      normalized.environment,
      normalized.simulationRunId
    );

    if (eligibleTier3Candidates.length > 0) {
      const winner = selectWinningIncident(eligibleTier3Candidates, occurredAt, false);
      const matchedNeighbors = neighbors.filter((n) =>
        (winner.affectedServices || []).includes(n)
      );
      const deltaSec = Math.round(
        Math.abs(occurredAt.getTime() - new Date(winner.lastEventAt).getTime()) / 1000
      );
      return {
        tier: 3,
        incident: winner,
        candidateCount: eligibleTier3Candidates.length,
        reason: `Tier 3 topology cascade match (${normalized.service} <-> ${matchedNeighbors.join(',')}; delta ${deltaSec}s; 1 of ${eligibleTier3Candidates.length} active candidates)`
      };
    }
  }

  return null;
}

/**
 * Update an existing active incident's aggregates after attaching a new Event.
 */
async function updateIncidentForAttachedEvent(incidentId, normalized) {
  await escalateIncidentSeverityIfNeeded(incidentId, normalized.severity);

  const tokens = getCorrelationTokens(normalized);
  const addToSet = { affectedServices: normalized.service };
  if (tokens.length > 0) {
    addToSet.correlationKeys = { $each: tokens };
  }

  return Incident.findByIdAndUpdate(
    incidentId,
    {
      $inc: { uniqueEventCount: 1, eventCount: 1 },
      $min: { startedAt: normalized.occurredAt },
      $max: { lastEventAt: normalized.occurredAt },
      $addToSet: addToSet
    },
    { returnDocument: 'after' }
  ).lean();
}

/**
 * Atomically claim unattached trigger_candidate events (deploy, config_change) from the
 * preceding 15 minutes on the same service or direct topology neighbors, and recompute
 * the new incident's aggregates across all linked events.
 */
async function retroactivelyLinkTriggerEvents(newIncident, triggerAnchorEvent) {
  const windowStart = new Date(
    triggerAnchorEvent.occurredAt.getTime() - RETROACTIVE_TRIGGER_WINDOW_MS
  );
  const relatedServices = [
    triggerAnchorEvent.service,
    ...getDirectNeighbors(triggerAnchorEvent.service)
  ];
  const simScope = buildEventSimulationScopeFilter(triggerAnchorEvent.simulationRunId || null);

  const candidateTriggers = await Event.find({
    incidentId: null,
    environment: triggerAnchorEvent.environment,
    category: { $in: ['deploy', 'config_change'] },
    service: { $in: relatedServices },
    occurredAt: { $gte: windowStart, $lte: triggerAnchorEvent.occurredAt },
    ...simScope
  })
    .select('_id')
    .lean();

  if (candidateTriggers.length === 0) {
    return { incident: newIncident, linkedCount: 0 };
  }

  const candidateIds = candidateTriggers.map((c) => c._id);

  // Atomic claim: only documents still having incidentId: null can be claimed
  const claimResult = await Event.updateMany(
    { _id: { $in: candidateIds }, incidentId: null, ...simScope },
    {
      $set: {
        incidentId: newIncident._id,
        correlationReason:
          'Retroactively linked preceding trigger_candidate within 15m of incident creation'
      }
    }
  );

  if (!claimResult.modifiedCount) {
    return { incident: newIncident, linkedCount: 0 };
  }

  // Re-query all events owned by this incident to compute exact aggregates
  const linkedEvents = await Event.find({ incidentId: newIncident._id }).lean();

  let startedAt = linkedEvents[0].occurredAt;
  let lastEventAt = linkedEvents[0].occurredAt;
  const serviceSet = new Set();
  const keySet = new Set();
  let eventCount = 0;

  for (const evt of linkedEvents) {
    if (evt.occurredAt < startedAt) startedAt = evt.occurredAt;
    if (evt.occurredAt > lastEventAt) lastEventAt = evt.occurredAt;
    serviceSet.add(evt.service);
    if (evt.namespacedTraceId) keySet.add(evt.namespacedTraceId);
    if (evt.namespacedCorrelationKey) keySet.add(evt.namespacedCorrelationKey);
    eventCount += evt.occurrenceCount || 1;
  }

  const updatedIncident = await Incident.findByIdAndUpdate(
    newIncident._id,
    {
      $set: {
        startedAt,
        lastEventAt,
        affectedServices: Array.from(serviceSet),
        correlationKeys: Array.from(keySet),
        uniqueEventCount: linkedEvents.length,
        eventCount
      }
    },
    { returnDocument: 'after' }
  ).lean();

  return {
    incident: updatedIncident,
    linkedCount: claimResult.modifiedCount
  };
}

function buildIncidentTitle(normalized) {
  const raw = `${normalized.service}: ${normalized.eventType}`;
  return raw.slice(0, 160);
}

module.exports = {
  ACTIVE_INCIDENT_STATUSES,
  DEDUP_WINDOW_MS,
  KEY_MATCH_WINDOW_MS,
  SERVICE_WINDOW_MS,
  RETROACTIVE_TRIGGER_WINDOW_MS,
  COLLAPSIBLE_CATEGORIES,
  mapEventSeverityToIncidentSeverity,
  isFailureQualifyingEvent,
  getCorrelationTokens,
  buildSimulationScopeFilter,
  compareCandidateIncidents,
  selectWinningIncident,
  attemptRepeatNoiseDeduplication,
  findMatchingActiveIncident,
  updateIncidentForAttachedEvent,
  retroactivelyLinkTriggerEvents,
  buildIncidentTitle
};
