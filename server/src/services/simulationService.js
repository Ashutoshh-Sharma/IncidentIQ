const crypto = require('crypto');
const { Event, Incident } = require('../models');
const { AppError } = require('../middleware/errorHandler');
const { ingestEventBatch } = require('./eventIngestionService');
const { reanalyzeIncident } = require('./incidentService');

const MINUTE_MS = 60 * 1000;

const SCENARIOS = [
  {
    id: 'bad-checkout-deployment',
    name: 'E-Commerce Checkout Deployment Outage',
    description:
      'A bad checkout-service release (v2.14.0) triggers immediate HTTP 5xx bursts and api-gateway latency degradation.',
    expectedOutcome: 'probable (BAD_DEPLOYMENT)',
    servicesInvolved: ['checkout-service', 'api-gateway'],
    buildEvents: ({ runId, environment, anchorMs }) => [
      {
        externalEventId: `${runId}-evt-1`,
        source: 'simulator',
        service: 'checkout-service',
        environment,
        category: 'deploy',
        severity: 'info',
        eventType: 'deploy_completed',
        message: 'Deployed checkout-service v2.14.0 (commit a83f19c)',
        occurredAt: new Date(anchorMs - 7 * MINUTE_MS).toISOString(),
        correlationKey: `${runId}-rel-2.14.0`,
        deploymentId: 'v2.14.0',
        attributes: {
          version: '2.14.0',
          previousVersion: '2.13.4',
          commitSha: 'a83f19c',
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'bad-checkout-deployment'
        }
      },
      {
        externalEventId: `${runId}-evt-2`,
        source: 'simulator',
        service: 'checkout-service',
        environment,
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        message: 'NullPointerException in OrderValidator for order 4821',
        occurredAt: new Date(anchorMs - 4 * MINUTE_MS).toISOString(),
        traceId: `${runId}-tr-101`,
        correlationKey: `${runId}-rel-2.14.0`,
        deploymentId: 'v2.14.0',
        attributes: {
          httpStatus: 500,
          errorRatePct: 18.4,
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'bad-checkout-deployment'
        }
      },
      {
        externalEventId: `${runId}-evt-3`,
        source: 'simulator',
        service: 'checkout-service',
        environment,
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        message: 'NullPointerException in OrderValidator for order 4899',
        occurredAt: new Date(anchorMs - 3 * MINUTE_MS).toISOString(),
        traceId: `${runId}-tr-102`,
        correlationKey: `${runId}-rel-2.14.0`,
        deploymentId: 'v2.14.0',
        attributes: {
          httpStatus: 500,
          errorRatePct: 21.0,
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'bad-checkout-deployment'
        }
      },
      {
        externalEventId: `${runId}-evt-4`,
        source: 'simulator',
        service: 'api-gateway',
        environment,
        category: 'metric_anomaly',
        severity: 'high',
        eventType: 'latency_p99_spike',
        message: 'Upstream checkout-service P99 latency reached 1920ms',
        occurredAt: new Date(anchorMs - 2 * MINUTE_MS).toISOString(),
        traceId: `${runId}-tr-101`,
        attributes: {
          p99LatencyMs: 1920,
          targetService: 'checkout-service',
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'bad-checkout-deployment'
        }
      }
    ]
  },
  {
    id: 'db-pool-exhaustion',
    name: 'Postgres Connection Pool Exhaustion',
    description:
      'postgres-primary exhausts all active connections, causing cascading DB wait timeouts across checkout-service and payment-service.',
    expectedOutcome: 'probable (DB_POOL_EXHAUSTION)',
    servicesInvolved: ['postgres-primary', 'checkout-service', 'payment-service'],
    buildEvents: ({ runId, environment, anchorMs }) => [
      {
        externalEventId: `${runId}-evt-1`,
        source: 'simulator',
        service: 'postgres-primary',
        environment,
        category: 'infra',
        severity: 'critical',
        eventType: 'db_pool_exhausted',
        message: 'Postgres primary connection pool exhausted (100/100 active)',
        occurredAt: new Date(anchorMs - 6 * MINUTE_MS).toISOString(),
        correlationKey: `${runId}-db-sat`,
        attributes: {
          poolActive: 100,
          poolMax: 100,
          queuedConnections: 34,
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'db-pool-exhaustion'
        }
      },
      {
        externalEventId: `${runId}-evt-2`,
        source: 'simulator',
        service: 'checkout-service',
        environment,
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        message: 'Database connection wait timeout after 3200ms querying order 7710',
        occurredAt: new Date(anchorMs - 5 * MINUTE_MS).toISOString(),
        correlationKey: `${runId}-db-sat`,
        attributes: {
          dbWaitMs: 3200,
          httpStatus: 500,
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'db-pool-exhaustion'
        }
      },
      {
        externalEventId: `${runId}-evt-3`,
        source: 'simulator',
        service: 'payment-service',
        environment,
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        message: 'Database connection wait timeout after 2800ms recording ledger entry',
        occurredAt: new Date(anchorMs - 4 * MINUTE_MS).toISOString(),
        correlationKey: `${runId}-db-sat`,
        attributes: {
          dbWaitMs: 2800,
          httpStatus: 500,
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'db-pool-exhaustion'
        }
      }
    ]
  },
  {
    id: 'payment-gateway-outage',
    name: 'Downstream Payment Gateway Timeout Cascade',
    description:
      'External payment gateway returns 504 timeouts, tripping payment-service circuit breakers and cascading 5xx errors to checkout-service.',
    expectedOutcome: 'probable (DOWNSTREAM_DEPENDENCY_OUTAGE)',
    servicesInvolved: ['payment-gateway-external', 'payment-service', 'checkout-service'],
    buildEvents: ({ runId, environment, anchorMs }) => [
      {
        externalEventId: `${runId}-evt-1`,
        source: 'simulator',
        service: 'payment-gateway-external',
        environment,
        category: 'dependency',
        severity: 'critical',
        eventType: 'upstream_timeout',
        message: 'External payment gateway timed out (HTTP 504)',
        occurredAt: new Date(anchorMs - 5 * MINUTE_MS).toISOString(),
        traceId: `${runId}-tr-pay-1`,
        attributes: {
          httpStatus: 504,
          timeoutPct: 62,
          targetService: 'payment-gateway-external',
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'payment-gateway-outage'
        }
      },
      {
        externalEventId: `${runId}-evt-2`,
        source: 'simulator',
        service: 'payment-service',
        environment,
        category: 'dependency',
        severity: 'high',
        eventType: 'circuit_breaker_open',
        message: 'Circuit breaker opened for payment-gateway-external',
        occurredAt: new Date(anchorMs - 4.5 * MINUTE_MS).toISOString(),
        traceId: `${runId}-tr-pay-1`,
        attributes: {
          circuitState: 'open',
          targetService: 'payment-gateway-external',
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'payment-gateway-outage'
        }
      },
      {
        externalEventId: `${runId}-evt-3`,
        source: 'simulator',
        service: 'payment-service',
        environment,
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        message: 'Payment authorization failed due to open circuit breaker',
        occurredAt: new Date(anchorMs - 4 * MINUTE_MS).toISOString(),
        traceId: `${runId}-tr-pay-1`,
        attributes: {
          httpStatus: 503,
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'payment-gateway-outage'
        }
      },
      {
        externalEventId: `${runId}-evt-4`,
        source: 'simulator',
        service: 'checkout-service',
        environment,
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        message: 'Checkout failed calling payment-service',
        occurredAt: new Date(anchorMs - 3 * MINUTE_MS).toISOString(),
        traceId: `${runId}-tr-pay-1`,
        attributes: {
          httpStatus: 502,
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'payment-gateway-outage'
        }
      }
    ]
  },
  {
    id: 'redis-cache-stampede',
    name: 'Redis Cache Outage & DB Stampede',
    description:
      'redis-cache disconnects, causing cache miss stampedes onto postgres-primary and P99 latency spikes in auth-service.',
    expectedOutcome: 'probable (CACHE_FAILURE_OR_STAMPEDE)',
    servicesInvolved: ['redis-cache', 'auth-service', 'postgres-primary'],
    buildEvents: ({ runId, environment, anchorMs }) => [
      {
        externalEventId: `${runId}-evt-1`,
        source: 'simulator',
        service: 'redis-cache',
        environment,
        category: 'infra',
        severity: 'critical',
        eventType: 'cache_disconnected',
        message: 'Redis cluster primary unreachable; hit ratio collapsed to 0.08',
        occurredAt: new Date(anchorMs - 6 * MINUTE_MS).toISOString(),
        correlationKey: `${runId}-cache-drop`,
        attributes: {
          cacheHitRatio: 0.08,
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'redis-cache-stampede'
        }
      },
      {
        externalEventId: `${runId}-evt-2`,
        source: 'simulator',
        service: 'auth-service',
        environment,
        category: 'metric_anomaly',
        severity: 'high',
        eventType: 'latency_p99_spike',
        message: 'Session verification P99 latency spiked to 1850ms',
        occurredAt: new Date(anchorMs - 5 * MINUTE_MS).toISOString(),
        correlationKey: `${runId}-cache-drop`,
        attributes: {
          p99LatencyMs: 1850,
          latencyMultiplier: 4.5,
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'redis-cache-stampede'
        }
      },
      {
        externalEventId: `${runId}-evt-3`,
        source: 'simulator',
        service: 'postgres-primary',
        environment,
        category: 'metric_anomaly',
        severity: 'high',
        eventType: 'db_load_spike',
        message: 'Database read load spiked following cache bypass',
        occurredAt: new Date(anchorMs - 4 * MINUTE_MS).toISOString(),
        correlationKey: `${runId}-cache-drop`,
        attributes: {
          poolActive: 84,
          poolMax: 100,
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'redis-cache-stampede'
        }
      }
    ]
  },
  {
    id: 'ambiguous-isolated-errors',
    name: 'Ambiguous Isolated 5xx Spike',
    description:
      'Isolated repeated 5xx errors on catalog-service with no preceding deploy, dependency outage, or saturation signal—demonstrates the insufficient_evidence guardrail.',
    expectedOutcome: 'insufficient_evidence (blocks 422 confirmation)',
    servicesInvolved: ['catalog-service'],
    buildEvents: ({ runId, environment, anchorMs }) => [
      {
        externalEventId: `${runId}-evt-1`,
        source: 'simulator',
        service: 'catalog-service',
        environment,
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        message: 'Unexpected failure rendering catalog item 101',
        occurredAt: new Date(anchorMs - 5 * MINUTE_MS).toISOString(),
        correlationKey: `${runId}-isolated`,
        attributes: {
          httpStatus: 500,
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'ambiguous-isolated-errors'
        }
      },
      {
        externalEventId: `${runId}-evt-2`,
        source: 'simulator',
        service: 'catalog-service',
        environment,
        category: 'error',
        severity: 'high',
        eventType: 'http_5xx_burst',
        message: 'Unexpected failure rendering catalog item 205',
        occurredAt: new Date(anchorMs - 1 * MINUTE_MS).toISOString(),
        correlationKey: `${runId}-isolated`,
        attributes: {
          httpStatus: 500,
          simulated: true,
          simulationRunId: runId,
          scenarioId: 'ambiguous-isolated-errors'
        }
      }
    ]
  }
];

