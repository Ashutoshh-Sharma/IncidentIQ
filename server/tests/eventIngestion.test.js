const request = require('supertest');
const { createApp } = require('../src/app');
const { Incident, Event } = require('../src/models');
const { setupTestDb, clearTestDb, teardownTestDb } = require('./setup');

describe('Module 2: Event Ingestion API (POST /api/events & POST /api/events/batch)', () => {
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

  const validErrorPayload = (overrides = {}) => ({
    source: 'app-logger',
    service: 'Checkout-Service',
    environment: 'production',
    category: 'error',
    severity: 'high',
    eventType: 'http_5xx_burst',
    message: 'Timeout querying order 1042 from 10.0.1.5',
    occurredAt: '2026-12-10T10:05:00.000Z',
    traceId: 'tr-9081a',
    correlationKey: 'release-v2.14.0',
    attributes: { httpStatus: 500, errorRatePct: 12.5 },
    ...overrides
  });

  describe('POST /api/events — Valid Ingestion & Normalization', () => {
    test('ingests a valid failure event, normalizes fields, computes fingerprint, and creates an incident', async () => {
      const res = await request(app).post('/api/events').send(validErrorPayload());

      expect(res.status).toBe(201);
      expect(res.body.incident).toMatchObject({
        status: 'open',
        severity: 'sev2',
        environment: 'production',
        primaryService: 'checkout-service'
      });
      expect(res.body.correlationDecision).toMatchObject({
        action: 'created_incident',
        deduplicated: false,
        idempotentReplay: false
      });

      expect(res.body.event).toMatchObject({
        source: 'app-logger',
        service: 'checkout-service',
        environment: 'production',
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        incidentId: res.body.incident._id,
        namespacedTraceId: 'trace:production:tr-9081a',
        namespacedCorrelationKey: 'key:production:release-v2.14.0',
        causalRole: 'symptom',
        occurrenceCount: 1
      });
      expect(res.body.event.fingerprint).toMatch(/^[0-9a-f]{16}$/);
      expect(res.body.event.rawPayload.service).toBe('Checkout-Service');

      const count = await Event.countDocuments();
      expect(count).toBe(1);
    });

    test('keeps unattached baseline deploy event with incidentId: null when no incident is active', async () => {
      const res = await request(app).post('/api/events').send({
        source: 'ci-cd',
        service: 'Checkout-Service',
        environment: 'production',
        category: 'deploy',
        severity: 'info',
        eventType: 'deploy_completed',
        message: 'Deployed checkout-service v2.14.0',
        occurredAt: '2026-12-10T10:00:00.000Z'
      });

      expect(res.status).toBe(201);
      expect(res.body.incident).toBeNull();
      expect(res.body.event.incidentId).toBeNull();
      expect(res.body.event.causalRole).toBe('trigger_candidate');
      expect(res.body.correlationDecision.action).toBe('unattached');
    });

    test('supports input aliases (timestamp, level, metadata)', async () => {
      const res = await request(app)
        .post('/api/events')
        .send({
          source: 'api-gateway',
          service: 'api-gateway',
          environment: 'staging',
          category: 'metric_anomaly',
          level: 'warn',
          eventType: 'latency-p99-spike',
          message: 'P99 latency reached 1450ms',
          timestamp: '2026-12-10T10:06:00.000Z',
          metadata: { p99LatencyMs: 1450 }
        });

      expect(res.status).toBe(201);
      expect(res.body.event).toMatchObject({
        severity: 'medium',
        eventType: 'latency_p99_spike',
        attributes: { p99LatencyMs: 1450 }
      });
      expect(res.body.event.incidentId).toEqual(expect.any(String));
    });
  });

  describe('POST /api/events — Validation & Error Handling', () => {
    test('rejects missing required fields with structured 400 VALIDATION_ERROR', async () => {
      const res = await request(app).post('/api/events').send({
        source: 'app-logger'
      });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.requestId).toBeDefined();

      const fields = res.body.error.details.map((d) => d.field);
      expect(fields).toEqual(
        expect.arrayContaining(['service', 'environment', 'category', 'eventType', 'message'])
      );
    });

    test('rejects invalid enums, future timestamps > 5m, and invalid traceId tokens', async () => {
      const futureIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();

      const res = await request(app)
        .post('/api/events')
        .send(
          validErrorPayload({
            environment: 'qa',
            severity: 'mega-bad',
            occurredAt: futureIso,
            traceId: 'a'
          })
        );

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      const fields = res.body.error.details.map((d) => d.field);
      expect(fields).toEqual(
        expect.arrayContaining(['environment', 'severity', 'occurredAt', 'traceId'])
      );
    });

    test('rejects oversized attributes (> 16KB) cleanly', async () => {
      const res = await request(app)
        .post('/api/events')
        .send(
          validErrorPayload({
            attributes: { bigBlob: 'x'.repeat(17 * 1024) }
          })
        );

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    test('returns 404 RESOURCE_NOT_FOUND if an explicit non-existent incidentId is provided', async () => {
      const res = await request(app)
        .post('/api/events')
        .send(validErrorPayload({ incidentId: '507f1f77bcf86cd799439011' }));

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
    });
  });

  describe('POST /api/events — Idempotency (source + externalEventId)', () => {
    test('returns 200 on retried externalEventId from same source without creating a duplicate', async () => {
      const payload = validErrorPayload({ externalEventId: 'evt-retry-001' });

      const first = await request(app).post('/api/events').send(payload);
      expect(first.status).toBe(201);

      const retry = await request(app).post('/api/events').send(payload);
      expect(retry.status).toBe(200);
      expect(retry.body.event._id).toBe(first.body.event._id);
      expect(retry.body.correlationDecision.idempotentReplay).toBe(true);

      const count = await Event.countDocuments();
      expect(count).toBe(1);
    });

    test('allows same externalEventId from a different source', async () => {
      const first = await request(app).post('/api/events').send(
        validErrorPayload({
          source: 'source-a',
          externalEventId: 'shared-123',
          eventType: 'http_5xx_burst'
        })
      );
      const second = await request(app).post('/api/events').send(
        validErrorPayload({
          source: 'source-b',
          externalEventId: 'shared-123',
          eventType: 'latency_p99_spike',
          message: 'Distinct error from source-b'
        })
      );

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(await Event.countDocuments()).toBe(2);
    });

    test('handles concurrent duplicate retries safely without 500 errors', async () => {
      const payload = validErrorPayload({ externalEventId: 'evt-race-999' });

      const [r1, r2] = await Promise.all([
        request(app).post('/api/events').send(payload),
        request(app).post('/api/events').send(payload)
      ]);

      const statuses = [r1.status, r2.status].sort();
      expect(statuses).toEqual([200, 201]);
      expect(r1.body.event._id).toBe(r2.body.event._id);
      expect(await Event.countDocuments()).toBe(1);
    });
  });

  describe('POST /api/events — Repeat-Event Deduplication & Non-Collapsible Categories', () => {
    async function createActiveIncident() {
      const now = new Date('2026-12-10T10:05:00.000Z');
      return Incident.create({
        title: 'checkout-service elevated 5xx',
        severity: 'sev2',
        environment: 'production',
        primaryService: 'checkout-service',
        affectedServices: ['checkout-service'],
        startedAt: now,
        lastEventAt: now,
        eventCount: 0,
        uniqueEventCount: 0
      });
    }

    test('collapses repeated error events with matching fingerprint on same incident within 2-minute window', async () => {
      const incident = await createActiveIncident();
      const incidentId = incident._id.toString();

      const first = await request(app)
        .post('/api/events')
        .send(
          validErrorPayload({
            incidentId,
            message: 'Timeout querying order 1001 from 10.0.1.5',
            occurredAt: '2026-12-10T10:05:00.000Z'
          })
        );
      expect(first.status).toBe(201);
      expect(first.body.event.occurrenceCount).toBe(1);

      const repeat = await request(app)
        .post('/api/events')
        .send(
          validErrorPayload({
            incidentId,
            message: 'Timeout querying order 2099 from 10.0.1.9',
            occurredAt: '2026-12-10T10:06:30.000Z'
          })
        );
      expect(repeat.status).toBe(200);
      expect(repeat.body.correlationDecision.deduplicated).toBe(true);
      expect(repeat.body.event._id).toBe(first.body.event._id);
      expect(repeat.body.event.occurrenceCount).toBe(2);
      expect(repeat.body.event.lastSeenAt).toBe('2026-12-10T10:06:30.000Z');

      const updatedIncident = await Incident.findById(incidentId).lean();
      expect(updatedIncident.uniqueEventCount).toBe(1);
      expect(updatedIncident.eventCount).toBe(2);
    });

    test('does not collapse errors outside the 2-minute window', async () => {
      const incident = await createActiveIncident();
      const incidentId = incident._id.toString();

      const first = await request(app)
        .post('/api/events')
        .send(validErrorPayload({ incidentId, occurredAt: '2026-12-10T10:05:00.000Z' }));
      const outsideWindow = await request(app)
        .post('/api/events')
        .send(validErrorPayload({ incidentId, occurredAt: '2026-12-10T10:07:01.000Z' }));

      expect(first.status).toBe(201);
      expect(outsideWindow.status).toBe(201);
      expect(outsideWindow.body.event._id).not.toBe(first.body.event._id);
      expect(await Event.countDocuments({ incidentId })).toBe(2);
    });

    test.each([
      ['deploy', 'deploy_completed', 'info', 'Deployed checkout-service v2.14.0'],
      ['config_change', 'config_updated', 'info', 'Updated timeout config to 2000ms'],
      ['recovery', 'service_recovered', 'info', 'Error rate returned below 0.5%']
    ])(
      'never collapses %s events even with identical fingerprint within 2 minutes',
      async (category, eventType, severity, message) => {
        const incident = await createActiveIncident();
        const incidentId = incident._id.toString();

        const r1 = await request(app).post('/api/events').send({
          incidentId,
          source: 'ci-cd',
          service: 'checkout-service',
          environment: 'production',
          category,
          severity,
          eventType,
          message,
          occurredAt: '2026-12-10T10:05:00.000Z'
        });

        const r2 = await request(app).post('/api/events').send({
          incidentId,
          source: 'ci-cd',
          service: 'checkout-service',
          environment: 'production',
          category,
          severity,
          eventType,
          message,
          occurredAt: '2026-12-10T10:05:30.000Z'
        });

        expect(r1.status).toBe(201);
        expect(r2.status).toBe(201);
        expect(r1.body.event._id).not.toBe(r2.body.event._id);
        expect(r2.body.event.occurrenceCount).toBe(1);
        expect(await Event.countDocuments({ incidentId })).toBe(2);
      }
    );

    test('does not collapse unattached baseline events (incidentId: null) even with identical fingerprint within 2 minutes', async () => {
      const deployPayload = (occurredAt) => ({
        source: 'ci-cd',
        service: 'checkout-service',
        environment: 'production',
        category: 'deploy',
        severity: 'info',
        eventType: 'deploy_completed',
        message: 'Deployed checkout-service v2.14.0',
        occurredAt
      });

      const r1 = await request(app)
        .post('/api/events')
        .send(deployPayload('2026-12-10T10:05:00.000Z'));
      const r2 = await request(app)
        .post('/api/events')
        .send(deployPayload('2026-12-10T10:05:30.000Z'));

      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);
      expect(r1.body.event.incidentId).toBeNull();
      expect(r2.body.event.incidentId).toBeNull();
      expect(r1.body.event.fingerprint).toBe(r2.body.event.fingerprint);
      expect(r1.body.event._id).not.toBe(r2.body.event._id);
      expect(await Event.countDocuments({ incidentId: null })).toBe(2);
    });

    test('does not collapse identical errors from different services or environments on the same incident', async () => {
      const incident = await createActiveIncident();
      const incidentId = incident._id.toString();

      const checkoutProd = await request(app)
        .post('/api/events')
        .send(validErrorPayload({ incidentId, service: 'checkout-service', environment: 'production' }));
      const paymentProd = await request(app)
        .post('/api/events')
        .send(validErrorPayload({ incidentId, service: 'payment-service', environment: 'production' }));
      const checkoutStaging = await request(app)
        .post('/api/events')
        .send(validErrorPayload({ incidentId, service: 'checkout-service', environment: 'staging' }));

      expect(checkoutProd.status).toBe(201);
      expect(paymentProd.status).toBe(201);
      expect(checkoutStaging.status).toBe(201);
      expect(checkoutProd.body.event.fingerprint).not.toBe(paymentProd.body.event.fingerprint);
      expect(checkoutProd.body.event.fingerprint).not.toBe(checkoutStaging.body.event.fingerprint);
      expect(await Event.countDocuments({ incidentId })).toBe(3);
    });

    test('does not collapse across error and metric_anomaly categories even with same eventType and message', async () => {
      const incident = await createActiveIncident();
      const incidentId = incident._id.toString();

      const errEvent = await request(app).post('/api/events').send(
        validErrorPayload({
          incidentId,
          category: 'error',
          eventType: 'latency_threshold',
          message: 'Latency exceeded 1000ms'
        })
      );
      const metricEvent = await request(app).post('/api/events').send(
        validErrorPayload({
          incidentId,
          category: 'metric_anomaly',
          eventType: 'latency_threshold',
          message: 'Latency exceeded 1000ms'
        })
      );

      expect(errEvent.status).toBe(201);
      expect(metricEvent.status).toBe(201);
      expect(errEvent.body.event._id).not.toBe(metricEvent.body.event._id);
    });

    test('atomically increments occurrenceCount under concurrent repeat-event ingestion without lost updates', async () => {
      const incident = await createActiveIncident();
      const incidentId = incident._id.toString();

      const initial = await request(app)
        .post('/api/events')
        .send(validErrorPayload({ incidentId, occurredAt: '2026-12-10T10:05:00.000Z' }));
      expect(initial.status).toBe(201);

      const concurrentRepeats = await Promise.all([
        request(app)
          .post('/api/events')
          .send(validErrorPayload({ incidentId, occurredAt: '2026-12-10T10:05:20.000Z' })),
        request(app)
          .post('/api/events')
          .send(validErrorPayload({ incidentId, occurredAt: '2026-12-10T10:05:40.000Z' })),
        request(app)
          .post('/api/events')
          .send(validErrorPayload({ incidentId, occurredAt: '2026-12-10T10:05:55.000Z' }))
      ]);

      concurrentRepeats.forEach((res) => {
        expect(res.status).toBe(200);
        expect(res.body.correlationDecision.deduplicated).toBe(true);
        expect(res.body.event._id).toBe(initial.body.event._id);
      });

      const persistedEvent = await Event.findById(initial.body.event._id).lean();
      expect(persistedEvent.occurrenceCount).toBe(4);

      const persistedIncident = await Incident.findById(incidentId).lean();
      expect(persistedIncident.uniqueEventCount).toBe(1);
      expect(persistedIncident.eventCount).toBe(4);
    });
  });

  describe('POST /api/events/batch — Chronological Processing & Partial Failures', () => {
    test('rejects empty batch or batch > 200 items with 400 VALIDATION_ERROR', async () => {
      const emptyRes = await request(app).post('/api/events/batch').send({ events: [] });
      expect(emptyRes.status).toBe(400);
      expect(emptyRes.body.error.code).toBe('VALIDATION_ERROR');

      const oversized = Array.from({ length: 201 }, () => validErrorPayload());
      const overRes = await request(app).post('/api/events/batch').send({ events: oversized });
      expect(overRes.status).toBe(400);
      expect(overRes.body.error.code).toBe('VALIDATION_ERROR');
    });

    test('processes valid batch chronologically and returns 201', async () => {
      const incident = await Incident.create({
        title: 'checkout-service batch test',
        severity: 'sev2',
        environment: 'production',
        primaryService: 'checkout-service',
        affectedServices: ['checkout-service'],
        startedAt: new Date('2026-12-10T10:00:00.000Z'),
        lastEventAt: new Date('2026-12-10T10:00:00.000Z'),
        eventCount: 0,
        uniqueEventCount: 0
      });
      const incidentId = incident._id.toString();

      // Send later error (index 0) before earlier error (index 1)
      const res = await request(app)
        .post('/api/events/batch')
        .send({
          events: [
            validErrorPayload({
              incidentId,
              message: 'Timeout querying order 2002',
              occurredAt: '2026-12-10T10:06:00.000Z'
            }),
            validErrorPayload({
              incidentId,
              message: 'Timeout querying order 1001',
              occurredAt: '2026-12-10T10:05:00.000Z'
            })
          ]
        });

      expect(res.status).toBe(201);
      expect(res.body.processedCount).toBe(1);
      expect(res.body.deduplicatedCount).toBe(1);
      expect(res.body.failedCount).toBe(0);
      expect(res.body.errors).toEqual([]);

      // Index 1 (earlier timestamp 10:05) was processed first ('created'),
      // then index 0 (10:06) collapsed onto it ('deduplicated')
      expect(res.body.results).toEqual([
        expect.objectContaining({ index: 0, status: 'deduplicated', occurrenceCount: 2 }),
        expect.objectContaining({ index: 1, status: 'created', occurrenceCount: 1 })
      ]);
    });

    test('handles partial failures with 207 Multi-Status and accurate per-item results/errors', async () => {
      const res = await request(app)
        .post('/api/events/batch')
        .send({
          events: [
            validErrorPayload({ externalEventId: 'batch-ok-1' }),
            { externalEventId: 'batch-bad-2', source: 'app-logger' },
            validErrorPayload({ externalEventId: 'batch-ok-1' }) // idempotent replay
          ]
        });

      expect(res.status).toBe(207);
      expect(res.body.processedCount).toBe(1);
      expect(res.body.deduplicatedCount).toBe(1);
      expect(res.body.failedCount).toBe(1);

      expect(res.body.results).toEqual([
        expect.objectContaining({
          index: 0,
          status: 'created',
          incidentId: expect.any(String)
        }),
        expect.objectContaining({
          index: 2,
          status: 'idempotent_replay',
          incidentId: expect.any(String)
        })
      ]);
      expect(res.body.results[0].incidentId).toBe(res.body.results[1].incidentId);
      expect(res.body.affectedIncidents).toHaveLength(1);
      expect(res.body.errors).toEqual([
        expect.objectContaining({
          index: 1,
          externalEventId: 'batch-bad-2',
          code: 'VALIDATION_ERROR'
        })
      ]);
    });

    test('returns 422 when every item in the batch fails validation', async () => {
      const res = await request(app)
        .post('/api/events/batch')
        .send({
          events: [{ source: 'bad-1' }, { source: 'bad-2' }]
        });

      expect(res.status).toBe(422);
      expect(res.body.processedCount).toBe(0);
      expect(res.body.deduplicatedCount).toBe(0);
      expect(res.body.failedCount).toBe(2);
      expect(res.body.results).toEqual([]);
      expect(res.body.errors).toHaveLength(2);
    });
  });
});
