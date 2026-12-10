const { Incident, Event } = require('../models');
const { AppError } = require('../middleware/errorHandler');
const { analyzeEvents, buildUpdatedAssessment } = require('./rootCauseEngine');

const ALLOWED_TRANSITIONS = {
  open: ['investigating', 'mitigated', 'resolved'],
  investigating: ['open', 'mitigated', 'resolved'],
  mitigated: ['investigating', 'resolved'],
  resolved: ['open']
};

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function listIncidents(query) {
  const { page, limit, status, severity, environment, service, search, sortBy, sortOrder } = query;

  const baseFilter = {};
  if (environment) baseFilter.environment = environment;
  if (service) baseFilter.affectedServices = service;
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    baseFilter.$or = [
      { title: pattern },
      { primaryService: pattern },
      { affectedServices: pattern },
      { 'rootCauseAssessment.primaryHypothesisId': pattern }
    ];
  }

  const filter = { ...baseFilter };
  if (status) filter.status = status;
  if (severity) filter.severity = severity;

  const sortField =
    sortBy === 'startedAt' ? 'startedAt' : sortBy === 'severity' ? 'severity' : 'lastEventAt';
  const defaultOrder = sortField === 'severity' ? 1 : -1;
  const sortDirection = sortOrder === 'asc' ? 1 : sortOrder === 'desc' ? -1 : defaultOrder;

  const skip = (page - 1) * limit;

  const [items, total, facetResult] = await Promise.all([
    Incident.find(filter)
      .sort({ [sortField]: sortDirection, _id: sortDirection })
      .skip(skip)
      .limit(limit)
      .lean(),
    Incident.countDocuments(filter),
    Incident.aggregate([
      { $match: baseFilter },
      {
        $facet: {
          byStatus: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
          bySeverity: [{ $group: { _id: '$severity', count: { $sum: 1 } } }]
        }
      }
    ])
  ]);

  const byStatus = { open: 0, investigating: 0, mitigated: 0, resolved: 0 };
  const bySeverity = { sev1: 0, sev2: 0, sev3: 0, sev4: 0 };

  const facets = facetResult[0] || { byStatus: [], bySeverity: [] };
  for (const row of facets.byStatus) {
    if (row._id in byStatus) byStatus[row._id] = row.count;
  }
  for (const row of facets.bySeverity) {
    if (row._id in bySeverity) bySeverity[row._id] = row.count;
  }

  const summaryTotal = byStatus.open + byStatus.investigating + byStatus.mitigated + byStatus.resolved;
  const active = byStatus.open + byStatus.investigating + byStatus.mitigated;

  return {
    items,
    summaryCounts: {
      total: summaryTotal,
      active,
      byStatus,
      bySeverity
    },
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1
    }
  };
}

async function getIncidentById(incidentId) {
  const incident = await Incident.findById(incidentId).lean();
  if (!incident) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', `Incident ${incidentId} not found`);
  }
  return incident;
}

/**
 * Retrieve chronological correlated events for an incident with supporting evidence annotations.
 */
