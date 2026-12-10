const { SERVICE_DEPENDENCIES, getDirectNeighbors } = require('../config/topology');

const RULE_IDS = [
  'BAD_DEPLOYMENT',
  'DB_POOL_EXHAUSTION',
  'DOWNSTREAM_DEPENDENCY_OUTAGE',
  'CACHE_FAILURE_OR_STAMPEDE',
  'TRAFFIC_SURGE_RATE_LIMIT'
];

const MINUTE_MS = 60 * 1000;

function getUpstreamCallers(service) {
  const callers = [];
  for (const [caller, deps] of Object.entries(SERVICE_DEPENDENCIES)) {
    if (deps.includes(service)) {
      callers.push(caller);
    }
  }
  return callers;
}

function getDownstreamDeps(service) {
  return SERVICE_DEPENDENCIES[service] || [];
}

function clampScore(score, cap) {
  return Math.max(0, Math.min(cap, Math.round(score)));
}

function isSymptomLikeEvent(e) {
  if (e.category === 'deploy' || e.category === 'config_change' || e.category === 'recovery') {
    return false;
  }
  return (
    e.causalRole === 'symptom' ||
    e.category === 'error' ||
    e.eventType === 'http_5xx_burst' ||
    e.eventType === 'latency_p99_spike'
  );
}

function hasPoolRatioAtLeast(event, threshold) {
  const active = Number(event.attributes?.poolActive);
  const max = Number(event.attributes?.poolMax);
  return Number.isFinite(active) && Number.isFinite(max) && max > 0 && active / max >= threshold;
}

function isDbSaturationEvent(e) {
  if (e.eventType === 'db_pool_exhausted') return true;
  if (e.service === 'postgres-primary') {
    if (hasPoolRatioAtLeast(e, 0.9)) return true;
    if (
      (e.category === 'infra' || e.category === 'metric_anomaly') &&
      /pool|connection|saturation/i.test(`${e.eventType} ${e.message}`)
    ) {
      return true;
    }
  }
  return false;
}

function isCacheFailureEvent(e) {
  if (e.service !== 'redis-cache') return false;
  if (
    ['cache_disconnected', 'cache_eviction_spike', 'cache_timeout', 'cache_hit_ratio_drop'].includes(
      e.eventType
    )
  ) {
    return true;
  }
  const hitRatio = Number(e.attributes?.cacheHitRatio);
  if (Number.isFinite(hitRatio) && hitRatio < 0.5) return true;
  return ['infra', 'dependency', 'error', 'metric_anomaly'].includes(e.category);
}

/**
 * Evaluate Independence Gate & build standardized hypothesis object from a rule result.
 */
