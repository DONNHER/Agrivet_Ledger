import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, MapPin, PackageOpen, Search, Store, X } from 'lucide-react';
import { MapLocationActions } from '../../components/ui/MapLocationActions';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { PaginationBar, type PaginationMeta } from '../../components/ui/PaginationBar';
import { EmptyState, ErrorState, LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';
import { ApiError, apiRequest } from '../../lib/api';
import { createPosSaleId as createPickupRequestId } from '../../lib/posOffline';
import { googleMapsDirections, googleMapsSearch, pickupMapTarget } from '../../lib/maps';
import { formatDateTime, formatPHP } from '../../lib/productAssets';
import { toast } from '../../stores/toast-store';
import { marketplaceOrderLabels, type MarketplaceListing, type MarketplaceOrder, type MarketplaceStore } from './marketplaceTypes';

const PAGE_SIZE = 12;
const PRIMARY = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[#15803D] px-3.5 py-2 text-sm font-semibold text-white hover:bg-[#166534] disabled:opacity-50';
const SECONDARY = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-[#F7F9F8] disabled:opacity-50';
const INPUT = 'min-h-10 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20';

function storeFromListing(listing: MarketplaceListing): MarketplaceStore {
  return {
    id: listing.store_id,
    name: listing.store_name,
    description: listing.store_description,
    address: listing.store_address,
    latitude: listing.store_latitude,
    longitude: listing.store_longitude,
    contact: listing.store_contact,
  };
}

export function MarketplaceCatalog({ canOrder, onOrderPlaced }: {
  canOrder: boolean;
  onOrderPlaced: () => void;
}) {
  const [selectedStore, setStore] = useState<MarketplaceStore | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<MarketplaceListing | null>(null);
  const catalog = useQuery({
    queryKey: ['marketplace', 'listings', selectedStore?.id, search, page],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ page: String(page), per_page: String(PAGE_SIZE) });
      if (selectedStore) params.set('store_id', selectedStore.id);
      if (search) params.set('q', search);
      return apiRequest<MarketplaceListing[]>(`/marketplace/listings?${params}`, { signal });
    },
  });

  const listings = catalog.data?.data ?? [];
  const store = selectedStore && (listings[0] ? storeFromListing(listings[0]) : selectedStore);
  const meta = catalog.data?.meta as PaginationMeta | undefined;
  const totalPages = Math.max(1, meta?.total_pages ?? 1);
  useEffect(() => {
    if (catalog.data && page > totalPages) setPage(totalPages);
  }, [catalog.data, page, totalPages]);

  function browseStore(listing: MarketplaceListing) {
    setStore(storeFromListing(listing));
    setSearchInput('');
    setSearch('');
    setPage(1);
  }

  return (
    <div className="space-y-4">
      {store && <button type="button" className={SECONDARY} onClick={() => {
        setStore(null);
        setSearchInput('');
        setSearch('');
        setPage(1);
      }}><ArrowLeft aria-hidden="true" className="h-4 w-4" /> All sellers</button>}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-[#E2E8E4] bg-white p-4 sm:p-5">
        <div className="min-w-0">
          <h2 className="break-words font-display text-lg font-semibold text-slate-900">{store?.name ?? 'Marketplace'}</h2>
          {store ? (
            <>
              {store.description && <p className="mt-1 break-words text-sm text-slate-600">{store.description}</p>}
              <p className="mt-1 flex items-start gap-1.5 break-words text-sm text-slate-600">
                <MapPin aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                <span className="min-w-0 break-words">{store.address}</span>
              </p>
              {store.contact && <p className="mt-1 break-words text-sm text-slate-600">{store.contact}</p>}
              <div className="mt-3">
                <MapLocationActions key={store.id} destination={pickupMapTarget(store.address, store.latitude, store.longitude)} />
              </div>
            </>
          ) : (
            <p className="mt-1 text-sm text-slate-600">Request supplies for pickup directly from independent stores.</p>
          )}
        </div>
        <form className="flex w-full gap-2 sm:max-w-xs" onSubmit={(event) => {
          event.preventDefault();
          setSearch(searchInput.trim());
          setPage(1);
        }}>
          <input type="search" maxLength={120} className={INPUT} aria-label="Search marketplace"
            placeholder={store ? 'Search this store' : 'Search products or sellers'} value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)} />
          <button type="submit" className={SECONDARY} aria-label="Search marketplace">
            <Search aria-hidden="true" className="h-4 w-4" />
          </button>
        </form>
      </div>

      {catalog.fetchStatus === 'paused' && !catalog.data ? (
        <EmptyState title="Marketplace is offline" description="Reconnect to load seller listings." />
      ) : catalog.isLoading || (catalog.data && page > totalPages) ? (
        <LoadingSkeleton rows={3} />
      ) : catalog.isError ? (
        <ErrorState message={catalog.error.message} onRetry={() => void catalog.refetch()} />
      ) : listings.length === 0 ? (
        <EmptyState
          title={search ? 'No matching seller listings' : 'No seller listings available'}
          description={search ? 'Try another product or seller name.' : store ? 'Check this store again later.' : 'Published seller listings will appear here.'}
        />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {listings.map((listing) => (
              <article key={listing.id} className="flex min-w-0 flex-col gap-4 rounded-xl border border-[#E2E8E4] bg-white p-4">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-emerald-50 text-emerald-700">
                    <Store aria-hidden="true" className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    {store ? <p className="break-words text-sm font-semibold text-slate-800">{listing.store_name}</p> : (
                      <button type="button" className="break-words text-left text-sm font-semibold text-emerald-800 underline-offset-2 hover:underline"
                        onClick={() => browseStore(listing)}>{listing.store_name}</button>
                    )}
                    <p className="break-words text-xs text-slate-600">{listing.store_address}</p>
                     {!store && (
                       <a href={googleMapsSearch(pickupMapTarget(listing.store_address, listing.store_latitude, listing.store_longitude))}
                         target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-semibold text-emerald-800 underline">
                         View pickup location
                       </a>
                     )}
                  </div>
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="break-words font-display font-semibold text-slate-900">{listing.name}</h3>
                  {listing.description && <p className="mt-1 break-words text-sm text-slate-600">{listing.description}</p>}
                </div>
                <div className="flex flex-wrap items-end justify-between gap-3 border-t border-[#E2E8E4] pt-3">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-bold text-slate-900">{formatPHP(listing.price)} <span className="text-xs font-normal text-slate-600">/ {listing.unit_name}</span></p>
                    <p className="mt-0.5 text-xs text-slate-600">{listing.stock > 0 ? `${listing.stock.toLocaleString('en-PH')} available` : 'Out of stock'}</p>
                  </div>
                  {canOrder && <button type="button" className={PRIMARY} disabled={listing.stock < 1}
                    onClick={() => setSelected(listing)} aria-label={`Request ${listing.name} for pickup`}>Request pickup</button>}
                </div>
              </article>
            ))}
          </div>
          {totalPages > 1 && <div className="overflow-hidden rounded-xl border border-[#E2E8E4]">
            <PaginationBar page={page} perPage={PAGE_SIZE} total={meta?.total ?? listings.length} totalPages={totalPages}
              itemCount={listings.length} isFetching={catalog.isFetching} onPageChange={setPage} />
          </div>}
        </>
      )}

      {selected && (
        <PickupRequestDialog key={selected.id} listing={selected} onClose={() => setSelected(null)} onPlaced={onOrderPlaced} />
      )}
    </div>
  );
}

