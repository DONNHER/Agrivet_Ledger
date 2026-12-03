import type { ApiResponse, AuthSession, OfflineSyncEventPayload, Order, Product, Sale, SaleItem } from '../types/domain';

interface DesktopPosSnapshot {
  catalog: Product[] | null;
  outbox: OfflineSyncEventPayload[];
}

export interface RegisterReceiptHistory {
  receipts: Sale[] | null;
  originals: OfflineSyncEventPayload[];
}

export interface PickupCheckout {
  client_sale_id: string;
  items: Pick<SaleItem, 'product_id' | 'unit_id' | 'quantity'>[];
}

interface DesktopPosBridge {
  localSignIn: (email: string, password: string) => Promise<AuthSession['user'] | null>;
  localSignOut: () => Promise<void>;
  localEnroll: (token: string, password: string) => Promise<AuthSession['user']>;
  syncHealth: () => Promise<boolean>;
  syncCatalog: () => Promise<Product[]>;
  syncSales: () => Promise<{ results: Array<{ event_id: string; status: string; reason?: string }> }>;
  receiptHistory: () => Promise<RegisterReceiptHistory>;
  requestSalesLedger: <T>(path: string, method: string, body?: string) => Promise<ApiResponse<T>>;
  syncReceiptHistory: () => Promise<void>;
  retrieveOrder: (token: string) => Promise<Order>;
  fulfillOrder: (orderId: string, checkout: PickupCheckout) => Promise<Sale>;
  internetOnline?: () => Promise<boolean>;
  snapshot: (terminalId?: string) => Promise<DesktopPosSnapshot>;
  saveCatalog: (products: Product[], terminalId?: string) => Promise<void>;
  queueSale: (event: OfflineSyncEventPayload) => Promise<OfflineSyncEventPayload[]>;
  acknowledgeSales: (ids: string[]) => Promise<OfflineSyncEventPayload[]>;
}

declare global {
  interface Window {
    argivitDesktop?: DesktopPosBridge;
  }
}

const CATALOG_KEY = 'argivit_pos_catalog_v1';
const SESSION_KEY = 'argivit_pos_cashier_v1';

export function getDesktopPosBridge(): DesktopPosBridge | undefined {
  return typeof window === 'undefined' ? undefined : window.argivitDesktop;
}

export async function initializeDesktopPos(bridge: DesktopPosBridge): Promise<OfflineSyncEventPayload[]> {
  const snapshot = await bridge.snapshot();
  return snapshot.outbox;
}

export function createPosSaleId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function catalogKey(terminalId: string): string {
  return terminalId === 'TERMINAL-001' ? CATALOG_KEY : CATALOG_KEY + ':' + terminalId;
}

export function loadPosCatalog(terminalId: string): Product[] | undefined {
  if (getDesktopPosBridge()) return undefined;
  try {
    const value = JSON.parse(localStorage.getItem(catalogKey(terminalId)) ?? 'null');
    return Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export async function savePosCatalog(products: Product[], terminalId: string): Promise<void> {
  const desktop = getDesktopPosBridge();
  if (desktop) {
    await desktop.saveCatalog(products, terminalId);
    return;
  }
  try {
    localStorage.setItem(catalogKey(terminalId), JSON.stringify(products));
  } catch {
    // The online register can still use the in-memory catalog.
  }
}

export function saveOfflineCashier(session: AuthSession | null): void {
  try {
    if (session?.user.role === 'cashier' && !session.impersonated_by) {
      const remember = session.session?.remembered ?? true;
      const storage = remember ? localStorage : sessionStorage;
      (remember ? sessionStorage : localStorage).removeItem(SESSION_KEY);
      storage.setItem(SESSION_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
    }
  } catch {
    // Offline startup requires accessible browser storage.
  }
}

export function loadOfflineCashier(token: string): AuthSession | null {
  try {
    const session = JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? localStorage.getItem(SESSION_KEY) ?? 'null') as AuthSession | null;
    if (session?.token !== token || session.user.role !== 'cashier' || session.impersonated_by) return null;
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp?: number };
    return typeof payload.exp === 'number' && payload.exp * 1000 > Date.now() ? session : null;
  } catch {
    return null;
  }
}

export function isPosConnectionError(error: unknown): boolean {
  return error instanceof TypeError ||
    (error instanceof DOMException && error.name === 'TimeoutError');
}
