import { useCallback, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { AppShell } from './components/layout/AppShell';
import { EmptyState, LoadingSkeleton } from './components/ui/StateViews';
import { ToastViewport } from './components/ui/ToastViewport';
import { ApiError, apiRequest, getStoredToken } from './lib/api';
import { getDesktopPosBridge, isPosConnectionError, loadOfflineCashier } from './lib/posOffline';
import { SettingsView } from './modules/admin/SettingsView';
import { AuthScreen, type AuthPortal } from './modules/auth/AuthScreen';
import { PasswordRecoveryView, readPasswordResetToken } from './modules/auth/PasswordRecoveryView';
import { PortalScreen, type PortalRoute } from './modules/auth/PortalScreen';
import { SessionGuard } from './modules/auth/SessionGuard';
import { DashboardView } from './modules/dashboard/DashboardView';
import { InventoryView } from './modules/inventory/InventoryView';
import { BranchStaffView } from './modules/inventory/BranchStaffView';
import { LoansView } from './modules/loans/LoansView';
import { NotificationDetailView } from './modules/notifications/NotificationDetailView';
import { OrdersView } from './modules/orders/OrdersView';
import { PosTerminalView } from './modules/pos/PosTerminalView';
import { usePosSync } from './modules/pos/usePosSync';
import { ProfileView } from './modules/profile/ProfileView';
import { ReportsView } from './modules/reports/ReportsView';
import { ShareholdersView } from './modules/shareholders/ShareholdersView';
import { membershipQuery } from './modules/shareholders/membershipQuery';
import { OnlineShopView } from './modules/shop/OnlineShopView';
import { SellerStoreView } from './modules/shop/SellerStoreView';
import { canAccessWorkspace, getDefaultWorkspaceForRole, useAppStore } from './stores/app-store';
import type { AuthSession } from './types/domain';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      networkMode: getDesktopPosBridge() ? 'always' : 'online',
      retry: 1,
      staleTime: 60_000,
      gcTime: 15 * 60_000,
      refetchOnWindowFocus: false,
      refetchOnReconnect: 'always',
    },
    mutations: { networkMode: getDesktopPosBridge() ? 'always' : 'online' },
  },
});

const ROUTE_PORTALS: Record<string, AuthPortal> = {
  '/admin-login': 'admin',
  '/manager': 'manager',
  '/branch-manager': 'branch_manager',
  '/cashier': 'cashier',
  '/online-shop': 'online-shop',
  '/login': 'online-shop',
  '/register': 'online-shop',
  '/sell': 'online-shop',
};