function PickupRequestDialog({ listing, onClose, onPlaced }: {
  listing: MarketplaceListing;
  onClose: () => void;
  onPlaced: () => void;
}) {
  const client = useQueryClient();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const request = useRef<{ id: string; quantity: number } | null>(null);
  const [quantityInput, setQuantityInput] = useState('1');
  const quantity = Number(quantityInput);
  const max = Math.min(listing.stock, 1_000_000);
  const canRequest = Number.isInteger(quantity) && quantity >= 1 && quantity <= max;

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const pickup = useMutation({
    networkMode: 'always',
    mutationFn: ({ id, quantity }: { id: string; quantity: number }) => apiRequest<MarketplaceOrder>('/marketplace/orders', {
      method: 'POST',
      body: JSON.stringify({ listing_id: listing.id, quantity, request_id: id, expected_unit_price: listing.price }),
    }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['marketplace', 'orders'] });
      void client.invalidateQueries({ queryKey: ['marketplace', 'listings'] });
      toast.success('Pickup request sent. Check Seller Orders for confirmation.');
      onPlaced();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        void client.invalidateQueries({ queryKey: ['marketplace', 'listings'] });
        toast.error(error.message);
        onClose();
      }
    },
  });

  function sendRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canRequest || pickup.isPending) return;
    let attempt = request.current;
    if (!attempt || attempt.quantity !== quantity) {
      attempt = { id: createPickupRequestId(), quantity };
      request.current = attempt;
    }
    pickup.mutate(attempt);
  }

  return (
    <dialog ref={dialogRef} aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!pickup.isPending) onClose();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-xl border border-[#E2E8E4] bg-white p-5 shadow-xl backdrop:bg-slate-900/50">
      <form onSubmit={sendRequest} className="space-y-4">
        <div className="flex justify-between gap-4">
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-lg font-semibold text-slate-900">Request pickup</h2>
            <p className="mt-1 break-words font-medium text-slate-900">{listing.name}</p>
            <p className="break-words text-sm text-slate-600">{listing.store_name} · {listing.store_address}</p>
            <a href={googleMapsSearch(pickupMapTarget(listing.store_address, listing.store_latitude, listing.store_longitude))}
              target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-semibold text-emerald-800 underline">
              View pickup location
            </a>
          </div>
          <button type="button" onClick={onClose} disabled={pickup.isPending} aria-label="Close pickup request"
            className="shrink-0 self-start rounded-lg p-2 text-slate-600 hover:bg-slate-100 disabled:opacity-50">
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm leading-relaxed text-emerald-900">
          Wait for the seller to accept your request. Pay the seller when you collect your order at their store.
        </p>
        <label className="block space-y-1 text-sm font-medium text-slate-700">
          <span>Quantity ({listing.unit_name})</span>
          <input type="number" inputMode="numeric" min={1} max={max} step={1} required autoFocus className={INPUT}
            disabled={pickup.isPending} value={quantityInput} onChange={(event) => setQuantityInput(event.target.value)} />
        </label>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-sm text-slate-600">{formatPHP(listing.price)} per {listing.unit_name}</span>
          <strong className="text-lg tabular-nums text-slate-900">{formatPHP(canRequest ? quantity * listing.price : 0)}</strong>
        </div>
        {pickup.isError && <p role="alert" className="text-sm text-red-700">{pickup.error.message}</p>}
        <button type="submit" disabled={pickup.isPending || !canRequest} className={`${PRIMARY} w-full`}>
          {pickup.isPending ? 'Sending request…' : 'Send request'}
        </button>
      </form>
    </dialog>
  );
}

