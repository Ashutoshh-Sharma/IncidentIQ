import assert from 'node:assert/strict';
import test from 'node:test';
import { getHypothesisUniqueFingerprints } from '../src/utils/formatters.js';

test('fingerprint evidence uses actual distinct event hashes rather than signal labels or row count', () => {
  const hypothesis = {
    supportingEventIds: ['event-1', 'event-2', 'event-3', 'event-4', 'event-5'],
    uniqueFingerprints: ['stored-hash-1', 'stored-hash-2'],
    evidenceSignals: ['matched_signal_1', 'matched_signal_2', 'matched_signal_3']
  };
  const eventById = new Map([
    ['event-1', { fingerprint: 'hash-1' }],
    ['event-2', { fingerprint: 'hash-1' }],
    ['event-3', { fingerprint: 'hash-1' }],
    ['event-4', { fingerprint: 'hash-1' }],
    ['event-5', { fingerprint: 'hash-2' }]
  ]);

  assert.deepEqual(getHypothesisUniqueFingerprints(hypothesis, eventById), ['hash-1', 'hash-2']);
  assert.deepEqual(getHypothesisUniqueFingerprints(hypothesis), ['stored-hash-1', 'stored-hash-2']);
});
