import { useState, type ClipboardEvent, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPin, Plus, RefreshCw, Store } from 'lucide-react';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { EmptyState, ErrorState, LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';
import { apiRequest, ApiError } from '../../lib/api';
import { googleMapsSearch, parseMapCoordinates, pickupMapTarget, readDeviceLocation, validMapCoordinates, type MapCoordinates } from '../../lib/maps';
import { formatDateTime, formatPHP } from '../../lib/productAssets';
import { useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';
import {
  marketplaceOrderLabels,
  type MarketplaceListing,
  type MarketplaceOrder,
  type MarketplaceStore,
} from './marketplaceTypes';

interface SellerDashboard {
  store: MarketplaceStore | null;
  listings: MarketplaceListing[];
  orders: MarketplaceOrder[];
}

const PANEL = 'rounded-xl border border-[#E2E8E4] bg-white p-4 sm:p-5';
const FIELD = 'w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-slate-900 focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20';
const PRIMARY = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-[#15803D] px-4 py-2 text-sm font-semibold text-white hover:bg-[#166534] disabled:opacity-50';
const SECONDARY = 'inline-flex min-h-10 items-center justify-center rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';

function errorMessage(error: Error): string {
  return error instanceof ApiError
    ? Object.values(error.errors ?? {}).flat().join(' ') || error.message
    : error.message;
}

function StoreForm({ store, onDone }: { store: MarketplaceStore | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(store?.name ?? '');
  const [description, setDescription] = useState(store?.description ?? '');
  const [address, setAddress] = useState(store?.address ?? '');
  const [contact, setContact] = useState(store?.contact ?? '');
  const [latitude, setLatitude] = useState(store?.latitude == null ? '' : String(store.latitude));
  const [longitude, setLongitude] = useState(store?.longitude == null ? '' : String(store.longitude));
  const [locating, setLocating] = useState(false);
  const [locationMessage, setLocationMessage] = useState<string | null>(null);
  const mapLatitude = Number(latitude);
  const mapLongitude = Number(longitude);
  const hasCoordinates = Boolean(latitude.trim() || longitude.trim());
  const coordinates = latitude.trim() && longitude.trim() && validMapCoordinates(mapLatitude, mapLongitude)
    ? { latitude: Number(mapLatitude.toFixed(6)), longitude: Number(mapLongitude.toFixed(6)) }
    : null;
  const preview = coordinates ?? (address.trim() || null);

  function clearPin() {
    setLatitude('');
    setLongitude('');
    setLocationMessage(null);
  }

  function setPin(position: MapCoordinates) {
    setLatitude(position.latitude.toFixed(6));
    setLongitude(position.longitude.toFixed(6));
  }

  function pastePin(event: ClipboardEvent<HTMLInputElement>) {
    const position = parseMapCoordinates(event.clipboardData.getData('text'));
    if (!position) return;
    event.preventDefault();
    setPin(position);
    setLocationMessage(null);
  }

  async function useDeviceLocation() {
    setLocating(true);
    setLocationMessage(null);
    try {
      setPin(await readDeviceLocation());
      setLocationMessage('Location found. Preview the pin and save when it matches your pickup site.');
    } catch (error) {
      setLocationMessage(error instanceof Error ? error.message : 'Could not locate this device. Enter the pickup coordinates manually.');
    } finally {
      setLocating(false);
    }
  }

  const save = useMutation({
    mutationFn: async () => apiRequest('/marketplace/store', {
      method: store ? 'PATCH' : 'POST',
      body: JSON.stringify({
        name: name.trim(),
        description: description.trim(),
        address: address.trim(),
        contact: contact.trim() || null,
        latitude: coordinates?.latitude ?? null,
        longitude: coordinates?.longitude ?? null,
      }),
    }),
    onSuccess: async ({ message }) => {
      await queryClient.invalidateQueries({ queryKey: ['marketplace'] });
      toast.success(message);
      onDone();
    },
    onError: (error) => {
      if (!store && error instanceof ApiError && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ['marketplace', 'store'] });
      }
    },
  });

  return (
    <form className={`${PANEL} max-w-2xl space-y-4`} onSubmit={(event) => {
      event.preventDefault();
      if (!save.isPending && !locating && (!hasCoordinates || coordinates)) save.mutate();
    }}>
      <div>
        <h2 className="font-display text-lg font-semibold">{store ? 'Edit store details' : 'Register as a seller'}</h2>
        <p className="mt-1 text-sm text-slate-600">Customers see these business details when browsing your listings.</p>
      </div>
      <fieldset disabled={save.isPending} className="grid gap-4">
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Store name
          <input className={FIELD} autoComplete="organization" value={name}
            required minLength={2} maxLength={120} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          About the store
          <textarea className={FIELD} rows={3} value={description} maxLength={2000}
            onChange={(event) => setDescription(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Pickup address
          <textarea className={FIELD} autoComplete="street-address" rows={2} value={address}
            required minLength={3} maxLength={500} disabled={locating} onChange={(event) => {
              const next = event.target.value;
              if (hasCoordinates && next.trim() !== address.trim()) {
                clearPin();
                setLocationMessage('Pickup address changed. Set a new pin if customers need an exact location.');
              }
              setAddress(next);
            }} />
        </label>
        <fieldset disabled={locating} className="min-w-0 space-y-3 rounded-lg border border-[#E2E8E4] p-3">
          <legend className="px-1 text-sm font-semibold text-slate-900">Pickup pin <span className="font-normal text-slate-600">Optional</span></legend>
          <p className="text-sm text-slate-600">
            Customers can see this pin after you save. Use device location at the pickup site, or paste a latitude and longitude pair from Google Maps into either field.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1 text-sm font-medium text-slate-700">
              Latitude
              <input type="number" name="latitude" min={-90} max={90} step="any" inputMode="decimal"
                aria-invalid={hasCoordinates && !coordinates} value={latitude} className={FIELD} onPaste={pastePin}
                onChange={(event) => { setLatitude(event.target.value); setLocationMessage(null); }} />
            </label>
            <label className="grid gap-1 text-sm font-medium text-slate-700">
              Longitude
              <input type="number" name="longitude" min={-180} max={180} step="any" inputMode="decimal"
                aria-invalid={hasCoordinates && !coordinates} value={longitude} className={FIELD} onPaste={pastePin}
                onChange={(event) => { setLongitude(event.target.value); setLocationMessage(null); }} />
            </label>
          </div>
          {hasCoordinates && !coordinates && (
            <p className="text-sm text-red-700">Enter both coordinates within the valid ranges.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={SECONDARY} onClick={() => void useDeviceLocation()}>
              {locating ? 'Finding location…' : 'Use device location'}
            </button>
            {hasCoordinates && <button type="button" className={SECONDARY} onClick={clearPin}>Clear pin</button>}
            {preview && <a className={SECONDARY} href={googleMapsSearch(preview)} target="_blank" rel="noopener noreferrer">
              {coordinates ? 'Preview pin in Google Maps' : 'Find address in Google Maps'}
            </a>}
          </div>
          {locationMessage && <p role="status" className="text-sm text-slate-700">{locationMessage}</p>}
        </fieldset>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Public business contact <span className="font-normal text-slate-500">Optional</span>
          <input className={FIELD} value={contact} maxLength={160} onChange={(event) => setContact(event.target.value)} />
        </label>
      </fieldset>
      {save.error && <p role="alert" className="text-sm text-red-700">{errorMessage(save.error)}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={save.isPending || locating || (hasCoordinates && !coordinates)} className={PRIMARY}>
          {save.isPending ? 'Saving…' : store ? 'Save store details' : 'Create my store'}
        </button>
        {store && <button type="button" className={SECONDARY} disabled={save.isPending} onClick={onDone}>Cancel</button>}
      </div>
    </form>
  );
}

function ListingForm({ listing, onDone }: { listing: MarketplaceListing | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(listing?.name ?? '');
  const [description, setDescription] = useState(listing?.description ?? '');
  const [unitName, setUnitName] = useState(listing?.unit_name ?? '');
  const [price, setPrice] = useState(listing ? String(listing.price) : '');
  const [stock, setStock] = useState(listing ? String(listing.stock) : '');
  const [active, setActive] = useState(listing?.active ?? true);

  const values = {
    name: name.trim(),
    description: description.trim(),
    unit_name: unitName.trim(),
    price: Number(price),
    stock: Number(stock),
    active,
  };
  const update = listing ? {
    ...(values.name !== listing.name ? { name: values.name } : {}),
    ...(values.description !== (listing.description ?? '') ? { description: values.description } : {}),
    ...(values.unit_name !== listing.unit_name ? { unit_name: values.unit_name } : {}),
    ...(values.price !== listing.price ? { price: values.price } : {}),
    ...(values.stock !== listing.stock ? { stock: values.stock, expected_stock: listing.stock } : {}),
    ...(values.active !== listing.active ? { active: values.active } : {}),
  } : values;

  const save = useMutation({
    mutationFn: async () => apiRequest(listing
      ? '/marketplace/listings/' + encodeURIComponent(listing.id)
      : '/marketplace/listings', {
      method: listing ? 'PATCH' : 'POST',
      body: JSON.stringify(update),
    }),
    onSuccess: async ({ message }) => {
      await queryClient.invalidateQueries({ queryKey: ['marketplace'] });
      toast.success(message);
      onDone();
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) {
        void queryClient.invalidateQueries({ queryKey: ['marketplace'] });
      }
    },
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (save.isPending) return;
    if (!Object.keys(update).length) {
      onDone();
      return;
    }
    save.mutate();
  }

  return (
    <form onSubmit={submit} className="max-w-2xl space-y-4">
      <h3 className="font-display font-semibold">{listing ? 'Edit listing' : 'New listing'}</h3>
      <fieldset disabled={save.isPending} className="grid gap-4 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Product name
          <input className={FIELD} value={name} required maxLength={150} onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Selling unit
          <input className={FIELD} value={unitName} required maxLength={50} placeholder="e.g. 1 kg bag"
            onChange={(event) => setUnitName(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Price per unit (₱)
          <input className={FIELD} type="number" inputMode="decimal" required min="0.01" max="10000000" step="0.01"
            value={price} onChange={(event) => setPrice(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Stock available
          <input className={FIELD} type="number" inputMode="numeric" required min="0" max="1000000" step="1"
            value={stock} onChange={(event) => setStock(event.target.value)} />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700 sm:col-span-2">
          Product description
          <textarea className={FIELD} rows={3} value={description} maxLength={2000}
            onChange={(event) => setDescription(event.target.value)} />
        </label>
        <label className="flex w-fit items-center gap-2 text-sm text-slate-700 sm:col-span-2">
          <input type="checkbox" className="size-4 accent-[#15803D]" checked={active}
            onChange={(event) => setActive(event.target.checked)} />
          Show listing in the online shop
        </label>
      </fieldset>
      {save.error && (
        <p role="alert" className="text-sm text-red-700">
          {errorMessage(save.error)}
          {save.error instanceof ApiError && save.error.status === 409 && ' Reopen the listing to review the latest stock.'}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={PRIMARY} disabled={save.isPending}>
          {save.isPending ? 'Saving…' : listing ? 'Save listing' : 'Add listing'}
        </button>
        <button type="button" className={SECONDARY} disabled={save.isPending} onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}

type SellerOrderAction = 'accepted' | 'declined' | 'completed';

const ACTION_LABELS: Record<SellerOrderAction, string> = {
  accepted: 'Accept request',
  declined: 'Decline request',
  completed: 'Mark picked up',
};

function PickupRequests({ orders }: { orders: MarketplaceOrder[] }) {
  const queryClient = useQueryClient();
  const [decision, setDecision] = useState<{ order: MarketplaceOrder; status: SellerOrderAction } | null>(null);
  const changeStatus = useMutation({
    mutationFn: ({ order, status }: NonNullable<typeof decision>) =>
      apiRequest('/marketplace/orders/' + encodeURIComponent(order.id), {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: async ({ message }) => {
      setDecision(null);
      toast.success(message);
      await queryClient.invalidateQueries({ queryKey: ['marketplace'] });
    },
    onError: () => {
      setDecision(null);
      void queryClient.invalidateQueries({ queryKey: ['marketplace'] });
    },
  });
  const sortedOrders = [...orders].sort((first, second) =>
    Number(second.status === 'pending') - Number(first.status === 'pending')
    || second.created_at.localeCompare(first.created_at),
  );

  return (
    <div className="space-y-3">
      {changeStatus.error && <p role="alert" className="text-sm text-red-700">{errorMessage(changeStatus.error)}</p>}
      {sortedOrders.length === 0 && (
        <EmptyState title="No pickup requests yet" description="Customer requests appear here when they order a listing." />
      )}
      <ul className="divide-y divide-[#E2E8E4]">
        {sortedOrders.map((order) => (
          <li key={order.id} className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="break-words font-semibold text-slate-900">{order.product_name}</h3>
                <StatusLabel label={marketplaceOrderLabels[order.status]}
                  tone={order.status === 'pending' ? 'amber' : order.status === 'accepted' || order.status === 'completed' ? 'green' : 'neutral'} />
              </div>
              <p className="mt-1 break-words text-sm text-slate-600">
                {order.quantity.toLocaleString()} × {order.unit_name} · {formatPHP(order.total)}
              </p>
              <p className="mt-1 break-words text-xs text-slate-600">{order.buyer_name} · {formatDateTime(order.created_at)}</p>
            </div>
            {(order.status === 'pending' || order.status === 'accepted') && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className={PRIMARY} disabled={changeStatus.isPending} onClick={() => {
                  changeStatus.reset();
                  setDecision({ order, status: order.status === 'pending' ? 'accepted' : 'completed' });
                }}>{order.status === 'pending' ? 'Accept' : 'Mark picked up'}</button>
                <button type="button" className={SECONDARY} disabled={changeStatus.isPending} onClick={() => {
                  changeStatus.reset();
                  setDecision({ order, status: 'declined' });
                }}>Decline</button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {decision && (
        <ConfirmDialog open title={ACTION_LABELS[decision.status]}
          description={decision.status === 'accepted' ? 'Accept the pickup request and reserve this stock.'
            : decision.status === 'declined' ? 'Decline the pickup request. Any reserved stock becomes available again.'
              : 'Mark this order as picked up after handing it to the customer.'}
          details={[
            { label: 'Product', value: decision.order.product_name },
            { label: 'Quantity', value: decision.order.quantity + ' × ' + decision.order.unit_name },
            { label: 'Customer', value: decision.order.buyer_name },
          ]}
          confirmLabel={ACTION_LABELS[decision.status]}
          tone={decision.status === 'declined' ? 'red' : 'green'}
          isPending={changeStatus.isPending}
          onConfirm={() => changeStatus.mutate(decision)}
          onCancel={() => setDecision(null)} />
      )}
    </div>
  );
}

export function SellerStoreView() {
  const userId = useAppStore((state) => state.session?.user.id);
  const [editStore, setEditStore] = useState(false);
  const [listing, setListing] = useState<MarketplaceListing | null | undefined>(undefined);
  const [tab, setTab] = useState<'listings' | 'orders'>('listings');
  const dashboard = useQuery({
    queryKey: ['marketplace', 'store', userId],
    queryFn: async ({ signal }) => (await apiRequest<SellerDashboard>('/marketplace/store', { signal })).data,
  });

  if (dashboard.isPending) return <LoadingSkeleton />;
  if (!dashboard.data) return <ErrorState message={dashboard.error?.message ?? 'Store details unavailable.'} onRetry={() => dashboard.refetch()} />;

  const { store, listings, orders } = dashboard.data;
  if (!store || editStore) return <StoreForm store={store} onDone={() => setEditStore(false)} />;

  const pendingCount = orders.filter((order) => order.status === 'pending').length;
  const pickupLocation = pickupMapTarget(store.address, store.latitude, store.longitude);
  return (
    <div className="space-y-4">
      <section className={`${PANEL} flex flex-wrap items-start justify-between gap-4`}>
        <div className="flex min-w-0 gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-[#15803D]">
            <Store className="size-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <h2 className="break-words font-display text-xl font-semibold text-slate-900">{store.name}</h2>
            <p className="flex items-start gap-1.5 break-words text-sm text-slate-600">
              <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{store.address}
            </p>
            <a href={googleMapsSearch(pickupLocation)} target="_blank" rel="noopener noreferrer"
              className="inline-flex text-sm font-semibold text-emerald-800 underline underline-offset-2 hover:text-emerald-950">
              View pickup location in Google Maps
            </a>
            {store.contact && <p className="break-words text-sm text-slate-600">{store.contact}</p>}
            {store.description && <p className="whitespace-pre-wrap break-words text-sm text-slate-700">{store.description}</p>}
          </div>
        </div>
        <button type="button" className={SECONDARY} onClick={() => setEditStore(true)}>Edit store details</button>
      </section>

      <div className="flex flex-wrap gap-2" aria-label="Seller workspace sections" role="group">
        <button type="button" aria-pressed={tab === 'listings'} className={tab === 'listings' ? PRIMARY : SECONDARY}
          onClick={() => setTab('listings')}>Listings</button>
        <button type="button" aria-pressed={tab === 'orders'} className={tab === 'orders' ? PRIMARY : SECONDARY}
          onClick={() => setTab('orders')}>Pickup requests{pendingCount ? ` (${pendingCount} pending)` : ''}</button>
      </div>

      {tab === 'orders' ? (
        <section className={`${PANEL} space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display font-semibold">Pickup requests</h2>
            <button type="button" className={SECONDARY + ' gap-2'} disabled={dashboard.isFetching}
              onClick={() => { void dashboard.refetch(); }}>
              <RefreshCw className="size-4" aria-hidden="true" /> {dashboard.isFetching ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
          <PickupRequests orders={orders} />
        </section>
      ) : (
        <section className={`${PANEL} space-y-4`}>
          {listing === undefined ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-display font-semibold">Listings ({listings.length})</h2>
                <button type="button" className={PRIMARY} onClick={() => setListing(null)}>
                  <Plus className="size-4" aria-hidden="true" /> Add listing
                </button>
              </div>
              {listings.length === 0 && (
                <EmptyState title="No products listed" description="Add your first product to start selling in the online shop." />
              )}
              <ul className="divide-y divide-[#E2E8E4]">
                {listings.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="break-words font-medium text-slate-900">{item.name}</h3>
                        <StatusLabel tone={!item.active ? 'neutral' : item.stock > 0 ? 'green' : 'amber'}
                          label={!item.active ? 'Hidden' : item.stock > 0 ? 'Published' : 'Out of stock'} />
                      </div>
                      <p className="mt-1 text-sm text-slate-600">
                        {formatPHP(item.price)} per {item.unit_name} · {item.stock.toLocaleString()} available
                      </p>
                    </div>
                    <button type="button" className={SECONDARY} onClick={() => setListing(item)}
                      aria-label={`Edit ${item.name}`}>Edit</button>
                  </li>
                ))}
              </ul>
            </>
          ) : <ListingForm key={listing?.id ?? 'new'} listing={listing} onDone={() => setListing(undefined)} />}
        </section>
      )}
    </div>
  );
}