function finalizeHypothesis({
  ruleId,
  title,
  suspectedService,
  rawScore,
  cap,
  supportingEvents,
  evidenceSignals,
  missingSignals,
  noCascadeGuardReason = null
}) {
  const uniqueEventsMap = new Map();
  for (const evt of supportingEvents) {
    if (evt && evt._id) {
      uniqueEventsMap.set(String(evt._id), evt);
    }
  }
  const dedupedEvents = Array.from(uniqueEventsMap.values());

  const uniqueFingerprints = Array.from(
    new Set(dedupedEvents.map((e) => e.fingerprint).filter(Boolean))
  );
  const distinctRoles = new Set(dedupedEvents.map((e) => e.causalRole).filter(Boolean));
  const distinctServices = new Set(dedupedEvents.map((e) => e.service).filter(Boolean));

  const passesIndependenceGate =
    uniqueFingerprints.length >= 2 && (distinctRoles.size >= 2 || distinctServices.size >= 2);

  let effectiveCap = cap;
  const finalMissingSignals = Array.from(new Set(missingSignals));

  if (noCascadeGuardReason) {
    effectiveCap = Math.min(effectiveCap, 39);
    finalMissingSignals.push(noCascadeGuardReason);
  }

  if (!passesIndependenceGate) {
    effectiveCap = Math.min(effectiveCap, 39);
    if (!finalMissingSignals.includes('insufficient_independent_signals')) {
      finalMissingSignals.push('insufficient_independent_signals');
    }
  }

  const confidenceScore = clampScore(rawScore, effectiveCap);

  let confidenceTier = 'insufficient_evidence';
  if (passesIndependenceGate && confidenceScore >= 65) {
    confidenceTier = 'probable';
  } else if (passesIndependenceGate && confidenceScore >= 40) {
    confidenceTier = 'possible';
  }

  const summary =
    `Rule ${ruleId} scored ${confidenceScore}/100 (${confidenceTier}) for ${suspectedService}. ` +
    `Signals: [${evidenceSignals.join(', ') || 'none'}].` +
    (finalMissingSignals.length > 0 ? ` Missing/penalties: [${finalMissingSignals.join(', ')}].` : '');

  return {
    ruleId,
    title,
    suspectedService,
    confidenceScore,
    confidenceTier,
    summary,
    supportingEventIds: dedupedEvents.map((e) => e._id),
    uniqueFingerprints,
    independentSignalCount: uniqueFingerprints.length,
    evidenceSignals: Array.from(new Set(evidenceSignals)),
    missingSignals: Array.from(new Set(finalMissingSignals)),
    dismissed: false
  };
}

/**
 * Rule 1: BAD_DEPLOYMENT (Cap: 92)
 */
function evaluateBadDeployment(events) {
  const symptomEvents = events.filter(isSymptomLikeEvent);
  if (symptomEvents.length === 0) return null;

  const earliestSymptomMs = Math.min(...symptomEvents.map((e) => new Date(e.occurredAt).getTime()));
  const symptomServices = new Set(symptomEvents.map((e) => e.service));

  const triggers = events.filter((e) => e.category === 'deploy' || e.category === 'config_change');

  // Trigger on service S (where S is a symptom service or a direct dependency of a symptom service)
  // occurring 0-15 minutes BEFORE earliest symptom
  const validTriggers = triggers.filter((t) => {
    const triggerMs = new Date(t.occurredAt).getTime();
    const deltaMs = earliestSymptomMs - triggerMs;
    if (deltaMs < 0 || deltaMs > 15 * MINUTE_MS) return false;

    const sameService = symptomServices.has(t.service);
    const callersOfTrigger = getUpstreamCallers(t.service);
    const upstreamHasSymptom = callersOfTrigger.some((caller) => symptomServices.has(caller));
    return sameService || upstreamHasSymptom;
  });

  if (validTriggers.length === 0) return null;

  const exactServiceTriggers = validTriggers.filter((t) => symptomServices.has(t.service));
  const primaryTrigger = exactServiceTriggers[0] || validTriggers[0];
  const suspectedService = primaryTrigger.service;

  let score = 0;
  const evidenceSignals = [];
  const missingSignals = [];

  if (exactServiceTriggers.length > 0) {
    score += 35;
    evidenceSignals.push('preceding_deploy_same_service');
  } else {
    score += 25;
    evidenceSignals.push('preceding_deploy_direct_dependency');
  }

  const closestTriggerMs = Math.max(...validTriggers.map((t) => new Date(t.occurredAt).getTime()));
  if (earliestSymptomMs - closestTriggerMs <= 5 * MINUTE_MS) {
    score += 15;
    evidenceSignals.push('tight_post_deploy_timing_within_5m');
  }

  const relatedSymptomServices = new Set([suspectedService, ...getUpstreamCallers(suspectedService)]);
  const matchingSymptoms = symptomEvents.filter((s) => relatedSymptomServices.has(s.service));
  if (matchingSymptoms.length > 0) {
    score += 25;
    evidenceSignals.push('post_deploy_symptom_cascade');
  }

  const hasQuantitativeOrHighSev = matchingSymptoms.some(
    (s) => Number(s.attributes?.errorRatePct) >= 5 || ['high', 'critical'].includes(s.severity)
  );
  if (hasQuantitativeOrHighSev) {
    score += 10;
    evidenceSignals.push('high_severity_or_error_rate_spike');
  }

  const triggerKeys = new Set(
    validTriggers.flatMap((t) => [t.deploymentId, t.namespacedCorrelationKey]).filter(Boolean)
  );
  const sharedReleaseLink = matchingSymptoms.some(
    (s) =>
      (s.deploymentId && triggerKeys.has(s.deploymentId)) ||
      (s.namespacedCorrelationKey && triggerKeys.has(s.namespacedCorrelationKey))
  );
  const hasRollbackOrCrash = events.some(
    (e) =>
      ['deploy_rollback', 'rollback_started', 'crash_loop'].includes(e.eventType) ||
      e.attributes?.rollback === true
  );
  if (sharedReleaseLink || hasRollbackOrCrash) {
    score += 7;
    evidenceSignals.push(sharedReleaseLink ? 'shared_deployment_or_release_key' : 'rollback_or_crash_observed');
  }

  // Penalties
  const hasCompetingInfra = events.some(
    (e) =>
      e.service !== suspectedService &&
      (e.eventType === 'db_pool_exhausted' || e.eventType === 'cache_disconnected')
  );
  if (hasCompetingInfra) {
    score -= 15;
    missingSignals.push('competing_infra_failure_present');
  }

  const hasQuantitativeMetric = matchingSymptoms.some(
    (s) =>
      Number.isFinite(Number(s.attributes?.errorRatePct)) ||
      Number.isFinite(Number(s.attributes?.p99LatencyMs))
  );
  if (!hasQuantitativeMetric) {
    score -= 10;
    missingSignals.push('no_quantitative_error_or_latency_metric');
  }

  if (!events.some((e) => e.category === 'recovery' || e.causalRole === 'recovery_signal')) {
    missingSignals.push('no_rollback_or_recovery_observed');
  }

  return finalizeHypothesis({
    ruleId: 'BAD_DEPLOYMENT',
    title: `Bad Deployment or Config Change on ${suspectedService}`,
    suspectedService,
    rawScore: score,
    cap: 92,
    supportingEvents: [...validTriggers, ...matchingSymptoms],
    evidenceSignals,
    missingSignals
  });
}

