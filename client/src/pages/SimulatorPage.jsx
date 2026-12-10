import { useCallback, useEffect, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { ArrowRight, FlaskConical, Info, Play, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import {
  AssessmentBadge,
  EnvironmentBadge,
  SeverityBadge,
  SimulatedBadge
} from '../components/Badges';
import ConfirmDialog from '../components/ConfirmDialog';
import CopyButton from '../components/CopyButton';
import ErrorBanner from '../components/ErrorBanner';
import { formatTimestamp } from '../utils/formatters';

function formatExpectedRcaOutcome(rawOutcome) {
  if (!rawOutcome) return '—';
  const trimmed = String(rawOutcome).trim();
  const match = trimmed.match(/^([a-z_]+)\s*\(([^)]+)\)$/i);
  if (!match) return trimmed;

  const tierRaw = match[1].toLowerCase();
  const detail = match[2].trim();

  if (tierRaw === 'insufficient_evidence') {
    return 'INSUFFICIENT_EVIDENCE · Expected guardrail';
  }

  const tierLabel = tierRaw.charAt(0).toUpperCase() + tierRaw.slice(1).replace(/_/g, ' ');
  return `${detail} · ${tierLabel}`;
}

export default function SimulatorPage() {
  const { setEnvContext } = useOutletContext() || {};

  const [scenarios, setScenarios] = useState([]);
  const [environment, setEnvironment] = useState('sandbox');
  const [loading, setLoading] = useState(true);
  const [runningScenarioId, setRunningScenarioId] = useState(null);
  const [resetBusy, setResetBusy] = useState(false);

  const [lastRun, setLastRun] = useState(null);
  const [generatedEvents, setGeneratedEvents] = useState([]);
  const [resetRunIdInput, setResetRunIdInput] = useState('');
  const [resetResult, setResetResult] = useState(null);
  const [error, setError] = useState(null);

  const [dialogState, setDialogState] = useState({ open: false });

  useEffect(() => {
    document.title = 'Scenario Simulator | IncidentIQ';
  }, []);

  useEffect(() => {
    setEnvContext?.(environment);
    return () => setEnvContext?.('');
  }, [environment, setEnvContext]);

  const loadScenarios = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listScenarios();
      setScenarios(res.scenarios || []);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadScenarios();
  }, [loadScenarios]);

  async function handleRunScenario(scenarioId) {
    if (runningScenarioId) return;
    setRunningScenarioId(scenarioId);
    setError(null);
    setResetResult(null);
    try {
      const res = await api.runSimulation({ scenarioId, environment });
      setLastRun(res);
      setResetRunIdInput(res.runId);

      const primaryId = res.primaryIncident?._id;
      if (primaryId) {
        const eventsRes = await api.listEvents({
          incidentId: primaryId,
          limit: 50,
          sortBy: 'occurredAt',
          sortOrder: 'asc'
        });
        setGeneratedEvents(eventsRes.items || []);
      } else {
        setGeneratedEvents([]);
      }
    } catch (err) {
      setError(err);
    } finally {
      setRunningScenarioId(null);
    }
  }

  async function executeReset(payload) {
    setResetBusy(true);
    setError(null);
    try {
      const res = await api.resetSimulations(payload);
      setResetResult(res);
      if (!payload.runId || payload.runId === lastRun?.runId) {
        setLastRun(null);
        setGeneratedEvents([]);
        setResetRunIdInput('');
      }
      setDialogState({ open: false });
    } catch (err) {
      setError(err);
      setDialogState({ open: false });
    } finally {
      setResetBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-borderSubtle pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-ink">Scenario Simulator</h1>
          <p className="mt-1 text-sm text-inkMuted">
            Generate deterministic multi-service telemetry runs to test correlation and root-cause
            rules.
          </p>
        </div>

        <div className="flex items-center gap-2 rounded-md border border-borderSubtle bg-surface px-3 py-1.5 shadow-xs">
          <label htmlFor="sim-env" className="text-xs font-medium text-inkMuted">
            Target Environment:
          </label>
          <select
            id="sim-env"
            value={environment}
            onChange={(e) => setEnvironment(e.target.value)}
            className="rounded border border-borderStrong bg-panel px-2 py-1 font-mono text-xs font-medium text-ink"
          >
            <option value="sandbox">sandbox (recommended)</option>
            <option value="staging">staging</option>
            <option value="production">production</option>
          </select>
        </div>
      </div>

      {/* Synthetic Telemetry Boundary Notice */}
      <div className="flex items-start gap-2.5 rounded-md border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs text-amber-900">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
        <p>
          <strong className="font-semibold">Synthetic Telemetry Only:</strong> Scenarios emit
          simulated events (<code className="font-mono">source: "simulator"</code>) through the real{' '}
          <code className="font-mono">/api/events/batch</code> correlation engine. Each execution
          uses a unique <code className="font-mono">simulationRunId</code> so runs stay isolated from
          one another and from non-simulator incidents.
        </p>
      </div>

      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      {resetResult && (
        <div
          role="status"
          className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900"
        >
          <strong className="font-semibold">Reset Complete:</strong> Removed{' '}
          <span className="font-mono">{resetResult.deletedEvents}</span> simulated events and{' '}
          <span className="font-mono">{resetResult.deletedIncidents}</span> simulator-only
          incidents (preserved{' '}
          <span className="font-mono">{resetResult.preservedIncidents}</span> external or other
          incidents).
        </div>
      )}

      {/* Compact Scenario List */}
      <section aria-labelledby="scenarios-heading" className="space-y-3">
        <h2 id="scenarios-heading" className="text-sm font-semibold text-ink">
          Available Failure Scenarios ({scenarios.length})
        </h2>

        {loading ? (
          <div className="rounded-lg border border-borderSubtle bg-surface p-8 text-center text-sm text-inkMuted shadow-xs">
            Loading simulator scenarios…
          </div>
        ) : (
          <div className="divide-y divide-borderSubtle overflow-hidden rounded-lg border border-borderSubtle bg-surface shadow-xs">
            {scenarios.map((scenario) => {
              const isRunning = runningScenarioId === scenario.id;
              return (
                <div
                  key={scenario.id}
                  className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-ink">{scenario.name}</h3>
                      <code className="rounded border border-borderSubtle bg-panel px-1.5 py-0.5 font-mono text-[11px] text-inkMuted">
                        {scenario.id}
                      </code>
                    </div>
                    <p className="text-xs leading-relaxed text-inkMuted">{scenario.description}</p>
                    <div className="flex flex-col gap-2 pt-0.5 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4 sm:gap-y-1.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="shrink-0 text-inkSubtle">Services:</span>
                        {(scenario.servicesInvolved || []).map((svc) => (
                          <span
                            key={svc}
                            className="max-w-full break-words rounded border border-borderSubtle bg-panel px-1.5 py-0.5 font-mono text-[11px] text-ink"
                          >
                            {svc}
                          </span>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-1 text-inkSubtle">
                        <span className="shrink-0">Expected RCA:</span>
                        <span className="font-mono font-medium text-ink">
                          {formatExpectedRcaOutcome(scenario.expectedOutcome)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={Boolean(runningScenarioId)}
                    onClick={() => handleRunScenario(scenario.id)}
                    className="inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1.5 rounded-md bg-accent px-3.5 py-1.5 text-xs font-medium text-white shadow-xs transition-colors hover:bg-accentHover disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    {isRunning ? 'Executing…' : 'Run Scenario'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Execution Result & Generated Telemetry */}
      {lastRun && (
        <section
          aria-labelledby="run-result-heading"
          className="overflow-hidden rounded-lg border border-borderSubtle bg-surface shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-borderSubtle bg-panel px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <FlaskConical className="h-4 w-4 text-amber-700" aria-hidden="true" />
              <h2 id="run-result-heading" className="text-sm font-semibold text-ink">
                Latest Simulation Output
              </h2>
              <SimulatedBadge runId={lastRun.runId} />
              <EnvironmentBadge environment={lastRun.environment} />
            </div>

            {lastRun.primaryIncident?._id && (
              <Link
                to={`/incidents/${lastRun.primaryIncident._id}`}
                className="inline-flex min-h-[30px] items-center gap-1.5 rounded-md bg-accent px-3 py-1 text-xs font-medium text-white hover:bg-accentHover"
              >
                Investigate Incident
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            )}
          </div>

          <div className="p-4">
            <dl className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-inkSubtle">Run ID</dt>
                <dd className="mt-1">
                  <CopyButton value={lastRun.runId} label="Simulation Run ID" />
                </dd>
              </div>
              <div>
                <dt className="text-inkSubtle">Event Volume</dt>
                <dd className="mt-1 tabular-nums text-inkMuted">
                  <strong className="font-semibold text-ink">{lastRun.ingestedCount}</strong> created ·{' '}
                  <strong className="font-semibold text-ink">{lastRun.deduplicatedCount}</strong>{' '}
                  collapsed
                </dd>
              </div>
              <div>
                <dt className="text-inkSubtle">Resulting Incident</dt>
                <dd className="mt-1">
                  {lastRun.primaryIncident ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link
                        to={`/incidents/${lastRun.primaryIncident._id}`}
                        className="font-medium text-accent hover:underline"
                      >
                        {lastRun.primaryIncident.title}
                      </Link>
                      <SeverityBadge severity={lastRun.primaryIncident.severity} />
                    </div>
                  ) : (
                    <span className="text-inkSubtle">None opened</span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-inkSubtle">Automated Assessment</dt>
                <dd className="mt-1">
                  {lastRun.primaryIncident ? (
                    <AssessmentBadge
                      status={lastRun.primaryIncident.rootCauseAssessment?.status}
                      ruleId={lastRun.primaryIncident.rootCauseAssessment?.primaryHypothesisId}
                    />
                  ) : (
                    <span className="text-inkSubtle">—</span>
                  )}
                </dd>
              </div>
            </dl>

            {generatedEvents.length > 0 && (
              <div className="mt-4 overflow-x-auto rounded-md border border-borderSubtle">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="border-b border-borderSubtle bg-panel text-inkSubtle">
                    <tr>
                      <th scope="col" className="px-3 py-2">
                        Timestamp
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Service
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Event & Message
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Fingerprint
                      </th>
                      <th scope="col" className="px-3 py-2">
                        Correlation Decision
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-borderSubtle">
                    {generatedEvents.map((evt) => (
                      <tr key={evt._id}>
                        <td className="whitespace-nowrap px-3 py-2 font-mono tabular-nums text-inkMuted">
                          {formatTimestamp(evt.occurredAt)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono font-medium text-ink">
                          {evt.service}
                        </td>
                        <td className="px-3 py-2">
                          <span className="font-mono font-semibold text-accent">
                            {evt.eventType}
                          </span>
                          {evt.occurrenceCount > 1 && (
                            <span className="ml-1.5 rounded border border-amber-200 bg-amber-50 px-1 py-0.5 font-mono text-[10px] font-semibold text-amber-800">
                              ×{evt.occurrenceCount}
                            </span>
                          )}
                          <div className="mt-0.5 text-inkMuted">{evt.message}</div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">
                          <CopyButton
                            value={evt.fingerprint}
                            displayValue={evt.fingerprint.slice(0, 8)}
                            label="Fingerprint"
                          />
                        </td>
                        <td className="px-3 py-2 text-inkMuted">{evt.correlationReason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Separated Protected Reset Controls */}
      <section
        aria-labelledby="reset-heading"
        className="rounded-lg border border-borderSubtle bg-surface p-4 shadow-xs"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 id="reset-heading" className="text-sm font-semibold text-ink">
              Reset Simulated Data
            </h2>
            <p className="mt-0.5 text-xs text-inkMuted">
              Safely removes simulator events and simulator-only incidents while preserving external
              non-simulator records.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="w-full sm:w-72">
              <label htmlFor="reset-run-id" className="sr-only">
                Simulation runId to reset
              </label>
              <input
                id="reset-run-id"
                type="text"
                value={resetRunIdInput}
                onChange={(e) => setResetRunIdInput(e.target.value)}
                placeholder="Specific runId (e.g. sim-1a2b3c4d)"
                className="w-full rounded-md border border-borderStrong bg-surface px-3 py-1.5 font-mono text-xs text-ink placeholder:text-inkMuted"
              />
            </div>

            <button
              type="button"
              disabled={!resetRunIdInput.trim() || resetBusy}
              onClick={() =>
                setDialogState({
                  open: true,
                  title: `Reset simulation run ${resetRunIdInput.trim()}?`,
                  message: `This permanently deletes simulated events for "${resetRunIdInput.trim()}" and removes incidents containing only that run. Non-simulator events remain untouched.`,
                  confirmLabel: 'Reset Run',
                  variant: 'danger',
                  onConfirm: () => executeReset({ runId: resetRunIdInput.trim() })
                })
              }
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-borderStrong bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-panel disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Reset Run ID
            </button>

            <button
              type="button"
              disabled={resetBusy}
              onClick={() =>
                setDialogState({
                  open: true,
                  title: 'Reset all simulated telemetry?',
                  message:
                    'This deletes all events where source === "simulator" across all environments and cleans up empty simulator incidents. External incidents and notes are preserved.',
                  confirmLabel: 'Reset All Simulated Data',
                  variant: 'danger',
                  onConfirm: () => executeReset({})
                })
              }
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Reset All Simulated
            </button>
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={Boolean(dialogState.open)}
        title={dialogState.title || ''}
        message={dialogState.message || ''}
        confirmLabel={dialogState.confirmLabel}
        variant={dialogState.variant}
        busy={resetBusy}
        onConfirm={dialogState.onConfirm || (() => {})}
        onCancel={() => setDialogState({ open: false })}
      />
    </div>
  );
}
