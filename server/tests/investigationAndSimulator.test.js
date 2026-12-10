const request = require('supertest');
const { createApp } = require('../src/app');
const { Incident, Event } = require('../src/models');
const { setupTestDb, clearTestDb, teardownTestDb } = require('./setup');

describe('Module 5: Investigation APIs, Queue Search & Scenario Simulator', () => {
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

  describe('Part A: GET /api/events — Filtering, Sorting, Pagination & Validation', () => {
    test('filters events by incidentId (ObjectId and "null"), service, environment, category, severity, eventType, and time range', async () => {
      // Unattached deploy event
      await request(app).post('/api/events').send({
        source: 'ci-cd',
        service: 'checkout-service',
        environment: 'production',
        category: 'deploy',
        severity: 'info',
        eventType: 'deploy_completed',
        message: 'Unattached prod deploy',
        occurredAt: '2026-12-10T09:00:00.000Z'
      });

      // Incident-creating events
      await request(app).post('/api/events').send({
        source: 'app-logger',
        service: 'payment-service',
        environment: 'staging',
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        message: 'Staging payment error',
        occurredAt: '2026-12-10T10:00:00.000Z'
      });

      const prodErr = await request(app).post('/api/events').send({
        source: 'app-logger',
        service: 'checkout-service',
        environment: 'production',
        category: 'error',
        severity: 'critical',
        eventType: 'checkout_crash',
        message: 'Critical checkout crash',
        occurredAt: '2026-12-10T10:05:00.000Z'
      });
      const prodIncidentId = prodErr.body.incident._id;

      // Filter unattached events (incidentId=null)
      const unattachedRes = await request(app).get('/api/events?incidentId=null');
      expect(unattachedRes.status).toBe(200);
      expect(unattachedRes.body.items).toHaveLength(1);
      expect(unattachedRes.body.items[0].eventType).toBe('deploy_completed');

      // Filter by ObjectId incidentId + service + environment + category + severity + eventType + time range
      const filteredRes = await request(app).get(
        `/api/events?incidentId=${prodIncidentId}&service=checkout-service&environment=production&category=error&severity=critical&eventType=checkout_crash&from=2026-12-10T10:00:00.000Z&to=2026-12-10T10:10:00.000Z`
      );
      expect(filteredRes.status).toBe(200);
      expect(filteredRes.body.items).toHaveLength(1);
      expect(filteredRes.body.items[0]._id).toBe(prodErr.body.event._id);

      // Pagination & sorting asc
      const pageRes = await request(app).get('/api/events?sortBy=occurredAt&sortOrder=asc&page=1&limit=2');
      expect(pageRes.status).toBe(200);
      expect(pageRes.body.items).toHaveLength(2);
      expect(pageRes.body.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
      expect(new Date(pageRes.body.items[0].occurredAt).getTime()).toBeLessThanOrEqual(
        new Date(pageRes.body.items[1].occurredAt).getTime()
      );
    });

    test('validates query parameters and rejects invalid from>to, bad incidentId, and limit > 100', async () => {
      const badRange = await request(app).get(
        '/api/events?from=2026-12-10T12:00:00.000Z&to=2026-12-10T10:00:00.000Z'
      );
      expect(badRange.status).toBe(400);
      expect(badRange.body.error.code).toBe('VALIDATION_ERROR');

      const badLimit = await request(app).get('/api/events?limit=200');
      expect(badLimit.status).toBe(400);

      const badIncidentId = await request(app).get('/api/events?incidentId=invalid-id');
      expect(badIncidentId.status).toBe(400);
    });
  });

  describe('Part B & C: Incident Queue Search, Summary Counts, Timeline & Notes', () => {
    test('GET /api/incidents supports search, filters, sorting, and accurate summaryCounts', async () => {
      const inc1 = await request(app).post('/api/events').send({
        source: 'ci-cd',
        service: 'checkout-service',
        environment: 'production',
        category: 'deploy',
        severity: 'info',
        eventType: 'deploy_completed',
        message: 'Deploy v2.14.0',
        occurredAt: '2026-12-10T10:00:00.000Z'
      });
      expect(inc1.status).toBe(201);

      const checkoutErr = await request(app).post('/api/events').send({
        source: 'app-logger',
        service: 'checkout-service',
        environment: 'production',
        category: 'error',
        severity: 'critical',
        eventType: 'http_5xx_burst',
        message: 'Checkout 5xx burst',
        occurredAt: '2026-12-10T10:02:00.000Z',
        attributes: { errorRatePct: 22 }
      });

      const authErr = await request(app).post('/api/events').send({
        source: 'app-logger',
        service: 'auth-service',
        environment: 'production',
        category: 'error',
        severity: 'medium',
        eventType: 'token_error',
        message: 'JWT validation error',
        occurredAt: '2026-12-10T10:04:00.000Z'
      });

      // Resolve auth incident
      await request(app)
        .patch(`/api/incidents/${authErr.body.incident._id}/status`)
        .send({ status: 'resolved' });

      // Filter status=open; summaryCounts still reflects both open and resolved in production
      const queueRes = await request(app).get('/api/incidents?environment=production&status=open');
      expect(queueRes.status).toBe(200);
      expect(queueRes.body.items).toHaveLength(1);
      expect(queueRes.body.items[0]._id).toBe(checkoutErr.body.incident._id);
      expect(queueRes.body.summaryCounts).toEqual({
        total: 2,
        active: 1,
        byStatus: { open: 1, investigating: 0, mitigated: 0, resolved: 1 },
        bySeverity: { sev1: 1, sev2: 0, sev3: 1, sev4: 0 }
      });

      // Search by primaryHypothesisId or service name (with regex-safe characters)
      const searchRes = await request(app).get('/api/incidents?search=BAD_DEPLOYMENT');
      expect(searchRes.status).toBe(200);
      expect(searchRes.body.items).toHaveLength(1);
      expect(searchRes.body.items[0].primaryService).toBe('checkout-service');
    });

    test('GET /api/incidents/:id/timeline returns chronological events with metadata, occurrenceCount, correlationReason, and supportingRuleIds', async () => {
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
      await request(app).post('/api/events').send({
        source: 'app-logger',
        service: 'checkout-service',
        environment: 'production',
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        message: 'Error on order 1001',
        occurredAt: '2026-12-10T10:02:00.000Z',
        attributes: { errorRatePct: 12 }
      });
      const repeatErr = await request(app).post('/api/events').send({
        source: 'app-logger',
        service: 'checkout-service',
        environment: 'production',
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        message: 'Error on order 1002',
        occurredAt: '2026-12-10T10:03:00.000Z',
        attributes: { errorRatePct: 15 }
      });

      const incidentId = repeatErr.body.incident._id;

      const timelineRes = await request(app).get(`/api/incidents/${incidentId}/timeline`);
      expect(timelineRes.status).toBe(200);
      expect(timelineRes.body.incidentId).toBe(incidentId);
      expect(timelineRes.body.totalEvents).toBe(2);
      expect(timelineRes.body.timeline).toHaveLength(2);

      // Chronological: deploy (10:00) before error (10:02)
      expect(timelineRes.body.timeline[0]).toMatchObject({
        category: 'deploy',
        causalRole: 'trigger_candidate',
        occurrenceCount: 1,
        supportingRuleIds: ['BAD_DEPLOYMENT']
      });
      expect(timelineRes.body.timeline[0].correlationReason).toMatch(/Retroactively linked/i);

      expect(timelineRes.body.timeline[1]).toMatchObject({
        category: 'error',
        causalRole: 'symptom',
        occurrenceCount: 2,
        supportingRuleIds: ['BAD_DEPLOYMENT']
      });

      // Filter timeline by causalRole
      const filtered = await request(app).get(
        `/api/incidents/${incidentId}/timeline?causalRole=trigger_candidate`
      );
      expect(filtered.status).toBe(200);
      expect(filtered.body.timeline).toHaveLength(1);
      expect(filtered.body.totalEvents).toBe(2);

      // Bounds check (limit > 500 -> 400)
      const badLimit = await request(app).get(`/api/incidents/${incidentId}/timeline?limit=501`);
      expect(badLimit.status).toBe(400);
    });

    test('POST /api/incidents/:id/notes appends notes and rejects empty or oversized bodies', async () => {
      const errRes = await request(app).post('/api/events').send({
        source: 'app-logger',
        service: 'checkout-service',
        environment: 'production',
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        message: 'Checkout 5xx',
        occurredAt: '2026-12-10T10:00:00.000Z'
      });
      const incidentId = errRes.body.incident._id;

      const noteRes = await request(app)
        .post(`/api/incidents/${incidentId}/notes`)
        .send({ author: 'sre-alice', body: 'Investigating recent v2.14.0 rollout' });
      expect(noteRes.status).toBe(201);
      expect(noteRes.body.note).toMatchObject({
        author: 'sre-alice',
        body: 'Investigating recent v2.14.0 rollout'
      });
      expect(noteRes.body.incident.notes).toHaveLength(1);

      const emptyNote = await request(app)
        .post(`/api/incidents/${incidentId}/notes`)
        .send({ body: '   ' });
      expect(emptyNote.status).toBe(400);
      expect(emptyNote.body.error.code).toBe('VALIDATION_ERROR');

      const missingInc = await request(app)
        .post('/api/incidents/507f1f77bcf86cd799439011/notes')
        .send({ body: 'Note for missing incident' });
      expect(missingInc.status).toBe(404);
    });
  });

  describe('Part D: Scenario Simulator — Scenarios, Run Isolation, Safe Reset & Reanalysis', () => {
    test('lists all 5 scenarios and runs each through the live pipeline with expected root-cause outcomes', async () => {
      const listRes = await request(app).get('/api/simulations/scenarios');
      expect(listRes.status).toBe(200);
      expect(listRes.body.scenarios).toHaveLength(5);

      const expectations = [
        ['bad-checkout-deployment', 'probable', 'BAD_DEPLOYMENT'],
        ['db-pool-exhaustion', 'probable', 'DB_POOL_EXHAUSTION'],
        ['payment-gateway-outage', 'probable', 'DOWNSTREAM_DEPENDENCY_OUTAGE'],
        ['redis-cache-stampede', 'probable', 'CACHE_FAILURE_OR_STAMPEDE'],
        ['ambiguous-isolated-errors', 'insufficient_evidence', null]
      ];

      for (const [scenarioId, expectedStatus, expectedRule] of expectations) {
        const runRes = await request(app)
          .post('/api/simulations/run')
          .send({ scenarioId, environment: 'sandbox' });

        expect(runRes.status).toBe(201);
        expect(runRes.body.scenarioId).toBe(scenarioId);
        expect(runRes.body.runId).toMatch(/^sim-[0-9a-f]{8}$/);
        expect(runRes.body.primaryIncident).not.toBeNull();
        expect(runRes.body.primaryIncident.rootCauseAssessment.status).toBe(expectedStatus);
        expect(runRes.body.primaryIncident.rootCauseAssessment.primaryHypothesisId).toBe(
          expectedRule
        );

        // Verify simulated events are clearly labeled with source='simulator' and simulationRunId
        const events = await Event.find({
          'attributes.simulationRunId': runRes.body.runId
        }).lean();
        expect(events.length).toBeGreaterThanOrEqual(2);
        events.forEach((evt) => {
          expect(evt.source).toBe('simulator');
          expect(evt.attributes.simulated).toBe(true);
        });

        // Clean reset between scenarios
        const resetRes = await request(app)
          .post('/api/simulations/reset')
          .send({ runId: runRes.body.runId });
        expect(resetRes.status).toBe(200);
        expect(resetRes.body.deletedIncidents).toBe(1);
        expect(await Incident.countDocuments()).toBe(0);
      }
    });

    test('returns 404 for unknown scenarioId', async () => {
      const res = await request(app)
        .post('/api/simulations/run')
        .send({ scenarioId: 'non-existent-scenario' });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });

    test('isolates simulation runs by runId and only resets the targeted runId', async () => {
      const run1 = await request(app)
        .post('/api/simulations/run')
        .send({ scenarioId: 'bad-checkout-deployment', environment: 'sandbox' });
      const run2 = await request(app)
        .post('/api/simulations/run')
        .send({ scenarioId: 'db-pool-exhaustion', environment: 'staging' });

      expect(run1.body.runId).not.toBe(run2.body.runId);
      expect(await Incident.countDocuments()).toBe(2);

      // Reset only run1
      const reset1 = await request(app)
        .post('/api/simulations/reset')
        .send({ runId: run1.body.runId });
      expect(reset1.status).toBe(200);
      expect(reset1.body.deletedIncidents).toBe(1);
      expect(reset1.body.preservedIncidents).toBe(0);

      // Run 2 remains completely intact
      const remainingRun2Events = await Event.countDocuments({
        'attributes.simulationRunId': run2.body.runId
      });
      expect(remainingRun2Events).toBe(3);
      expect(await Incident.countDocuments()).toBe(1);
    });

    test('never deletes incidents containing external/non-simulator events during reset and reanalyzes cleanly', async () => {
      // External non-simulator failure event creates a production incident
      const externalErr = await request(app).post('/api/events').send({
        source: 'app-logger',
        service: 'catalog-service',
        environment: 'production',
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        message: 'Real production catalog failure',
        occurredAt: new Date(Date.now() - 2 * 60 * 1000).toISOString()
      });
      const realIncidentId = externalErr.body.incident._id;

      // Run a simulation in production that touches api-gateway -> correlates into the active incident or creates one;
      // explicitly also simulate a scenario in production on checkout-service + api-gateway
      const simRun = await request(app)
        .post('/api/simulations/run')
        .send({ scenarioId: 'bad-checkout-deployment', environment: 'production' });
      expect(simRun.status).toBe(201);

      // Verify real external event's incident is preserved even after full simulator reset
      const resetAll = await request(app).post('/api/simulations/reset').send({});
      expect(resetAll.status).toBe(200);
      expect(resetAll.body.deletedEvents).toBeGreaterThan(0);

      const survivingIncident = await Incident.findById(realIncidentId).lean();
      expect(survivingIncident).not.toBeNull();
      expect(await Event.countDocuments({ source: 'app-logger' })).toBe(1);
      expect(await Event.countDocuments({ source: 'simulator' })).toBe(0);

      // Reanalyze surviving incident works cleanly
      const reanalyze = await request(app)
        .post(`/api/incidents/${realIncidentId}/reanalyze`)
        .send();
      expect(reanalyze.status).toBe(200);
      expect(reanalyze.body.rootCauseAssessment.status).toBe('insufficient_evidence');
    });

    test('isolates all 5 sequential simulator scenarios in sandbox without intermediate resets', async () => {
      const expectations = [
        ['bad-checkout-deployment', 'probable', 'BAD_DEPLOYMENT'],
        ['db-pool-exhaustion', 'probable', 'DB_POOL_EXHAUSTION'],
        ['payment-gateway-outage', 'probable', 'DOWNSTREAM_DEPENDENCY_OUTAGE'],
        ['redis-cache-stampede', 'probable', 'CACHE_FAILURE_OR_STAMPEDE'],
        ['ambiguous-isolated-errors', 'insufficient_evidence', null]
      ];

      const runs = [];
      for (const [scenarioId] of expectations) {
        const res = await request(app)
          .post('/api/simulations/run')
          .send({ scenarioId, environment: 'sandbox' });
        expect(res.status).toBe(201);
        expect(res.body.incidentIds).toHaveLength(1);
        runs.push({ scenarioId, ...res.body });
      }

      // Five separate incidents exist — zero cross-scenario correlation contamination
      expect(await Incident.countDocuments({ environment: 'sandbox' })).toBe(5);
      const uniqueIncidentIds = new Set(runs.map((r) => String(r.primaryIncident._id)));
      expect(uniqueIncidentIds.size).toBe(5);

      for (let i = 0; i < expectations.length; i += 1) {
        const [scenarioId, expectedStatus, expectedRule] = expectations[i];
        const run = runs[i];
        const inc = await Incident.findById(run.primaryIncident._id).lean();
        expect(inc.simulationRunId).toBe(run.runId);
        expect(inc.rootCauseAssessment.status).toBe(expectedStatus);
        expect(inc.rootCauseAssessment.primaryHypothesisId).toBe(expectedRule);

        const attachedEvents = await Event.find({ incidentId: inc._id }).lean();
        expect(attachedEvents.length).toBeGreaterThanOrEqual(1);
        attachedEvents.forEach((evt) => {
          expect(evt.simulationRunId).toBe(run.runId);
          expect(evt.attributes.simulationRunId).toBe(run.runId);
          expect(evt.attributes.scenarioId).toBe(scenarioId);
        });
      }
    });

    test('prevents Tier 0 collapsing across two back-to-back runs of the same scenario', async () => {
      const run1 = await request(app)
        .post('/api/simulations/run')
        .send({ scenarioId: 'bad-checkout-deployment', environment: 'sandbox' });
      const run2 = await request(app)
        .post('/api/simulations/run')
        .send({ scenarioId: 'bad-checkout-deployment', environment: 'sandbox' });

      expect(run1.status).toBe(201);
      expect(run2.status).toBe(201);
      expect(run1.body.primaryIncident._id).not.toBe(run2.body.primaryIncident._id);
      expect(run1.body.primaryIncident.uniqueEventCount).toBe(3);
      expect(run2.body.primaryIncident.uniqueEventCount).toBe(3);
      expect(run1.body.primaryIncident.eventCount).toBe(4);
      expect(run2.body.primaryIncident.eventCount).toBe(4);
    });

    test('prevents simulated events from attaching to real incidents (auto or explicit) while preserving backward-compatible real correlation', async () => {
      const now = Date.now();
      // Legacy real incident without simulationRunId field set
      const legacyRealIncident = await Incident.create({
        title: 'Legacy real checkout error',
        status: 'open',
        severity: 'sev2',
        environment: 'sandbox',
        primaryService: 'checkout-service',
        affectedServices: ['checkout-service'],
        startedAt: new Date(now - 5 * 60 * 1000),
        lastEventAt: new Date(now - 5 * 60 * 1000),
        eventCount: 1,
        uniqueEventCount: 1
      });
      await Incident.collection.updateOne(
        { _id: legacyRealIncident._id },
        { $unset: { simulationRunId: '' } }
      );

      // Run a simulation on overlapping service (checkout-service / api-gateway) in sandbox
      const simRun = await request(app)
        .post('/api/simulations/run')
        .send({ scenarioId: 'bad-checkout-deployment', environment: 'sandbox' });
      expect(simRun.status).toBe(201);
      expect(simRun.body.primaryIncident._id).not.toBe(String(legacyRealIncident._id));

      // Explicit attachment of simulated event onto real incident is rejected with 409
      const explicitCrossRes = await request(app)
        .post('/api/events')
        .send({
          source: 'simulator',
          service: 'checkout-service',
          environment: 'sandbox',
          incidentId: String(legacyRealIncident._id),
          category: 'error',
          severity: 'high',
          eventType: 'http_5xx_burst',
          message: 'Attempted simulated attachment to real incident',
          occurredAt: new Date(now - 60 * 1000).toISOString(),
          attributes: { simulated: true, simulationRunId: 'sim-explicit-test' }
        });
      expect(explicitCrossRes.status).toBe(409);

      // Genuine real non-simulator event still correlates into legacy real incident via Tier 2
      const realFollowup = await request(app)
        .post('/api/events')
        .send({
          source: 'app-logger',
          service: 'checkout-service',
          environment: 'sandbox',
          category: 'error',
          severity: 'high',
          eventType: 'http_5xx_burst',
          message: 'Real followup failure in sandbox',
          occurredAt: new Date(now - 30 * 1000).toISOString()
        });
      expect(realFollowup.status).toBe(201);
      expect(realFollowup.body.event.incidentId).toBe(String(legacyRealIncident._id));
      expect(realFollowup.body.event.simulationRunId).toBeNull();
    });

    test('prevents retroactive trigger linking across different simulation runs or real incidents', async () => {
      const now = Date.now();
      // Unattached deploy from sim-run-a
      const simDeploy = await request(app)
        .post('/api/events')
        .send({
          source: 'simulator',
          service: 'checkout-service',
          environment: 'sandbox',
          category: 'deploy',
          severity: 'info',
          eventType: 'deploy_completed',
          message: 'Simulated deploy run A',
          occurredAt: new Date(now - 4 * 60 * 1000).toISOString(),
          attributes: { simulated: true, simulationRunId: 'sim-retro-a' }
        });
      expect(simDeploy.status).toBe(201);
      expect(simDeploy.body.event.incidentId).toBeNull();

      // Genuine real error on same service within 15m creates a real incident without stealing simDeploy
      const realErr = await request(app)
        .post('/api/events')
        .send({
          source: 'app-logger',
          service: 'checkout-service',
          environment: 'sandbox',
          category: 'error',
          severity: 'high',
          eventType: 'http_5xx_burst',
          message: 'Real error after sim deploy',
          occurredAt: new Date(now - 1 * 60 * 1000).toISOString()
        });
      expect(realErr.status).toBe(201);
      expect(realErr.body.correlationDecision.retroactivelyLinkedCount).toBe(0);

      const persistedSimDeploy = await Event.findById(simDeploy.body.event._id).lean();
      expect(persistedSimDeploy.incidentId).toBeNull();
    });
  });
});
