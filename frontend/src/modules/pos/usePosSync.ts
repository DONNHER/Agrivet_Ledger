import { useEffect, useRef } from 'react';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiRequest } from '../../lib/api';
import { useTranslate } from '../../lib/language';
import { fetchOnlinePosCatalog } from '../../lib/posCatalog';
import { getDesktopPosBridge, isPosConnectionError, loadPosCatalog, savePosCatalog } from '../../lib/posOffline';
import { canAccessWorkspace, useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';

export function usePosSync() {
  const queryClient = useQueryClient();
  const t = useTranslate();
  const { session, activeWorkspace, terminalId, offlineMode, setOfflineMode, offlineOutbox, removeSyncedEvents } = useAppStore();
  const desktop = getDesktopPosBridge();
  const localRegister = session?.local_cashier ? desktop : undefined;
  const user = session?.user;
  const enabled = Boolean(user && canAccessWorkspace(user.role, 'pos') && !session?.impersonated_by);
  const attempted = useRef('');
  const announceCatalogRefresh = useRef(true);

  useEffect(() => {
    if (!localRegister || offlineMode) announceCatalogRefresh.current = true;
  }, [localRegister, offlineMode]);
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
  const internetOnline = desktop?.internetOnline;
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
    event.terminal_id === terminalId && (event.cashier_id === user?.id || (!localRegister && !event.cashier_id))
  );

  const savedReceiptOptions = queryOptions({
    queryKey: ['pos-saved-receipts', user?.id, terminalId],
    networkMode: 'always',
    queryFn: async () => localRegister?.receiptHistory() ?? null,
  });
  const savedCatalog = useQuery({
    queryKey: ['pos-saved-catalog', user?.id, terminalId],
    enabled: Boolean(localRegister),
    networkMode: 'always',
    queryFn: async () => (await localRegister?.snapshot(terminalId))?.catalog ?? null,
  });
  const catalogOptions = queryOptions({
    queryKey: ['pos-catalog-cache', terminalId],
    networkMode: localRegister ? 'always' : 'online',
    initialData: () => loadPosCatalog(terminalId),
    initialDataUpdatedAt: 0,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const products = localRegister ? await localRegister.syncCatalog() : await fetchOnlinePosCatalog(signal);
      if (!signal.aborted) await savePosCatalog(products, terminalId);
      if (localRegister && !signal.aborted && pendingEvents.length === 0 && announceCatalogRefresh.current) {
        announceCatalogRefresh.current = false;
        toast.success(t('Product catalog sync complete.'));
      }
      return products;
    },
  });

  const { mutate: sync, isPending } = useMutation({
    networkMode: 'always',
    mutationFn: async (events: typeof pendingEvents) => {
      if (localRegister) return { data: await localRegister.syncSales() };
      return apiRequest<{
        results: Array<{ event_id: string; status: string; reason?: string }>;
      }>('/sync/batches', {
        method: 'POST',
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ terminal_id: terminalId, events }),
      });
    },
    onMutate: () => session,
    onSuccess: async ({ data }, _events, syncingSession) => {
      const conflicts = data.results.filter((result) => result.status === 'conflict');
      const completed = data.results.filter((result) =>
        ['processed', 'duplicate_ignored', 'conflict'].includes(result.status)
      );
      if (completed.length === 0) return;
      if (useAppStore.getState().session !== syncingSession) return;
      try {
        // Refresh stock before releasing the queued sales' local stock reservations.
        if (localRegister) {
          await queryClient.fetchQuery({ ...catalogOptions, staleTime: 0 });
          if (useAppStore.getState().session !== syncingSession) return;
          // Read the original sales while they are still in the queue. SQLite keeps
          // the same payloads in the archive when acknowledgement removes them.
          await queryClient.cancelQueries({ queryKey: savedReceiptOptions.queryKey, exact: true });
          await queryClient.fetchQuery({ ...savedReceiptOptions, staleTime: 0 });
        }
        if (useAppStore.getState().session !== syncingSession) return;
        await removeSyncedEvents(completed.map((result) => result.event_id));
        if (localRegister) void queryClient.invalidateQueries({ queryKey: ['pos-receipt-sync'] });
      } catch {
        if (useAppStore.getState().session === syncingSession) {
          toast.error(t('Sales reached the server, but the register could not update its queue.'));
        }
        return;
      }
      if (useAppStore.getState().session !== syncingSession) return;
      if (localRegister) announceCatalogRefresh.current = false;
      if (conflicts.length) {
        toast.warning(
          t('{count} offline sale(s) need admin review in Settings → Offline Sync & Conflicts.', {
            count: conflicts.length,
          })
        );
      } else {
        toast.success(t('{count} offline sale(s) synced.', { count: completed.length }));
      }
      if (!localRegister) void queryClient.invalidateQueries({ queryKey: catalogOptions.queryKey });
      for (const key of ['pos-product-search', 'pos-sales', 'reports-overview', 'sync-telemetry']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
    onError: (error, _events, syncingSession) => {
      if (useAppStore.getState().session !== syncingSession) return;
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

  const catalog = useQuery({
    ...catalogOptions,
    enabled: Boolean(user && !offlineMode && (localRegister
      ? health.isSuccess && !isPending && pendingEvents.length === 0
      : activeWorkspace === 'pos')),
    refetchInterval: 60_000,
    refetchIntervalInBackground: Boolean(localRegister),
  });

  useEffect(() => {
    if (!enabled || offlineMode || !health.isSuccess || isPending || !pendingEvents.length) return;
    if (localRegister && catalog.isFetching) return;
    const attempt = `${health.dataUpdatedAt}:${pendingEvents[0].event_id}`;
    if (attempted.current === attempt) return;
    attempted.current = attempt;
    sync(pendingEvents.slice(0, 50));
  }, [enabled, offlineMode, health.isSuccess, health.dataUpdatedAt, isPending, pendingEvents, localRegister, catalog.isFetching, sync]);

  const savedReceipts = useQuery({ ...savedReceiptOptions, enabled: Boolean(localRegister) });
  const receiptSync = useQuery({
    queryKey: ['pos-receipt-sync', user?.id, terminalId],
    enabled: Boolean(localRegister && health.isFetched),
    networkMode: 'always',
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
    retry: false,
    queryFn: async () => {
      await localRegister?.syncReceiptHistory();
      await queryClient.invalidateQueries({ queryKey: savedReceiptOptions.queryKey, exact: true });
      return true;
    },
  });

  return {
    isCheckingConnection: !health.isFetched || Boolean(internetOnline && internet.isPending),
    internetOffline: internet.data === false || internet.isError,
    isSyncing: isPending || catalog.isFetching || receiptSync.isFetching,
    receiptHistory: localRegister ? savedReceipts.data : undefined,
    catalog: catalog.data ?? savedCatalog.data ?? undefined,
    catalogLoading: catalog.isLoading || Boolean(localRegister && savedCatalog.isLoading),
  };
}