/**
 * Rule 2: DB_POOL_EXHAUSTION (Cap: 95)
 */
function evaluateDbPoolExhaustion(events) {
  const dbEvents = events.filter(isDbSaturationEvent);
  if (dbEvents.length === 0) return null;

  const dbService = dbEvents[0].service;
  const dependentServices = new Set(getUpstreamCallers(dbService));
  if (dependentServices.size === 0) {
    ['checkout-service', 'payment-service', 'auth-service'].forEach((s) =>
      dependentServices.add(s)
    );
  }

  const allCallerSymptoms = events.filter(
    (e) => dependentServices.has(e.service) && isSymptomLikeEvent(e)
  );

  const callerSymptoms = allCallerSymptoms.filter((e) => {
    const symMs = new Date(e.occurredAt).getTime();
    return dbEvents.some((db) => {
      const dbMs = new Date(db.occurredAt).getTime();
      return symMs >= dbMs - 2 * MINUTE_MS && symMs <= dbMs + 10 * MINUTE_MS;
    });
  });

  let score = 40;
  const evidenceSignals = ['datastore_connection_saturation'];
  const missingSignals = [];
  let noCascadeGuardReason = null;

  if (callerSymptoms.length > 0) {
    score += 25;
    evidenceSignals.push('dependent_caller_timeout_or_5xx');
  } else {
    noCascadeGuardReason = 'no_downstream_caller_timeout_or_5xx_observed';
  }

  const affectedCallerServices = new Set(callerSymptoms.map((s) => s.service));
  if (affectedCallerServices.size >= 2) {
    score += 15;
    evidenceSignals.push('multi_service_blast_radius');
  }

  const severeSaturation = dbEvents.some(
    (e) =>
      hasPoolRatioAtLeast(e, 0.98) ||
      Number(e.attributes?.queuedConnections) > 0 ||
      e.severity === 'critical'
  );
  if (severeSaturation) {
    score += 10;
    evidenceSignals.push('severe_pool_saturation');
  }

  const hasWaitDetail = callerSymptoms.some(
    (s) =>
      Number(s.attributes?.dbWaitMs) >= 1000 || /timeout/i.test(`${s.eventType} ${s.message}`)
  );
  if (hasWaitDetail) {
    score += 5;
    evidenceSignals.push('caller_db_wait_or_timeout_detail');
  }

  if (allCallerSymptoms.length > 0) {
    const earliestDbMs = Math.min(...dbEvents.map((e) => new Date(e.occurredAt).getTime()));
    const earliestCallerMs = Math.min(
      ...allCallerSymptoms.map((e) => new Date(e.occurredAt).getTime())
    );
    if (earliestDbMs - earliestCallerMs > 2 * MINUTE_MS) {
      score -= 15;
      missingSignals.push('datastore_saturation_lagged_caller_errors');
    }
  }

  return finalizeHypothesis({
    ruleId: 'DB_POOL_EXHAUSTION',
    title: `Database Connection Pool Exhaustion on ${dbService}`,
    suspectedService: dbService,
    rawScore: score,
    cap: 95,
    supportingEvents: [...dbEvents, ...callerSymptoms],
    evidenceSignals,
    missingSignals,
    noCascadeGuardReason
  });
}