function ArgivitRouter() {
  const { session, activeWorkspace, offlineMode, setOfflineMode, setSession, logout } = useAppStore();
  const [booting, setBooting] = useState(Boolean(getStoredToken()));
  const [resetToken, setResetToken] = useState(readPasswordResetToken);
  const [pathname, setPathname] = useState(() => window.location.pathname || '/');
  const setActiveWorkspace = useAppStore((state) => state.setActiveWorkspace);

  const navigate = useCallback((to: '/' | '/sell' | PortalRoute) => {
    if (window.location.pathname !== to) {
      window.history.pushState(null, '', to);
    }
    setPathname(to);
  }, []);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname || '/');
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const canManageStore = session?.user.role === 'shareholder' && !session.impersonated_by && !getDesktopPosBridge();

  useEffect(() => {
    if (canManageStore && pathname === '/sell') setActiveWorkspace('seller');
  }, [canManageStore, pathname, session?.user.id, setActiveWorkspace]);

  const expireSession = useCallback(() => {
    queryClient.clear();
    logout();
  }, [logout]);

  function closeRecovery() {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    setResetToken(null);
  }
  const sync = usePosSync();
  const membership = useQuery({
    ...membershipQuery(session?.user.role === 'shareholder' ? session.user.id : undefined),
    refetchInterval: 15_000,
  });

  const publicSiteQuery = useQuery({
    queryKey: ['public-site-settings'],
    queryFn: async () =>
      (
        await apiRequest<{
          branding: {
            site_name: string;
            tagline: string;
            logo_data_url: string;
            favicon_data_url: string;
            primary_color: string;
            accent_color: string;
          };
          maintenance: { enabled: boolean; message: string };
        }>('/settings/public')
      ).data,
    staleTime: 60_000,
    retry: false,
  });

  useEffect(() => {
    const branding = publicSiteQuery.data?.branding;
    if (!branding) return;
    if (branding.site_name) {
      document.title = branding.site_name;
    }
    if (branding.primary_color) {
      document.documentElement.style.setProperty('--argivit-primary', branding.primary_color);
    }
    const logo = branding.logo_data_url || '/argivit-logo.jpg';
    document.documentElement.style.setProperty('--argivit-logo', `url(${JSON.stringify(logo)})`);
    const favicon = document.querySelector<HTMLLinkElement>("link[rel='icon']");
    if (favicon) favicon.href = branding.favicon_data_url || logo;
  }, [publicSiteQuery.data]);

  // Access log page visit + client page-load latency telemetry
  useEffect(() => {
    if (!session || offlineMode) return;
    const navEntry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const loadMs = navEntry && navEntry.loadEventEnd > 0 ? Math.round(navEntry.loadEventEnd) : 0;
    void apiRequest('/telemetry/page-visit', {
      method: 'POST',
      body: JSON.stringify({
        module: activeWorkspace,
        path: `/${activeWorkspace}`,
        load_ms: loadMs,
      }),
    }).catch(() => {});
  }, [session?.user.id, activeWorkspace, offlineMode]);

  // Capture uncaught frontend errors into Admin Error Logs
  useEffect(() => {
    if (!session || offlineMode) return;
    const onError = (event: ErrorEvent) => {
      void apiRequest('/telemetry/client-error', {
        method: 'POST',
        body: JSON.stringify({
          message: event.message || 'Uncaught frontend error',
          name: event.error?.name || 'Error',
          stack: event.error?.stack || `${event.filename}:${event.lineno}:${event.colno}`,
          path: `/${activeWorkspace}`,
          level: 'error',
        }),
      }).catch(() => {});
    };
    window.addEventListener('error', onError);
    return () => window.removeEventListener('error', onError);
  }, [session?.user.id, activeWorkspace, offlineMode]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }

    apiRequest<Omit<AuthSession, 'token'>>(
      '/auth/me', { signal: AbortSignal.timeout(4000) }
    )
      .then((res) => {
        setSession({
          token,
          user: res.data.user,
          impersonated_by: res.data.impersonated_by ?? null,
          session: res.data.session,
        });
      })
      .catch((error) => {
        if (isPosConnectionError(error) || (error instanceof ApiError && error.status >= 500)) {
          const cachedCashier = loadOfflineCashier(token);
          if (cachedCashier) {
            setOfflineMode(true);
            setSession(cachedCashier);
            return;
          }
        }
        logout();
      })
      .finally(() => {
        setBooting(false);
      });
  }, [setSession, setOfflineMode, logout]);

  if (resetToken) {
    return <PasswordRecoveryView token={resetToken} onBack={closeRecovery} onReset={() => {
      expireSession();
      closeRecovery();
    }} />;
  }

  if (booting) {
    return (
      <div className="mx-auto max-w-4xl p-8">
        <LoadingSkeleton rows={5} />
      </div>
    );
  }

  if (!session) {
    const desktop = Boolean(getDesktopPosBridge());
    const route = pathname;
    const selectedPortal = !desktop || route === '/cashier' || route === '/admin-login' || route === '/branch-manager'
      ? ROUTE_PORTALS[route]
      : undefined;
    if (!selectedPortal) {
      return <PortalScreen desktop={desktop} onSelectPortal={navigate} />;
    }
    return (
      <AuthScreen key={route} portal={selectedPortal} sellerSignup={route === '/sell'}
        onSellerSignup={!desktop && selectedPortal === 'online-shop' && route !== '/sell' ? () => navigate('/sell') : undefined}
        onBackToPortal={() => navigate('/')} />
    );
  }

  const loanAccess = session.user.role !== 'shareholder' || (!membership.isError && membership.data?.loan_access === true);
  const membershipPending =
    session.user.role === 'shareholder' &&
    (!loanAccess || membership.data?.profile?.verification_status !== 'approved');
  const loanPortal = import.meta.env.VITE_ARGIVET_ENTRY === 'loan';
  const restrictCashierWorkspace = session.local_cashier || (offlineMode && session.user.role === 'cashier');
  let workspace = restrictCashierWorkspace && activeWorkspace !== 'profile' ? 'pos' : activeWorkspace;
  if (!canAccessWorkspace(session.user.role, workspace) || (workspace === 'seller' && !canManageStore)) {
    workspace = getDefaultWorkspaceForRole(session.user.role);
  }
  if (loanPortal && !session.local_cashier && session.user.role !== 'shareholder' && session.user.role !== 'branch_manager' && !['loans', 'shareholders', 'settings', 'profile', 'notification'].includes(workspace)) {
    workspace = session.user.role === 'cashier' ? 'profile' : session.user.role === 'manager' ? 'loans' : 'shareholders';
  }
  if (workspace === 'loans' && !loanAccess) workspace = 'shareholders';
  if (publicSiteQuery.data?.maintenance?.enabled && session.user.role !== 'admin') {
    return (
      <main className="grid min-h-screen place-items-center bg-[#F7F9F8] p-6">
        <div className="w-full max-w-md rounded-2xl border border-amber-200 bg-white p-8 text-center shadow-sm space-y-4">
          <div className="mx-auto inline-flex rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-[#92400E]">
            Scheduled Maintenance
          </div>
          <h1 className="font-display text-2xl font-bold text-[#0F172A]">
            {publicSiteQuery.data.branding?.site_name || 'Argivit Store'} is temporarily offline
          </h1>
          <p className="text-sm text-[#475569]">
            {publicSiteQuery.data.maintenance.message}
          </p>
          <button
            type="button"
            onClick={expireSession}
            className="rounded-lg border border-[#CBD5E1] px-4 py-2 text-xs font-medium text-[#334155] hover:bg-[#F7F9F8]"
          >
            Sign Out
          </button>
        </div>
      </main>
    );
  }

  return (
    <AppShell activeWorkspace={workspace} loanAccess={loanAccess} membershipPending={membershipPending}
      checkingServer={sync.isCheckingConnection} internetOffline={sync.internetOffline}
      syncing={sync.isSyncing}>
      {session.session && (
        <SessionGuard key={session.session.id} token={session.token} initial={session.session}
          offline={offlineMode} onExpired={expireSession} />
      )}
      {workspace === 'dashboard' && <DashboardView />}
      {workspace === 'pos' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <PosTerminalView
            catalogData={sync.catalog}
            catalogLoading={sync.catalogLoading}
            receiptHistory={sync.receiptHistory}
          />
        </div>
      )}
      {workspace === 'shop' && (
        <OnlineShopView onOpenSellerStore={canManageStore ? () => setActiveWorkspace('seller') : undefined} />
      )}
      {workspace === 'seller' && (offlineMode
        ? <EmptyState title="Store management requires a connection" description="Reconnect to edit listings and review pickup requests." />
        : <SellerStoreView key={session.user.id} />)}
      {workspace === 'orders' && <OrdersView />}
      {workspace === 'inventory' && <InventoryView />}
      {workspace === 'branch-staff' && <BranchStaffView />}
      {workspace === 'shareholders' && <ShareholdersView />}
      {workspace === 'loans' && (offlineMode
        ? <EmptyState title="Loans require a connection" description="Reconnect to view loans, submit applications, or record repayments." />
        : <LoansView />)}
      {workspace === 'reports' && <ReportsView />}
      {workspace === 'settings' && <SettingsView />}
      {workspace === 'notification' && <NotificationDetailView session={session} offline={offlineMode} />}
      {workspace === 'profile' && <ProfileView />}
    </AppShell>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ArgivitRouter />
      <ToastViewport />
    </QueryClientProvider>
  );
}
