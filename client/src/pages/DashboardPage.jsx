import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { FlaskConical, RefreshCw, Search, X } from 'lucide-react';
import { api } from '../api/client';
import {
  AssessmentBadge,
  EnvironmentBadge,
  SeverityBadge,
  SimulatedBadge,
  StatusBadge
} from '../components/Badges';
import ErrorBanner from '../components/ErrorBanner';
import StatusCharts from '../components/StatusCharts';
import { formatRelativeTime, formatTimestamp } from '../utils/formatters';

export default function DashboardPage({ mode = 'overview' }) {
  const navigate = useNavigate();
  const { setEnvContext } = useOutletContext() || {};
  const isOverview = mode === 'overview';

  const [filters, setFilters] = useState({
    search: '',
    status: '',
    severity: '',
    environment: '',
    service: '',
    sortBy: 'lastEventAt',
    page: 1,
    limit: 15
  });
  const [searchInput, setSearchInput] = useState('');
  const latestReqRef = useRef(0);

  const [data, setData] = useState({
    items: [],
    summaryCounts: {
      total: 0,
      active: 0,
      byStatus: { open: 0, investigating: 0, mitigated: 0, resolved: 0 },
      bySeverity: { sev1: 0, sev2: 0, sev3: 0, sev4: 0 }
    },
    pagination: { page: 1, limit: 15, total: 0, totalPages: 1 }
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    document.title = isOverview ? 'Overview | IncidentIQ' : 'Incidents | IncidentIQ';
  }, [isOverview]);

  useEffect(() => {
    setEnvContext?.(filters.environment || '');
    return () => setEnvContext?.('');
  }, [filters.environment, setEnvContext]);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === filters.search) return undefined;
    const timer = setTimeout(() => {
      setFilters((prev) =>
        prev.search === trimmed ? prev : { ...prev, search: trimmed, page: 1 }
      );
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput, filters.search]);

  const fetchIncidents = useCallback(async () => {
    const reqId = ++latestReqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await api.listIncidents(filters);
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
    fetchIncidents();
  }, [fetchIncidents]);

  function updateFilter(key, value) {
    setFilters((prev) => ({
      ...prev,
      [key]: value,
      page: key === 'page' ? value : 1
    }));
  }

  function clearFilters() {
    setSearchInput('');
    setFilters({
      search: '',
      status: '',
      severity: '',
      environment: '',
      service: '',
      sortBy: 'lastEventAt',
      page: 1,
      limit: 15
    });
  }

  const { summaryCounts, items, pagination } = data;
  const highSeverityCount =
    (summaryCounts.bySeverity?.sev1 || 0) + (summaryCounts.bySeverity?.sev2 || 0);
  const resolvedCount = summaryCounts.byStatus?.resolved || 0;
  const resolvedSharePct =
    summaryCounts.total > 0 ? Math.round((resolvedCount / summaryCounts.total) * 100) : 0;
  const hasActiveFilters = Boolean(
    searchInput || filters.status || filters.severity || filters.environment || filters.service
  );

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-borderSubtle pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">
            {isOverview ? 'Operations Overview' : 'Incidents'}
          </h1>
          <p className="mt-1 text-sm text-inkMuted">
            {isOverview
              ? 'Active incident queue, correlated service impact, and deterministic root-cause state.'
              : 'Search, triage, and inspect correlated production and simulated incidents.'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fetchIncidents}
            disabled={loading}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md border border-borderStrong bg-surface px-3 py-1.5 text-sm font-medium text-ink shadow-xs transition-colors hover:bg-panel disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
          <Link
            to="/simulator"
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white shadow-xs transition-colors hover:bg-accentHover"
          >
            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
            Run Simulation
          </Link>
        </div>
      </div>

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      {/* Compact Operational Summary Strip (Overview mode) */}
      {isOverview && (
        <section
          aria-label="Incident summary"
          className="grid grid-cols-2 divide-y divide-borderSubtle overflow-hidden rounded-lg border border-borderSubtle bg-surface shadow-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0"
        >
          <div className="px-4 py-3">
            <div className="flex items-center gap-1.5 text-xs font-medium text-inkSubtle">
              <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden="true" />
              Active Incidents
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xl font-semibold tabular-nums text-ink">
                {summaryCounts.active}
              </span>
              <span className="text-xs text-inkSubtle">
                {summaryCounts.byStatus?.open || 0} open ·{' '}
                {summaryCounts.byStatus?.investigating || 0} inv. ·{' '}
                {summaryCounts.byStatus?.mitigated || 0} mitigated
              </span>
            </div>
          </div>

          <div className="px-4 py-3">
            <div className="flex items-center gap-1.5 text-xs font-medium text-inkSubtle">
              <span className="h-2 w-2 rounded-full bg-red-600" aria-hidden="true" />
              SEV1 / SEV2
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xl font-semibold tabular-nums text-ink">
                {highSeverityCount}
              </span>
              <span className="text-xs text-inkSubtle">
                {summaryCounts.bySeverity?.sev1 || 0} SEV1 · {summaryCounts.bySeverity?.sev2 || 0}{' '}
                SEV2
              </span>
            </div>
          </div>

          <div className="px-4 py-3">
            <div className="flex items-center gap-1.5 text-xs font-medium text-inkSubtle">
              <span className="h-2 w-2 rounded-full bg-emerald-600" aria-hidden="true" />
              Resolved
            </div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xl font-semibold tabular-nums text-ink">
                {resolvedCount}
              </span>
              <span className="text-xs text-inkSubtle">
                {summaryCounts.total > 0
                  ? `${resolvedSharePct}% of tracked incidents`
                  : 'Closed incidents'}
              </span>
            </div>
          </div>

          <div className="px-4 py-3">
            <div className="text-xs font-medium text-inkSubtle">Total Tracked</div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="text-xl font-semibold tabular-nums text-ink">
                {summaryCounts.total}
              </span>
              <span className="text-xs text-inkSubtle">
                {filters.environment || 'all environments'}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Incident Queue Container */}
      <section className="rounded-lg border border-borderSubtle bg-surface shadow-xs">
        {/* Filter Bar */}
        <div className="border-b border-borderSubtle p-3 sm:px-4">
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-6">
            <div className="lg:col-span-2">
              <label htmlFor="queue-search" className="sr-only">
                Search incidents by title, service, or rule
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-inkSubtle"
                  aria-hidden="true"
                />
                <input
                  id="queue-search"
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search title, service, or hypothesis…"
                  className="w-full rounded-md border border-borderStrong bg-surface py-1.5 pl-8 pr-3 text-sm text-ink placeholder:text-inkSubtle focus:border-accent"
                />
              </div>
            </div>

            <div>
              <label htmlFor="filter-status" className="sr-only">
                Filter by status
              </label>
              <select
                id="filter-status"
                value={filters.status}
                onChange={(e) => updateFilter('status', e.target.value)}
                className="w-full rounded-md border border-borderStrong bg-surface px-2.5 py-1.5 text-sm text-ink"
              >
                <option value="">Status: All</option>
                <option value="open">Open</option>
                <option value="investigating">Investigating</option>
                <option value="mitigated">Mitigated</option>
                <option value="resolved">Resolved</option>
              </select>
            </div>

            <div>
              <label htmlFor="filter-severity" className="sr-only">
                Filter by severity
              </label>
              <select
                id="filter-severity"
                value={filters.severity}
                onChange={(e) => updateFilter('severity', e.target.value)}
                className="w-full rounded-md border border-borderStrong bg-surface px-2.5 py-1.5 text-sm text-ink"
              >
                <option value="">Severity: All</option>
                <option value="sev1">SEV1 (Critical)</option>
                <option value="sev2">SEV2 (High)</option>
                <option value="sev3">SEV3 (Medium)</option>
                <option value="sev4">SEV4 (Low)</option>
              </select>
            </div>

            <div>
              <label htmlFor="filter-env" className="sr-only">
                Filter by environment
              </label>
              <select
                id="filter-env"
                value={filters.environment}
                onChange={(e) => updateFilter('environment', e.target.value)}
                className="w-full rounded-md border border-borderStrong bg-surface px-2.5 py-1.5 text-sm text-ink"
              >
                <option value="">Environment: All</option>
                <option value="production">production</option>
                <option value="staging">staging</option>
                <option value="sandbox">sandbox</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="filter-sort" className="sr-only">
                Sort incidents
              </label>
              <select
                id="filter-sort"
                value={filters.sortBy}
                onChange={(e) => updateFilter('sortBy', e.target.value)}
                className="w-full rounded-md border border-borderStrong bg-surface px-2.5 py-1.5 text-sm text-ink"
              >
                <option value="lastEventAt">Sort: Recent activity</option>
                <option value="startedAt">Sort: First seen</option>
                <option value="severity">Sort: Severity</option>
              </select>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  title="Clear all filters"
                  aria-label="Clear all filters"
                  className="inline-flex h-[34px] shrink-0 items-center justify-center rounded-md border border-borderStrong bg-panel px-2.5 text-xs font-medium text-inkMuted hover:bg-surface hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Clear Result Count Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-borderSubtle bg-panel/40 px-4 py-2 text-xs text-inkMuted">
          <span className="tabular-nums">
            {pagination.total === 0
              ? '0 incidents matching current query'
              : `Showing ${(pagination.page - 1) * pagination.limit + 1}–${Math.min(
                  pagination.page * pagination.limit,
                  pagination.total
                )} of ${pagination.total} ${pagination.total === 1 ? 'incident' : 'incidents'}`}
          </span>
          {hasActiveFilters && (
            <span className="text-[11px] font-medium text-accent">Filters active</span>
          )}
        </div>

        {/* Queue Table */}
        {loading && items.length === 0 ? (
          <div className="p-10 text-center text-sm text-inkMuted">Loading incident queue…</div>
        ) : items.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <h2 className="text-sm font-semibold text-ink">
              {hasActiveFilters ? 'No incidents match current filters' : 'No incidents recorded'}
            </h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-inkMuted">
              {hasActiveFilters
                ? 'Adjust your search query or filter selections to see other incidents.'
                : 'Ingest application telemetry via POST /api/events or run a realistic failure scenario in the simulator.'}
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="rounded-md border border-borderStrong bg-surface px-3.5 py-1.5 text-sm font-medium text-ink hover:bg-panel"
                >
                  Clear filters
                </button>
              )}
              <Link
                to="/simulator"
                className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-1.5 text-sm font-medium text-white hover:bg-accentHover"
              >
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                Open Simulator
              </Link>
            </div>
          </div>
        ) : (
          <div tabIndex={0} role="region" aria-labelledby="incident-queue-caption" className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <caption id="incident-queue-caption" className="sr-only">
                Incident triage queue ordered by {filters.sortBy}
              </caption>
              <thead className="border-b border-borderSubtle bg-panel text-xs font-medium text-inkSubtle">
                <tr>
                  <th scope="col" className="px-4 py-2.5">
                    Incident
                  </th>
                  <th scope="col" className="hidden px-3 py-2.5 sm:table-cell">
                    Severity
                  </th>
                  <th scope="col" className="hidden px-3 py-2.5 md:table-cell">
                    Affected Services
                  </th>
                  <th scope="col" className="hidden px-3 py-2.5 sm:table-cell">
                    Status
                  </th>
                  <th scope="col" className="hidden px-3 py-2.5 lg:table-cell">
                    Root Cause
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right">
                    Last Activity
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-borderSubtle">
                {items.map((inc) => {
                  const assessment = inc.rootCauseAssessment || {};
                  const isSimulated = Boolean(inc.simulationRunId);
                  return (
                    <tr
                      key={inc._id}
                      onClick={() => navigate(`/incidents/${inc._id}`)}
                      className="cursor-pointer transition-colors hover:bg-canvas"
                    >
                      <td className="px-4 py-3.5 align-top">
                        <div>
                          <Link
                            to={`/incidents/${inc._id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="font-medium leading-snug text-ink hover:text-accent hover:underline"
                          >
                            {inc.title}
                          </Link>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-inkSubtle">
                          <EnvironmentBadge environment={inc.environment} />
                          {isSimulated && <SimulatedBadge runId={inc.simulationRunId} />}
                          <span className="font-mono text-[11px]">{inc._id.slice(-8)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {inc.eventCount} events ({inc.uniqueEventCount} unique)
                          </span>
                          {/* Mobile-only compact status & severity */}
                          <span className="inline-flex items-center gap-1.5 sm:hidden">
                            <SeverityBadge severity={inc.severity} />
                            <StatusBadge status={inc.status} />
                          </span>
                        </div>
                        {/* Mobile/tablet secondary disclosure of root cause */}
                        <div className="mt-1.5 lg:hidden">
                          <AssessmentBadge
                            status={assessment.status}
                            ruleId={assessment.primaryHypothesisId}
                          />
                        </div>
                      </td>

                      <td className="hidden whitespace-nowrap px-3 py-3.5 align-top sm:table-cell">
                        <SeverityBadge severity={inc.severity} />
                      </td>

                      <td className="hidden px-3 py-3.5 align-top md:table-cell">
                        <div className="flex flex-wrap items-baseline gap-1.5">
                          <span className="font-mono text-xs font-medium text-ink">
                            {inc.primaryService}
                          </span>
                          {(inc.affectedServices?.length || 0) > 1 && (
                            <span
                              className="text-xs text-inkSubtle"
                              title={inc.affectedServices.join(', ')}
                            >
                              +{inc.affectedServices.length - 1} more
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="hidden whitespace-nowrap px-3 py-3.5 align-top sm:table-cell">
                        <StatusBadge status={inc.status} />
                      </td>

                      <td className="hidden whitespace-nowrap px-3 py-3.5 align-top lg:table-cell">
                        <AssessmentBadge
                          status={assessment.status}
                          ruleId={assessment.primaryHypothesisId}
                        />
                      </td>

                      <td className="whitespace-nowrap px-4 py-3.5 text-right align-top">
                        <div className="text-xs font-medium tabular-nums text-ink">
                          {formatRelativeTime(inc.lastEventAt)}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] tabular-nums text-inkSubtle">
                          {formatTimestamp(inc.lastEventAt)}
                        </div>
                      </td>
                    </tr>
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
              Page {pagination.page} of {pagination.totalPages} ({pagination.total} incidents)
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

      {/* Secondary operational distribution charts on Overview only */}
      {isOverview && (!loading || summaryCounts.total > 0) && (
        <StatusCharts summaryCounts={summaryCounts} />
      )}
    </div>
  );
}
