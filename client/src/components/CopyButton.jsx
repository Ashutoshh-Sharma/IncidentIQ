import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

export default function CopyButton({ value, label, displayValue, className = '' }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy(e) {
    e.stopPropagation();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(String(value));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard API may be blocked in insecure contexts
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? `Copied ${label || value}` : `Copy ${label || value}`}
      title={copied ? 'Copied to clipboard' : `Copy ${label || 'value'}: ${value}`}
      className={`inline-flex min-h-[24px] items-center gap-1 rounded border border-borderSubtle bg-panel px-1.5 py-0.5 font-mono text-[11px] text-inkMuted transition-colors hover:border-borderStrong hover:bg-surface hover:text-ink ${className}`}
    >
      <span>{displayValue || value}</span>
      {copied ? (
        <Check className="h-3 w-3 shrink-0 text-emerald-700" aria-hidden="true" />
      ) : (
        <Copy className="h-3 w-3 shrink-0 text-inkSubtle" aria-hidden="true" />
      )}
    </button>
  );
}
