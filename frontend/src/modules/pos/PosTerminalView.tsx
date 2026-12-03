import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Plus,
  Receipt,
  ScanBarcode,
  Search,
  Sliders,
  Trash2,
} from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { useTranslate } from '../../lib/language';
import { convertToBaseUnit, roundCurrency, roundQuantity, wholeSellingUnits } from '../../lib/domainRules';
import { createPosSaleId, getDesktopPosBridge, isPosConnectionError, type PickupCheckout, type RegisterReceiptHistory } from '../../lib/posOffline';
import {
  classifyScannedCode,
  connectSerialBarcodeScanner,
  connectSerialThermalPrinter,
  connectUsbThermalPrinter,
  findLocalBarcodeMatch,
  isRapidScannerBurst,
  playScannerBeep,
  type ConnectedThermalPrinter,
} from '../../lib/posHardware';
import { formatPHP, resolveProductImage } from '../../lib/productAssets';
import { useAppStore } from '../../stores/app-store';
import { usePosStore, type PosCartLine } from '../../stores/pos-store';
import { toast } from '../../stores/toast-store';
import type { OfflineSyncEventPayload, Order, Product, ProductUnit, Sale } from '../../types/domain';
import {
  PosHardwareModal,
  type PosHardwareSettings,
} from '../../components/pos/PosHardwareModal';
import { ThermalReceiptModal } from '../../components/pos/ThermalReceipt80mm';
import { PosSalesReturnsLedger } from './PosSalesReturnsLedger';
import { ConfirmDialog, type ConfirmDetailRow } from '../../components/ui/ConfirmDialog';
import { PaginationBar, type PaginationMeta } from '../../components/ui/PaginationBar';
import { ProductSelectionDialog } from '../../components/ui/ProductSelectionDialog';
import { QuantityStepper } from '../../components/ui/QuantityStepper';
import { EmptyState, ErrorState, LoadingSkeleton } from '../../components/ui/StateViews';

function availableForCart(
  product: Product,
  queued: number,
  cart: PosCartLine[],
  excludeUnitId?: string,
): number {
  const reserved = cart.reduce((total, line) => {
    if (line.product_id !== product.id || line.unit_id === excludeUnitId) return total;
    const factor = product.units.find((unit) => unit.id === line.unit_id)?.conversion_factor ?? line.conversion_factor;
    return total + convertToBaseUnit(line.quantity, factor);
  }, 0);

  return roundQuantity(Math.max(0, product.stock_base - queued - reserved));
}

function savedCashSale(event: OfflineSyncEventPayload, cashierName: string): Sale {
  const saleId = event.payload.sale_id;
  return {
    id: saleId,
    sale_number: 'SALE-' + saleId.replace(/-/g, '').slice(0, 16).toUpperCase(),
    cashier_id: event.cashier_id ?? '',
    cashier_name: cashierName,
    terminal_id: event.terminal_id,
    total: event.payload.total,
    payment_method: 'cash',
    status: 'completed',
    source: 'offline_sync',
    created_at: event.occurred_at,
    items: event.payload.items.map((item, index) => ({ ...item, id: 'loc-' + index, sale_id: saleId })),
  };
}

const HARDWARE_STORAGE_KEY = 'argivit-pos-hardware-v1';

const DEFAULT_HARDWARE_SETTINGS: PosHardwareSettings = {
  hidWedgeArmed: true,
  scannerSound: true,
  serialBaudRate: 9600,
};

function loadHardwareSettings(): PosHardwareSettings {
  try {
    const raw = localStorage.getItem(HARDWARE_STORAGE_KEY);
    if (!raw) return DEFAULT_HARDWARE_SETTINGS;
    return { ...DEFAULT_HARDWARE_SETTINGS, ...(JSON.parse(raw) as Partial<PosHardwareSettings>) };
  } catch {
    return DEFAULT_HARDWARE_SETTINGS;
  }
}

type PendingPosConfirm =
  | { kind: 'checkout' }
  | { kind: 'load-pickup'; order: Order }
  | { kind: 'return'; sale: Sale; reason: string }
  | { kind: 'delete-cart-all' }
  | {
      kind: 'delete-cart-selected';
      lines: Array<{
        product_id: string;
        unit_id: string;
        product_name: string;
        quantity: number;
        unit_price: number;
      }>;
    };

function cartLineKey(line: { product_id: string; unit_id: string }): string {
  return `${line.product_id}::${line.unit_id}`;
}

interface PosTerminalViewProps {
  catalogData: Product[] | undefined;
  catalogLoading: boolean;
  receiptHistory?: RegisterReceiptHistory | null;
}