async function getIncidentTimeline(incidentId, query) {
  const incident = await Incident.findById(incidentId).lean();
  if (!incident) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', `Incident ${incidentId} not found`);
  }

  const { page, limit, service, category, severity, causalRole } = query;
  const eventFilter = { incidentId: incident._id };
  if (service) eventFilter.service = service;
  if (category) eventFilter.category = category;
  if (severity) eventFilter.severity = severity;
  if (causalRole) eventFilter.causalRole = causalRole;

  const skip = (page - 1) * limit;

  const [events, filteredTotal, totalEvents] = await Promise.all([
    Event.find(eventFilter)
      .sort({ occurredAt: 1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Event.countDocuments(eventFilter),
    Event.countDocuments({ incidentId: incident._id })
  ]);

  // Map each eventId to the ruleIds it supports in rootCauseAssessment
  const supportingRulesByEventId = new Map();
  const hypotheses = incident.rootCauseAssessment?.hypotheses || [];
  for (const hyp of hypotheses) {
    for (const evtId of hyp.supportingEventIds || []) {
      const key = String(evtId);
      if (!supportingRulesByEventId.has(key)) {
        supportingRulesByEventId.set(key, []);
      }
      supportingRulesByEventId.get(key).push(hyp.ruleId);
    }
  }

  const timeline = events.map((evt) => ({
    ...evt,
    supportingRuleIds: supportingRulesByEventId.get(String(evt._id)) || []
  }));

  return {
    incidentId: String(incident._id),
    totalEvents,
    timeline,
    pagination: {
      page,
      limit,
      total: filteredTotal,
      totalPages: Math.ceil(filteredTotal / limit) || 1
    }
  };
}

/**
 * Append an investigator note to an incident.
 */
async function addIncidentNote(incidentId, { body, author }) {
  const note = {
    author: author || 'oncall-engineer',
    body,
    createdAt: new Date()
  };

  const updated = await Incident.findByIdAndUpdate(
    incidentId,
    { $push: { notes: note } },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', `Incident ${incidentId} not found`);
  }

  const savedNote = updated.notes[updated.notes.length - 1];
  return {
    note: savedNote,
    incident: updated
  };
}

/**
 * Transition incident status following PROJECT_SPEC.md state machine:
 * - resolved -> open (explicit reopen only, clears resolvedAt)
 * - resolved -> investigating / mitigated returns 409 INVALID_STATE_TRANSITION
 */
async function transitionIncidentStatus(incidentId, { status: toStatus, actor, reason }) {
  const incident = await Incident.findById(incidentId).lean();
  if (!incident) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', `Incident ${incidentId} not found`);
  }

  const allowed = ALLOWED_TRANSITIONS[incident.status] || [];
  if (!allowed.includes(toStatus)) {
    const hint =
      incident.status === 'resolved'
        ? 'Resolved incidents must be explicitly reopened to "open" before investigating'
        : `Transition from "${incident.status}" to "${toStatus}" is not allowed`;
    throw new AppError(409, 'INVALID_STATE_TRANSITION', hint);
  }

  const now = new Date();
  let nextResolvedAt = incident.resolvedAt;
  if (toStatus === 'resolved') {
    nextResolvedAt = now;
  } else if (incident.status === 'resolved' && toStatus === 'open') {
    nextResolvedAt = null;
  }

  const updated = await Incident.findOneAndUpdate(
    { _id: incidentId, status: incident.status },
    {
      $set: {
        status: toStatus,
        resolvedAt: nextResolvedAt
      },
      $push: {
        statusHistory: {
          fromStatus: incident.status,
          toStatus,
          changedBy: actor || 'oncall-engineer',
          reason: reason || '',
          changedAt: now
        }
      }
    },
    { returnDocument: 'after' }
  ).lean();

  if (!updated) {
    throw new AppError(
      409,
      'INVALID_STATE_TRANSITION',
      'Incident status changed concurrently; please retry'
    );
  }

  return updated;
}

/**
 * Re-run deterministic root cause engine against all events currently linked to an incident.
 * Strictly preserves confirmed root-cause assessments while flagging competing evidence.
 */
async function reanalyzeIncident(incidentId) {
  const incident = await Incident.findById(incidentId).lean();
  if (!incident) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', `Incident ${incidentId} not found`);
  }

  const events = await Event.find({ incidentId }).sort({ occurredAt: 1, _id: 1 }).lean();
  const computedHypotheses = analyzeEvents(events);
  const nextAssessment = buildUpdatedAssessment(incident.rootCauseAssessment, computedHypotheses);

  return Incident.findByIdAndUpdate(
    incidentId,
    { $set: { rootCauseAssessment: nextAssessment } },
    { returnDocument: 'after' }
  ).lean();
}

/**
 * Verify independent evidence directly against persisted Event docs before allowing confirmation.
 */