/**
 * Rule 3: DOWNSTREAM_DEPENDENCY_OUTAGE (Cap: 90)
 */
function evaluateDownstreamDependencyOutage(events) {
  const nonTriggerEvents = events.filter(
    (e) => e.category !== 'deploy' && e.category !== 'config_change' && e.category !== 'recovery'
  );

  let depEvents = nonTriggerEvents.filter(
    (e) =>
      e.category === 'dependency' ||
      ['upstream_timeout', 'circuit_breaker_open', 'dependency_5xx'].includes(e.eventType) ||
      (e.service === 'payment-gateway-external' && ['high', 'critical'].includes(e.severity))
  );

  if (depEvents.length === 0) {
    depEvents = nonTriggerEvents.filter(
      (e) => e.service === 'payment-service' && ['high', 'critical'].includes(e.severity)
    );
  }

  if (depEvents.length === 0) return null;

  const depEventIds = new Set(depEvents.map((e) => String(e._id)));
  const suspectedService = depEvents[0].attributes?.targetService || depEvents[0].service;

  const callerServices = new Set();
  for (const dep of depEvents) {
    for (const caller of getUpstreamCallers(dep.service)) {
      callerServices.add(caller);
    }
    if (dep.attributes?.targetService) {
      callerServices.add(dep.service);
      for (const caller of getUpstreamCallers(dep.attributes.targetService)) {
        callerServices.add(caller);
      }
    }
  }

  const callerSymptoms = events.filter((e) => {
    if (depEventIds.has(String(e._id))) return false;
    if (!callerServices.has(e.service)) return false;
    if (!isSymptomLikeEvent(e)) return false;
    const symMs = new Date(e.occurredAt).getTime();
    return depEvents.some((dep) => {
      const depMs = new Date(dep.occurredAt).getTime();
      return symMs >= depMs - 1 * MINUTE_MS && symMs <= depMs + 10 * MINUTE_MS;
    });
  });

  let score = 35;
  const evidenceSignals = ['downstream_dependency_failure'];
  const missingSignals = [];
  let noCascadeGuardReason = null;

  if (callerSymptoms.length > 0) {
    score += 25;
    evidenceSignals.push('upstream_caller_error_cascade');
  } else {
    noCascadeGuardReason = 'no_upstream_caller_error_cascade';
  }

  if (
    depEvents.some(
      (e) => e.eventType === 'circuit_breaker_open' || e.attributes?.circuitState === 'open'
    )
  ) {
    score += 15;
    evidenceSignals.push('circuit_breaker_opened');
  }

  if (
    depEvents.some(
      (e) =>
        Number(e.attributes?.timeoutPct) >= 10 ||
        [502, 503, 504].includes(Number(e.attributes?.httpStatus))
    )
  ) {
    score += 10;
    evidenceSignals.push('elevated_timeout_or_502_503_504');
  }

  const depTraceIds = new Set(depEvents.map((e) => e.namespacedTraceId).filter(Boolean));
  const hasTraceOrTargetLink =
    callerSymptoms.some((s) => s.namespacedTraceId && depTraceIds.has(s.namespacedTraceId)) ||
    depEvents.some((e) => Boolean(e.attributes?.targetService));
  if (hasTraceOrTargetLink) {
    score += 5;
    evidenceSignals.push('trace_or_target_service_link');
  }

  // Penalty: preceding deploy/config_change on a caller within 15m
  const earliestDepMs = Math.min(...depEvents.map((e) => new Date(e.occurredAt).getTime()));
  const hasRecentCallerDeploy = events.some((e) => {
    if (!['deploy', 'config_change'].includes(e.category)) return false;
    if (!callerServices.has(e.service)) return false;
    const depDelta = earliestDepMs - new Date(e.occurredAt).getTime();
    return depDelta >= 0 && depDelta <= 15 * MINUTE_MS;
  });
  if (hasRecentCallerDeploy) {
    score -= 15;
    missingSignals.push('recent_caller_deployment_may_be_confounder');
  }

  return finalizeHypothesis({
    ruleId: 'DOWNSTREAM_DEPENDENCY_OUTAGE',
    title: `Downstream Dependency Outage (${suspectedService})`,
    suspectedService,
    rawScore: score,
    cap: 90,
    supportingEvents: [...depEvents, ...callerSymptoms],
    evidenceSignals,
    missingSignals,
    noCascadeGuardReason
  });
}

