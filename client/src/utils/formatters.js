const dateFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

const RULE_LABELS = {
  BAD_DEPLOYMENT: 'Bad Deployment',
  DB_POOL_EXHAUSTION: 'Database Pool Exhaustion',
  DOWNSTREAM_DEPENDENCY_OUTAGE: 'Downstream Dependency Outage',
  CACHE_FAILURE_OR_STAMPEDE: 'Redis Cache Failure / Stampede',
  TRAFFIC_SURGE_RATE_LIMIT: 'Edge Traffic Surge / Rate Limit'
};

const EVENT_TYPE_LABELS = {
  deploy_completed: 'Deployment Completed',
  deploy_rollback: 'Deployment Rollback',
  rollback_started: 'Rollback Started',
  config_changed: 'Configuration Changed',
  http_5xx_burst: 'HTTP 5xx Error Burst',
  latency_p99_spike: 'P99 Latency Spike',
  db_pool_exhausted: 'DB Connection Pool Exhausted',
  db_load_spike: 'DB Read/Load Spike',
  db_latency_spike: 'DB Latency Spike',
  upstream_timeout: 'Upstream Gateway Timeout',
  circuit_breaker_open: 'Circuit Breaker Opened',
  dependency_5xx: 'Downstream Dependency 5xx',
  cache_disconnected: 'Cache Cluster Disconnected',
  cache_eviction_spike: 'Cache Eviction Spike',
  cache_timeout: 'Cache Request Timeout',
  cache_hit_ratio_drop: 'Cache Hit Ratio Drop',
  traffic_spike: 'Edge Traffic Spike',
  rate_limit_exceeded: 'Rate Limit Exceeded (429)',
  crash_loop: 'Service Crash Loop'
};

const CAUSAL_ROLE_LABELS = {
  trigger_candidate: 'Deployment / Trigger',
  dependency_failure: 'Dependency Failure',
  symptom: 'Impact Symptom',
  recovery_signal: 'Recovery Signal',
  context: 'Context Signal'
};

function toTitleWords(raw) {
  return String(raw)
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function formatRuleName(ruleId) {
  if (!ruleId) return '';
  return RULE_LABELS[ruleId] || toTitleWords(String(ruleId).toLowerCase());
}

export function formatEventType(eventType) {
  if (!eventType) return '';
  return EVENT_TYPE_LABELS[eventType] || toTitleWords(eventType);
}

export function formatCausalRole(causalRole) {
  if (!causalRole) return 'Context';
  return CAUSAL_ROLE_LABELS[causalRole] || toTitleWords(causalRole);
}

export function formatTimestamp(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return dateFormatter.format(date);
}

export function formatRelativeTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const diffSec = Math.round((Date.now() - date.getTime()) / 1000);
  if (Math.abs(diffSec) < 60) return `${Math.max(0, diffSec)}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (Math.abs(diffMin) < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (Math.abs(diffHr) < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  return `${diffDay}d ago`;
}

export function formatSignalLabel(signal) {
  if (!signal) return '';
  return signal.replace(/_/g, ' ');
}

/**
 * Derive actual deduplicated fingerprint hashes for a hypothesis.
 * Never counts rule signal labels or un-deduplicated supporting event rows.
 */
export function getHypothesisUniqueFingerprints(hypothesis, eventById = null) {
  const supportingIds = hypothesis?.supportingEventIds || [];
  const fromEvents = supportingIds
    .map((evtId) => eventById?.get?.(String(evtId))?.fingerprint)
    .filter(Boolean);

  if (supportingIds.length > 0 && fromEvents.length === supportingIds.length) {
    return Array.from(new Set(fromEvents));
  }

  if (Array.isArray(hypothesis?.uniqueFingerprints) && hypothesis.uniqueFingerprints.length > 0) {
    return Array.from(new Set(hypothesis.uniqueFingerprints.filter(Boolean)));
  }

  return Array.from(new Set(fromEvents));
}