export function PosTerminalView({ catalogData, catalogLoading, receiptHistory }: PosTerminalViewProps) {
  const queryClient = useQueryClient();
  const t = useTranslate();
  const {
    offlineMode: serverOffline,
    setOfflineMode,
    terminalId,
    offlineOutbox,
    enqueueOfflineEvent,
    session,
  } = useAppStore();
  const localCashier = Boolean(session?.local_cashier);
  const offlineMode = localCashier || serverOffline;

  const {
    cart,
    scannedOrder,
    lastReceipt,
    addToCart,
    updateQty,
    removeLine,
    clearCart,
    setScannedOrder,
    setLastReceipt,
    getTotal,
  } = usePosStore();

  const paymentMethod = 'cash' as const;
  const cashierName = session?.user.name ?? 'POS Cashier';
  const tab = useAppStore((s) => s.subTabs.pos);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [productPage, setProductPage] = useState(1);
  const [tokenInput, setTokenInput] = useState('');
  const [selectedCartKeys, setSelectedCartKeys] = useState<string[]>([]);
  const [highlightPickup, setHighlightPickup] = useState(false);
  const setFeedback = useCallback(
    (next: { tone: 'green' | 'amber' | 'red'; text: string } | null) => {
      if (next) toast.feedback(next.tone, next.text);
    },
    []
  );
  const [pendingConfirm, setPendingConfirm] = useState<PendingPosConfirm | null>(null);
  const [productSelection, setProductSelection] = useState<{ product: Product; unitId?: string } | null>(null);

  // Wired 1D Barcode Scanner & 80mm Thermal Printer states
  const [hardwareSettings, setHardwareSettings] = useState<PosHardwareSettings>(loadHardwareSettings);
  const [hardwareModalOpen, setHardwareModalOpen] = useState(false);
  const [connectedPrinter, setConnectedPrinter] = useState<ConnectedThermalPrinter | null>(null);
  const [serialScannerHandle, setSerialScannerHandle] = useState<{ close: () => Promise<void> } | null>(null);
  const [hidScannerDetected, setHidScannerDetected] = useState(false);
  const [isHardwareBusy, setIsHardwareBusy] = useState(false);
  const [previewReceiptSale, setPreviewReceiptSale] = useState<Sale | null>(null);
  const checkoutAttempt = useRef<{ cart: typeof cart; id: string; orderId?: string } | null>(null);

  const transactionHeadingRef = useRef<HTMLHeadingElement>(null);
  const productListRef = useRef<HTMLDivElement | null>(null);
  const tokenInputRef = useRef<HTMLInputElement | null>(null);
  const productSearchRef = useRef<HTMLInputElement | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputBurstRef = useRef<{ times: number[]; lastAt: number }>({ times: [], lastAt: 0 });
  const hidBufferRef = useRef<{ chars: string; times: number[]; lastAt: number }>({
    chars: '',
    times: [],
    lastAt: 0,
  });

  const transactionLineCount = cart.length + (scannedOrder?.items.length ?? 0);
  const transactionTotal = roundCurrency(getTotal() + Number(scannedOrder?.total ?? 0));
  const selectedCartLines = cart.filter((line) => selectedCartKeys.includes(cartLineKey(line)));

  const toggleCartLineSelection = useCallback((key: string) => {
    setSelectedCartKeys((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  }, []);

  const scannerDetected = Boolean(serialScannerHandle) || hidScannerDetected;
  const scannerStatus =
    (serialScannerHandle && 'Serial scanner connected') ||
    (hidScannerDetected && 'Keyboard scan detected') ||
    'Ready to scan';

  const trackInputScannerBurst = useCallback((event: ReactKeyboardEvent<HTMLInputElement>) => {
    const { key, repeat, ctrlKey, metaKey, altKey } = event;
    if (key === 'Shift') return;
    if (key.length !== 1 || repeat || ctrlKey || metaKey || altKey) {
      inputBurstRef.current = { times: [], lastAt: 0 };
      return;
    }

    const now = performance.now();
    if (now - inputBurstRef.current.lastAt > 90) {
      inputBurstRef.current = { times: [], lastAt: now };
    }
    const burst = inputBurstRef.current;
    burst.times.push(now);
    burst.lastAt = now;
    if (burst.times.length >= 4 && isRapidScannerBurst(burst.times)) {
      setHidScannerDetected(true);
    }
  }, []);

  const flashPickupInput = useCallback(() => {
    setHighlightPickup(true);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightPickup(false);
    }, 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setProductPage(1);
    }, 180);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const catalogById = useMemo(() => new Map((catalogData ?? []).map((product) => [product.id, product])), [catalogData]);
  const queuedStock = useMemo(() => {
    const stock = new Map<string, number>();
    for (const event of offlineOutbox) {
      if (event.terminal_id !== terminalId) continue;
      for (const item of event.payload.items) {
        const unit = catalogById.get(item.product_id)?.units.find((u) => u.id === item.unit_id);
        const quantity = unit ? convertToBaseUnit(item.quantity, unit.conversion_factor) : item.quantity_base;
        stock.set(item.product_id, roundQuantity((stock.get(item.product_id) ?? 0) + quantity));
      }
    }
    return stock;
  }, [catalogById, offlineOutbox, terminalId]);
  const pickupStock = useMemo(() => {
    const stock = new Map<string, number>();
    for (const item of scannedOrder?.items ?? []) {
      const quantity = convertToBaseUnit(item.quantity, item.conversion_factor);
      stock.set(item.product_id, roundQuantity((stock.get(item.product_id) ?? 0) + quantity));
    }
    return stock;
  }, [scannedOrder]);

  const reservedStock = (productId: string) =>
    (offlineMode ? queuedStock.get(productId) ?? 0 : 0) + (pickupStock.get(productId) ?? 0);
  const PRODUCTS_PER_PAGE = 10;
  const catalog = catalogData ?? [];
  const offlineFiltered = useMemo(() => {
    if (!offlineMode || !catalogData) return [];
    const lower = debouncedQuery.toLowerCase();
    return catalogData.filter((product) => product.status === 'active' && !product.deleted_at && (
      !lower || product.barcode === debouncedQuery ||
      product.sku.toLowerCase().startsWith(lower) ||
      product.name.toLowerCase().includes(lower)
    ));
  }, [offlineMode, catalogData, debouncedQuery]);
  const pendingSaleCount = offlineOutbox.filter((event) =>
    event.terminal_id === terminalId && (!event.cashier_id || event.cashier_id === session?.user.id)
  ).length;
  const offlineTotal = offlineFiltered.length;
  const offlineTotalPages = Math.max(1, Math.ceil(offlineTotal / PRODUCTS_PER_PAGE));
  const safeOfflinePage = Math.min(productPage, offlineTotalPages);
  const offlineResults = offlineFiltered.slice(
    (safeOfflinePage - 1) * PRODUCTS_PER_PAGE,
    safeOfflinePage * PRODUCTS_PER_PAGE
  );

  // Indexed paginated search endpoint: fetches only 10 products per page on demand
  const searchQuery = useQuery({
    queryKey: ['pos-product-search', terminalId, debouncedQuery, productPage],
    enabled: tab === 'register' && !offlineMode,
    placeholderData: (prev, query) => query?.queryKey[1] === terminalId ? prev : undefined,
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(productPage),
        per_page: String(PRODUCTS_PER_PAGE),
      });
      if (debouncedQuery) {
        params.set('q', debouncedQuery);
      }
      const res = await apiRequest<Product[]>(`/products/search?${params.toString()}`);
      const meta = (res.meta ?? {}) as PaginationMeta;
      const total = typeof meta.total === 'number' ? meta.total : res.data.length;
      const totalPages =
        typeof meta.total_pages === 'number'
          ? Math.max(1, meta.total_pages)
          : Math.max(1, Math.ceil(total / PRODUCTS_PER_PAGE));
      return {
        items: res.data,
        total,
        totalPages,
      };
    },
  });

  const visibleProducts = offlineMode ? offlineResults : searchQuery.data?.items ?? [];
  const totalProducts = offlineMode ? offlineTotal : searchQuery.data?.total ?? visibleProducts.length;
  const totalProductPages = offlineMode ? offlineTotalPages : searchQuery.data?.totalPages ?? 1;
  const currentProductPage = offlineMode ? safeOfflinePage : Math.min(productPage, totalProductPages);

  useEffect(() => {
    productListRef.current?.scrollTo({ top: 0 });
  }, [currentProductPage, debouncedQuery, tab]);

  function showTransaction() {
    window.requestAnimationFrame(() => {
      transactionHeadingRef.current?.scrollIntoView({ block: 'nearest' });
      transactionHeadingRef.current?.focus({ preventScroll: true });
    });
  }

  function addProductUnit(product: Product, unit: ProductUnit, quantity: number) {
    const remaining = availableForCart(product, reservedStock(product.id), usePosStore.getState().cart);
    if (remaining < convertToBaseUnit(quantity, unit.conversion_factor)) {
      setFeedback({
        tone: 'red',
        text: t('Not enough stock for {unit} of {product}.', { unit: unit.unit_name, product: product.name }),
      });
      return;
    }

    addToCart({
      product_id: product.id,
      product_name: product.name,
      sku: product.sku,
      unit_id: unit.id,
      unit_name: unit.unit_name,
      conversion_factor: unit.conversion_factor,
      unit_price: unit.selling_price,
    }, quantity);
    setProductSelection(null);
    showTransaction();
  }

  const updateHardwareSettings = useCallback((patch: Partial<PosHardwareSettings>) => {
    setHardwareSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(HARDWARE_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota issues
      }
      return next;
    });
  }, []);

  const checkoutMutation = useMutation({
    networkMode: 'always',
    mutationFn: async (event: OfflineSyncEventPayload) => {
      if (!offlineMode) {
        try {
          const response = await apiRequest<Sale>('/pos/checkout', {
            method: 'POST',
            signal: AbortSignal.timeout(6500),
            body: JSON.stringify({
              terminal_id: terminalId,
              client_sale_id: event.payload.sale_id,
              payment_method: event.payload.payment_method,
              items: event.payload.items.map(({ product_id, unit_id, quantity }) => ({ product_id, unit_id, quantity })),
            }),
          });
          return { sale: response.data, queued: false };
        } catch (error) {
          if (!isPosConnectionError(error) && !(error instanceof ApiError && [502, 503, 504].includes(error.status))) throw error;
          setOfflineMode(true);
          if (getDesktopPosBridge()) throw error;
          if (event.payload.payment_method !== 'cash') throw new Error(t('Server unavailable. Reconnect to finish this non-cash transaction.'));
        }
      }

      if (getDesktopPosBridge() && !localCashier) throw new Error('Reconnect to the Kali server to complete this sale.');
      const requested = new Map(queuedStock);
      for (const item of event.payload.items) {
        const product = catalog.find((p) => p.id === item.product_id && p.status === 'active');
        const quantity = (requested.get(item.product_id) ?? 0) + item.quantity_base;
        if (!product || roundQuantity(quantity) > roundQuantity(product.stock_base)) {
          throw new Error(t('There isn’t enough stock in the saved catalog for {product}.', { product: item.product_name }));
        }
        requested.set(item.product_id, quantity);
      }
      try {
        await enqueueOfflineEvent(event);
      } catch {
        throw new Error(t('The register could not save the sale. The cart is still open.'));
      }
      return { sale: savedCashSale(event, cashierName), queued: true };
    },
    onSuccess: ({ sale, queued }) => {
      checkoutAttempt.current = null;
      setPendingConfirm(null);
      clearCart();
      setSelectedCartKeys([]);
      setLastReceipt(sale);
      if (sale.payment_method === 'cash') setPreviewReceiptSale(sale);
      if (queued) {
        setFeedback({ tone: 'amber', text: t('Cash sale saved on this computer. It will sync when the server is reachable.') });
      } else {
        setFeedback({ tone: 'green', text: t('Sale {sale} completed.', { sale: sale.sale_number }) });
        for (const key of ['pos-product-search', 'pos-catalog-cache', 'pos-sales', 'reports-overview']) {
          void queryClient.invalidateQueries({ queryKey: [key] });
        }
      }
    },
    onError: (err) => {
      setPendingConfirm(null);
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : t('Checkout failed.'),
      });
    },
  });

  function loadPickup(order: Order, replace: boolean) {
    if (replace) {
      clearCart();
      setSelectedCartKeys([]);
    }
    setScannedOrder(order);
    setPendingConfirm(null);
    setTokenInput('');
    showTransaction();
    setFeedback({
      tone: 'green',
      text: t('Loaded pre-order {order} ({member}).', { order: order.order_number, member: order.shareholder_name ?? '' }),
    });
  }

  const scanMutation = useMutation({
    networkMode: 'always',
    mutationFn: async (token: string) => {
      const desktop = getDesktopPosBridge();
      if (localCashier && desktop) return desktop.retrieveOrder(token.trim());
      if (serverOffline) throw new Error(t('Reconnect to look up pre-orders.'));
      const res = await apiRequest<Order>('/pos/orders/scan/' + encodeURIComponent(token.trim()), {
        signal: AbortSignal.timeout(6500),
        cache: 'no-store',
      });
      return res.data;
    },
    onSuccess: (order) => {
      if (!session || session.user.id !== useAppStore.getState().session?.user.id) return;
      const current = usePosStore.getState();
      if (current.scannedOrder?.id === order.id) {
        setTokenInput('');
        showTransaction();
      } else if (current.cart.length || current.scannedOrder) {
        setPendingConfirm({ kind: 'load-pickup', order });
      } else {
        loadPickup(order, false);
      }
    },
    onError: (err) => {
      setFeedback({
        tone: 'red',
        text: err instanceof Error
          ? err.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
          : t('Unable to find pre-order token.'),
      });
    },
  });

  const fulfillMutation = useMutation({
    networkMode: 'always',
    mutationFn: async ({ orderId, checkout }: { orderId: string; checkout: PickupCheckout }) => {
      const desktop = getDesktopPosBridge();
      if (localCashier && desktop) return desktop.fulfillOrder(orderId, checkout);
      if (serverOffline) throw new Error(t('Reconnect to fulfill pre-orders.'));
      const res = await apiRequest<Sale>('/pos/orders/' + orderId + '/fulfill', {
        method: 'POST',
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({ ...checkout, terminal_id: terminalId, payment_method: paymentMethod }),
      });
      return res.data;
    },
    onSuccess: (sale) => {
      if (!session || session.user.id !== useAppStore.getState().session?.user.id) return;
      checkoutAttempt.current = null;
      setPendingConfirm(null);
      clearCart();
      setSelectedCartKeys([]);
      setScannedOrder(null);
      setTokenInput('');
      setLastReceipt(sale);
      setPreviewReceiptSale(sale);
      setFeedback({ tone: 'green', text: t('Pre-order fulfilled as POS sale {sale}.', { sale: sale.sale_number }) });
      for (const key of ['pos-product-search', 'pos-catalog-cache', 'pos-sales', 'pos-receipt-sync', 'reports-overview', 'orders']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (err) => {
      setPendingConfirm(null);
      setFeedback({
        tone: 'red',
        text: err instanceof Error
          ? err.message.replace(/^Error invoking remote method '[^']+': Error: /, '')
          : t('Unable to fulfill pre-order.'),
      });
    },
  });

  const checkoutBusy = checkoutMutation.isPending || fulfillMutation.isPending;

  function handleCheckout() {
    if (!transactionLineCount || !session || checkoutBusy) return;
    if (scannedOrder) {
      const orderId = scannedOrder.id;
      const attempt = checkoutAttempt.current;
      const saleId = attempt?.cart === cart && attempt.orderId === orderId ? attempt.id : createPosSaleId();
      checkoutAttempt.current = { cart, id: saleId, orderId };
      fulfillMutation.mutate({
        orderId,
        checkout: {
          client_sale_id: saleId,
          items: cart.map(({ product_id, unit_id, quantity }) => ({ product_id, unit_id, quantity })),
        },
      });
      return;
    }
    const items = cart.map((line) => {
      const factor = (offlineMode ? catalogById.get(line.product_id)?.units.find((unit) => unit.id === line.unit_id)?.conversion_factor : undefined) ?? line.conversion_factor;
      return {
        ...line,
        conversion_factor: factor,
        quantity_base: convertToBaseUnit(line.quantity, factor),
        line_total: roundCurrency(line.quantity * line.unit_price),
      };
    });
    if (items.some((item) => item.quantity_base <= 0)) {
      setPendingConfirm(null);
      setFeedback({ tone: 'red', text: t('Each item must have a positive quantity at the supported precision.') });
      return;
    }
    const saleId = checkoutAttempt.current?.cart === cart && !checkoutAttempt.current.orderId ? checkoutAttempt.current.id : createPosSaleId();
    checkoutAttempt.current = { cart, id: saleId };
    setFeedback(null);
    checkoutMutation.mutate({
      event_id: saleId,
      event_type: 'pos.sale.completed',
      terminal_id: terminalId,
      cashier_id: session.user.id,
      occurred_at: new Date().toISOString(),
      payload: {
        sale_id: saleId,
        payment_method: paymentMethod,
        items,
        total: roundCurrency(items.reduce((sum, item) => sum + item.line_total, 0)),
      },
    });
  }

  function handleConfirmAction() {
    if (!pendingConfirm) return;
    switch (pendingConfirm.kind) {
      case 'checkout':
        handleCheckout();
        break;
      case 'load-pickup':
        if (!usePosStore.getState().scannedOrder) loadPickup(pendingConfirm.order, false);
        break;
      case 'delete-cart-selected':
        for (const line of pendingConfirm.lines) {
          removeLine(line.product_id, line.unit_id);
        }
        setSelectedCartKeys([]);
        setPendingConfirm(null);
        break;
      case 'delete-cart-all':
        clearCart();
        setScannedOrder(null);
        setSelectedCartKeys([]);
        setPendingConfirm(null);
        break;
    }
  }

  const posConfirmConfig: {
    title: string;
    description: string;
    details: ConfirmDetailRow[];
    confirmLabel: string;
    tone: 'green' | 'amber' | 'red';
  } | null = pendingConfirm
    ? (() => {
        switch (pendingConfirm.kind) {
          case 'checkout':
            if (scannedOrder) {
              return {
                title: t('Confirm Pre-Order Fulfillment'),
                description: t('Complete this sale, record payment, and deduct stock from central warehouse balances.'),
                details: [
                  { label: t('Order Number'), value: scannedOrder.order_number },
                  { label: t('Line Items'), value: t('{count} line(s)', { count: transactionLineCount }) },
                  { label: t('Payment Method'), value: t('cash').toUpperCase() },
                  { label: t('Total Due'), value: formatPHP(transactionTotal) },
                ],
                confirmLabel: t('Complete Pickup'),
                tone: 'green',
              };
            }
            return {
              title: offlineMode ? t('Confirm Offline Cash Sale') : t('Confirm POS Checkout Sale'),
              description: offlineMode
                ? t('Save this transaction to the local offline outbox queue for later synchronization.')
                : t('Complete this sale, record payment, and deduct stock from central warehouse balances.'),
              details: [
                { label: t('Line Items'), value: t('{count} line(s)', { count: cart.length }) },
                { label: t('Payment Method'), value: t('cash').toUpperCase() },
                { label: t('Total Due'), value: formatPHP(getTotal()) },
              ],
              confirmLabel: offlineMode ? t('Save Offline Sale') : t('Complete Sale'),
              tone: offlineMode ? 'amber' : 'green',
            };
          case 'load-pickup':
            return {
              title: t('Load Pre-Order'),
              description: scannedOrder
                ? t('A pickup is already loaded. Clear the transaction to replace it, or cancel to keep it.')
                : t('Keep the current items and add this pickup, or clear the transaction and load only the pickup.'),
              details: [
                { label: t('Order Number'), value: pendingConfirm.order.order_number },
                { label: t('Total'), value: formatPHP(pendingConfirm.order.total) },
              ],
              confirmLabel: t('Add to Transaction'),
              tone: 'amber',
            };
          case 'return':
            return {
              title: t('Confirm Sale Return & Refund'),
              description:
                t('Refund this sale and restore the sold base-unit quantities back into inventory.'),
              details: [
                { label: t('Sale Number'), value: pendingConfirm.sale.sale_number },
                { label: t('Refund Total'), value: formatPHP(pendingConfirm.sale.total) },
                { label: t('Reason'), value: pendingConfirm.reason },
              ],
              confirmLabel: t('Confirm Refund'),
              tone: 'red',
            };
          case 'delete-cart-selected': {
            const selectedTotal = roundCurrency(
              pendingConfirm.lines.reduce((sum, line) => sum + line.quantity * line.unit_price, 0)
            );
            return {
              title: t('Delete Selected Cart Items'),
              description: t('Remove the selected item(s) from the current transaction cart?'),
              details: [
                {
                  label: t('Selected Items'),
                  value: t('{count} line(s)', { count: pendingConfirm.lines.length }),
                },
                { label: t('Selected Subtotal'), value: formatPHP(selectedTotal) },
              ],
              confirmLabel: t('Delete Selected'),
              tone: 'red',
            };
          }
          case 'delete-cart-all':
            return {
              title: t('Clear Entire Cart'),
              description: t('Remove all items from the current transaction cart?'),
              details: [
                { label: t('Line Items'), value: t('{count} line(s)', { count: transactionLineCount }) },
                { label: t('Cart Total'), value: formatPHP(transactionTotal) },
              ],
              confirmLabel: t('Delete All'),
              tone: 'red',
            };
        }
      })()
    : null;

  const processScannedBarcode = useCallback(
    async (rawCode: string) => {
      if (pendingConfirm || productSelection || hardwareModalOpen || previewReceiptSale || checkoutBusy || scanMutation.isPending) return;
      const classified = classifyScannedCode(rawCode);
      if (!classified) return;

      if (classified.kind === 'order_token') {
        setTokenInput(classified.normalized);
        if (hardwareSettings.scannerSound) playScannerBeep(true);
        scanMutation.mutate(classified.normalized);
        return;
      }

      const code = classified.normalized;
      const localPool = catalogData ?? [];
      let matched = findLocalBarcodeMatch(visibleProducts, code) ?? findLocalBarcodeMatch(localPool, code);

      if (!matched && !offlineMode) {
        try {
          const res = await apiRequest<Product[]>(
            `/products/search?q=${encodeURIComponent(code)}&per_page=5`
          );
          matched = findLocalBarcodeMatch(res.data, code);
        } catch {
          matched = null;
        }
      }

      if (!matched) {
        if (hardwareSettings.scannerSound) playScannerBeep(false);
        setFeedback({
          tone: 'red',
          text: t('No active product matched scanned 1D barcode "{code}".', { code }),
        });
        return;
      }

      setProductSelection({ product: matched });
      if (hardwareSettings.scannerSound) playScannerBeep(true);
    },
    [
      catalogData,
      checkoutBusy,
      hardwareModalOpen,
      hardwareSettings.scannerSound,
      offlineMode,
      pendingConfirm,
      previewReceiptSale,
      productSelection,
      scanMutation,
      setFeedback,
      t,
      visibleProducts,
    ]
  );

  const processLatestScan = useRef(processScannedBarcode);
  useEffect(() => { processLatestScan.current = processScannedBarcode; }, [processScannedBarcode]);

  useEffect(() => {
    if (tab !== 'register' || pendingConfirm || productSelection || hardwareModalOpen ||
        previewReceiptSale || checkoutBusy || scanMutation.isPending) return;

    function registerShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      if (event.key === 'F2') {
        event.preventDefault();
        productSearchRef.current?.focus();
        productSearchRef.current?.select();
      } else if (event.key === 'F8' && transactionLineCount > 0) {
        event.preventDefault();
        setPendingConfirm({ kind: 'checkout' });
      }
    }

    window.addEventListener('keydown', registerShortcut);
    return () => window.removeEventListener('keydown', registerShortcut);
  }, [tab, pendingConfirm, productSelection, hardwareModalOpen, previewReceiptSale, checkoutBusy, scanMutation.isPending, transactionLineCount]);

  // Global USB HID Keyboard Wedge listener for wired 1D barcode scanners
  useEffect(() => {
    if (tab !== 'register' || !hardwareSettings.hidWedgeArmed) return;

    function onWindowKeyDown(e: KeyboardEvent) {
      if (pendingConfirm || productSelection || hardwareModalOpen || previewReceiptSale || checkoutBusy || scanMutation.isPending) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      const isEditable =
        tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable;
      if (isEditable) return;

      const now = performance.now();
      if (now - hidBufferRef.current.lastAt > 90) {
        hidBufferRef.current = { chars: '', times: [], lastAt: now };
      }

      if (e.key === 'Enter') {
        const buf = hidBufferRef.current;
        if (buf.chars.length >= 4 && isRapidScannerBurst(buf.times)) {
          e.preventDefault();
          const scanned = buf.chars;
          hidBufferRef.current = { chars: '', times: [], lastAt: 0 };
          setHidScannerDetected(true);
          void processScannedBarcode(scanned);
        } else {
          hidBufferRef.current = { chars: '', times: [], lastAt: 0 };
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        hidBufferRef.current.chars += e.key;
        hidBufferRef.current.times.push(now);
        hidBufferRef.current.lastAt = now;
      }
    }

    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [
    hardwareModalOpen,
    hardwareSettings.hidWedgeArmed,
    pendingConfirm,
    previewReceiptSale,
    productSelection,
    checkoutBusy,
    scanMutation.isPending,
    processScannedBarcode,
    tab,
  ]);

  useEffect(() => {
    return () => {
      if (serialScannerHandle) {
        void serialScannerHandle.close();
      }
    };
  }, [serialScannerHandle]);

  function handleProductSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') {
      trackInputScannerBurst(event);
      return;
    }

    const { times, lastAt } = inputBurstRef.current;
    inputBurstRef.current = { times: [], lastAt: 0 };
    const code = event.currentTarget.value.trim();
    if (!code) return;

    const rapidScan = times.length >= 4 && performance.now() - lastAt <= 90 && isRapidScannerBurst(times);
    const exactProduct = findLocalBarcodeMatch(visibleProducts, code) || findLocalBarcodeMatch(catalog, code);
    if (!rapidScan && !exactProduct && classifyScannedCode(code)?.kind !== 'order_token') return;

    event.preventDefault();
    if (rapidScan) setHidScannerDetected(true);
    setSearchInput('');
    void processScannedBarcode(code);
  }

  function handleScanSubmit(e: FormEvent) {
    e.preventDefault();
    if (pendingConfirm || productSelection || scanMutation.isPending || checkoutBusy) return;
    if (!tokenInput.trim()) {
      setFeedback({
        tone: 'amber',
        text: t('Scan a 1D pre-order barcode or enter a pickup token (e.g. ARG-ORD-8821) first.'),
      });
      flashPickupInput();
      tokenInputRef.current?.focus();
      return;
    }
    const { times, lastAt } = inputBurstRef.current;
    inputBurstRef.current = { times: [], lastAt: 0 };
    const rawCode = tokenInput.trim();
    const scanned = classifyScannedCode(rawCode);
    const fromScanner = times.length >= 4 && performance.now() - lastAt <= 90 && isRapidScannerBurst(times);
    setHighlightPickup(false);
    const knownProduct = findLocalBarcodeMatch(visibleProducts, rawCode) ?? findLocalBarcodeMatch(catalog, rawCode);
    if (scanned?.kind === 'product_barcode' && !rawCode.toUpperCase().startsWith('ORD-') && (fromScanner || knownProduct)) {
      setTokenInput('');
      void processScannedBarcode(rawCode);
      return;
    }
    scanMutation.mutate(rawCode);
  }

  async function handleConnectUsbPrinter() {
    setIsHardwareBusy(true);
    try {
      const printer = await connectUsbThermalPrinter();
      setConnectedPrinter(printer);
      setFeedback({ tone: 'green', text: `Paired ${printer.label} for direct 80mm ESC/POS printing.` });
    } catch (err) {
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Unable to pair USB 80mm printer.',
      });
    } finally {
      setIsHardwareBusy(false);
    }
  }

  async function handleConnectSerialPrinter() {
    setIsHardwareBusy(true);
    try {
      const printer = await connectSerialThermalPrinter(hardwareSettings.serialBaudRate);
      setConnectedPrinter(printer);
      setFeedback({ tone: 'green', text: `Paired ${printer.label} for direct 80mm ESC/POS printing.` });
    } catch (err) {
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Unable to pair Serial 80mm printer.',
      });
    } finally {
      setIsHardwareBusy(false);
    }
  }

  async function handleConnectSerialScanner() {
    setIsHardwareBusy(true);
    try {
      const handle = await connectSerialBarcodeScanner(
        (code) => {
          void processLatestScan.current(code);
        },
        () => {
          setSerialScannerHandle(null);
        }
      );
      setSerialScannerHandle(handle);
      setFeedback({ tone: 'green', text: 'Serial 1D barcode scanner connected.' });
    } catch (err) {
      setFeedback({
        tone: 'red',
        text: err instanceof Error ? err.message : 'Unable to connect serial scanner.',
      });
    } finally {
      setIsHardwareBusy(false);
    }
  }

  function handlePreviewReceipt() {
    const sampleSale: Sale = lastReceipt || {
      id: 'test-80mm',
      sale_number: 'TEST-80MM-0001',
      cashier_id: 'test',
      cashier_name: cashierName,
      terminal_id: terminalId,
      total: 1250,
      payment_method: 'cash',
      status: 'completed',
      source: 'online_pos',
      created_at: new Date().toISOString(),
      items: [
        {
          id: 'test-item-1',
          sale_id: 'test-80mm',
          product_id: 'prod-1',
          product_name: 'Complete Fertilizer NPK 14-14-14',
          sku: 'AGR-FERT-001',
          quantity: 1,
          unit_id: 'u-1',
          unit_name: 'sack (50 kg)',
          conversion_factor: 50,
          quantity_base: 50,
          unit_price: 1250,
          line_total: 1250,
        },
      ],
    };
    setHardwareModalOpen(false);
    setPreviewReceiptSale(sampleSale);
  }

  const offlineCatalogWarnedRef = useRef(false);
  useEffect(() => {
    const needsCatalog = Boolean(offlineMode && !catalogData && !catalogLoading);
    if (needsCatalog && !offlineCatalogWarnedRef.current) {
      offlineCatalogWarnedRef.current = true;
      toast.warning(t('Connect once to download the product catalog before taking offline sales.'));
    } else if (!needsCatalog) {
      offlineCatalogWarnedRef.current = false;
    }
  }, [offlineMode, catalogData, catalogLoading, t]);

  return (
    <div
      className={
        tab === 'register'
          ? 'flex min-h-0 flex-col lg:flex-1 lg:overflow-hidden'
          : 'space-y-5'
      }
    >
      {tab === 'register' ? (
        <div className="grid grid-cols-1 gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_328px] lg:overflow-hidden">
          {/* Pickup and product catalog */}
          <div className="flex min-w-0 flex-col gap-3 lg:min-h-0 lg:overflow-hidden">
            {/* Pre-Order Token Scanner */}
            <div className="shrink-0 rounded-xl border border-[#E2E8E4] bg-white px-3.5 py-3 space-y-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-display text-sm font-semibold text-[#0F172A]">
                    {t('Online Pre-Order Token Fulfillment')}
                  </h2>
                  <p className="text-[11px] text-[#64748B]">
                    {t('Scan or enter a shareholder pickup token (e.g. ARG-ORD-8821) to convert an online pre-order into a POS sale')}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-700">{terminalId}</span>
                  {pendingSaleCount > 0 && (
                    <span role="status" className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800">
                      {pendingSaleCount} {t('pending sync')}
                    </span>
                  )}
                </div>
              </div>

              <form onSubmit={handleScanSubmit} className="flex flex-wrap gap-2">
                <div className="relative min-w-[min(100%,12rem)] flex-1">
                  <ScanBarcode className="pointer-events-none absolute left-3 top-2 h-4 w-4 text-[#64748B]" />
                  <input
                    ref={tokenInputRef}
                    type="text"
                    aria-label={t('Pre-order fulfillment token')}
                    value={tokenInput}
                    onKeyDown={trackInputScannerBurst}
                    onChange={(e) => {
                      setTokenInput(e.target.value);
                      setHighlightPickup(false);
                    }}
                    placeholder={t('Scan 1D barcode or enter token code (e.g. ARG-ORD-8821)')}
                    className={`w-full rounded-lg border py-1.5 pl-9 pr-3 font-mono text-sm transition-colors focus:outline-none focus:ring-2 ${
                      highlightPickup
                        ? 'border-amber-500 bg-amber-50/50 ring-2 ring-amber-400/50 focus:border-amber-500 focus:ring-amber-400/50'
                        : 'border-[#CBD5E1] bg-white focus:border-[#15803D] focus:ring-[#15803D]/20'
                    }`}
                  />
                </div>
                <button
                  type="submit"
                  disabled={scanMutation.isPending || checkoutBusy}
                  className="rounded-lg border border-[#15803D] bg-white px-4 py-1.5 text-xs font-medium text-[#15803D] hover:bg-[#F0FDF4] whitespace-nowrap shrink-0"
                >
                  {scanMutation.isPending ? t('Checking...') : t('Retrieve Order')}
                </button>
              </form>

            </div>

            {/* Indexed Search Card (10 per page with on-demand pagination) */}
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#E2E8E4] bg-white">
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#F1F5F9] px-3.5 py-2.5">
                <div className="min-w-0">
                  <h2 id="pos-product-catalog-heading" className="font-display text-sm font-semibold leading-tight text-[#0F172A]">
                    {t('Product & Barcode Search')}
                  </h2>
                  <p className="text-[11px] text-[#64748B]">
                    {t('Browse all active items or search by SKU prefix, exact barcode, or product name (10 per page)')}
                  </p>
                </div>
                <div className="flex w-full min-w-0 max-w-full items-center gap-2 sm:w-auto">
                  <div className="relative min-w-0 w-full sm:w-72 md:w-80">
                    <Search className="pointer-events-none absolute left-3 top-2 h-3.5 w-3.5 text-[#64748B]" />
                    <input
                      ref={productSearchRef}
                      type="search"
                      aria-keyshortcuts="F2"
                      title={t('Search POS products by name, SKU, or barcode') + ' (F2)'}
                      aria-label={t('Search POS products by name, SKU, or barcode')}
                      value={searchInput}
                      onFocus={() => { inputBurstRef.current = { times: [], lastAt: 0 }; }}
                      onKeyDown={handleProductSearchKeyDown}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder={t('Search SKU (AGR-FERT), barcode (480001001001), or product name...')}
                      className="w-full rounded-lg border border-[#CBD5E1] bg-white py-1.5 pl-8 pr-3 text-xs focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setHardwareModalOpen(true)}
                    aria-label={t('1D Scanner & 80mm Printer')}
                    title={t('1D Scanner & 80mm Printer') + ' · ' + t(scannerStatus)}
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border hover:border-[#15803D] focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-600 ${
                      scannerDetected ? 'border-emerald-200 bg-emerald-50 text-[#15803D]' : 'border-[#CBD5E1] text-[#475569]'
                    }`}
                  >
                    <Sliders className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div
                ref={productListRef}
                role="region"
                aria-labelledby="pos-product-catalog-heading"
                tabIndex={0}
                className="min-h-0 max-h-[48dvh] overflow-y-auto overscroll-contain p-3.5 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-600 lg:max-h-none lg:flex-1"
              >
                {!offlineMode && searchQuery.isLoading && !searchQuery.data ? (
                  <LoadingSkeleton rows={3} />
                ) : !offlineMode && searchQuery.isError ? (
                  <ErrorState
                    message={(searchQuery.error as Error).message}
                    onRetry={() => searchQuery.refetch()}
                  />
                ) : visibleProducts.length === 0 ? (
                  <EmptyState
                    title={t('No matching products')}
                    description={
                      debouncedQuery
                        ? t('No active inventory items matched "{query}". Try searching "AGR", "Fertilizer", or "Seeds".', { query: debouncedQuery })
                        : t('Enter at least 1 character of a product name, SKU prefix, or scan a barcode.')
                    }
                  />
                ) : (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-3">
                    {visibleProducts.map((product) => {
                      const queued = reservedStock(product.id);
                      const remaining = availableForCart(product, queued, cart);
                      return (
                        <article key={product.id} className="flex min-w-0 flex-col gap-3 rounded-lg border border-[#E2E8E4] bg-white p-3">
                          <div className="flex min-w-0 items-start gap-3">
                            <div className="h-16 w-11 shrink-0 overflow-hidden rounded-md border border-[#E2E8E4] bg-[#EEF3F0]">
                              <img
                                src={resolveProductImage(product.image_url)}
                                alt=""
                                referrerPolicy="no-referrer"
                                className="h-full w-full object-cover"
                              />
                            </div>
                            <div className="min-w-0">
                              <h3 className="break-words text-sm font-semibold leading-snug text-[#0F172A]">{product.name}</h3>
                              <p className="mt-1 break-words font-mono text-[11px] text-[#64748B]">{product.sku}</p>
                              <p className="mt-1 text-xs font-medium text-[#334155] tabular-nums">
                                {t('{stock} {unit} in stock', {
                                  stock: Math.max(0, product.stock_base - queued).toLocaleString('en-PH', { maximumFractionDigits: 4 }),
                                  unit: product.base_unit,
                                })}
                              </p>
                            </div>
                          </div>

                          <ul className="mt-auto space-y-2 border-t border-[#E2E8E4] pt-3">
                            {product.units.map((unit) => {
                              const sellableUnits = wholeSellingUnits(remaining, unit.conversion_factor);
                              return (
                                <li key={unit.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-[#F7F9F8] px-2.5 py-2">
                                  <div className="min-w-0 flex-auto">
                                    <p className="break-words text-xs font-medium text-[#0F172A]">{unit.unit_name}</p>
                                    <p className="mt-0.5 font-mono text-xs font-semibold text-[#15803D] tabular-nums">
                                      {formatPHP(unit.selling_price)}
                                    </p>
                                    {sellableUnits > 0 && <p className="mt-0.5 text-[11px] text-slate-600">
                                      {t('{count} available', { count: sellableUnits.toLocaleString('en-PH') })}
                                    </p>}
                                  </div>
                                  {sellableUnits === 0 ? (
                                    <span className="text-xs text-[#64748B]">{t('Unavailable')}</span>
                                  ) : (
                                    <button
                                      type="button"
                                      aria-label={t('Add {unit} of {product}', { unit: unit.unit_name, product: product.name })}
                                      disabled={scanMutation.isPending || checkoutBusy}
                                      onClick={() => setProductSelection({ product, unitId: unit.id })}
                                      className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-md bg-[#15803D] px-3 text-xs font-semibold text-white hover:bg-[#166534] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#15803D] disabled:opacity-50"
                                    >
                                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                                      {t('Add')}
                                    </button>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="shrink-0">
                <PaginationBar
                  compact
                  page={currentProductPage}
                  perPage={PRODUCTS_PER_PAGE}
                  total={totalProducts}
                  totalPages={totalProductPages}
                  itemCount={visibleProducts.length}
                  isFetching={!offlineMode && searchQuery.isFetching}
                  onPageChange={setProductPage}
                />
              </div>
            </div>
          </div>

          {/* Right Column: Viewport-locked Scrollable POS Checkout Cart */}
          <div className="flex min-h-0 flex-col lg:h-full lg:overflow-hidden">
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#E2E8E4] bg-white">
              {/* Pinned Cart Header */}
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E2E8E4] px-4 py-3">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 ref={transactionHeadingRef} tabIndex={-1} className="truncate font-display text-base font-semibold text-[#0F172A]">
                    {t('Current Transaction')}
                  </h2>
                  {transactionLineCount > 0 ? (
                    <span className="rounded-full bg-[#F0FDF4] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#15803D] tabular-nums">
                      {transactionLineCount}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {lastReceipt ? (
                    <button
                      type="button"
                      onClick={() => setPreviewReceiptSale(lastReceipt)}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-[#15803D] hover:bg-emerald-100 whitespace-nowrap"
                    >
                      <Receipt className="h-3 w-3" />
                      <span>{t('Last Receipt')}</span>
                    </button>
                  ) : null}
                  {transactionLineCount > 0 ? (
                    <button
                      type="button"
                      aria-label={
                        selectedCartLines.length > 0
                          ? t('Delete selected cart items ({count})', { count: selectedCartLines.length })
                          : t('Delete All')
                      }
                      title={
                        selectedCartLines.length > 0
                          ? t('Delete selected cart items ({count})', { count: selectedCartLines.length })
                          : t('Delete All')
                      }
                      onClick={() => {
                        if (selectedCartLines.length > 0) {
                          setPendingConfirm({
                            kind: 'delete-cart-selected',
                            lines: selectedCartLines,
                          });
                        } else {
                          setPendingConfirm({ kind: 'delete-cart-all' });
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs font-medium text-[#DC2626] transition-colors hover:bg-red-100 whitespace-nowrap"
                    >
                      <Trash2 className="h-3.5 w-3.5 shrink-0" />
                      {selectedCartLines.length > 0 ? (
                        <span className="font-mono text-[11px] font-semibold tabular-nums">
                          {selectedCartLines.length}
                        </span>
                      ) : null}
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Internally Scrollable Cart Line Items */}
              <div className="min-h-0 flex-1 overflow-y-auto px-4">
                {scannedOrder && (
                  <div className="my-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-emerald-900">{t('Pre-order pickup')}</p>
                        <p className="break-all font-mono text-slate-700">{scannedOrder.order_number}</p>
                        <p className="text-slate-600">{scannedOrder.shareholder_name}</p>
                      </div>
                      <button type="button" onClick={() => setScannedOrder(null)}
                        className="rounded-md border border-emerald-200 bg-white px-2 py-1 text-slate-700 hover:bg-slate-50">
                        {t('Remove Pickup')}
                      </button>
                    </div>
                    <ul className="mt-2 divide-y divide-emerald-200">
                      {scannedOrder.items.map((item) => (
                        <li key={item.id} className="flex justify-between gap-2 py-1.5">
                          <span>{item.product_name} · {item.quantity} × {item.unit_name}</span>
                          <span className="shrink-0 font-mono tabular-nums">{formatPHP(item.line_total)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {transactionLineCount === 0 ? (
                  <p className="py-10 text-center text-sm text-[#64748B]">
                    {t('Add a product to begin checkout.')}
                  </p>
                ) : (
                  <div className="divide-y divide-[#E2E8E4]">
                    {cart.map((line) => {
                      const key = cartLineKey(line);
                      const isSelected = selectedCartKeys.includes(key);
                      const product = (offlineMode ? undefined : visibleProducts.find((item) => item.id === line.product_id)) ?? catalogById.get(line.product_id);
                      const factor = product?.units.find((unit) => unit.id === line.unit_id)?.conversion_factor ?? line.conversion_factor;
                      const maxQty = product ? wholeSellingUnits(availableForCart(product, reservedStock(product.id), cart, line.unit_id), factor) : undefined;
                      return (
                        <div
                          key={key}
                          className={`py-2.5 space-y-1.5 transition-colors ${
                            isSelected ? '-mx-4 bg-red-50/40 px-4' : ''
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              aria-label={t('Select {product}', { product: line.product_name })}
                              onChange={() => toggleCartLineSelection(key)}
                              className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-[#CBD5E1] accent-[#DC2626]"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-medium leading-snug text-[#0F172A]">
                                {line.product_name}
                              </div>
                              <div className="font-mono text-[11px] text-[#64748B]">
                                {line.unit_name} · {factor} {product?.base_unit ?? 'base units'}/unit ·{' '}
                                {formatPHP(line.unit_price)}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between pl-6">
                            <QuantityStepper
                              value={line.quantity}
                              max={maxQty}
                              onChange={(quantity) => updateQty(line.product_id, line.unit_id, quantity)}
                              label={t('Quantity for {product}', { product: line.product_name })}
                              decreaseLabel={t('Decrease quantity for {product}', { product: line.product_name })}
                              increaseLabel={t('Increase quantity for {product}', { product: line.product_name })}
                              removeAtZero
                            />

                            <div className="text-right">
                              <div className="font-mono text-sm font-semibold text-[#0F172A] tabular-nums">
                                {formatPHP(line.quantity * line.unit_price)}
                              </div>
                              <div className="font-mono text-[11px] text-[#64748B] tabular-nums">
                                -{convertToBaseUnit(line.quantity, factor)} {product?.base_unit ?? 'base units'}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Pinned Cart Checkout Footer */}
              <div className="shrink-0 border-t border-[#E2E8E4] bg-white px-4 py-3 space-y-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-sm font-medium text-[#475569]">{t('Total Due')}</span>
                  <span className="font-mono text-2xl font-bold text-[#0F172A] tabular-nums">
                    {formatPHP(transactionTotal)}
                  </span>
                </div>

                <button
                  type="button"
                  aria-keyshortcuts="F8"
                  title={t('Review checkout') + ' (F8)'}
                  disabled={!transactionLineCount || checkoutBusy || scanMutation.isPending}
                  onClick={() => setPendingConfirm({ kind: 'checkout' })}
                  className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#15803D] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#166534] disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span>
                    {checkoutBusy
                      ? t('Posting Transaction...')
                      : scannedOrder
                      ? t('Complete Pickup')
                      : offlineMode
                      ? t('Save Cash Sale')
                      : t('Complete Sale')}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <PosSalesReturnsLedger
          offlineMode={!localCashier && (serverOffline || !session?.token)}
          onPreviewReceipt={setPreviewReceiptSale}
          savedSales={session?.user.role === 'cashier' ? {
            receipts: receiptHistory?.receipts ?? [],
            originals: (receiptHistory?.originals ?? [])
              .filter((event) => event.terminal_id === terminalId && event.cashier_id === session.user.id)
              .map((event) => savedCashSale(event, cashierName)),
            queued: offlineOutbox
              .filter((event) => event.terminal_id === terminalId && event.cashier_id === session.user.id)
              .map((event) => savedCashSale(event, cashierName)),
            lastReceipt: lastReceipt?.cashier_id === session.user.id && lastReceipt.terminal_id === terminalId
              ? lastReceipt
              : null,
          } : undefined}
        />
      )}

      {productSelection && (
        <ProductSelectionDialog
          key={productSelection.product.id + ':' + (productSelection.unitId ?? '')}
          product={productSelection.product}
          initialUnitId={productSelection.unitId}
          availableStock={availableForCart(productSelection.product, reservedStock(productSelection.product.id), cart)}
          addLabel={t('Add to Transaction')}
          keyboardCheckout
          onAdd={(unit, quantity) => addProductUnit(productSelection.product, unit, quantity)}
          onClose={() => setProductSelection(null)}
        />
      )}

      <ConfirmDialog
        open={Boolean(posConfirmConfig)}
        title={posConfirmConfig?.title || ''}
        description={posConfirmConfig?.description || ''}
        details={posConfirmConfig?.details || []}
        confirmLabel={posConfirmConfig?.confirmLabel}
        cancelLabel={t('Cancel')}
        tone={posConfirmConfig?.tone}
        isPending={checkoutBusy}
        confirmDisabled={pendingConfirm?.kind === 'load-pickup' && Boolean(scannedOrder)}
        alternateAction={pendingConfirm?.kind === 'load-pickup' ? {
          label: t('Clear Transaction'),
          onClick: () => loadPickup(pendingConfirm.order, true),
        } : undefined}
        onConfirm={handleConfirmAction}
        onCancel={() => setPendingConfirm(null)}
      />

      <PosHardwareModal
        open={hardwareModalOpen}
        settings={hardwareSettings}
        connectedPrinter={connectedPrinter}
        serialScannerConnected={Boolean(serialScannerHandle)}
        isBusy={isHardwareBusy}
        onUpdateSettings={updateHardwareSettings}
        onConnectUsbPrinter={handleConnectUsbPrinter}
        onConnectSerialPrinter={handleConnectSerialPrinter}
        onDisconnectPrinter={() => setConnectedPrinter(null)}
        onConnectSerialScanner={handleConnectSerialScanner}
        onDisconnectSerialScanner={() => {
          void serialScannerHandle?.close();
          setSerialScannerHandle(null);
        }}
        onPreviewReceipt={handlePreviewReceipt}
        onClose={() => setHardwareModalOpen(false)}
      />

      <ThermalReceiptModal
        sale={previewReceiptSale}
        cashierName={cashierName}
        onClose={() => setPreviewReceiptSale(null)}
      />
    </div>
  );
}