/**
 * Rule 4: CACHE_FAILURE_OR_STAMPEDE (Cap: 88)
 */
function evaluateCacheFailureOrStampede(events) {
  const cacheEvents = events.filter(isCacheFailureEvent);
  if (cacheEvents.length === 0) return null;

  const cacheCallers = new Set(getUpstreamCallers('redis-cache'));
  const callerCascades = events.filter(
    (e) =>
      cacheCallers.has(e.service) &&
      (e.eventType === 'latency_p99_spike' ||
        e.eventType === 'http_5xx_burst' ||
        isSymptomLikeEvent(e))
  );

  const dbStampedeEvents = events.filter(
    (e) =>
      e.service === 'postgres-primary' &&
      (['db_load_spike', 'db_latency_spike', 'db_pool_exhausted'].includes(e.eventType) ||
        hasPoolRatioAtLeast(e, 0.75))
  );

  let score = 35;
  const evidenceSignals = ['cache_failure_or_hit_ratio_drop'];
  const missingSignals = [];
  let noCascadeGuardReason = null;

  if (callerCascades.length > 0) {
    score += 25;
    evidenceSignals.push('caller_latency_or_error_cascade');
  }

  if (dbStampedeEvents.length > 0) {
    score += 18;
    evidenceSignals.push('secondary_database_stampede_signal');
  }

  if (callerCascades.length === 0 && dbStampedeEvents.length === 0) {
    noCascadeGuardReason = 'no_downstream_latency_or_db_stampede_signal';
  }

  const allRelated = [...cacheEvents, ...callerCascades, ...dbStampedeEvents];
  if (
    allRelated.some(
      (e) =>
        Number(e.attributes?.p99LatencyMs) >= 1000 ||
        Number(e.attributes?.latencyMultiplier) >= 3
    )
  ) {
    score += 10;
    evidenceSignals.push('severe_latency_surge');
  }

  if (dbStampedeEvents.length > 0) {
    const earliestCacheMs = Math.min(...cacheEvents.map((e) => new Date(e.occurredAt).getTime()));
    const earliestDbMs = Math.min(...dbStampedeEvents.map((e) => new Date(e.occurredAt).getTime()));
    if (earliestCacheMs - earliestDbMs > 2 * MINUTE_MS) {
      score -= 15;
      missingSignals.push('db_degradation_preceded_cache_anomaly');
    }
  }

  return finalizeHypothesis({
    ruleId: 'CACHE_FAILURE_OR_STAMPEDE',
    title: 'Redis Cache Failure or Cache Stampede',
    suspectedService: 'redis-cache',
    rawScore: score,
    cap: 88,
    supportingEvents: allRelated,
    evidenceSignals,
    missingSignals,
    noCascadeGuardReason
  });
}

