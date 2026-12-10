const crypto = require('crypto');
const mongoose = require('mongoose');
const {
  analyzeEvents,
  buildUpdatedAssessment
} = require('../src/services/rootCauseEngine');

function makeEventDoc(overrides = {}) {
  return {
    _id: new mongoose.Types.ObjectId(),
    source: 'app-logger',
    service: 'checkout-service',
    environment: 'production',
    category: 'error',
    severity: 'high',
    eventType: 'http_5xx_burst',
    message: 'Request failed with 500',
    occurredAt: new Date('2026-12-10T10:05:00.000Z'),
    fingerprint: crypto.randomBytes(8).toString('hex'),
    causalRole: 'symptom',
    occurrenceCount: 1,
    attributes: {},
    ...overrides
  };
}

describe('Module 4 Unit Tests: Deterministic Root Cause Engine', () => {
  describe('Rule 1: BAD_DEPLOYMENT', () => {
    test('scores 92 (probable) when deploy on same service precedes high-severity quantitative symptom within 5m with shared deploymentId', () => {
      const deploy = makeEventDoc({
        category: 'deploy',
        severity: 'info',
        eventType: 'deploy_completed',
        causalRole: 'trigger_candidate',
        service: 'checkout-service',
        deploymentId: 'v2.14.0',
        occurredAt: new Date('2026-12-10T10:00:00.000Z')
      });
      const error = makeEventDoc({
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        causalRole: 'symptom',
        service: 'checkout-service',
        deploymentId: 'v2.14.0',
        occurredAt: new Date('2026-12-10T10:02:00.000Z'),
        attributes: { errorRatePct: 14.2 }
      });

      const hypotheses = analyzeEvents([deploy, error]);
      expect(hypotheses).toHaveLength(1);
      expect(hypotheses[0]).toMatchObject({
        ruleId: 'BAD_DEPLOYMENT',
        suspectedService: 'checkout-service',
        confidenceScore: 92,
        confidenceTier: 'probable',
        independentSignalCount: 2
      });
      expect(hypotheses[0].missingSignals).toContain('no_rollback_or_recovery_observed');
    });

    test('applies dependency (+25), missing metric (-10), and competing infra (-15) penalties -> 25 (insufficient_evidence)', () => {
      const deploy = makeEventDoc({
        category: 'deploy',
        severity: 'info',
        eventType: 'deploy_completed',
        causalRole: 'trigger_candidate',
        service: 'payment-service',
        occurredAt: new Date('2026-12-10T10:00:00.000Z')
      });
      const dbOutage = makeEventDoc({
        category: 'infra',
        severity: 'critical',
        eventType: 'db_pool_exhausted',
        causalRole: 'dependency_failure',
        service: 'postgres-primary',
        occurredAt: new Date('2026-12-10T10:07:00.000Z')
      });
      const callerErr = makeEventDoc({
        category: 'error',
        severity: 'medium',
        eventType: 'http_5xx_burst',
        causalRole: 'symptom',
        service: 'checkout-service',
        occurredAt: new Date('2026-12-10T10:08:00.000Z')
      });

      const hypotheses = analyzeEvents([deploy, dbOutage, callerErr]);
      const badDeploy = hypotheses.find((h) => h.ruleId === 'BAD_DEPLOYMENT');
      expect(badDeploy).toBeDefined();
      expect(badDeploy.confidenceScore).toBe(25);
      expect(badDeploy.confidenceTier).toBe('insufficient_evidence');
      expect(badDeploy.missingSignals).toEqual(
        expect.arrayContaining([
          'competing_infra_failure_present',
          'no_quantitative_error_or_latency_metric'
        ])
      );
    });

    test('omits BAD_DEPLOYMENT when deploy occurred AFTER earliest symptom', () => {
      const error = makeEventDoc({
        occurredAt: new Date('2026-12-10T10:00:00.000Z')
      });
      const laterDeploy = makeEventDoc({
        category: 'deploy',
        severity: 'info',
        eventType: 'deploy_completed',
        causalRole: 'trigger_candidate',
        occurredAt: new Date('2026-12-10T10:03:00.000Z')
      });

      const hypotheses = analyzeEvents([error, laterDeploy]);
      expect(hypotheses.find((h) => h.ruleId === 'BAD_DEPLOYMENT')).toBeUndefined();
    });
  });

  describe('Rule 2: DB_POOL_EXHAUSTION', () => {
    test('scores 95 (probable) with severe saturation, multi-service cascade, and dbWaitMs detail', () => {
      const dbEvt = makeEventDoc({
        service: 'postgres-primary',
        category: 'infra',
        severity: 'critical',
        eventType: 'db_pool_exhausted',
        causalRole: 'dependency_failure',
        occurredAt: new Date('2026-12-10T10:00:00.000Z'),
        attributes: { poolActive: 100, poolMax: 100, queuedConnections: 24 }
      });
      const checkoutErr = makeEventDoc({
        service: 'checkout-service',
        occurredAt: new Date('2026-12-10T10:01:00.000Z'),
        attributes: { dbWaitMs: 2500 }
      });
      const paymentErr = makeEventDoc({
        service: 'payment-service',
        occurredAt: new Date('2026-12-10T10:01:30.000Z')
      });

      const hypotheses = analyzeEvents([dbEvt, checkoutErr, paymentErr]);
      expect(hypotheses[0]).toMatchObject({
        ruleId: 'DB_POOL_EXHAUSTION',
        suspectedService: 'postgres-primary',
        confidenceScore: 95,
        confidenceTier: 'probable'
      });
    });

    test('applies no-cascade guard (<= 39) when datastore event has zero dependent caller symptoms', () => {
      const dbEvt = makeEventDoc({
        service: 'postgres-primary',
        category: 'infra',
        severity: 'critical',
        eventType: 'db_pool_exhausted',
        causalRole: 'dependency_failure',
        occurredAt: new Date('2026-12-10T10:00:00.000Z'),
        attributes: { poolActive: 100, poolMax: 100 }
      });

      const hypotheses = analyzeEvents([dbEvt]);
      expect(hypotheses[0].confidenceScore).toBe(39);
      expect(hypotheses[0].confidenceTier).toBe('insufficient_evidence');
      expect(hypotheses[0].missingSignals).toContain('no_downstream_caller_timeout_or_5xx_observed');
    });

    test('applies lag penalty (-15) when datastore saturation lags caller errors by > 2m', () => {
      const callerErr = makeEventDoc({
        service: 'checkout-service',
        occurredAt: new Date('2026-12-10T10:00:00.000Z')
      });
      const dbEvt = makeEventDoc({
        service: 'postgres-primary',
        category: 'infra',
        severity: 'critical',
        eventType: 'db_pool_exhausted',
        causalRole: 'dependency_failure',
        occurredAt: new Date('2026-12-10T10:02:00.000Z'),
        attributes: { poolActive: 99, poolMax: 100 }
      });
      // wait: 10:02 - 10:00 = 2m exact (not > 2m); shift caller earlier to 09:59:30 -> 2.5m lag
      callerErr.occurredAt = new Date('2026-12-10T09:59:30.000Z');
      // Still within [-2m, +10m]? Wait: caller at 09:59:30 is 2.5m BEFORE dbEvt (outside -2m!).
      // So put one caller symptom at 09:59:30 (earliest) and another at 10:02:10 (within [-2m, +10m])
      const callerErr2 = makeEventDoc({
        service: 'checkout-service',
        occurredAt: new Date('2026-12-10T10:02:10.000Z')
      });

      const hypotheses = analyzeEvents([callerErr, dbEvt, callerErr2]);
      expect(hypotheses[0].ruleId).toBe('DB_POOL_EXHAUSTION');
      // 40 + 25 + 10 - 15 = 60 -> possible
      expect(hypotheses[0].confidenceScore).toBe(60);
      expect(hypotheses[0].confidenceTier).toBe('possible');
      expect(hypotheses[0].missingSignals).toContain('datastore_saturation_lagged_caller_errors');
    });
  });

  describe('Rule 3: DOWNSTREAM_DEPENDENCY_OUTAGE', () => {
    test('scores 90 (probable) when dependency timeout + circuit breaker + caller cascade + traceId align', () => {
      const depEvt = makeEventDoc({
        service: 'payment-gateway-external',
        category: 'dependency',
        severity: 'critical',
        eventType: 'upstream_timeout',
        causalRole: 'dependency_failure',
        namespacedTraceId: 'trace:production:tr-pay-1',
        occurredAt: new Date('2026-12-10T10:00:00.000Z'),
        attributes: { httpStatus: 504, timeoutPct: 45, targetService: 'payment-gateway-external' }
      });
      const breakerEvt = makeEventDoc({
        service: 'payment-service',
        category: 'dependency',
        severity: 'high',
        eventType: 'circuit_breaker_open',
        causalRole: 'dependency_failure',
        occurredAt: new Date('2026-12-10T10:00:15.000Z'),
        attributes: { circuitState: 'open', targetService: 'payment-gateway-external' }
      });
      const callerErr = makeEventDoc({
        service: 'payment-service',
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        causalRole: 'symptom',
        namespacedTraceId: 'trace:production:tr-pay-1',
        occurredAt: new Date('2026-12-10T10:00:30.000Z')
      });

      const hypotheses = analyzeEvents([depEvt, breakerEvt, callerErr]);
      expect(hypotheses[0]).toMatchObject({
        ruleId: 'DOWNSTREAM_DEPENDENCY_OUTAGE',
        suspectedService: 'payment-gateway-external',
        confidenceScore: 90,
        confidenceTier: 'probable'
      });
    });

    test('applies caller-deploy confounder penalty (-15) and no-cascade guard', () => {
      const depOnly = makeEventDoc({
        service: 'payment-gateway-external',
        category: 'dependency',
        eventType: 'upstream_timeout',
        causalRole: 'dependency_failure',
        occurredAt: new Date('2026-12-10T10:05:00.000Z')
      });
      const noCascade = analyzeEvents([depOnly]);
      expect(noCascade[0].confidenceScore).toBe(35);
      expect(noCascade[0].confidenceTier).toBe('insufficient_evidence');
      expect(noCascade[0].missingSignals).toContain('no_upstream_caller_error_cascade');

      const callerDeploy = makeEventDoc({
        service: 'payment-service',
        category: 'deploy',
        severity: 'info',
        eventType: 'deploy_completed',
        causalRole: 'trigger_candidate',
        occurredAt: new Date('2026-12-10T10:00:00.000Z')
      });
      const callerErr = makeEventDoc({
        service: 'payment-service',
        category: 'error',
        eventType: 'http_5xx_burst',
        causalRole: 'symptom',
        occurredAt: new Date('2026-12-10T10:05:20.000Z')
      });
      const withConfounder = analyzeEvents([callerDeploy, depOnly, callerErr]);
      const depHyp = withConfounder.find((h) => h.ruleId === 'DOWNSTREAM_DEPENDENCY_OUTAGE');
      expect(depHyp.confidenceScore).toBe(45); // 35 + 25 - 15
      expect(depHyp.confidenceTier).toBe('possible');
      expect(depHyp.missingSignals).toContain('recent_caller_deployment_may_be_confounder');
    });
  });

  describe('Rule 4: CACHE_FAILURE_OR_STAMPEDE', () => {
    test('scores 88 (probable) with cache failure + caller latency surge + DB stampede', () => {
      const cacheEvt = makeEventDoc({
        service: 'redis-cache',
        category: 'infra',
        severity: 'critical',
        eventType: 'cache_disconnected',
        causalRole: 'dependency_failure',
        occurredAt: new Date('2026-12-10T10:00:00.000Z')
      });
      const authLatency = makeEventDoc({
        service: 'auth-service',
        category: 'metric_anomaly',
        eventType: 'latency_p99_spike',
        causalRole: 'symptom',
        occurredAt: new Date('2026-12-10T10:01:00.000Z'),
        attributes: { p99LatencyMs: 1850 }
      });
      const dbStampede = makeEventDoc({
        service: 'postgres-primary',
        category: 'metric_anomaly',
        eventType: 'db_load_spike',
        causalRole: 'dependency_failure',
        occurredAt: new Date('2026-12-10T10:01:30.000Z'),
        attributes: { poolActive: 80, poolMax: 100 }
      });

      const hypotheses = analyzeEvents([cacheEvt, authLatency, dbStampede]);
      expect(hypotheses[0]).toMatchObject({
        ruleId: 'CACHE_FAILURE_OR_STAMPEDE',
        suspectedService: 'redis-cache',
        confidenceScore: 88,
        confidenceTier: 'probable'
      });
    });

    test('applies DB-preceded penalty (-15) and no-cascade guard', () => {
      const cacheOnly = makeEventDoc({
        service: 'redis-cache',
        category: 'infra',
        eventType: 'cache_disconnected',
        causalRole: 'dependency_failure',
        occurredAt: new Date('2026-12-10T10:05:00.000Z')
      });
      const noCascade = analyzeEvents([cacheOnly]);
      expect(noCascade[0].confidenceScore).toBe(35);
      expect(noCascade[0].confidenceTier).toBe('insufficient_evidence');

      const earlierDb = makeEventDoc({
        service: 'postgres-primary',
        category: 'metric_anomaly',
        eventType: 'db_load_spike',
        causalRole: 'dependency_failure',
        occurredAt: new Date('2026-12-10T10:00:00.000Z')
      });
      const penalized = analyzeEvents([earlierDb, cacheOnly]);
      const cacheHyp = penalized.find((h) => h.ruleId === 'CACHE_FAILURE_OR_STAMPEDE');
      // 35 + 18 - 15 = 38 (insufficient_evidence)
      expect(cacheHyp.confidenceScore).toBe(38);
      expect(cacheHyp.missingSignals).toContain('db_degradation_preceded_cache_anomaly');
    });
  });

  describe('Rule 5: TRAFFIC_SURGE_RATE_LIMIT', () => {
    test('scores 85 (probable) with gateway 429 burst + downstream saturation + isolation bonus', () => {
      const gwEvt = makeEventDoc({
        service: 'api-gateway',
        category: 'metric_anomaly',
        severity: 'high',
        eventType: 'rate_limit_exceeded',
        causalRole: 'symptom',
        occurredAt: new Date('2026-12-10T10:00:00.000Z'),
        attributes: { httpStatus: 429, rpsMultiplier: 4.1, rateLimitedCount: 450 }
      });
      const checkoutErr = makeEventDoc({
        service: 'checkout-service',
        category: 'error',
        eventType: 'http_5xx_burst',
        causalRole: 'symptom',
        occurredAt: new Date('2026-12-10T10:02:00.000Z')
      });

      const hypotheses = analyzeEvents([gwEvt, checkoutErr]);
      expect(hypotheses[0]).toMatchObject({
        ruleId: 'TRAFFIC_SURGE_RATE_LIMIT',
        suspectedService: 'api-gateway',
        confidenceScore: 85,
        confidenceTier: 'probable'
      });
    });

    test('applies competing trigger penalty (-25) when deploy is present, and no-cascade guard when isolated', () => {
      const gwEvt = makeEventDoc({
        service: 'api-gateway',
        category: 'metric_anomaly',
        eventType: 'traffic_spike',
        causalRole: 'symptom',
        occurredAt: new Date('2026-12-10T10:01:00.000Z'),
        attributes: { rpsMultiplier: 3.5 }
      });
      const isolated = analyzeEvents([gwEvt]);
      expect(isolated[0].confidenceScore).toBe(39);
      expect(isolated[0].missingSignals).toContain('no_downstream_service_saturation_observed');

      const deploy = makeEventDoc({
        service: 'checkout-service',
        category: 'deploy',
        severity: 'info',
        eventType: 'deploy_completed',
        causalRole: 'trigger_candidate',
        occurredAt: new Date('2026-12-10T10:00:00.000Z')
      });
      const checkoutErr = makeEventDoc({
        service: 'checkout-service',
        category: 'error',
        eventType: 'http_5xx_burst',
        causalRole: 'symptom',
        occurredAt: new Date('2026-12-10T10:02:00.000Z')
      });
      const penalized = analyzeEvents([deploy, gwEvt, checkoutErr]);
      const trafficHyp = penalized.find((h) => h.ruleId === 'TRAFFIC_SURGE_RATE_LIMIT');
      expect(trafficHyp.confidenceScore).toBe(50); // 35 + 25 + 15 - 25
      expect(trafficHyp.confidenceTier).toBe('possible');
      expect(trafficHyp.missingSignals).toContain('competing_deploy_or_infra_failure_detected');
    });
  });

  describe('Independence Gate & Confirmed Lock', () => {
    test('duplicate fingerprints or high occurrenceCount never inflate independentSignalCount', () => {
      const dupA = makeEventDoc({
        service: 'postgres-primary',
        category: 'infra',
        eventType: 'db_pool_exhausted',
        causalRole: 'dependency_failure',
        fingerprint: 'same-fp-12345678',
        occurrenceCount: 50,
        occurredAt: new Date('2026-12-10T10:00:00.000Z')
      });
      const dupB = makeEventDoc({
        service: 'postgres-primary',
        category: 'infra',
        eventType: 'db_pool_exhausted',
        causalRole: 'dependency_failure',
        fingerprint: 'same-fp-12345678',
        occurrenceCount: 1,
        occurredAt: new Date('2026-12-10T10:03:00.000Z')
      });

      const hypotheses = analyzeEvents([dupA, dupB]);
      expect(hypotheses[0].independentSignalCount).toBe(1);
      expect(hypotheses[0].uniqueFingerprints).toEqual(['same-fp-12345678']);
      expect(hypotheses[0].confidenceScore).toBeLessThanOrEqual(39);
      expect(hypotheses[0].confidenceTier).toBe('insufficient_evidence');
    });

    test('buildUpdatedAssessment protects confirmed status and flags higher-scoring competing evidence', () => {
      const existingConfirmed = {
        status: 'confirmed',
        primaryHypothesisId: 'BAD_DEPLOYMENT',
        confirmedBy: 'sre-alice',
        confirmedAt: new Date('2026-12-10T10:10:00.000Z'),
        confirmationNote: 'Verified rollback fixed errors',
        hypotheses: [{ ruleId: 'BAD_DEPLOYMENT', dismissed: false }]
      };

      const computed = [
        {
          ruleId: 'DB_POOL_EXHAUSTION',
          title: 'DB Pool',
          suspectedService: 'postgres-primary',
          confidenceScore: 95,
          confidenceTier: 'probable',
          summary: '95',
          supportingEventIds: [],
          uniqueFingerprints: ['a', 'b'],
          independentSignalCount: 2,
          evidenceSignals: [],
          missingSignals: [],
          dismissed: false
        },
        {
          ruleId: 'BAD_DEPLOYMENT',
          title: 'Bad Deploy',
          suspectedService: 'checkout-service',
          confidenceScore: 75,
          confidenceTier: 'probable',
          summary: '75',
          supportingEventIds: [],
          uniqueFingerprints: ['c', 'd'],
          independentSignalCount: 2,
          evidenceSignals: [],
          missingSignals: [],
          dismissed: false
        }
      ];

      const next = buildUpdatedAssessment(existingConfirmed, computed);
      expect(next.status).toBe('confirmed');
      expect(next.primaryHypothesisId).toBe('BAD_DEPLOYMENT');
      expect(next.confirmedBy).toBe('sre-alice');
      expect(next.hasNewCompetingEvidence).toBe(true);
      expect(next.competingHypothesisRuleId).toBe('DB_POOL_EXHAUSTION');
    });
  });
});
