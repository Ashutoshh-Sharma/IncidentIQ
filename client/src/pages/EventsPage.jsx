import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { ChevronDown, ChevronRight, RefreshCw, X } from 'lucide-react';
import { api } from '../api/client';
import {
  CausalRoleBadge,
  EnvironmentBadge,
  SeverityBadge,
  SimulatedBadge
} from '../components/Badges';
import CopyButton from '../components/CopyButton';
import ErrorBanner from '../components/ErrorBanner';
import { formatTimestamp } from '../utils/formatters';

export default function EventsPage() {
  const { setEnvContext } = useOutletContext() || {};

  const [filters, setFilters] = useState({
    service: '',
    eventType: '',
    environment: '',
    category: '',
    severity: '',
    unattachedOnly: false,
    from: '',
    to: '',
    page: 1,
    limit: 20
  });
  const [serviceInput, setServiceInput] = useState('');
  const [eventTypeInput, setEventTypeInput] = useState('');
  const latestReqRef = useRef(0);

  const [data, setData] = useState({
    items: [],
    pagination: { page: 1, limit: 20, total: 0, totalPages: 1 }
  });
  const [expandedId, setExpandedId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    document.title = 'Event Explorer | IncidentIQ';
  }, []);

  useEffect(() => {
    setEnvContext?.(filters.environment || '');
    return () => setEnvContext?.('');
  }, [filters.environment, setEnvContext]);

  useEffect(() => {
    const trimmed = serviceInput.trim();
    if (trimmed === filters.service) return undefined;
    const timer = setTimeout(() => {
      setFilters((prev) =>
        prev.service === trimmed ? prev : { ...prev, service: trimmed, page: 1 }
      );
    }, 350);
    return () => clearTimeout(timer);
  }, [serviceInput, filters.service]);

  useEffect(() => {
    const trimmed = eventTypeInput.trim();
    if (trimmed === filters.eventType) return undefined;
    const timer = setTimeout(() => {
      setFilters((prev) =>
        prev.eventType === trimmed ? prev : { ...prev, eventType: trimmed, page: 1 }
      );
    }, 350);
    return () => clearTimeout(timer);
  }, [eventTypeInput, filters.eventType]);

  const fetchEvents = useCallback(async () => {
    const reqId = ++latestReqRef.current;
    setLoading(true);
    setError(null);
    try {
      const params = {
        service: filters.service,
        eventType: filters.eventType,
        environment: filters.environment,
        category: filters.category,
        severity: filters.severity,
        incidentId: filters.unattachedOnly ? 'null' : undefined,
        from: filters.from ? new Date(filters.from).toISOString() : undefined,
        to: filters.to ? new Date(filters.to).toISOString() : undefined,
        page: filters.page,
        limit: filters.limit,
        sortBy: 'occurredAt',
        sortOrder: 'desc'
      };
      const res = await api.listEvents(params);
      if (reqId === latestReqRef.current) {
        setData(res);
      }
    } catch (err) {
      if (reqId === latestReqRef.current) {
        setError(err);
      }
    } finally {
      if (reqId === latestReqRef.current) {
        setLoading(false);
      }
    }
  }, [filters]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  function updateFilter(key, value) {
    setFilters((prev) => ({
      ...prev,
      [key]: value,
      page: key === 'page' ? value : 1
    }));
  }

  function clearFilters() {
    setServiceInput('');
    setEventTypeInput('');
    setFilters({
      service: '',
      eventType: '',
      environment: '',
      category: '',
      severity: '',
      unattachedOnly: false,
      from: '',
      to: '',
      page: 1,
      limit: 20
    });
  }

  const { items, pagination } = data;
  const hasActiveFilters = Boolean(
    serviceInput ||
      eventTypeInput ||
      filters.environment ||
      filters.category ||
      filters.severity ||
      filters.unattachedOnly ||
      filters.from ||
      filters.to
  );

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-borderSubtle pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Events</h1>
          <p className="mt-1 text-sm text-inkMuted">
            Search ingested application telemetry, deduplication fingerprints, and incident links.
          </p>
        </div>

        <button
          type="button"
          onClick={fetchEvents}
          disabled={loading}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-borderStrong bg-surface px-3 py-1.5 text-sm font-medium text-ink shadow-xs transition-colors hover:bg-panel disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <section className="rounded-lg border border-borderSubtle bg-surface shadow-xs">
        {/* Filter Strip */}
        <div className="space-y-3 border-b border-borderSubtle p-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label htmlFor="evt-service" className="block text-xs font-medium text-inkMuted">
                Service
              </label>
              <input
                id="evt-service"
                type="text"
                value={serviceInput}
                onChange={(e) => setServiceInput(e.target.value)}
                placeholder="e.g. checkout-service"
                className="mt-1 w-full rounded-md border border-borderStrong bg-surface px-2.5 py-1.5 text-sm text-ink placeholder:text-inkSubtle focus:border-accent"
              />
            </div>

            <div>
              <label htmlFor="evt-type" className="block text-xs font-medium text-inkMuted">
                Event Type
              </label>
              <input
                id="evt-type"
                type="text"
                value={eventTypeInput}
                onChange={(e) => setEventTypeInput(e.target.value)}
                placeholder="e.g. http_5xx_burst"
                className="mt-1 w-full rounded-md border border-borderStrong bg-surface px-2.5 py-1.5 text-sm text-ink placeholder:text-inkSubtle focus:border-accent"
              />
            </div>

            <div>
              <label htmlFor="evt-env" className="block text-xs font-medium text-inkMuted">
                Environment
              </label>
              <select
                id="evt-env"
                value={filters.environment}
                onChange={(e) => updateFilter('environment', e.target.value)}
                className="mt-1 w-full rounded-md border border-borderStrong bg-surface px-2.5 py-1.5 text-sm text-ink"
              >
                <option value="">All</option>
                <option value="production">production</option>
                <option value="staging">staging</option>
                <option value="sandbox">sandbox</option>
              </select>
            </div>

            <div>
              <label htmlFor="evt-category" className="block text-xs font-medium text-inkMuted">
                Category
              </label>
              <select
                id="evt-category"
                value={filters.category}
                onChange={(e) => updateFilter('category', e.target.value)}
                className="mt-1 w-full rounded-md border border-borderStrong bg-surface px-2.5 py-1.5 text-sm text-ink"
              >
                <option value="">All</option>
                <option value="error">error</option>
                <option value="deploy">deploy</option>
                <option value="config_change">config_change</option>
                <option value="infra">infra</option>
                <option value="dependency">dependency</option>
                <option value="metric_anomaly">metric_anomaly</option>
                <option value="recovery">recovery</option>
              </select>
            </div>

            <div>
              <label htmlFor="evt-severity" className="block text-xs font-medium text-inkMuted">
                Severity
              </label>
              <select
                id="evt-severity"
                value={filters.severity}
                onChange={(e) => updateFilter('severity', e.target.value)}
                className="mt-1 w-full rounded-md border border-borderStrong bg-surface px-2.5 py-1.5 text-sm text-ink"
              >
                <option value="">All</option>
                <option value="critical">critical</option>
                <option value="high">high</option>
                <option value="medium">medium</option>
                <option value="low">low</option>
                <option value="info">info</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="evt-from" className="block text-xs font-medium text-inkMuted">
                  From
                </label>
                <input
                  id="evt-from"
                  type="datetime-local"
                  value={filters.from}
                  onChange={(e) => updateFilter('from', e.target.value)}
                  className="mt-1 rounded-md border border-borderStrong bg-surface px-2.5 py-1 text-xs text-ink"
                />
              </div>
              <div>
                <label htmlFor="evt-to" className="block text-xs font-medium text-inkMuted">
                  To
                </label>
                <input
                  id="evt-to"
                  type="datetime-local"
                  value={filters.to}
                  onChange={(e) => updateFilter('to', e.target.value)}
                  className="mt-1 rounded-md border border-borderStrong bg-surface px-2.5 py-1 text-xs text-ink"
                />
              </div>

              <label className="inline-flex min-h-[30px] cursor-pointer items-center gap-2 rounded-md border border-borderSubtle bg-panel px-2.5 py-1 text-xs font-medium text-inkMuted hover:text-ink">
                <input
                  type="checkbox"
                  checked={filters.unattachedOnly}
                  onChange={(e) => updateFilter('unattachedOnly', e.target.checked)}
                  className="rounded border-borderStrong text-accent"
                />
                Unattached baseline only
              </label>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-md border border-borderStrong bg-surface px-2.5 py-1 text-xs font-medium text-inkMuted hover:bg-panel hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Clear filters
              </button>
            )}
          </div>
        </div>

        {/* Event Table */}
        {loading && items.length === 0 ? (
          <div className="p-10 text-center text-sm text-inkMuted">Loading events…</div>
        ) : items.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <h2 className="text-sm font-semibold text-ink">
              {hasActiveFilters ? 'No events match current filters' : 'No events ingested yet'}
            </h2>
            <p className="mt-1 text-sm text-inkMuted">
              {hasActiveFilters
                ? 'Adjust your service, category, or time window filters.'
                : 'Send telemetry via POST /api/events or run a scenario in the Simulator.'}
            </p>
          </div>
        ) : (
          <div tabIndex={0} role="region" aria-labelledby="events-table-caption" className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <caption id="events-table-caption" className="sr-only">
                Normalized application events ordered by most recent occurrence
              </caption>
              <thead className="border-b border-borderSubtle bg-panel text-xs font-medium text-inkSubtle">
                <tr>
                  <th scope="col" className="px-4 py-2.5">
                    Timestamp
                  </th>
                  <th scope="col" className="hidden px-3 py-2.5 md:table-cell">
                    Service
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Event
                  </th>
                  <th scope="col" className="hidden px-3 py-2.5 sm:table-cell">
                    Severity
                  </th>
                  <th scope="col" className="hidden px-3 py-2.5 lg:table-cell">
                    Fingerprint & Count
                  </th>
                  <th scope="col" className="hidden px-3 py-2.5 sm:table-cell">
                    Incident
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right">
                    Inspect
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderSubtle">
                {items.map((evt) => {
                  const expanded = expandedId === evt._id;
                  const isSimulated = evt.source === 'simulator' || evt.attributes?.simulated;
                  return (
                    <Fragment key={evt._id}>
                      <tr className="transition-colors hover:bg-canvas">
                        <td className="whitespace-nowrap px-4 py-3 align-top font-mono text-xs tabular-nums text-inkMuted">
                          {formatTimestamp(evt.occurredAt)}
                        </td>

                        <td className="hidden whitespace-nowrap px-3 py-3 align-top md:table-cell">
                          <div className="font-mono text-xs font-medium text-ink">{evt.service}</div>
                          <div className="mt-1">
                            <EnvironmentBadge environment={evt.environment} />
                          </div>
                        </td>

                        <td className="px-3 py-3 align-top">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-semibold text-accent">
                              {evt.eventType}
                            </span>
                            <span className="rounded border border-borderSubtle bg-panel px-1.5 py-0.5 text-[11px] text-inkMuted">
                              {evt.category}
                            </span>
                            {isSimulated && <SimulatedBadge runId={evt.simulationRunId} />}
                            <span className="md:hidden">
                              <EnvironmentBadge environment={evt.environment} />
                            </span>
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-ink">{evt.message}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-inkSubtle sm:hidden">
                            <SeverityBadge severity={evt.severity} />
                            <span className="font-mono">{evt.service}</span>
                            {evt.incidentId ? (
                              <Link
                                to={`/incidents/${evt.incidentId}`}
                                className="font-mono text-accent hover:underline"
                              >
                                Incident #{String(evt.incidentId).slice(-6)}
                              </Link>
                            ) : (
                              <span>Unattached</span>
                            )}
                          </div>
                        </td>

                        <td className="hidden whitespace-nowrap px-3 py-3 align-top sm:table-cell">
                          <SeverityBadge severity={evt.severity} />
                        </td>

                        <td className="hidden whitespace-nowrap px-3 py-3 align-top lg:table-cell">
                          <div className="flex items-center gap-1.5">
                            <CopyButton
                              value={evt.fingerprint}
                              displayValue={evt.fingerprint.slice(0, 10)}
                              label="Fingerprint"
                            />
                            {evt.occurrenceCount > 1 && (
                              <span
                                className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-amber-800"
                                title="Repeated occurrences collapsed within a 2-minute window"
                              >
                                ×{evt.occurrenceCount}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="hidden whitespace-nowrap px-3 py-3 align-top text-xs sm:table-cell">
                          {evt.incidentId ? (
                            <Link
                              to={`/incidents/${evt.incidentId}`}
                              className="inline-flex items-center rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-medium text-blue-800 hover:bg-blue-100"
                            >
                              #{String(evt.incidentId).slice(-6)}
                            </Link>
                          ) : (
                            <span
                              className="inline-flex items-center rounded border border-borderSubtle bg-panel px-2 py-0.5 text-[11px] text-inkSubtle"
                              title="Non-failure baseline event not attached to any active incident"
                            >
                              Unattached
                            </span>
                          )}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3 text-right align-top">
                          <button
                            type="button"
                            aria-expanded={expanded}
                            onClick={() => setExpandedId(expanded ? null : evt._id)}
                            className="inline-flex min-h-[28px] items-center gap-1 rounded border border-borderSubtle bg-surface px-2 py-1 text-xs font-medium text-inkMuted hover:bg-panel hover:text-ink"
                          >
                            {expanded ? (
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            Details
                          </button>
                        </td>
                      </tr>

                      {expanded && (
                        <tr className="bg-canvas">
                          <td colSpan={7} className="px-4 py-3">
                            <div className="grid gap-3 text-xs md:grid-cols-2">
                              <div className="min-w-0 space-y-2">
                                <div>
                                  <span className="font-semibold text-ink">Correlation Reason:</span>{' '}
                                  <span className="text-inkMuted">{evt.correlationReason}</span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <CausalRoleBadge causalRole={evt.causalRole} />
                                  <CopyButton value={evt.fingerprint} label="Fingerprint" />
                                  {evt.simulationRunId && (
                                    <CopyButton
                                      value={evt.simulationRunId}
                                      label="Simulation Run ID"
                                    />
                                  )}
                                </div>
                                <div className="flex flex-wrap gap-3 font-mono text-[11px] text-inkSubtle">
                                  <span>source: {evt.source}</span>
                                  {evt.traceId && <span>trace: {evt.traceId}</span>}
                                  {evt.correlationKey && <span>key: {evt.correlationKey}</span>}
                                </div>
                              </div>

                              <div className="min-w-0 space-y-2">
                                <div>
                                  <div className="font-semibold text-ink">Normalized Attributes</div>
                                  <pre className="mt-1 max-h-40 overflow-auto rounded border border-borderSubtle bg-surface p-2 font-mono text-[11px] text-ink">
                                    {JSON.stringify(evt.attributes || {}, null, 2)}
                                  </pre>
                                </div>
                                <div>
                                  <div className="font-semibold text-inkMuted">Raw Payload</div>
                                  <pre className="mt-1 max-h-40 overflow-auto rounded border border-borderSubtle bg-surface p-2 font-mono text-[11px] text-inkMuted">
                                    {JSON.stringify(evt.rawPayload || {}, null, 2)}
                                  </pre>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {pagination.totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-borderSubtle px-4 py-2.5 text-xs text-inkMuted">
            <span className="tabular-nums">
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} events)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={pagination.page <= 1 || loading}
                onClick={() => updateFilter('page', pagination.page - 1)}
                className="min-h-[28px] rounded border border-borderStrong bg-surface px-2.5 py-1 font-medium text-ink hover:bg-panel disabled:opacity-40"
              >
                Previous
              </button>
              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages || loading}
                onClick={() => updateFilter('page', pagination.page + 1)}
                className="min-h-[28px] rounded border border-borderStrong bg-surface px-2.5 py-1 font-medium text-ink hover:bg-panel disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
