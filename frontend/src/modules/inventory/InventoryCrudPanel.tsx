import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit3, Eye, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { formatDateTime, formatPHP } from '../../lib/productAssets';
import { useUnsavedChangesWarning } from '../../lib/formUx';
import { useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';
import type { AuditLog, Category, Product, Supplier } from '../../types/domain';
import { isCode128LabelValue } from '../../components/pos/Code128BarcodeSvg';
import { AdvancedDataTable, type TableColumn } from '../../components/ui/AdvancedDataTable';
import { PasswordConfirmModal, type ImpactRow } from '../../components/ui/PasswordConfirmModal';
import { RecordDetailDialog, type RecordDetailSpec } from '../../components/ui/RecordDetailDialog';
import { LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';
import { ProductStockActions } from './ProductStockActions';

function stockStatus(product: Product): { label: string; tone: 'red' | 'amber' | 'green'; value: string } {
  if (product.deleted_at) return { label: 'Deleted', tone: 'red', value: 'deleted' };
  if (product.status === 'inactive') return { label: 'Inactive', tone: 'red', value: 'inactive' };
  if (product.stock_base <= 0) return { label: 'Out of stock', tone: 'red', value: 'out_of_stock' };
  if (product.stock_base < 200) return { label: 'Low stock', tone: 'amber', value: 'low_stock' };
  return { label: 'In stock', tone: 'green', value: 'active' };
}

export function InventoryCrudPanel({
  location,
  categories,
  suppliers,
  canEdit,
  isAdmin,
  headerActions,
  onShowBarcode,
}: {
  location: { id: string; name: string };
  categories: Category[];
  suppliers: Supplier[];
  canEdit: boolean;
  isAdmin: boolean;
  headerActions?: ReactNode;
  onShowBarcode: (product: Product) => void;
}) {
  const queryClient = useQueryClient();
  const workspaceFocus = useAppStore((s) => s.workspaceFocus);
  const clearWorkspaceFocus = useAppStore((s) => s.clearWorkspaceFocus);
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);

  useEffect(() => {
    if (workspaceFocus?.workspace !== 'inventory') return;
    if (workspaceFocus.query !== undefined) {
      setSearchInput(workspaceFocus.query);
      setDebouncedSearch(workspaceFocus.query.trim());
    }
    if (workspaceFocus.status !== undefined) {
      setStatusFilter(workspaceFocus.status);
    }
    setPage(1);
    clearWorkspaceFocus();
  }, [workspaceFocus, clearWorkspaceFocus]);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 220);
    return () => clearTimeout(t);
  }, [searchInput]);

  // Edit product modal state
  const [editing, setEditing] = useState<Product | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editBarcode, setEditBarcode] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editCost, setEditCost] = useState('');
  const [editStatus, setEditStatus] = useState<'active' | 'inactive'>('active');
  const [editError, setEditError] = useState<string | null>(null);
  const [changedFields, setChangedFields] = useState<string[]>([]);

  // Detail & audit trail drawer
  const [detailId, setDetailId] = useState<string | null>(null);
  const [readonlyDetail, setReadonlyDetail] = useState<RecordDetailSpec | null>(null);

  function handleProductRowClick(p: Product) {
    if (canEdit) {
      setDetailId(p.id);
      return;
    }
    setReadonlyDetail({
      title: p.name,
      subtitle: `SKU ${p.sku}${p.barcode ? ` · Barcode ${p.barcode}` : ''}`,
      badge: stockStatus(p),
      fields: [
        { label: 'SKU', value: p.sku, mono: true },
        { label: 'Barcode', value: p.barcode || '—', mono: true },
        { label: 'Category', value: p.category_name || p.category_id },
        { label: 'Stock on Hand', value: `${p.stock_base.toLocaleString()} ${p.base_unit}`, mono: true },
        { label: 'Cost / ' + p.base_unit, value: formatPHP(p.cost_price), mono: true },
        {
          label: 'Selling Units',
          value: p.units.map((u) => `${u.unit_name} (${u.conversion_factor} ${p.base_unit}) · ${formatPHP(u.selling_price)}`).join(' | '),
          fullWidth: true,
        },
        ...(p.description ? [{ label: 'Description', value: p.description, fullWidth: true }] : []),
      ],
    });
  }

  // Soft delete / bulk modal
  const [confirmAction, setConfirmAction] = useState<{
    kind: 'single' | 'bulk';
    ids: string[];
    action: 'delete' | 'activate' | 'deactivate';
    title: string;
    description: string;
    impacts: ImpactRow[];
    requirePassword: boolean;
  } | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const editDirty = Boolean(
    editing &&
      (editName !== editing.name ||
        editCategory !== editing.category_id ||
        editBarcode !== (editing.barcode || '') ||
        editDescription !== editing.description ||
        Number(editCost) !== editing.cost_price ||
        editStatus !== editing.status)
  );
  useUnsavedChangesWarning(editDirty);

  const productsQuery = useQuery({
    queryKey: ['products-catalog-full', location.id, includeDeleted, categoryFilter, statusFilter, debouncedSearch, page, perPage],
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(page),
        per_page: String(perPage),
      });
      params.set('location_id', location.id);
      if (includeDeleted) params.set('include_deleted', '1');
      if (categoryFilter) params.set('category_id', categoryFilter);
      if (statusFilter) params.set('status', statusFilter);
      if (debouncedSearch) params.set('q', debouncedSearch);
      return apiRequest<Product[]>(`/products?${params.toString()}`);
    },
  });

  const historyQuery = useQuery({
    queryKey: ['product-history', detailId, location.id],
    enabled: Boolean(detailId),
    queryFn: async () =>
      (await apiRequest<{ product: Product; audit_logs: AuditLog[] }>(`/products/${detailId}/history?location_id=${encodeURIComponent(location.id)}`)).data,
  });

  const updateMutation = useMutation({
    mutationFn: async () =>
      apiRequest<Product>(`/products/${editing!.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName,
          category_id: editCategory,
          barcode: editBarcode.trim() || null,
          description: editDescription,
          cost_price: Number(editCost),
          status: editStatus,
          version: editing?.version ?? 1,
        }),
      }),
    onSuccess: (res) => {
      const diffs: string[] = [];
      if (editing) {
        if (editName !== editing.name) diffs.push('Name');
        if (editCategory !== editing.category_id) diffs.push('Category');
        if (Number(editCost) !== editing.cost_price) diffs.push('Cost Price');
        if (editStatus !== editing.status) diffs.push('Status');
        if (res.data.barcode !== editing.barcode) {
          diffs.push('Barcode');
          onShowBarcode(res.data);
        }
      }
      setChangedFields(diffs);
      toast.success(
        diffs.length > 0 ? `${res.message} Changed: ${diffs.join(', ')}.` : res.message
      );
      setEditing(null);
      setEditError(null);
      queryClient.invalidateQueries({ queryKey: ['products-catalog-full'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-balances'] });
      queryClient.invalidateQueries({ queryKey: ['pos-catalog-cache'] });
      queryClient.invalidateQueries({ queryKey: ['pos-product-search'] });
    },
    onError: (err) => {
      setEditError(err instanceof ApiError ? err.message : 'Update failed.');
    },
  });

  const deleteOrBulkMutation = useMutation({
    mutationFn: async ({ password }: { password: string }) => {
      if (!confirmAction) return;
      if (confirmAction.kind === 'single') {
        return apiRequest(`/products/${confirmAction.ids[0]}`, {
          method: 'DELETE',
          body: JSON.stringify({ confirm_password: password }),
        });
      }
      return apiRequest('/products/bulk', {
        method: 'POST',
        body: JSON.stringify({
          action: confirmAction.action,
          ids: confirmAction.ids,
          ...(confirmAction.action === 'delete' ? { confirm_password: password } : {}),
        }),
      });
    },
    onSuccess: (res) => {
      toast.success(res?.message || 'Action completed.');
      setConfirmAction(null);
      setConfirmError(null);
      queryClient.invalidateQueries({ queryKey: ['products-catalog-full'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-balances'] });
    },
    onError: (err) => {
      setConfirmError(err instanceof ApiError ? err.message : 'Action failed.');
    },
  });

  const restoreMutation = useMutation({
    mutationFn: async (id: string) => apiRequest(`/products/${id}/restore`, { method: 'POST' }),
    onSuccess: (res) => {
      toast.success(res.message);
      queryClient.invalidateQueries({ queryKey: ['products-catalog-full'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-balances'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Restore failed.'),
  });

  function openEdit(p: Product) {
    setEditing(p);
    setEditName(p.name);
    setEditCategory(p.category_id);
    setEditBarcode(p.barcode || '');
    setEditDescription(p.description);
    setEditCost(String(p.cost_price));
    setEditStatus(p.status);
    setEditError(null);
  }

  async function requestSoftDelete(p: Product) {
    setConfirmError(null);
    let impacts: ImpactRow[] = [
      { label: 'Product', value: `${p.name} (${p.sku})` },
      { label: 'Current Stock', value: `${p.stock_base} ${p.base_unit}` },
    ];
    try {
      const info = (
        await apiRequest<{
          sale_items_count: number;
          order_items_count: number;
          movements_count: number;
        }>(`/products/${p.id}/cascade`)
      ).data;
      impacts = [
        ...impacts,
        { label: 'Historical POS Sale Lines', value: String(info.sale_items_count) },
        { label: 'Online Pre-Order Lines', value: String(info.order_items_count) },
        { label: 'Inventory Movements', value: String(info.movements_count) },
      ];
    } catch {
      // fallback
    }
    setConfirmAction({
      kind: 'single',
      ids: [p.id],
      action: 'delete',
      title: 'Confirm Product Soft-Delete',
      description:
        'Soft-deleting hides this product from POS & Online Shop while keeping historical sales and ledger records intact. Administrators can restore it anytime.',
      impacts,
      requirePassword: true,
    });
  }

  function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    updateMutation.mutate();
  }

  if (productsQuery.isLoading) return <LoadingSkeleton rows={5} />;

  const filtered = productsQuery.data?.data || [];
  const meta = (productsQuery.data?.meta as {
    total?: number;
    total_pages?: number;
  } | undefined) || {};

  const columns: TableColumn<Product>[] = [
    {
      key: 'name',
      label: 'Product & SKU',
      exportValue: (p) => `${p.name} (${p.sku})`,
      sortValue: (p) => p.name,
      render: (p) => (
        <div>
          <div className="flex items-center gap-1.5 font-medium text-[#0F172A]">
            <span>{p.name}</span>
            {p.deleted_at ? <StatusLabel tone="red" label="Deleted" /> : null}
          </div>
          <div className="font-mono text-[11px] text-[#64748B]">
            {p.sku}
            {p.barcode && isCode128LabelValue(p.barcode) && (
              <button
                type="button"
                aria-label={`Show barcode for ${p.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  onShowBarcode(p);
                }}
                className="ml-2 text-[#15803D] underline underline-offset-2 hover:text-[#14532D]"
              >
                {p.barcode}
              </button>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'category_name',
      label: 'Category',
      exportValue: (p) => p.category_name || p.category_id,
      render: (p) => <span className="text-[#475569]">{p.category_name || '—'}</span>,
    },
    {
      key: 'units',
      label: 'Selling Units',
      sortable: false,
      exportValue: (p) => p.units.map((u) => `${u.unit_name}: ${u.selling_price}`).join(' | '),
      render: (p) => (
        <div className="space-y-0.5 font-mono text-[11px] text-[#334155]">
          {p.units.map((u) => (
            <div key={u.id}>
              {u.unit_name} ({u.conversion_factor} {p.base_unit}) · {formatPHP(u.selling_price)}
            </div>
          ))}
        </div>
      ),
    },
    {
      key: 'stock_base',
      label: 'Base Balance',
      align: 'right',
      exportValue: (p) => p.stock_base,
      sortValue: (p) => p.stock_base,
      render: (p) => (
        <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
          {p.stock_base.toLocaleString()} {p.base_unit}
        </span>
      ),
    },
    {
      key: 'cost_price',
      label: 'Base Unit Cost',
      align: 'right',
      exportValue: (p) => p.cost_price,
      sortValue: (p) => p.cost_price,
      render: (p) => <span className="font-mono text-[#475569] tabular-nums">{formatPHP(p.cost_price)}</span>,
    },
    {
      key: 'status',
      label: 'Status',
      align: 'right',
      exportValue: (p) => stockStatus(p).value,
      render: (p) => {
        const { tone, label } = stockStatus(p);
        return <StatusLabel tone={tone} label={label} />;
      },
    },
    ...(canEdit
      ? [
          {
            key: 'actions',
            label: 'Actions',
            align: 'right' as const,
            render: (p: Product) =>
              p.deleted_at ? (
                isAdmin ? (
                  <button
                    type="button"
                    onClick={() => restoreMutation.mutate(p.id)}
                    className="inline-flex items-center gap-1 rounded border border-[#15803D] px-2.5 py-1 text-xs font-medium text-[#15803D] hover:bg-emerald-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Restore
                  </button>
                ) : (
                  <span className="text-[11px] text-[#94A3B8]">Deleted</span>
                )
              ) : (
                <div className="inline-flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDetailId(p.id)}
                    className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] px-2 py-1 text-[11px] font-medium text-[#334155] hover:border-[#15803D]"
                  >
                    <Eye className="h-3 w-3" /> Audit
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(p)}
                    className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] px-2 py-1 text-[11px] font-medium text-[#334155] hover:border-[#15803D]"
                  >
                    <Edit3 className="h-3 w-3" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void requestSoftDelete(p)}
                    className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-[#DC2626] hover:bg-red-50"
                  >
                    <Trash2 className="h-3 w-3" /> Delete
                  </button>
                </div>
              ),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-4">
      {changedFields.length > 0 ? (
        <div
          role="status"
          className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-[#14532D]"
        >
          <span>
            Last update highlighted changed fields: <strong>{changedFields.join(', ')}</strong> (logged in audit trail).
          </span>
          <button type="button" onClick={() => setChangedFields([])} className="underline">
            Dismiss
          </button>
        </div>
      ) : null}

      {productsQuery.isError && <p role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
        Could not refresh branch stock. {productsQuery.error.message}
      </p>}
      <AdvancedDataTable
        tableId="inventory_balances"
        title="Products & Inventory"
        subtitle={location.name}
        rows={filtered}
        columns={columns}
        exportFilename="argivit-inventory-view"
        headerActions={<>
          {headerActions}
          <button type="button" onClick={() => productsQuery.refetch()} disabled={productsQuery.isFetching}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] px-2.5 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-50">
            <RefreshCw aria-hidden="true" className={productsQuery.isFetching ? 'h-3.5 w-3.5 motion-safe:animate-spin' : 'h-3.5 w-3.5'} /> Refresh stock
          </button>
        </>}
        hideExportButtons
        onRowClick={handleProductRowClick}
        rowClassName={(p) => (p.deleted_at ? 'bg-red-50/40' : 'hover:bg-[#F7F9F8]/70')}
        serverPagination={{
          page,
          perPage,
          total: meta.total ?? filtered.length,
          totalPages: meta.total_pages ?? 1,
          isFetching: productsQuery.isFetching,
          search: searchInput,
          onSearchChange: setSearchInput,
          onPageChange: setPage,
          onPerPageChange: (next) => {
            setPerPage(next);
            setPage(1);
          },
        }}
        filterBar={
          <>
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter by stock status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">All Statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="low">Low or out of stock (&lt;200 base units)</option>
            </select>
            {isAdmin ? (
              <label className="inline-flex items-center gap-1.5 text-xs text-[#475569]">
                <input
                  type="checkbox"
                  checked={includeDeleted}
                  onChange={(e) => {
                    setIncludeDeleted(e.target.checked);
                    setPage(1);
                  }}
                  className="accent-[#15803D]"
                />
                Show Deleted (Trash)
              </label>
            ) : null}
          </>
        }
        bulkActions={
          canEdit
            ? [
                {
                  id: 'activate',
                  label: 'Set Active',
                  onExecute: (sel) =>
                    setConfirmAction({
                      kind: 'bulk',
                      ids: sel.map((s) => s.id),
                      action: 'activate',
                      title: 'Confirm Bulk Activate Products',
                      description: `Mark ${sel.length} selected product(s) as active.`,
                      impacts: [{ label: 'Products Affected', value: String(sel.length) }],
                      requirePassword: false,
                    }),
                },
                {
                  id: 'deactivate',
                  label: 'Set Inactive',
                  onExecute: (sel) =>
                    setConfirmAction({
                      kind: 'bulk',
                      ids: sel.map((s) => s.id),
                      action: 'deactivate',
                      title: 'Confirm Bulk Deactivate Products',
                      description: `Mark ${sel.length} selected product(s) as inactive so they cannot be ordered.`,
                      impacts: [{ label: 'Products Affected', value: String(sel.length) }],
                      requirePassword: false,
                    }),
                },
                {
                  id: 'delete',
                  label: 'Soft-Delete Selected',
                  tone: 'danger',
                  onExecute: (sel) =>
                    setConfirmAction({
                      kind: 'bulk',
                      ids: sel.map((s) => s.id),
                      action: 'delete',
                      title: 'Confirm Bulk Product Soft-Delete',
                      description: `Soft-delete ${sel.length} selected product(s). Historical sales and movements are preserved.`,
                      impacts: [
                        { label: 'Products Soft-Deleted', value: String(sel.length) },
                        {
                          label: 'Combined Stock on Hand',
                          value: Array.from(sel.reduce((totals, product) => {
                            totals.set(product.base_unit, (totals.get(product.base_unit) ?? 0) + product.stock_base);
                            return totals;
                          }, new Map<string, number>()), ([unit, quantity]) =>
                            quantity.toLocaleString('en-PH', { maximumFractionDigits: 4 }) + ' ' + unit,
                          ).join(' · '),
                        },
                      ],
                      requirePassword: true,
                    }),
                },
              ]
            : []
        }
      />

      {/* Product Detail + Audit Trail Modal */}
      {detailId ? (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4">
          <div className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-2xl border border-[#E2E8E4] bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-[#E2E8E4] pb-3">
              <div>
                <h3 className="font-display text-base font-semibold text-[#0F172A]">
                  Product Detail & Audit Trail
                </h3>
                <p className="text-xs text-[#64748B]">Complete field change history (old → new values)</p>
              </div>
              <button type="button" aria-label="Close product details" onClick={() => setDetailId(null)} className="rounded p-1 text-[#64748B]">
                <X className="h-4 w-4" />
              </button>
            </div>
            {historyQuery.isLoading ? (
              <LoadingSkeleton rows={4} />
            ) : historyQuery.data ? (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#E2E8E4] bg-[#F7F9F8] p-3.5">
                  <div>
                    <div className="text-[#64748B]">Product Name</div>
                    <div className="font-semibold text-[#0F172A]">{historyQuery.data.product.name}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">SKU / Version</div>
                    <div className="font-mono text-[#0F172A]">
                      {historyQuery.data.product.sku} · v{historyQuery.data.product.version ?? 1}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Cost / {historyQuery.data.product.base_unit}</div>
                    <div className="font-mono font-semibold">{formatPHP(historyQuery.data.product.cost_price)}</div>
                  </div>
                  <div>
                    <div className="text-[#64748B]">Base Stock</div>
                    <div className="font-mono font-semibold">{historyQuery.data.product.stock_base} {historyQuery.data.product.base_unit}</div>
                  </div>
                </div>

                <ProductStockActions key={detailId} product={historyQuery.data.product} suppliers={suppliers} location={location} />

                <div className="space-y-2">
                  <div className="font-semibold text-[#334155]">Audit Trail ({historyQuery.data.audit_logs.length})</div>
                  {historyQuery.data.audit_logs.length === 0 ? (
                    <div className="text-[#64748B]">No audit history logged for this product yet.</div>
                  ) : (
                    historyQuery.data.audit_logs.map((log) => (
                      <div key={log.id} className="rounded-lg border border-[#E2E8E4] p-3 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-[#15803D]">{log.action}</span>
                          <span className="font-mono text-[11px] text-[#64748B]">{formatDateTime(log.created_at)}</span>
                        </div>
                        <div className="text-[#475569]">Actor: {log.actor_name}</div>
                        <pre className="overflow-x-auto rounded bg-[#F7F9F8] p-2 font-mono text-[11px] text-[#0F172A]">
                          {JSON.stringify(log.metadata, null, 2)}
                        </pre>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Edit Product Modal (with Optimistic Locking) */}
      {editing ? (
        <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-lg rounded-2xl border border-[#E2E8E4] bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-base font-semibold text-[#0F172A]">
                  Edit Product — {editing.sku}
                </h3>
                <p className="font-mono text-[11px] text-[#64748B]">
                  Optimistic Lock Version: v{editing.version ?? 1}
                </p>
              </div>
              <button type="button" onClick={() => setEditing(null)} className="rounded p-1 text-[#64748B]">
                <X className="h-4 w-4" />
              </button>
            </div>

            {editError ? (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#991B1B]">
                {editError}
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#334155]">
                  Product Name <span className="text-[#DC2626]">*</span>
                  {editName !== editing.name ? (
                    <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-[#92400E]">Modified</span>
                  ) : null}
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#334155]">
                  Category <span className="text-[#DC2626]">*</span>
                </label>
                <select
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#334155]">
                  Cost / {editing.base_unit} (₱) <span className="text-[#DC2626]">*</span>
                  {Number(editCost) !== editing.cost_price ? (
                    <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-[#92400E]">Modified</span>
                  ) : null}
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={editCost}
                  onChange={(e) => setEditCost(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label htmlFor="edit-product-barcode" className="block text-xs font-medium text-[#334155]">Barcode</label>
                <input
                  id="edit-product-barcode"
                  type="text"
                  value={editBarcode}
                  onChange={(e) => setEditBarcode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.preventDefault();
                  }}
                  maxLength={32}
                  pattern={'[\\x20-\\x7E]{3,32}'}
                  aria-describedby="edit-product-barcode-help"
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                />
                <p id="edit-product-barcode-help" className="mt-1 text-xs text-slate-600">
                  Scan a supplier label or leave blank to keep the current barcode.
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#334155]">Status</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as 'active' | 'inactive')}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-[#334155]">
                  Description <span className="text-[#DC2626]">*</span>
                </label>
                <textarea
                  rows={2}
                  required
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium text-[#334155]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={updateMutation.isPending}
                className="rounded-lg bg-[#15803D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
              >
                {updateMutation.isPending ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      <PasswordConfirmModal
        open={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        description={confirmAction?.description || ''}
        impacts={confirmAction?.impacts || []}
        requirePassword={confirmAction?.requirePassword ?? true}
        confirmLabel={confirmAction?.action === 'delete' ? 'Confirm Soft-Delete' : 'Confirm Action'}
        tone={confirmAction?.action === 'delete' ? 'red' : 'amber'}
        pending={deleteOrBulkMutation.isPending}
        error={confirmError}
        onCancel={() => {
          setConfirmAction(null);
          setConfirmError(null);
        }}
        onConfirm={(password) => deleteOrBulkMutation.mutate({ password })}
      />

      <RecordDetailDialog detail={readonlyDetail} onClose={() => setReadonlyDetail(null)} />
    </div>
  );
}
