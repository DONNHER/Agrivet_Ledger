import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { EmptyState, ErrorState, LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';
import { apiRequest } from '../../lib/api';
import { formatDateTime, formatPHP } from '../../lib/productAssets';
import { canAccessWorkspace, getDefaultWorkspaceForRole, useAppStore } from '../../stores/app-store';
import type { AuthSession, ReturnApprovalRequest } from '../../types/domain';
import { notificationKinds, type Notice } from './notice';

export function NotificationDetailView({ session, offline }: { session: AuthSession; offline: boolean }) {
  const { workspaceFocus, navigateToWorkspace, setActiveWorkspace, clearWorkspaceFocus } = useAppStore();
  const id = workspaceFocus?.notificationId;
  const role = session.user.role;
  const noticeQuery = useQuery({
    queryKey: ['notification-detail', session.user.id, id],
    enabled: Boolean(id) && !offline,
    queryFn: async ({ signal }) => (await apiRequest<Notice>('/notifications/' + encodeURIComponent(id!), { signal })).data,
  });
  const notice = noticeQuery.data;
  const approvalId = notice?.target?.type === 'return_approval' && canAccessWorkspace(role, 'pos')
    ? notice.target.id
    : undefined;
  const approvalQuery = useQuery({
    queryKey: ['return-approval-detail', session.user.id, approvalId],
    enabled: Boolean(approvalId) && !offline,
    staleTime: 0,
    queryFn: async ({ signal }) => (
      await apiRequest<ReturnApprovalRequest>('/pos/returns/approvals/' + encodeURIComponent(approvalId!), { signal })
    ).data,
  });
  const approval = approvalQuery.data;
  const canContinue = role === 'cashier' && approval?.requested_by === session.user.id &&
    approval.status === 'approved' && !approval.consumed_at && !approvalQuery.isError;

  function goBack() {
    setActiveWorkspace(workspaceFocus?.previousWorkspace ?? getDefaultWorkspaceForRole(role));
    clearWorkspaceFocus();
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <button type="button" onClick={goBack}
        className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-emerald-900 hover:bg-emerald-50">
        <ArrowLeft aria-hidden="true" className="h-4 w-4" />
        Back to previous page
      </button>
      {notice ? (
        <article className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
          <header>
            <p className="text-xs font-medium text-slate-600">{notificationKinds[notice.kind]} · {formatDateTime(notice.created_at)}</p>
            <h2 className="mt-2 break-words text-xl font-semibold text-slate-950">{notice.title}</h2>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{notice.message}</p>
          </header>
          {approvalQuery.isLoading && <LoadingSkeleton rows={3} />}
          {approvalQuery.isError && <ErrorState message={approvalQuery.error.message} onRetry={() => void approvalQuery.refetch()} />}
          {approval && (
            <section aria-label="Return request" className="space-y-4 border-t border-slate-200 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold text-slate-950">Return request</h3>
                <StatusLabel
                  tone={approval.status === 'approved' ? 'green' : approval.status === 'rejected' ? 'red' : 'neutral'}
                  label={approval.consumed_at ? 'Refund completed' : approval.status}
                />
              </div>
              <dl className="grid gap-3 text-sm sm:grid-cols-2">
                <div><dt className="text-slate-600">Sale number</dt><dd className="font-mono">{approval.sale_number}</dd></div>
                <div><dt className="text-slate-600">Refund amount</dt><dd>{formatPHP(approval.refund_total)}</dd></div>
                <div><dt className="text-slate-600">Requested by</dt><dd>{approval.requested_by_name}</dd></div>
                <div><dt className="text-slate-600">Reason</dt><dd className="break-words">{approval.rejection_reason || approval.reason}</dd></div>
              </dl>
              <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 text-sm">
                {approval.items.map((item) => (
                  <li key={item.sale_item_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <span>{item.product_name}</span>
                    <span className="text-slate-600">{item.quantity} {item.unit_name}</span>
                  </li>
                ))}
              </ul>
              <button type="button" disabled={offline || approvalQuery.isError}
                onClick={() => navigateToWorkspace('pos', 'sales', {
                  query: approval.sale_number,
                  status: '',
                  ...(canContinue ? { returnApprovalId: approval.id } : {}),
                })}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-700 px-3 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
                {canContinue ? 'Continue refund' : 'View sale'}
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </button>
            </section>
          )}
        </article>
      ) : noticeQuery.isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : noticeQuery.isError ? (
        <ErrorState message={noticeQuery.error.message} onRetry={() => void noticeQuery.refetch()} />
      ) : (
        <EmptyState title="Notification unavailable" description="Open the notification inbox to select an alert." />
      )}
    </div>
  );
}
