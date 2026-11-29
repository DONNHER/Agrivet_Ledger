import { useEffect, useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  History,
  PackageCheck,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { formatDateTime, formatPHP } from '../../lib/productAssets';
import { roundCurrency } from '../../lib/domainRules';
import { toast } from '../../stores/toast-store';
import type { PosReturnRecord, Sale, SaleItem } from '../../types/domain';
import { ConfirmDialog, type ConfirmDetailRow } from '../../components/ui/ConfirmDialog';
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

export function PosSalesReturnsLedger({
  offlineMode,
  onPreviewReceipt,
}: {
  offlineMode: boolean;
  onPreviewReceipt: (sale: Sale) => void;
}) {
  const queryClient = useQueryClient();
  const [ledgerView, setLedgerView] = useState<'sales' | 'returns'>('sales');

  // Sales ledger filters & pagination
  const [salesSearchInput, setSalesSearchInput] = useState('');
  const [salesSearch, setSalesSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('');
  const [salesPage, setSalesPage] = useState(1);
  const [salesPerPage, setSalesPerPage] = useState(10);

  // Returns ledger filters & pagination
  const [returnsSearchInput, setReturnsSearchInput] = useState('');
  const [returnsSearch, setReturnsSearch] = useState('');
  const [returnsPage, setReturnsPage] = useState(1);
  const [returnsPerPage, setReturnsPerPage] = useState(10);

  // Return processor state (supports partial & full per-item returns)
  const [returningSale, setReturningSale] = useState<Sale | null>(null);
  const [selectedQtyByItem, setSelectedQtyByItem] = useState<Record<string, string>>({});
  const [selectedFlagByItem, setSelectedFlagByItem] = useState<Record<string, boolean>>({});
  const [returnReason, setReturnReason] = useState('Damaged packaging on delivery');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [returnError, setReturnError] = useState<string | null>(null);
  const [lastReturnResult, setLastReturnResult] = useState<ReturnProcessResult | null>(null);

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
    queryKey: ['pos-sales', salesSearch, statusFilter, paymentFilter, salesPage, salesPerPage],
    enabled: !offlineMode && ledgerView === 'sales',
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(salesPage),
        per_page: String(salesPerPage),
      });
      if (salesSearch) params.set('q', salesSearch);
      if (statusFilter) params.set('status', statusFilter);
      if (paymentFilter) params.set('payment_method', paymentFilter);
      return apiRequest<Sale[]>(`/pos/sales?${params.toString()}`);
    },
  });

  const returnsQuery = useQuery({
    queryKey: ['pos-returns', returnsSearch, returnsPage, returnsPerPage],
    enabled: !offlineMode && ledgerView === 'returns',
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(returnsPage),
        per_page: String(returnsPerPage),
      });
      if (returnsSearch) params.set('q', returnsSearch);
      return apiRequest<PosReturnRecord[]>(`/pos/returns?${params.toString()}`);
    },
  });

  function openReturnProcessor(sale: Sale) {
    setReturningSale(sale);
    setReturnError(null);
    setReturnReason('Damaged packaging on delivery');
    const qtyMap: Record<string, string> = {};
    const flagMap: Record<string, boolean> = {};
    for (const item of sale.items) {
      const rem = getRemainingQty(item);
      qtyMap[item.id] = rem > 0 ? String(rem) : '0';
      flagMap[item.id] = rem > 0;
    }
    setSelectedQtyByItem(qtyMap);
    setSelectedFlagByItem(flagMap);
  }

  function resetAllRemaining() {
    if (!returningSale) return;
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

  const returnMutation = useMutation({
    mutationFn: async () => {
      if (!returningSale) throw new Error('No sale selected.');
      const res = await apiRequest<ReturnProcessResult>('/pos/returns', {
        method: 'POST',
        body: JSON.stringify({
          sale_id: returningSale.id,
          reason: returnReason.trim(),
          items: draftReturnLines.map((l) => ({
            sale_item_id: l.item.id,
            quantity: l.quantity,
          })),
        }),
      });
      return res.data;
    },
    onSuccess: (res) => {
      setConfirmOpen(false);
      setReturningSale(null);
      setReturnError(null);
      setLastReturnResult(res);
      toast.success(
        `Return ${res.id} processed: ${formatPHP(res.refund_total)} refunded and +${res.total_base_restored} base units restored.`
      );
      for (const key of [
        'pos-sales',
        'pos-returns',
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
      setConfirmOpen(false);
      setReturnError(err instanceof ApiError ? err.message : 'Unable to process return.');
    },
  });

  const salesRows = salesQuery.data?.data || [];
  const salesMeta = (salesQuery.data?.meta as SalesMeta | undefined) || {};
  const returnsRows = returnsQuery.data?.data || [];
  const returnsMeta = (returnsQuery.data?.meta as SalesMeta | undefined) || {};
  const summary =
    (ledgerView === 'sales' ? salesMeta.summary : returnsMeta.summary) ??
    salesMeta.summary ??
    returnsMeta.summary;

  const confirmDetails: ConfirmDetailRow[] = returningSale
    ? [
        { label: 'Original Sale', value: returningSale.sale_number },
        {
          label: 'Items to Return',
          value: draftReturnLines
            .map((l) => `${l.quantity}× ${l.item.unit_name} ${l.item.product_name}`)
            .join('; '),
        },
        {
          label: 'Base Stock Restored',
          value: draftReturnLines
            .map((l) => `+${l.quantityBase} ${l.item.base_unit || 'kg'} (${l.item.sku})`)
            .join(', '),
        },
        { label: 'Refund to Customer', value: formatPHP(draftRefundTotal) },
        { label: 'Reason', value: returnReason.trim() },
      ]
    : [];

  return (
    <div className="space-y-5">
      {/* Live KPI Summary Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
      </div>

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
              POS Sales &amp; Returns Ledger
            </h2>
            <p className="text-xs text-[#64748B]">
              Process full or partial returns to refund customers and restore base-unit inventory balances
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-[#E2E8E4] bg-[#F7F9F8] p-1">
              <button
                type="button"
                onClick={() => setLedgerView('sales')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  ledgerView === 'sales'
                    ? 'bg-[#15803D] text-white'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                <Receipt className="h-3.5 w-3.5" />
                Sales Ledger ({summary?.sales_count ?? salesMeta.total ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setLedgerView('returns')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  ledgerView === 'returns'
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
                if (ledgerView === 'sales') void salesQuery.refetch();
                else void returnsQuery.refetch();
              }}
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

            {salesQuery.isLoading ? (
              <div className="p-5">
                <LoadingSkeleton rows={4} />
              </div>
            ) : salesQuery.isError ? (
              <div className="p-5">
                <ErrorState
                  message={(salesQuery.error as Error).message}
                  onRetry={() => salesQuery.refetch()}
                />
              </div>
            ) : salesRows.length === 0 ? (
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
                    {salesRows.map((sale) => {
                      const canReturn = sale.status !== 'returned' && sale.items.some((i) => getRemainingQty(i) > 0);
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
                                sale.status === 'completed'
                                  ? 'green'
                                  : sale.status === 'partially_returned'
                                  ? 'amber'
                                  : 'neutral'
                              }
                              label={sale.status.replace('_', ' ')}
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
                              {canReturn ? (
                                <button
                                  type="button"
                                  onClick={() => openReturnProcessor(sale)}
                                  className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50/60 px-2.5 py-1 text-xs font-medium text-[#B91C1C] hover:bg-red-100"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  {sale.status === 'partially_returned' ? 'Return More' : 'Return'}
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
                  page={salesPage}
                  perPage={salesPerPage}
                  total={salesMeta.total ?? salesRows.length}
                  totalPages={salesMeta.total_pages ?? 1}
                  itemCount={salesRows.length}
                  isFetching={salesQuery.isFetching}
                  onPageChange={setSalesPage}
                  onPerPageChange={(next) => {
                    setSalesPerPage(next);
                    setSalesPage(1);
                  }}
                />
              </div>
            )}

            {/* Interactive Per-Item Partial/Full Return Processor */}
            {returningSale ? (
              <div className="border-t-2 border-amber-300 bg-[#FFFDF7] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold text-[#0F172A]">
                      Process Return &amp; Refund — {returningSale.sale_number}
                    </h3>
                    <p className="text-xs text-[#64748B]">
                      Select the items and quantities to return. Base-unit stock will be restored immediately to warehouse balances.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={resetAllRemaining}
                      className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#334155] hover:border-[#15803D]"
                    >
                      Select All Remaining
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReturningSale(null);
                        setReturnError(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#64748B] hover:text-[#0F172A]"
                    >
                      <X className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                  </div>
                </div>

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
                        <th className="px-3 py-2.5 w-10">Return</th>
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
                                disabled={rem <= 0}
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
                                disabled={!checked || rem <= 0}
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

                {/* Quick Reason Presets + Custom Reason */}
                <div className="space-y-2">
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
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <input
                      type="text"
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                      placeholder="Enter return reason (minimum 3 characters)..."
                      className="flex-1 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs text-[#0F172A]"
                    />
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="text-right font-mono text-xs tabular-nums">
                        <div className="font-bold text-[#B91C1C]">Refund: {formatPHP(draftRefundTotal)}</div>
                        <div className="text-[11px] text-[#15803D]">Restore: +{draftBaseRestored} base units</div>
                      </div>
                      <button
                        type="button"
                        disabled={
                          returnMutation.isPending ||
                          draftReturnLines.length === 0 ||
                          returnReason.trim().length < 3
                        }
                        onClick={() => {
                          setReturnError(null);
                          setConfirmOpen(true);
                        }}
                        className="rounded-lg bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        {returnMutation.isPending ? 'Processing…' : 'Confirm Refund & Restore Stock'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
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

            {returnsQuery.isLoading ? (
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

      <ConfirmDialog
        open={confirmOpen}
        title="Confirm Customer Refund & Stock Restoration"
        description="This will record the return in the ledger, issue the refund total, and immediately restore the base-unit stock quantities back into central warehouse balances."
        details={confirmDetails}
        confirmLabel="Confirm Refund & Restore Stock"
        tone="red"
        isPending={returnMutation.isPending}
        onConfirm={() => returnMutation.mutate()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
