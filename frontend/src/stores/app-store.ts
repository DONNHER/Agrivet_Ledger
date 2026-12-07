import { create } from 'zustand';
import { usePosStore } from './pos-store';
import { setStoredToken } from '../lib/api';
import { getDesktopPosBridge, saveOfflineCashier } from '../lib/posOffline';
import type { AuthSession, OfflineSyncEventPayload, UserRole } from '../types/domain';

export type WorkspaceId =
  | 'dashboard'
  | 'pos'
  | 'shop'
  | 'seller'
  | 'orders'
  | 'inventory'
  | 'shareholders'
  | 'loans'
  | 'reports'
  | 'settings'
  | 'branch-staff'
  | 'notification'
  | 'profile';

export function getDefaultWorkspaceForRole(role: UserRole): WorkspaceId {
  switch (role) {
    case 'cashier':
      return 'pos';
    case 'branch_manager':
      return 'branch-staff';
    case 'shareholder':
      return 'shop';
    case 'manager':
      return 'loans';
    case 'admin':
    default:
      return 'dashboard';
  }
}

export function canAccessWorkspace(role: UserRole, workspace: WorkspaceId): boolean {
  if (workspace === 'notification') return true;
  const matrix: Record<UserRole, WorkspaceId[]> = {
    admin: ['dashboard', 'pos', 'shop', 'orders', 'inventory', 'shareholders', 'loans', 'reports', 'settings', 'profile'],
    manager: ['loans', 'shareholders', 'profile'],
    branch_manager: ['branch-staff', 'profile'],
    cashier: ['pos', 'inventory', 'profile'],
    shareholder: ['shop', 'seller', 'orders', 'shareholders', 'loans', 'profile'],
  };
  return matrix[role].includes(workspace);
}

const OUTBOX_KEY = 'argivit_pos_offline_outbox_v1';

function readOutbox(): OfflineSyncEventPayload[] {
  const value = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? '[]');
  if (!Array.isArray(value)) throw new Error('The saved sales queue is unreadable.');
  return value as OfflineSyncEventPayload[];
}

function loadOutbox(): OfflineSyncEventPayload[] {
  try {
    return readOutbox();
  } catch {
    return [];
  }
}

async function updateOutbox(
  update: (events: OfflineSyncEventPayload[]) => OfflineSyncEventPayload[],
  publish: (events: OfflineSyncEventPayload[]) => void,
): Promise<void> {
  const commit = () => {
    // Read under the lock so another tab's newly saved sales stay in the queue.
    const next = update(readOutbox());
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(next));
    publish(next);
  };
  if (navigator.locks) await navigator.locks.request(OUTBOX_KEY, commit);
  else commit();
}

export interface WorkspaceSubTabs {
  pos: 'register' | 'sales';
  shop: string;
  orders: 'all' | 'confirmed' | 'fulfilled' | 'cancelled';
  inventory: 'balances' | 'movements' | 'receipt' | 'adjust' | 'create' | 'import-export';
  loans: 'list' | 'details' | 'applications' | 'accounts' | 'interest' | 'payments';
  settings: 'users' | 'site' | 'policy' | 'sync' | 'audit' | 'data';
}

const DEFAULT_SUB_TABS: WorkspaceSubTabs = {
  pos: 'register',
  shop: 'all',
  orders: 'all',
  inventory: 'balances',
  loans: 'list',
  settings: 'users',
};

export type AdminPortalMode = 'pos' | 'loan';

export interface WorkspaceFocus {
  workspace: WorkspaceId;
  query?: string;
  status?: string;
  loanNumber?: string;
  memberQuery?: string;
  notificationId?: string;
  previousWorkspace?: WorkspaceId;
  returnApprovalId?: string;
  loanApplicationId?: string;
}

interface AppState {
  session: AuthSession | null;
  activeWorkspace: WorkspaceId;
  adminMode: AdminPortalMode;
  subTabs: WorkspaceSubTabs;
  workspaceFocus: WorkspaceFocus | null;
  offlineMode: boolean;
  terminalId: string;
  offlineOutbox: OfflineSyncEventPayload[];
  setSession: (session: AuthSession | null) => void;
  setActiveWorkspace: (workspace: WorkspaceId) => void;
  setAdminMode: (mode: AdminPortalMode) => void;
  setWorkspaceSubTab: <K extends keyof WorkspaceSubTabs>(
    workspace: K,
    subTab: WorkspaceSubTabs[K]
  ) => void;
  navigateToWorkspace: (
    workspace: WorkspaceId,
    subTab?: string,
    focus?: Omit<WorkspaceFocus, 'workspace'>
  ) => void;
  clearWorkspaceFocus: () => void;
  setOfflineMode: (offline: boolean) => void;
  setTerminalId: (terminalId: string) => void;
  enqueueOfflineEvent: (evt: OfflineSyncEventPayload) => Promise<void>;
  removeSyncedEvents: (eventIds: string[]) => Promise<void>;
  logout: () => void;
}

function resolveAdminModeForWorkspace(
  current: AdminPortalMode,
  workspace: WorkspaceId
): AdminPortalMode {
  if (workspace === 'loans' || workspace === 'shareholders') return 'loan';
  if (
    workspace === 'pos' ||
    workspace === 'shop' ||
    workspace === 'orders' ||
    workspace === 'inventory'
  ) {
    return 'pos';
  }
  return current;
}

