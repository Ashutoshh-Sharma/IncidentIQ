const {
  normalizeMessagePattern,
  computeFingerprint,
  classifyCausalRole,
  normalizeEvent
} = require('../src/services/eventNormalizer');
const { rawEventInputSchema } = require('../src/validators/eventValidator');

describe('Event Normalizer & Fingerprinter', () => {
  test('normalizes message patterns by masking UUIDs, IPs, hex IDs, and numbers', () => {
    const msgA =
      'Timeout querying order 9912 for user 550e8400-e29b-41d4-a716-446655440000 at 10.0.1.4 trace 0xdeadbeef12';
    const msgB =
      'timeout querying order 4821 for user 123e4567-e89b-12d3-a456-426614174000 at 192.168.10.22 trace 0xabcdef1234';

    expect(normalizeMessagePattern(msgA)).toBe(normalizeMessagePattern(msgB));
    expect(normalizeMessagePattern(msgA)).toBe(
      'timeout querying order <num> for user <uuid> at <ip> trace <hex>'
    );
  });

  test('computes deterministic 16-char hex fingerprints across variable error instances', () => {
    const fp1 = computeFingerprint({
      environment: 'production',
      service: 'checkout-service',
      eventType: 'http_5xx_burst',
      message: 'Failed processing order 1001 from 10.0.0.1'
    });
    const fp2 = computeFingerprint({
      environment: 'production',
      service: 'checkout-service',
      eventType: 'http_5xx_burst',
      message: 'Failed processing order 9999 from 10.0.0.8'
    });
    const fpDifferentService = computeFingerprint({
      environment: 'production',
      service: 'payment-service',
      eventType: 'http_5xx_burst',
      message: 'Failed processing order 9999 from 10.0.0.8'
    });
    const fpDifferentEnv = computeFingerprint({
      environment: 'staging',
      service: 'checkout-service',
      eventType: 'http_5xx_burst',
      message: 'Failed processing order 9999 from 10.0.0.8'
    });

    expect(fp1).toMatch(/^[0-9a-f]{16}$/);
    expect(fp1).toBe(fp2);
    expect(fp1).not.toBe(fpDifferentService);
    expect(fp1).not.toBe(fpDifferentEnv);
  });

  test('classifies causal roles deterministically', () => {
    expect(
      classifyCausalRole({ category: 'deploy', eventType: 'deploy_completed', service: 'checkout-service' })
    ).toBe('trigger_candidate');
    expect(
      classifyCausalRole({ category: 'config_change', eventType: 'env_updated', service: 'checkout-service' })
    ).toBe('trigger_candidate');
    expect(
      classifyCausalRole({ category: 'recovery', eventType: 'health_restored', service: 'checkout-service' })
    ).toBe('recovery_signal');
    expect(
      classifyCausalRole({ category: 'dependency', eventType: 'upstream_timeout', service: 'payment-service' })
    ).toBe('dependency_failure');
    expect(
      classifyCausalRole({ category: 'metric_anomaly', eventType: 'db_pool_exhausted', service: 'postgres-primary' })
    ).toBe('dependency_failure');
    expect(
      classifyCausalRole({ category: 'error', eventType: 'http_5xx_burst', service: 'checkout-service' })
    ).toBe('symptom');
  });

  test('normalizes aliases, casings, and namespaced correlation identifiers', () => {
    const raw = {
      source: 'ci-cd',
      service: ' Checkout-Service ',
      environment: 'PRODUCTION',
      category: 'config-change',
      level: 'warn',
      eventType: 'Feature-Flag-Updated',
      message: 'Updated checkout flag',
      timestamp: '2026-12-10T10:00:00.000Z',
      traceId: 'tr-100',
      correlationKey: 'rel-2.1',
      metadata: { flag: 'fast_checkout', enabled: true }
    };

    const parsed = rawEventInputSchema.parse(raw);
    const normalized = normalizeEvent(parsed, raw);

    expect(normalized.service).toBe('checkout-service');
    expect(normalized.environment).toBe('production');
    expect(normalized.category).toBe('config_change');
    expect(normalized.severity).toBe('medium');
    expect(normalized.eventType).toBe('feature_flag_updated');
    expect(normalized.occurredAt).toEqual(new Date('2026-12-10T10:00:00.000Z'));
    expect(normalized.namespacedTraceId).toBe('trace:production:tr-100');
    expect(normalized.namespacedCorrelationKey).toBe('key:production:rel-2.1');
    expect(normalized.attributes).toEqual({ flag: 'fast_checkout', enabled: true });
    expect(normalized.incidentId).toBeNull();
    expect(normalized.causalRole).toBe('trigger_candidate');
  });
});
