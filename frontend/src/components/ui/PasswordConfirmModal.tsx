import { useState, type FormEvent } from 'react';
import { AlertTriangle, Lock, X } from 'lucide-react';

export interface ImpactRow {
  label: string;
  value: string;
}

export function PasswordConfirmModal({
  open,
  title,
  description,
  impacts = [],
  requirePassword = true,
  confirmLabel = 'Confirm Action',
  tone = 'red',
  pending = false,
  error = null,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  impacts?: ImpactRow[];
  requirePassword?: boolean;
  confirmLabel?: string;
  tone?: 'red' | 'amber';
  pending?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: (password: string) => void;
}) {
  const [password, setPassword] = useState('');

  if (!open) return null;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (requirePassword && !password.trim()) return;
    onConfirm(password);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwd-confirm-title"
      className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl border border-[#E2E8E4] bg-white p-6 shadow-xl space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`rounded-xl p-2 ${
                tone === 'red' ? 'bg-red-50 text-[#DC2626]' : 'bg-amber-50 text-[#D97706]'
              }`}
            >
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h3 id="pwd-confirm-title" className="font-display text-base font-semibold text-[#0F172A]">
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              setPassword('');
              onCancel();
            }}
            className="rounded p-1 text-[#64748B] hover:bg-[#F7F9F8]"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs leading-5 text-[#475569]">{description}</p>

        {impacts.length > 0 ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[#92400E]">
              Impact & Cascade Summary
            </div>
            {impacts.map((row) => (
              <div key={row.label} className="flex items-center justify-between text-xs">
                <span className="text-[#78350F]">{row.label}</span>
                <span className="font-mono font-semibold text-[#0F172A]">{row.value}</span>
              </div>
            ))}
          </div>
        ) : null}

        {requirePassword ? (
          <div>
            <label htmlFor="confirm-action-pwd" className="block text-xs font-medium text-[#334155]">
              Re-enter your password to confirm <span className="text-[#DC2626]">*</span>
            </label>
            <div className="relative mt-1">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                id="confirm-action-pwd"
                type="password"
                required
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your current password"
                className="w-full rounded-lg border border-[#CBD5E1] py-2 pl-8 pr-3 text-sm focus:border-[#DC2626] focus:outline-none"
              />
            </div>
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#991B1B]">
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              setPassword('');
              onCancel();
            }}
            className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium text-[#334155] hover:bg-[#F7F9F8]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={pending || (requirePassword && !password.trim())}
            className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
              tone === 'red' ? 'bg-[#DC2626] hover:bg-[#B91C1C]' : 'bg-[#D97706] hover:bg-[#B45309]'
            }`}
          >
            {pending ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
