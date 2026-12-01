import { useQuery } from '@tanstack/react-query';
import { ErrorState, LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';
import { apiRequest } from '../../lib/api';
import { formatDateTime, formatInterestRate, formatPHP, formatShortDate } from '../../lib/productAssets';
import { useAppStore } from '../../stores/app-store';
import type { Loan } from '../../types/domain';

type AccountLoan = Pick<Loan, 'id' | 'loan_number' | 'principal' | 'interest_rate' | 'status'
  | 'created_at' | 'disbursed_at' | 'completed_at' | 'computed_balance'>;

const CARD = 'rounded-xl border border-slate-200 bg-white p-5';

const STATUS_LABELS: Record<Loan['status'], string> = {
  approved: 'Pending Disbursement',
  disbursed: 'Disbursed',
  active: 'Active',
  overdue: 'Overdue',
  fully_paid: 'Fully Paid',
};

export function ShareholderLoanRecords({ shareholderId }: { shareholderId: string }) {
  const user = useAppStore((state) => state.session?.user);
  const navigate = useAppStore((state) => state.navigateToWorkspace);
  const canOpenAccount = user?.role === 'admin' || user?.role === 'manager';
  const query = useQuery({
    queryKey: ['shareholder-loan-records', user?.id, shareholderId],
    queryFn: async ({ signal }) => (await apiRequest<AccountLoan[]>(
      '/shareholders/' + encodeURIComponent(shareholderId) + '/loans', { signal },
    )).data,
    refetchOnMount: 'always',
  });

  if (query.isLoading) return <LoadingSkeleton rows={3} />;
  if (query.isError) return <ErrorState message={query.error.message} onRetry={() => query.refetch()} />;

  const loans = query.data ?? [];
  const active = loans.filter((loan) => loan.status !== 'fully_paid');
  const history = loans.filter((loan) => loan.status === 'fully_paid')
    .sort((a, b) => (b.completed_at ?? b.created_at).localeCompare(a.completed_at ?? a.created_at));

  function loanTable(records: AccountLoan[], title: string, paid: boolean) {
    return (
      <div className="mt-3 overflow-x-auto">
        <table className="w-full whitespace-nowrap text-left text-sm" aria-label={title}>
          <thead className="border-b bg-slate-50 text-slate-600">
            <tr>
              {['Loan ID', 'Status', 'Principal', 'Fixed rate', paid ? 'Completed' : 'Balance'].map((label) => (
                <th key={label} scope="col" className="px-3 py-2 font-semibold">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {records.map((loan) => (
              <tr key={loan.id}>
                <th scope="row" className="px-3 py-3 font-mono font-medium">
                  {canOpenAccount ? (
                    <button type="button" className="text-emerald-700 hover:underline focus-visible:underline"
                      onClick={() => navigate('loans', undefined, { loanNumber: loan.loan_number })}>
                      {loan.loan_number}
                    </button>
                  ) : loan.loan_number}
                </th>
                <td className="px-3 py-3">
                  <StatusLabel tone={loan.status === 'overdue' ? 'red' : loan.status === 'approved' ? 'amber' : 'green'}
                    label={STATUS_LABELS[loan.status]} />
                </td>
                <td className="px-3 py-3 tabular-nums">{formatPHP(loan.principal)}</td>
                <td className="px-3 py-3 tabular-nums">{formatInterestRate(loan.interest_rate)}</td>
                <td className="px-3 py-3 tabular-nums">{paid ? formatShortDate(loan.completed_at) : formatPHP(loan.computed_balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <>
      <section className={CARD}>
        <h3 className="font-semibold text-slate-950">Active loans</h3>
        {active.length ? loanTable(active, 'Active loans', false) : <p className="mt-3 text-sm text-slate-600">No active loans.</p>}
      </section>
      <section className={CARD}>
        <h3 className="font-semibold text-slate-950">Loan history</h3>
        {history.length ? loanTable(history, 'Loan history', true) : <p className="mt-3 text-sm text-slate-600">No completed loans.</p>}
      </section>
    </>
  );
}

interface AccountActivity {
  id: string;
  created_at: string;
  action: string;
  actor_name: string | null;
  source: 'audit' | 'access';
}

export function ShareholderAccountActivity({ shareholderId }: { shareholderId: string }) {
  const viewer = useAppStore((state) => state.session?.user);
  const query = useQuery({
    queryKey: ['shareholder-account-activity', viewer?.id, shareholderId],
    enabled: viewer?.role === 'admin',
    queryFn: async ({ signal }) => (await apiRequest<AccountActivity[]>(
      '/shareholders/' + encodeURIComponent(shareholderId) + '/activity', { signal },
    )).data,
    refetchOnMount: 'always',
  });

  if (viewer?.role !== 'admin') return null;

  return (
    <section className={CARD}>
      <h3 className="font-semibold text-slate-950">Account activity</h3>
      <div className="mt-3">
        {query.isLoading ? <LoadingSkeleton rows={3} /> : query.isError ? (
          <ErrorState message={query.error.message} onRetry={() => query.refetch()} />
        ) : query.data?.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm" aria-label="Account activity">
              <thead className="border-b bg-slate-50 text-slate-600">
                <tr>{['Date and time', 'Activity', 'Performed by', 'Type'].map((label) => (
                  <th key={label} scope="col" className="px-3 py-2 font-semibold">{label}</th>
                ))}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {query.data.map((entry) => (
                  <tr key={entry.source + ':' + entry.id}>
                    <td className="whitespace-nowrap px-3 py-3">{formatDateTime(entry.created_at)}</td>
                    <td className="px-3 py-3">{entry.action.replaceAll('.', ' · ').replaceAll('_', ' ')}</td>
                    <td className="px-3 py-3">{entry.actor_name || '—'}</td>
                    <td className="px-3 py-3">{entry.source === 'access' ? 'Access' : 'Audit'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="text-sm text-slate-600">No account activity recorded.</p>}
      </div>
    </section>
  );
}
