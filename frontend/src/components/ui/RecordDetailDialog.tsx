import { useEffect, type ReactNode } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import { StatusLabel } from './StateViews';

export interface RecordDetailField {
  label: string;
  value: ReactNode;
  mono?: boolean;
  fullWidth?: boolean;
}

export interface RecordDetailAction {
  label: string;
  onClick: () => void;
  primary?: boolean;
}

export interface RecordDetailSpec {
  title: string;
  subtitle?: string;
  badge?: { label: string; tone: 'green' | 'amber' | 'red' };
  fields: RecordDetailField[];
  actions?: RecordDetailAction[];
}

export function RecordDetailDialog({
  detail,
  onClose,
}: {
  detail: RecordDetailSpec | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!detail) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [detail, onClose]);

  if (!detail) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="record-detail-dialog-title"
      className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#E2E8E4] bg-white shadow-xl">
        <header className="flex items-start justify-between gap-3 border-b border-[#E2E8E4] px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3
                id="record-detail-dialog-title"
                className="font-display text-base font-semibold text-[#0F172A] break-words"
              >
                {detail.title}
              </h3>
              {detail.badge ? (
                <StatusLabel tone={detail.badge.tone} label={detail.badge.label} />
              ) : null}
            </div>
            {detail.subtitle ? (
              <p className="text-xs text-[#64748B] break-words">{detail.subtitle}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close details dialog"
            className="shrink-0 rounded-lg p-1.5 text-[#64748B] hover:bg-[#F7F9F8] hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {detail.fields.map((field) => (
              <div
                key={field.label}
                className={`rounded-xl border border-[#E2E8E4] bg-[#F7F9F8]/70 px-3.5 py-2.5 ${
                  field.fullWidth ? 'sm:col-span-2' : ''
                }`}
              >
                <dt className="text-[11px] font-medium text-[#64748B]">{field.label}</dt>
                <dd
                  className={`mt-1 text-xs font-semibold text-[#0F172A] break-words ${
                    field.mono ? 'font-mono tabular-nums' : ''
                  }`}
                >
                  {field.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E2E8E4] bg-[#F7F9F8]/60 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#334155] hover:bg-[#F7F9F8]"
          >
            Close
          </button>
          {(detail.actions || []).map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={() => {
                onClose();
                action.onClick();
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors ${
                action.primary
                  ? 'bg-[#15803D] text-white hover:bg-[#166534]'
                  : 'border border-emerald-200 bg-emerald-50 text-[#15803D] hover:bg-emerald-100'
              }`}
            >
              <span>{action.label}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ))}
        </footer>
      </div>
    </div>
  );
}