async function verifyHypothesisEvidence(incidentId, hypothesis) {
  const storedEvents = await Event.find({
    _id: { $in: hypothesis.supportingEventIds || [] },
    incidentId
  }).lean();

  const uniqueFingerprints = new Set(storedEvents.map((e) => e.fingerprint).filter(Boolean));
  const distinctRoles = new Set(storedEvents.map((e) => e.causalRole).filter(Boolean));
  const distinctServices = new Set(storedEvents.map((e) => e.service).filter(Boolean));

  const passesScore = hypothesis.confidenceScore >= 65;
  const passesFingerprints = uniqueFingerprints.size >= 2;
  const passesDistinctDimensions = distinctRoles.size >= 2 || distinctServices.size >= 2;

  const details = [];
  if (!passesScore) {
    details.push({
      field: 'confidenceScore',
      issue: `Confidence score ${hypothesis.confidenceScore} is below required minimum of 65`
    });
  }
  if (!passesFingerprints) {
    details.push({
      field: 'uniqueFingerprints',
      issue: `Found ${uniqueFingerprints.size} unique fingerprint(s); at least 2 independent fingerprints are required`
    });
  }
  if (!passesDistinctDimensions) {
    details.push({
      field: 'independentSignalCount',
      issue: 'Supporting evidence must span at least 2 distinct causal roles or 2 distinct services'
    });
  }

  return {
    valid: passesScore && passesFingerprints && passesDistinctDimensions,
    details
  };
}

/**
 * Confirm, dismiss, or unconfirm a root-cause hypothesis on an incident.
 */
