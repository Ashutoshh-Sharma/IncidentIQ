const { Event, Incident } = require('../models');
const { AppError, formatZodIssues } = require('../middleware/errorHandler');
const { rawEventInputSchema } = require('../validators/eventValidator');
const { normalizeEvent } = require('./eventNormalizer');
const { incidentHasLegacySimulatorEvent } = require('./simulatorIsolationService');
const {
  ACTIVE_INCIDENT_STATUSES,
  DEDUP_WINDOW_MS,
  COLLAPSIBLE_CATEGORIES,
  mapEventSeverityToIncidentSeverity,
  isFailureQualifyingEvent,
  getCorrelationTokens,
  attemptRepeatNoiseDeduplication,
  findMatchingActiveIncident,
  updateIncidentForAttachedEvent,
  retroactivelyLinkTriggerEvents,
  buildIncidentTitle
} = require('./correlationService');
const { reanalyzeIncident } = require('./incidentService');

/**
 * Resolve an explicitly provided incidentId and ensure it is active (not resolved).
 */
async function resolveExplicitActiveIncident(incidentId, simulationRunId = null) {
  if (!incidentId) return null;
  const incident = await Incident.findById(incidentId).lean();
  if (!incident) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', `Incident ${incidentId} not found`);
  }
  if (!ACTIVE_INCIDENT_STATUSES.includes(incident.status)) {
    throw new AppError(
      409,
      'INVALID_STATE_TRANSITION',
      `Cannot attach events to ${incident.status} incident ${incidentId}`
    );
  }
  const incidentRunId = incident.simulationRunId || null;
  const eventRunId = simulationRunId || null;
  const hasLegacySimulatorEvent =
    !eventRunId &&
    !incidentRunId &&
    (await incidentHasLegacySimulatorEvent(incident._id));
  if (incidentRunId !== eventRunId || hasLegacySimulatorEvent) {
    throw new AppError(
      409,
      'INVALID_STATE_TRANSITION',
      eventRunId
        ? `Simulated event (${eventRunId}) cannot attach to incident ${incidentId}`
        : `Non-simulator event cannot attach to simulated incident ${incidentId}`
    );
  }
  return incident;
}

/**
 * Handle E11000 duplicate key fallback safely when concurrent requests share (source, externalEventId).
 */
async function handleIdempotentDuplicateFallback(err, normalized, createdIncidentId = null) {
  if (!(err && err.code === 11000 && normalized.externalEventId)) {
    throw err;
  }

  if (createdIncidentId) {
    await Incident.deleteOne({ _id: createdIncidentId });
  }

  const existing = await Event.findOne({
    source: normalized.source,
    externalEventId: normalized.externalEventId
  }).lean();

  if (!existing) {
    throw err;
  }

  const linkedIncident = existing.incidentId
    ? await Incident.findById(existing.incidentId).lean()
    : null;

  return {
    httpStatus: 200,
    status: 'idempotent_replay',
    event: existing,
    incident: linkedIncident,
    correlationDecision: {
      action: 'idempotent_replay',
      tier: null,
      deduplicated: false,
      idempotentReplay: true,
      retroactivelyLinkedCount: 0,
      reason: 'Concurrent duplicate request resolved via (source, externalEventId) unique index'
    }
  };
}

/**
 * Ingest a single validated raw event:
 * 1. Normalize fields, fingerprint, causalRole, and namespaced keys
 * 2. Check (source, externalEventId) idempotency
 * 3. Run Tier 0 repeat-noise deduplication (2-minute window on active incidents)
 * 4. Run Tiers 1 -> 2 -> 3 deterministic correlation
 * 5. Fallback to unattached baseline event (incidentId: null) or new Incident + atomic retroactive linking
 */
