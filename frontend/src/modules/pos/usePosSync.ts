import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiRequest } from '../../lib/api';
import { useTranslate } from '../../lib/language';
import { getDesktopPosBridge, isPosConnectionError, savePosCatalog } from '../../lib/posOffline';
import { canAccessWorkspace, useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';

export function usePosSync() {
  const queryClient = useQueryClient();
  const t = useTranslate();
  const { session, terminalId, offlineMode, setOfflineMode, offlineOutbox, removeSyncedEvents } = useAppStore();
  const user = session?.user;
  const enabled = Boolean(user && canAccessWorkspace(user.role, 'pos') && !session?.impersonated_by);
  const attempted = useRef('');
  const health = useQuery({
    queryKey: ['api-connectivity', user?.id, Boolean(session?.local_cashier)],
    enabled: Boolean(user),
    networkMode: 'always',
    retry: false,
    refetchInterval: 10_000,
    refetchIntervalInBackground: true,
    queryFn: async ({ signal }) => {
      try {
        if (session?.local_cashier) {
          if (!await getDesktopPosBridge()?.syncHealth()) throw new Error('POS sync service is unavailable.');
          if (!signal.aborted) setOfflineMode(false);
          return true;
        }
        const response = await fetch('/api/v1/health', {
          cache: 'no-store',
          signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
        });
        if (!response.ok) throw new Error('POS service is unavailable.');
        const status = await response.json();
        if (status?.success !== true || status.status !== 'online') {
          throw new Error('POS service is unavailable.');
        }
        if (!signal.aborted) setOfflineMode(false);
        return true;
      } catch (error) {
        if (!signal.aborted) setOfflineMode(true);
        throw error;
      }
    },
  });
  const { refetch } = health;
  const internetOnline = getDesktopPosBridge()?.internetOnline;
  const internet = useQuery({
    queryKey: ['internet-connectivity'],
    enabled: Boolean(user && internetOnline),
    networkMode: 'always',
    retry: false,
    refetchInterval: 10_000,
    refetchIntervalInBackground: true,
    queryFn: async () => internetOnline?.() ?? true,
  });
  const refetchInternet = internet.refetch;

  useEffect(() => {
    if (!user) return;
    function checkServer() {
      void refetch();
      if (internetOnline) void refetchInternet();
    }
    window.addEventListener('offline', checkServer);
    window.addEventListener('online', checkServer);
    return () => {
      window.removeEventListener('offline', checkServer);
      window.removeEventListener('online', checkServer);
    };
  }, [user, refetch, internetOnline, refetchInternet]);

  const pendingEvents = offlineOutbox.filter((event) =>
    event.terminal_id === terminalId && (!event.cashier_id || event.cashier_id === user?.id)
  );

  const { mutate: sync, isPending } = useMutation({
    networkMode: 'always',
    mutationFn: async (events: typeof pendingEvents) => {
      const desktop = getDesktopPosBridge();
      if (session?.local_cashier && desktop) return { data: await desktop.syncSales() };
      return apiRequest<{
        results: Array<{ event_id: string; status: string; reason?: string }>;
      }>('/sync/batches', {
        method: 'POST',
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ terminal_id: terminalId, events }),
      });
    },
    onSuccess: async ({ data }) => {
      const conflicts = data.results.filter((result) => result.status === 'conflict');
      const completed = data.results.filter((result) =>
        ['processed', 'duplicate_ignored', 'conflict'].includes(result.status)
      );
      if (conflicts.length) {
        toast.warning(
          t('{count} offline sale(s) need manager review in Settings → Offline Sync & Conflicts.', {
            count: conflicts.length,
          })
        );
      } else {
        toast.success(t('{count} offline sale(s) synced.', { count: completed.length }));
      }
      try {
        const desktop = getDesktopPosBridge();
        if (session?.local_cashier && desktop) {
          const catalog = await desktop.syncCatalog();
          await savePosCatalog(catalog);
          queryClient.setQueryData(['pos-catalog-cache'], catalog);
        }
        await removeSyncedEvents(completed.map((result) => result.event_id));
      } catch {
        toast.error(t('Sales reached the server, but the register could not update its queue.'));
      }
      await Promise.all(['pos-catalog-cache', 'pos-product-search', 'pos-sales', 'reports-overview', 'sync-telemetry']
        .map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    },
    onError: (error) => {
      if (isPosConnectionError(error)) setOfflineMode(true);
      toast.error(
        session?.local_cashier && error instanceof Error && error.message.includes('Sync enrollment expired')
          ? 'Sync enrollment expired. Renew the register on the local network.'
          : t(
          error instanceof ApiError && error.status === 401
            ? 'Sign in again to sync saved sales.'
            : 'Sales are still saved on this computer. Sync will retry when the server responds.'
          )
      );
    },
  });

  useEffect(() => {
    if (!enabled || offlineMode || !health.isSuccess || isPending || !pendingEvents.length) return;
    const attempt = `${health.dataUpdatedAt}:${pendingEvents[0].event_id}`;
    if (attempted.current === attempt) return;
    attempted.current = attempt;
    sync(pendingEvents.slice(0, 50));
  }, [enabled, offlineMode, health.isSuccess, health.dataUpdatedAt, isPending, pendingEvents, sync]);

  return {
    isCheckingServer: !health.isFetched,
    isCheckingConnection: !health.isFetched || Boolean(internetOnline && internet.isPending),
    internetOffline: internet.data === false || internet.isError,
    isSyncing: isPending,
    syncMessage: null,
  };
}
