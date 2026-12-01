import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ErrorState, LoadingSkeleton } from '../../components/ui/StateViews';
import { apiRequest } from '../../lib/api';
import { formatDateTime, formatInterestRate } from '../../lib/productAssets';
import { useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';

interface InterestPolicy {
  fixed_rate: number;
  history: Array<{
    id: string;
    previous_rate: number;
    fixed_rate: number;
    changed_by: string;
    effective_at: string;
  }>;
}

export function LoanInterestView() {
  const session = useAppStore((state) => state.session);
  const canPublish = session?.user.role === 'admin' && !session.impersonated_by;
  const queryClient = useQueryClient();
  const queryKey = ['loan-interest-policy', session?.user.id];
  const [draft, setDraft] = useState<string>();
  const policy = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await apiRequest<InterestPolicy>('/loans/interest-policy', { signal })).data,
  });
  const publish = useMutation({
    mutationFn: async (rate: number) => apiRequest<InterestPolicy>('/loans/interest-policy', {
      method: 'PATCH',
      body: JSON.stringify({ fixed_rate: rate }),
    }),
    onSuccess: ({ data }) => {
      queryClient.setQueryData(queryKey, data);
      void queryClient.invalidateQueries({ queryKey: ['loans-dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
      setDraft(undefined);
      toast.feedback('green', 'Fixed interest rate published.');
    },
    onError: (error) => toast.feedback('red', error.message),
  });

  if (policy.isLoading) return <LoadingSkeleton rows={3} />;
  if (!policy.data) return <ErrorState message={policy.error?.message || 'The rate is unavailable.'} onRetry={() => policy.refetch()} />;

  const { fixed_rate, history } = policy.data;
  const percent = draft ?? String(Number((fixed_rate * 100).toFixed(2)));
  const rate = Number(percent) / 100;
  const canSave = percent.trim() !== '' && Number.isFinite(rate) && rate >= 0 && rate <= 0.5
    && Math.abs(rate - fixed_rate) > 0.0000001;

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-lg font-semibold text-slate-950">Interest Rates</h2>
        <p className="mt-3 text-sm text-slate-600">Advertised fixed rate for the full loan term</p>
        <p className="mt-1 font-mono text-3xl font-bold text-emerald-800">{formatInterestRate(fixed_rate)}</p>
        <p className="mt-3 text-sm text-slate-700">Rate changes apply to applications submitted after publication. Existing applications and loans keep their locked rate.</p>
        {canPublish && (
          <form className="mt-5 flex flex-wrap items-end gap-3 border-t border-slate-200 pt-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (canSave && !publish.isPending) publish.mutate(rate);
            }}>
            <label className="grid gap-1 text-sm font-medium text-slate-800">
              New fixed rate (%)
              <input type="number" min="0" max="50" step="0.01" required value={percent}
                onChange={(event) => setDraft(event.target.value)}
                className="w-40 rounded-lg border border-slate-300 px-3 py-2" />
            </label>
            <button type="submit" disabled={!canSave || publish.isPending}
              className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {publish.isPending ? 'Publishing…' : 'Publish rate'}
            </button>
          </form>
        )}
      </section>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <h3 className="p-5 font-semibold text-slate-950">Rate change history</h3>
        {history.length === 0 ? <p className="px-5 pb-5 text-sm text-slate-600">No rate changes recorded.</p> : (
          <div className="overflow-x-auto">
            <table aria-label="Rate change history" className="w-full whitespace-nowrap text-left text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>{['Effective date', 'Previous rate', 'New rate', 'Published by'].map((label) =>
                  <th key={label} scope="col" className="px-5 py-3">{label}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {history.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-5 py-3">{formatDateTime(entry.effective_at)}</td>
                    <td className="px-5 py-3">{formatInterestRate(entry.previous_rate)}</td>
                    <td className="px-5 py-3">{formatInterestRate(entry.fixed_rate)}</td>
                    <td className="px-5 py-3">{entry.changed_by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