async function handleRootCauseAction(incidentId, { ruleId, action, actor, note }) {
  const incident = await Incident.findById(incidentId).lean();
  if (!incident) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', `Incident ${incidentId} not found`);
  }

  const assessment = incident.rootCauseAssessment || {
    status: 'insufficient_evidence',
    primaryHypothesisId: null,
    hypotheses: []
  };
  const hypotheses = [...(assessment.hypotheses || [])];
  const now = new Date();
  const actorName = actor || 'oncall-engineer';

  if (action === 'confirm') {
    if (assessment.status === 'confirmed') {
      throw new AppError(
        409,
        'ROOT_CAUSE_ALREADY_CONFIRMED',
        `Root cause "${assessment.primaryHypothesisId}" is already confirmed; unconfirm before confirming another hypothesis`
      );
    }

    const target = hypotheses.find((h) => h.ruleId === ruleId);
    if (!target) {
      throw new AppError(
        422,
        'INSUFFICIENT_EVIDENCE_FOR_CONFIRMATION',
        `Hypothesis "${ruleId}" has no supporting evidence on this incident`,
        [{ field: 'ruleId', issue: `Rule ${ruleId} did not match incident evidence` }]
      );
    }

    if (target.dismissed) {
      throw new AppError(
        422,
        'INSUFFICIENT_EVIDENCE_FOR_CONFIRMATION',
        `Hypothesis "${ruleId}" is dismissed and cannot be confirmed`
      );
    }

    const verification = await verifyHypothesisEvidence(incidentId, target);
    if (!verification.valid) {
      throw new AppError(
        422,
        'INSUFFICIENT_EVIDENCE_FOR_CONFIRMATION',
        'Insufficient independent evidence to confirm root cause',
        verification.details
      );
    }

    const updatedAssessment = {
      ...assessment,
      status: 'confirmed',
      primaryHypothesisId: ruleId,
      confirmedBy: actorName,
      confirmedAt: now,
      confirmationNote: note || null,
      hasNewCompetingEvidence: false,
      competingHypothesisRuleId: null,
      evaluatedAt: now
    };

    const noteBody = `Root cause confirmed: ${ruleId}` + (note ? ` — ${note}` : '');
    return Incident.findByIdAndUpdate(
      incidentId,
      {
        $set: { rootCauseAssessment: updatedAssessment },
        $push: { notes: { author: actorName, body: noteBody, createdAt: now } }
      },
      { returnDocument: 'after' }
    ).lean();
  }

  if (action === 'dismiss') {
    const idx = hypotheses.findIndex((h) => h.ruleId === ruleId);
    if (idx === -1) {
      throw new AppError(
        404,
        'RESOURCE_NOT_FOUND',
        `Hypothesis "${ruleId}" not found on incident ${incidentId}`
      );
    }

    if (assessment.status === 'confirmed' && assessment.primaryHypothesisId === ruleId) {
      throw new AppError(
        409,
        'ROOT_CAUSE_ALREADY_CONFIRMED',
        'Cannot dismiss the confirmed root cause; unconfirm it first'
      );
    }

    hypotheses[idx] = { ...hypotheses[idx], dismissed: true };

    let updatedAssessment;
    if (assessment.status === 'confirmed') {
      const lockedHyp = hypotheses.find((h) => h.ruleId === assessment.primaryHypothesisId);
      const lockedScore = lockedHyp ? lockedHyp.confidenceScore : 0;
      const topCompeting = hypotheses.find(
        (h) =>
          !h.dismissed &&
          h.ruleId !== assessment.primaryHypothesisId &&
          h.confidenceScore > lockedScore
      );
      updatedAssessment = {
        ...assessment,
        hypotheses,
        hasNewCompetingEvidence: Boolean(topCompeting),
        competingHypothesisRuleId: topCompeting ? topCompeting.ruleId : null,
        evaluatedAt: now
      };
    } else {
      const topActive = hypotheses.find((h) => !h.dismissed) || null;
      updatedAssessment = {
        ...assessment,
        hypotheses,
        primaryHypothesisId: topActive ? topActive.ruleId : null,
        status: topActive ? topActive.confidenceTier : 'insufficient_evidence',
        evaluatedAt: now
      };
    }

    return Incident.findByIdAndUpdate(
      incidentId,
      { $set: { rootCauseAssessment: updatedAssessment } },
      { returnDocument: 'after' }
    ).lean();
  }

  // action === 'unconfirm'
  if (assessment.status !== 'confirmed') {
    throw new AppError(
      409,
      'INVALID_STATE_TRANSITION',
      'Root cause assessment is not currently confirmed'
    );
  }
  if (ruleId && ruleId !== assessment.primaryHypothesisId) {
    throw new AppError(
      409,
      'INVALID_STATE_TRANSITION',
      `Confirmed hypothesis is "${assessment.primaryHypothesisId}", not "${ruleId}"`
    );
  }

  const prevConfirmedRule = assessment.primaryHypothesisId;
  const events = await Event.find({ incidentId }).sort({ occurredAt: 1, _id: 1 }).lean();
  const computed = analyzeEvents(events);

  // Unlock assessment so buildUpdatedAssessment recomputes status from active hypotheses
  const unlockedBase = {
    ...assessment,
    status: 'insufficient_evidence',
    primaryHypothesisId: null,
    confirmedBy: null,
    confirmedAt: null,
    confirmationNote: null,
    hasNewCompetingEvidence: false,
    competingHypothesisRuleId: null
  };
  const nextAssessment = buildUpdatedAssessment(unlockedBase, computed);
  const noteBody = `Root cause unconfirmed: ${prevConfirmedRule}` + (note ? ` — ${note}` : '');

  return Incident.findByIdAndUpdate(
    incidentId,
    {
      $set: { rootCauseAssessment: nextAssessment },
      $push: { notes: { author: actorName, body: noteBody, createdAt: now } }
    },
    { returnDocument: 'after' }
  ).lean();
}

module.exports = {
  ALLOWED_TRANSITIONS,
  listIncidents,
  getIncidentById,
  getIncidentTimeline,
  addIncidentNote,
  transitionIncidentStatus,
  reanalyzeIncident,
  handleRootCauseAction
};
