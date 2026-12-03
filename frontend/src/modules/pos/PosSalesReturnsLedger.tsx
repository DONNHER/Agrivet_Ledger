import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  History,
  KeyRound,
  Lock,
  Mail,
  PackageCheck,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { formatDateTime, formatPHP } from '../../lib/productAssets';
import { roundCurrency } from '../../lib/domainRules';
import { getDesktopPosBridge } from '../../lib/posOffline';
import { filterSavedSales, saleReference, type SavedSales, type SalesLedgerRow } from '../../lib/posSalesHistory';
import { useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';
import type { PosReturnRecord, ReturnApprovalRequest, Sale, SaleItem } from '../../types/domain';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { PaginationBar, type PaginationMeta } from '../../components/ui/PaginationBar';
import { EmptyState, ErrorState, LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';

interface SalesLedgerSummary {
  sales_count: number;
  gross_sales: number;
  returns_count: number;
  total_refunded: number;
  net_sales: number;
  base_units_restored: number;
}

interface SalesMeta extends PaginationMeta {
  summary?: SalesLedgerSummary;
}

interface ReturnProcessResult {
  id: string;
  sale_id: string;
  sale_number: string;
  sale_status: 'partially_returned' | 'returned';
  refund_total: number;
  total_base_restored: number;
  verified_by?: string | null;
  restored_items: Array<{
    sale_item_id: string;
    product_name: string;
    sku: string;
    unit_name: string;
    base_unit: string;
    quantity: number;
    quantity_base: number;
    refund_amount: number;
  }>;
}

const REASON_PRESETS = [
  'Damaged packaging on delivery',
  'Wrong item or selling unit',
  'Customer changed mind',
  'Quality or expiry concern',
];

function getRemainingQty(item: SaleItem): number {
  if (typeof item.remaining_quantity === 'number') {
    return Math.max(0, item.remaining_quantity);
  }
  const returned = typeof item.returned_quantity === 'number' ? item.returned_quantity : 0;
  return Math.max(0, Number((item.quantity - returned).toFixed(4)));
}

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function PosSalesReturnsLedger({
  offlineMode,
  onPreviewReceipt,
  savedSales,
}: {
  offlineMode: boolean;
  onPreviewReceipt: (sale: Sale) => void;
  savedSales?: SavedSales;
}) {
  const queryClient = useQueryClient();
  const session = useAppStore((s) => s.session);
  const workspaceFocus = useAppStore((s) => s.workspaceFocus);
  const clearWorkspaceFocus = useAppStore((s) => s.clearWorkspaceFocus);
  const isAdmin = session?.user.role === 'admin';
  const register = session?.local_cashier ? getDesktopPosBridge() : undefined;

  async function requestLedger<T>(path: string, options: RequestInit = {}) {
    if (!register) return apiRequest<T>(path, options);
    try {
      return await register.requestSalesLedger<T>(path, options.method ?? 'GET',
        typeof options.body === 'string' ? options.body : undefined);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw new Error(error.message.replace(/^Error invoking remote method '[^']+': Error: /, ''));
    }
  }

  const [ledgerView, setLedgerView] = useState<'sales' | 'returns'>('sales');

  // Sales ledger filters & pagination
  const [salesSearchInput, setSalesSearchInput] = useState('');
  const [salesSearch, setSalesSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('');
  const [salesPage, setSalesPage] = useState(1);
  const [salesPerPage, setSalesPerPage] = useState(10);
  const [resumeApprovalId, setResumeApprovalId] = useState<string | null>(null);

  useEffect(() => {
    if (workspaceFocus?.workspace !== 'pos') return;
    setLedgerView('sales');
    if (workspaceFocus.query !== undefined) {
      setSalesSearchInput(workspaceFocus.query);
      setSalesSearch(workspaceFocus.query.trim());
      setPaymentFilter('');
    }
    setResumeApprovalId(workspaceFocus.returnApprovalId ?? null);
    if (workspaceFocus.status !== undefined) {
      setStatusFilter(workspaceFocus.status);
    }
    setSalesPage(1);
    clearWorkspaceFocus();
  }, [workspaceFocus, clearWorkspaceFocus]);

  // Returns ledger filters & pagination
  const [returnsSearchInput, setReturnsSearchInput] = useState('');
  const [returnsSearch, setReturnsSearch] = useState('');
  const [returnsPage, setReturnsPage] = useState(1);
  const [returnsPerPage, setReturnsPerPage] = useState(10);

  // Return processor state
  const [returningSale, setReturningSale] = useState<Sale | null>(null);
  const [selectedQtyByItem, setSelectedQtyByItem] = useState<Record<string, string>>({});
  const [selectedFlagByItem, setSelectedFlagByItem] = useState<Record<string, boolean>>({});
  const [returnReason, setReturnReason] = useState('Damaged packaging on delivery');
  const [returnError, setReturnError] = useState<string | null>(null);
  const [lastReturnResult, setLastReturnResult] = useState<ReturnProcessResult | null>(null);

  // Cashier Admin-Verification flow state
  const [pendingApproval, setPendingApproval] = useState<ReturnApprovalRequest | null>(null);
  const [approvedApproval, setApprovedApproval] = useState<ReturnApprovalRequest | null>(null);
  const [adminLoginEmail, setAdminLoginEmail] = useState('');
  const [adminLoginPassword, setAdminLoginPassword] = useState('');
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const handledDecisionRef = useRef<string | null>(null);

  // Admin direct password confirmation modal state
  const [adminDirectModalOpen, setAdminDirectModalOpen] = useState(false);
  const [adminDirectPassword, setAdminDirectPassword] = useState('');
  const [adminDirectError, setAdminDirectError] = useState<string | null>(null);
  const [closeReturnConfirmOpen, setCloseReturnConfirmOpen] = useState(false);

  useEffect(() => {
    if (!returningSale || pendingApproval || adminDirectModalOpen || closeReturnConfirmOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setCloseReturnConfirmOpen(true);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [returningSale, pendingApproval, adminDirectModalOpen, closeReturnConfirmOpen]);

  useEffect(() => {
    const t = setTimeout(() => {
      setSalesSearch(salesSearchInput.trim());
      setSalesPage(1);
    }, 220);
    return () => clearTimeout(t);
  }, [salesSearchInput]);

  useEffect(() => {
    const t = setTimeout(() => {
      setReturnsSearch(returnsSearchInput.trim());
      setReturnsPage(1);
    }, 220);
    return () => clearTimeout(t);
  }, [returnsSearchInput]);

  const salesQuery = useQuery({
    queryKey: ['pos-sales', session?.user.id, Boolean(register), salesSearch, statusFilter, paymentFilter, salesPage, salesPerPage],
    enabled: !offlineMode && ledgerView === 'sales',
    networkMode: register ? 'always' : undefined,
    refetchInterval: register ? 15_000 : false,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(salesPage),
        per_page: String(salesPerPage),
      });
      if (salesSearch) params.set('q', salesSearch);
      if (statusFilter) params.set('status', statusFilter);
      if (paymentFilter) params.set('payment_method', paymentFilter);
      return requestLedger<Sale[]>(`/pos/sales?${params.toString()}`);
    },
  });

  const returnsQuery = useQuery({
    queryKey: ['pos-returns', session?.user.id, Boolean(register), returnsSearch, returnsPage, returnsPerPage],
    enabled: !offlineMode && ledgerView === 'returns',
    networkMode: register ? 'always' : undefined,
    refetchInterval: register ? 15_000 : false,
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(returnsPage),
        per_page: String(returnsPerPage),
      });
      if (returnsSearch) params.set('q', returnsSearch);
      return requestLedger<PosReturnRecord[]>(`/pos/returns?${params.toString()}`);
    },
  });

  // Poll pending approval request every 2 seconds while Cashier waits for Admin approval
  const approvalPollQuery = useQuery({
    queryKey: ['pos-return-approval-status', session?.user.id, pendingApproval?.id],
    enabled: Boolean(!isAdmin && pendingApproval && pendingApproval.status === 'pending' && !offlineMode),
    refetchInterval: 2000,
    refetchIntervalInBackground: true,
    staleTime: 0,
    queryFn: async () =>
      (await requestLedger<ReturnApprovalRequest>(`/pos/returns/approvals/${pendingApproval!.id}`)).data,
  });

  const resumedReturn = useQuery({
    queryKey: ['resume-return-approval', session?.user.id, resumeApprovalId],
    enabled: Boolean(resumeApprovalId && session?.user.role === 'cashier' && !offlineMode),
    staleTime: 0,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data: approval } = await requestLedger<ReturnApprovalRequest>(
        '/pos/returns/approvals/' + encodeURIComponent(resumeApprovalId!), { signal }
      );
      if (approval.status !== 'approved' || approval.consumed_at || approval.requested_by !== session?.user.id) {
        throw new Error('This approval is no longer available to finish.');
      }
      const params = new URLSearchParams({ q: approval.sale_number });
      const { data: sales } = await requestLedger<Sale[]>('/pos/sales?' + params, { signal });
      const sale = sales.find((candidate) => candidate.id === approval.sale_id);
      if (!sale || !approval.items.length || !approval.items.every((line) =>
        sale.items.some((item) => item.id === line.sale_item_id && getRemainingQty(item) >= line.quantity)
      )) {
        throw new Error('The sale changed after approval. Review it before requesting a new approval.');
      }

      return { approval, sale };
    },
  });

  useEffect(() => {
    if (!resumeApprovalId || resumedReturn.isFetching) return;
    if (resumedReturn.data) {
      openReturnProcessor(resumedReturn.data.sale, resumedReturn.data.approval);
      setResumeApprovalId(null);
    } else if (resumedReturn.error) {
      toast.error(resumedReturn.error.message);
      setResumeApprovalId(null);
    }
  }, [resumeApprovalId, resumedReturn.data, resumedReturn.error, resumedReturn.isFetching]);

  useEffect(() => {
    const latest = approvalPollQuery.data;
    if (!latest || !pendingApproval || latest.id !== pendingApproval.id) return;

    if (latest.status === 'pending') {
      setPendingApproval(latest);
      return;
    }

    const decisionKey = `${latest.id}:${latest.status}`;
    if (handledDecisionRef.current === decisionKey) return;
    handledDecisionRef.current = decisionKey;

    if (latest.status === 'approved') {
      setPendingApproval(null);
      setApprovedApproval(latest);
      setAdminLoginEmail('');
      setAdminLoginPassword('');
      setVerifyError(null);
      toast.success(
        `Approved by Admin ${latest.approved_by_name || 'Administrator'}! You can now finish the return & refund.`
      );
    } else if (latest.status === 'rejected') {
      setPendingApproval(null);
      setApprovedApproval(null);
      setAdminLoginPassword('');
      setVerifyError(null);
      const reason = latest.rejection_reason ? `: ${latest.rejection_reason}` : '';
      toast.error(`Return declined by Admin ${latest.approved_by_name || 'Administrator'}${reason}`);
      setReturnError(`Return request was declined by Admin ${latest.approved_by_name || 'Administrator'}${reason}`);
    } else if (latest.status === 'expired') {
      setPendingApproval(null);
      setApprovedApproval(null);
      toast.warning('Admin verification request expired after 5 minutes. Request verification again to continue.');
    } else if (latest.status === 'cancelled') {
      setPendingApproval(null);
    }
  }, [approvalPollQuery.data, pendingApproval]);

  function openReturnProcessor(sale: Sale, approval?: ReturnApprovalRequest) {
    setReturningSale(sale);
    setCloseReturnConfirmOpen(false);
    setReturnError(null);
    setPendingApproval(null);
    setApprovedApproval(approval ?? null);
    setVerifyError(null);
    setAdminLoginEmail('');
    setAdminLoginPassword('');
    setAdminDirectModalOpen(false);
    setAdminDirectPassword('');
    setAdminDirectError(null);
    setReturnReason(approval?.reason ?? REASON_PRESETS[0]);
    const qtyMap: Record<string, string> = {};
    const flagMap: Record<string, boolean> = {};
    for (const item of sale.items) {
      const quantity = approval
        ? approval.items.find((line) => line.sale_item_id === item.id)?.quantity ?? 0
        : getRemainingQty(item);
      qtyMap[item.id] = String(quantity);
      flagMap[item.id] = quantity > 0;
    }
    setSelectedQtyByItem(qtyMap);
    setSelectedFlagByItem(flagMap);
  }

  function confirmCloseReturnDialog() {
    if (pendingApproval) {
      cancelApprovalMutation.mutate(pendingApproval.id);
    }
    setCloseReturnConfirmOpen(false);
    setReturningSale(null);
    setApprovedApproval(null);
    setReturnError(null);
    setAdminDirectModalOpen(false);
    setAdminDirectPassword('');
    setAdminDirectError(null);
  }

  function resetAllRemaining() {
    if (!returningSale) return;
    setApprovedApproval(null);
    const qtyMap: Record<string, string> = {};
    const flagMap: Record<string, boolean> = {};
    for (const item of returningSale.items) {
      const rem = getRemainingQty(item);
      qtyMap[item.id] = rem > 0 ? String(rem) : '0';
      flagMap[item.id] = rem > 0;
    }
    setSelectedQtyByItem(qtyMap);
    setSelectedFlagByItem(flagMap);
  }

  const draftReturnLines = useMemo(() => {
    if (!returningSale) return [];
    const lines: Array<{
      item: SaleItem;
      quantity: number;
      remaining: number;
      quantityBase: number;
      refundAmount: number;
    }> = [];
    for (const item of returningSale.items) {
      const remaining = getRemainingQty(item);
      if (!selectedFlagByItem[item.id] || remaining <= 0) continue;
      const raw = Number(selectedQtyByItem[item.id] ?? 0);
      if (!Number.isFinite(raw) || raw <= 0) continue;
      const quantity = Math.min(remaining, Number(raw.toFixed(4)));
      lines.push({
        item,
        quantity,
        remaining,
        quantityBase: Number((quantity * item.conversion_factor).toFixed(4)),
        refundAmount: roundCurrency(quantity * item.unit_price),
      });
    }
    return lines;
  }, [returningSale, selectedFlagByItem, selectedQtyByItem]);

  const draftRefundTotal = useMemo(
    () => roundCurrency(draftReturnLines.reduce((sum, l) => sum + l.refundAmount, 0)),
    [draftReturnLines]
  );

  const draftBaseRestored = useMemo(
    () => Number(draftReturnLines.reduce((sum, l) => sum + l.quantityBase, 0).toFixed(4)),
    [draftReturnLines]
  );

  // Cashier creates 5-min pending Admin approval request (broadcasts popup + notification to all Admins)
  const requestApprovalMutation = useMutation({
    mutationFn: async () => {
      if (!returningSale) throw new Error('No sale selected.');
      return (
        await requestLedger<ReturnApprovalRequest>('/pos/returns/approvals', {
          method: 'POST',
          body: JSON.stringify({
            sale_id: returningSale.id,
            reason: returnReason.trim(),
            items: draftReturnLines.map((l) => ({
              sale_item_id: l.item.id,
              quantity: l.quantity,
            })),
          }),
        })
      ).data;
    },
    onSuccess: (approval) => {
      handledDecisionRef.current = null;
      setPendingApproval(approval);
      setApprovedApproval(null);
      setAdminLoginEmail('');
      setAdminLoginPassword('');
      setVerifyError(null);
      setReturnError(null);
      toast.info('Admin verification requested. All active Admin accounts have been notified.');
    },
    onError: (err) => {
      setReturnError(err instanceof Error ? err.message : 'Unable to request Admin verification.');
    },
  });

  // Admin logs in directly on Cashier's modal to verify
  const localAdminVerifyMutation = useMutation({
    mutationFn: async () => {
      if (!pendingApproval) throw new Error('No pending approval request.');
      return (
        await apiRequest<ReturnApprovalRequest>(`/pos/returns/approvals/${pendingApproval.id}/verify`, {
          method: 'POST',
          body: JSON.stringify({
            email: adminLoginEmail.trim(),
            password: adminLoginPassword,
          }),
        })
      ).data;
    },
    onSuccess: (approved) => {
      handledDecisionRef.current = `${approved.id}:approved`;
      setPendingApproval(null);
      setApprovedApproval(approved);
      setAdminLoginEmail('');
      setAdminLoginPassword('');
      setVerifyError(null);
      toast.success(
        `Verified by Admin ${approved.approved_by_name || 'Administrator'}! You can now finish the return & refund.`
      );
    },
    onError: (err) => {
      setVerifyError(err instanceof ApiError ? err.message : 'Invalid Administrator credentials.');
    },
  });

  // Cashier cancels pending request
  const cancelApprovalMutation = useMutation({
    mutationFn: async (approvalId: string) =>
      requestLedger(`/pos/returns/approvals/${approvalId}/cancel`, { method: 'POST' }),
    onSettled: () => {
      setPendingApproval(null);
      setAdminLoginEmail('');
      setAdminLoginPassword('');
      setVerifyError(null);
    },
  });

  // Final return execution (uses approvedApproval.id for Cashier OR adminDirectPassword for Admin)
  const returnMutation = useMutation({
    mutationFn: async (opts: { approvalId?: string; adminPassword?: string }) => {
      if (!returningSale) throw new Error('No sale selected.');
      const res = await requestLedger<ReturnProcessResult>('/pos/returns', {
        method: 'POST',
        body: JSON.stringify({
          sale_id: returningSale.id,
          reason: returnReason.trim(),
          items: draftReturnLines.map((l) => ({
            sale_item_id: l.item.id,
            quantity: l.quantity,
          })),
          ...(opts.approvalId ? { approval_id: opts.approvalId } : {}),
          ...(opts.adminPassword ? { admin_password: opts.adminPassword } : {}),
        }),
      });
      return res.data;
    },
    onSuccess: (res) => {
      setAdminDirectModalOpen(false);
      setAdminDirectPassword('');
      setAdminDirectError(null);
      setReturningSale(null);
      setPendingApproval(null);
      setApprovedApproval(null);
      setReturnError(null);
      setLastReturnResult(res);
      toast.success(
        `Return ${res.id} completed: ${formatPHP(res.refund_total)} refunded and +${res.total_base_restored} base units restored.`
      );
      for (const key of [
        'pos-sales',
        'pos-returns',
        'pos-receipt-sync',
        'pos-product-search',
        'pos-catalog-cache',
        'inventory-balances',
        'inventory-movements',
        'products-catalog-full',
        'reports-overview',
      ]) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : 'Unable to process return.';
      if (adminDirectModalOpen) {
        setAdminDirectError(msg);
      } else {
        setReturnError(msg);
      }
    },
  });

  function handleLocalAdminVerifySubmit(e: FormEvent) {
    e.preventDefault();
    if (!adminLoginEmail.trim() || !adminLoginPassword || localAdminVerifyMutation.isPending) return;
    setVerifyError(null);
    localAdminVerifyMutation.mutate();
  }

  function handleAdminDirectSubmit(e: FormEvent) {
    e.preventDefault();
    if (!adminDirectPassword || returnMutation.isPending) return;
    setAdminDirectError(null);
    returnMutation.mutate({ adminPassword: adminDirectPassword });
  }

  const liveSales = salesQuery.data?.data ?? [];
  const usingSavedSales = Boolean(savedSales && (offlineMode || !salesQuery.data || salesQuery.isError));
  const savedRows = savedSales
    ? filterSavedSales(savedSales, liveSales, salesSearch, statusFilter, paymentFilter)
    : [];
  const originals = new Map(
    [...(savedSales?.originals ?? []), ...(savedSales?.queued ?? [])]
      .map((sale) => [saleReference(sale), sale] as const),
  );
  const salesMeta = (salesQuery.data?.meta as SalesMeta | undefined) || {};
  const salesTotal = usingSavedSales ? savedRows.length : salesMeta.total ?? liveSales.length;
  const salesTotalPages = usingSavedSales ? Math.max(1, Math.ceil(salesTotal / salesPerPage)) : salesMeta.total_pages ?? 1;
  const shownSalesPage = usingSavedSales ? Math.min(salesPage, salesTotalPages) : salesPage;
  const salesRows: SalesLedgerRow[] = usingSavedSales
    ? savedRows.slice((shownSalesPage - 1) * salesPerPage, shownSalesPage * salesPerPage)
    : [
        // Prepend local sales that have no matching server receipt. Server
        // pagination still counts only the rows returned by that server page.
        ...(shownSalesPage === 1 ? savedRows.filter(({ localStatus }) => localStatus) : []),
        ...liveSales.map((sale) => ({ sale })),
      ];
  const returnsRows = returnsQuery.data?.data || [];
  const returnsMeta = (returnsQuery.data?.meta as SalesMeta | undefined) || {};
  const summary =
    (ledgerView === 'sales' ? salesMeta.summary : returnsMeta.summary) ??
    salesMeta.summary ??
    returnsMeta.summary;

  const isLockedByApproval = Boolean(!isAdmin && approvedApproval);

  return (
    <div className="space-y-5">
      {/* Live KPI Summary Cards */}
      {!register && !offlineMode && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
          <div className="text-xs font-medium text-[#64748B]">Gross POS Sales</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#0F172A] tabular-nums">
            {formatPHP(summary?.gross_sales ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-[#64748B]">
            {summary?.sales_count ?? 0} total sale transaction(s)
          </div>
        </div>
        <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
          <div className="text-xs font-medium text-[#64748B]">Customer Refunds</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#B45309] tabular-nums">
            {formatPHP(summary?.total_refunded ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-[#64748B]">
            {summary?.returns_count ?? 0} return(s) processed
          </div>
        </div>
        <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
          <div className="text-xs font-medium text-[#64748B]">Net POS Revenue</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#15803D] tabular-nums">
            {formatPHP(summary?.net_sales ?? 0)}
          </div>
          <div className="mt-0.5 text-[11px] text-[#64748B]">Gross sales minus refunds</div>
        </div>
        <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
          <div className="text-xs font-medium text-[#64748B]">Stock Restored (Base Units)</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#14532D] tabular-nums">
            +{summary?.base_units_restored ?? 0}
          </div>
          <div className="mt-0.5 text-[11px] text-[#64748B]">
            Credited back to warehouse balances
          </div>
        </div>
      </div>}

      {/* Latest Processed Return Confirmation Banner */}
      {lastReturnResult ? (
        <section
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-4 space-y-2"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#15803D]" />
              <div>
                <h3 className="font-display text-sm font-semibold text-[#14532D]">
                  Return {lastReturnResult.id} Completed · Refunded {formatPHP(lastReturnResult.refund_total)}
                  {lastReturnResult.verified_by ? ` (Verified by ${lastReturnResult.verified_by})` : ''}
                </h3>
                <p className="text-xs text-[#166534]">
                  Sale <span className="font-mono font-semibold">{lastReturnResult.sale_number}</span> is now{' '}
                  <strong className="capitalize">{lastReturnResult.sale_status.replace('_', ' ')}</strong>. Base-unit inventory restored:
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {lastReturnResult.restored_items.map((ri) => (
                    <span
                      key={ri.sale_item_id}
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-white px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#14532D]"
                    >
                      <PackageCheck className="h-3 w-3 text-[#15803D]" />
                      +{ri.quantity_base} {ri.base_unit} · {ri.product_name} ({formatPHP(ri.refund_amount)})
                    </span>
                  ))}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLastReturnResult(null)}
              className="rounded-md p-1 text-emerald-900 hover:bg-emerald-100"
              aria-label="Dismiss return confirmation"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </section>
      ) : null}

      {/* Main Ledger Card */}
      <div className="overflow-hidden rounded-xl border border-[#E2E8E4] bg-white">
        {/* Header + Sub-View Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8E4] px-5 py-4">
          <div>
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              {register ? 'Terminal Sales & Returns' : 'POS Sales & Returns Ledger'}
            </h2>
            <p className="text-xs text-[#64748B]">
              Process full or partial returns with Administrator verification to refund customers and restore base-unit inventory balances
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-[#E2E8E4] bg-[#F7F9F8] p-1">
              <button
                type="button"
                onClick={() => setLedgerView('sales')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${ledgerView === 'sales'
                    ? 'bg-[#15803D] text-white'
                    : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
              >
                <Receipt className="h-3.5 w-3.5" />
                Sales Ledger ({usingSavedSales ? salesTotal : summary?.sales_count ?? salesTotal})
              </button>
              <button
                type="button"
                onClick={() => setLedgerView('returns')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${ledgerView === 'returns'
                    ? 'bg-[#15803D] text-white'
                    : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
              >
                <History className="h-3.5 w-3.5" />
                Processed Returns ({summary?.returns_count ?? returnsMeta.total ?? 0})
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                if (ledgerView === 'sales' && register) {
                  void queryClient.invalidateQueries({ queryKey: ['pos-receipt-sync', session?.user.id] });
                }
                if (offlineMode) return;
                if (ledgerView === 'sales') {
                  void salesQuery.refetch().then(({ error }) => {
                    if (savedSales && error) toast.error(error.message);
                  });
                } else {
                  void returnsQuery.refetch();
                }
              }}
              disabled={offlineMode}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:border-[#15803D]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {/* SALES LEDGER VIEW */}
        {ledgerView === 'sales' ? (
          <>
            {/* Filters */}
            <div className="grid grid-cols-1 gap-3 border-b border-[#E2E8E4] bg-[#F7F9F8] px-5 py-3 sm:grid-cols-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="search"
                  value={salesSearchInput}
                  onChange={(e) => setSalesSearchInput(e.target.value)}
                  placeholder="Search sale #, cashier, product, or SKU..."
                  className="w-full rounded-lg border border-[#CBD5E1] bg-white py-1.5 pl-8 pr-3 text-xs"
                />
              </div>
              <select
                aria-label="Filter sales by status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setSalesPage(1);
                }}
                className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs text-[#0F172A]"
              >
                <option value="">All Statuses</option>
                <option value="completed">Completed</option>
                <option value="partially_returned">Partially Returned</option>
                <option value="returned">Fully Returned</option>
              </select>
              <select
                aria-label="Filter sales by payment method"
                value={paymentFilter}
                onChange={(e) => {
                  setPaymentFilter(e.target.value);
                  setSalesPage(1);
                }}
                className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs text-[#0F172A]"
              >
                <option value="">All Payment Methods</option>
                <option value="cash">Cash</option>
                <option value="gcash">GCash</option>
                <option value="bank_transfer">Bank Transfer</option>
              </select>
            </div>

            {!savedSales && salesQuery.isLoading ? (
              <div className="p-5"><LoadingSkeleton rows={4} /></div>
            ) : !savedSales && salesQuery.isError ? (
              <div className="p-5">
                <ErrorState
                  message={(salesQuery.error as Error).message}
                  onRetry={() => salesQuery.refetch()}
                />
              </div>
            ) : !savedSales && salesRows.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title="No POS sales recorded yet"
                  description="Completed POS checkouts and fulfilled pre-orders will appear here for receipts and return processing."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-xs font-medium text-[#475569]">
                    <tr>
                      <th className="px-5 py-3">Sale #</th>
                      <th className="px-5 py-3">Cashier &amp; Source</th>
                      <th className="px-5 py-3">Items Sold</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Total / Refunded</th>
                      <th className="px-5 py-3 text-right">Date</th>
                      <th className="px-5 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8E4]">
                    {salesRows.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-5 py-6 text-center text-sm text-[#64748B]">
                          {salesSearch || statusFilter || paymentFilter
                            ? 'No sales match these filters.'
                            : usingSavedSales ? 'No saved sales to display.' : 'No sales recorded yet.'}
                        </td>
                      </tr>
                    )}
                    {salesRows.map(({ sale, localStatus }) => {
                      const hasReturnableItems = sale.status !== 'returned' && sale.items.some((i) => getRemainingQty(i) > 0);
                      const original = localStatus ? undefined : originals.get(saleReference(sale));
                      const returnRequiresServer = usingSavedSales || Boolean(localStatus);
                      return (
                        <tr
                          key={sale.id}
                          className={
                            returningSale?.id === sale.id
                              ? 'bg-amber-50/70'
                              : 'hover:bg-[#F7F9F8]/60'
                          }
                        >
                          <td className="px-5 py-3">
                            <div className="font-mono text-xs font-semibold text-[#0F172A]">
                              {sale.sale_number}
                            </div>
                            <div className="text-[11px] uppercase text-[#64748B]">
                              {sale.payment_method.replace('_', ' ')}
                            </div>
                          </td>
                          <td className="px-5 py-3 text-xs text-[#475569]">
                            <div className="font-medium text-[#0F172A]">{sale.cashier_name || 'Cashier'}</div>
                            <div className="text-[11px] capitalize text-[#64748B]">
                              {sale.source.replace('_', ' ')}
                            </div>
                          </td>
                          <td className="px-5 py-3 text-xs text-[#475569]">
                            <div className="space-y-0.5">
                              {sale.items.map((item) => {
                                const retQty = item.returned_quantity ?? 0;
                                return (
                                  <div key={item.id} className="flex flex-wrap items-center gap-1.5">
                                    <span>
                                      {item.quantity}× {item.unit_name} {item.product_name}
                                    </span>
                                    {retQty > 0 ? (
                                      <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#92400E]">
                                        {retQty} returned
                                      </span>
                                    ) : null}
                                  </div>
                                );
                              })}
                            </div>
                          </td>
                          <td className="px-5 py-3">
                            <StatusLabel
                              tone={
                                localStatus || sale.status === 'partially_returned'
                                  ? 'amber'
                                  : sale.status === 'completed' ? 'green' : 'neutral'
                              }
                              label={localStatus ?? sale.status.replace('_', ' ')}
                            />
                          </td>
                          <td className="px-5 py-3 text-right font-mono text-xs tabular-nums">
                            <div className="font-semibold text-[#0F172A]">{formatPHP(sale.total)}</div>
                            {(sale.refunded_total ?? 0) > 0 ? (
                              <div className="text-[11px] text-[#B45309]">
                                −{formatPHP(sale.refunded_total ?? 0)} refunded
                              </div>
                            ) : null}
                          </td>
                          <td className="px-5 py-3 text-right font-mono text-xs text-[#64748B] tabular-nums">
                            {formatDateTime(sale.created_at)}
                          </td>
                          <td className="px-5 py-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => onPreviewReceipt(sale)}
                                className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#334155] hover:border-[#15803D] hover:text-[#15803D]"
                              >
                                <Receipt className="h-3 w-3" />
                                80mm Receipt
                              </button>
                              {original && (
                                <button
                                  type="button"
                                  onClick={() => onPreviewReceipt(original)}
                                  className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#334155] hover:border-[#15803D]"
                                >
                                  Original Receipt
                                </button>
                              )}
                              {hasReturnableItems ? (
                                <button
                                  type="button"
                                  onClick={() => openReturnProcessor(sale)}
                                  disabled={returnRequiresServer}
                                  title={returnRequiresServer ? 'Returns require a posted sale in the live ledger.' : undefined}
                                  className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50/60 px-2.5 py-1 text-xs font-medium text-[#B91C1C] hover:bg-red-100 disabled:opacity-50"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  {returnRequiresServer ? 'Return online' : sale.status === 'partially_returned' ? 'Return More' : 'Return'}
                                </button>
                              ) : (
                                <span className="text-xs text-[#94A3B8]">Returned</span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <PaginationBar
                  page={shownSalesPage}
                  perPage={salesPerPage}
                  total={salesTotal}
                  totalPages={salesTotalPages}
                  itemCount={usingSavedSales ? salesRows.length : liveSales.length}
                  isFetching={!savedSales && salesQuery.isFetching}
                  onPageChange={setSalesPage}
                  onPerPageChange={(next) => {
                    setSalesPerPage(next);
                    setSalesPage(1);
                  }}
                />
              </div>
            )}
          </>
        ) : (
          /* PROCESSED RETURNS LEDGER VIEW */
          <>
            <div className="border-b border-[#E2E8E4] bg-[#F7F9F8] px-5 py-3">
              <div className="relative max-w-md">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                <input
                  type="search"
                  value={returnsSearchInput}
                  onChange={(e) => setReturnsSearchInput(e.target.value)}
                  placeholder="Search return ID, sale #, reason, or staff..."
                  className="w-full rounded-lg border border-[#CBD5E1] bg-white py-1.5 pl-8 pr-3 text-xs"
                />
              </div>
            </div>

            {offlineMode ? (
              <p className="px-5 py-6 text-sm text-[#64748B]">Reconnect to view processed returns.</p>
            ) : returnsQuery.isLoading ? (
              <div className="p-5">
                <LoadingSkeleton rows={4} />
              </div>
            ) : returnsQuery.isError ? (
              <div className="p-5">
                <ErrorState
                  message={(returnsQuery.error as Error).message}
                  onRetry={() => returnsQuery.refetch()}
                />
              </div>
            ) : returnsRows.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title="No returns processed yet"
                  description="Processed customer refunds and base-unit stock restorations will appear here as an audit ledger."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-[#475569]">
                    <tr>
                      <th className="px-5 py-3">Return ID &amp; Sale #</th>
                      <th className="px-5 py-3">Returned Items &amp; Restored Stock</th>
                      <th className="px-5 py-3">Reason</th>
                      <th className="px-5 py-3">Processed By</th>
                      <th className="px-5 py-3 text-right">Refunded</th>
                      <th className="px-5 py-3 text-right">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8E4]">
                    {returnsRows.map((ret) => (
                      <tr key={ret.id} className="hover:bg-[#F7F9F8]/70">
                        <td className="px-5 py-3 font-mono">
                          <div className="font-semibold text-[#0F172A]">{ret.id}</div>
                          <div className="text-[11px] text-[#64748B]">{ret.sale_number}</div>
                        </td>
                        <td className="px-5 py-3">
                          <div className="space-y-1">
                            {ret.items.map((item) => (
                              <div key={item.id} className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[#0F172A]">
                                  {item.quantity}× {item.unit_name} {item.product_name}
                                </span>
                                <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#15803D]">
                                  +{item.quantity_base} {item.base_unit} restored
                                </span>
                              </div>
                            ))}
                          </div>
                        </td>
                        <td className="px-5 py-3 text-[#475569]">{ret.reason}</td>
                        <td className="px-5 py-3 text-[#334155]">{ret.processed_by_name}</td>
                        <td className="px-5 py-3 text-right font-mono font-semibold text-[#B91C1C] tabular-nums">
                          {formatPHP(ret.total)}
                        </td>
                        <td className="px-5 py-3 text-right font-mono text-[#64748B] tabular-nums">
                          {formatDateTime(ret.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <PaginationBar
                  page={returnsPage}
                  perPage={returnsPerPage}
                  total={returnsMeta.total ?? returnsRows.length}
                  totalPages={returnsMeta.total_pages ?? 1}
                  itemCount={returnsRows.length}
                  isFetching={returnsQuery.isFetching}
                  onPageChange={setReturnsPage}
                  onPerPageChange={(next) => {
                    setReturnsPerPage(next);
                    setReturnsPage(1);
                  }}
                />
              </div>
            )}
          </>
        )}
      </div>

      {/* PROCESS RETURN & REFUND POPUP DIALOG */}
      {returningSale ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="process-return-dialog-title"
          className="fixed inset-0 z-40 flex items-center justify-center p-4"
        >
          <div
            className="fixed inset-0 bg-slate-900/55 backdrop-blur-[1px]"
            onClick={() => setCloseReturnConfirmOpen(true)}
          />
          <div className="relative z-10 flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#CBD5E1] bg-white shadow-2xl">
            {/* Dialog Header */}
            <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-amber-200 bg-[#FFFDF7] px-5 py-4">
              <div className="flex items-start gap-2.5">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-[#B45309]">
                  <RotateCcw className="h-4 w-4" />
                </div>
                <div>
                  <h3
                    id="process-return-dialog-title"
                    className="font-display text-base font-bold text-[#0F172A]"
                  >
                    Process Return &amp; Refund — {returningSale.sale_number}
                  </h3>
                  <p className="mt-0.5 text-xs text-[#64748B]">
                    {isAdmin
                      ? 'Select the items and quantities to return, then confirm with your Administrator password.'
                      : 'Select items and quantities to return, request Administrator verification, then click Finish to refund and restore stock.'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {!isLockedByApproval ? (
                  <button
                    type="button"
                    onClick={resetAllRemaining}
                    className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:border-[#15803D]"
                  >
                    Select All Remaining
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label="Close Process Return & Refund dialog"
                  onClick={() => setCloseReturnConfirmOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#64748B] hover:border-red-200 hover:bg-red-50 hover:text-[#DC2626]"
                >
                  <X className="h-3.5 w-3.5" />
                  Close
                </button>
              </div>
            </div>

            {/* Scrollable Dialog Body */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
              {/* Admin Approved Ready-to-Finish Banner for Cashier */}
              {approvedApproval && !isAdmin ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-[#14532D]">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-5 w-5 shrink-0 text-[#15803D]" />
                    <div>
                      <div className="font-semibold">
                        Verified by Admin {approvedApproval.approved_by_name}
                        {approvedApproval.approved_via === 'admin_remote'
                          ? ' (Approved remotely)'
                          : ' (Verified at register)'}
                      </div>
                      <div className="text-[11px] text-[#166534]">
                        Click <strong>Finish Refund &amp; Restore Stock</strong> below to complete this return.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setApprovedApproval(null)}
                    className="text-[11px] font-medium text-emerald-900 underline underline-offset-2"
                  >
                    Edit items (clears approval)
                  </button>
                </div>
              ) : null}

              {returnError ? (
                <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#991B1B]">
                  {returnError}
                </div>
              ) : null}

              {/* Per-item selection table */}
              <div className="overflow-x-auto rounded-lg border border-[#E2E8E4] bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-[#475569]">
                    <tr>
                      <th className="w-10 px-3 py-2.5">Return</th>
                      <th className="px-3 py-2.5">Product &amp; Selling Unit</th>
                      <th className="px-3 py-2.5 text-right">Sold</th>
                      <th className="px-3 py-2.5 text-right">Remaining</th>
                      <th className="px-3 py-2.5 text-right">Return Qty</th>
                      <th className="px-3 py-2.5 text-right">Stock Restored</th>
                      <th className="px-3 py-2.5 text-right">Refund</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8E4]">
                    {returningSale.items.map((item) => {
                      const rem = getRemainingQty(item);
                      const checked = Boolean(selectedFlagByItem[item.id]) && rem > 0;
                      const qtyNum = checked
                        ? Math.min(rem, Math.max(0, Number(selectedQtyByItem[item.id] ?? 0) || 0))
                        : 0;
                      const restoredBase = Number((qtyNum * item.conversion_factor).toFixed(4));
                      const lineRefund = roundCurrency(qtyNum * item.unit_price);

                      return (
                        <tr key={item.id} className={rem <= 0 ? 'bg-slate-50 opacity-60' : ''}>
                          <td className="px-3 py-2.5">
                            <input
                              type="checkbox"
                              aria-label={`Return ${item.product_name}`}
                              disabled={rem <= 0 || isLockedByApproval}
                              checked={checked}
                              onChange={(e) =>
                                setSelectedFlagByItem((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.checked,
                                }))
                              }
                              className="h-4 w-4 accent-[#15803D]"
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-medium text-[#0F172A]">{item.product_name}</div>
                            <div className="font-mono text-[11px] text-[#64748B]">
                              {item.sku} · {item.unit_name} ({item.conversion_factor} {item.base_unit || 'kg'}/unit) · {formatPHP(item.unit_price)}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-[#475569]">
                            {item.quantity}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#0F172A]">
                            {rem}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <input
                              type="number"
                              min="0.01"
                              max={rem}
                              step="any"
                              disabled={!checked || rem <= 0 || isLockedByApproval}
                              value={selectedQtyByItem[item.id] ?? ''}
                              onChange={(e) =>
                                setSelectedQtyByItem((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.value,
                                }))
                              }
                              className="w-24 rounded-md border border-[#CBD5E1] bg-white px-2 py-1 text-right font-mono text-xs disabled:bg-slate-100"
                            />
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#15803D]">
                            {qtyNum > 0 ? `+${restoredBase} ${item.base_unit || 'kg'}` : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#B91C1C]">
                            {qtyNum > 0 ? formatPHP(lineRefund) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Quick Reason Presets & Reason Input */}
              <div className="space-y-2">
                {!isLockedByApproval ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-[#64748B]">Quick reasons:</span>
                    {REASON_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setReturnReason(preset)}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] transition-colors ${
                          returnReason === preset
                            ? 'border-[#15803D] bg-[#F0FDF4] font-medium text-[#14532D]'
                            : 'border-[#CBD5E1] bg-white text-[#475569] hover:border-[#15803D]'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                ) : null}

                <div>
                  <label htmlFor="return-reason-input" className="mb-1 block text-xs font-medium text-[#334155]">
                    Return Reason
                  </label>
                  <input
                    id="return-reason-input"
                    type="text"
                    disabled={isLockedByApproval}
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    placeholder="Enter return reason (minimum 3 characters)..."
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A] focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20 disabled:bg-slate-100"
                  />
                </div>
              </div>
            </div>

            {/* Pinned Dialog Footer */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-[#E2E8E4] bg-[#F7F9F8] px-5 py-3.5">
              <div className="font-mono text-xs tabular-nums">
                <div className="font-bold text-[#B91C1C]">Refund: {formatPHP(draftRefundTotal)}</div>
                <div className="text-[11px] text-[#15803D]">Restore: +{draftBaseRestored} base units</div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCloseReturnConfirmOpen(true)}
                  className="rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#475569] hover:bg-[#F1F5F9]"
                >
                  Cancel
                </button>
                {isAdmin ? (
                  <button
                    type="button"
                    disabled={
                      returnMutation.isPending ||
                      draftReturnLines.length === 0 ||
                      returnReason.trim().length < 3
                    }
                    onClick={() => {
                      setAdminDirectError(null);
                      setAdminDirectPassword('');
                      setAdminDirectModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    Verify &amp; Finish Refund
                  </button>
                ) : approvedApproval ? (
                  <button
                    type="button"
                    disabled={returnMutation.isPending}
                    onClick={() => returnMutation.mutate({ approvalId: approvedApproval.id })}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50 whitespace-nowrap"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {returnMutation.isPending ? 'Finishing…' : 'Finish Refund & Restore Stock'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={
                      requestApprovalMutation.isPending ||
                      draftReturnLines.length === 0 ||
                      returnReason.trim().length < 3
                    }
                    onClick={() => {
                      setReturnError(null);
                      requestApprovalMutation.mutate();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#B45309] px-4 py-2 text-xs font-semibold text-white hover:bg-[#92400E] disabled:opacity-50 whitespace-nowrap"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    {requestApprovalMutation.isPending
                      ? 'Requesting Admin…'
                      : 'Request Admin Verification'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* CLOSE CONFIRMATION DIALOG FOR PROCESS RETURN & REFUND */}
      <ConfirmDialog
        open={Boolean(returningSale && closeReturnConfirmOpen)}
        title="Close Return & Refund Dialog?"
        description={
          approvedApproval
            ? 'This return already has Administrator approval. Closing will discard this in-progress refund.'
            : 'Closing this dialog will discard your selected return items and return reason.'
        }
        details={
          returningSale
            ? [
                { label: 'Sale Number', value: returningSale.sale_number },
                { label: 'Selected Items', value: `${draftReturnLines.length} line(s)` },
                { label: 'Draft Refund', value: formatPHP(draftRefundTotal) },
              ]
            : []
        }
        confirmLabel="Close Dialog"
        cancelLabel="Keep Editing"
        tone="amber"
        onConfirm={confirmCloseReturnDialog}
        onCancel={() => setCloseReturnConfirmOpen(false)}
      />

      {/* CASHIER SCREEN: Admin Login Verification Modal (supports BOTH local Admin login OR remote Admin approval) */}
      {!isAdmin && pendingApproval ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cashier-admin-login-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#CBD5E1] bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 bg-gradient-to-r from-[#14532D] to-[#166534] px-5 py-4 text-white">
              <div className="flex items-start gap-2.5">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15">
                  <ShieldCheck className="h-5 w-5 text-emerald-200" />
                </div>
                <div>
                  <h3 id="cashier-admin-login-modal-title" className="font-display text-base font-bold">
                    Admin Verification Required
                  </h3>
                  <p className="mt-0.5 text-xs text-emerald-100">
                    Sale {pendingApproval.sale_number} · Refund {formatPHP(pendingApproval.refund_total)}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1 rounded-full bg-black/25 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-100">
                <Clock className="h-3.5 w-3.5" />
                <span>{formatCountdown(pendingApproval.seconds_remaining)}</span>
              </div>
            </div>

            <div className="space-y-4 p-5">
              {/* Live remote-approval status indicator */}
              <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-[#14532D]">
                <span className="mt-1 h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-emerald-500" />
                <div>
                  <strong>Waiting for Administrator approval…</strong>
                  <p className="mt-0.5 text-[11px] text-[#166534]">
                    {register
                      ? 'An administrator can approve the request from their own workspace.'
                      : 'An administrator can approve the request remotely or verify it below.'}
                  </p>
                </div>
              </div>

              {verifyError ? (
                <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#991B1B]">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{verifyError}</span>
                </div>
              ) : null}

              {register ? (
                <button type="button" disabled={cancelApprovalMutation.isPending}
                  onClick={() => cancelApprovalMutation.mutate(pendingApproval.id)}
                  className="rounded-lg border border-[#CBD5E1] px-3.5 py-2 text-xs font-semibold text-[#475569] hover:bg-slate-50">
                  Cancel Request
                </button>
              ) : <form onSubmit={handleLocalAdminVerifySubmit} className="space-y-3">
                <div>
                  <label htmlFor="cashier-verify-admin-email" className="block text-xs font-semibold text-[#334155]">
                    Administrator Email
                  </label>
                  <div className="relative mt-1">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                    <input
                      id="cashier-verify-admin-email"
                      type="email"
                      required
                      autoFocus
                      value={adminLoginEmail}
                      onChange={(e) => setAdminLoginEmail(e.target.value)}
                      placeholder="admin@argivitstore.com"
                      className="w-full rounded-lg border border-[#CBD5E1] bg-white py-2 pl-9 pr-3 text-sm text-[#0F172A] focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="cashier-verify-admin-password" className="block text-xs font-semibold text-[#334155]">
                    Administrator Password
                  </label>
                  <div className="relative mt-1">
                    <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                    <input
                      id="cashier-verify-admin-password"
                      type="password"
                      required
                      value={adminLoginPassword}
                      onChange={(e) => setAdminLoginPassword(e.target.value)}
                      placeholder="Enter Admin password"
                      className="w-full rounded-lg border border-[#CBD5E1] bg-white py-2 pl-9 pr-3 text-sm text-[#0F172A] focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2">
                  <button
                    type="button"
                    disabled={cancelApprovalMutation.isPending}
                    onClick={() => cancelApprovalMutation.mutate(pendingApproval.id)}
                    className="rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC]"
                  >
                    Cancel Request
                  </button>
                  <button
                    type="submit"
                    disabled={!adminLoginEmail.trim() || !adminLoginPassword || localAdminVerifyMutation.isPending}
                    className="rounded-lg bg-[#15803D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                  >
                    {localAdminVerifyMutation.isPending ? 'Verifying…' : 'Verify Admin Login'}
                  </button>
                </div>
              </form>}
            </div>
          </div>
        </div>
      ) : null}

      {/* ADMIN DIRECT RETURN: Password Re-Entry Modal (no broadcast popup to other Admins) */}
      {isAdmin && adminDirectModalOpen && returningSale ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-direct-return-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#CBD5E1] bg-white shadow-2xl">
            <div className="bg-gradient-to-r from-[#991B1B] to-[#DC2626] px-5 py-4 text-white">
              <div className="flex items-center gap-2.5">
                <Lock className="h-5 w-5 text-red-100" />
                <div>
                  <h3 id="admin-direct-return-title" className="font-display text-base font-bold">
                    Confirm Refund with Admin Password
                  </h3>
                  <p className="text-xs text-red-100">
                    Sale {returningSale.sale_number} · Refund {formatPHP(draftRefundTotal)} · Restore +{draftBaseRestored} base units
                  </p>
                </div>
              </div>
            </div>

            <form onSubmit={handleAdminDirectSubmit} className="space-y-4 p-5">
              {adminDirectError ? (
                <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#991B1B]">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{adminDirectError}</span>
                </div>
              ) : null}

              <div>
                <label className="block text-xs font-medium text-[#334155]">Administrator Email</label>
                <input
                  type="email"
                  readOnly
                  value={session?.user.email || ''}
                  className="mt-1 w-full rounded-lg border border-[#E2E8E4] bg-[#F1F5F9] px-3 py-2 font-mono text-xs text-[#475569]"
                />
              </div>

              <div>
                <label htmlFor="admin-direct-return-password" className="block text-xs font-semibold text-[#0F172A]">
                  Re-enter Administrator Password
                </label>
                <div className="relative mt-1">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                  <input
                    id="admin-direct-return-password"
                    type="password"
                    required
                    autoFocus
                    value={adminDirectPassword}
                    onChange={(e) => setAdminDirectPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full rounded-lg border border-[#CBD5E1] bg-white py-2 pl-9 pr-3 text-sm text-[#0F172A] focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setAdminDirectModalOpen(false);
                    setAdminDirectPassword('');
                    setAdminDirectError(null);
                  }}
                  className="rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#475569]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!adminDirectPassword || returnMutation.isPending}
                  className="rounded-lg bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {returnMutation.isPending ? 'Processing…' : 'Confirm Refund & Restore Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
