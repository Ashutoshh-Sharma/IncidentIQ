import { useEffect, useId, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';

export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  busy = false,
  onConfirm,
  onCancel
}) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.returnValue = '';
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
      dialog.returnValue = '';
    }
  }, [open]);

  function handleDialogCancel(e) {
    e.preventDefault();
    if (!busy) onCancel();
  }

  const confirmStyle =
    variant === 'danger'
      ? 'bg-red-600 hover:bg-red-700 text-white border-red-600'
      : 'bg-accent hover:bg-accentHover text-white border-accent';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={handleDialogCancel}
      className="m-auto w-full max-w-md rounded-lg border border-borderSubtle bg-surface p-0 text-ink shadow-sm"
    >
      <div className="p-5">
        <div className="flex items-start gap-3">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md border ${
              variant === 'danger'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-blue-200 bg-blue-50 text-accent'
            }`}
          >
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 id={titleId} className="text-base font-semibold text-ink">
              {title}
            </h1>
            <p id={descId} className="mt-1.5 text-sm leading-relaxed text-inkMuted">
              {message}
            </p>
          </div>
        </div>

        <div className="mt-5 flex justify-end gap-2 border-t border-borderSubtle pt-4">
          <button
            type="button"
            autoFocus
            disabled={busy}
            onClick={onCancel}
            className="min-h-[34px] rounded-md border border-borderStrong bg-surface px-3.5 py-1.5 text-sm font-medium text-ink transition-colors hover:bg-panel disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`min-h-[34px] rounded-md border px-3.5 py-1.5 text-sm font-medium transition-colors disabled:opacity-50 ${confirmStyle}`}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
