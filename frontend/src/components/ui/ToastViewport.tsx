import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useToastStore, type ToastTone } from '../../stores/toast-store';

const TONE_STYLES: Record<ToastTone, string> = {
  success: 'border-emerald-300 bg-emerald-50/95 text-[#14532D] shadow-emerald-950/10',
  warning: 'border-amber-300 bg-amber-50/95 text-[#92400E] shadow-amber-950/10',
  error: 'border-red-300 bg-red-50/95 text-[#991B1B] shadow-red-950/10',
  info: 'border-slate-300 bg-white/95 text-[#0F172A] shadow-slate-950/10',
};

const CLOSE_BTN_STYLES: Record<ToastTone, string> = {
  success: 'text-[#14532D]/70 hover:bg-emerald-200/60 hover:text-[#14532D]',
  warning: 'text-[#92400E]/70 hover:bg-amber-200/60 hover:text-[#92400E]',
  error: 'text-[#991B1B]/70 hover:bg-red-200/60 hover:text-[#991B1B]',
  info: 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900',
};

function ToneIcon({ tone }: { tone: ToastTone }) {
  switch (tone) {
    case 'success':
      return <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" aria-hidden="true" />;
    case 'error':
      return <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" aria-hidden="true" />;
    default:
      return <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB]" aria-hidden="true" />;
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
      className="pointer-events-none fixed top-16 right-4 z-[70] flex w-[calc(100%-2rem)] max-w-md flex-col gap-2"
    >
      {items.map((item) => (
        <div
          key={item.id}
          role={item.tone === 'error' ? 'alert' : 'status'}
          className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-sm shadow-lg backdrop-blur-sm transition-all ${TONE_STYLES[item.tone]}`}
        >
          <ToneIcon tone={item.tone} />
          <div className="min-w-0 flex-1">
            {item.title ? <div className="text-xs font-semibold leading-4">{item.title}</div> : null}
            <div className="text-xs font-medium leading-5 break-words">{item.message}</div>
          </div>
          <button
            type="button"
            onClick={() => dismiss(item.id)}
            aria-label="Close notification"
            title="Close"
            className={`shrink-0 rounded-md p-1 transition-colors ${CLOSE_BTN_STYLES[item.tone]}`}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
