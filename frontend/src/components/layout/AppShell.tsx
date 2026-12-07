import { getDesktopPosBridge } from '../../lib/posOffline';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  ClipboardList,
  Landmark,
  LayoutDashboard,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Store,
  User as UserIcon,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { formatPHP } from '../../lib/productAssets';
import { useLanguage, useTranslate, type Language, type MessageKey } from '../../lib/language';
import {
  canAccessWorkspace,
  useAppStore,
  type WorkspaceId,
} from '../../stores/app-store';
import { useCartStore } from '../../stores/cart-store';
import type { AuthSession, UserRole } from '../../types/domain';
import { AdminAiChatbot } from './AdminAiChatbot';
import { AdminReturnApprovalPopup } from './AdminReturnApprovalPopup';
import { NotificationBell } from './NotificationBell';
import { DataPrivacyDialog } from '../ui/DataPrivacyDialog';
import { MemberLoanGuide, type LoanGuideWorkspace } from '../../modules/loans/MemberLoanGuide';

interface SubNavItem {
  id: string;
  label: MessageKey;
  roles?: UserRole[];
}

interface NavItem {
  id: WorkspaceId;
  label: MessageKey;
  icon: typeof LayoutDashboard;
  subItems?: SubNavItem[];
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  {
    id: 'pos',
    label: 'POS Terminal',
    icon: ShoppingCart,
    subItems: [
      { id: 'register', label: 'POS Register' },
      { id: 'sales', label: 'Sales & Returns' },
    ],
  },
  {
    id: 'shop',
    label: 'Online Shop',
    icon: ShoppingBag,
    subItems: [
      { id: 'all', label: 'All Supplies' },
      { id: 'Crop Care & Inputs', label: 'Crop Care & Inputs' },
      { id: 'Fertilizers & Soil', label: 'Fertilizers & Soil' },
      { id: 'Livestock Feed', label: 'Livestock Feed' },
      { id: 'Seeds & Planting', label: 'Seeds & Planting' },
    ],
  },
  { id: 'seller', label: 'My Store', icon: Store },
  {
    id: 'orders',
    label: 'Orders',
    icon: ClipboardList,
    subItems: [
      { id: 'all', label: 'All Orders' },
      { id: 'confirmed', label: 'Confirmed' },
      { id: 'fulfilled', label: 'Fulfilled' },
      { id: 'cancelled', label: 'Cancelled' },
    ],
  },
  {
    id: 'inventory',
    label: 'Products & Inventory',
    icon: Package,
    subItems: [
      { id: 'balances', label: 'Stock Balances', roles: ['admin', 'cashier'] },
      { id: 'movements', label: 'Ledger Movements', roles: ['admin', 'manager'] },
    ],
  },
  { id: 'shareholders', label: 'Shareholders', icon: Users },
  {
    id: 'loans', label: 'Loan Management', icon: Landmark,
    subItems: [
      { id: 'list', label: 'Loans Management', roles: ['admin'] },
      { id: 'interest', label: 'Interest Rates', roles: ['admin'] },
    ],
  },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  {
    id: 'settings',
    label: 'Settings & Admin',
    icon: Settings,
    subItems: [
      { id: 'users', label: 'Users & Roles', roles: ['admin'] },
      { id: 'policy', label: 'Capital & Loan Policy', roles: ['admin'] },
      { id: 'sync', label: 'Offline Sync & Conflicts', roles: ['admin'] },
      { id: 'audit', label: 'Audit Logs', roles: ['admin'] },
      { id: 'data', label: 'Data & Backups', roles: ['admin'] },
    ],
  },
  { id: 'branch-staff', label: 'Branch Staff', icon: Users },
  { id: 'profile', label: 'Profile', icon: UserIcon },
];

function getVisibleSubItems(item: NavItem, role: UserRole): SubNavItem[] {
  if (!item.subItems) return [];
  return item.subItems.filter((sub) => !sub.roles || sub.roles.includes(role));
}