export const useAppStore = create<AppState>((set) => ({
  session: null,
  activeWorkspace: 'dashboard',
  adminMode: 'pos',
  subTabs: { ...DEFAULT_SUB_TABS },
  workspaceFocus: null,
  offlineMode: typeof navigator !== 'undefined' && !navigator.onLine,
  terminalId: 'TERMINAL-001',
  offlineOutbox: getDesktopPosBridge() ? [] : loadOutbox(),

  setSession: (session) => {
    setStoredToken(session?.token ?? null, session?.session?.remembered);
    saveOfflineCashier(session);
    set((state) => {
      if (state.session?.user.id !== session?.user.id) {
        usePosStore.setState({ cart: [], scannedOrder: null, lastReceipt: null });
      }
      if (!session) {
        return {
          session: null,
          terminalId: 'TERMINAL-001',
          activeWorkspace: 'dashboard',
          adminMode: 'pos',
          subTabs: { ...DEFAULT_SUB_TABS },
        };
      }
      const isSameUser = state.session?.user.id === session.user.id;
      const nextWorkspace =
        isSameUser && canAccessWorkspace(session.user.role, state.activeWorkspace)
          ? state.activeWorkspace
          : getDefaultWorkspaceForRole(session.user.role);
      const defaultSubTabs: WorkspaceSubTabs = {
        ...DEFAULT_SUB_TABS,
        inventory: session.user.role === 'manager' ? 'movements' : 'balances',
      };
      return {
        session,
        terminalId: session.user.terminal_id ?? 'TERMINAL-001',
        activeWorkspace: nextWorkspace,
        ...(isSameUser ? {} : { adminMode: 'pos', subTabs: defaultSubTabs }),
      };
    });
  },

  setAdminMode: (adminMode) => set({ adminMode }),

  setActiveWorkspace: (activeWorkspace) =>
    set((state) => {
      if (state.session && !canAccessWorkspace(state.session.user.role, activeWorkspace)) {
        return { activeWorkspace: getDefaultWorkspaceForRole(state.session.user.role) };
      }
      return {
        activeWorkspace,
        ...(state.session?.user.role === 'admin'
          ? { adminMode: resolveAdminModeForWorkspace(state.adminMode, activeWorkspace) }
          : {}),
      };
    }),
  setWorkspaceSubTab: (workspace, subTab) =>
    set((state) => ({
      subTabs: {
        ...state.subTabs,
        [workspace]: subTab,
      },
    })),
  navigateToWorkspace: (workspace, subTab, focus) =>
    set((state) => {
      if (state.session && !canAccessWorkspace(state.session.user.role, workspace)) {
        return { activeWorkspace: getDefaultWorkspaceForRole(state.session.user.role) };
      }
      const nextAdminMode =
        state.session?.user.role === 'admin'
          ? { adminMode: resolveAdminModeForWorkspace(state.adminMode, workspace) }
          : {};
      const nextFocus: WorkspaceFocus | null = focus ? { workspace, ...focus } : null;
      const nextSubTab = subTab ?? (workspace === 'loans' ? DEFAULT_SUB_TABS.loans : undefined);
      if (
        nextSubTab &&
        (workspace === 'pos' ||
          workspace === 'shop' ||
          workspace === 'orders' ||
          workspace === 'inventory' ||
          workspace === 'loans' ||
          workspace === 'settings')
      ) {
        return {
          activeWorkspace: workspace,
          workspaceFocus: nextFocus,
          ...nextAdminMode,
          subTabs: {
            ...state.subTabs,
            [workspace]: nextSubTab,
          },
        };
      }
      return { activeWorkspace: workspace, workspaceFocus: nextFocus, ...nextAdminMode };
    }),
  clearWorkspaceFocus: () => set({ workspaceFocus: null }),
  setOfflineMode: (offlineMode) => set({ offlineMode }),
  setTerminalId: (terminalId) => set({ terminalId }),

  enqueueOfflineEvent: async (evt) => {
    const desktop = getDesktopPosBridge();
    if (desktop) {
      set({ offlineOutbox: await desktop.queueSale(evt) });
      return;
    }
    await updateOutbox(
      (events) => events.some((event) => event.event_id === evt.event_id) ? events : [...events, evt],
      (offlineOutbox) => set({ offlineOutbox }),
    );
  },

  removeSyncedEvents: async (eventIds) => {
    const desktop = getDesktopPosBridge();
    if (desktop) {
      set({ offlineOutbox: await desktop.acknowledgeSales(eventIds) });
      return;
    }
    const removed = new Set(eventIds);
    await updateOutbox(
      (events) => events.filter((event) => !removed.has(event.event_id)),
      (offlineOutbox) => set({ offlineOutbox }),
    );
  },

  logout: () => {
    void getDesktopPosBridge()?.localSignOut().catch(() => {});
    setStoredToken(null);
    saveOfflineCashier(null);
    usePosStore.setState({ cart: [], scannedOrder: null, lastReceipt: null });
    set({ session: null, activeWorkspace: 'dashboard' });
  },
}));

if (typeof window !== 'undefined' && !getDesktopPosBridge()) {
  window.addEventListener('storage', (event) => {
    if (event.key === OUTBOX_KEY || event.key === null) {
      useAppStore.setState({ offlineOutbox: loadOutbox() });
    }
  });
}