function listScenarios() {
  return SCENARIOS.map(({ id, name, description, expectedOutcome, servicesInvolved }) => ({
    id,
    name,
    description,
    expectedOutcome,
    servicesInvolved
  }));
}

async function runScenario({ scenarioId, environment = 'sandbox' }) {
  const scenario = SCENARIOS.find((s) => s.id === scenarioId);
  if (!scenario) {
    throw new AppError(404, 'RESOURCE_NOT_FOUND', `Scenario "${scenarioId}" not found`);
  }

  const runId = `sim-${crypto.randomBytes(4).toString('hex')}`;
  const anchorMs = Date.now();
  const rawEvents = scenario.buildEvents({ runId, environment, anchorMs });

  const batchOutcome = await ingestEventBatch(rawEvents);
  const affectedIncidents = batchOutcome.body.affectedIncidents || [];
  const incidentIds = affectedIncidents.map((inc) => String(inc._id));

  return {
    scenarioId: scenario.id,
    runId,
    environment,
    ingestedCount: batchOutcome.body.processedCount,
    deduplicatedCount: batchOutcome.body.deduplicatedCount,
    incidentIds,
    primaryIncident: affectedIncidents[0] || null
  };
}

/**
 * Safely delete simulated events (scoped to runId and/or environment) without ever
 * deleting incidents that contain external (non-simulator) or other kept events.
 */