async function ingestSingleEvent(validatedInput, rawInput = validatedInput, options = {}) {
  const { skipRootCauseAnalysis = false } = options;
  const normalized = normalizeEvent(validatedInput, rawInput);
  const explicitIncident = await resolveExplicitActiveIncident(
    normalized.incidentId,
    normalized.simulationRunId
  );

  // 1. Idempotency check on (source, externalEventId)
  if (normalized.externalEventId) {
    const existing = await Event.findOne({
      source: normalized.source,
      externalEventId: normalized.externalEventId
    }).lean();

    if (existing) {
      const linkedIncident = existing.incidentId
        ? await Incident.findById(existing.incidentId).lean()
        : null;
      return {
        httpStatus: 200,
        status: 'idempotent_replay',
        event: existing,
        incident: linkedIncident,
        correlationDecision: {
          action: 'idempotent_replay',
          tier: null,
          deduplicated: false,
          idempotentReplay: true,
          retroactivelyLinkedCount: 0,
          reason: 'Matched existing event by (source, externalEventId)'
        }
      };
    }
  }

  // 2. Tier 0: Repeat-noise deduplication within 2-minute window on active incidents
  const dedupOutcome = await attemptRepeatNoiseDeduplication(
    normalized,
    explicitIncident ? explicitIncident._id : null
  );
  if (dedupOutcome) {
    return {
      httpStatus: 200,
      status: 'deduplicated',
      event: dedupOutcome.event,
      incident: dedupOutcome.incident,
      correlationDecision: {
        action: 'deduplicated',
        tier: 0,
        deduplicated: true,
        idempotentReplay: false,
        retroactivelyLinkedCount: 0,
        reason: dedupOutcome.reason
      }
    };
  }

  // 3. Explicit incidentId path (used when caller/test attaches directly to an active incident)
  if (explicitIncident) {
    const correlationReason = 'Attached to specified active incident';
    let created;
    try {
      created = await Event.create({
        ...normalized,
        incidentId: explicitIncident._id,
        correlationReason
      });
    } catch (err) {
      return handleIdempotentDuplicateFallback(err, normalized);
    }

    let updatedIncident = await updateIncidentForAttachedEvent(explicitIncident._id, normalized);
    if (!skipRootCauseAnalysis) {
      updatedIncident = await reanalyzeIncident(explicitIncident._id);
    }

    return {
      httpStatus: 201,
      status: 'created',
      event: created.toObject(),
      incident: updatedIncident,
      correlationDecision: {
        action: 'attached',
        tier: null,
        deduplicated: false,
        idempotentReplay: false,
        retroactivelyLinkedCount: 0,
        reason: correlationReason
      }
    };
  }

  // 4. Deterministic Tiers 1 -> 2 -> 3 correlation against active incidents in same environment
  const match = await findMatchingActiveIncident(normalized);
  if (match) {
    let created;
    try {
      created = await Event.create({
        ...normalized,
        incidentId: match.incident._id,
        correlationReason: match.reason
      });
    } catch (err) {
      return handleIdempotentDuplicateFallback(err, normalized);
    }

    let updatedIncident = await updateIncidentForAttachedEvent(match.incident._id, normalized);
    if (!skipRootCauseAnalysis) {
      updatedIncident = await reanalyzeIncident(match.incident._id);
    }

    return {
      httpStatus: 201,
      status: 'created',
      event: created.toObject(),
      incident: updatedIncident,
      correlationDecision: {
        action: 'correlated',
        tier: match.tier,
        candidateCount: match.candidateCount,
        deduplicated: false,
        idempotentReplay: false,
        retroactivelyLinkedCount: 0,
        reason: match.reason
      }
    };
  }

  // 5. No active match: keep non-failure baseline events unattached (incidentId: null)
  if (!isFailureQualifyingEvent(normalized)) {
    const correlationReason = 'Unattached baseline event (no active incident at ingestion)';
    let created;
    try {
      created = await Event.create({
        ...normalized,
        incidentId: null,
        correlationReason
      });
    } catch (err) {
      return handleIdempotentDuplicateFallback(err, normalized);
    }

    return {
      httpStatus: 201,
      status: 'created',
      event: created.toObject(),
      incident: null,
      correlationDecision: {
        action: 'unattached',
        tier: null,
        deduplicated: false,
        idempotentReplay: false,
        retroactivelyLinkedCount: 0,
        reason: correlationReason
      }
    };
  }

  // 6. Failure-qualifying event with no match: create new Incident + retroactively link triggers
  const correlationTokens = getCorrelationTokens(normalized);
  const newIncidentDoc = await Incident.create({
    title: buildIncidentTitle(normalized),
    status: 'open',
    severity: mapEventSeverityToIncidentSeverity(normalized.severity),
    environment: normalized.environment,
    simulationRunId: normalized.simulationRunId || null,
    primaryService: normalized.service,
    affectedServices: [normalized.service],
    correlationKeys: correlationTokens,
    startedAt: normalized.occurredAt,
    lastEventAt: normalized.occurredAt,
    resolvedAt: null,
    eventCount: 1,
    uniqueEventCount: 1,
    statusHistory: [
      {
        fromStatus: null,
        toStatus: 'open',
        changedBy: 'system',
        reason: 'Incident opened from correlated failure event',
        changedAt: new Date()
      }
    ]
  });

  const correlationReason = 'Created new incident (no active incident matched)';
  let createdEvent;
  try {
    createdEvent = await Event.create({
      ...normalized,
      incidentId: newIncidentDoc._id,
      correlationReason
    });
  } catch (err) {
    return handleIdempotentDuplicateFallback(err, normalized, newIncidentDoc._id);
  }

  let { incident: finalIncident, linkedCount } = await retroactivelyLinkTriggerEvents(
    newIncidentDoc.toObject(),
    createdEvent.toObject()
  );

  if (!skipRootCauseAnalysis) {
    finalIncident = await reanalyzeIncident(newIncidentDoc._id);
  }

  return {
    httpStatus: 201,
    status: 'created',
    event: createdEvent.toObject(),
    incident: finalIncident,
    correlationDecision: {
      action: 'created_incident',
      tier: null,
      deduplicated: false,
      idempotentReplay: false,
      retroactivelyLinkedCount: linkedCount,
      reason: correlationReason
    }
  };
}

