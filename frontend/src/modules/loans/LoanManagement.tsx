import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { formatPHP, formatShortDate } from '../../lib/productAssets';
import { useAppStore } from '../../stores/app-store';
import { PaginationBar } from '../../components/ui/PaginationBar';
import { EmptyState, ErrorState, LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';
import type { Loan, LoanApplication } from '../../types/domain';

const CARD = 'rounded-xl border border-[#E2E8E4] bg-white p-5';
const INPUT = 'rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm focus:border-[#15803D] focus:outline-none';
const PRIMARY = 'rounded-lg bg-[#15803D] px-4 py-2 text-sm font-medium text-white hover:bg-[#166534] disabled:opacity-50';
const STATUSES = {
  submitted: 'Submitted', under_review: 'Under review', approved: 'Pending Disbursement',
  disbursed: 'Disbursed', active: 'Active', overdue: 'Overdue', fully_paid: 'Fully Paid', rejected: 'Rejected',
};
const SORTS = {
  newest: 'Newest first', oldest: 'Oldest first', shareholder: 'Shareholder A–Z',
  loanNumber: 'Loan ID A–Z', balance: 'Highest balance',
};

interface Entry {
  key: string;
  label: string;
  shareholder: string;
  membership: string;
  status: keyof typeof STATUSES;
  amount: number;
  created: string;
  application?: LoanApplication;
  loan?: Loan;
}

interface LoanHistory {
  reviews: Array<{ id: string; manager_name: string; decision: string; remarks: string | null; created_at: string }>;
  disbursements: Array<{ id: string; reference: string; amount: number; disbursed_at: string }>;
}

function EntryStatus({ status }: { status: Entry['status'] }) {
  const tone = status === 'overdue' || status === 'rejected' ? 'red'
    : status === 'active' || status === 'fully_paid' ? 'green' : 'amber';
  return <StatusLabel tone={tone} label={STATUSES[status]} />;
}

export function LoanManagement({ applications, loans, busy, onReview, onDisburse, onRepay }: {
  applications: LoanApplication[];
  loans: Loan[];
  busy: boolean;
  onReview: (application: LoanApplication, decision: 'approved' | 'rejected') => void;
  onDisburse: (loan: Loan) => void;
  onRepay: (loan: Loan, amount: number) => void;
}) {
  const session = useAppStore((state) => state.session);
  const focus = useAppStore((state) => state.workspaceFocus);
  const clearFocus = useAppStore((state) => state.clearWorkspaceFocus);
  const tab = useAppStore((state) => state.subTabs.loans);
  const setTab = useAppStore((state) => state.setWorkspaceSubTab);
  const [selectedKey, setSelectedKey] = useState<string>();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState<keyof typeof SORTS>('newest');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [paymentDraft, setPaymentDraft] = useState<{ loanId: string; value: string }>();

  const entries: Entry[] = loans.map((loan) => ({
    key: loan.application_id || loan.id, label: loan.loan_number,
    shareholder: loan.shareholder_name || 'Member', membership: loan.membership_number || '',
    status: loan.status, amount: loan.principal, created: loan.created_at, loan,
    application: applications.find((application) => application.id === loan.application_id),
  }));
  for (const application of applications) {
    if (loans.some((loan) => loan.application_id === application.id)) continue;
    entries.push({
      key: application.id, label: application.id, shareholder: application.shareholder_name || 'Member',
      membership: application.membership_number || '', status: application.status,
      amount: application.requested_amount, created: application.created_at, application,
    });
  }

  useEffect(() => {
    if (focus?.workspace !== 'loans') return;
    if (focus.loanNumber || focus.loanApplicationId) {
      const loan = loans.find((item) => item.loan_number === focus.loanNumber);
      setSelectedKey(focus.loanApplicationId || loan?.application_id || loan?.id || focus.loanNumber);
      setTab('loans', 'details');
    } else {
      setSearch(focus.query || '');
      setStatus(focus.status === 'pending_disbursement' ? 'approved' : focus.status || '');
      setPage(1);
      setTab('loans', 'list');
    }
    clearFocus();
  }, [focus, loans, setTab, clearFocus]);

  const selected = entries.find((entry) => entry.key === selectedKey);
  const loan = selected?.loan;
  const application = selected?.application;
  const detailsOpen = tab === 'details';
  const history = useQuery({
    queryKey: ['loan-history', loan?.id, loan?.status, loan?.computed_total_paid],
    enabled: detailsOpen && Boolean(loan),
    queryFn: async () => (await apiRequest<LoanHistory>(`/loans/${loan!.id}/history`)).data,
  });

  function openDetails(entry: Entry) {
    setSelectedKey(entry.key);
    setTab('loans', 'details');
  }
  const back = (
    <button type="button" onClick={() => setTab('loans', 'list')}
      className="inline-flex items-center gap-2 rounded-lg py-2 text-sm font-semibold text-[#15803D] hover:underline">
      <ArrowLeft aria-hidden="true" className="h-4 w-4" /> Back to Loan Management
    </button>
  );

  if (detailsOpen) {
    if (!selected) return <div className="space-y-4">{back}<EmptyState title="Loan unavailable" description="Return to Loan Management and select an application or loan account." /></div>;
    const nextDue = loan?.installments.find((installment) => installment.status !== 'paid');
    const defaultPayment = nextDue ? String(Math.max(0, nextDue.amount_due - nextDue.amount_paid)) : '';
    const paymentValue = paymentDraft?.loanId === loan?.id ? paymentDraft?.value || '' : defaultPayment;
    const paymentAmount = Number(paymentValue);
    const validPayment = Boolean(loan) && Number.isFinite(paymentAmount) && paymentAmount > 0 && paymentAmount <= loan!.computed_balance;
    const applicationDetails = application ? [
      ['Application ID', application.id], ['Shareholder ID', application.shareholder_id],
      ['Requested amount', formatPHP(application.requested_amount)], ['Term', `${application.term_months} months`],
      ['Purpose', application.purpose], ['Submitted', formatShortDate(application.created_at)],
      ['Application status', application.status.replace('_', ' ')],
      ['Reviewed', application.reviewed_at ? formatShortDate(application.reviewed_at) : 'Awaiting review'],
      ['Reviewer ID', application.reviewer_id || 'Unassigned'],
      ['Reviewer remarks', application.reviewer_remarks || 'No remarks recorded'],
    ] : [];
    const totals = loan ? [
      ['Principal', formatPHP(loan.principal)], ['Interest rate', `${(loan.interest_rate * 100).toFixed(2)}%`],
      ['Interest', formatPHP(loan.interest_amount)], ['Total payable', formatPHP(loan.computed_total_payable)],
      ['Total paid', formatPHP(loan.computed_total_paid)], ['Balance', formatPHP(loan.computed_balance)],
      ['Term', `${loan.term_months} months`], ['Created', formatShortDate(loan.created_at)],
      ['Disbursed', loan.disbursed_at ? formatShortDate(loan.disbursed_at) : 'Awaiting disbursement'],
      ['Disbursement reference', loan.disbursement_reference || 'Not yet recorded'],
      ['Completed', loan.completed_at ? formatShortDate(loan.completed_at) : 'In progress'],
    ] : [];
    return (
      <div className="space-y-5">
        {back}
        <header className={CARD}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="text-xl font-semibold text-slate-950">Loan details</h2>
              <p className="mt-1 break-all font-mono text-sm text-[#15803D]">{selected.label}</p>
              <p className="mt-2 font-medium text-slate-900">{selected.shareholder}</p>
              <p className="text-sm text-slate-600">{selected.membership}</p>
            </div>
            <EntryStatus status={selected.status} />
          </div>
        </header>
        {application && <section className={CARD} aria-label="Application details">
          <h3 className="mb-4 font-semibold text-slate-950">Application details</h3>
          <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{applicationDetails.map(([label, value]) => (
            <div key={label}><dt className="text-xs text-slate-600">{label}</dt><dd className="mt-1 break-words text-sm font-medium text-slate-950">{value}</dd></div>
          ))}</dl>
          {(application.status === 'submitted' || application.status === 'under_review') && <div className="mt-5 flex gap-2">
            <button type="button" disabled={busy} onClick={() => onReview(application, 'approved')} className={PRIMARY}>Approve application</button>
            <button type="button" disabled={busy} onClick={() => onReview(application, 'rejected')} className="rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-700 disabled:opacity-50">Reject application</button>
          </div>}
        </section>}
        {loan && <>
          <section className={CARD} aria-label="Selected loan account">
            <h3 className="mb-4 font-semibold text-slate-950">Account & repayment schedule</h3>
            <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{totals.map(([label, value]) => (
              <div key={label}><dt className="text-xs text-slate-600">{label}</dt><dd className="mt-1 break-words text-sm font-semibold tabular-nums text-slate-950">{value}</dd></div>
            ))}</dl>
            {loan.status === 'approved' && <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-emerald-50 p-3">
              <p className="text-sm text-[#14532D]">Loan approved and awaiting disbursement.</p>
              <button type="button" disabled={busy} onClick={() => onDisburse(loan)} className={PRIMARY}>Disburse & Generate Schedule</button>
            </div>}
            <h4 className="mb-3 mt-6 font-semibold text-slate-900">Installment schedule</h4>
            {loan.installments.length === 0 ? <p className="text-sm text-slate-600">The schedule is generated after disbursement.</p> : <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-left text-sm" aria-label="Selected loan repayment schedule">
                <thead className="border-b bg-[#F7F9F8] text-xs text-slate-600"><tr>
                  {['#', 'Due date', 'Principal', 'Interest', 'Fees', 'Amount due', 'Paid', 'Balance', 'Status'].map((label) => <th key={label} scope="col" className="px-3 py-3">{label}</th>)}
                </tr></thead>
                <tbody className="divide-y divide-[#E2E8E4]">{loan.installments.map((installment) => <tr key={installment.id}>
                  <th scope="row" className="px-3 py-3 font-normal">{installment.installment_number}</th>
                  <td className="px-3 py-3">{formatShortDate(installment.due_date)}</td>
                  {[installment.principal_due, installment.interest_due, installment.fees_due, installment.amount_due, installment.amount_paid, Math.max(0, installment.amount_due - installment.amount_paid)].map((amount, index) => <td key={index} className="px-3 py-3 tabular-nums">{formatPHP(amount)}</td>)}
                  <td className="px-3 py-3"><StatusLabel tone={installment.status === 'overdue' ? 'red' : installment.status === 'paid' ? 'green' : 'amber'} label={installment.status} /></td>
                </tr>)}</tbody>
              </table>
            </div>}
            {(loan.status === 'active' || loan.status === 'overdue' || loan.status === 'disbursed') && session?.user.role === 'manager' && !session.impersonated_by && <form
              className="mt-5 flex flex-wrap items-end gap-3 border-t border-[#E2E8E4] pt-4"
              onSubmit={(event) => { event.preventDefault(); if (!busy && validPayment) onRepay(loan, paymentAmount); }}>
              <label className="space-y-1 text-sm text-slate-700"><span className="block">Repayment amount</span>
                <input type="number" min="0.01" max={loan.computed_balance} step="0.01" value={paymentValue}
                  onChange={(event) => setPaymentDraft({ loanId: loan.id, value: event.target.value })} className={INPUT} required />
              </label>
              <button type="submit" disabled={busy || !validPayment} className={PRIMARY}>Record repayment</button>
            </form>}
          </section>
          <section className={CARD}>
            <h3 className="mb-3 font-semibold text-slate-950">Recorded repayments</h3>
            {loan.payments.length === 0 ? <p className="text-sm text-slate-600">No repayments recorded yet.</p> : <div className="overflow-x-auto">
              <table className="w-full text-left text-sm" aria-label="Selected loan repayments">
                <thead className="border-b text-xs text-slate-600"><tr>{['Date', 'Reference', 'Method', 'Amount', 'Recorded by'].map((label) => <th key={label} scope="col" className="px-3 py-2">{label}</th>)}</tr></thead>
                <tbody className="divide-y divide-[#E2E8E4]">{loan.payments.map((payment) => <tr key={payment.id}>
                  <td className="px-3 py-3">{formatShortDate(payment.payment_date)}</td><td className="break-all px-3 py-3">{payment.reference}</td>
                  <td className="px-3 py-3">{payment.payment_method.replace('_', ' ')}</td><td className="px-3 py-3 tabular-nums">{formatPHP(payment.amount)}</td><td className="px-3 py-3">{payment.recorded_by}</td>
                </tr>)}</tbody>
              </table>
            </div>}
          </section>
          <section className={CARD}>
            <h3 className="mb-3 font-semibold text-slate-950">Review & disbursement history</h3>
            {history.isLoading ? <LoadingSkeleton rows={2} /> : history.isError ? <ErrorState message={(history.error as Error).message} onRetry={() => history.refetch()} /> : <div className="space-y-3 text-sm">
              {history.data?.reviews.map((review) => <div key={review.id} className="border-b border-[#E2E8E4] pb-3">
                <p className="font-medium text-slate-900">{review.decision} · {review.manager_name}</p>
                <p className="text-slate-600">{formatShortDate(review.created_at)}</p>{review.remarks && <p className="mt-1 text-slate-700">{review.remarks}</p>}
              </div>)}
              {history.data?.disbursements.map((disbursement) => <div key={disbursement.id}>
                <p className="font-medium text-slate-900">Disbursed {formatPHP(disbursement.amount)}</p>
                <p className="break-words text-slate-600">{disbursement.reference} · {formatShortDate(disbursement.disbursed_at)}</p>
              </div>)}
              {history.data && history.data.reviews.length === 0 && history.data.disbursements.length === 0 && <p className="text-slate-600">No history recorded yet.</p>}
            </div>}
          </section>
        </>}
      </div>
    );
  }

  const term = search.trim().toLowerCase();
  const filtered = entries.filter((entry) => (!status || entry.status === status)
    && [entry.label, entry.key, entry.loan?.id, entry.shareholder, entry.membership].some((value) => value?.toLowerCase().includes(term)));
  filtered.sort((a, b) => {
    switch (sort) {
      case 'oldest': return a.created.localeCompare(b.created) || a.key.localeCompare(b.key);
      case 'shareholder': return a.shareholder.localeCompare(b.shareholder) || a.label.localeCompare(b.label);
      case 'loanNumber': return a.label.localeCompare(b.label, undefined, { numeric: true });
      case 'balance': return (b.loan?.computed_balance ?? 0) - (a.loan?.computed_balance ?? 0) || a.label.localeCompare(b.label);
      default: return b.created.localeCompare(a.created) || a.key.localeCompare(b.key);
    }
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const safePage = Math.min(page, totalPages);
  const visible = filtered.slice((safePage - 1) * perPage, safePage * perPage);
  return <section className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-semibold text-slate-950">Loan Management</h2>
      <div className="flex flex-wrap gap-2">
        <input type="search" aria-label="Search loans" placeholder="Search shareholder, loan or application ID…" value={search}
          onChange={(event) => { setSearch(event.target.value); setPage(1); }} className={INPUT} />
        <select aria-label="Filter loan status" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} className={INPUT}>
          <option value="">All statuses</option>{Object.entries(STATUSES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select aria-label="Sort loans" value={sort} onChange={(event) => { setSort(event.target.value as keyof typeof SORTS); setPage(1); }} className={INPUT}>
          {Object.entries(SORTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        {(search || status) && <button type="button" onClick={() => { setSearch(''); setStatus(''); setPage(1); }} className={INPUT}>Clear</button>}
      </div>
    </div>
    {filtered.length === 0 ? <EmptyState title="No matching loans" description="Applications and loan accounts appear here. Adjust your search or status filter to view other records." /> : <div className="overflow-hidden rounded-xl border border-[#E2E8E4] bg-white">
      <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm" aria-label="Loan management list">
        <thead className="border-b bg-[#F7F9F8] text-xs text-slate-600"><tr>
          {['Loan / Application ID', 'Shareholder', 'Status', 'Principal / Requested', 'Balance', 'Created'].map((label) => <th key={label} scope="col" className="px-4 py-3">{label}</th>)}
        </tr></thead>
        <tbody className="divide-y divide-[#E2E8E4]">{visible.map((entry) => <tr key={entry.key} onClick={() => openDetails(entry)} className="cursor-pointer hover:bg-emerald-50">
          <th scope="row" className="px-4 py-3 font-mono font-medium"><button type="button" onClick={(event) => { event.stopPropagation(); openDetails(entry); }} className="rounded text-[#15803D] underline-offset-4 hover:underline focus-visible:underline">{entry.label}</button>
            {!entry.loan && <span className="mt-1 block font-sans text-xs font-normal text-slate-600">Application</span>}
          </th>
          <td className="px-4 py-3">{entry.shareholder}<span className="block text-xs text-slate-600">{entry.membership}</span></td>
          <td className="px-4 py-3"><EntryStatus status={entry.status} /></td><td className="px-4 py-3 tabular-nums">{formatPHP(entry.amount)}</td>
          <td className="px-4 py-3 tabular-nums">{entry.loan ? formatPHP(entry.loan.computed_balance) : '—'}</td><td className="px-4 py-3">{formatShortDate(entry.created)}</td>
        </tr>)}</tbody>
      </table></div>
      <PaginationBar page={safePage} perPage={perPage} total={filtered.length} totalPages={totalPages} itemCount={visible.length} pageSizes={[5, 10, 25]}
        onPageChange={setPage} onPerPageChange={(next) => { setPerPage(next); setPage(1); }} />
    </div>}
  </section>;
}