async function resetSimulations({ runId, environment } = {}) {
  const eventFilter = { source: 'simulator' };
  if (runId) {
    eventFilter.$or = [{ simulationRunId: runId }, { 'attributes.simulationRunId': runId }];
  }
  if (environment) {
    eventFilter.environment = environment;
  }

  const targetEvents = await Event.find(eventFilter).select('_id incidentId').lean();
  if (targetEvents.length === 0) {
    return { deletedEvents: 0, deletedIncidents: 0, preservedIncidents: 0 };
  }

  const touchedIncidentIds = Array.from(
    new Set(targetEvents.map((e) => e.incidentId).filter(Boolean).map((id) => String(id)))
  );

  const deleteResult = await Event.deleteMany({
    _id: { $in: targetEvents.map((e) => e._id) }
  });

  let deletedIncidents = 0;
  let preservedIncidents = 0;

  for (const incId of touchedIncidentIds) {
    const remaining = await Event.find({ incidentId: incId })
      .sort({ occurredAt: 1, _id: 1 })
      .lean();

    if (remaining.length === 0) {
      const delInc = await Incident.deleteOne({ _id: incId });
      deletedIncidents += delInc.deletedCount || 0;
      continue;
    }

    // Incident still has remaining events (external or from another simulation run) -> preserve & recompute
    preservedIncidents += 1;
    let startedAt = remaining[0].occurredAt;
    let lastEventAt = remaining[0].occurredAt;
    const services = new Set();
    const keys = new Set();
    let eventCount = 0;

    for (const evt of remaining) {
      if (evt.occurredAt < startedAt) startedAt = evt.occurredAt;
      if (evt.occurredAt > lastEventAt) lastEventAt = evt.occurredAt;
      services.add(evt.service);
      if (evt.namespacedTraceId) keys.add(evt.namespacedTraceId);
      if (evt.namespacedCorrelationKey) keys.add(evt.namespacedCorrelationKey);
      eventCount += evt.occurrenceCount || 1;
    }

    await Incident.updateOne(
      { _id: incId },
      {
        $set: {
          startedAt,
          lastEventAt,
          affectedServices: Array.from(services),
          correlationKeys: Array.from(keys),
          uniqueEventCount: remaining.length,
          eventCount
        }
      }
    );

    await reanalyzeIncident(incId);
  }

  return {
    deletedEvents: deleteResult.deletedCount || 0,
    deletedIncidents,
    preservedIncidents
  };
}

module.exports = {
  SCENARIOS,
  listScenarios,
  runScenario,
  resetSimulations
};
