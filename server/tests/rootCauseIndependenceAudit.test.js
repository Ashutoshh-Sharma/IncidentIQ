const request = require('supertest');
const { createApp } = require('../src/app');
const { Event, Incident } = require('../src/models');
const { SCENARIOS } = require('../src/services/simulationService');
const { analyzeEvents } = require('../src/services/rootCauseEngine');
const { computeFingerprint } = require('../src/services/eventNormalizer');
const { setupTestDb, clearTestDb, teardownTestDb } = require('./setup');

describe('Root-Cause Evidence Independence Audit & Regression Suite', () => {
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

  test('all 5 real simulator scenarios never auto-confirm root cause', async () => {
    for (const scenario of SCENARIOS) {
      const res = await request(app)
        .post('/api/simulations/run')
        .send({ scenarioId: scenario.id, environment: 'sandbox' });

      expect(res.status).toBe(201);
      const assessment = res.body.primaryIncident.rootCauseAssessment;
      expect(assessment.status).not.toBe('confirmed');
      expect(assessment.confirmedBy).toBeNull();
      expect(assessment.confirmedAt).toBeNull();

      await request(app).post('/api/simulations/reset').send({ runId: res.body.runId });
    }
  });

  test('real bad-checkout-deployment scenario counts collapsed 5xx occurrences as 1 fingerprint (not inflated)', async () => {
    const res = await request(app)
      .post('/api/simulations/run')
      .send({ scenarioId: 'bad-checkout-deployment', environment: 'sandbox' });

    expect(res.status).toBe(201);
    const incident = res.body.primaryIncident;
    expect(incident.eventCount).toBe(4); // 1 deploy + 2 collapsed 5xx + 1 gateway latency
    expect(incident.uniqueEventCount).toBe(3);

    const badDeploy = incident.rootCauseAssessment.hypotheses.find(
      (h) => h.ruleId === 'BAD_DEPLOYMENT'
    );
    expect(badDeploy).toBeDefined();
    expect(badDeploy.confidenceScore).toBe(92);
    expect(badDeploy.confidenceTier).toBe('probable');
    expect(badDeploy.uniqueFingerprints).toHaveLength(3);
    expect(badDeploy.independentSignalCount).toBe(3);
  });

  test('duplicate deployment events with identical fingerprints count as one independent fingerprint and do not inflate score', async () => {
    const scenario = SCENARIOS.find((s) => s.id === 'bad-checkout-deployment');
    const anchorMs = Date.now();
    const baseEvents = scenario.buildEvents({
      runId: 'sim-audit-dupdeploy',
      environment: 'production',
      anchorMs
    });

    // Take deploy event (index 0) and first error event (index 1) and send 3 identical deploy events
    const deployTemplate = baseEvents[0];
    const errorTemplate = baseEvents[1];

    const res = await request(app)
      .post('/api/events/batch')
      .send({
        events: [
          { ...deployTemplate, externalEventId: 'audit-dep-1', occurredAt: new Date(anchorMs - 7 * 60000).toISOString() },
          { ...deployTemplate, externalEventId: 'audit-dep-2', occurredAt: new Date(anchorMs - 6.5 * 60000).toISOString() },
          { ...deployTemplate, externalEventId: 'audit-dep-3', occurredAt: new Date(anchorMs - 6 * 60000).toISOString() },
          { ...errorTemplate, externalEventId: 'audit-err-1', occurredAt: new Date(anchorMs - 4 * 60000).toISOString() }
        ]
      });

    expect(res.status).toBe(201);
    const incident = res.body.affectedIncidents[0];
    // 3 non-collapsed deploys + 1 error = 4 Event docs
    expect(incident.uniqueEventCount).toBe(4);

    const badDeploy = incident.rootCauseAssessment.hypotheses.find(
      (h) => h.ruleId === 'BAD_DEPLOYMENT'
    );
    expect(badDeploy).toBeDefined();
    // 3 identical deploys share 1 fingerprint + 1 error fingerprint = exactly 2 independent signals
    expect(badDeploy.uniqueFingerprints).toHaveLength(2);
    expect(badDeploy.independentSignalCount).toBe(2);
    expect(badDeploy.confidenceScore).toBe(92);
  });

  test('repeated DB saturation occurrences and duplicate fingerprints fail Independence Gate and block 422 confirmation', async () => {
    const scenario = SCENARIOS.find((s) => s.id === 'db-pool-exhaustion');
    const anchorMs = Date.now();
    const dbEventTemplate = scenario.buildEvents({
      runId: 'sim-audit-dbrepeat',
      environment: 'production',
      anchorMs
    })[0];

    // Send 3 DB pool events > 2m apart (separate Event docs, same fingerprint) with zero caller cascades
    const res = await request(app)
      .post('/api/events/batch')
      .send({
        events: [
          { ...dbEventTemplate, externalEventId: 'db-rep-1', occurredAt: new Date(anchorMs - 8 * 60000).toISOString() },
          { ...dbEventTemplate, externalEventId: 'db-rep-2', occurredAt: new Date(anchorMs - 5 * 60000).toISOString() },
          { ...dbEventTemplate, externalEventId: 'db-rep-3', occurredAt: new Date(anchorMs - 2 * 60000).toISOString() }
        ]
      });

    expect(res.status).toBe(201);
    const incident = res.body.affectedIncidents[0];
    expect(incident.uniqueEventCount).toBe(3);

    const dbHyp = incident.rootCauseAssessment.hypotheses.find(
      (h) => h.ruleId === 'DB_POOL_EXHAUSTION'
    );
    expect(dbHyp).toBeDefined();
    expect(dbHyp.uniqueFingerprints).toHaveLength(1);
    expect(dbHyp.independentSignalCount).toBe(1);
    expect(dbHyp.confidenceScore).toBeLessThanOrEqual(39);
    expect(dbHyp.confidenceTier).toBe('insufficient_evidence');
    expect(dbHyp.missingSignals).toEqual(
      expect.arrayContaining([
        'no_downstream_caller_timeout_or_5xx_observed',
        'insufficient_independent_signals'
      ])
    );

    const confirmRes = await request(app)
      .post(`/api/incidents/${incident._id}/root-cause/confirm`)
      .send({ ruleId: 'DB_POOL_EXHAUSTION', action: 'confirm' });

    expect(confirmRes.status).toBe(422);
    expect(confirmRes.body.error.code).toBe('INSUFFICIENT_EVIDENCE_FOR_CONFIRMATION');
  });

  test('ambiguous-isolated-errors scenario remains insufficient_evidence even with extra repeated errors and rejects confirmation with 422', async () => {
    const simRes = await request(app)
      .post('/api/simulations/run')
      .send({ scenarioId: 'ambiguous-isolated-errors', environment: 'sandbox' });

    expect(simRes.status).toBe(201);
    const incidentId = simRes.body.primaryIncident._id;
    expect(simRes.body.primaryIncident.rootCauseAssessment.status).toBe('insufficient_evidence');

    const confirmRes = await request(app)
      .post(`/api/incidents/${incidentId}/root-cause/confirm`)
      .send({ ruleId: 'BAD_DEPLOYMENT', action: 'confirm' });
    expect(confirmRes.status).toBe(422);
    expect(confirmRes.body.error.code).toBe('INSUFFICIENT_EVIDENCE_FOR_CONFIRMATION');
  });

  test('distinct causal role or service gate rejects single-service single-role events even with 2 distinct fingerprints', async () => {
    // Two distinct fingerprints on checkout-service BOTH with causalRole: 'symptom'
    const fp1 = computeFingerprint({
      environment: 'production',
      service: 'checkout-service',
      eventType: 'http_5xx_burst',
      message: 'Checkout 500'
    });
    const fp2 = computeFingerprint({
      environment: 'production',
      service: 'checkout-service',
      eventType: 'latency_p99_spike',
      message: 'Checkout latency spike'
    });

    const inc = await Incident.create({
      title: 'checkout-service single-role gate check',
      severity: 'sev2',
      environment: 'production',
      primaryService: 'checkout-service',
      affectedServices: ['checkout-service'],
      startedAt: new Date('2026-12-10T10:00:00.000Z'),
      lastEventAt: new Date('2026-12-10T10:02:00.000Z'),
      eventCount: 2,
      uniqueEventCount: 2,
      rootCauseAssessment: {
        status: 'probable',
        primaryHypothesisId: 'BAD_DEPLOYMENT',
        hypotheses: [
          {
            ruleId: 'BAD_DEPLOYMENT',
            title: 'Artificially seeded single-role hypothesis',
            suspectedService: 'checkout-service',
            confidenceScore: 80,
            confidenceTier: 'probable',
            summary: 'Should fail server-side gate',
            supportingEventIds: [],
            uniqueFingerprints: [fp1, fp2],
            independentSignalCount: 2,
            evidenceSignals: [],
            missingSignals: [],
            dismissed: false
          }
        ]
      }
    });

    const e1 = await Event.create({
      incidentId: inc._id,
      source: 'app-logger',
      service: 'checkout-service',
      environment: 'production',
      category: 'error',
      severity: 'high',
      eventType: 'http_5xx_burst',
      message: 'Checkout 500',
      occurredAt: new Date('2026-12-10T10:00:00.000Z'),
      lastSeenAt: new Date('2026-12-10T10:00:00.000Z'),
      fingerprint: fp1,
      causalRole: 'symptom',
      correlationReason: 'Seeded'
    });
    const e2 = await Event.create({
      incidentId: inc._id,
      source: 'app-logger',
      service: 'checkout-service',
      environment: 'production',
      category: 'metric_anomaly',
      severity: 'high',
      eventType: 'latency_p99_spike',
      message: 'Checkout latency spike',
      occurredAt: new Date('2026-12-10T10:02:00.000Z'),
      lastSeenAt: new Date('2026-12-10T10:02:00.000Z'),
      fingerprint: fp2,
      causalRole: 'symptom',
      correlationReason: 'Seeded'
    });

    await Incident.updateOne(
      { _id: inc._id },
      { $set: { 'rootCauseAssessment.hypotheses.0.supportingEventIds': [e1._id, e2._id] } }
    );

    // Pure engine produces no BAD_DEPLOYMENT without a trigger_candidate
    expect(analyzeEvents([e1.toObject(), e2.toObject()])).toEqual([]);

    // Server-side confirmation check ALSO rejects because both events share 1 role and 1 service
    const confirmRes = await request(app)
      .post(`/api/incidents/${inc._id}/root-cause/confirm`)
      .send({ ruleId: 'BAD_DEPLOYMENT', action: 'confirm' });

    expect(confirmRes.status).toBe(422);
    expect(confirmRes.body.error.code).toBe('INSUFFICIENT_EVIDENCE_FOR_CONFIRMATION');
    expect(confirmRes.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'independentSignalCount' })
      ])
    );
  });

  test('hypothesis counts actual unique fingerprints rather than matched rule signals or supporting event row count', async () => {
    const scenario = SCENARIOS.find((s) => s.id === 'bad-checkout-deployment');
    const anchorMs = Date.now();
    const baseEvents = scenario.buildEvents({
      runId: 'sim-fp-display-audit',
      environment: 'production',
      anchorMs
    });

    const deployTemplate = baseEvents[0];
    const errorTemplate = baseEvents[1];

    // 4 repeated deploy docs (same fingerprint) + 1 error doc = 5 supporting Event rows,
    // 5 matched evidenceSignals, but ONLY 2 actual unique fingerprints.
    const res = await request(app)
      .post('/api/events/batch')
      .send({
        events: [
          {
            ...deployTemplate,
            externalEventId: 'fp-dep-1',
            occurredAt: new Date(anchorMs - 9 * 60000).toISOString()
          },
          {
            ...deployTemplate,
            externalEventId: 'fp-dep-2',
            occurredAt: new Date(anchorMs - 8 * 60000).toISOString()
          },
          {
            ...deployTemplate,
            externalEventId: 'fp-dep-3',
            occurredAt: new Date(anchorMs - 7 * 60000).toISOString()
          },
          {
            ...deployTemplate,
            externalEventId: 'fp-dep-4',
            occurredAt: new Date(anchorMs - 6 * 60000).toISOString()
          },
          {
            ...errorTemplate,
            externalEventId: 'fp-err-1',
            occurredAt: new Date(anchorMs - 4 * 60000).toISOString()
          }
        ]
      });

    expect(res.status).toBe(201);
    const incident = res.body.affectedIncidents[0];
    const hyp = incident.rootCauseAssessment.hypotheses.find(
      (h) => h.ruleId === 'BAD_DEPLOYMENT'
    );

    expect(hyp).toBeDefined();
    expect(hyp.supportingEventIds).toHaveLength(5);
    expect(hyp.evidenceSignals.length).toBeGreaterThanOrEqual(4);
    expect(hyp.uniqueFingerprints).toHaveLength(2);
    expect(new Set(hyp.uniqueFingerprints).size).toBe(2);
    expect(hyp.independentSignalCount).toBe(2);
  });
});