/**
 * Rule 5: TRAFFIC_SURGE_RATE_LIMIT (Cap: 85)
 */
function evaluateTrafficSurgeRateLimit(events) {
  const gatewayEvents = events.filter(
    (e) =>
      e.service === 'api-gateway' &&
      (['traffic_spike', 'rate_limit_exceeded'].includes(e.eventType) ||
        Number(e.attributes?.httpStatus) === 429 ||
        Number(e.attributes?.rpsMultiplier) >= 2.5)
  );

  if (gatewayEvents.length === 0) return null;

  const earliestGatewayMs = Math.min(...gatewayEvents.map((e) => new Date(e.occurredAt).getTime()));
  const backendServices = new Set(getDownstreamDeps('api-gateway'));
  for (const svc of [...backendServices]) {
    for (const nested of getDownstreamDeps(svc)) {
      if (nested !== 'postgres-primary' && nested !== 'redis-cache') {
        backendServices.add(nested);
      }
    }
  }

  const downstreamEvents = events.filter((e) => {
    if (!backendServices.has(e.service)) return false;
    if (!isSymptomLikeEvent(e)) return false;
    const ms = new Date(e.occurredAt).getTime();
    return ms >= earliestGatewayMs && ms <= earliestGatewayMs + 10 * MINUTE_MS;
  });

  const hasCompetingTrigger = events.some(
    (e) =>
      e.category === 'deploy' ||
      e.category === 'config_change' ||
      isDbSaturationEvent(e) ||
      isCacheFailureEvent(e)
  );

  let score = 35;
  const evidenceSignals = ['gateway_traffic_surge_or_429_burst'];
  const missingSignals = [];
  let noCascadeGuardReason = null;

  if (downstreamEvents.length > 0) {
    score += 25;
    evidenceSignals.push('downstream_service_saturation');
  } else {
    noCascadeGuardReason = 'no_downstream_service_saturation_observed';
  }

  if (
    gatewayEvents.some(
      (e) =>
        Number(e.attributes?.rpsMultiplier) >= 3 ||
        Number(e.attributes?.rateLimitedCount) >= 100
    )
  ) {
    score += 15;
    evidenceSignals.push('high_volume_traffic_confirmation');
  }

  if (!hasCompetingTrigger) {
    score += 10;
    evidenceSignals.push('no_competing_deploy_or_infra_trigger');
  } else {
    score -= 25;
    missingSignals.push('competing_deploy_or_infra_failure_detected');
  }

  return finalizeHypothesis({
    ruleId: 'TRAFFIC_SURGE_RATE_LIMIT',
    title: 'Edge Traffic Surge or Rate Limit Saturation on api-gateway',
    suspectedService: 'api-gateway',
    rawScore: score,
    cap: 85,
    supportingEvents: [...gatewayEvents, ...downstreamEvents],
    evidenceSignals,
    missingSignals,
    noCascadeGuardReason
  });
}