export function MarketplaceOrders({ userId, onBrowse }: {
  userId: string;
  onBrowse: () => void;
}) {
  const client = useQueryClient();
  const [cancelling, setCancelling] = useState<MarketplaceOrder | null>(null);
  const orders = useQuery({
    queryKey: ['marketplace', 'orders', userId],
    queryFn: async ({ signal }) => (await apiRequest<MarketplaceOrder[]>('/marketplace/orders', { signal })).data,
    staleTime: 0,
  });
  const cancel = useMutation({
    networkMode: 'always',
    mutationFn: (id: string) => apiRequest<MarketplaceOrder>(`/marketplace/orders/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'cancelled' }),
    }),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['marketplace', 'orders', userId] });
      void client.invalidateQueries({ queryKey: ['marketplace', 'listings'] });
      setCancelling(null);
    },
    onSuccess: () => toast.success('Pickup request cancelled.'),
    onError: (error) => toast.error(error.message),
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[#E2E8E4] bg-white p-4 sm:p-5">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">Seller Orders</h2>
          <p className="mt-1 text-sm text-slate-600">Check pickup requests with independent stores.</p>
        </div>
        <button type="button" disabled={orders.isFetching} className={SECONDARY} onClick={() => void orders.refetch()}>
          Refresh orders
        </button>
      </div>

      {orders.fetchStatus === 'paused' && !orders.data ? (
        <EmptyState title="Orders are offline" description="Reconnect to check the latest seller responses." />
      ) : orders.isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : orders.isError ? (
        <ErrorState message={orders.error.message} onRetry={() => void orders.refetch()} />
      ) : !orders.data?.length ? (
        <EmptyState title="No seller orders yet" description="Send a pickup request from the marketplace."
          action={<button type="button" className={PRIMARY} onClick={onBrowse}>Browse marketplace</button>} />
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {orders.data.map((order) => (
            <li className="flex min-w-0 flex-col gap-3 rounded-xl border border-[#E2E8E4] bg-white p-4" key={order.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex min-w-0 items-center gap-2 break-words text-sm font-semibold text-emerald-800">
                    <Store className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">{order.store_name}</span>
                  </p>
                  <p className="mt-1 break-words text-xs text-slate-600">{order.store_address}</p>
                   {(order.status === 'pending' || order.status === 'accepted') && (
                     <a href={googleMapsDirections(pickupMapTarget(order.store_address, order.store_latitude, order.store_longitude))}
                       target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-semibold text-emerald-800 underline">
                       Get pickup directions
                     </a>
                   )}
                  {order.store_contact && (order.status === 'pending' || order.status === 'accepted') && <p className="mt-1 break-words text-xs text-slate-600">{order.store_contact}</p>}
                </div>
                <StatusLabel tone={order.status === 'accepted' || order.status === 'completed' ? 'green' : order.status === 'pending' ? 'amber' : 'neutral'}
                  label={marketplaceOrderLabels[order.status]} />
              </div>
              <div className="flex flex-wrap items-end justify-between gap-3 border-t border-[#E2E8E4] pt-3">
                <div className="min-w-0">
                  <p className="break-words text-sm font-semibold text-slate-900">{order.product_name}</p>
                  <p className="break-words text-xs text-slate-600">{order.quantity.toLocaleString('en-PH')} × {order.unit_name} · {formatPHP(order.unit_price)} each</p>
                </div>
                <p className="font-mono text-sm font-semibold tabular-nums text-slate-900">{formatPHP(order.total)}</p>
              </div>
              {order.status === 'accepted' && (
                <p className="flex items-start gap-2 rounded-md bg-emerald-50 p-2 text-xs text-emerald-900">
                  <PackageOpen aria-hidden="true" className="h-4 w-4 shrink-0" /> Confirm pickup timing with the seller. Pay when you collect your order.
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-500">{formatDateTime(order.created_at)}</span>
                {(order.status === 'pending' || order.status === 'accepted') && (
                  <button type="button" className={SECONDARY} onClick={() => setCancelling(order)}>Cancel pickup</button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog open={cancelling !== null} title="Cancel pickup request?" tone="red"
        description="The store will see that you cancelled the request."
        details={cancelling ? [{ label: 'Store', value: cancelling.store_name }, { label: 'Product', value: cancelling.product_name }] : []}
        confirmLabel="Cancel request" cancelLabel="Keep request" isPending={cancel.isPending}
        onConfirm={() => { if (cancelling && !cancel.isPending) cancel.mutate(cancelling.id); }}
        onCancel={() => setCancelling(null)} />
    </div>
  );
}
