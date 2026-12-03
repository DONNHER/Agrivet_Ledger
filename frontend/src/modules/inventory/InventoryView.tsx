import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  FileSpreadsheet,
  PackagePlus,
  Printer,
  ScanBarcode,
  X,
} from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { formatDateTime, formatPHP } from '../../lib/productAssets';
import { useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';
import type { Category, InventoryMovement, Product, Supplier } from '../../types/domain';
import { ProductImportExportPanel } from '../../components/inventory/ProductImportExportPanel';
import { Code128BarcodeSvg, isCode128LabelValue } from '../../components/pos/Code128BarcodeSvg';
import { ConfirmDialog, type ConfirmDetailRow } from '../../components/ui/ConfirmDialog';
import { PaginationBar, type PaginationMeta } from '../../components/ui/PaginationBar';
import { RecordDetailDialog, type RecordDetailSpec } from '../../components/ui/RecordDetailDialog';
import { ErrorState, LoadingSkeleton } from '../../components/ui/StateViews';
import { InventoryCrudPanel } from './InventoryCrudPanel';
import { EMPTY_STAFF_ACCOUNT, StaffAccountFields, staffFormError, type StaffAccountInput } from './BranchStaffView';

const INVENTORY_PAGE_SIZE = 8;
type InventoryLocation = { id: string; name: string; location_type: string; address: string | null; has_manager: boolean };

const MAIN_BRANCH: InventoryLocation = { id: 'loc-main', name: 'Main Branch', location_type: 'warehouse', address: null, has_manager: false };

export function InventoryView() {
  const queryClient = useQueryClient();
  const role = useAppStore((s) => s.session?.user.role);
  const assignedLocation = useAppStore((s) => s.session?.user.location_id);
  const navigateToWorkspace = useAppStore((s) => s.navigateToWorkspace);
  const [selectedMovementDetail, setSelectedMovementDetail] = useState<RecordDetailSpec | null>(null);
  const canViewBalances = role === 'admin' || role === 'cashier';
  const canViewMovements = role === 'admin' || role === 'manager';
  const canEdit = role === 'admin' || role === 'manager';
  const canCreateProduct = role === 'admin' || role === 'manager' || role === 'cashier';
  const defaultTab: 'balances' | 'movements' = canViewBalances ? 'balances' : 'movements';

  const rawTab = useAppStore((s) => s.subTabs.inventory);
  const setWorkspaceSubTab = useAppStore((s) => s.setWorkspaceSubTab);
  const tab: 'balances' | 'movements' | 'import-export' =
    rawTab === 'movements' && canViewMovements
      ? 'movements'
      : rawTab === 'import-export' && canEdit
      ? 'import-export'
      : rawTab === 'balances' && canViewBalances
      ? 'balances'
      : defaultTab;
  const setTab = (next: 'balances' | 'movements' | 'import-export') =>
    setWorkspaceSubTab('inventory', next);
  const [createOpen, setCreateOpen] = useState(false);
  const [branch, setBranch] = useState(MAIN_BRANCH);
  const [branchForm, setBranchForm] = useState<'create' | 'edit' | null>(null);
  const [branchName, setBranchName] = useState('');
  const [branchAddress, setBranchAddress] = useState('');
  const [managerDetails, setManagerDetails] = useState(EMPTY_STAFF_ACCOUNT);
  const locationId = role === 'admin' ? branch.id : (assignedLocation ?? MAIN_BRANCH.id);
  const locationQuery = locationId === MAIN_BRANCH.id ? '' : '&location_id=' + encodeURIComponent(locationId);
  const [balancePage] = useState(1);
  const [movementsPage, setMovementsPage] = useState(1);
  const [movementType, setMovementType] = useState('');
  const [movementSearch, setMovementSearch] = useState('');
  const [movementQuery, setMovementQuery] = useState('');
  const [movementsPerPage, setMovementsPerPage] = useState(10);
  const setFeedback = (next: { tone: 'green' | 'red'; text: string } | null) => {
    if (next) toast.feedback(next.tone, next.text);
  };
  const [confirmCreate, setConfirmCreate] = useState(false);

  useEffect(() => {
    if (!createOpen || confirmCreate) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setCreateOpen(false);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [createOpen, confirmCreate]);

  // Create Product form state
  const [newName, setNewName] = useState('');
  const [newSku, setNewSku] = useState('');
  const [newBarcode, setNewBarcode] = useState('');
  const [labelProduct, setLabelProduct] = useState<Product | null>(null);
  const labelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (labelProduct) labelRef.current?.scrollIntoView({ block: 'nearest' });
  }, [labelProduct]);
  const [newCatId, setNewCatId] = useState('cat-fert');
  const [newDesc, setNewDesc] = useState('');
  const [newBaseUnit, setNewBaseUnit] = useState('kg');
  const [newCost, setNewCost] = useState('');
  const [newRetailPrice, setNewRetailPrice] = useState('');
  const [newOpeningStock, setNewOpeningStock] = useState('0');
  const [includeBulk, setIncludeBulk] = useState(false);
  const [bulkName, setBulkName] = useState('');
  const [bulkFactor, setBulkFactor] = useState('');
  const [bulkPrice, setBulkPrice] = useState('');
  const newUnits = [
    {
      unit_name: newBaseUnit,
      conversion_factor: 1,
      selling_price: Number(newRetailPrice),
      is_default: !includeBulk,
    },
    ...(includeBulk ? [{
      unit_name: bulkName.trim(),
      conversion_factor: Number(bulkFactor),
      selling_price: Number(bulkPrice),
      is_default: true,
    }] : []),
  ];

  const balancesQuery = useQuery({
    queryKey: ['inventory-balances', locationId, balancePage],
    enabled: canViewBalances && tab === 'balances',
    queryFn: async () =>
      apiRequest<Product[]>(
        `/inventory/balances?page=${balancePage}&per_page=${INVENTORY_PAGE_SIZE}${locationQuery}`
      ),
  });

  const allProductsQuery = useQuery({
    queryKey: ['inventory-all-products'],
    enabled: tab === 'import-export',
    queryFn: async () => (await apiRequest<Product[]>('/products')).data,
  });

  const metaQuery = useQuery({
    queryKey: ['inventory-meta'],
    queryFn: async () =>
      (await apiRequest<{ categories: Category[]; suppliers: Supplier[]; locations: InventoryLocation[] }>('/inventory/meta')).data,
  });

  const movementsQuery = useQuery({
    queryKey: ['inventory-movements', locationId, movementsPage, movementsPerPage, movementType, movementQuery],
    enabled: canViewMovements && tab === 'movements',
    placeholderData: (previous, query) => query?.queryKey[1] === locationId ? previous : undefined,
    queryFn: async () =>
      apiRequest<InventoryMovement[]>(
        `/inventory/movements?page=${movementsPage}&per_page=${movementsPerPage}${locationQuery}&movement_type=${encodeURIComponent(movementType)}&q=${encodeURIComponent(movementQuery)}`
      ),
  });

  const locations = metaQuery.data?.locations ?? [];
  const branches = [
    { ...MAIN_BRANCH, ...locations.find((location) => location.id === MAIN_BRANCH.id), name: MAIN_BRANCH.name },
    ...locations.filter((location) => location.location_type === 'branch'),
  ];
  const selectedBranch = branches.find((location) => location.id === locationId)
    ?? (role === 'admin' ? branch : { ...MAIN_BRANCH, id: locationId, name: 'Assigned branch' });
  const needsManager = branchForm === 'create' || !selectedBranch.has_manager;
  const saveBranch = useMutation({
    mutationFn: ({ id, ...input }: { id?: string; name?: string; address: string; manager?: StaffAccountInput }) =>
      apiRequest<InventoryLocation>(id ? '/inventory/branches/' + encodeURIComponent(id) : '/inventory/branches', {
        method: id ? 'PATCH' : 'POST',
        body: JSON.stringify(input),
      }),
    onSuccess: async ({ data, message }) => {
      await queryClient.invalidateQueries({ queryKey: ['inventory-meta'] });
      setBranch(data);
      setSelectedMovementDetail(null);
      setMovementsPage(1);
      setBranchName('');
      setBranchAddress('');
      setManagerDetails(EMPTY_STAFF_ACCOUNT);
      setBranchForm(null);
      toast.success(message);
    },
  });

  const createProductMutation = useMutation({
    mutationFn: async () =>
      apiRequest<Product>('/products', {
        method: 'POST',
        body: JSON.stringify({
          category_id: newCatId,
          sku: newSku,
          barcode: newBarcode.trim() || null,
          name: newName,
          description: newDesc,
          base_unit: newBaseUnit,
          cost_price: Number(newCost),
          image_key: newCatId === 'cat-seed' ? 'seeds' : newCatId === 'cat-feed' ? 'feed' : 'fertilizer',
          initial_stock_base: Number(newOpeningStock),
          ...(locationId !== MAIN_BRANCH.id ? { location_id: locationId } : {}),
          units: newUnits,
        }),
      }),
    onSuccess: (res) => {
      toast.success(res.message);
      setLabelProduct(res.data.barcode ? res.data : null);
      setNewName('');
      setNewSku('');
      setNewBarcode('');
      setNewDesc('');
      setNewBaseUnit('kg');
      setNewCost('');
      setNewRetailPrice('');
      setNewOpeningStock('0');
      setIncludeBulk(false);
      setBulkName('');
      setBulkFactor('');
      setBulkPrice('');
      setCreateOpen(false);
      queryClient.invalidateQueries({ queryKey: ['products-catalog-full'] });
      queryClient.invalidateQueries({ queryKey: ['inventory-balances'] });
      queryClient.invalidateQueries({ queryKey: ['shop-products'] });
      queryClient.invalidateQueries({ queryKey: ['pos-catalog-cache'] });
      queryClient.invalidateQueries({ queryKey: ['pos-product-search'] });
    },
    onError: (err) => {
      setFeedback({ tone: 'red', text: err instanceof ApiError ? err.message : 'Failed to create product.' });
    },
  });

  function generateBarcode() {
    const digits = Array.from(crypto.getRandomValues(new Uint8Array(6)), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('').toUpperCase();
    setNewBarcode(`AGV-${digits}`);
  }

  function printLabel() {
    if (!labelRef.current) return;
    const printWindow = window.open('', '_blank', 'popup,width=480,height=360');
    if (!printWindow) {
      setFeedback({ tone: 'red', text: 'Allow pop-ups in this browser to print the label.' });
      return;
    }
    printWindow.opener = null;
    const doc = printWindow.document;
    doc.title = 'Agrivet product label';
    const styles = doc.createElement('style');
    styles.textContent = '@page{margin:2mm} body{margin:0;color:#000;font:12px system-ui;text-align:center} svg{display:block;width:100%;max-width:65mm;height:13mm;margin:2mm auto}';
    doc.head.append(styles);
    doc.body.append(doc.importNode(labelRef.current, true));
    printWindow.addEventListener('afterprint', () => printWindow.close(), { once: true });
    printWindow.focus();
    printWindow.print();
  }

  if (canViewBalances && tab === 'balances' && balancesQuery.isLoading) return <LoadingSkeleton rows={6} />;
  if (canViewBalances && tab === 'balances' && balancesQuery.isError) {
    return (
      <ErrorState
        message={(balancesQuery.error as Error).message}
        onRetry={() => balancesQuery.refetch()}
      />
    );
  }

  const pagedProducts = balancesQuery.data?.data || [];
  const balanceMeta = (balancesQuery.data?.meta as {
    page?: number;
    total?: number;
    total_pages?: number;
    has_more?: boolean;
  } | undefined) || {};
  const balanceTotal = typeof balanceMeta.total === 'number' ? balanceMeta.total : pagedProducts.length;
  const balanceTotalPages = typeof balanceMeta.total_pages === 'number' ? balanceMeta.total_pages : 1;
  const balanceHasMore = Boolean(balanceMeta.has_more);
  function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    if (includeBulk && (!bulkName.trim() || bulkName.trim().toLowerCase() === newBaseUnit.toLowerCase())) {
      toast.warning('Enter a pack name distinct from the stock unit.');
      return;
    }
    setConfirmCreate(true);
  }

  const selectedCatName =
    (metaQuery.data?.categories || []).find((c) => c.id === newCatId)?.name || newCatId;

  let confirmConfig: {
    title: string;
    description: string;
    details: ConfirmDetailRow[];
    confirmLabel: string;
    tone: 'green' | 'amber' | 'red';
    onConfirm: () => void;
  } | null = null;

  if (confirmCreate) {
    confirmConfig = {
      title: 'Confirm New Product Creation',
      description: 'Review the selling prices and opening stock before creating the product.',
      details: [
        { label: 'Product', value: `${newName} (${newSku})` },
        { label: 'Category', value: selectedCatName },
        { label: 'Location', value: selectedBranch.name },
        ...newUnits.map((unit) => ({
          label: unit.unit_name,
          value: formatPHP(unit.selling_price) + ' · ' + unit.conversion_factor + ' ' + newBaseUnit,
        })),
        { label: 'Opening stock', value: newOpeningStock + ' ' + newBaseUnit },
      ],
      confirmLabel: 'Confirm & Create Product',
      tone: 'green',
      onConfirm: () => {
        createProductMutation.mutate(undefined, {
          onSettled: () => setConfirmCreate(false),
        });
      },
    };
  }

  const inventoryActionButtons = canEdit ? (
    <>
      <button
        type="button"
        onClick={() => setCreateOpen(true)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] transition-colors hover:border-[#15803D] hover:text-[#15803D] whitespace-nowrap"
      >
        <PackagePlus className="h-3.5 w-3.5 text-[#15803D]" />
        New Product
      </button>
      <button
        type="button"
        onClick={() => setTab('import-export')}
        className="inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#166534] whitespace-nowrap"
      >
        <FileSpreadsheet className="h-3.5 w-3.5" />
        Import / Export
      </button>
    </>
  ) : canCreateProduct ? (
    <button
      type="button"
      onClick={() => setCreateOpen(true)}
      className="inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#166534] whitespace-nowrap"
    >
      <PackagePlus className="h-3.5 w-3.5" />
      New Product
    </button>
  ) : null;

  return (
    <div className="space-y-5">
      {role === 'admin' && tab !== 'import-export' && (
        <section className="flex flex-wrap items-end gap-3 rounded-xl border border-[#E2E8E4] bg-white px-4 py-3">
          <label className="grid gap-1 text-sm font-medium text-slate-700">
            Inventory branch
            <select
              value={branch.id}
              disabled={Boolean(branchForm)}
              onChange={(event) => {
                const next = branches.find((option) => option.id === event.target.value);
                if (next) setBranch(next);
                setSelectedMovementDetail(null);
                setMovementsPage(1);
              }}
              className="min-w-48 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2"
            >
              {branches.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={saveBranch.isPending} onClick={() => {
              saveBranch.reset();
              setBranchName('');
              setBranchAddress('');
              setManagerDetails(EMPTY_STAFF_ACCOUNT);
              setBranchForm('create');
            }} className="rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-medium text-[#14532D]">Add Branch</button>
            <button type="button" disabled={saveBranch.isPending || !metaQuery.data} onClick={() => {
              saveBranch.reset();
              setBranchAddress(selectedBranch.address ?? '');
              setManagerDetails(EMPTY_STAFF_ACCOUNT);
              setBranchForm('edit');
            }} className="rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-medium text-[#14532D]">Edit Branch</button>
          </div>
          {selectedBranch.address && <p className="w-full text-sm text-slate-600">{selectedBranch.address}</p>}
          {branchForm && (
            <form onSubmit={(event) => {
              event.preventDefault();
              saveBranch.mutate({
                ...(branchForm === 'create' ? { name: branchName.trim() } : { id: selectedBranch.id }),
                address: branchAddress.trim(),
                ...(needsManager ? { manager: managerDetails } : {}),
              });
            }} className="w-full max-w-2xl space-y-3 border-t border-[#E2E8E4] pt-3">
              <h2 className="font-semibold">{branchForm === 'create' ? 'New branch' : 'Edit ' + selectedBranch.name}</h2>
              {branchForm === 'create' && <label className="grid gap-1 text-sm text-slate-700">
                Branch name
                <input required minLength={2} maxLength={100} value={branchName} onChange={(event) => setBranchName(event.target.value)}
                  className="rounded-lg border border-[#CBD5E1] px-3 py-2" />
              </label>}
              <label className="grid gap-1 text-sm text-slate-700">
                Branch address
                <textarea required maxLength={500} rows={2} value={branchAddress} onChange={(event) => setBranchAddress(event.target.value)}
                  className="rounded-lg border border-[#CBD5E1] px-3 py-2" />
              </label>
              {needsManager && <div className="space-y-2">
                <h3 className="font-medium">Branch manager account</h3>
                <StaffAccountFields value={managerDetails} onChange={setManagerDetails} disabled={saveBranch.isPending} />
              </div>}
              {saveBranch.error && <p role="alert" className="text-sm text-red-700">{staffFormError(saveBranch.error)}</p>}
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={saveBranch.isPending || !branchAddress.trim()}
                  className="rounded-lg bg-[#15803D] px-3 py-2 text-sm font-medium text-white disabled:opacity-50">Save Branch</button>
                <button type="button" disabled={saveBranch.isPending} onClick={() => { setManagerDetails(EMPTY_STAFF_ACCOUNT); setBranchForm(null); }}
                  className="rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm">Cancel</button>
              </div>
            </form>
          )}
        </section>
      )}
      {(tab === 'balances' || tab === 'movements') && labelProduct?.barcode && (
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-emerald-200 bg-white p-4">
          <div ref={labelRef} className="w-full max-w-sm text-center text-sm text-slate-900">
            <strong>{labelProduct.name}</strong>
            <Code128BarcodeSvg value={labelProduct.barcode} className="mx-auto h-16 w-full" />
            <div className="font-mono text-xs">{labelProduct.barcode}</div>
          </div>
          <div className="flex items-center gap-3">
            <button type="button" onClick={printLabel} className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800">
              <Printer className="h-4 w-4" /> Print barcode label
            </button>
            <button type="button" onClick={() => setLabelProduct(null)} className="text-sm text-slate-600 underline">Dismiss</button>
          </div>
        </section>
      )}

      {tab === 'balances' && canViewBalances ? (
        <InventoryCrudPanel
          key={locationId}
          location={selectedBranch}
          categories={metaQuery.data?.categories || []}
          suppliers={metaQuery.data?.suppliers || []}
          canEdit={canEdit}
          isAdmin={role === 'admin'}
          headerActions={inventoryActionButtons}
          onShowBarcode={setLabelProduct}
        />
      ) : null}

      {tab === 'movements' && canViewMovements ? (
        <div className="overflow-hidden rounded-xl border border-[#E2E8E4] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8E4] px-5 py-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0F172A]">
                Inventory Movements Ledger
              </h2>
              <p className="text-xs text-[#64748B]">
                Append-only audit log of all receipts, POS sales, offline sync batches, returns, and adjustments
              </p>
            </div>
            {inventoryActionButtons ? (
              <div className="flex flex-wrap items-center gap-2">{inventoryActionButtons}</div>
            ) : null}
          </div>
          <form className="flex flex-wrap items-end gap-2 border-b border-[#E2E8E4] px-5 py-3"
            onSubmit={(event) => {
              event.preventDefault();
              setMovementsPage(1);
              setMovementQuery(movementSearch.trim());
            }}>
            <label className="grid gap-1 text-xs font-medium text-slate-700">
              Movement type
              <select value={movementType} onChange={(event) => {
                setMovementsPage(1);
                setMovementType(event.target.value);
              }} className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2">
                <option value="">All movements</option>
                <option value="receipt">Stock receipts</option>
                <option value="damaged">Damaged stock</option>
                <option value="expired">Expired stock</option>
                <option value="adjustment_out">Stock reductions</option>
                <option value="adjustment_in">Stock increases</option>
                <option value="sale">Sales</option>
                <option value="sync_sale">Synced sales</option>
                <option value="return">Returns</option>
              </select>
            </label>
            <label className="grid flex-1 gap-1 text-xs font-medium text-slate-700 sm:max-w-sm">
              Product, SKU, or movement notes
              <input type="search" value={movementSearch} onChange={(event) => {
                const value = event.target.value;
                setMovementSearch(value);
                if (!value) {
                  setMovementsPage(1);
                  setMovementQuery('');
                }
              }} placeholder="Search by product or delivery reference"
                className="rounded-lg border border-[#CBD5E1] px-3 py-2" />
            </label>
            <button type="submit" className="min-h-8 rounded-lg border border-[#CBD5E1] px-3 text-xs font-semibold text-[#14532D]">Search</button>
          </form>
          {movementsQuery.isError ? (
            <div className="p-5"><ErrorState message={movementsQuery.error.message} onRetry={() => movementsQuery.refetch()} /></div>
          ) : movementsQuery.isLoading ? (
            <div className="p-5">
              <LoadingSkeleton rows={5} />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-xs font-medium text-[#475569]">
                    <tr>
                      <th className="px-5 py-3">Product</th>
                      <th className="px-5 py-3">Movement</th>
                      <th className="px-5 py-3 text-right">Quantity</th>
                      <th className="px-5 py-3">Actor</th>
                      <th className="px-5 py-3">Notes</th>
                      <th className="px-5 py-3 text-right">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8E4]">
                    {movementsQuery.data?.data.length === 0 && (
                      <tr><td colSpan={6} className="px-5 py-6 text-sm text-slate-600">No matching stock movements.</td></tr>
                    )}
                    {(movementsQuery.data?.data || []).map((m) => (
                      <tr
                        key={m.id}
                        onClick={() => {
                          const saleMatch = (m.notes || '').match(/SALE-[A-Z0-9-]+/i);
                          const actions: NonNullable<RecordDetailSpec['actions']> = [];
                          if (canViewBalances) {
                            actions.push({
                              label: 'Open Product in Stock Balances',
                              primary: true,
                              onClick: () =>
                                navigateToWorkspace('inventory', 'balances', { query: m.product_name || '' }),
                            });
                          }
                          if (saleMatch && role === 'admin') {
                            actions.push({
                              label: `Open ${saleMatch[0]} in POS Sales`,
                              onClick: () => navigateToWorkspace('pos', 'sales', { query: saleMatch[0] }),
                            });
                          }
                          setSelectedMovementDetail({
                            title: m.product_name || 'Inventory Movement',
                            subtitle: `Movement ID ${m.id}`,
                            badge: {
                              label: m.movement_type.replace('_', ' '),
                              tone: m.quantity_base >= 0 ? 'green' : 'amber',
                            },
                            fields: [
                              { label: 'Product', value: m.product_name || m.product_id },
                              { label: 'Branch', value: selectedBranch.name },
                              { label: 'Movement Type', value: m.movement_type.replace('_', ' ') },
                              {
                                label: 'Base Quantity Change',
                                value: `${m.quantity_base >= 0 ? `+${m.quantity_base}` : m.quantity_base} ${m.base_unit || 'base units'}`,
                                mono: true,
                              },
                              { label: 'Recorded By', value: m.created_by_name || 'System' },
                              { label: 'Timestamp', value: formatDateTime(m.created_at), mono: true },
                              { label: 'Notes', value: m.notes || '—', fullWidth: true },
                            ],
                            actions,
                          });
                        }}
                        className="cursor-pointer transition-colors hover:bg-emerald-50/50"
                      >
                        <td className="px-5 py-3 font-medium text-[#0F172A]">{m.product_name}</td>
                        <td className="px-5 py-3 text-xs capitalize text-[#475569]">
                          {m.movement_type.replace('_', ' ')}
                        </td>
                        <td
                          className={`px-5 py-3 text-right font-mono text-xs font-semibold tabular-nums ${
                            m.quantity_base >= 0 ? 'text-[#15803D]' : 'text-[#B45309]'
                          }`}
                        >
                          {m.quantity_base >= 0 ? `+${m.quantity_base}` : m.quantity_base}{' '}
                          {m.base_unit || 'base units'}
                        </td>
                        <td className="px-5 py-3 text-xs text-[#475569]">{m.created_by_name}</td>
                        <td className="px-5 py-3 text-xs text-[#64748B]">{m.notes || '—'}</td>
                        <td className="px-5 py-3 text-right font-mono text-xs text-[#64748B] tabular-nums">
                          {formatDateTime(m.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                page={movementsPage}
                perPage={movementsPerPage}
                total={((movementsQuery.data?.meta as PaginationMeta | undefined)?.total) ?? (movementsQuery.data?.data?.length || 0)}
                totalPages={((movementsQuery.data?.meta as PaginationMeta | undefined)?.total_pages) ?? 1}
                itemCount={movementsQuery.data?.data?.length || 0}
                isFetching={movementsQuery.isFetching}
                onPageChange={setMovementsPage}
                onPerPageChange={(next) => {
                  setMovementsPerPage(next);
                  setMovementsPage(1);
                }}
              />
            </>
          )}
        </div>
      ) : null}

      {tab === 'import-export' && canEdit ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setTab(defaultTab)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:border-[#15803D] hover:text-[#15803D]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              {canViewBalances ? 'Back to Stock Balances' : 'Back to Ledger Movements'}
            </button>
          </div>
          <ProductImportExportPanel
            categories={metaQuery.data?.categories || []}
            allProducts={allProductsQuery.data || pagedProducts}
            onFeedback={setFeedback}
          />
        </div>
      ) : null}

      {/* New Product Popup Dialog */}
      {createOpen && canCreateProduct ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-product-modal-title"
          className="fixed inset-0 z-40 flex items-center justify-center p-4"
        >
          <div
            className="fixed inset-0 bg-slate-900/55 backdrop-blur-[1px]"
            onClick={() => setCreateOpen(false)}
          />
          <form
            onSubmit={handleCreateSubmit}
            className="relative z-10 flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#CBD5E1] bg-white shadow-2xl"
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#E2E8E4] px-5 py-4">
              <div>
                <h2
                  id="new-product-modal-title"
                  className="font-display text-base font-semibold text-[#0F172A]"
                >
                  New Product
                </h2>
                <p className="text-xs text-[#64748B]">
                  Set the stock unit, retail price, and optional pack size.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close New Product dialog"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F7F9F8] hover:text-[#0F172A]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="np-name" className="block text-xs font-medium text-[#334155]">
                    Product Name
                  </label>
                  <input
                    id="np-name"
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Ammonium Sulfate 21-0-0"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="np-cat" className="block text-xs font-medium text-[#334155]">
                    Category
                  </label>
                  <select
                    id="np-cat"
                    value={newCatId}
                    onChange={(e) => setNewCatId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm"
                  >
                    {(metaQuery.data?.categories || []).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label htmlFor="np-sku" className="block text-xs font-medium text-[#334155]">
                    SKU
                  </label>
                  <input
                    id="np-sku"
                    type="text"
                    required
                    value={newSku}
                    onChange={(e) => setNewSku(e.target.value)}
                    placeholder="AGR-FERT-003"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="np-barcode" className="block text-xs font-medium text-[#334155]">
                    Product barcode
                  </label>
                  <input
                    id="np-barcode"
                    type="text"
                    value={newBarcode}
                    onChange={(e) => setNewBarcode(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        setNewBarcode(e.currentTarget.value.trim());
                      }
                    }}
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={32}
                    pattern={'[\\x20-\\x7E]{3,32}'}
                    aria-describedby="np-barcode-help"
                    placeholder="Scan or enter barcode"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                  <button
                    type="button"
                    onClick={generateBarcode}
                    disabled={Boolean(newBarcode.trim())}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-40"
                  >
                    <ScanBarcode className="h-4 w-4" /> Generate barcode
                  </button>
                  <p id="np-barcode-help" className="mt-1 text-xs text-slate-600">
                    Focus here to scan a supplier label. Leave blank to generate a barcode on save.
                  </p>
                </div>
                <div>
                  <label htmlFor="np-cost" className="block text-xs font-medium text-[#334155]">
                    Cost per {newBaseUnit} (₱)
                  </label>
                  <input
                    id="np-cost"
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={newCost}
                    onChange={(e) => setNewCost(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm"
                  />
                </div>
              </div>

              {isCode128LabelValue(newBarcode.trim()) && (
                <div className="rounded-lg border border-[#E2E8E4] bg-white px-3 py-2 text-center">
                  <Code128BarcodeSvg value={newBarcode.trim()} className="mx-auto h-16 w-full max-w-sm" />
                  <p className="break-all font-mono text-xs text-slate-700">{newBarcode.trim()}</p>
                </div>
              )}

              <div>
                <label htmlFor="np-desc" className="block text-xs font-medium text-[#334155]">
                  Description
                </label>
                <input
                  id="np-desc"
                  type="text"
                  required
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Nitrogen-sulfur granular fertilizer for lowland rice paddies."
                  className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                />
              </div>

              <div className="grid gap-4 text-xs font-medium text-slate-700 sm:grid-cols-3">
                <label>
                  Stock unit
                  <select value={newBaseUnit} onChange={(event) => {
                    setNewBaseUnit(event.target.value);
                    setNewCost('');
                    setNewRetailPrice('');
                    setNewOpeningStock('0');
                    setBulkName('');
                    setBulkFactor('');
                    setBulkPrice('');
                  }} className="mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm">
                    <option value="kg">Kilogram (kg)</option>
                    <option value="L">Liter (L)</option>
                    <option value="piece">Piece</option>
                    <option value="vial">Vial</option>
                    <option value="tablet">Tablet</option>
                    <option value="pack">Pack</option>
                  </select>
                </label>
                <label>
                  Retail price per {newBaseUnit} (₱)
                  <input required type="number" min="0" step="0.01" value={newRetailPrice}
                    onChange={(event) => setNewRetailPrice(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm" />
                </label>
                <label>
                  Opening stock ({newBaseUnit})
                  <input required type="number" min="0" step={newBaseUnit === 'kg' || newBaseUnit === 'L' ? '0.0001' : '1'} value={newOpeningStock}
                    onChange={(event) => setNewOpeningStock(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm" />
                </label>
              </div>
              <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <input type="checkbox" checked={includeBulk} onChange={(event) => setIncludeBulk(event.target.checked)} />
                Also sell by sack, bottle, box, or other pack
              </label>
              {includeBulk && <div className="grid gap-4 rounded-lg border border-[#E2E8E4] p-3 text-xs font-medium text-slate-700 sm:grid-cols-3">
                <label>
                  Pack name
                  <input required maxLength={80} value={bulkName} onChange={(event) => setBulkName(event.target.value)}
                    placeholder="e.g. 30 kg sack" className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm" />
                </label>
                <label>
                  {newBaseUnit} per pack
                  <input required type="number"
                    min={newBaseUnit === 'kg' || newBaseUnit === 'L' ? '0.0001' : '1'}
                    step={newBaseUnit === 'kg' || newBaseUnit === 'L' ? '0.0001' : '1'}
                    value={bulkFactor} onChange={(event) => setBulkFactor(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm" />
                </label>
                <label>
                  Price per pack (₱)
                  <input required type="number" min="0" step="0.01" value={bulkPrice}
                    onChange={(event) => setBulkPrice(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm" />
                </label>
              </div>}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-[#E2E8E4] bg-[#F7F9F8] px-5 py-3.5">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-medium text-[#475569] hover:bg-[#F1F5F9]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={createProductMutation.isPending}
                className="rounded-lg bg-[#15803D] px-5 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
              >
                {createProductMutation.isPending ? 'Creating Product...' : 'Create Product'}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(confirmConfig)}
        title={confirmConfig?.title || ''}
        description={confirmConfig?.description || ''}
        details={confirmConfig?.details || []}
        confirmLabel={confirmConfig?.confirmLabel}
        tone={confirmConfig?.tone || 'green'}
        isPending={createProductMutation.isPending}
        onCancel={() => setConfirmCreate(false)}
        onConfirm={() => confirmConfig?.onConfirm()}
      />

      <RecordDetailDialog
        detail={selectedMovementDetail}
        onClose={() => setSelectedMovementDetail(null)}
      />
    </div>
  );
}