export function AppShell({
  children,
  activeWorkspace,
  loanAccess,
  membershipPending = false,
  checkingServer = false,
  internetOffline = false,
  syncing = false,
}: {
  children: ReactNode;
  activeWorkspace: WorkspaceId;
  loanAccess: boolean;
  membershipPending?: boolean;
  checkingServer?: boolean;
  internetOffline?: boolean;
  syncing?: boolean;
}) {
  const t = useTranslate();
  const { language, setLanguage } = useLanguage();
  const {
    session,
    subTabs,
    adminMode,
    setAdminMode,
    setActiveWorkspace,
    navigateToWorkspace,
    offlineMode,
    offlineOutbox,
    setSession,
    logout,
  } = useAppStore();
  const { items: cartItems, setCartOpen, getTotal: getCartTotal } = useCartStore();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [miniMenuId, setMiniMenuId] = useState<WorkspaceId | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Partial<Record<WorkspaceId, boolean>>>({});
  const [sidebarMode, setSidebarMode] = useState<'shop' | 'loan'>('shop');
  const [privacyDialogOpen, setPrivacyDialogOpen] = useState(false);
  const [loanGuide, setLoanGuide] = useState<{ userId: string; origin: LoanGuideWorkspace } | null>(null);
  const sidebarContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSidebarMode('shop');
  }, [session?.user.id]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setMiniMenuId(null);
      }
    }
    function handleMouseDown(e: MouseEvent) {
      if (
        miniMenuId &&
        sidebarContainerRef.current &&
        !sidebarContainerRef.current.contains(e.target as Node)
      ) {
        setMiniMenuId(null);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('mousedown', handleMouseDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('mousedown', handleMouseDown);
    };
  }, [miniMenuId]);

  if (!session) return null;

  const { user, impersonated_by } = session;
  const loanPortal = import.meta.env.VITE_ARGIVET_ENTRY === 'loan';
  const connectionOffline = offlineMode || internetOffline;
  const offlineLabel = getDesktopPosBridge() ? 'Offline' : 'Offline · Cash only';
  const connectionLabel = t(connectionOffline
    ? offlineLabel
    : syncing ? 'Syncing register' : checkingServer ? 'Checking server' : 'Server connected');
  const syncGlow = syncing ? ' pos-sync-glow' : '';
  const totalCartQty = cartItems.reduce((sum, i) => sum + i.quantity, 0);
  const navItems = user.role === 'shareholder'
    ? NAV_ITEMS.map((item) => item.id === 'shareholders' ? { ...item, label: 'Membership' as const } : item.id === 'loans' ? { ...item, label: 'Loans' as const } : item)
    : NAV_ITEMS;
  const baseAllowedItems = navItems.filter((item) => canAccessWorkspace(user.role, item.id) &&
    (!session.local_cashier || item.id === 'pos') &&
    (item.id !== 'seller' || !session.impersonated_by) &&
    (item.id !== 'loans' || loanAccess) &&
    (!offlineMode || user.role !== 'cashier' || item.id === 'pos')
  );
  const isLoanWorkspace = activeWorkspace === 'loans' || activeWorkspace === 'shareholders';
  const showLoanHelp = user.role === 'shareholder' && isLoanWorkspace;
  const effectiveSidebarMode: 'shop' | 'loan' =
    isLoanWorkspace
      ? 'loan'
      : activeWorkspace === 'shop' || activeWorkspace === 'orders' || activeWorkspace === 'seller'
      ? 'shop'
      : sidebarMode;
  const effectiveAdminMode: 'pos' | 'loan' =
    isLoanWorkspace
      ? 'loan'
      : activeWorkspace === 'pos' ||
        activeWorkspace === 'shop' ||
        activeWorkspace === 'orders' ||
        activeWorkspace === 'inventory'
      ? 'pos'
      : adminMode;
  const allowedItems =
    user.role === 'shareholder'
      ? baseAllowedItems.filter((item) =>
          effectiveSidebarMode === 'shop'
            ? item.id === 'shop' || item.id === 'orders' || item.id === 'seller'
            : item.id === 'loans' || item.id === 'shareholders'
        )
      : user.role === 'admin' && !loanPortal
      ? baseAllowedItems.filter((item) =>
          effectiveAdminMode === 'pos'
            ? item.id !== 'profile' && item.id !== 'loans' && item.id !== 'shareholders'
            : item.id === 'dashboard' ||
              item.id === 'shareholders' ||
              item.id === 'loans' ||
              item.id === 'reports' ||
              item.id === 'settings'
        )
      : loanPortal && user.role !== 'branch_manager'
      ? baseAllowedItems.filter((item) => item.id === 'loans' || item.id === 'shareholders' || item.id === 'settings')
      : baseAllowedItems.filter((item) => item.id !== 'profile');
  const activeItem = navItems.find((i) => i.id === activeWorkspace) || allowedItems[0];
  const miniMenuItem =
    miniMenuId && allowedItems.some((i) => i.id === miniMenuId)
      ? allowedItems.find((i) => i.id === miniMenuId) || null
      : null;

  function getActiveSubTabFor(workspaceId: WorkspaceId): string | null {
    switch (workspaceId) {
      case 'pos':
        return subTabs.pos;
      case 'shop':
        return subTabs.shop;
      case 'orders':
        return subTabs.orders;
      case 'inventory':
        return subTabs.inventory;
      case 'loans':
        return subTabs.loans;
      case 'settings':
        return subTabs.settings;
      default:
        return null;
    }
  }

  function proceedToLoanMode() {
    setSidebarMode('loan');
    setMiniMenuId(null);
    setMobileOpen(false);
    setActiveWorkspace(loanAccess ? 'loans' : 'shareholders');
  }

  function startGuideAfterAgreement() {
    const key = 'argivit-member-loan-guide-v1:' + user.id;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, 'seen');
    } catch {
      // Help remains available even when the browser cannot save guide history.
    }
    setLoanGuide({ userId: user.id, origin: loanAccess ? 'loans' : 'shareholders' });
  }

  function closeLoanGuide() {
    if (loanGuide?.origin) setActiveWorkspace(loanGuide.origin === 'loans' && !loanAccess ? 'shareholders' : loanGuide.origin);
    setLoanGuide(null);
  }

  function handleSidebarModeChange(nextMode: 'shop' | 'loan') {
    if (nextMode === 'loan') {
      if (user.role === 'shareholder' && membershipPending && effectiveSidebarMode !== 'loan') {
        setMiniMenuId(null);
        setMobileOpen(false);
        setPrivacyDialogOpen(true);
        return;
      }
      proceedToLoanMode();
      return;
    }
    setSidebarMode('shop');
    setMiniMenuId(null);
    setMobileOpen(false);
    if (activeWorkspace !== 'shop' && activeWorkspace !== 'orders') {
      setActiveWorkspace('shop');
    }
  }

  function handleAdminModeChange(nextMode: 'pos' | 'loan') {
    setAdminMode(nextMode);
    setMiniMenuId(null);
    setMobileOpen(false);
    const sharedWorkspaces: WorkspaceId[] = ['dashboard', 'reports', 'settings', 'profile'];
    if (sharedWorkspaces.includes(activeWorkspace)) return;
    if ((nextMode === 'loan') !== isLoanWorkspace) setActiveWorkspace('dashboard');
  }

  function handleRailIconClick(item: NavItem) {
    const visibleSubs = getVisibleSubItems(item, user.role);
    if (visibleSubs.length === 0) {
      setMiniMenuId(null);
      if (item.id === 'loans') navigateToWorkspace('loans');
      else setActiveWorkspace(item.id);
      return;
    }
    if (miniMenuId === item.id) {
      setMiniMenuId(null);
      return;
    }
    setMiniMenuId(item.id);
  }

  async function handleExitImpersonation() {
    try {
      const res = await apiRequest<AuthSession>('/admin/impersonation', {
        method: 'DELETE',
      });
      setSession(res.data);
    } catch {
      logout();
    }
  }

  const expandedSidebarContent = (isMobileDrawer = false) => (
    <div className="flex h-full min-h-0 flex-col bg-[#14532D] text-white">
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/10 px-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15">
            <span aria-hidden="true" className="store-logo" />
          </div>
          <span className="font-display text-base font-bold tracking-tight whitespace-nowrap">
            Argivit Store
          </span>
        </div>
        {isMobileDrawer ? (
          <button
            type="button"
            aria-label={t('Close navigation menu')}
            onClick={() => setMobileOpen(false)}
            className="rounded-md p-1.5 text-emerald-100 hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        ) : (
          <button
            type="button"
            aria-label={t('Collapse sidebar to icon rail')}
            title={t('Collapse sidebar')}
            onClick={() => setSidebarExpanded(false)}
            className="rounded-md p-1.5 text-emerald-100 hover:bg-white/10"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        <div className="px-4 pt-4 pb-2">
          <div className="rounded-lg bg-white/10 px-3 py-2.5">
            <div className="text-[11px] font-medium text-emerald-200">{t('Active Workspace')}</div>
            <div className="mt-0.5 text-xs font-semibold text-white capitalize">
              {t('{role} Portal', { role: t(user.role === 'manager' ? 'Loan Processor' : user.role) })}
            </div>
          </div>
        </div>

        {user.role === 'admin' && !loanPortal ? (
          <div className="px-3 pt-1 pb-2">
            <div
              role="group"
              aria-label="Switch admin workspace between POS and Loan"
              className="grid grid-cols-2 gap-1 rounded-lg bg-black/20 p-1"
            >
              <button
                type="button"
                aria-pressed={effectiveAdminMode === 'pos'}
                onClick={() => handleAdminModeChange('pos')}
                className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  effectiveAdminMode === 'pos'
                    ? 'bg-white text-[#14532D]'
                    : 'text-emerald-100/85 hover:text-white'
                }`}
              >
                <ShoppingCart className="h-3.5 w-3.5 shrink-0" />
                <span>POS</span>
              </button>
              <button
                type="button"
                aria-pressed={effectiveAdminMode === 'loan'}
                onClick={() => handleAdminModeChange('loan')}
                className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  effectiveAdminMode === 'loan'
                    ? 'bg-white text-[#14532D]'
                    : 'text-emerald-100/85 hover:text-white'
                }`}
              >
                <Landmark className="h-3.5 w-3.5 shrink-0" />
                <span>{t('Loan')}</span>
              </button>
            </div>
          </div>
        ) : null}

        {user.role === 'shareholder' ? (
          <div className="px-3 pt-1 pb-2">
            <div
              role="group"
              aria-label={t('Switch shareholder workspace')}
              className="grid grid-cols-2 gap-1 rounded-lg bg-black/20 p-1"
            >
              <button
                type="button"
                aria-pressed={effectiveSidebarMode === 'shop'}
                onClick={() => handleSidebarModeChange('shop')}
                className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  effectiveSidebarMode === 'shop'
                    ? 'bg-white text-[#14532D]'
                    : 'text-emerald-100/85 hover:text-white'
                }`}
              >
                <ShoppingBag className="h-3.5 w-3.5 shrink-0" />
                <span>{t('Online Shop')}</span>
              </button>
              <button
                type="button"
                aria-pressed={effectiveSidebarMode === 'loan'}
                onClick={() => handleSidebarModeChange('loan')}
                className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  effectiveSidebarMode === 'loan'
                    ? 'bg-white text-[#14532D]'
                    : 'text-emerald-100/85 hover:text-white'
                }`}
              >
                <Landmark className="h-3.5 w-3.5 shrink-0" />
                <span>{t('Loan')}</span>
              </button>
            </div>
          </div>
        ) : null}

        <nav className="space-y-1 px-3 py-2" aria-label={t('Workspace navigation')}>
          {allowedItems.map((item) => {
            const Icon = item.icon;
            const itemLabel = item.label;
            const active = activeWorkspace === item.id;
            const subItems = getVisibleSubItems(item, user.role);
            const hasSub = subItems.length > 0;
            const groupOpen = expandedGroups[item.id] ?? active;
            const activeSub = getActiveSubTabFor(item.id);

            return (
              <div key={item.id} className="space-y-1">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (item.id === 'loans') navigateToWorkspace('loans');
                      else setActiveWorkspace(item.id);
                      if (hasSub) {
                        setExpandedGroups((prev) => ({ ...prev, [item.id]: true }));
                      }
                      setMobileOpen(false);
                    }}
                    className={`flex flex-1 items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-[#14532D]'
                        : 'text-emerald-100/90 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{t(itemLabel)}</span>
                    </span>
                    {item.id === 'pos' && offlineOutbox.length > 0 ? (
                      <span
                        className={`font-mono text-xs font-semibold ${
                          active ? 'text-[#B45309]' : 'text-amber-300'
                        }`}
                      >
                        {offlineOutbox.length}
                      </span>
                    ) : null}
                  </button>
                  {hasSub ? (
                    <button
                      type="button"
                      aria-label={t('Toggle {item} sub-directory', { item: t(itemLabel) })}
                      aria-expanded={groupOpen}
                      onClick={() =>
                        setExpandedGroups((prev) => ({ ...prev, [item.id]: !groupOpen }))
                      }
                      className="rounded-lg p-2 text-emerald-100/80 hover:bg-white/10 hover:text-white"
                    >
                      {groupOpen ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </button>
                  ) : null}
                </div>

                {hasSub && groupOpen ? (
                  <div className="ml-4 space-y-0.5 border-l border-white/15 pl-3">
                    {subItems.map((sub) => {
                      const isSubActive = active && activeSub === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => {
                            navigateToWorkspace(item.id, sub.id);
                            setMobileOpen(false);
                          }}
                          className={`block w-full rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                            isSubActive
                              ? 'bg-white/15 font-semibold text-white'
                              : 'text-emerald-100/80 hover:bg-white/10 hover:text-white'
                          }`}
                        >
                          {t(sub.label)}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </nav>
      </div>

      <div className="shrink-0 border-t border-white/10 p-4 space-y-3">
        {!loanPortal && canAccessWorkspace(user.role, 'pos') ? (
          <div
            className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs font-medium${syncGlow} ${
              connectionOffline
                ? 'border-red-300/70 bg-red-950 text-red-200'
                : 'border-white/15 bg-white/5 text-emerald-100'
            }`}
          >
            <span role="status" className="flex items-center gap-2">
              {connectionOffline ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
              <span>{connectionLabel}</span>
            </span>
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => {
            setActiveWorkspace('profile');
            setMobileOpen(false);
          }}
          aria-label={t('Open profile page')}
          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left transition-colors ${
            activeWorkspace === 'profile'
              ? 'bg-white/15 text-white'
              : 'hover:bg-white/10'
          }`}
        >
          <div className="min-w-0">
            <div className="truncate text-sm font-medium text-white">{user.name}</div>
            <div className="truncate text-xs text-emerald-200/80">{user.email}</div>
          </div>
          <UserIcon className="h-4 w-4 shrink-0 text-emerald-100" />
        </button>
      </div>
    </div>
  );

  const collapsedRailContent = (
    <div className="flex h-full min-h-0 flex-col bg-[#14532D] text-white">
      <div className="flex h-14 w-full shrink-0 items-center justify-center border-b border-white/10">
        <button
          type="button"
          aria-label={t('Expand sidebar')}
          title={t('Expand full sidebar')}
          onClick={() => {
            setMiniMenuId(null);
            setSidebarExpanded(true);
          }}
          className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/15 text-emerald-200 transition-colors hover:bg-white/25 hover:text-white"
        >
          <span aria-hidden="true" className="store-logo" />
        </button>
      </div>

      <div className="flex flex-1 min-h-0 w-full flex-col items-center overflow-y-auto py-3">
        {user.role === 'admin' && !loanPortal ? (
          <div
            role="group"
            aria-label="Switch admin workspace between POS and Loan"
            className="mb-3 flex shrink-0 flex-col gap-1 rounded-lg bg-black/20 p-1"
          >
            <button
              type="button"
              aria-label="POS mode"
              title="POS & Store"
              aria-pressed={effectiveAdminMode === 'pos'}
              onClick={() => handleAdminModeChange('pos')}
              className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                effectiveAdminMode === 'pos'
                  ? 'bg-white text-[#14532D]'
                  : 'text-emerald-100/85 hover:bg-white/10 hover:text-white'
              }`}
            >
              <ShoppingCart className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={t('Loan mode')}
              title={t('Loan')}
              aria-pressed={effectiveAdminMode === 'loan'}
              onClick={() => handleAdminModeChange('loan')}
              className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                effectiveAdminMode === 'loan'
                  ? 'bg-white text-[#14532D]'
                  : 'text-emerald-100/85 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Landmark className="h-4 w-4" />
            </button>
          </div>
        ) : null}

        {user.role === 'shareholder' ? (
          <div
            role="group"
            aria-label={t('Switch shareholder workspace')}
            className="mb-3 flex shrink-0 flex-col gap-1 rounded-lg bg-black/20 p-1"
          >
            <button
              type="button"
              aria-label={t('Online Shop mode')}
              title={t('Online Shop')}
              aria-pressed={effectiveSidebarMode === 'shop'}
              onClick={() => handleSidebarModeChange('shop')}
              className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                effectiveSidebarMode === 'shop'
                  ? 'bg-white text-[#14532D]'
                  : 'text-emerald-100/85 hover:bg-white/10 hover:text-white'
              }`}
            >
              <ShoppingBag className="h-4 w-4" />
            </button>
            <button
              type="button"
              aria-label={t('Loan mode')}
              title={t('Loan')}
              aria-pressed={effectiveSidebarMode === 'loan'}
              onClick={() => handleSidebarModeChange('loan')}
              className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
                effectiveSidebarMode === 'loan'
                  ? 'bg-white text-[#14532D]'
                  : 'text-emerald-100/85 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Landmark className="h-4 w-4" />
            </button>
          </div>
        ) : null}

        <nav
          className="flex w-full flex-col items-center gap-1.5 px-2"
          aria-label={t('Workspace icon rail')}
        >
          {allowedItems.map((item) => {
            const Icon = item.icon;
            const itemLabel = item.label;
            const active = activeWorkspace === item.id;
            const isMiniOpen = miniMenuId === item.id;
            const hasSub = getVisibleSubItems(item, user.role).length > 0;

            return (
              <button
                key={item.id}
                type="button"
                aria-label={t(itemLabel)}
                title={t(itemLabel)}
                aria-expanded={isMiniOpen}
                onClick={() => handleRailIconClick(item)}
                className={`relative flex h-10 w-10 items-center justify-center rounded-lg transition-colors ${
                  active
                    ? 'bg-white text-[#14532D]'
                    : isMiniOpen
                    ? 'bg-white/20 text-white ring-1 ring-white/40'
                    : 'text-emerald-100/90 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" />
                {hasSub ? (
                  <ChevronRight
                    aria-hidden="true"
                    className={`absolute right-0.5 bottom-0.5 h-2.5 w-2.5 ${
                      active ? 'text-[#14532D]/70' : 'text-emerald-200/75'
                    }`}
                  />
                ) : null}
                {item.id === 'pos' && offlineOutbox.length > 0 ? (
                  <span
                    aria-label={t('{count} offline queued', { count: offlineOutbox.length })}
                    className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-400 px-1 font-mono text-[10px] font-bold text-slate-900"
                  >
                    {offlineOutbox.length}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="shrink-0 flex flex-col items-center gap-2 border-t border-white/10 py-3">
        {!loanPortal && canAccessWorkspace(user.role, 'pos') ? (
          <div
            role="status"
            title={connectionLabel}
            className={`flex h-9 w-9 items-center justify-center rounded-lg border${syncGlow} ${
              connectionOffline
                ? 'border-red-300/70 bg-red-950 text-red-200'
                : 'border-white/15 bg-white/5 text-emerald-100'
            }`}
          >
            {connectionOffline ? <WifiOff className="h-4 w-4" /> : <Wifi className="h-4 w-4" />}
            <span className="sr-only">{connectionLabel}</span>
          </div>
        ) : null}

        <button
          type="button"
          aria-label={t('Open profile page')}
          title={`${user.name} · ${t('Profile')}`}
          onClick={() => {
            setMiniMenuId(null);
            setActiveWorkspace('profile');
          }}
          className={`flex h-9 w-9 items-center justify-center rounded-lg transition-colors ${
            activeWorkspace === 'profile'
              ? 'bg-white text-[#14532D]'
              : 'text-emerald-100/85 hover:bg-white/10 hover:text-white'
          }`}
        >
          <UserIcon className="h-4 w-4" />
        </button>

        <button
          type="button"
          aria-label={t('Expand full sidebar')}
          title={t('Expand full sidebar')}
          onClick={() => {
            setMiniMenuId(null);
            setSidebarExpanded(true);
          }}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-emerald-100/85 transition-colors hover:bg-white/10 hover:text-white"
        >
          <PanelLeftOpen className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  const miniMenuSubItems = miniMenuItem ? getVisibleSubItems(miniMenuItem, user.role) : [];
  const miniMenuActiveSub = miniMenuItem ? getActiveSubTabFor(miniMenuItem.id) : null;
  const isPosRegisterViewportLocked =
    activeWorkspace === 'pos' && subTabs.pos === 'register';

  return (
    <div
      className={`flex min-h-screen bg-[#F7F9F8] text-[#0F172A] ${
        isPosRegisterViewportLocked ? 'lg:h-dvh lg:min-h-[42rem] lg:overflow-hidden' : ''
      }`}
    >
      {/* Wide & Landscape Persistent Sidebar (Icon Rail by default; expandable) */}
      <div ref={sidebarContainerRef} className="relative hidden shrink-0 md:block landscape:block">
        <aside
          className={`sticky top-0 flex h-screen flex-col overflow-hidden bg-[#14532D] ${
            sidebarExpanded ? 'w-64' : 'w-16'
          }`}
        >
          {sidebarExpanded ? expandedSidebarContent(false) : collapsedRailContent}
        </aside>

        {/* Mini Sidebar Flyout when collapsed icon is clicked */}
        {!sidebarExpanded && miniMenuItem ? (
          <div
            role="region"
            aria-label={t('{item} mini sidebar', { item: t(miniMenuItem.label) })}
            className="fixed top-0 bottom-0 left-16 z-50 flex w-[264px] flex-col overflow-hidden border-r border-[#E2E8E4] bg-white text-[#0F172A] shadow-xl"
          >
            <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#E2E8E4] px-3.5">
              <button
                type="button"
                onClick={() => {
                  if (miniMenuItem.id === 'loans') navigateToWorkspace('loans');
                  else setActiveWorkspace(miniMenuItem.id);
                  setMiniMenuId(null);
                }}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-1.5 py-1 text-left hover:bg-[#F7F9F8]"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#F0FDF4] text-[#15803D]">
                  <miniMenuItem.icon className="h-4 w-4" />
                </span>
                <span className="truncate font-display text-sm font-semibold text-[#0F172A]">
                  {t(miniMenuItem.label)}
                </span>
              </button>
              <button
                type="button"
                aria-label={t('Close mini sidebar')}
                onClick={() => setMiniMenuId(null)}
                className="rounded-md p-1.5 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3">
                {miniMenuSubItems.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="px-2 text-xs font-medium text-[#64748B]">
                      {t('Sub-directory')}
                    </div>
                    <div className="space-y-1" role="list" aria-label={t('{item} sub-directory', { item: t(miniMenuItem.label) })}>
                      {miniMenuSubItems.map((sub) => {
                        const isSubActive =
                          activeWorkspace === miniMenuItem.id && miniMenuActiveSub === sub.id;
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => {
                              navigateToWorkspace(miniMenuItem.id, sub.id);
                              setMiniMenuId(null);
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                              isSubActive
                                ? 'bg-[#F0FDF4] text-[#15803D] font-semibold'
                                : 'text-[#334155] hover:bg-[#F7F9F8] hover:text-[#0F172A]'
                            }`}
                          >
                            <span>{t(sub.label)}</span>
                            <ChevronRight
                              className={`h-3.5 w-3.5 ${
                                isSubActive ? 'text-[#15803D]' : 'text-[#94A3B8]'
                              }`}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2 px-1">
                    <p className="text-xs text-[#64748B]">
                      {activeWorkspace === miniMenuItem.id
                        ? 'Currently viewing this workspace.'
                        : 'Select below to open this workspace.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveWorkspace(miniMenuItem.id);
                        setMiniMenuId(null);
                      }}
                      className="flex w-full items-center justify-between rounded-lg bg-[#15803D] px-3 py-2 text-xs font-medium text-white hover:bg-[#166534] whitespace-nowrap"
                    >
                      <span>{t('Open {item}', { item: t(miniMenuItem.label) })}</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
            </div>

            <div className="shrink-0 border-t border-[#E2E8E4] p-3">
              <button
                type="button"
                onClick={() => {
                  setMiniMenuId(null);
                  setSidebarExpanded(true);
                }}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#E2E8E4] bg-[#F8FAFC] px-3 py-2 text-xs font-medium text-[#334155] hover:bg-[#F1F5F9] whitespace-nowrap"
              >
                <PanelLeftOpen className="h-3.5 w-3.5" />
                <span>{t('Pin Full Sidebar')}</span>
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Portrait Mobile Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 flex md:hidden landscape:hidden">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 h-full w-64 max-w-[80vw] overflow-hidden">
            {expandedSidebarContent(true)}
          </aside>
        </div>
      ) : null}

      {/* Main Content Shell */}
      <div
        className={`flex min-w-0 flex-1 flex-col ${
          isPosRegisterViewportLocked ? 'lg:min-h-0 lg:overflow-hidden' : ''
        }`}
      >
        {impersonated_by ? (
          <div className="flex shrink-0 items-center justify-between gap-4 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-[#92400E] sm:px-6">
            <span>
              {t('Impersonating {user} ({role}) · Admin: {admin}', { user: user.name, role: t(user.role === 'manager' ? 'Loan Processor' : user.role), admin: impersonated_by.name })}
            </span>
            <button
              type="button"
              onClick={handleExitImpersonation}
              className="rounded border border-amber-300 bg-white px-3 py-1 font-medium text-[#92400E] hover:bg-amber-100 whitespace-nowrap shrink-0"
            >
              {t('Exit Impersonation')}
            </button>
          </div>
        ) : null}

        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#E2E8E4] bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label={t('Open navigation menu')}
              onClick={() => setMobileOpen(true)}
              className="rounded-lg p-1.5 text-[#334155] hover:bg-[#EEF3F0] md:hidden landscape:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden text-[#64748B] sm:inline whitespace-nowrap">Argivit Store</span>
              <span className="hidden text-[#CBD5E1] sm:inline">/</span>
              <h1 className="truncate font-display text-base font-semibold text-[#0F172A]">
                {user.role === 'admin' && !loanPortal && activeWorkspace === 'dashboard'
                  ? effectiveAdminMode === 'loan'
                    ? 'Loan Dashboard'
                    : 'POS Dashboard'
                  : user.role === 'admin' && !loanPortal && activeWorkspace === 'reports'
                  ? effectiveAdminMode === 'loan'
                    ? 'Loan Reports'
                    : 'POS Reports'
                  : activeWorkspace === 'pos'
                  ? t(subTabs.pos === 'register' ? 'POS Register' : 'Sales & Returns')
                  : activeWorkspace === 'notification'
                  ? 'Notification'
                  : activeItem
                  ? t(activeItem.label)
                  : t('Workspace')}
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            {session && <NotificationBell key={session.user.id} session={session} offline={offlineMode} activeWorkspace={activeWorkspace} />}
            {showLoanHelp && (
              <button type="button" aria-label="Help with loans" title="Loan guide"
                onClick={() => {
                  setMiniMenuId(null);
                  setMobileOpen(false);
                  setLoanGuide({ userId: user.id, origin: activeWorkspace === 'loans' ? 'loans' : 'shareholders' });
                }}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50 focus-visible:outline-emerald-700">
                <CircleHelp aria-hidden="true" className="h-5 w-5" />
                <span className="hidden sm:inline">Help</span>
              </button>
            )}
            <label className="flex items-center">
              <span className="sr-only">{t('Language')}</span>
              <select
                value={language}
                onChange={(event) => setLanguage(event.target.value as Language)}
                className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 focus-visible:outline-emerald-700"
              >
                <option value="en" lang="en">English</option>
                <option value="fil" lang="fil">Filipino</option>
              </select>
            </label>
            {activeWorkspace === 'shop' ? (
              <div className="flex shrink-0 items-center gap-3">
                <span className="hidden whitespace-nowrap font-mono text-xs text-[#475569] tabular-nums lg:inline">
                  {t('Current subtotal')}: {formatPHP(getCartTotal())}
                </span>
                <button
                  type="button"
                  aria-label={t('Pre-Order Bag ({count})', { count: totalCartQty })}
                  onClick={() => setCartOpen(true)}
                  className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#15803D] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#166534]"
                >
                  <ShoppingBag className="h-3.5 w-3.5" />
                  <span>
                    <span className="hidden sm:inline">{t('Pre-Order Bag ({count})', { count: totalCartQty })}</span>
                    <span className="sm:hidden">{t('Bag ({count})', { count: totalCartQty })}</span>
                  </span>
                </button>
              </div>
            ) : null}
          </div>
        </header>

        <main
          id="argivit-workspace"
          className={`mx-auto w-full max-w-[1600px] flex-1 ${
            isPosRegisterViewportLocked
              ? 'p-3 sm:p-4 lg:flex lg:min-h-0 lg:flex-col lg:overflow-hidden'
              : 'p-4 sm:p-6'
          }`}
        >
          {children}
        </main>
      </div>
      {user.role === 'admin' ? (
        <>
          <AdminAiChatbot />
          <AdminReturnApprovalPopup />
        </>
      ) : null}
      <DataPrivacyDialog
        open={privacyDialogOpen}
        onCancel={() => setPrivacyDialogOpen(false)}
        onAgree={() => {
          setPrivacyDialogOpen(false);
          proceedToLoanMode();
          startGuideAfterAgreement();
        }}
      />
      {showLoanHelp && loanGuide?.userId === user.id && (
        <MemberLoanGuide
          workspace={activeWorkspace === 'loans' ? 'loans' : 'shareholders'}
          loanAccess={loanAccess}
          onNavigate={setActiveWorkspace}
          onClose={closeLoanGuide}
        />
      )}
    </div>
  );
}
