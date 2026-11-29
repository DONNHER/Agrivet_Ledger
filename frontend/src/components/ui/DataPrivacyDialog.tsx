import { useEffect, useState } from 'react';
import { ShieldCheck, X } from 'lucide-react';

interface DataPrivacyDialogProps {
  open: boolean;
  onAgree: () => void;
  onCancel: () => void;
}

export function DataPrivacyDialog({ open, onAgree, onCancel }: DataPrivacyDialogProps) {
  const [accepted, setAccepted] = useState(false);

  useEffect(() => {
    if (open) {
      setAccepted(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onCancel();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="data-privacy-dialog-title"
      className="fixed inset-0 z-[60] grid place-items-center bg-slate-950/60 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#E2E8E4] bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-3 border-b border-[#E2E8E4] bg-[#F7F9F8] px-5 py-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-[#15803D]">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="data-privacy-dialog-title"
                  className="font-display text-base font-semibold text-[#0F172A]"
                >
                  Data Privacy Agreement
                </h2>
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-[#92400E]">
                  Account Pending
                </span>
              </div>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Republic Act No. 10173 (Data Privacy Act of 2012) — Argivit Cooperative
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close Data Privacy Agreement"
            className="shrink-0 rounded-lg p-1.5 text-[#64748B] hover:bg-white hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-3 text-xs leading-5 text-[#334155]">
          <p className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-[#92400E]">
            Your cooperative membership account is currently <strong>pending verification</strong>. Before
            proceeding to the Loan &amp; Membership verification workspace, please review and accept this
            Data Privacy Agreement.
          </p>

          <section className="space-y-1">
            <h3 className="font-semibold text-[#0F172A]">1. Purpose of Data Collection</h3>
            <p>
              Argivit Cooperative collects and processes your personal information and submitted documents
              solely to verify cooperative membership eligibility, record fixed share capital contributions,
              evaluate loan applications, and comply with Philippine cooperative and regulatory requirements.
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="font-semibold text-[#0F172A]">2. Information Covered</h3>
            <p>
              This includes your full name, email address, phone number, residential address, uploaded
              verification documents (such as original or notarized land papers), share capital payment
              receipts, and cooperative loan ledger records.
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="font-semibold text-[#0F172A]">3. Data Protection &amp; Access Control</h3>
            <p>
              All records are stored securely with strict role-based access controls and full audit logging.
              Only authorized Cooperative Administrators and Loan Processors may inspect your verification
              documents. Your information will never be sold or shared with unauthorized third parties.
            </p>
          </section>

          <section className="space-y-1">
            <h3 className="font-semibold text-[#0F172A]">4. Your Rights as a Data Subject</h3>
            <p>
              Under the Data Privacy Act of 2012, you have the right to be informed, to access your stored
              records, to request correction of inaccurate information, and to withdraw consent prior to
              loan disbursement, subject to cooperative record-retention obligations.
            </p>
          </section>
        </div>

        <div className="border-t border-[#E2E8E4] bg-[#F7F9F8] px-5 py-4 space-y-3.5">
          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-[#0F172A]">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#CBD5E1] accent-[#15803D]"
            />
            <span>
              I have read and agree to the <strong>Argivit Cooperative Data Privacy Agreement</strong> and
              consent to the collection and processing of my personal and verification documents for
              membership approval and loan eligibility.
            </span>
          </label>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#334155] hover:bg-slate-50"
            >
              Decline &amp; Stay in Online Shop
            </button>
            <button
              type="button"
              disabled={!accepted}
              onClick={onAgree}
              className="rounded-lg bg-[#15803D] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#166534] disabled:cursor-not-allowed disabled:opacity-50"
            >
              I Agree &amp; Continue
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
