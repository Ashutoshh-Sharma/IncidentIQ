import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequestGuard, loadIncidentWorkspace } from '../src/utils/requestGuard.js';

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMockWorkspaceState() {
  return {
    incident: null,
    timelineData: { totalEvents: 0, timeline: [] },
    loading: true,
    error: null,
    commitCount: 0,
    errorCount: 0,
    finishCount: 0
  };
}

function startWorkspaceLoad(guard, state, incPromise, tlPromise) {
  return loadIncidentWorkspace({
    guard,
    fetchIncident: () => incPromise,
    fetchTimeline: () => tlPromise,
    onStart: () => {
      state.loading = true;
      state.error = null;
    },
    onSuccess: (incRes, tlRes) => {
      state.incident = incRes.incident;
      state.timelineData = tlRes;
      state.commitCount += 1;
    },
    onError: (err) => {
      state.error = err;
      state.errorCount += 1;
    },
    onFinish: () => {
      state.loading = false;
      state.finishCount += 1;
    }
  });
}

test('commits only newer request when newer completes before older request', async () => {
  const guard = createRequestGuard();
  const state = createMockWorkspaceState();

  const incOld = createDeferred();
  const tlOld = createDeferred();
  const incNew = createDeferred();
  const tlNew = createDeferred();

  const olderRun = startWorkspaceLoad(guard, state, incOld.promise, tlOld.promise);
  const newerRun = startWorkspaceLoad(guard, state, incNew.promise, tlNew.promise);

  // Newer request resolves first
  incNew.resolve({ incident: { _id: 'inc-new', title: 'New Incident' } });
  tlNew.resolve({ totalEvents: 2, timeline: [{ _id: 'evt-new-1' }, { _id: 'evt-new-2' }] });
  const newerCommitted = await newerRun;

  assert.equal(newerCommitted, true);
  assert.deepEqual(state.incident, { _id: 'inc-new', title: 'New Incident' });
  assert.equal(state.timelineData.totalEvents, 2);
  assert.equal(state.loading, false);
  assert.equal(state.error, null);
  assert.equal(state.commitCount, 1);
  assert.equal(state.finishCount, 1);

  // Older request resolves later and must be ignored completely
  incOld.resolve({ incident: { _id: 'inc-old', title: 'Stale Incident' } });
  tlOld.resolve({ totalEvents: 99, timeline: [{ _id: 'evt-old-1' }] });
  const olderCommitted = await olderRun;

  assert.equal(olderCommitted, false);
  assert.deepEqual(state.incident, { _id: 'inc-new', title: 'New Incident' });
  assert.equal(state.timelineData.totalEvents, 2);
  assert.equal(state.loading, false);
  assert.equal(state.error, null);
  assert.equal(state.commitCount, 1);
  assert.equal(state.finishCount, 1);
});

test('stale request does not clear loading state while newer request is pending', async () => {
  const guard = createRequestGuard();
  const state = createMockWorkspaceState();

  const incOld = createDeferred();
  const tlOld = createDeferred();
  const incNew = createDeferred();
  const tlNew = createDeferred();

  const olderRun = startWorkspaceLoad(guard, state, incOld.promise, tlOld.promise);
  const newerRun = startWorkspaceLoad(guard, state, incNew.promise, tlNew.promise);

  assert.equal(state.loading, true);

  // Older request finishes while newer request is still in flight
  incOld.resolve({ incident: { _id: 'inc-old' } });
  tlOld.resolve({ totalEvents: 1, timeline: [{ _id: 'evt-old' }] });
  const olderCommitted = await olderRun;

  assert.equal(olderCommitted, false);
  assert.equal(state.loading, true, 'loading must remain true while newer request is pending');
  assert.equal(state.incident, null);
  assert.equal(state.finishCount, 0);

  // Newer request finishes cleanly
  incNew.resolve({ incident: { _id: 'inc-new' } });
  tlNew.resolve({ totalEvents: 1, timeline: [{ _id: 'evt-new' }] });
  const newerCommitted = await newerRun;

  assert.equal(newerCommitted, true);
  assert.deepEqual(state.incident, { _id: 'inc-new' });
  assert.equal(state.loading, false);
  assert.equal(state.finishCount, 1);
});

test('stale request failure does not overwrite error or clear loading state', async () => {
  const guard = createRequestGuard();
  const state = createMockWorkspaceState();

  const incOld = createDeferred();
  const tlOld = createDeferred();
  const incNew = createDeferred();
  const tlNew = createDeferred();

  const olderRun = startWorkspaceLoad(guard, state, incOld.promise, tlOld.promise);
  const newerRun = startWorkspaceLoad(guard, state, incNew.promise, tlNew.promise);

  // Older request rejects while newer is still pending
  incOld.reject(new Error('Stale 500 error'));
  const olderCommitted = await olderRun;

  assert.equal(olderCommitted, false);
  assert.equal(state.error, null);
  assert.equal(state.errorCount, 0);
  assert.equal(state.loading, true);
  assert.equal(state.finishCount, 0);

  // Newer request succeeds cleanly
  incNew.resolve({ incident: { _id: 'inc-new' } });
  tlNew.resolve({ totalEvents: 0, timeline: [] });
  const newerCommitted = await newerRun;

  assert.equal(newerCommitted, true);
  assert.equal(state.error, null);
  assert.equal(state.loading, false);
});

test('latest request failure calls onError and clears loading state', async () => {
  const guard = createRequestGuard();
  const state = createMockWorkspaceState();

  const incReject = createDeferred();
  const tlPending = createDeferred();
  const latestRun = startWorkspaceLoad(guard, state, incReject.promise, tlPending.promise);
  const error = new Error('Latest request failed');

  incReject.reject(error);
  const committed = await latestRun;

  assert.equal(committed, false);
  assert.equal(state.error, error);
  assert.equal(state.errorCount, 1);
  assert.equal(state.loading, false);
  assert.equal(state.finishCount, 1);
});

test('invalidated request (cleanup/unmount) does not update incident, timeline, error, or loading state', async () => {
  const guard = createRequestGuard();
  const state = createMockWorkspaceState();

  const incPendingResolve = createDeferred();
  const tlPendingResolve = createDeferred();

  const pendingResolveRun = startWorkspaceLoad(
    guard,
    state,
    incPendingResolve.promise,
    tlPendingResolve.promise
  );

  // Simulate useEffect cleanup / unmount invalidation while request is pending
  guard.invalidate();

  incPendingResolve.resolve({ incident: { _id: 'inc-unmounted' } });
  tlPendingResolve.resolve({ totalEvents: 5, timeline: [{ _id: 'evt-x' }] });
  const resolveCommitted = await pendingResolveRun;

  assert.equal(resolveCommitted, false);
  assert.equal(state.incident, null);
  assert.deepEqual(state.timelineData, { totalEvents: 0, timeline: [] });
  assert.equal(state.error, null);
  assert.equal(state.commitCount, 0);
  assert.equal(state.finishCount, 0);
  assert.equal(state.loading, true, 'invalidated request must not call onFinish/setLoading');

  // Also verify invalidated rejection path
  const incPendingReject = createDeferred();
  const tlPendingReject = createDeferred();
  const pendingRejectRun = startWorkspaceLoad(
    guard,
    state,
    incPendingReject.promise,
    tlPendingReject.promise
  );

  guard.invalidate();
  incPendingReject.reject(new Error('Network aborted after unmount'));
  const rejectCommitted = await pendingRejectRun;

  assert.equal(rejectCommitted, false);
  assert.equal(state.error, null);
  assert.equal(state.errorCount, 0);
  assert.equal(state.finishCount, 0);
});