/**
 * Pure deterministic evaluation of an incident's events against all 5 rules.
 */
function analyzeEvents(events) {
  const ordered = [...events].sort((a, b) => {
    const tDiff = new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime();
    if (tDiff !== 0) return tDiff;
    return String(a._id || '').localeCompare(String(b._id || ''));
  });

  const evaluators = [
    evaluateBadDeployment,
    evaluateDbPoolExhaustion,
    evaluateDownstreamDependencyOutage,
    evaluateCacheFailureOrStampede,
    evaluateTrafficSurgeRateLimit
  ];

  const hypotheses = [];
  for (const evaluate of evaluators) {
    const result = evaluate(ordered);
    if (result) {
      hypotheses.push(result);
    }
  }

  hypotheses.sort((a, b) => {
    if (b.confidenceScore !== a.confidenceScore) return b.confidenceScore - a.confidenceScore;
    if (b.independentSignalCount !== a.independentSignalCount) {
      return b.independentSignalCount - a.independentSignalCount;
    }
    if (b.supportingEventIds.length !== a.supportingEventIds.length) {
      return b.supportingEventIds.length - a.supportingEventIds.length;
    }
    return a.ruleId.localeCompare(b.ruleId);
  });

  return hypotheses;
}

/**
 * Merge newly computed hypotheses with an incident's existing assessment state,
 * strictly protecting confirmed assessments from being overwritten.
 */
function buildUpdatedAssessment(existingAssessment = {}, computedHypotheses) {
  const existingHypotheses = existingAssessment.hypotheses || [];
  const dismissedByRuleId = new Map(
    existingHypotheses.map((h) => [h.ruleId, Boolean(h.dismissed)])
  );

  const mergedHypotheses = computedHypotheses.map((h) => ({
    ...h,
    dismissed: dismissedByRuleId.get(h.ruleId) || false
  }));

  const now = new Date();
  const isConfirmed = existingAssessment.status === 'confirmed';

  if (isConfirmed) {
    const lockedRuleId = existingAssessment.primaryHypothesisId;
    const lockedHyp = mergedHypotheses.find((h) => h.ruleId === lockedRuleId);
    const lockedScore = lockedHyp ? lockedHyp.confidenceScore : 0;

    const topCompeting = mergedHypotheses.find(
      (h) => !h.dismissed && h.ruleId !== lockedRuleId && h.confidenceScore > lockedScore
    );

    return {
      status: 'confirmed',
      primaryHypothesisId: lockedRuleId,
      hypotheses: mergedHypotheses,
      confirmedBy: existingAssessment.confirmedBy || null,
      confirmedAt: existingAssessment.confirmedAt || null,
      confirmationNote: existingAssessment.confirmationNote || null,
      hasNewCompetingEvidence: Boolean(topCompeting),
      competingHypothesisRuleId: topCompeting ? topCompeting.ruleId : null,
      evaluatedAt: now
    };
  }

  const topActive = mergedHypotheses.find((h) => !h.dismissed) || null;

  return {
    status: topActive ? topActive.confidenceTier : 'insufficient_evidence',
    primaryHypothesisId: topActive ? topActive.ruleId : null,
    hypotheses: mergedHypotheses,
    confirmedBy: null,
    confirmedAt: null,
    confirmationNote: null,
    hasNewCompetingEvidence: false,
    competingHypothesisRuleId: null,
    evaluatedAt: now
  };
}

module.exports = {
  RULE_IDS,
  analyzeEvents,
  buildUpdatedAssessment,
  evaluateBadDeployment,
  evaluateDbPoolExhaustion,
  evaluateDownstreamDependencyOutage,
  evaluateCacheFailureOrStampede,
  evaluateTrafficSurgeRateLimit
};
