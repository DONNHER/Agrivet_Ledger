import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Clock, KeyRound, ShieldAlert, XCircle } from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { formatPHP } from '../../lib/productAssets';
import { useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';
import type { ReturnApprovalRequest } from '../../types/domain';

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function AdminReturnApprovalPopup() {
  const queryClient = useQueryClient();
  const session = useAppStore((s) => s.session);
  const offlineMode = useAppStore((s) => s.offlineMode);
  const isAdmin = session?.user.role === 'admin';

  const [password, setPassword] = useState('');
  const [rejectMode, setRejectMode] = useState(false);
  const [rejectionReason, setRejectionReason] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);

  const pendingQuery = useQuery({
    queryKey: ['admin-pending-return-approvals'],
    enabled: Boolean(isAdmin && !offlineMode),
    refetchInterval: 3000,
    refetchIntervalInBackground: true,
    staleTime: 0,
    queryFn: async () =>
      (await apiRequest<ReturnApprovalRequest[]>('/pos/returns/approvals/pending')).data,
  });

  const pendingList = pendingQuery.data || [];
  const current = pendingList.find((r) => r.id === activeId) ?? pendingList[0] ?? null;

  // Reset form state whenever a brand-new approval request appears
  useEffect(() => {
    if (!current) {
      setActiveId(null);
      setPassword('');
      setRejectMode(false);
      setRejectionReason('');
      setErrorMsg(null);
      setMinimized(false);
      return;
    }
    if (current.id !== activeId) {
      setActiveId(current.id);
      setPassword('');
      setRejectMode(false);
      setRejectionReason('');
      setErrorMsg(null);
      setMinimized(false);
    }
  }, [current?.id, activeId, current]);

  const verifyMutation = useMutation({
    mutationFn: async () => {
      if (!current) throw new Error('No pending request.');
      return (
        await apiRequest<ReturnApprovalRequest>(`/pos/returns/approvals/${current.id}/verify`, {
          method: 'POST',
          body: JSON.stringify({
            email: session?.user.email,
            password,
          }),
        })
      ).data;
    },
    onSuccess: (res) => {
      setPassword('');
      setErrorMsg(null);
      toast.success(
        `Approved return for ${res.sale_number} (${formatPHP(res.refund_total)}). ${res.requested_by_name} has been notified to finish the refund.`
      );
      void queryClient.invalidateQueries({ queryKey: ['admin-pending-return-approvals'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Verification failed.');
    },
  });

  const rejectMutation = useMutation({
    mutationFn: async () => {
      if (!current) throw new Error('No pending request.');
      return (
        await apiRequest<ReturnApprovalRequest>(`/pos/returns/approvals/${current.id}/reject`, {
          method: 'POST',
          body: JSON.stringify({
            rejection_reason: rejectionReason.trim() || 'Declined by Administrator.',
          }),
        })
      ).data;
    },
    onSuccess: (res) => {
      setRejectMode(false);
      setRejectionReason('');
      setErrorMsg(null);
      toast.warning(`Declined return request for ${res.sale_number}. Cashier has been notified.`);
      void queryClient.invalidateQueries({ queryKey: ['admin-pending-return-approvals'] });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to reject request.');
    },
  });

  if (!isAdmin || !current) return null;

  if (minimized) {
    return (
      <button
        type="button"
        onClick={() => setMinimized(false)}
        className="fixed top-16 right-5 z-50 flex items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-semibold text-[#92400E] shadow-lg hover:bg-amber-100"
      >
        <ShieldAlert className="h-4 w-4 animate-pulse text-[#B45309]" />
        <span>
          {pendingList.length} POS Return Approval{pendingList.length > 1 ? 's' : ''} Pending (
          {formatCountdown(current.seconds_remaining)})
        </span>
      </button>
    );
  }

  function handleApproveSubmit(e: FormEvent) {
    e.preventDefault();
    if (!password || verifyMutation.isPending) return;
    setErrorMsg(null);
    verifyMutation.mutate();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-return-approval-title"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[1px]"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-amber-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-[#92400E] to-[#B45309] px-5 py-4 text-white">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15">
              <ShieldAlert className="h-5 w-5 text-amber-100" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 id="admin-return-approval-title" className="font-display text-base font-bold">
                  POS Return &amp; Refund Approval Request
                </h2>
                {pendingList.length > 1 ? (
                  <span className="rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-semibold">
                    1 of {pendingList.length}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 text-xs text-amber-100">
                Cashier <strong>{current.requested_by_name}</strong> needs Administrator login verification to process a refund.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 rounded-full bg-black/25 px-2.5 py-1 font-mono text-xs font-semibold text-amber-100">
            <Clock className="h-3.5 w-3.5" />
            <span>{formatCountdown(current.seconds_remaining)}</span>
          </div>
        </div>

        {/* Return Summary Body */}
        <div className="space-y-4 p-5">
          <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#E2E8E4] bg-[#F8FAFC] p-3.5 text-xs">
            <div>
              <span className="text-[#64748B]">Sale Number</span>
              <div className="mt-0.5 font-mono font-bold text-[#0F172A]">{current.sale_number}</div>
            </div>
            <div className="text-right">
              <span className="text-[#64748B]">Refund Amount</span>
              <div className="mt-0.5 font-mono text-sm font-bold text-[#B91C1C]">
                {formatPHP(current.refund_total)}
              </div>
            </div>
            <div className="col-span-2 border-t border-[#E2E8E4] pt-2">
              <span className="text-[#64748B]">Items &amp; Base Stock to Restore (+{current.total_base_restored} base units)</span>
              <ul className="mt-1 space-y-1">
                {current.items.map((item) => (
                  <li key={item.sale_item_id} className="flex items-center justify-between gap-2 text-[#0F172A]">
                    <span>
                      {item.quantity}× {item.unit_name} <strong>{item.product_name}</strong>
                    </span>
                    <span className="font-mono text-[11px] text-[#15803D]">
                      +{item.quantity_base} {item.base_unit} · {formatPHP(item.refund_amount)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="col-span-2 border-t border-[#E2E8E4] pt-2">
              <span className="text-[#64748B]">Return Reason</span>
              <div className="mt-0.5 font-medium text-[#0F172A]">{current.reason}</div>
            </div>
          </div>

          {errorMsg ? (
            <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#991B1B]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          ) : null}

          {!rejectMode ? (
            <form onSubmit={handleApproveSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#334155]">
                  Administrator Email
                </label>
                <input
                  type="email"
                  readOnly
                  value={session?.user.email || ''}
                  className="mt-1 w-full rounded-lg border border-[#E2E8E4] bg-[#F1F5F9] px-3 py-2 font-mono text-xs text-[#475569]"
                />
              </div>
              <div>
                <label htmlFor="admin-remote-return-password" className="block text-xs font-semibold text-[#0F172A]">
                  Enter Administrator Password to Authorize Refund
                </label>
                <div className="relative mt-1">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                  <input
                    id="admin-remote-return-password"
                    type="password"
                    required
                    autoFocus
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white py-2 pl-9 pr-3 text-sm text-[#0F172A] focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRejectMode(true);
                      setErrorMsg(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-[#B91C1C] hover:bg-red-100"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => setMinimized(true)}
                    className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC]"
                  >
                    Minimize
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={!password || verifyMutation.isPending}
                  className="rounded-lg bg-[#15803D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                >
                  {verifyMutation.isPending ? 'Verifying…' : 'Verify & Approve Return'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              <div>
                <label htmlFor="admin-reject-return-reason" className="block text-xs font-semibold text-[#991B1B]">
                  Rejection Reason (shown to Cashier)
                </label>
                <input
                  id="admin-reject-return-reason"
                  type="text"
                  autoFocus
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  placeholder="e.g. Receipt inspection required before refund"
                  className="mt-1 w-full rounded-lg border border-red-300 bg-white px-3 py-2 text-xs text-[#0F172A]"
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejectMode(false)}
                  className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-medium text-[#475569]"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={rejectMutation.isPending}
                  onClick={() => rejectMutation.mutate()}
                  className="rounded-lg bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {rejectMutation.isPending ? 'Rejecting…' : 'Confirm Reject'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
