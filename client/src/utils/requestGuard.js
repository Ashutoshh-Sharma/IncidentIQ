/**
 * Creates a monotonic request tracker so stale or invalidated async requests
 * cannot commit results, errors, or loading-state changes.
 */
export function createRequestGuard() {
  let latestId = 0;

  return {
    begin() {
      latestId += 1;
      const requestId = latestId;
      return {
        requestId,
        isCurrent() {
          return requestId === latestId;
        }
      };
    },
    invalidate() {
      latestId += 1;
    },
    getCurrentId() {
      return latestId;
    }
  };
}

/**
 * Loads incident detail and timeline together under a request guard.
 * Ensures superseded or invalidated requests cannot touch data, error, or loading state.
 */
export async function loadIncidentWorkspace({
  guard,
  fetchIncident,
  fetchTimeline,
  onStart,
  onSuccess,
  onError,
  onFinish
}) {
  const token = guard.begin();
  onStart?.();

  try {
    const [incRes, tlRes] = await Promise.all([fetchIncident(), fetchTimeline()]);
    if (!token.isCurrent()) {
      return false;
    }
    onSuccess(incRes, tlRes);
    return true;
  } catch (err) {
    if (!token.isCurrent()) {
      return false;
    }
    onError?.(err);
    return false;
  } finally {
    if (token.isCurrent()) {
      onFinish?.();
    }
  }
}
