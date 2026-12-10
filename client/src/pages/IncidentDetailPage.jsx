import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useOutletContext, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Crosshair,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal
} from 'lucide-react';
import { api } from '../api/client';
import {
  AssessmentBadge,
  CausalRoleBadge,
  EnvironmentBadge,
  SeverityBadge,
  SimulatedBadge,
  StatusBadge
} from '../components/Badges';
import ConfirmDialog from '../components/ConfirmDialog';
import CopyButton from '../components/CopyButton';
import ErrorBanner from '../components/ErrorBanner';
import {
  formatEventType,
  formatRuleName,
  formatSignalLabel,
  formatTimestamp,
  getHypothesisUniqueFingerprints
} from '../utils/formatters';
import { createRequestGuard, loadIncidentWorkspace } from '../utils/requestGuard';

const ALLOWED_TRANSITIONS = {
  open: ['investigating', 'mitigated', 'resolved'],
  investigating: ['open', 'mitigated', 'resolved'],
  mitigated: ['investigating', 'resolved'],
  resolved: ['open']
};

const TRANSITION_LABELS = {
  open: 'Reopen Incident',
  investigating: 'Mark Investigating',
  mitigated: 'Mark Mitigated',
  resolved: 'Mark Resolved'
};

export default function IncidentDetailPage() {
  const { id } = useParams();
  const { setEnvContext } = useOutletContext() || {};

  const [incident, setIncident] = useState(null);
  const [timelineData, setTimelineData] = useState({ totalEvents: 0, timeline: [] });
  const [timelineFilters, setTimelineFilters] = useState({
    service: '',
    category: '',
    causalRole: ''
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [actionNotice, setActionNotice] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const [highlightedEventId, setHighlightedEventId] = useState(null);
  const [expandedEventIds, setExpandedEventIds] = useState(() => new Set());
  const [showTransitionMeta, setShowTransitionMeta] = useState(false);

  const [actorName, setActorName] = useState('oncall-engineer');
  const [statusReason, setStatusReason] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [confirmNote, setConfirmNote] = useState('');

  const [dialogState, setDialogState] = useState({ open: false });
  const requestGuardRef = useRef(null);
  if (!requestGuardRef.current) {
    requestGuardRef.current = createRequestGuard();
  }

  const loadWorkspace = useCallback(() => {
    return loadIncidentWorkspace({
      guard: requestGuardRef.current,
      fetchIncident: () => api.getIncident(id),
      fetchTimeline: () => api.getIncidentTimeline(id, timelineFilters),
      onStart: () => {
        setLoading(true);
        setError(null);
      },
      onSuccess: (incRes, tlRes) => {
        setIncident(incRes.incident);
        setTimelineData(tlRes);
      },
      onError: (err) => {
        setError(err);
      },
      onFinish: () => {
        setLoading(false);
      }
    });
  }, [id, timelineFilters]);

  useEffect(() => {
    const guard = requestGuardRef.current;
    loadWorkspace();
    return () => {
      guard.invalidate();
    };
  }, [loadWorkspace]);

  useEffect(() => {
    setEnvContext?.(incident?.environment || '');
    return () => setEnvContext?.('');
  }, [incident?.environment, setEnvContext]);

  useEffect(() => {
    if (incident?.title) {
      document.title = `${incident.title} | IncidentIQ`;
    } else {
      document.title = 'Incident Investigation | IncidentIQ';
    }
  }, [incident?.title]);

  const eventById = useMemo(() => {
    const map = new Map();
    for (const evt of timelineData.timeline || []) {
      map.set(evt._id, evt);
    }
    return map;
  }, [timelineData.timeline]);

  function showNotice(msg) {
    setActionNotice(msg);
    setTimeout(() => setActionNotice(''), 3500);
  }

  function toggleEventExpand(eventId) {
    setExpandedEventIds((prev) => {
      const next = new Set(prev);
      if (next.has(eventId)) next.delete(eventId);
      else next.add(eventId);
      return next;
    });
  }

  function jumpToEvent(eventId) {
    setHighlightedEventId(eventId);
    const el = document.getElementById(`timeline-event-${eventId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  async function executeStatusTransition(nextStatus) {
    setActionBusy(true);
    setActionError(null);
    try {
      await api.updateIncidentStatus(id, {
        status: nextStatus,
        actor: actorName.trim() || 'oncall-engineer',
        reason: statusReason.trim()
      });
      setStatusReason('');
      setShowTransitionMeta(false);
      setDialogState({ open: false });
      await loadWorkspace();
      showNotice(`Incident status updated to "${nextStatus}".`);
    } catch (err) {
      setActionError(err);
      setDialogState({ open: false });
    } finally {
      setActionBusy(false);
    }
  }

  async function executeRootCauseAction(payload) {
    setActionBusy(true);
    setActionError(null);
    try {
      await api.handleRootCauseAction(id, {
        ...payload,
        actor: actorName.trim() || 'oncall-engineer'
      });
      if (payload.action === 'confirm') {
        setConfirmNote('');
      }
      setDialogState({ open: false });
      await loadWorkspace();
      showNotice(
        payload.action === 'confirm'
          ? `Confirmed ${payload.ruleId} as root cause.`
          : payload.action === 'dismiss'
          ? `Dismissed hypothesis ${payload.ruleId}.`
          : 'Unconfirmed root-cause assessment.'
      );
    } catch (err) {
      setActionError(err);
      setDialogState({ open: false });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleReanalyze() {
    setActionBusy(true);
    setActionError(null);
    try {
      await api.reanalyzeIncident(id);
      await loadWorkspace();
      showNotice('Re-evaluated deterministic root-cause rules.');
    } catch (err) {
      setActionError(err);
    } finally {
      setActionBusy(false);
    }
  }

  async function handleAddNote(e) {
    e.preventDefault();
    if (!noteBody.trim() || actionBusy) return;
    setActionBusy(true);
    setActionError(null);
    try {
      await api.addIncidentNote(id, {
        body: noteBody.trim(),
        author: actorName.trim() || 'oncall-engineer'
      });
      setNoteBody('');
      await loadWorkspace();
      showNotice('Investigation note saved.');
    } catch (err) {
      setActionError(err);
    } finally {
      setActionBusy(false);
    }
  }

  if (loading && !incident) {
    return (
      <div className="rounded-lg border border-borderSubtle bg-surface p-10 text-center text-sm text-inkMuted shadow-xs">
        Loading incident workspace…
      </div>
    );
  }

  if (error && !incident) {
    return (
      <div className="space-y-4">
        <Link
          to="/incidents"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-inkMuted hover:text-ink"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Incidents
        </Link>
        <ErrorBanner error={error} />
      </div>
    );
  }

  if (!incident) return null;

  const assessment = incident.rootCauseAssessment || {};
  const hypotheses = assessment.hypotheses || [];
  const leadingActiveHypothesisId =
    assessment.status === 'confirmed'
      ? assessment.primaryHypothesisId
      : hypotheses.find((h) => !h.dismissed)?.ruleId || null;
  const allowedNext = ALLOWED_TRANSITIONS[incident.status] || [];
  const hasTimelineFilter = Boolean(
    timelineFilters.service || timelineFilters.category || timelineFilters.causalRole
  );
  const isSimulatedIncident = Boolean(incident.simulationRunId);

  return (
    <div className="space-y-4">
      {/* Top Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-inkSubtle">
        <div className="flex flex-wrap items-center gap-1.5">
          <Link to="/incidents" className="font-medium text-inkMuted hover:text-ink">
            Incidents
          </Link>
          <span>/</span>
          <CopyButton
            value={incident._id}
            displayValue={incident._id.slice(-10)}
            label="Incident ID"
          />
          {isSimulatedIncident && (
            <>
              <SimulatedBadge runId={incident.simulationRunId} />
              <CopyButton value={incident.simulationRunId} label="Simulation Run ID" />
            </>
          )}
        </div>
        <button
          type="button"
          onClick={loadWorkspace}
          disabled={loading}
          className="inline-flex items-center gap-1 rounded border border-borderSubtle bg-surface px-2 py-1 font-medium text-inkMuted hover:bg-panel hover:text-ink disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </button>
      </div>

      <ErrorBanner error={actionError || error} onDismiss={() => setActionError(null)} />

      {actionNotice && (
        <div
          role="status"
          className="rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900"
        >
          {actionNotice}
        </div>
      )}

      {/* Unified Investigation Shell (no overflow-hidden so desktop right rail sticky positioning works) */}
      <div className="rounded-lg border border-borderSubtle bg-surface shadow-xs">
        {/* Incident Header + Status Workflow */}
        <header className="rounded-t-lg border-b border-borderSubtle px-5 py-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <SeverityBadge severity={incident.severity} />
                <StatusBadge status={incident.status} />
                <EnvironmentBadge environment={incident.environment} />
                <AssessmentBadge
                  status={assessment.status}
                  ruleId={assessment.primaryHypothesisId}
                />
              </div>
              <h1 className="text-lg font-semibold tracking-tight text-ink sm:text-xl">
                {incident.title}
              </h1>
            </div>

            {/* Workflow Transition Controls */}
            <div className="flex flex-col items-start gap-2 sm:items-end">
              <div className="flex flex-wrap items-center gap-1.5">
                {allowedNext.map((nextStatus) => {
                  const needsConfirmation = nextStatus === 'resolved';
                  return (
                    <button
                      key={nextStatus}
                      type="button"
                      disabled={actionBusy}
                      onClick={() => {
                        if (needsConfirmation) {
                          setDialogState({
                            open: true,
                            title: 'Resolve this incident?',
                            message:
                              'Resolving stops automatic event correlation into this incident and locks its MTTR window. New errors will open a separate incident unless reopened.',
                            confirmLabel: 'Mark Resolved',
                            variant: 'primary',
                            onConfirm: () => executeStatusTransition('resolved')
                          });
                        } else {
                          executeStatusTransition(nextStatus);
                        }
                      }}
                      className={`min-h-[32px] rounded-md border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
                        nextStatus === 'resolved'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border-borderStrong bg-surface text-ink hover:bg-panel'
                      }`}
                    >
                      {TRANSITION_LABELS[nextStatus] || nextStatus}
                    </button>
                  );
                })}

                <button
                  type="button"
                  aria-expanded={showTransitionMeta}
                  onClick={() => setShowTransitionMeta((prev) => !prev)}
                  title="Set actor name or status transition reason"
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-borderSubtle bg-panel px-2.5 py-1 text-xs font-medium text-inkMuted hover:text-ink"
                >
                  <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                  Options
                </button>
              </div>

              {showTransitionMeta && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-borderSubtle bg-panel p-2">
                  <div>
                    <label htmlFor="actor-name" className="sr-only">
                      Investigator handle
                    </label>
                    <input
                      id="actor-name"
                      type="text"
                      value={actorName}
                      onChange={(e) => setActorName(e.target.value)}
                      placeholder="Actor handle"
                      maxLength={80}
                      className="w-36 rounded border border-borderStrong bg-surface px-2 py-1 text-xs text-ink"
                    />
                  </div>
                  <div>
                    <label htmlFor="status-reason" className="sr-only">
                      Status transition reason
                    </label>
                    <input
                      id="status-reason"
                      type="text"
                      value={statusReason}
                      onChange={(e) => setStatusReason(e.target.value)}
                      placeholder="Reason for status change (optional)"
                      maxLength={500}
                      className="w-56 rounded border border-borderStrong bg-surface px-2 py-1 text-xs text-ink"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Hairline-divided Overview Metadata Strip */}
          <dl className="mt-4 grid gap-3 border-t border-borderSubtle pt-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="font-medium text-inkSubtle">Primary Service</dt>
              <dd className="mt-1 font-mono font-semibold text-ink">{incident.primaryService}</dd>
            </div>
            <div>
              <dt className="font-medium text-inkSubtle">Affected Services</dt>
              <dd className="mt-1 font-mono text-[11px] leading-relaxed text-ink">
                {(incident.affectedServices || []).join(', ') || '—'}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-inkSubtle">First Seen & Latest</dt>
              <dd className="mt-1 space-y-0.5 font-mono text-[11px] tabular-nums text-inkMuted">
                <div>First: {formatTimestamp(incident.startedAt)}</div>
                <div>Last: {formatTimestamp(incident.lastEventAt)}</div>
                {incident.resolvedAt && (
                  <div className="text-emerald-700">
                    Resolved: {formatTimestamp(incident.resolvedAt)}
                  </div>
                )}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-inkSubtle">Correlated Volume</dt>
              <dd className="mt-1 tabular-nums text-inkMuted">
                <span className="font-semibold text-ink">{incident.eventCount}</span> total
                occurrences ·{' '}
                <span className="font-semibold text-ink">{incident.uniqueEventCount}</span> unique
                events
              </dd>
            </div>
          </dl>
        </header>

        {/* Two-Pane Investigation Workspace */}
        <div className="grid divide-y divide-borderSubtle lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          {/* LEFT PANE: Event Timeline + Investigation Notes */}
          <div className="min-w-0 divide-y divide-borderSubtle lg:col-span-7">
            {/* Event Timeline */}
            <section aria-labelledby="timeline-heading" className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 id="timeline-heading" className="text-sm font-semibold text-ink">
                    Event Timeline ({timelineData.totalEvents})
                  </h2>
                  <p className="text-xs text-inkSubtle">
                    Chronological observed telemetry linked to this incident.
                  </p>
                </div>

                {hasTimelineFilter && (
                  <button
                    type="button"
                    onClick={() => setTimelineFilters({ service: '', category: '', causalRole: '' })}
                    className="text-xs font-medium text-accent hover:underline"
                  >
                    Reset timeline filters
                  </button>
                )}
              </div>

              {/* Timeline Filter Strip */}
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                <div>
                  <label htmlFor="tl-service" className="sr-only">
                    Filter timeline by service
                  </label>
                  <select
                    id="tl-service"
                    value={timelineFilters.service}
                    onChange={(e) =>
                      setTimelineFilters((prev) => ({ ...prev, service: e.target.value }))
                    }
                    className="w-full rounded-md border border-borderStrong bg-surface px-2.5 py-1.5 text-xs text-ink"
                  >
                    <option value="">All services</option>
                    {(incident.affectedServices || []).map((svc) => (
                      <option key={svc} value={svc}>
                        {svc}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="tl-category" className="sr-only">
                    Filter timeline by category
                  </label>
                  <select
                    id="tl-category"
                    value={timelineFilters.category}
                    onChange={(e) =>
                      setTimelineFilters((prev) => ({ ...prev, category: e.target.value }))
                    }
                    className="w-full rounded-md border border-borderStrong bg-surface px-2.5 py-1.5 text-xs text-ink"
                  >
                    <option value="">All categories</option>
                    <option value="deploy">deploy</option>
                    <option value="config_change">config_change</option>
                    <option value="infra">infra</option>
                    <option value="dependency">dependency</option>
                    <option value="metric_anomaly">metric_anomaly</option>
                    <option value="error">error</option>
                    <option value="recovery">recovery</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="tl-role" className="sr-only">
                    Filter timeline by causal role
                  </label>
                  <select
                    id="tl-role"
                    value={timelineFilters.causalRole}
                    onChange={(e) =>
                      setTimelineFilters((prev) => ({ ...prev, causalRole: e.target.value }))
                    }
                    className="w-full rounded-md border border-borderStrong bg-surface px-2.5 py-1.5 text-xs text-ink"
                  >
                    <option value="">All causal roles</option>
                    <option value="trigger_candidate">Deployment / Trigger</option>
                    <option value="dependency_failure">Dependency Failure</option>
                    <option value="symptom">Impact Symptom</option>
                    <option value="recovery_signal">Recovery Signal</option>
                    <option value="context">Context</option>
                  </select>
                </div>
              </div>

              {timelineData.timeline.length === 0 ? (
                <div className="mt-4 rounded-md border border-borderSubtle bg-panel p-6 text-center text-sm text-inkMuted">
                  No timeline events match the active filters.
                </div>
              ) : (
                <ol className="relative mt-4 space-y-2.5 before:absolute before:bottom-3 before:left-2.5 before:top-3 before:w-px before:bg-borderSubtle">
                  {timelineData.timeline.map((evt) => {
                    const isHighlighted = highlightedEventId === evt._id;
                    const isExpanded = expandedEventIds.has(evt._id);
                    const isSimulated = evt.source === 'simulator' || evt.attributes?.simulated;
                    const isTrigger = evt.category === 'deploy' || evt.category === 'config_change';
                    const isHighError =
                      evt.severity === 'critical' ||
                      (evt.severity === 'high' && evt.category === 'error');

                    const highlightStripe = isTrigger
                      ? 'border-l-2 border-l-amber-500'
                      : isHighError
                      ? 'border-l-2 border-l-red-500'
                      : '';

                    return (
                      <li
                        key={evt._id}
                        id={`timeline-event-${evt._id}`}
                        className="relative pl-7"
                      >
                        {/* Timeline dot */}
                        <span
                          aria-hidden="true"
                          className={`absolute left-1.5 top-4 h-2.5 w-2.5 rounded-full border-2 border-surface ${
                            isTrigger
                              ? 'bg-amber-500'
                              : isHighError
                              ? 'bg-red-600'
                              : evt.category === 'recovery'
                              ? 'bg-emerald-600'
                              : 'bg-slate-400'
                          }`}
                        />

                        <div
                          className={`rounded-md border p-3 transition-colors ${highlightStripe} ${
                            isHighlighted
                              ? 'border-accent bg-blue-50/40 ring-1 ring-accent'
                              : 'border-borderSubtle bg-surface'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-inkMuted">
                                <Clock className="h-3 w-3 text-inkSubtle" aria-hidden="true" />
                                {formatTimestamp(evt.occurredAt)}
                              </span>
                              <SeverityBadge severity={evt.severity} />
                              <CausalRoleBadge causalRole={evt.causalRole} />
                              {isSimulated && <SimulatedBadge runId={evt.simulationRunId} />}
                            </div>

                            <div className="flex items-center gap-2 text-xs">
                              {evt.occurrenceCount > 1 && (
                                <span
                                  className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-amber-800"
                                  title="Repeated identical occurrences collapsed within a 2-minute window"
                                >
                                  ×{evt.occurrenceCount}
                                </span>
                              )}
                              <span className="font-mono text-xs font-medium text-inkMuted">
                                {evt.service}
                              </span>
                            </div>
                          </div>

                          <div className="mt-2">
                            <div className="flex flex-wrap items-baseline gap-2">
                              <span className="text-sm font-semibold text-ink">
                                {formatEventType(evt.eventType)}
                              </span>
                              <span className="text-[11px] text-inkSubtle">
                                {evt.category.replace(/_/g, ' ')}
                              </span>
                            </div>
                            <p className="mt-0.5 text-sm text-inkMuted">{evt.message}</p>
                          </div>

                          {evt.supportingRuleIds?.length > 0 && (
                            <p className="mt-2 text-[11px] text-inkSubtle">
                              <span className="font-medium text-inkMuted">Evidence for:</span>{' '}
                              {evt.supportingRuleIds.map(formatRuleName).join(', ')}
                            </p>
                          )}

                          <button
                            type="button"
                            onClick={() => toggleEventExpand(evt._id)}
                            aria-expanded={isExpanded}
                            className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-inkSubtle hover:text-ink"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            {isExpanded ? 'Hide technical details' : 'Technical details'}
                          </button>

                          {isExpanded && (
                            <div className="mt-2.5 space-y-2.5 border-t border-borderSubtle pt-2.5 text-xs">
                              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-inkMuted">
                                <span>
                                  <strong className="font-medium text-ink">Correlation:</strong>{' '}
                                  {evt.correlationReason}
                                </span>
                                <span>
                                  <strong className="font-medium text-ink">Event code:</strong>{' '}
                                  <code className="font-mono">{evt.eventType}</code>
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-inkSubtle">Fingerprint:</span>
                                <CopyButton value={evt.fingerprint} label="Event fingerprint" />
                                {evt.traceId && (
                                  <CopyButton value={evt.traceId} label="Trace ID" />
                                )}
                                {evt.correlationKey && (
                                  <CopyButton value={evt.correlationKey} label="Correlation key" />
                                )}
                                {evt.supportingRuleIds?.length > 0 && (
                                  <span className="font-mono text-[11px] text-inkSubtle">
                                    rules: {evt.supportingRuleIds.join(', ')}
                                  </span>
                                )}
                              </div>
                              <div className="grid gap-2 sm:grid-cols-2">
                                <div className="min-w-0">
                                  <div className="font-medium text-inkMuted">Attributes</div>
                                  <pre className="mt-1 max-h-40 overflow-auto rounded border border-borderSubtle bg-panel p-2 font-mono text-[11px] text-ink">
                                    {JSON.stringify(evt.attributes || {}, null, 2)}
                                  </pre>
                                </div>
                                <div className="min-w-0">
                                  <div className="font-medium text-inkMuted">Raw Payload</div>
                                  <pre className="mt-1 max-h-40 overflow-auto rounded border border-borderSubtle bg-panel p-2 font-mono text-[11px] text-inkMuted">
                                    {JSON.stringify(evt.rawPayload || {}, null, 2)}
                                  </pre>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>

            {/* Investigation Notes & Status History */}
            <section aria-labelledby="notes-heading" className="space-y-4 p-5">
              <div>
                <h2 id="notes-heading" className="text-sm font-semibold text-ink">
                  Investigation Notes
                </h2>
                <p className="text-xs text-inkSubtle">
                  Record mitigation steps, rollback actions, and verification notes.
                </p>
              </div>

              <form onSubmit={handleAddNote} className="space-y-2">
                <label htmlFor="note-body" className="sr-only">
                  Investigation note
                </label>
                <textarea
                  id="note-body"
                  rows={2}
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="Add an observation, rollback check, or escalation note…"
                  maxLength={2000}
                  className="w-full rounded-md border border-borderStrong bg-surface p-2.5 text-sm text-ink placeholder:text-inkSubtle focus:border-accent"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-inkSubtle">
                    Posting as <span className="font-mono text-inkMuted">{actorName || 'oncall-engineer'}</span>
                  </span>
                  <button
                    type="submit"
                    disabled={!noteBody.trim() || actionBusy}
                    className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accentHover disabled:opacity-50"
                  >
                    <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
                    Save Note
                  </button>
                </div>
              </form>

              <div className="space-y-2 pt-1">
                {(incident.notes || []).length === 0 ? (
                  <p className="text-xs text-inkSubtle">No investigation notes yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {[...(incident.notes || [])].reverse().map((note, idx) => (
                      <li
                        key={note._id || idx}
                        className="rounded-md border border-borderSubtle bg-panel/70 px-3 py-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2 text-inkSubtle">
                          <span className="font-medium text-ink">{note.author}</span>
                          <span className="font-mono text-[11px] tabular-nums">
                            {formatTimestamp(note.createdAt)}
                          </span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-ink">{note.body}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Status Audit Trail (Collapsible Progressive Disclosure) */}
              <details className="border-t border-borderSubtle pt-3">
                <summary className="cursor-pointer select-none text-xs font-medium text-inkMuted hover:text-ink">
                  Status History ({incident.statusHistory?.length || 0} transitions)
                </summary>
                <ul className="mt-2.5 space-y-1.5 text-xs text-inkMuted">
                  {[...(incident.statusHistory || [])].reverse().map((entry, idx) => (
                    <li
                      key={idx}
                      className="flex flex-wrap items-center justify-between gap-2 rounded bg-panel/60 px-2.5 py-1.5"
                    >
                      <span>
                        <span className="font-mono text-ink">
                          {entry.fromStatus || 'new'} → {entry.toStatus}
                        </span>{' '}
                        by <span className="font-medium">{entry.changedBy}</span>
                        {entry.reason ? ` — ${entry.reason}` : ''}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-inkSubtle">
                        {formatTimestamp(entry.changedAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            </section>
          </div>

          {/* RIGHT RAIL: Sticky on desktop only, normal stack on mobile */}
          <aside
            aria-labelledby="rca-heading"
            className="min-w-0 space-y-4 p-5 lg:sticky lg:top-6 lg:col-span-5 lg:max-h-[calc(100vh-3rem)] lg:self-start lg:overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="rca-heading" className="text-sm font-semibold text-ink">
                  Root-Cause Investigation
                </h2>
                <p className="mt-0.5 text-xs text-inkSubtle">
                  Deterministic rule scoring from correlated telemetry. Human confirmation required.
                </p>
              </div>
              <button
                type="button"
                onClick={handleReanalyze}
                disabled={actionBusy}
                className="inline-flex min-h-[30px] shrink-0 items-center gap-1.5 rounded-md border border-borderStrong bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-panel disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Reanalyze
              </button>
            </div>

            {assessment.hasNewCompetingEvidence && (
              <div
                role="alert"
                className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                  <div>
                    <p className="font-semibold">New Competing Evidence Detected</p>
                    <p className="mt-0.5 text-amber-800">
                      Confirmed root cause{' '}
                      <span className="font-semibold">
                        {formatRuleName(assessment.primaryHypothesisId)}
                      </span>{' '}
                      remains locked, while{' '}
                      <span className="font-semibold">
                        {formatRuleName(assessment.competingHypothesisRuleId)}
                      </span>{' '}
                      now scores higher.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {assessment.status === 'confirmed' && (
              <div className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-semibold text-emerald-950">
                        Confirmed: {formatRuleName(assessment.primaryHypothesisId)}
                      </p>
                      <p className="mt-0.5 text-emerald-800">
                        Verified by <span className="font-medium">{assessment.confirmedBy}</span> at{' '}
                        {formatTimestamp(assessment.confirmedAt)}
                      </p>
                      {assessment.confirmationNote && (
                        <p className="mt-1 italic text-emerald-800">
                          “{assessment.confirmationNote}”
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() =>
                      setDialogState({
                        open: true,
                        title: 'Unconfirm root cause?',
                        message:
                          'This unlocks the confirmed assessment and re-evaluates rules from current events. The action is recorded in investigation notes.',
                        confirmLabel: 'Unconfirm',
                        variant: 'danger',
                        onConfirm: () =>
                          executeRootCauseAction({
                            ruleId: assessment.primaryHypothesisId,
                            action: 'unconfirm',
                            note: 'Unlocked for re-evaluation'
                          })
                      })
                    }
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    Unconfirm
                  </button>
                </div>
              </div>
            )}

            {assessment.status !== 'confirmed' && (
              <div className="rounded-md border border-borderSubtle bg-panel px-3 py-2 text-xs text-inkMuted">
                Confirmation requires <strong className="font-semibold text-ink">score ≥ 65</strong> and{' '}
                <strong className="font-semibold text-ink">≥ 2 independent fingerprints</strong>{' '}
                across ≥ 2 causal roles or services.
              </div>
            )}

            {hypotheses.length === 0 ? (
              <div className="rounded-md border border-borderSubtle bg-panel p-4 text-xs text-inkMuted">
                <p className="font-semibold text-ink">Insufficient Evidence</p>
                <p className="mt-1">
                  No deterministic root-cause rule met its prerequisite signals. Isolated or
                  single-fingerprint events cannot be confirmed.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {assessment.status !== 'confirmed' && (
                  <div>
                    <label htmlFor="confirm-note" className="block text-xs font-medium text-inkMuted">
                      Confirmation Note (optional)
                    </label>
                    <input
                      id="confirm-note"
                      type="text"
                      value={confirmNote}
                      onChange={(e) => setConfirmNote(e.target.value)}
                      placeholder="Short verification rationale before confirming…"
                      maxLength={2000}
                      className="mt-1 w-full rounded-md border border-borderStrong bg-surface px-2.5 py-1.5 text-xs text-ink placeholder:text-inkSubtle focus:border-accent"
                    />
                  </div>
                )}

                {hypotheses.map((h) => {
                  const isLockedPrimary =
                    assessment.status === 'confirmed' &&
                    assessment.primaryHypothesisId === h.ruleId;
                  const isLeading = !h.dismissed && h.ruleId === leadingActiveHypothesisId;
                  const uniqueFingerprints = getHypothesisUniqueFingerprints(h, eventById);
                  const uniqueFingerprintCount = uniqueFingerprints.length;
                  const passesGate = h.confidenceScore >= 65 && uniqueFingerprintCount >= 2;
                  const canConfirm =
                    assessment.status !== 'confirmed' && !h.dismissed && passesGate;

                  const hasMissingTimelineEvents = (h.supportingEventIds || []).some(
                    (evtId) => !eventById.has(evtId)
                  );

                  return (
                    <article
                      key={h.ruleId}
                      className={`rounded-md border p-3.5 ${
                        isLockedPrimary
                          ? 'border-emerald-300 bg-emerald-50/40'
                          : isLeading
                          ? 'border-blue-200 bg-surface'
                          : h.dismissed
                          ? 'border-borderSubtle bg-panel/60 opacity-65'
                          : 'border-borderSubtle bg-surface'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isLeading && assessment.status !== 'confirmed' && (
                              <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-800">
                                Leading Hypothesis
                              </span>
                            )}
                            {isLockedPrimary ? (
                              <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                                Confirmed
                              </span>
                            ) : (
                              <span className="text-[11px] font-medium capitalize text-inkSubtle">
                                {h.confidenceTier.replace(/_/g, ' ')} · unconfirmed
                              </span>
                            )}
                            {h.dismissed && (
                              <span className="text-[11px] text-inkSubtle">· Dismissed</span>
                            )}
                          </div>
                          <h3 className="mt-1 text-sm font-semibold text-ink">
                            {formatRuleName(h.ruleId)}
                          </h3>
                          <p className="text-xs text-inkMuted">{h.title}</p>
                        </div>

                        <div className="shrink-0 text-right tabular-nums">
                          <span className="text-lg font-semibold text-ink">
                            {h.confidenceScore}
                          </span>
                          <span className="text-xs text-inkSubtle">/100</span>
                        </div>
                      </div>

                      {/* Understated Confidence Meter */}
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-panel">
                        <div
                          className={`h-full ${
                            isLockedPrimary
                              ? 'bg-emerald-600'
                              : h.confidenceScore >= 65
                              ? 'bg-accent'
                              : h.confidenceScore >= 40
                              ? 'bg-amber-500'
                              : 'bg-slate-400'
                          }`}
                          style={{ width: `${Math.min(100, Math.max(0, h.confidenceScore))}%` }}
                        />
                      </div>

                      {/* Distinct 4-Part Evidence Breakdown */}
                      <div className="mt-3 space-y-2.5 border-t border-borderSubtle pt-2.5 text-xs">
                        <div>
                          <div className="font-medium text-ink">
                            Independent Fingerprints ({uniqueFingerprintCount})
                          </div>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {uniqueFingerprints.length > 0 ? (
                              uniqueFingerprints.map((fp) => (
                                <CopyButton
                                  key={fp}
                                  value={fp}
                                  displayValue={fp.slice(0, 8)}
                                  label="Fingerprint"
                                />
                              ))
                            ) : (
                              <span className="text-inkSubtle">None</span>
                            )}
                          </div>
                        </div>

                        <div className="border-l-2 border-blue-200 pl-2.5">
                          <div className="font-medium text-ink">
                            Matched Rule Signals ({h.evidenceSignals?.length || 0})
                          </div>
                          {h.evidenceSignals?.length > 0 ? (
                            <ul className="mt-0.5 space-y-0.5 text-inkMuted">
                              {h.evidenceSignals.map((sig) => (
                                <li key={sig} className="capitalize">
                                  · {formatSignalLabel(sig)}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="mt-0.5 text-inkSubtle">None</p>
                          )}
                        </div>

                        {h.missingSignals?.length > 0 && (
                          <div className="rounded-r border-l-2 border-amber-400 bg-amber-50/60 py-1.5 pl-2.5 pr-2">
                            <div className="font-medium text-amber-900">
                              Missing / Confounding Signals ({h.missingSignals.length})
                            </div>
                            <ul className="mt-0.5 space-y-0.5 text-amber-800">
                              {h.missingSignals.map((sig) => (
                                <li key={sig} className="capitalize">
                                  · {formatSignalLabel(sig)}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {h.supportingEventIds?.length > 0 && (
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-ink">
                                Supporting Event Rows ({h.supportingEventIds.length})
                              </span>
                              {hasMissingTimelineEvents && hasTimelineFilter && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setTimelineFilters({ service: '', category: '', causalRole: '' })
                                  }
                                  className="text-[11px] font-medium text-accent hover:underline"
                                >
                                  Show hidden rows
                                </button>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap gap-1">
                              {h.supportingEventIds.map((evtId) => {
                                const evt = eventById.get(evtId);
                                return (
                                  <button
                                    key={evtId}
                                    type="button"
                                    title={
                                      evt
                                        ? `${evt.service}:${evt.eventType} | fp: ${evt.fingerprint} | occurrences: ${evt.occurrenceCount || 1}`
                                        : `Event ${evtId} (hidden by active timeline filter)`
                                    }
                                    onClick={() => jumpToEvent(evtId)}
                                    className="inline-flex min-h-[24px] items-center gap-1 rounded border border-borderSubtle bg-panel px-2 py-0.5 text-[11px] text-ink hover:border-accent hover:text-accent"
                                  >
                                    <Crosshair className="h-2.5 w-2.5 shrink-0 text-accent" aria-hidden="true" />
                                    {evt ? (
                                      <>
                                        <span className="font-mono text-inkMuted">{evt.service}</span>
                                        <span aria-hidden="true" className="text-inkSubtle">
                                          ·
                                        </span>
                                        <span className="font-medium">
                                          {formatEventType(evt.eventType)}
                                        </span>
                                        {evt.occurrenceCount > 1 && (
                                          <span className="font-mono font-semibold text-amber-800">
                                            ×{evt.occurrenceCount}
                                          </span>
                                        )}
                                      </>
                                    ) : (
                                      <span className="font-mono">#{evtId.slice(-6)}</span>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <details className="pt-1">
                          <summary className="cursor-pointer select-none text-[11px] font-medium text-inkSubtle hover:text-ink">
                            Rule technical details
                          </summary>
                          <div className="mt-1.5 space-y-1 rounded border border-borderSubtle bg-panel/60 p-2 text-[11px] text-inkMuted">
                            <div>
                              <span className="font-medium text-ink">Rule ID:</span>{' '}
                              <code className="font-mono">{h.ruleId}</code> ·{' '}
                              <span className="font-medium text-ink">Suspected service:</span>{' '}
                              <code className="font-mono">{h.suspectedService}</code>
                            </div>
                            <p className="leading-relaxed">{h.summary}</p>
                          </div>
                        </details>
                      </div>

                      {!isLockedPrimary && !h.dismissed && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-borderSubtle pt-2.5">
                          <button
                            type="button"
                            disabled={!canConfirm || actionBusy}
                            onClick={() =>
                              setDialogState({
                                open: true,
                                title: `Confirm ${formatRuleName(h.ruleId)}?`,
                                message: `Confirming locks "${formatRuleName(h.ruleId)}" (${h.ruleId}) as the verified root cause on this incident (score ${h.confidenceScore}/100, ${uniqueFingerprintCount} independent fingerprints).`,
                                confirmLabel: 'Confirm Root Cause',
                                variant: 'primary',
                                onConfirm: () =>
                                  executeRootCauseAction({
                                    ruleId: h.ruleId,
                                    action: 'confirm',
                                    note: confirmNote.trim()
                                  })
                              })
                            }
                            title={
                              !passesGate
                                ? 'Requires score >= 65 and >= 2 independent fingerprints'
                                : 'Confirm and lock this root cause'
                            }
                            className="min-h-[30px] rounded-md bg-emerald-700 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:bg-panel disabled:text-inkSubtle"
                          >
                            Confirm Root Cause
                          </button>

                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() =>
                              setDialogState({
                                open: true,
                                title: `Dismiss ${formatRuleName(h.ruleId)}?`,
                                message: `Dismissing marks "${formatRuleName(h.ruleId)}" (${h.ruleId}) as non-applicable for this investigation.`,
                                confirmLabel: 'Dismiss Hypothesis',
                                variant: 'danger',
                                onConfirm: () =>
                                  executeRootCauseAction({
                                    ruleId: h.ruleId,
                                    action: 'dismiss'
                                  })
                              })
                            }
                            className="min-h-[30px] rounded-md border border-borderStrong bg-surface px-3 py-1 text-xs font-medium text-inkMuted hover:bg-panel hover:text-ink"
                          >
                            Dismiss
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </aside>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(dialogState.open)}
        title={dialogState.title || ''}
        message={dialogState.message || ''}
        confirmLabel={dialogState.confirmLabel}
        variant={dialogState.variant}
        busy={actionBusy}
        onConfirm={dialogState.onConfirm || (() => {})}
        onCancel={() => setDialogState({ open: false })}
      />
    </div>
  );
}
