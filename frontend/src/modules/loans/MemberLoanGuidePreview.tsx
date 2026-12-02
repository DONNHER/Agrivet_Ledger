import { useLayoutEffect, useRef } from 'react';
import type { Loan, LoanApplication, LoanEligibilityEvaluation } from '../../types/domain';
import { MemberLoansOverview } from './MemberLoansOverview';
import './MemberLoanGuidePreview.css';

export type LoanGuidePreviewTarget = 'apply' | 'applications' | 'next-payment';

const SAMPLE_APPLICATION: LoanApplication = {
  id: 'guide-application',
  shareholder_id: 'guide-member',
  requested_amount: 6_000,
  interest_rate: 0.06,
  term_months: 3,
  purpose: 'Farm supplies',
  status: 'approved',
  created_at: '2026-12-15',
};

const SAMPLE_LOAN: Loan = {
  id: 'guide-loan',
  loan_number: 'SAMPLE-LN-001',
  shareholder_id: SAMPLE_APPLICATION.shareholder_id,
  application_id: SAMPLE_APPLICATION.id,
  principal: SAMPLE_APPLICATION.requested_amount,
  interest_rate: 0.06,
  interest_amount: 360,
  term_months: 3,
  status: 'active',
  created_at: '2026-12-15',
  installments: ['2027-01-15', '2027-02-15', '2027-03-15'].map((dueDate, index) => ({
    id: 'guide-installment-' + (index + 1),
    loan_id: 'guide-loan',
    installment_number: index + 1,
    due_date: dueDate,
    principal_due: 2_000,
    interest_due: 120,
    fees_due: 0,
    amount_due: 2_120,
    principal_paid: 0,
    interest_paid: 0,
    fees_paid: 0,
    amount_paid: 0,
    status: 'pending',
  })),
  payments: [],
  computed_total_payable: 6_360,
  computed_total_paid: 0,
  computed_balance: 6_360,
};

const SAMPLE_ELIGIBILITY: LoanEligibilityEvaluation = {
  eligible: true,
  maximum_loan: 30_000,
  available_credit: 24_000,
  verified_capital: 5_000,
  capital_multiplier: 6,
  currency: 'PHP',
  stage: 'ACTIVE_LOAN',
  reapplication_allowed: true,
  higher_loan_privilege: false,
  withdrawal_blocked: true,
  has_active_loan: true,
  has_overdue_installment: false,
};

const noPreviewAction = () => {};

export function MemberLoanGuidePreview({ target }: { target: LoanGuidePreviewTarget }) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const scrollArea = scrollRef.current;
    const highlighted = scrollArea?.querySelector<HTMLElement>('[data-loan-guide="' + target + '"]');
    if (!scrollArea || !highlighted) return;
    const alignTarget = () => {
      const { top, height } = highlighted.getBoundingClientRect();
      const offset = Math.max(16, (scrollArea.clientHeight - height) / 2);
      scrollArea.scrollTop += top - scrollArea.getBoundingClientRect().top - offset;
    };
    alignTarget();
    const resize = new ResizeObserver(alignTarget);
    resize.observe(scrollArea);
    return () => resize.disconnect();
  }, [target]);

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-[#F7F9F8] shadow-xl">
      <h3 className="shrink-0 border-b border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-[#14532D]">
        Sample Loans screen
      </h3>
      <div ref={scrollRef} role="region" aria-label="Sample Loans screen preview" tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
        <div inert className="loan-guide-preview" data-loan-guide-preview={target}>
          <MemberLoansOverview
            evaluation={SAMPLE_ELIGIBILITY}
            loans={[SAMPLE_LOAN]}
            applications={[SAMPLE_APPLICATION]}
            section={target === 'applications' ? 'applications' : 'accounts'}
            onSectionChange={noPreviewAction}
            onApply={noPreviewAction}
          />
        </div>
      </div>
    </section>
  );
}
