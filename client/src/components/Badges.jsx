import { AlertTriangle, CheckCircle2, FlaskConical, HelpCircle, SearchCheck } from 'lucide-react';
import { formatCausalRole, formatRuleName } from '../utils/formatters';

const INCIDENT_SEVERITY_META = {
  sev1: {
    label: 'SEV1',
    style: 'border-red-200 bg-red-50 text-red-800',
    dot: 'bg-red-600'
  },
  sev2: {
    label: 'SEV2',
    style: 'border-amber-200 bg-amber-50 text-amber-800',
    dot: 'bg-amber-500'
  },
  sev3: {
    label: 'SEV3',
    style: 'border-blue-200 bg-blue-50 text-blue-800',
    dot: 'bg-blue-600'
  },
  sev4: {
    label: 'SEV4',
    style: 'border-borderSubtle bg-panel text-inkMuted',
    dot: 'bg-slate-400'
  }
};

const EVENT_SEVERITY_META = {
  critical: INCIDENT_SEVERITY_META.sev1,
  high: INCIDENT_SEVERITY_META.sev2,
  medium: INCIDENT_SEVERITY_META.sev3,
  low: INCIDENT_SEVERITY_META.sev4,
  info: {
    label: 'info',
    style: 'border-borderSubtle bg-panel text-inkSubtle',
    dot: 'bg-slate-400'
  }
};

const STATUS_META = {
  open: {
    style: 'border-red-200 bg-red-50 text-red-800',
    dot: 'bg-red-600'
  },
  investigating: {
    style: 'border-amber-200 bg-amber-50 text-amber-800',
    dot: 'bg-amber-500'
  },
  mitigated: {
    style: 'border-blue-200 bg-blue-50 text-blue-800',
    dot: 'bg-blue-600'
  },
  resolved: {
    style: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    dot: 'bg-emerald-600'
  }
};

export function SeverityBadge({ severity }) {
  const meta =
    INCIDENT_SEVERITY_META[severity] ||
    EVENT_SEVERITY_META[severity] || {
      label: severity,
      style: 'border-borderSubtle bg-panel text-inkMuted',
      dot: 'bg-slate-400'
    };

  const displayLabel = INCIDENT_SEVERITY_META[severity] ? meta.label : severity;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${meta.style}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
      {displayLabel}
    </span>
  );
}

export function StatusBadge({ status }) {
  const meta = STATUS_META[status] || {
    style: 'border-borderSubtle bg-panel text-inkMuted',
    dot: 'bg-slate-400'
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${meta.style}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} aria-hidden="true" />
      {status}
    </span>
  );
}

export function EnvironmentBadge({ environment }) {
  const style =
    environment === 'production'
      ? 'border-red-200 bg-red-50/70 text-red-800'
      : environment === 'staging'
      ? 'border-amber-200 bg-amber-50/70 text-amber-800'
      : 'border-borderSubtle bg-panel text-inkMuted';

  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${style}`}
    >
      {environment}
    </span>
  );
}

export function CausalRoleBadge({ causalRole }) {
  return (
    <span className="text-[11px] font-medium text-inkSubtle">
      {formatCausalRole(causalRole)}
    </span>
  );
}

/**
 * Strictly differentiates unverified deterministic rule inferences from human-confirmed root causes.
 */
export function AssessmentBadge({ status, ruleId }) {
  const readableRule = ruleId ? formatRuleName(ruleId) : '';

  if (status === 'confirmed') {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800"
        title={`Confirmed by an engineer (${ruleId || 'verified'})`}
      >
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" aria-hidden="true" />
        <span>Confirmed{readableRule ? `: ${readableRule}` : ''}</span>
      </span>
    );
  }

  if (status === 'probable') {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-800"
        title={`Automated heuristic match (${ruleId || ''}) — awaiting engineer confirmation`}
      >
        <SearchCheck className="h-3.5 w-3.5 shrink-0 text-blue-700" aria-hidden="true" />
        <span>Probable{readableRule ? `: ${readableRule}` : ''}</span>
      </span>
    );
  }

  if (status === 'possible') {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800"
        title={`Weak automated correlation (${ruleId || ''}); insufficient confidence for confirmation`}
      >
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
        <span>Possible{readableRule ? `: ${readableRule}` : ''}</span>
      </span>
    );
  }

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded border border-borderSubtle bg-panel px-2 py-0.5 text-xs font-medium text-inkMuted"
      title="Insufficient independent evidence to claim a root cause"
    >
      <HelpCircle className="h-3.5 w-3.5 shrink-0 text-inkSubtle" aria-hidden="true" />
      <span>Insufficient Evidence</span>
    </span>
  );
}

export function SimulatedBadge({ runId }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900"
      title={
        runId
          ? `Synthetic event from simulator run ${runId} (isolated from real incidents)`
          : 'Synthetic event generated by the IncidentIQ Scenario Simulator'
      }
    >
      <FlaskConical className="h-3 w-3 shrink-0 text-amber-700" aria-hidden="true" />
      <span>Simulated</span>
    </span>
  );
}
