const mongoose = require('mongoose');
const { Incident, Event } = require('../src/models');
const { setupTestDb, clearTestDb, teardownTestDb } = require('./setup');

describe('Mongoose Models & Indexes (Incident & Event)', () => {
  beforeAll(async () => {
    await setupTestDb();
  });

  afterEach(async () => {
    await clearTestDb();
  });

  afterAll(async () => {
    await teardownTestDb();
  });

  describe('Database Collections & Indexes', () => {
    test('registers required indexes on Incident collection', async () => {
      const indexes = await Incident.collection.indexes();
      const keySpecs = indexes.map((idx) => idx.key);

      expect(keySpecs).toEqual(
        expect.arrayContaining([
          { status: 1, environment: 1, lastEventAt: -1 },
          { environment: 1, correlationKeys: 1, status: 1 },
          { affectedServices: 1, status: 1, lastEventAt: -1 }
        ])
      );
    });

    test('registers required indexes on Event collection including partial unique idempotency index', async () => {
      const indexes = await Event.collection.indexes();
      const keySpecs = indexes.map((idx) => idx.key);

      expect(keySpecs).toEqual(
        expect.arrayContaining([
          { incidentId: 1, occurredAt: 1 },
          { incidentId: 1, fingerprint: 1, lastSeenAt: -1 },
          { environment: 1, incidentId: 1, causalRole: 1, occurredAt: -1 },
          { service: 1, environment: 1, occurredAt: -1 },
          { source: 1, externalEventId: 1 }
        ])
      );

      const idempotencyIdx = indexes.find(
        (idx) => idx.key.source === 1 && idx.key.externalEventId === 1
      );
      expect(idempotencyIdx).toBeDefined();
      expect(idempotencyIdx.unique).toBe(true);
      expect(idempotencyIdx.partialFilterExpression).toEqual({
        externalEventId: { $type: 'string' }
      });
    });
  });

  describe('Incident Schema', () => {
    test('creates an incident with expected defaults and embedded rootCauseAssessment structure', async () => {
      const now = new Date();
      const incident = await Incident.create({
        title: 'checkout-service elevated 5xx failures',
        severity: 'sev2',
        environment: 'production',
        primaryService: 'Checkout-Service',
        affectedServices: ['checkout-service', 'api-gateway'],
        correlationKeys: ['trace:production:tr-1001'],
        startedAt: now,
        lastEventAt: now
      });

      expect(incident.status).toBe('open');
      expect(incident.primaryService).toBe('checkout-service');
      expect(incident.resolvedAt).toBeNull();
      expect(incident.eventCount).toBe(1);
      expect(incident.uniqueEventCount).toBe(1);
      expect(incident.rootCauseAssessment.status).toBe('insufficient_evidence');
      expect(incident.rootCauseAssessment.primaryHypothesisId).toBeNull();
      expect(incident.rootCauseAssessment.hasNewCompetingEvidence).toBe(false);
      expect(incident.rootCauseAssessment.competingHypothesisRuleId).toBeNull();
      expect(incident.rootCauseAssessment.hypotheses).toEqual([]);
    });

    test('rejects invalid incident status or environment enums', async () => {
      const now = new Date();
      await expect(
        Incident.create({
          title: 'Invalid incident',
          status: 'closed',
          severity: 'sev1',
          environment: 'production',
          primaryService: 'auth-service',
          startedAt: now,
          lastEventAt: now
        })
      ).rejects.toThrow(mongoose.Error.ValidationError);

      await expect(
        Incident.create({
          title: 'Invalid env',
          severity: 'sev1',
          environment: 'qa-unknown',
          primaryService: 'auth-service',
          startedAt: now,
          lastEventAt: now
        })
      ).rejects.toThrow(mongoose.Error.ValidationError);
    });
  });

  describe('Event Schema & Nullable incidentId', () => {
    const baseEventPayload = () => ({
      source: 'ci-cd',
      service: 'Checkout-Service',
      environment: 'production',
      category: 'deploy',
      severity: 'info',
      eventType: 'deploy_completed',
      message: 'Deployed checkout-service v2.14.0',
      occurredAt: new Date('2026-12-10T10:00:00.000Z'),
      fingerprint: 'a1b2c3d4e5f60718',
      causalRole: 'trigger_candidate',
      correlationReason: 'Unattached baseline event (no active incident at ingestion)',
      lastSeenAt: new Date('2026-12-10T10:00:00.000Z')
    });

    test('explicitly allows incidentId to be null for unattached baseline events', async () => {
      const event = await Event.create(baseEventPayload());

      expect(event.incidentId).toBeNull();
      expect(event.service).toBe('checkout-service');
      expect(event.occurrenceCount).toBe(1);

      const persisted = await Event.findById(event._id).lean();
      expect(persisted.incidentId).toBeNull();
    });

    test('links Event to an Incident via ObjectId ref', async () => {
      const now = new Date();
      const incident = await Incident.create({
        title: 'checkout-service 5xx burst',
        severity: 'sev2',
        environment: 'production',
        primaryService: 'checkout-service',
        startedAt: now,
        lastEventAt: now
      });

      const event = await Event.create({
        ...baseEventPayload(),
        incidentId: incident._id,
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        causalRole: 'symptom',
        correlationReason: 'Created new incident'
      });

      expect(event.incidentId.toString()).toBe(incident._id.toString());
    });

    test('allows multiple events with externalEventId: null from the same source', async () => {
      const e1 = await Event.create({ ...baseEventPayload(), externalEventId: null });
      const e2 = await Event.create({ ...baseEventPayload(), externalEventId: null });

      expect(e1._id).toBeDefined();
      expect(e2._id).toBeDefined();
      expect(e1._id.toString()).not.toBe(e2._id.toString());
    });

    test('enforces partial unique idempotency on (source, externalEventId) for string IDs', async () => {
      await Event.create({ ...baseEventPayload(), externalEventId: 'evt-unique-100' });

      // Same source + same externalEventId must throw duplicate key E11000
      await expect(
        Event.create({ ...baseEventPayload(), externalEventId: 'evt-unique-100' })
      ).rejects.toMatchObject({ code: 11000 });

      // Different source + same externalEventId is allowed
      const differentSource = await Event.create({
        ...baseEventPayload(),
        source: 'app-logger',
        externalEventId: 'evt-unique-100'
      });
      expect(differentSource._id).toBeDefined();
    });

    test('enforces attributes (16KB) and rawPayload (32KB) size safeguards and integer occurrenceCount', async () => {
      const oversizedAttributes = { blob: 'x'.repeat(17 * 1024) };
      await expect(
        Event.create({ ...baseEventPayload(), attributes: oversizedAttributes })
      ).rejects.toThrow(mongoose.Error.ValidationError);

      const oversizedRaw = { blob: 'y'.repeat(33 * 1024) };
      await expect(
        Event.create({ ...baseEventPayload(), rawPayload: oversizedRaw })
      ).rejects.toThrow(mongoose.Error.ValidationError);

      await expect(
        Event.create({ ...baseEventPayload(), occurrenceCount: 1.5 })
      ).rejects.toThrow(mongoose.Error.ValidationError);
    });
  });
});
