const request = require('supertest');
const { createApp } = require('../src/app');
const { Incident } = require('../src/models');
const { setupTestDb, clearTestDb, teardownTestDb } = require('./setup');

describe('Module 4 Integration Tests: Root Cause Inference, Confirmation Guardrails & Reanalysis', () => {
  const app = createApp({ CORS_ORIGIN: 'http://localhost:5173', JSON_BODY_LIMIT: '1mb' });

  beforeAll(async () => {
    await setupTestDb();
  });

  afterEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  test('evaluates BAD_DEPLOYMENT automatically when preceding deploy and 5xx spike correlate', async () => {
    await request(app).post('/api/events').send({
      source: 'ci-cd',
      service: 'checkout-service',
      environment: 'production',
      category: 'deploy',
      severity: 'info',
      eventType: 'deploy_completed',
      message: 'Deployed checkout-service v2.14.0',
      deploymentId: 'v2.14.0',
      occurredAt: '2026-12-10T10:00:00.000Z'
    });

    const errRes = await request(app).post('/api/events').send({
      source: 'app-logger',
      service: 'checkout-service',
      environment: 'production',
      category: 'error',
      severity: 'high',
      eventType: 'http_5xx_burst',
      message: 'Checkout order validation crashed',
      deploymentId: 'v2.14.0',
      occurredAt: '2026-12-10T10:02:00.000Z',
      attributes: { errorRatePct: 18.4 }
    });

    expect(errRes.status).toBe(201);
    const incident = errRes.body.incident;
    expect(incident.rootCauseAssessment.status).toBe('probable');
    expect(incident.rootCauseAssessment.primaryHypothesisId).toBe('BAD_DEPLOYMENT');
    expect(incident.rootCauseAssessment.hypotheses[0]).toMatchObject({
      ruleId: 'BAD_DEPLOYMENT',
      confidenceScore: 92,
      confidenceTier: 'probable',
      independentSignalCount: 2
    });

    // Verify GET /api/incidents/:id includes full rootCauseAssessment
    const getRes = await request(app).get(`/api/incidents/${incident._id}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.incident.rootCauseAssessment.primaryHypothesisId).toBe('BAD_DEPLOYMENT');
  });

  test('deferred batch reanalysis computes DB_POOL_EXHAUSTION once per touched incident', async () => {
    const batchRes = await request(app)
      .post('/api/events/batch')
      .send({
        events: [
          {
            source: 'db-monitor',
            service: 'postgres-primary',
            environment: 'production',
            category: 'infra',
            severity: 'critical',
            eventType: 'db_pool_exhausted',
            message: 'Postgres connection pool exhausted',
            occurredAt: '2026-12-10T10:00:00.000Z',
            attributes: { poolActive: 100, poolMax: 100, queuedConnections: 12 }
          },
          {
            source: 'app-logger',
            service: 'checkout-service',
            environment: 'production',
            category: 'error',
            severity: 'high',
            eventType: 'http_5xx_burst',
            message: 'DB connection timeout after 2500ms',
            occurredAt: '2026-12-10T10:01:00.000Z',
            attributes: { dbWaitMs: 2500 }
          },
          {
            source: 'app-logger',
            service: 'payment-service',
            environment: 'production',
            category: 'error',
            severity: 'high',
            eventType: 'http_5xx_burst',
            message: 'Payment DB timeout',
            occurredAt: '2026-12-10T10:01:30.000Z'
          }
        ]
      });

    expect(batchRes.status).toBe(201);
    expect(batchRes.body.affectedIncidents).toHaveLength(1);
    const inc = batchRes.body.affectedIncidents[0];
    expect(inc.rootCauseAssessment.status).toBe('probable');
    expect(inc.rootCauseAssessment.primaryHypothesisId).toBe('DB_POOL_EXHAUSTION');
    expect(inc.rootCauseAssessment.hypotheses[0].confidenceScore).toBe(95);
  });

  test('blocks confirmation with 422 when evidence is insufficient or only repeated identical fingerprints exist', async () => {
    // Two identical 5xx bursts > 2m apart -> 2 Event docs, 1 unique fingerprint -> insufficient_evidence
    const r1 = await request(app).post('/api/events').send({
      source: 'app-logger',
      service: 'checkout-service',
      environment: 'production',
      category: 'error',
      severity: 'high',
      eventType: 'http_5xx_burst',
      message: 'Failed processing order 1001',
      occurredAt: '2026-12-10T10:00:00.000Z'
    });
    const r2 = await request(app).post('/api/events').send({
      source: 'app-logger',
      service: 'checkout-service',
      environment: 'production',
      category: 'error',
      severity: 'high',
      eventType: 'http_5xx_burst',
      message: 'Failed processing order 1002',
      occurredAt: '2026-12-10T10:03:00.000Z'
    });

    const incidentId = r2.body.incident._id;
    expect(r2.body.incident.uniqueEventCount).toBe(2);
    expect(r2.body.incident.rootCauseAssessment.status).toBe('insufficient_evidence');

    const confirmRes = await request(app)
      .post(`/api/incidents/${incidentId}/root-cause/confirm`)
      .send({ ruleId: 'BAD_DEPLOYMENT', action: 'confirm' });

    expect(confirmRes.status).toBe(422);
    expect(confirmRes.body.error.code).toBe('INSUFFICIENT_EVIDENCE_FOR_CONFIRMATION');

    // Also test a 'possible' (score 50 < 65) hypothesis cannot be confirmed -> 422
    const gwRes = await request(app).post('/api/events/batch').send({
      events: [
        {
          source: 'ci-cd',
          service: 'catalog-service',
          environment: 'staging',
          category: 'deploy',
          severity: 'info',
          eventType: 'deploy_completed',
          message: 'Deployed catalog-service',
          occurredAt: '2026-12-10T10:00:00.000Z'
        },
        {
          source: 'api-gateway',
          service: 'api-gateway',
          environment: 'staging',
          category: 'metric_anomaly',
          severity: 'high',
          eventType: 'traffic_spike',
          message: 'Traffic 3.5x normal',
          occurredAt: '2026-12-10T10:01:00.000Z',
          attributes: { rpsMultiplier: 3.5 }
        },
        {
          source: 'app-logger',
          service: 'catalog-service',
          environment: 'staging',
          category: 'error',
          severity: 'high',
          eventType: 'http_5xx_burst',
          message: 'Catalog 5xx',
          occurredAt: '2026-12-10T10:02:00.000Z'
        }
      ]
    });
    const stagingIncId = gwRes.body.affectedIncidents[0]._id;
    const possibleTrafficConfirm = await request(app)
      .post(`/api/incidents/${stagingIncId}/root-cause/confirm`)
      .send({ ruleId: 'TRAFFIC_SURGE_RATE_LIMIT', action: 'confirm' });

    expect(possibleTrafficConfirm.status).toBe(422);
    expect(possibleTrafficConfirm.body.error.code).toBe('INSUFFICIENT_EVIDENCE_FOR_CONFIRMATION');
  });

  test('supports human confirmation, enforces confirmed lock across new events/reanalyze, flags competing evidence, and supports dismiss/unconfirm', async () => {
    // 1. Trigger BAD_DEPLOYMENT (score 75: 35 + 15 + 25 + 10 - 10 = 75 without quantitative metric -> wait: errorRatePct absent is -10, high sev is +10 -> 75!)
    await request(app).post('/api/events').send({
      source: 'ci-cd',
      service: 'checkout-service',
      environment: 'production',
      category: 'deploy',
      severity: 'info',
      eventType: 'deploy_completed',
      message: 'Deployed v2.14.0',
      occurredAt: '2026-12-10T10:00:00.000Z'
    });
    const errRes = await request(app).post('/api/events').send({
      source: 'app-logger',
      service: 'checkout-service',
      environment: 'production',
      category: 'error',
      severity: 'high',
      eventType: 'http_5xx_burst',
      message: 'Checkout 5xx burst',
      occurredAt: '2026-12-10T10:02:00.000Z'
    });

    const incidentId = errRes.body.incident._id;
    expect(errRes.body.incident.rootCauseAssessment.status).toBe('probable');

    // 2. Human confirms BAD_DEPLOYMENT
    const confirmRes = await request(app)
      .post(`/api/incidents/${incidentId}/root-cause/confirm`)
      .send({
        ruleId: 'BAD_DEPLOYMENT',
        action: 'confirm',
        actor: 'sre-alice',
        note: 'Verified commit introduced regression'
      });

    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.incident.rootCauseAssessment).toMatchObject({
      status: 'confirmed',
      primaryHypothesisId: 'BAD_DEPLOYMENT',
      confirmedBy: 'sre-alice',
      confirmationNote: 'Verified commit introduced regression',
      hasNewCompetingEvidence: false
    });

    // Second confirm returns 409 ROOT_CAUSE_ALREADY_CONFIRMED
    const dupConfirm = await request(app)
      .post(`/api/incidents/${incidentId}/root-cause/confirm`)
      .send({ ruleId: 'BAD_DEPLOYMENT', action: 'confirm' });
    expect(dupConfirm.status).toBe(409);
    expect(dupConfirm.body.error.code).toBe('ROOT_CAUSE_ALREADY_CONFIRMED');

    // 3. New higher-scoring DB_POOL_EXHAUSTION evidence arrives on the same incident
    await request(app).post('/api/events').send({
      source: 'db-monitor',
      service: 'postgres-primary',
      environment: 'production',
      category: 'infra',
      severity: 'critical',
      eventType: 'db_pool_exhausted',
      message: 'Connection pool exhausted',
      occurredAt: '2026-12-10T10:03:00.000Z',
      attributes: { poolActive: 100, poolMax: 100, queuedConnections: 10 }
    });
    const extraCaller = await request(app).post('/api/events').send({
      source: 'app-logger',
      service: 'payment-service',
      environment: 'production',
      category: 'error',
      severity: 'high',
      eventType: 'http_5xx_burst',
      message: 'DB wait timeout',
      occurredAt: '2026-12-10T10:03:30.000Z',
      attributes: { dbWaitMs: 3000 }
    });

    // Confirmed assessment remains locked, but competing evidence is flagged non-destructively!
    const lockedAssessment = extraCaller.body.incident.rootCauseAssessment;
    expect(lockedAssessment.status).toBe('confirmed');
    expect(lockedAssessment.primaryHypothesisId).toBe('BAD_DEPLOYMENT');
    expect(lockedAssessment.confirmedBy).toBe('sre-alice');
    expect(lockedAssessment.hasNewCompetingEvidence).toBe(true);
    expect(lockedAssessment.competingHypothesisRuleId).toBe('DB_POOL_EXHAUSTION');

    // Explicit POST /reanalyze also preserves lock
    const reanalyzeRes = await request(app).post(`/api/incidents/${incidentId}/reanalyze`).send();
    expect(reanalyzeRes.status).toBe(200);
    expect(reanalyzeRes.body.rootCauseAssessment.status).toBe('confirmed');
    expect(reanalyzeRes.body.rootCauseAssessment.primaryHypothesisId).toBe('BAD_DEPLOYMENT');
    expect(reanalyzeRes.body.rootCauseAssessment.hasNewCompetingEvidence).toBe(true);

    // Cannot dismiss locked confirmed hypothesis directly -> 409
    const badDismiss = await request(app)
      .post(`/api/incidents/${incidentId}/root-cause/confirm`)
      .send({ ruleId: 'BAD_DEPLOYMENT', action: 'dismiss' });
    expect(badDismiss.status).toBe(409);

    // 4. Unconfirm unlocks and promotes the highest-scoring hypothesis (DB_POOL_EXHAUSTION)
    const unconfirmRes = await request(app)
      .post(`/api/incidents/${incidentId}/root-cause/confirm`)
      .send({
        ruleId: 'BAD_DEPLOYMENT',
        action: 'unconfirm',
        actor: 'sre-bob',
        note: 'Re-evaluating DB saturation'
      });
    expect(unconfirmRes.status).toBe(200);
    expect(unconfirmRes.body.incident.rootCauseAssessment.status).toBe('probable');
    expect(unconfirmRes.body.incident.rootCauseAssessment.primaryHypothesisId).toBe(
      'DB_POOL_EXHAUSTION'
    );
    expect(unconfirmRes.body.incident.rootCauseAssessment.confirmedBy).toBeNull();

    // 5. Dismiss DB_POOL_EXHAUSTION -> falls back to BAD_DEPLOYMENT
    const dismissRes = await request(app)
      .post(`/api/incidents/${incidentId}/root-cause/confirm`)
      .send({ ruleId: 'DB_POOL_EXHAUSTION', action: 'dismiss' });
    expect(dismissRes.status).toBe(200);
    expect(dismissRes.body.incident.rootCauseAssessment.primaryHypothesisId).toBe('BAD_DEPLOYMENT');
  });
});
