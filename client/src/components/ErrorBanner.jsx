import { AlertCircle, X } from 'lucide-react';

export default function ErrorBanner({ error, onDismiss }) {
  if (!error) return null;

  const details = Array.isArray(error.details) ? error.details : [];

  return (
    <div
      role="alert"
      className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 shadow-xs"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-medium text-red-950">
              {error.code ? (
                <span className="mr-1.5 rounded border border-red-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-red-700">
                  {error.code}
                </span>
              ) : null}
              {error.message || 'An unexpected error occurred.'}
            </p>
            {details.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-red-800">
                {details.map((d, idx) => (
                  <li key={`${d.field || 'detail'}-${idx}`}>
                    {d.field ? <span className="font-mono font-semibold">{d.field}: </span> : null}
                    {d.issue}
                  </li>
                ))}
              </ul>
            )}
            {error.requestId && (
              <p className="mt-1.5 font-mono text-[11px] text-red-700/80">
                Request ID: {error.requestId}
              </p>
            )}
          </div>
        </div>
        {onDismiss && (
          <button
            type="button"
            aria-label="Dismiss error message"
            onClick={onDismiss}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded border border-transparent text-red-700 hover:border-red-200 hover:bg-red-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
