const request = require('supertest');
const { createApp } = require('../src/app');
const { Incident, Event } = require('../src/models');
const { setupTestDb, clearTestDb, teardownTestDb } = require('./setup');

describe('Module 3: Event Correlation Engine & Incident Lifecycle', () => {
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

  const makeEvent = (overrides = {}) => ({
    source: 'app-logger',
    service: 'checkout-service',
    environment: 'production',
    category: 'error',
    severity: 'high',
    eventType: 'http_5xx_burst',
    message: 'Checkout request failed with 500',
    occurredAt: '2026-12-10T10:00:00.000Z',
    ...overrides
  });

  const createLegacySimulatorIncident = async (overrides = {}) => {
    const {
      source = 'simulator',
      attributes = {},
      occurredAt = new Date(Date.now() - 60 * 1000).toISOString(),
      ...eventOverrides
    } = overrides;
    const response = await request(app)
      .post('/api/events')
      .send(
        makeEvent({
          ...eventOverrides,
          source,
          environment: 'sandbox',
          attributes,
          occurredAt
        })
      );

    expect(response.status).toBe(201);
    const incidentId = response.body.incident._id;
    const eventId = response.body.event._id;
    await Promise.all([
      Incident.updateOne({ _id: incidentId }, { $unset: { simulationRunId: '' } }),
      Event.updateOne({ _id: eventId }, { $unset: { simulationRunId: '' } })
    ]);

    return { incidentId, eventId };
  };

  describe('Legacy simulator isolation', () => {
    test('does not Tier 0 deduplicate a real event against a legacy simulator event', async () => {
      const occurredAt = new Date(Date.now() - 60 * 1000).toISOString();
      const legacy = await createLegacySimulatorIncident({
        service: 'checkout-service',
        eventType: 'legacy_repeat_error',
        message: 'Identical legacy simulator failure',
        occurredAt
      });

      const legacyEvent = await Event.findById(legacy.eventId).lean();
      expect(legacyEvent.simulationRunId).toBeUndefined();

      const realEvent = await request(app)
        .post('/api/events')
        .send(
          makeEvent({
            environment: 'sandbox',
            service: 'checkout-service',
            eventType: 'legacy_repeat_error',
            message: 'Identical legacy simulator failure',
            occurredAt: new Date(Date.now() - 30 * 1000).toISOString()
          })
        );

      expect(realEvent.status).toBe(201);
      expect(realEvent.body.correlationDecision.action).toBe('created_incident');
      expect(realEvent.body.event.incidentId).not.toBe(legacy.incidentId);
      expect((await Event.findById(legacy.eventId).lean()).occurrenceCount).toBe(1);
    });

    test.each([
      {
        tier: 1,
        name: 'trace match',
        simulator: {
          service: 'api-gateway',
          traceId: 'legacy-simulator-trace',
          source: 'simulator'
        },
        real: {
          service: 'payment-gateway-external',
          category: 'dependency',
          eventType: 'upstream_timeout',
          traceId: 'legacy-simulator-trace'
        }
      },
      {
        tier: 2,
        name: 'same-service match',
        simulator: {
          service: 'checkout-service',
          source: 'app-logger',
          attributes: { simulated: true }
        },
        real: {
          service: 'checkout-service',
          eventType: 'different_checkout_failure'
        }
      },
      {
        tier: 3,
        name: 'topology match',
        simulator: {
          service: 'checkout-service',
          source: 'app-logger',
          attributes: { simulationRunId: 'legacy-tier-three-run' }
        },
        real: {
          service: 'postgres-primary',
          category: 'infra',
          severity: 'critical',
          eventType: 'db_pool_exhausted'
        }
      }
    ])('does not correlate a real event through Tier $tier ($name)', async ({ simulator, real }) => {
      const legacy = await createLegacySimulatorIncident({
        ...simulator,
        message: `Legacy simulator event for ${simulator.service}`
      });

      const realEvent = await request(app)
        .post('/api/events')
        .send(
          makeEvent({
            ...real,
            environment: 'sandbox',
            message: `Real follow-up for ${real.service}`,
            occurredAt: new Date(Date.now() - 30 * 1000).toISOString()
          })
        );

      expect(realEvent.status).toBe(201);
      expect(realEvent.body.correlationDecision.action).toBe('created_incident');
      expect(realEvent.body.event.incidentId).not.toBe(legacy.incidentId);
      expect((await Incident.findById(legacy.incidentId).lean()).eventCount).toBe(1);
    });

    test('does not retroactively link a legacy simulator trigger to a real incident', async () => {
      const now = Date.now();
      const trigger = await request(app)
        .post('/api/events')
        .send({
          source: 'app-logger',
          service: 'checkout-service',
          environment: 'sandbox',
          category: 'deploy',
          severity: 'info',
          eventType: 'deploy_completed',
          message: 'Legacy simulated checkout deployment',
          occurredAt: new Date(now - 4 * 60 * 1000).toISOString(),
          attributes: { simulated: true, simulationRunId: 'legacy-trigger-run' }
        });

      expect(trigger.status).toBe(201);
      expect(trigger.body.event.incidentId).toBeNull();
      await Event.updateOne(
        { _id: trigger.body.event._id },
        { $unset: { simulationRunId: '' } }
      );

      const realFailure = await request(app)
        .post('/api/events')
        .send(
          makeEvent({
            environment: 'sandbox',
            service: 'checkout-service',
            message: 'Real checkout failure after legacy deploy',
            occurredAt: new Date(now - 60 * 1000).toISOString()
          })
        );

      expect(realFailure.status).toBe(201);
      expect(realFailure.body.correlationDecision.retroactivelyLinkedCount).toBe(0);
      expect((await Event.findById(trigger.body.event._id).lean()).incidentId).toBeNull();
    });

    test('rejects explicit real-event attachment to an incident containing a legacy simulator event', async () => {
      const legacy = await createLegacySimulatorIncident({
        service: 'checkout-service',
        eventType: 'legacy_explicit_target',
        message: 'Legacy simulator event for explicit attachment'
      });

      const explicitAttachment = await request(app)
        .post('/api/events')
        .send(
          makeEvent({
            environment: 'sandbox',
            incidentId: legacy.incidentId,
            eventType: 'real_explicit_followup',
            message: 'Real event attempting legacy simulator attachment',
            occurredAt: new Date().toISOString()
          })
        );

      expect(explicitAttachment.status).toBe(409);
      expect(explicitAttachment.body.error.code).toBe('INVALID_STATE_TRANSITION');
      expect(await Event.countDocuments({ incidentId: legacy.incidentId })).toBe(1);
    });

    test('keeps an unmarked legacy real incident eligible when a nearer legacy simulator incident exists', async () => {
      const now = Date.now();
      const realSeed = await request(app)
        .post('/api/events')
        .send(
          makeEvent({
            environment: 'sandbox',
            service: 'checkout-service',
            eventType: 'legacy_real_seed',
            message: 'Unmarked real legacy incident seed',
            occurredAt: new Date(now - 90 * 1000).toISOString()
          })
        );
      const realIncidentId = realSeed.body.incident._id;
      await Promise.all([
        Incident.updateOne({ _id: realIncidentId }, { $unset: { simulationRunId: '' } }),
        Event.updateOne({ _id: realSeed.body.event._id }, { $unset: { simulationRunId: '' } })
      ]);

      const legacySimulator = await createLegacySimulatorIncident({
        service: 'checkout-service',
        eventType: 'legacy_simulator_nearer',
        message: 'Legacy simulator event closer in time',
        occurredAt: new Date(now - 20 * 1000).toISOString()
      });

      const realFollowup = await request(app)
        .post('/api/events')
        .send(
          makeEvent({
            environment: 'sandbox',
            service: 'checkout-service',
            eventType: 'legacy_real_followup',
            message: 'Follow-up for unmarked real incident',
            occurredAt: new Date(now - 5 * 1000).toISOString()
          })
        );

      expect(realFollowup.status).toBe(201);
      expect(realFollowup.body.correlationDecision).toMatchObject({
        action: 'correlated',
        tier: 2
      });
      expect(realFollowup.body.event.incidentId).toBe(realIncidentId);
      expect(realFollowup.body.event.incidentId).not.toBe(legacySimulator.incidentId);
    });
  });

  describe('Tier 1 — Namespaced Trace ID & Correlation Key Matching', () => {
    test('correlates events from unrelated services sharing namespaced traceId within 30m', async () => {
      const r1 = await request(app).post('/api/events').send(
        makeEvent({
          service: 'api-gateway',
          traceId: 'tr-cross-900',
          occurredAt: '2026-12-10T10:00:00.000Z'
        })
      );
      expect(r1.status).toBe(201);
      const incidentId = r1.body.incident._id;

      // payment-gateway-external has no direct edge to api-gateway, so only Tier 1 can match
      const r2 = await request(app).post('/api/events').send(
        makeEvent({
          service: 'payment-gateway-external',
          category: 'dependency',
          eventType: 'upstream_timeout',
          message: 'Gateway timeout',
          traceId: 'tr-cross-900',
          occurredAt: '2026-12-10T10:25:00.000Z'
        })
      );

      expect(r2.status).toBe(201);
      expect(r2.body.correlationDecision).toMatchObject({
        action: 'correlated',
        tier: 1
      });
      expect(r2.body.event.incidentId).toBe(incidentId);
      expect(r2.body.incident.affectedServices).toEqual(
        expect.arrayContaining(['api-gateway', 'payment-gateway-external'])
      );
      expect(r2.body.incident.correlationKeys).toContain('trace:production:tr-cross-900');
      expect(r2.body.incident.uniqueEventCount).toBe(2);
    });

    test('correlates events sharing namespaced correlationKey within 30m and separates > 30m', async () => {
      const r1 = await request(app).post('/api/events').send(
        makeEvent({
          service: 'api-gateway',
          correlationKey: 'rel-2.14.0',
          occurredAt: '2026-12-10T10:00:00.000Z'
        })
      );

      const r2 = await request(app).post('/api/events').send(
        makeEvent({
          service: 'inventory-service',
          eventType: 'stock_lock_error',
          message: 'Inventory lock timeout',
          correlationKey: 'rel-2.14.0',
          occurredAt: '2026-12-10T10:20:00.000Z'
        })
      );
      expect(r2.body.event.incidentId).toBe(r1.body.incident._id);
      expect(r2.body.correlationDecision.tier).toBe(1);

      // > 30m after lastEventAt (10:20) -> must open a new incident
      const r3 = await request(app).post('/api/events').send(
        makeEvent({
          service: 'inventory-service',
          eventType: 'stock_lock_error',
          message: 'Inventory lock timeout',
          correlationKey: 'rel-2.14.0',
          occurredAt: '2026-12-10T10:55:00.000Z'
        })
      );
      expect(r3.body.correlationDecision.action).toBe('created_incident');
      expect(r3.body.event.incidentId).not.toBe(r1.body.incident._id);
      expect(await Incident.countDocuments()).toBe(2);
    });

    test('enforces strict environment isolation across identical service, traceId, and correlationKey', async () => {
      const prod = await request(app).post('/api/events').send(
        makeEvent({
          environment: 'production',
          traceId: 'tr-shared',
          correlationKey: 'ck-shared',
          occurredAt: '2026-12-10T10:00:00.000Z'
        })
      );
      const staging = await request(app).post('/api/events').send(
        makeEvent({
          environment: 'staging',
          traceId: 'tr-shared',
          correlationKey: 'ck-shared',
          occurredAt: '2026-12-10T10:01:00.000Z'
        })
      );

      expect(prod.body.incident._id).not.toBe(staging.body.incident._id);
      expect(prod.body.incident.correlationKeys).toEqual(
        expect.arrayContaining(['trace:production:tr-shared', 'key:production:ck-shared'])
      );
      expect(staging.body.incident.correlationKeys).toEqual(
        expect.arrayContaining(['trace:staging:tr-shared', 'key:staging:ck-shared'])
      );
      expect(await Incident.countDocuments()).toBe(2);
    });
  });

  describe('Tier 2 & Tier 3 — Same-Service Temporal & Topology Correlation', () => {
    test('Tier 2 correlates same-service events within 10m window and separates outside 10m', async () => {
      const r1 = await request(app).post('/api/events').send(
        makeEvent({
          service: 'checkout-service',
          eventType: 'http_5xx_burst',
          occurredAt: '2026-12-10T10:00:00.000Z'
        })
      );

      const r2 = await request(app).post('/api/events').send(
        makeEvent({
          service: 'checkout-service',
          category: 'metric_anomaly',
          eventType: 'latency_p99_spike',
          message: 'P99 latency jumped to 2200ms',
          occurredAt: '2026-12-10T10:09:00.000Z'
        })
      );

      expect(r2.body.correlationDecision).toMatchObject({
        action: 'correlated',
        tier: 2
      });
      expect(r2.body.event.incidentId).toBe(r1.body.incident._id);

      // 11 minutes after lastEventAt (10:09 -> 10:20) exceeds 10m window -> new incident
      const r3 = await request(app).post('/api/events').send(
        makeEvent({
          service: 'checkout-service',
          eventType: 'oom_killed',
          message: 'Container OOMKilled',
          occurredAt: '2026-12-10T10:20:01.000Z'
        })
      );
      expect(r3.body.correlationDecision.action).toBe('created_incident');
      expect(r3.body.event.incidentId).not.toBe(r1.body.incident._id);
    });

    test('Tier 3 correlates direct topology neighbors within 10m and excludes non-neighbors', async () => {
      // postgres-primary -> upstream callers: checkout-service, payment-service, auth-service
      const dbEvent = await request(app).post('/api/events').send(
        makeEvent({
          source: 'db-monitor',
          service: 'postgres-primary',
          category: 'infra',
          severity: 'critical',
          eventType: 'db_pool_exhausted',
          message: 'Connection pool 100/100 exhausted',
          occurredAt: '2026-12-10T10:00:00.000Z'
        })
      );
      const dbIncidentId = dbEvent.body.incident._id;

      // checkout-service calls postgres-primary directly -> Tier 3 match
      const checkoutEvent = await request(app).post('/api/events').send(
        makeEvent({
          service: 'checkout-service',
          severity: 'high',
          eventType: 'http_5xx_burst',
          message: 'Checkout failing due to DB timeout',
          occurredAt: '2026-12-10T10:02:00.000Z'
        })
      );

      expect(checkoutEvent.body.correlationDecision).toMatchObject({
        action: 'correlated',
        tier: 3
      });
      expect(checkoutEvent.body.event.incidentId).toBe(dbIncidentId);
      expect(checkoutEvent.body.incident.primaryService).toBe('postgres-primary');
      expect(checkoutEvent.body.incident.affectedServices).toEqual(
        expect.arrayContaining(['postgres-primary', 'checkout-service'])
      );

      // payment-gateway-external has no direct edge to postgres-primary or checkout-service -> new incident
      const externalEvent = await request(app).post('/api/events').send(
        makeEvent({
          service: 'payment-gateway-external',
          category: 'dependency',
          eventType: 'upstream_timeout',
          message: 'External gateway unreachable',
          occurredAt: '2026-12-10T10:03:00.000Z'
        })
      );
      expect(externalEvent.body.correlationDecision.action).toBe('created_incident');
      expect(externalEvent.body.event.incidentId).not.toBe(dbIncidentId);
    });
  });

  describe('Strict Tier Priority, Deterministic Tie-Breaking & Non-Merging', () => {
    test('Tier 1 strictly beats Tier 2 even when Tier 2 incident is closer in time', async () => {
      // Incident A (auth-service) at 10:00 with correlationKey ck-priority
      const incA = await Incident.create({
        title: 'auth-service outage',
        status: 'open',
        severity: 'sev3',
        environment: 'production',
        primaryService: 'auth-service',
        affectedServices: ['auth-service'],
        correlationKeys: ['key:production:ck-priority'],
        startedAt: new Date('2026-12-10T10:00:00.000Z'),
        lastEventAt: new Date('2026-12-10T10:00:00.000Z'),
        eventCount: 1,
        uniqueEventCount: 1
      });

      // Incident B (checkout-service) at 10:09 (much closer in time for Tier 2)
      const incB = await Incident.create({
        title: 'checkout-service outage',
        status: 'investigating',
        severity: 'sev1',
        environment: 'production',
        primaryService: 'checkout-service',
        affectedServices: ['checkout-service'],
        correlationKeys: [],
        startedAt: new Date('2026-12-10T10:09:00.000Z'),
        lastEventAt: new Date('2026-12-10T10:09:00.000Z'),
        eventCount: 1,
        uniqueEventCount: 1
      });

      const res = await request(app).post('/api/events').send(
        makeEvent({
          service: 'checkout-service',
          correlationKey: 'ck-priority',
          occurredAt: '2026-12-10T10:10:00.000Z'
        })
      );

      expect(res.status).toBe(201);
      expect(res.body.correlationDecision.tier).toBe(1);
      expect(res.body.event.incidentId).toBe(incA._id.toString());
      expect(res.body.event.incidentId).not.toBe(incB._id.toString());
      // Never merges the two incidents
      expect(await Incident.countDocuments()).toBe(2);
    });

    test('applies deterministic tie-breaking within Tier 1 (traceId > delta > status > severity)', async () => {
      // Equal time delta (5m), but incTrace matches traceId while incKey matches correlationKey only
      const incKeyOnly = await Incident.create({
        title: 'key only incident',
        status: 'investigating',
        severity: 'sev1',
        environment: 'production',
        primaryService: 'catalog-service',
        affectedServices: ['catalog-service'],
        correlationKeys: ['key:production:ck-tie'],
        startedAt: new Date('2026-12-10T10:05:00.000Z'),
        lastEventAt: new Date('2026-12-10T10:05:00.000Z'),
        eventCount: 1,
        uniqueEventCount: 1
      });

      const incTrace = await Incident.create({
        title: 'trace incident',
        status: 'open',
        severity: 'sev3',
        environment: 'production',
        primaryService: 'inventory-service',
        affectedServices: ['inventory-service'],
        correlationKeys: ['trace:production:tr-tie'],
        startedAt: new Date('2026-12-10T10:05:00.000Z'),
        lastEventAt: new Date('2026-12-10T10:05:00.000Z'),
        eventCount: 1,
        uniqueEventCount: 1
      });

      const res = await request(app).post('/api/events').send(
        makeEvent({
          service: 'checkout-service',
          traceId: 'tr-tie',
          correlationKey: 'ck-tie',
          occurredAt: '2026-12-10T10:10:00.000Z'
        })
      );

      expect(res.body.event.incidentId).toBe(incTrace._id.toString());
      expect(res.body.event.incidentId).not.toBe(incKeyOnly._id.toString());
    });

    test('applies deterministic tie-breaking within Tier 2 (delta -> status -> severity)', async () => {
      // Equal delta (2m) for both checkout-service incidents; investigating beats open
      const incOpenSev1 = await Incident.create({
        title: 'open sev1',
        status: 'open',
        severity: 'sev1',
        environment: 'production',
        primaryService: 'checkout-service',
        affectedServices: ['checkout-service'],
        startedAt: new Date('2026-12-10T10:08:00.000Z'),
        lastEventAt: new Date('2026-12-10T10:08:00.000Z'),
        eventCount: 1,
        uniqueEventCount: 1
      });

      const incInvestigatingSev3 = await Incident.create({
        title: 'investigating sev3',
        status: 'investigating',
        severity: 'sev3',
        environment: 'production',
        primaryService: 'checkout-service',
        affectedServices: ['checkout-service'],
        startedAt: new Date('2026-12-10T10:08:00.000Z'),
        lastEventAt: new Date('2026-12-10T10:08:00.000Z'),
        eventCount: 1,
        uniqueEventCount: 1
      });

      const res = await request(app).post('/api/events').send(
        makeEvent({
          service: 'checkout-service',
          occurredAt: '2026-12-10T10:10:00.000Z'
        })
      );

      expect(res.body.event.incidentId).toBe(incInvestigatingSev3._id.toString());
      expect(res.body.event.incidentId).not.toBe(incOpenSev1._id.toString());
      expect(await Incident.countDocuments()).toBe(2);
    });
  });

  describe('Retroactive Linking & Concurrent Safety', () => {
    test('retroactively links preceding 15m unattached triggers and updates incident aggregates', async () => {
      // Too old (16m before 10:10 -> 09:54) must NOT link
      const staleDeploy = await request(app).post('/api/events').send({
        source: 'ci-cd',
        service: 'checkout-service',
        environment: 'production',
        category: 'deploy',
        severity: 'info',
        eventType: 'deploy_completed',
        message: 'Old deploy v2.13.9',
        occurredAt: '2026-12-10T09:54:00.000Z'
      });

      // Within 15m on same service (10:00)
      const recentDeploy = await request(app).post('/api/events').send({
        source: 'ci-cd',
        service: 'checkout-service',
        environment: 'production',
        category: 'deploy',
        severity: 'info',
        eventType: 'deploy_completed',
        message: 'Deployed checkout-service v2.14.0',
        correlationKey: 'rel-2.14.0',
        occurredAt: '2026-12-10T10:00:00.000Z'
      });

      // Within 15m on direct neighbor postgres-primary (10:02)
      const neighborConfig = await request(app).post('/api/events').send({
        source: 'config-mgr',
        service: 'postgres-primary',
        environment: 'production',
        category: 'config_change',
        severity: 'info',
        eventType: 'pool_config_updated',
        message: 'Updated max_connections',
        occurredAt: '2026-12-10T10:02:00.000Z'
      });

      expect(staleDeploy.body.event.incidentId).toBeNull();
      expect(recentDeploy.body.event.incidentId).toBeNull();
      expect(neighborConfig.body.event.incidentId).toBeNull();

      // Failure at 10:10 opens incident and claims both 10:00 and 10:02 triggers
      const errRes = await request(app).post('/api/events').send(
        makeEvent({
          service: 'checkout-service',
          severity: 'medium',
          occurredAt: '2026-12-10T10:10:00.000Z'
        })
      );

      expect(errRes.status).toBe(201);
      expect(errRes.body.correlationDecision).toMatchObject({
        action: 'created_incident',
        retroactivelyLinkedCount: 2
      });

      const incident = errRes.body.incident;
      expect(incident.primaryService).toBe('checkout-service');
      expect(incident.startedAt).toBe('2026-12-10T10:00:00.000Z');
      expect(incident.lastEventAt).toBe('2026-12-10T10:10:00.000Z');
      expect(incident.affectedServices).toEqual(
        expect.arrayContaining(['checkout-service', 'postgres-primary'])
      );
      expect(incident.correlationKeys).toContain('key:production:rel-2.14.0');
      expect(incident.uniqueEventCount).toBe(3);
      expect(incident.eventCount).toBe(3);

      const staleCheck = await Event.findById(staleDeploy.body.event._id).lean();
      expect(staleCheck.incidentId).toBeNull();
    });

    test('prevents concurrent incident creations from double-claiming the same unattached trigger event', async () => {
      // redis-cache is a direct neighbor of both checkout-service and auth-service
      const triggerRes = await request(app).post('/api/events').send({
        source: 'infra-ops',
        service: 'redis-cache',
        environment: 'production',
        category: 'config_change',
        severity: 'info',
        eventType: 'cache_eviction_policy_changed',
        message: 'Changed maxmemory policy',
        occurredAt: '2026-12-10T10:00:00.000Z'
      });
      const triggerId = triggerRes.body.event._id;

      // Fire two concurrent failures on distinct services that do not neighbor each other
      const [checkoutErr, authErr] = await Promise.all([
        request(app).post('/api/events').send(
          makeEvent({
            service: 'checkout-service',
            eventType: 'checkout_5xx',
            message: 'Checkout failed',
            occurredAt: '2026-12-10T10:05:00.000Z'
          })
        ),
        request(app).post('/api/events').send(
          makeEvent({
            service: 'auth-service',
            eventType: 'auth_5xx',
            message: 'Auth failed',
            occurredAt: '2026-12-10T10:05:00.000Z'
          })
        )
      ]);

      expect(checkoutErr.status).toBe(201);
      expect(authErr.status).toBe(201);

      const claimedTrigger = await Event.findById(triggerId).lean();
      expect(claimedTrigger.incidentId).not.toBeNull();

      // Sum of retroactivelyLinkedCount across concurrent requests must never exceed 1
      const totalClaimed =
        (checkoutErr.body.correlationDecision.retroactivelyLinkedCount || 0) +
        (authErr.body.correlationDecision.retroactivelyLinkedCount || 0);
      expect(totalClaimed).toBe(1);

      // Verify incident event counts match actual persisted Event docs
      const incidents = await Incident.find().lean();
      for (const inc of incidents) {
        const linkedCount = await Event.countDocuments({ incidentId: inc._id });
        expect(inc.uniqueEventCount).toBe(linkedCount);
      }
    });
  });

  describe('Aggregates, Severity Escalation & Post-Resolution Lifecycle', () => {
    test('escalates severity dynamically upward and never downgrades', async () => {
      const r1 = await request(app).post('/api/events').send(
        makeEvent({
          severity: 'medium',
          occurredAt: '2026-12-10T10:00:00.000Z'
        })
      );
      expect(r1.body.incident.severity).toBe('sev3');

      const r2 = await request(app).post('/api/events').send(
        makeEvent({
          severity: 'critical',
          eventType: 'service_down',
          message: 'Service unreachable',
          occurredAt: '2026-12-10T10:02:00.000Z'
        })
      );
      expect(r2.body.incident.severity).toBe('sev1');

      const r3 = await request(app).post('/api/events').send(
        makeEvent({
          category: 'recovery',
          severity: 'info',
          eventType: 'partial_recovery',
          message: 'Some pods healthy',
          occurredAt: '2026-12-10T10:03:00.000Z'
        })
      );
      expect(r3.body.incident.severity).toBe('sev1');
    });

    test('excludes resolved incidents from correlation, enforces explicit reopen, and resumes after reopen', async () => {
      const initial = await request(app).post('/api/events').send(
        makeEvent({
          service: 'checkout-service',
          traceId: 'tr-lifecycle-1',
          occurredAt: '2026-12-10T10:00:00.000Z'
        })
      );
      const incidentId = initial.body.incident._id;

      // Transition open -> investigating -> resolved
      const invRes = await request(app)
        .patch(`/api/incidents/${incidentId}/status`)
        .send({ status: 'investigating', actor: 'sre-alice', reason: 'Triaging 5xx' });
      expect(invRes.status).toBe(200);
      expect(invRes.body.incident.status).toBe('investigating');

      const resolvedRes = await request(app)
        .patch(`/api/incidents/${incidentId}/status`)
        .send({ status: 'resolved', actor: 'sre-alice', reason: 'Rolled back release' });
      expect(resolvedRes.status).toBe(200);
      expect(resolvedRes.body.incident.status).toBe('resolved');
      expect(resolvedRes.body.incident.resolvedAt).not.toBeNull();

      // Cannot skip reopen: resolved -> investigating returns 409
      const badTransition = await request(app)
        .patch(`/api/incidents/${incidentId}/status`)
        .send({ status: 'investigating' });
      expect(badTransition.status).toBe(409);
      expect(badTransition.body.error.code).toBe('INVALID_STATE_TRANSITION');

      // New matching failure after resolution must open a NEW incident instead of touching resolved one
      const postResolve = await request(app).post('/api/events').send(
        makeEvent({
          service: 'checkout-service',
          traceId: 'tr-lifecycle-1',
          eventType: 'http_5xx_recurrence',
          message: 'New 5xx error after resolve',
          occurredAt: '2026-12-10T10:04:00.000Z'
        })
      );
      expect(postResolve.status).toBe(201);
      expect(postResolve.body.correlationDecision.action).toBe('created_incident');
      expect(postResolve.body.incident._id).not.toBe(incidentId);

      // Explicitly reopen original incident: resolved -> open clears resolvedAt
      const reopenRes = await request(app)
        .patch(`/api/incidents/${incidentId}/status`)
        .send({ status: 'open', actor: 'sre-bob', reason: 'Reopening original incident' });
      expect(reopenRes.status).toBe(200);
      expect(reopenRes.body.incident.status).toBe('open');
      expect(reopenRes.body.incident.resolvedAt).toBeNull();
      expect(reopenRes.body.incident.statusHistory.length).toBeGreaterThanOrEqual(4);

      // Reopened incident can now be fetched and listed
      const listRes = await request(app).get('/api/incidents?environment=production&status=open');
      expect(listRes.status).toBe(200);
      expect(listRes.body.items.length).toBeGreaterThanOrEqual(2);

      const detailRes = await request(app).get(`/api/incidents/${incidentId}`);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.incident._id).toBe(incidentId);
    });

    test('Tier 0 deduplicates automatic repeat errors without explicit incidentId and batch retroactively links deploys', async () => {
      const batchRes = await request(app)
        .post('/api/events/batch')
        .send({
          events: [
            makeEvent({
              service: 'checkout-service',
              eventType: 'http_5xx_burst',
              message: 'Timeout querying order 1001',
              occurredAt: '2026-12-10T10:05:00.000Z'
            }),
            {
              source: 'ci-cd',
              service: 'checkout-service',
              environment: 'production',
              category: 'deploy',
              severity: 'info',
              eventType: 'deploy_completed',
              message: 'Deployed checkout-service v2.14.0',
              occurredAt: '2026-12-10T10:00:00.000Z'
            },
            makeEvent({
              service: 'checkout-service',
              eventType: 'http_5xx_burst',
              message: 'Timeout querying order 2002',
              occurredAt: '2026-12-10T10:06:00.000Z'
            })
          ]
        });

      expect(batchRes.status).toBe(201);
      expect(batchRes.body.processedCount).toBe(2);
      expect(batchRes.body.deduplicatedCount).toBe(1);
      expect(batchRes.body.affectedIncidents).toHaveLength(1);

      const inc = batchRes.body.affectedIncidents[0];
      expect(inc.startedAt).toBe('2026-12-10T10:00:00.000Z');
      expect(inc.uniqueEventCount).toBe(2);
      expect(inc.eventCount).toBe(3);
      // Deploy (index 1) was retroactively linked to the same incidentId
      expect(batchRes.body.results[1].incidentId).toBe(inc._id);
    });
  });
});
