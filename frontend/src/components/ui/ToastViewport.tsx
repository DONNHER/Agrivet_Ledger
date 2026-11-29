import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useToastStore, type ToastTone } from '../../stores/toast-store';

const TONE_STYLES: Record<ToastTone, string> = {
  success: 'border-emerald-200 bg-emerald-50 text-[#14532D]',
  warning: 'border-amber-200 bg-amber-50 text-[#92400E]',
  error: 'border-red-200 bg-red-50 text-[#991B1B]',
  info: 'border-slate-200 bg-white text-[#0F172A]',
};

function ToneIcon({ tone }: { tone: ToastTone }) {
  switch (tone) {
    case 'success':
      return <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706]" aria-hidden="true" />;
    case 'error':
      return <XCircle className="h-4 w-4 shrink-0 text-[#DC2626]" aria-hidden="true" />;
    default:
      return <Info className="h-4 w-4 shrink-0 text-[#2563EB]" aria-hidden="true" />;
  }
}

export function ToastViewport() {
  const items = useToastStore((s) => s.items);
  const dismiss = useToastStore((s) => s.dismiss);

  if (items.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="System notifications"
      className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0"
    >
      {items.map((item) => (
        <div
          key={item.id}
          role={item.tone === 'error' ? 'alert' : 'status'}
          className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-lg ${TONE_STYLES[item.tone]}`}
        >
          <ToneIcon tone={item.tone} />
          <div className="min-w-0 flex-1">
            {item.title ? <div className="text-xs font-semibold">{item.title}</div> : null}
            <div className="text-xs leading-5">{item.message}</div>
          </div>
          <button
            type="button"
            onClick={() => dismiss(item.id)}
            aria-label="Dismiss notification"
            className="rounded p-0.5 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
