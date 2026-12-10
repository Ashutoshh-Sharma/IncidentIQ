const crypto = require('crypto');
const { SEVERITY_ALIAS_MAP } = require('../validators/eventValidator');

const DEPENDENCY_SERVICES = new Set([
  'postgres-primary',
  'redis-cache',
  'payment-gateway-external'
]);

const DEPENDENCY_EVENT_TYPES = new Set([
  'upstream_timeout',
  'circuit_breaker_open',
  'dependency_5xx',
  'db_pool_exhausted',
  'db_load_spike',
  'db_latency_spike',
  'cache_disconnected',
  'cache_eviction_spike',
  'cache_timeout',
  'cache_hit_ratio_drop'
]);

/**
 * Strip variable tokens (UUIDs, hex IDs, IPv4 addresses, numbers) from log messages
 * so repeated instances of the same failure class produce the same fingerprint.
 */
function normalizeMessagePattern(message) {
  return message
    .toLowerCase()
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, '<ip>')
    .replace(/\b(?:0x)?[0-9a-f]{8,}\b/gi, '<hex>')
    .replace(/\b\d+(?:\.\d+)?\b/g, '<num>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Compute a deterministic 16-character SHA-256 fingerprint for deduplication and evidence tracking.
 */
function computeFingerprint({ environment, service, eventType, message }) {
  const pattern = normalizeMessagePattern(message);
  const input = `${environment}|${service}|${eventType}|${pattern}`;
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 16);
}

/**
 * Deterministically classify an event's causal role from its normalized fields.
 */
function classifyCausalRole({ category, eventType, service }) {
  if (category === 'deploy' || category === 'config_change') {
    return 'trigger_candidate';
  }
  if (category === 'recovery') {
    return 'recovery_signal';
  }
  if (category === 'infra' || category === 'dependency') {
    return 'dependency_failure';
  }
  if (
    (category === 'error' || category === 'metric_anomaly') &&
    (DEPENDENCY_SERVICES.has(service) || DEPENDENCY_EVENT_TYPES.has(eventType))
  ) {
    return 'dependency_failure';
  }
  if (category === 'error' || category === 'metric_anomaly') {
    return 'symptom';
  }
  return 'context';
}

function extractSimulationRunId(validatedInput, attributes) {
  const rawRunId =
    validatedInput.simulationRunId ??
    (attributes && typeof attributes.simulationRunId === 'string'
      ? attributes.simulationRunId
      : null);

  if (typeof rawRunId === 'string' && rawRunId.trim().length > 0) {
    return rawRunId.trim().slice(0, 128);
  }

  if (
    validatedInput.source === 'simulator' ||
    Boolean(attributes && attributes.simulated === true)
  ) {
    return 'simulator-unscoped';
  }

  return null;
}

/**
 * Convert validated raw event input into a canonical Event document payload.
 */
function normalizeEvent(validatedInput, rawInput = validatedInput) {
  const rawSeverity = validatedInput.severity ?? validatedInput.level;
  const severity = SEVERITY_ALIAS_MAP[rawSeverity];

  const rawTime = validatedInput.occurredAt ?? validatedInput.timestamp;
  const occurredAt = rawTime instanceof Date ? rawTime : new Date(rawTime);

  const traceId = validatedInput.traceId || null;
  const correlationKey = validatedInput.correlationKey || null;
  const environment = validatedInput.environment;

  const namespacedTraceId = traceId ? `trace:${environment}:${traceId}` : null;
  const namespacedCorrelationKey = correlationKey ? `key:${environment}:${correlationKey}` : null;

  const attributes = validatedInput.attributes ?? validatedInput.metadata ?? {};
  const simulationRunId = extractSimulationRunId(validatedInput, attributes);

  const fingerprint = computeFingerprint({
    environment,
    service: validatedInput.service,
    eventType: validatedInput.eventType,
    message: validatedInput.message
  });

  const causalRole = classifyCausalRole({
    category: validatedInput.category,
    eventType: validatedInput.eventType,
    service: validatedInput.service
  });

  return {
    externalEventId: validatedInput.externalEventId || null,
    incidentId: validatedInput.incidentId || null,
    source: validatedInput.source,
    service: validatedInput.service,
    environment,
    category: validatedInput.category,
    severity,
    eventType: validatedInput.eventType,
    message: validatedInput.message,
    occurredAt,
    ingestedAt: new Date(),
    traceId,
    correlationKey,
    namespacedTraceId,
    namespacedCorrelationKey,
    deploymentId: validatedInput.deploymentId || null,
    simulationRunId,
    fingerprint,
    causalRole,
    occurrenceCount: 1,
    lastSeenAt: occurredAt,
    attributes,
    rawPayload: rawInput
  };
}

module.exports = {
  normalizeMessagePattern,
  computeFingerprint,
  classifyCausalRole,
  extractSimulationRunId,
  normalizeEvent
};