/**
 * Validate all items upfront, sort valid events chronologically, and ingest sequentially
 * with per-item success/failure reporting.
 */
async function ingestEventBatch(rawEvents) {
  const validItems = [];
  const errors = [];

  for (let index = 0; index < rawEvents.length; index += 1) {
    const rawItem = rawEvents[index];
    const parsed = rawEventInputSchema.safeParse(rawItem);

    if (!parsed.success) {
      errors.push({
        index,
        externalEventId:
          rawItem && typeof rawItem.externalEventId === 'string'
            ? rawItem.externalEventId.trim() || null
            : null,
        code: 'VALIDATION_ERROR',
        message: 'Invalid event payload',
        details: formatZodIssues(parsed.error)
      });
      continue;
    }

    const rawTime = parsed.data.occurredAt ?? parsed.data.timestamp;
    const occurredAtMs = (rawTime instanceof Date ? rawTime : new Date(rawTime)).getTime();

    validItems.push({
      index,
      validated: parsed.data,
      raw: rawItem,
      occurredAtMs
    });
  }

  // Chronological processing order (tie-broken by original input index)
  validItems.sort((a, b) => a.occurredAtMs - b.occurredAtMs || a.index - b.index);

  let processedCount = 0;
  let deduplicatedCount = 0;
  const results = [];
  const affectedIncidentsMap = new Map();
  const incidentsNeedingAnalysis = new Set();

  for (const item of validItems) {
    try {
      const outcome = await ingestSingleEvent(item.validated, item.raw, {
        skipRootCauseAnalysis: true
      });

      if (outcome.status === 'created') {
        processedCount += 1;
        if (outcome.event.incidentId) {
          incidentsNeedingAnalysis.add(String(outcome.event.incidentId));
        }
      } else {
        deduplicatedCount += 1;
      }

      results.push({
        index: item.index,
        status: outcome.status,
        eventId: String(outcome.event._id),
        incidentId: outcome.event.incidentId ? String(outcome.event.incidentId) : null,
        fingerprint: outcome.event.fingerprint,
        occurrenceCount: outcome.event.occurrenceCount
      });

      if (outcome.incident && outcome.incident._id) {
        affectedIncidentsMap.set(String(outcome.incident._id), outcome.incident);
      }
    } catch (err) {
      errors.push({
        index: item.index,
        externalEventId: item.validated.externalEventId || null,
        code: err.code || 'INGESTION_ERROR',
        message: err.message || 'Failed to ingest event',
        details: err.details || []
      });
    }
  }

  // Deferred batch reanalysis: evaluate root cause once per touched incident
  for (const incId of incidentsNeedingAnalysis) {
    const analyzedIncident = await reanalyzeIncident(incId);
    if (analyzedIncident) {
      affectedIncidentsMap.set(incId, analyzedIncident);
    }
  }

  // Refresh incidentId on results in case retroactive linking attached earlier unattached events
  if (results.length > 0) {
    const latestEvents = await Event.find({
      _id: { $in: results.map((r) => r.eventId) }
    })
      .select('_id incidentId')
      .lean();
    const latestIncidentByEventId = new Map(
      latestEvents.map((e) => [String(e._id), e.incidentId ? String(e.incidentId) : null])
    );
    for (const r of results) {
      if (latestIncidentByEventId.has(r.eventId)) {
        r.incidentId = latestIncidentByEventId.get(r.eventId);
      }
    }
  }

  results.sort((a, b) => a.index - b.index);
  errors.sort((a, b) => a.index - b.index);

  const failedCount = errors.length;
  let httpStatus = 201;
  if (processedCount === 0 && deduplicatedCount === 0 && failedCount > 0) {
    httpStatus = 422;
  } else if (failedCount > 0) {
    httpStatus = 207;
  }

  return {
    httpStatus,
    body: {
      processedCount,
      deduplicatedCount,
      failedCount,
      results,
      errors,
      affectedIncidents: Array.from(affectedIncidentsMap.values())
    }
  };
}

module.exports = {
  DEDUP_WINDOW_MS,
  COLLAPSIBLE_CATEGORIES,
  ingestSingleEvent,
  ingestEventBatch
};
