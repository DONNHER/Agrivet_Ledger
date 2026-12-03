import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest, ApiError } from '../../lib/api';
import { formatPHP } from '../../lib/productAssets';
import { LoanInterestView } from './LoanInterestView';
import { LoanManagement } from './LoanManagement';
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
import { ErrorState, LoadingSkeleton } from '../../components/ui/StateViews';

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
  | { kind: 'payment'; loan: Loan; amount: number };

export function LoansView() {
  const queryClient = useQueryClient();
  const session = useAppStore((state) => state.session);
  const workspaceFocus = useAppStore((state) => state.workspaceFocus);
  const clearWorkspaceFocus = useAppStore((state) => state.clearWorkspaceFocus);
  const loanTab = useAppStore((state) => state.subTabs.loans);
  const user = session?.user;
  const role = user?.role;
  const isManager = role === 'admin' || role === 'manager';

  const [applicationOpen, setApplicationOpen] = useState(false);
  const [memberSection, setMemberSection] = useState<MemberLoanSection>('accounts');
  const setFeedback = (next: { tone: 'green' | 'amber' | 'red'; text: string } | null) => {
    if (next) toast.feedback(next.tone, next.text);
  };
  const [pendingConfirm, setPendingConfirm] = useState<PendingLoanConfirm | null>(null);

  useEffect(() => {
    if (role !== 'shareholder' || workspaceFocus?.workspace !== 'loans') return;
    setApplicationOpen(false);
    setMemberSection(loanTab === 'applications' ? 'applications' : 'accounts');
    clearWorkspaceFocus();
  }, [workspaceFocus, clearWorkspaceFocus, loanTab, role]);

  const dashboardQuery = useQuery({
    queryKey: ['loans-dashboard', user?.id],
    refetchInterval: 60_000,
    queryFn: async ({ signal }) =>
      (await apiRequest<ShareholderLoansDashboard | ManagerLoansDashboard>('/loans/dashboard', { signal })).data,
  });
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
      queryClient.invalidateQueries({ queryKey: ['loan-history'] });
      queryClient.invalidateQueries({ queryKey: ['loans-eligibility'] });
      queryClient.invalidateQueries({ queryKey: ['reports-overview'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      if (err instanceof ApiError && err.status === 409) void dashboardQuery.refetch();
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
      queryClient.invalidateQueries({ queryKey: ['loan-history'] });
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
      queryClient.invalidateQueries({ queryKey: ['loan-history'] });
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
      queryClient.invalidateQueries({ queryKey: ['loan-history'] });
      queryClient.invalidateQueries({ queryKey: ['loans-eligibility'] });
    },
    onError: (err) => {
      setPendingConfirm(null);
      setFeedback({ tone: 'red', text: err instanceof ApiError ? err.message : 'Payment failed.' });
    },
  });

  if (role === 'admin' && loanTab === 'interest') return <LoanInterestView />;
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
                { label: 'Balance before payment', value: formatPHP(pendingConfirm.loan.computed_balance) },
                { label: 'Estimated balance after payment', value: formatPHP(Math.max(0, pendingConfirm.loan.computed_balance - pendingConfirm.amount)) },
              ],
              confirmLabel: 'Confirm Payment',
              tone: 'green',
            };

        }
      })()
    : null;

  const isConfirmPending =
    reviewAppMutation.isPending ||
    disburseMutation.isPending ||
    paymentMutation.isPending;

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
      {isManager && (
        <LoanManagement
          applications={data.applications}
          loans={data.loans}
          busy={isConfirmPending}
          onReview={(app, decision) => setPendingConfirm({ kind: 'review', app, decision })}
          onDisburse={(loan) => setPendingConfirm({ kind: 'disburse', loan })}
          onRepay={(loan, amount) => setPendingConfirm({ kind: 'payment', loan, amount })}
        />
      )}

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
