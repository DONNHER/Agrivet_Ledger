import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { formatPHP, formatShortDate } from '../../lib/productAssets';
import { LoanApplicationForm, type LoanApplicationDraft } from './LoanApplicationForm';
import { MemberLoansOverview, type MemberLoanSection } from './MemberLoansOverview';
import { useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';
import type {
  Loan,
  LoanApplication,
  LoanEligibilityEvaluation,
  LoanSettings,
} from '../../types/domain';
import { ConfirmDialog, type ConfirmDetailRow } from '../../components/ui/ConfirmDialog';
import { PaginationBar } from '../../components/ui/PaginationBar';
import { EmptyState, ErrorState, LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';

interface ShareholderLoansDashboard {
  mode: 'shareholder';
  evaluation: LoanEligibilityEvaluation;
  loans: Loan[];
  applications: LoanApplication[];
  loanSettings: LoanSettings;
}

interface ManagerLoansDashboard {
  mode: 'manager';
  applications: LoanApplication[];
  loans: Loan[];
  loanSettings: LoanSettings;
}

type PendingLoanConfirm =
  | { kind: 'review'; app: LoanApplication; decision: 'approved' | 'rejected' }
  | { kind: 'disburse'; loan: Loan }
  | { kind: 'payment'; loan: Loan; amount: number }
  | { kind: 'overdue'; loan: Loan };

const LOAN_STATUSES: Record<Loan['status'], string> = {
  approved: 'Pending Disbursement',
  disbursed: 'Disbursed',
  active: 'Active',
  overdue: 'Overdue',
  fully_paid: 'Fully Paid',
};

const LOAN_SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  shareholder: 'Shareholder A–Z',
  loanNumber: 'Loan ID A–Z',
  balance: 'Highest balance',
};

type LoanSort = keyof typeof LOAN_SORTS;

function compareLoans(a: Loan, b: Loan, sort: LoanSort): number {
  switch (sort) {
    case 'oldest': return a.created_at.localeCompare(b.created_at);
    case 'shareholder': return (a.shareholder_name ?? '').localeCompare(b.shareholder_name ?? '');
    case 'loanNumber': return a.loan_number.localeCompare(b.loan_number, undefined, { numeric: true });
    case 'balance': return b.computed_balance - a.computed_balance;
    default: return b.created_at.localeCompare(a.created_at);
  }
}

function LoanStatus({ status }: { status: Loan['status'] }) {
  const tone = status === 'overdue' ? 'red' : status === 'fully_paid' || status === 'active' ? 'green' : 'amber';
  return <StatusLabel tone={tone} label={LOAN_STATUSES[status]} />;
}

export function LoansView() {
  const queryClient = useQueryClient();
  const session = useAppStore((state) => state.session);
  const workspaceFocus = useAppStore((state) => state.workspaceFocus);
  const clearWorkspaceFocus = useAppStore((state) => state.clearWorkspaceFocus);
  const loanTab = useAppStore((state) => state.subTabs.loans);
  const navigateToWorkspace = useAppStore((state) => state.navigateToWorkspace);
  const user = session?.user;
  const role = user?.role;
  const isManager = role === 'admin' || role === 'manager';

  const [applicationOpen, setApplicationOpen] = useState(false);
  const [memberSection, setMemberSection] = useState<MemberLoanSection>('accounts');
  const [paymentAmountByLoan, setPaymentAmountByLoan] = useState<Record<string, string>>({});
  const [appsPage, setAppsPage] = useState(1);
  const [appsPerPage, setAppsPerPage] = useState(10);
  const [focusedApplicationId, setFocusedApplicationId] = useState<string>();
  const [loansPage, setLoansPage] = useState(1);
  const [loansPerPage, setLoansPerPage] = useState(5);
  const [loanSearch, setLoanSearch] = useState('');
  const [loanStatusFilter, setLoanStatusFilter] = useState('');
  const [loanSort, setLoanSort] = useState<LoanSort>('newest');
  const setFeedback = (next: { tone: 'green' | 'amber' | 'red'; text: string } | null) => {
    if (next) toast.feedback(next.tone, next.text);
  };
  const [pendingConfirm, setPendingConfirm] = useState<PendingLoanConfirm | null>(null);

  useEffect(() => {
    if (workspaceFocus?.workspace !== 'loans') return;
    setLoanSearch(workspaceFocus.loanNumber ?? workspaceFocus.query ?? '');
    setLoanStatusFilter(workspaceFocus.status === 'pending_disbursement' ? 'approved' : workspaceFocus.status ?? '');
    setFocusedApplicationId(workspaceFocus.loanApplicationId);
    if (role === 'shareholder') {
      setApplicationOpen(false);
      setMemberSection(loanTab === 'applications' ? 'applications' : 'accounts');
    }
    setLoansPage(1);
    clearWorkspaceFocus();
  }, [workspaceFocus, clearWorkspaceFocus, loanTab, role]);

  const dashboardQuery = useQuery({
    queryKey: ['loans-dashboard', user?.id],
    queryFn: async () =>
      (await apiRequest<ShareholderLoansDashboard | ManagerLoansDashboard>('/loans/dashboard')).data,
  });
  const applications = dashboardQuery.data?.applications;
  useEffect(() => {
    if (!focusedApplicationId) return;
    const index = applications?.findIndex((entry) => entry.id === focusedApplicationId) ?? -1;
    if (index >= 0) setAppsPage(Math.floor(index / appsPerPage) + 1);
  }, [focusedApplicationId, applications, appsPerPage]);

  const applyMutation = useMutation({
    mutationFn: async (params: LoanApplicationDraft) =>
      apiRequest('/loans/applications', {
        method: 'POST',
        body: JSON.stringify(params),
      }),
    onSuccess: (res) => {
      setPendingConfirm(null);
      setApplicationOpen(false);
      setMemberSection('applications');
      setFeedback({ tone: 'green', text: res.message });
      queryClient.invalidateQueries({ queryKey: ['loans-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['loans-eligibility'] });
      queryClient.invalidateQueries({ queryKey: ['reports-overview'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      setFeedback({ tone: 'red', text: err instanceof ApiError ? err.message : 'Loan request failed.' });
    },
  });

  const reviewAppMutation = useMutation({
    mutationFn: async (params: { appId: string; decision: 'approved' | 'rejected' }) =>
      apiRequest(`/loans/applications/${params.appId}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision: params.decision }),
      }),
    onSuccess: (res) => {
      setPendingConfirm(null);
      setFeedback({ tone: 'green', text: res.message });
      queryClient.invalidateQueries({ queryKey: ['loans-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['loans-eligibility'] });
      queryClient.invalidateQueries({ queryKey: ['reports-overview'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      setFeedback({ tone: 'red', text: err instanceof ApiError ? err.message : 'Review failed.' });
    },
  });

  const disburseMutation = useMutation({
    mutationFn: async (loanId: string) =>
      apiRequest(`/loans/${loanId}/disburse`, { method: 'POST' }),
    onSuccess: (res) => {
      setPendingConfirm(null);
      setFeedback({ tone: 'green', text: res.message });
      queryClient.invalidateQueries({ queryKey: ['loans-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['loans-eligibility'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      setFeedback({ tone: 'red', text: err instanceof ApiError ? err.message : 'Disbursement failed.' });
    },
  });

  const paymentMutation = useMutation({
    mutationFn: async (params: { loanId: string; amount: number }) =>
      apiRequest(`/loans/${params.loanId}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          amount: params.amount,
          payment_method: 'cash',
          reference: `LPAY-${Date.now().toString().slice(-6)}`,
        }),
      }),
    onSuccess: (res) => {
      setPendingConfirm(null);
      setFeedback({ tone: 'green', text: res.message });
      queryClient.invalidateQueries({ queryKey: ['loans-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['loans-eligibility'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      setFeedback({ tone: 'red', text: err instanceof ApiError ? err.message : 'Payment failed.' });
    },
  });

  const overdueMutation = useMutation({
    mutationFn: async (loanId: string) =>
      apiRequest(`/loans/${loanId}/simulate-overdue`, { method: 'POST' }),
    onSuccess: (res) => {
      setPendingConfirm(null);
      setFeedback({ tone: 'amber', text: res.message });
      queryClient.invalidateQueries({ queryKey: ['loans-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['loans-eligibility'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      setFeedback({ tone: 'red', text: err instanceof ApiError ? err.message : 'Action failed.' });
    },
  });

  if (dashboardQuery.isLoading) return <LoadingSkeleton rows={6} />;
  if (dashboardQuery.isError) {
    return (
      <ErrorState
        message={(dashboardQuery.error as Error).message}
        onRetry={() => dashboardQuery.refetch()}
      />
    );
  }

  const data = dashboardQuery.data!;
  const isShareholder = data.mode === 'shareholder';
  const search = loanSearch.trim().toLowerCase();
  const filteredLoans = data.loans.filter((loan) =>
    (!loanStatusFilter || loan.status === loanStatusFilter) &&
    [loan.loan_number, loan.id, loan.shareholder_name, loan.membership_number]
      .some((value) => value?.toLowerCase().includes(search))
  ).sort((a, b) => compareLoans(a, b, loanSort) || a.loan_number.localeCompare(b.loan_number));
  const totalLoanPages = Math.max(1, Math.ceil(filteredLoans.length / loansPerPage));
  const safeLoansPage = Math.min(loansPage, totalLoanPages);
  const pagedLoans = filteredLoans.slice((safeLoansPage - 1) * loansPerPage, safeLoansPage * loansPerPage);

  function handleConfirmTransaction() {
    if (!pendingConfirm) return;
    switch (pendingConfirm.kind) {
      case 'review':
        reviewAppMutation.mutate({
          appId: pendingConfirm.app.id,
          decision: pendingConfirm.decision,
        });
        break;
      case 'disburse':
        disburseMutation.mutate(pendingConfirm.loan.id);
        break;
      case 'payment':
        paymentMutation.mutate({
          loanId: pendingConfirm.loan.id,
          amount: pendingConfirm.amount,
        });
        break;
      case 'overdue':
        overdueMutation.mutate(pendingConfirm.loan.id);
        break;
    }
  }

  const confirmConfig: {
    title: string;
    description: string;
    details: ConfirmDetailRow[];
    confirmLabel: string;
    tone: 'green' | 'amber' | 'red';
  } | null = pendingConfirm
    ? (() => {
        switch (pendingConfirm.kind) {
          case 'review':
            return {
              title:
                pendingConfirm.decision === 'approved'
                  ? 'Confirm Loan Approval'
                  : 'Confirm Loan Rejection',
              description:
                pendingConfirm.decision === 'approved'
                  ? 'Approving creates an approved loan account ready for transactional disbursement.'
                  : 'Rejecting closes this loan application and restores the member’s available credit.',
              details: [
                {
                  label: 'Member',
                  value: `${pendingConfirm.app.shareholder_name || 'Member'} (${pendingConfirm.app.membership_number || ''})`,
                },
                { label: 'Requested Amount', value: formatPHP(pendingConfirm.app.requested_amount) },
                { label: 'Term', value: `${pendingConfirm.app.term_months} months` },
              ],
              confirmLabel:
                pendingConfirm.decision === 'approved' ? 'Confirm Approval' : 'Confirm Rejection',
              tone: pendingConfirm.decision === 'approved' ? 'green' : 'red',
            };
          case 'disburse':
            return {
              title: 'Confirm Loan Disbursement',
              description:
                'Disbursing activates the loan account and generates the monthly installment schedule.',
              details: [
                { label: 'Loan Account', value: pendingConfirm.loan.loan_number },
                { label: 'Member', value: pendingConfirm.loan.shareholder_name || 'Member' },
                { label: 'Principal', value: formatPHP(pendingConfirm.loan.principal) },
                { label: 'Term', value: `${pendingConfirm.loan.term_months} months` },
              ],
              confirmLabel: 'Confirm Disbursement',
              tone: 'green',
            };
          case 'payment':
            return {
              title: 'Confirm Loan Payment Allocation',
              description:
                'Record this loan repayment and allocate it across fees, interest, and principal.',
              details: [
                { label: 'Loan Account', value: pendingConfirm.loan.loan_number },
                { label: 'Member', value: pendingConfirm.loan.shareholder_name || 'Member' },
                { label: 'Payment Amount', value: formatPHP(pendingConfirm.amount) },
                { label: 'Remaining Balance', value: formatPHP(pendingConfirm.loan.computed_balance) },
              ],
              confirmLabel: 'Confirm Payment',
              tone: 'green',
            };
          case 'overdue':
            return {
              title: 'Confirm Overdue Installment',
              description:
                'Marking the next installment overdue will suspend the member’s loan withdrawal privileges until settled.',
              details: [
                { label: 'Loan Account', value: pendingConfirm.loan.loan_number },
                { label: 'Member', value: pendingConfirm.loan.shareholder_name || 'Member' },
              ],
              confirmLabel: 'Mark Overdue',
              tone: 'amber',
            };
        }
      })()
    : null;

  const isConfirmPending =
    reviewAppMutation.isPending ||
    disburseMutation.isPending ||
    paymentMutation.isPending ||
    overdueMutation.isPending;

  function renderInstallmentTable(loan: Loan) {
    if (loan.installments.length === 0) return null;
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-[#475569]">
            <tr>
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Due Date</th>
              <th className="px-3 py-2 text-right">Principal</th>
              <th className="px-3 py-2 text-right">Interest</th>
              <th className="px-3 py-2 text-right">Amount Due</th>
              <th className="px-3 py-2 text-right">Paid</th>
              <th className="px-3 py-2 text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8E4]">
            {loan.installments.map((inst) => (
              <tr key={inst.id}>
                <td className="px-3 py-2 font-mono">{inst.installment_number}</td>
                <td className="px-3 py-2 font-mono tabular-nums">
                  {formatShortDate(inst.due_date)}
                </td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">
                  {formatPHP(inst.principal_due)}
                </td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">
                  {formatPHP(inst.interest_due)}
                </td>
                <td className="px-3 py-2 text-right font-mono font-medium tabular-nums">
                  {formatPHP(inst.amount_due)}
                </td>
                <td className="px-3 py-2 text-right font-mono tabular-nums">
                  {formatPHP(inst.amount_paid)}
                </td>
                <td className="px-3 py-2 text-right">
                  <StatusLabel
                    tone={
                      inst.status === 'paid'
                        ? 'green'
                        : inst.status === 'overdue'
                        ? 'red'
                        : 'amber'
                    }
                    label={inst.status}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* SHAREHOLDER MAIN LOANS OVERVIEW PAGE */}
      {isShareholder && applicationOpen && data.evaluation.eligible ? (
        <LoanApplicationForm
          availableCredit={data.evaluation.available_credit}
          interestRate={data.loanSettings.interest_rate}
          isPending={applyMutation.isPending}
          onCancel={() => setApplicationOpen(false)}
          onSubmit={(draft) => applyMutation.mutate(draft)}
        />
      ) : isShareholder ? (
        <MemberLoansOverview
          evaluation={data.evaluation}
          loans={data.loans}
          applications={data.applications}
          section={memberSection}
          onSectionChange={setMemberSection}
          onApply={() => {
            setFeedback(null);
            setApplicationOpen(true);
          }}
        />
      ) : null}

      {/* MANAGER / ADMIN PORTFOLIO VIEW */}
      {isManager && loanTab === 'applications' ? (
          <section className="rounded-xl border border-[#E2E8E4] bg-white">
            <div className="border-b border-[#E2E8E4] px-5 py-4">
              <h2 className="font-display text-base font-semibold text-[#0F172A]">
                Loan Applications Queue ({data.applications.length})
              </h2>
              <p className="text-xs text-[#64748B]">
                Review submitted shareholder loan applications before transactional disbursement
              </p>
            </div>
            {data.applications.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title="No loan applications"
                  description="Shareholder loan applications will appear here for underwriting."
                />
              </div>
            ) : (
              <>
                <div className="divide-y divide-[#E2E8E4]">
                  {data.applications
                    .slice((appsPage - 1) * appsPerPage, appsPage * appsPerPage)
                    .map((app) => (
                  <div
                    key={app.id}
                    className={`flex flex-wrap items-center justify-between gap-4 px-5 py-4 ${app.id === focusedApplicationId ? 'bg-emerald-50' : ''}`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-sm text-[#0F172A]">
                          {app.shareholder_name || 'Member'} ({app.membership_number})
                        </span>
                        <StatusLabel
                          tone={
                            app.status === 'approved'
                              ? 'green'
                              : app.status === 'rejected'
                              ? 'red'
                              : 'amber'
                          }
                          label={app.status}
                        />
                      </div>
                      <div className="mt-1 text-xs text-[#64748B]">
                        {app.purpose} · {app.term_months} months
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-sm font-bold text-[#0F172A] tabular-nums">
                        {formatPHP(app.requested_amount)}
                      </span>
                      {app.status === 'submitted' || app.status === 'under_review' ? (
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setPendingConfirm({ kind: 'review', app, decision: 'approved' })
                            }
                            className="rounded-lg bg-[#15803D] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#166534]"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingConfirm({ kind: 'review', app, decision: 'rejected' })
                            }
                            className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-[#DC2626] hover:bg-red-50"
                          >
                            Reject
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
              <PaginationBar
                page={appsPage}
                perPage={appsPerPage}
                total={data.applications.length}
                totalPages={Math.max(1, Math.ceil(data.applications.length / appsPerPage))}
                itemCount={data.applications.slice((appsPage - 1) * appsPerPage, appsPage * appsPerPage).length}
                onPageChange={setAppsPage}
                onPerPageChange={(next) => {
                  setAppsPerPage(next);
                  setAppsPage(1);
                }}
              />
              </>
            )}
          </section>
      ) : null}

      {isManager && loanTab !== 'applications' ? (
        <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-base font-semibold text-[#0F172A]">
            {loanTab === 'list' ? 'Loan List' : 'Accounts & Repayment Schedule'} ({filteredLoans.length}
            {filteredLoans.length !== data.loans.length ? ` of ${data.loans.length}` : ''})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              aria-label="Search loans"
              value={loanSearch}
              onChange={(e) => {
                setLoanSearch(e.target.value);
                setLoansPage(1);
              }}
              placeholder="Search shareholder or loan ID…"
              className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs focus:border-[#15803D] focus:outline-none"
            />
            <select
              aria-label="Filter loan status"
              value={loanStatusFilter}
              onChange={(e) => {
                setLoanStatusFilter(e.target.value);
                setLoansPage(1);
              }}
              className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All statuses</option>
              {Object.entries(LOAN_STATUSES).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
            </select>
            <select
              aria-label="Sort loans"
              value={loanSort}
              onChange={(e) => {
                setLoanSort(e.target.value as LoanSort);
                setLoansPage(1);
              }}
              className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
            >
              {Object.entries(LOAN_SORTS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            {loanSearch || loanStatusFilter ? (
              <button
                type="button"
                onClick={() => {
                  setLoanSearch('');
                  setLoanStatusFilter('');
                  setLoansPage(1);
                }}
                className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#475569] hover:border-[#15803D] hover:text-[#15803D]"
              >
                Clear
              </button>
            ) : null}
          </div>
        </div>

        {filteredLoans.length === 0 ? (
          <EmptyState
            title={data.loans.length === 0 ? 'No loan accounts yet' : 'No matching loan accounts'}
            description={
              data.loans.length === 0
                ? 'Approved applications appear here for disbursement and monthly installment tracking.'
                : 'Clear or adjust the loan search/status filter to view all accounts.'
            }
          />
        ) : (
          <>
            {loanTab === 'list' ? (
              <div className="overflow-x-auto rounded-xl border border-[#E2E8E4] bg-white">
                <table className="w-full whitespace-nowrap text-left text-sm" aria-label="Loan list">
                  <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-xs text-[#475569]">
                    <tr>
                      <th scope="col" className="px-4 py-3">Loan ID</th>
                      <th scope="col" className="px-4 py-3">Shareholder</th>
                      <th scope="col" className="px-4 py-3">Status</th>
                      <th scope="col" className="px-4 py-3 text-right">Principal</th>
                      <th scope="col" className="px-4 py-3 text-right">Balance</th>
                      <th scope="col" className="px-4 py-3">Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8E4]">
                    {pagedLoans.map((loan) => (
                      <tr key={loan.id}>
                        <th scope="row" className="px-4 py-3 font-mono font-medium">
                          <button
                            type="button"
                            onClick={() => navigateToWorkspace('loans', 'accounts', { loanNumber: loan.loan_number })}
                            className="text-[#15803D] underline-offset-4 hover:underline focus-visible:underline"
                          >
                            {loan.loan_number}
                          </button>
                        </th>
                        <td className="px-4 py-3">
                          {loan.shareholder_name || 'Member'}
                          {loan.membership_number && <div className="text-xs text-[#64748B]">{loan.membership_number}</div>}
                        </td>
                        <td className="px-4 py-3"><LoanStatus status={loan.status} /></td>
                        <td className="px-4 py-3 text-right tabular-nums">{formatPHP(loan.principal)}</td>
                        <td className="px-4 py-3 text-right tabular-nums">{formatPHP(loan.computed_balance)}</td>
                        <td className="px-4 py-3">{formatShortDate(loan.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : pagedLoans.map((loan) => {
              const nextDue = loan.installments.find((i) => i.status !== 'paid');
              const defaultPay = nextDue ? String(nextDue.amount_due - nextDue.amount_paid) : '';
              const inputVal = paymentAmountByLoan[loan.id] ?? defaultPay;

              return (
                <div
                  key={loan.id}
                  className="rounded-xl border border-[#E2E8E4] bg-white p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8E4] pb-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-[#0F172A]">
                          {loan.loan_number}
                        </span>
                        <LoanStatus status={loan.status} />
                      </div>
                      <div className="mt-1 text-xs text-[#64748B]">
                        {loan.shareholder_name ? `${loan.shareholder_name} · ` : ''}
                        Principal: {formatPHP(loan.principal)} · Interest:{' '}
                        {formatPHP(loan.interest_amount)} · Term: {loan.term_months} mos
                      </div>
                    </div>

                    <div className="text-right font-mono tabular-nums">
                      <div className="text-xs text-[#64748B]">Computed Ledger Balance</div>
                      <div className="text-lg font-bold text-[#0F172A]">
                        {formatPHP(loan.computed_balance)}
                      </div>
                      <div className="text-[11px] text-[#15803D]">
                        Paid: {formatPHP(loan.computed_total_paid)} /{' '}
                        {formatPHP(loan.computed_total_payable)}
                      </div>
                    </div>
                  </div>

                  {loan.status === 'approved' ? (
                    <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
                      <span className="text-xs font-medium text-[#14532D]">
                        Loan approved and awaiting transactional disbursement.
                      </span>
                      <button
                        type="button"
                        disabled={disburseMutation.isPending}
                        onClick={() => setPendingConfirm({ kind: 'disburse', loan })}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#166534]"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Disburse & Generate Schedule
                      </button>
                    </div>
                  ) : null}

                  {renderInstallmentTable(loan)}

                  {loan.status === 'active' || loan.status === 'overdue' ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8E4] pt-3">
                      {role === 'manager' && !session?.impersonated_by && (
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="number"
                            min="1"
                            step="any"
                            aria-label={`Payment amount for ${loan.loan_number}`}
                            value={inputVal}
                            onChange={(e) =>
                              setPaymentAmountByLoan((prev) => ({
                                ...prev,
                                [loan.id]: e.target.value,
                              }))
                            }
                            className="w-36 rounded-lg border border-[#CBD5E1] px-3 py-1.5 font-mono text-xs"
                          />
                          <button
                            type="button"
                            disabled={paymentMutation.isPending || !inputVal || Number(inputVal) <= 0}
                            onClick={() =>
                              setPendingConfirm({
                                kind: 'payment',
                                loan,
                                amount: Number(inputVal),
                              })
                            }
                            className="rounded-lg bg-[#15803D] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#166534] disabled:opacity-50"
                          >
                            Record repayment
                          </button>
                        </div>
                      )}

                      {loan.status === 'active' ? (
                        <button
                          type="button"
                          onClick={() => setPendingConfirm({ kind: 'overdue', loan })}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-[#92400E] hover:bg-amber-100"
                        >
                          <AlertTriangle className="h-3.5 w-3.5" />
                          Mark Next Installment Overdue
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
              <div className="overflow-hidden rounded-xl border border-[#E2E8E4]">
                <PaginationBar
                  page={safeLoansPage}
                  perPage={loansPerPage}
                  total={filteredLoans.length}
                  totalPages={totalLoanPages}
                  itemCount={pagedLoans.length}
                  pageSizes={[5, 10, 25]}
                  onPageChange={setLoansPage}
                  onPerPageChange={(next) => {
                    setLoansPerPage(next);
                    setLoansPage(1);
                  }}
                />
              </div>
            </>
          )}
        </section>
      ) : null}

      <ConfirmDialog
        open={Boolean(confirmConfig)}
        title={confirmConfig?.title || ''}
        description={confirmConfig?.description || ''}
        details={confirmConfig?.details || []}
        confirmLabel={confirmConfig?.confirmLabel}
        tone={confirmConfig?.tone}
        isPending={isConfirmPending}
        onConfirm={handleConfirmTransaction}
        onCancel={() => setPendingConfirm(null)}
      />
    </div>
  );
}
