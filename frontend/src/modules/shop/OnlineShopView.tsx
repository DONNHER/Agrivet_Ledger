import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, ApiError } from '../../lib/api';
import { convertToBaseUnit, roundQuantity } from '../../lib/domainRules';
import { formatPHP, resolveProductImage } from '../../lib/productAssets';
import { useAppStore } from '../../stores/app-store';
import { useCartStore, type ShopCartLine } from '../../stores/cart-store';
import type { Order, Product } from '../../types/domain';
import { Code128BarcodeSvg } from '../../components/pos/Code128BarcodeSvg';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { QuantityStepper } from '../../components/ui/QuantityStepper';
import { EmptyState, ErrorState, LoadingSkeleton } from '../../components/ui/StateViews';

interface ShopCatalogMeta {
  page?: number;
  per_page?: number;
  total?: number;
  total_pages?: number;
  has_more?: boolean;
  categories?: string[];
}

interface ShopAssistance {
  explanation: string;
  products: Product[];
  fallback: boolean;
  inventory_items_fed?: number;
  sales_access?: boolean;
}

const SHOP_PAGE_SIZE = 8;
type CatalogSort = 'name' | 'newest' | 'oldest' | 'price_asc' | 'price_desc';
const SELECT_STYLE = 'w-full min-w-0 rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#334155] focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20';

function bagLineKey(item: ShopCartLine) {
  return `${item.product_id}:${item.unit_id}`;
}

export function OnlineShopView() {
  const queryClient = useQueryClient();
  const {
    items: cartItems,
    cartOpen,
    setCartOpen,
    addItem,
    updateQty,
    removeItem,
    clearCart,
    getTotal,
  } = useCartStore();

  const selectedCategory = useAppStore((s) => s.subTabs.shop);
  const userRole = useAppStore((s) => s.session?.user.role);
  const isAdmin = userRole === 'admin';
  const canAsk = userRole === 'shareholder' || userRole === 'admin';
  const setWorkspaceSubTab = useAppStore((s) => s.setWorkspaceSubTab);
  const searchInput = useRef<HTMLInputElement>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [aiMode, setAiMode] = useState(false);
  const [questionDraft, setQuestionDraft] = useState('');
  const [submittedQuestion, setSubmittedQuestion] = useState<{ question: string; category: string } | null>(null);
  const aiSearch = canAsk && aiMode;
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<CatalogSort>('name');
  const [orderNotes, setOrderNotes] = useState('');
  const [detailProduct, setDetailProduct] = useState<Product | null>(null);
  const [dialogUnitId, setDialogUnitId] = useState<string>('');
  const [dialogQty, setDialogQty] = useState<number>(1);
  const [dialogAdded, setDialogAdded] = useState(false);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);
  const [confirmPreOrderOpen, setConfirmPreOrderOpen] = useState(false);
  const [selectedBagKeys, setSelectedBagKeys] = useState<string[]>([]);
  const [confirmBagRemoval, setConfirmBagRemoval] = useState<'selected' | 'all' | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
  }, [selectedCategory]);

  useEffect(() => {
    if (aiSearch) return;
    const t = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
      setPage(1);
    }, 180);
    return () => clearTimeout(t);
  }, [aiSearch, searchQuery]);

  function enableAiSearch() {
    setQuestionDraft(searchQuery);
    setAiMode(true);
    searchInput.current?.focus();
  }

  function cancelAiSearch() {
    setAiMode(false);
    setSubmittedQuestion(null);
    searchInput.current?.focus();
  }

  function handleCategoryChange(category: string) {
    setSubmittedQuestion(null);
    setWorkspaceSubTab('shop', category);
    setPage(1);
  }

  function handleSortChange(nextSort: CatalogSort) {
    setSubmittedQuestion(null);
    setSort(nextSort);
    setPage(1);
  }

  function handlePageChange(nextPage: number) {
    setPage(nextPage);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function remainingStock(product: Product) {
    const inBag = cartItems.reduce((sum, item) => {
      if (item.product_id !== product.id) return sum;
      const factor = product.units.find((unit) => unit.id === item.unit_id)?.conversion_factor ?? item.conversion_factor;
      return sum + convertToBaseUnit(item.quantity, factor);
    }, 0);
    return Math.max(0, roundQuantity(product.stock_base - inBag));
  }

  function openProductDialog(product: Product) {
    const defaultUnit =
      product.units.find((u) => u.is_default) || product.units[0];
    const stock = remainingStock(product);
    const availableUnit = product.units.find((unit) => unit.conversion_factor <= stock);
    setDetailProduct(product);
    setDialogUnitId(defaultUnit && defaultUnit.conversion_factor <= stock ? defaultUnit.id : availableUnit?.id || defaultUnit?.id || '');
    setDialogQty(1);
    setDialogAdded(false);
  }

  function removeBagLine(item: ShopCartLine) {
    removeItem(item.product_id, item.unit_id);
    setSelectedBagKeys((keys) => keys.filter((key) => key !== bagLineKey(item)));
    setCheckoutError(null);
  }

  const productsQuery = useQuery({
    queryKey: ['shop-products', page, selectedCategory, debouncedSearch, sort],
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(page),
        per_page: String(SHOP_PAGE_SIZE),
        category: selectedCategory,
        sort,
      });
      if (debouncedSearch) params.set('q', debouncedSearch);
      return apiRequest<Product[]>(`/shop/products?${params.toString()}`);
    },
  });

  const assistanceQuery = useQuery({
    queryKey: ['shop-assistance', submittedQuestion],
    enabled: aiSearch && submittedQuestion !== null,
    queryFn: async ({ signal }) => (await apiRequest<ShopAssistance>('/shop/assistance', {
      method: 'POST',
      signal,
      body: JSON.stringify(submittedQuestion),
    })).data,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!aiSearch) {
      setDebouncedSearch(searchQuery.trim());
      setPage(1);
      return;
    }

    const question = questionDraft.trim();
    if (!question || assistanceQuery.isFetching) return;
    if (submittedQuestion?.question === question && submittedQuestion.category === selectedCategory) {
      void assistanceQuery.refetch();
    } else {
      setSubmittedQuestion({ question, category: selectedCategory });
    }
  }

  const placeOrderMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest<Order>('/orders', {
        method: 'POST',
        body: JSON.stringify({
          notes: orderNotes,
          items: cartItems.map((c) => ({
            product_id: c.product_id,
            unit_id: c.unit_id,
            quantity: c.quantity,
          })),
        }),
      });
      return res.data;
    },
    onSuccess: (order) => {
      clearCart();
      setSelectedBagKeys([]);
      setConfirmPreOrderOpen(false);
      setCartOpen(false);
      setCheckoutError(null);
      setConfirmedOrder(order);
      queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
    onError: (err) => {
      setConfirmPreOrderOpen(false);
      setCheckoutError(err instanceof ApiError ? err.message : 'Unable to submit pre-order.');
    },
  });

  const showingAssistance = aiSearch && submittedQuestion !== null;
  const assistance = showingAssistance ? assistanceQuery.data : undefined;
  const showingRecommendations = Boolean(assistance && !assistance.fallback);
  const asking = showingAssistance && assistanceQuery.isFetching;
  const waitingForConnection = assistanceQuery.fetchStatus === 'paused';
  const filtered = showingRecommendations ? assistance!.products : productsQuery.data?.data || [];
  const meta = (productsQuery.data?.meta as ShopCatalogMeta | undefined) || {};
  const categories =
    meta.categories ||
    Array.from(new Set(filtered.map((p) => p.category_name).filter(Boolean) as string[]));
  const totalAvailableCount = typeof meta.total === 'number' ? meta.total : filtered.length;
  const totalPages = typeof meta.total_pages === 'number' ? meta.total_pages : 1;
  const hasMore = Boolean(meta.has_more);
  const startIdx = totalAvailableCount === 0 ? 0 : (page - 1) * SHOP_PAGE_SIZE + 1;
  const endIdx = (page - 1) * SHOP_PAGE_SIZE + filtered.length;
  const totalCartQty = cartItems.reduce((sum, i) => sum + i.quantity, 0);
  const selectedBagItems = cartItems.filter((item) => selectedBagKeys.includes(bagLineKey(item)));
  const bagRemovalItems = confirmBagRemoval === 'all' ? cartItems : selectedBagItems;

  return (
    <div className="space-y-6">

      {/* Search Bar & Category Filter Toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-[#E2E8E4] bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
        <form onSubmit={handleSearch} className="w-full space-y-1.5 lg:max-w-lg">
          <label htmlFor="shop-search" className="block text-sm font-semibold text-[#334155]">
            {aiSearch ? (isAdmin ? 'Ask AI about supplies or sales (Admin)' : 'Ask AI about supplies') : 'Search supplies'}
          </label>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              {aiSearch ? (
                <Sparkles aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#15803D]" />
              ) : (
                <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
              )}
              <input id="shop-search" ref={searchInput} type={aiSearch ? 'text' : 'search'} maxLength={400}
                enterKeyHint={aiSearch ? 'send' : 'search'}
                aria-describedby={aiSearch ? 'shop-ai-search-hint' : undefined}
                value={aiSearch ? questionDraft : searchQuery}
                onChange={(event) => {
                  const update = aiSearch ? setQuestionDraft : setSearchQuery;
                  update(event.target.value);
                }}
                placeholder={
                  aiSearch
                    ? isAdmin
                      ? 'e.g. What are our total sales or low-stock fertilizers?'
                      : 'e.g. What chicken feed is in stock?'
                    : 'Search by name or SKU'
                }
                className={`min-h-11 w-full rounded-lg border py-2 pl-10 pr-4 text-base sm:text-sm focus:border-[#15803D] focus:outline-none focus:ring-2 focus:ring-[#15803D]/20 ${aiSearch ? 'border-emerald-400 bg-emerald-50' : 'border-[#CBD5E1] bg-white'}`}
              />
            </div>
            {canAsk && (aiSearch ? (
              <button type="button" onClick={cancelAiSearch} aria-label="Cancel AI search" title="Cancel AI search"
                className="flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100">
                <X aria-hidden="true" className="h-5 w-5" />
              </button>
            ) : (
              <button type="button" onClick={enableAiSearch}
                className="min-h-11 shrink-0 rounded-lg bg-[#15803D] px-4 text-sm font-semibold text-white hover:bg-[#166534]">
                Ask AI
              </button>
            ))}
          </div>
          {aiSearch && (
            <>
              <button type="submit" hidden>Send question</button>
              <p id="shop-ai-search-hint" className="text-xs text-[#475569]">
                {isAdmin
                  ? 'Press Enter or Send to ask. Admin mode: full 1-by-1 inventory & sales access enabled.'
                  : 'Press Enter or Send to ask about available farm supplies (sales insights are Admin-only).'}
              </p>
            </>
          )}
        </form>

        <div className="grid min-w-0 gap-2 sm:grid-cols-3 lg:flex lg:items-center">
          <select aria-label="Filter by category" className={SELECT_STYLE} value={selectedCategory}
            onChange={(event) => handleCategoryChange(event.target.value)}>
            <option value="all">All Supplies</option>
            {selectedCategory !== 'all' && !categories.includes(selectedCategory) && (
              <option value={selectedCategory}>{selectedCategory}</option>
            )}
            {categories.map((category) => <option key={category} value={category}>{category}</option>)}
          </select>
          <select aria-label="Sort by date added" className={SELECT_STYLE}
            value={sort === 'newest' || sort === 'oldest' ? sort : 'name'}
            onChange={(event) => handleSortChange(event.target.value as CatalogSort)}>
            <option value="name">Sort by date</option>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
          <select aria-label="Sort by price" className={SELECT_STYLE}
            value={sort === 'price_asc' || sort === 'price_desc' ? sort : 'name'}
            onChange={(event) => handleSortChange(event.target.value as CatalogSort)}>
            <option value="name">Sort by price</option>
            <option value="price_asc">Lowest price first</option>
            <option value="price_desc">Highest price first</option>
          </select>
        </div>
      </div>

      {showingAssistance && (
        <section aria-label="AI shop assistance" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-semibold text-emerald-950">AI shop assistance</h2>
              {typeof assistance?.inventory_items_fed === 'number' && assistance.inventory_items_fed > 0 && (
                <span className="rounded-full bg-emerald-200/80 px-2 py-0.5 text-[11px] font-semibold text-emerald-950">
                  {assistance.inventory_items_fed} SKUs verified 1-by-1
                </span>
              )}
              {assistance?.sales_access && (
                <span className="rounded-full bg-[#14532D] px-2 py-0.5 text-[11px] font-semibold text-white">
                  Admin Sales Access
                </span>
              )}
            </div>
            <button type="button" onClick={cancelAiSearch}
              className="text-sm font-medium text-emerald-900 underline underline-offset-2">
              Show catalog results
            </button>
          </div>
          <p role="status" className="mt-2 whitespace-pre-line break-words text-sm leading-relaxed text-emerald-950">
            {waitingForConnection && 'Connect to the internet to get shop assistance.'}
            {asking && 'Checking current inventory…'}
            {assistanceQuery.isError && 'Shop assistance is unavailable. You can still search by product name or SKU.'}
            {!waitingForConnection && !asking && !assistanceQuery.isError && assistance?.explanation}
          </p>
        </section>
      )}

      {/* Product Catalog Grid */}
      {asking || (!showingRecommendations && productsQuery.isLoading) ? (
        <LoadingSkeleton rows={6} />
      ) : !showingRecommendations && productsQuery.isError ? (
        <ErrorState
          message={(productsQuery.error as Error).message}
          onRetry={() => productsQuery.refetch()}
        />
      ) : filtered.length === 0 && !showingRecommendations ? (
        <EmptyState
          title={debouncedSearch ? 'No matching supplies found' : 'No supplies in this category'}
          description={
            debouncedSearch
              ? `No supplies matched "${debouncedSearch}". Try clearing the search or switching categories.`
              : 'Select another category to view available cooperative inventory.'
          }
        />
      ) : filtered.length > 0 && (
        <div className="space-y-5">
          {showingRecommendations && <h2 className="font-display text-base font-semibold text-slate-900">Recommended supplies</h2>}
          <section className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
            {filtered.map((product) => {
              const preferredUnit =
                product.units.find((u) => u.is_default) || product.units[0];
              const defaultUnit = preferredUnit && preferredUnit.conversion_factor > product.stock_base
                ? product.units.find((unit) => unit.conversion_factor <= product.stock_base) ?? preferredUnit
                : preferredUnit;

              return (
                <article
                  key={product.id}
                  className="group flex flex-col overflow-hidden rounded-xl border border-[#E2E8E4] bg-white transition-shadow hover:shadow-sm"
                >
                  <button
                    type="button"
                    onClick={() => openProductDialog(product)}
                    aria-label={`View details for ${product.name}`}
                    className="flex flex-1 flex-col text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#15803D]"
                  >
                    <div className="h-36 w-full overflow-hidden bg-[#EEF3F0]">
                      <img
                        src={resolveProductImage(product.image_url)}
                        alt={product.name}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                    </div>
                    <div className="flex-1 p-3.5 pb-2.5">
                      <h3 className="line-clamp-2 font-display text-sm font-semibold text-[#0F172A]">
                        {product.name}
                      </h3>
                      {showingRecommendations && <p className="mt-1 text-xs text-[#475569]">{product.stock_base.toLocaleString('en-PH')} {product.base_unit} in stock</p>}
                    </div>
                  </button>

                  <div className="flex items-center justify-between gap-2 border-t border-[#E2E8E4] px-3.5 py-2.5">
                    <div>
                      <div className="font-mono text-sm font-bold text-[#0F172A] tabular-nums">
                        {defaultUnit ? formatPHP(defaultUnit.selling_price) : '—'}
                      </div>
                      {defaultUnit && <div className="text-xs text-[#64748B]">{defaultUnit.unit_name}</div>}
                    </div>
                    <button
                      type="button"
                      disabled={!product.units.some((unit) => unit.conversion_factor <= product.stock_base)}
                      onClick={() => openProductDialog(product)}
                      className="rounded-lg bg-[#15803D] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#166534] disabled:opacity-40 whitespace-nowrap"
                    >
                      Add to Bag
                    </button>
                  </div>
                </article>
              );
            })}
          </section>

          {/* Pagination Controls */}
          {!showingRecommendations && <nav
            aria-label="Product catalog pagination"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8E4] bg-white px-4 py-3"
          >
            <div className="font-mono text-xs text-[#64748B] tabular-nums">
              Showing {startIdx}–{endIdx} of {totalAvailableCount} supplies (Page {page} of {totalPages})
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1 || productsQuery.isFetching}
                onClick={() => handlePageChange(Math.max(1, page - 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F7F9F8] disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>Previous</span>
              </button>

              {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-label={`Page ${p}`}
                  aria-current={p === page ? 'page' : undefined}
                  disabled={productsQuery.isFetching}
                  onClick={() => handlePageChange(p)}
                  className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-medium transition-colors tabular-nums ${
                    p === page
                      ? 'border-[#15803D] bg-[#15803D] text-white'
                      : 'border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F7F9F8]'
                  }`}
                >
                  {p}
                </button>
              ))}

              <button
                type="button"
                disabled={!hasMore || productsQuery.isFetching}
                onClick={() => handlePageChange(page + 1)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F7F9F8] disabled:opacity-40"
              >
                <span>Next</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </nav>}
        </div>
      )}

      {/* Product Detail Dialog */}
      {detailProduct ? (
        (() => {
          const activeUnit =
            detailProduct.units.find((u) => u.id === dialogUnitId) ||
            detailProduct.units.find((u) => u.is_default) ||
            detailProduct.units[0];
          const availableStock = remainingStock(detailProduct);
          const maxQty = activeUnit ? Math.floor(availableStock / activeUnit.conversion_factor) : 0;
          const canAdd = Boolean(activeUnit) && maxQty >= dialogQty && dialogQty >= 1;

          return (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <div
                className="fixed inset-0 bg-slate-900/50"
                onClick={() => setDetailProduct(null)}
              />
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="product-dialog-title"
                className="relative z-10 max-h-[calc(100dvh-2rem)] w-full max-w-lg overflow-y-auto rounded-xl border border-[#E2E8E4] bg-white shadow-xl"
              >
                <button
                  type="button"
                  aria-label="Close product details"
                  onClick={() => setDetailProduct(null)}
                  className="absolute right-3 top-3 z-10 rounded-lg bg-white/90 p-1.5 text-[#334155] shadow-sm hover:bg-white"
                >
                  <X className="h-5 w-5" />
                </button>

                <div className="aspect-[16/10] w-full overflow-hidden bg-[#EEF3F0]">
                  <img
                    src={resolveProductImage(detailProduct.image_url)}
                    alt={detailProduct.name}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>

                <div className="space-y-4 p-5 sm:p-6">
                  <div>
                    <div className="text-xs text-[#64748B]">
                      {detailProduct.category_name} ·{' '}
                      <span className="font-mono">{detailProduct.sku}</span>
                    </div>
                    <h2
                      id="product-dialog-title"
                      className="mt-1 font-display text-lg font-bold text-[#0F172A]"
                    >
                      {detailProduct.name}
                    </h2>
                    <p className="mt-2 text-sm leading-relaxed text-[#475569]">
                      {detailProduct.description}
                    </p>
                  </div>

                  <div className="space-y-3 border-t border-[#E2E8E4] pt-4">
                    <p className="text-xs text-[#475569]">
                      Available to add: {availableStock.toLocaleString('en-PH')} {detailProduct.base_unit}
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {detailProduct.units.map((u) => (
                        <button
                          key={u.id}
                          type="button"
                          aria-pressed={activeUnit?.id === u.id}
                          disabled={u.conversion_factor > availableStock}
                          onClick={() => {
                            setDialogUnitId(u.id);
                            setDialogQty(1);
                            setDialogAdded(false);
                          }}
                          className={`rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors disabled:opacity-50 ${
                            activeUnit?.id === u.id
                              ? 'border-[#15803D] bg-[#F0FDF4] text-[#15803D]'
                              : 'border-[#E2E8E4] bg-white text-[#475569] hover:bg-[#F7F9F8]'
                          }`}
                        >
                          <span className="block font-semibold">{u.unit_name}</span>
                          <span className="block">{formatPHP(u.selling_price)}</span>
                          <span className="block text-slate-600">
                            {Math.floor(availableStock / u.conversion_factor).toLocaleString('en-PH')} available
                          </span>
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-mono text-xl font-bold text-[#0F172A] tabular-nums">
                          {activeUnit ? formatPHP(dialogQty * activeUnit.selling_price) : '—'}
                        </div>
                        <div className="font-mono text-xs text-[#64748B] tabular-nums">
                          Line total
                        </div>
                      </div>

                      <QuantityStepper
                        key={activeUnit?.id}
                        value={dialogQty}
                        max={maxQty}
                        label="Quantity to add"
                        decreaseLabel="Decrease quantity"
                        increaseLabel="Increase quantity"
                        onChange={(quantity) => {
                          setDialogQty(quantity);
                          setDialogAdded(false);
                        }}
                      />
                    </div>

                    <div className="flex items-center gap-3 pt-1">
                      <button
                        type="button"
                        disabled={!canAdd}
                        onClick={() => {
                          if (!activeUnit) return;
                          addItem(
                            {
                              product_id: detailProduct.id,
                              product_name: detailProduct.name,
                              sku: detailProduct.sku,
                              image_url: detailProduct.image_url,
                              unit_id: activeUnit.id,
                              unit_name: activeUnit.unit_name,
                              conversion_factor: activeUnit.conversion_factor,
                              unit_price: activeUnit.selling_price,
                            },
                            dialogQty
                          );
                          setDialogAdded(true);
                        }}
                        className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-[#15803D] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#166534] disabled:opacity-40"
                      >
                        {dialogAdded ? (
                          <>
                            <CheckCircle2 className="h-4 w-4" />
                            <span>Added to Bag</span>
                          </>
                        ) : (
                          <span>Add to Bag</span>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          );
        })()
      ) : null}

      {/* Slide-Over Pre-Order Bag Drawer */}
      {cartOpen ? (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setCartOpen(false)} />
          <div role="dialog" aria-modal="true" aria-labelledby="pre-order-bag-title"
            className="relative z-10 flex h-full w-full max-w-md flex-col justify-between bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#E2E8E4] px-5 py-4">
              <h2 id="pre-order-bag-title" className="font-display text-base font-semibold text-[#0F172A]">
                Pre-Order Bag ({totalCartQty})
              </h2>
              <div className="flex items-center gap-2">
                {cartItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmBagRemoval(selectedBagItems.length > 0 ? 'selected' : 'all')}
                    className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {selectedBagItems.length > 0 ? `Remove selected (${selectedBagItems.length})` : 'Clear bag'}
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Close bag"
                  onClick={() => setCartOpen(false)}
                  className="rounded-lg p-1.5 text-[#64748B] hover:bg-[#F7F9F8]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-5 space-y-4">
              {checkoutError ? (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-[#991B1B]">
                  {checkoutError}
                </div>
              ) : null}

              {cartItems.length === 0 ? (
                <EmptyState
                  title="Your pre-order bag is empty"
                  description="Add agricultural supplies from the storefront catalog to reserve stock for pickup."
                />
              ) : (
                <div className="divide-y divide-[#E2E8E4]">
                  {cartItems.map((item) => {
                    const key = bagLineKey(item);
                    const selected = selectedBagKeys.includes(key);
                    return (
                      <div key={key} className={`space-y-2 py-3 ${selected ? '-mx-2 bg-red-50/40 px-2' : ''}`}>
                        <div className="flex items-start justify-between gap-2">
                          <input
                            type="checkbox"
                            checked={selected}
                            aria-label={`Select ${item.product_name}, ${item.unit_name}`}
                            onChange={() => setSelectedBagKeys((keys) =>
                              keys.includes(key) ? keys.filter((value) => value !== key) : [...keys, key])}
                            className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-red-600"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-[#0F172A]">{item.product_name}</div>
                            <div className="font-mono text-xs text-[#64748B]">
                              {item.unit_name} · {formatPHP(item.unit_price)}
                            </div>
                          </div>
                          <button
                            type="button"
                            aria-label={`Remove ${item.product_name}`}
                            onClick={() => removeBagLine(item)}
                            className="text-[#64748B] hover:text-[#DC2626]"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pl-6">
                          <QuantityStepper
                            value={item.quantity}
                            label={`Quantity for ${item.product_name}, ${item.unit_name}`}
                            decreaseLabel={`Decrease quantity for ${item.product_name}`}
                            increaseLabel={`Increase quantity for ${item.product_name}`}
                            onChange={(quantity) => {
                              if (quantity <= 0) removeBagLine(item);
                              else {
                                updateQty(item.product_id, item.unit_id, quantity);
                                setCheckoutError(null);
                              }
                            }}
                            removeAtZero
                          />
                          <span className="font-mono text-sm font-semibold tabular-nums">
                            {formatPHP(item.quantity * item.unit_price)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {cartItems.length > 0 ? (
                <div>
                  <label htmlFor="order-notes" className="block text-xs font-medium text-[#334155]">
                    Pickup Instructions (Optional)
                  </label>
                  <input
                    id="order-notes"
                    type="text"
                    value={orderNotes}
                    onChange={(e) => setOrderNotes(e.target.value)}
                    placeholder="e.g. Pickup tomorrow morning at Gate 2"
                    className="mt-1 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm"
                  />
                </div>
              ) : null}
            </div>

            {cartItems.length > 0 ? (
              <div className="border-t border-[#E2E8E4] p-5 space-y-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-sm text-[#475569]">Pre-Order Total</span>
                  <span className="font-mono text-xl font-bold text-[#0F172A] tabular-nums">
                    {formatPHP(getTotal())}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={placeOrderMutation.isPending}
                  onClick={() => setConfirmPreOrderOpen(true)}
                  className="w-full rounded-lg bg-[#15803D] py-3 text-sm font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
                >
                  {placeOrderMutation.isPending
                    ? 'Confirming Pre-Order...'
                  : 'Confirm Pre-Order'}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmBagRemoval !== null}
        title={confirmBagRemoval === 'all' ? 'Clear pre-order bag?' : 'Remove selected items?'}
        description="These items will be removed from your bag."
        details={[{ label: 'Lines to remove', value: String(bagRemovalItems.length) }]}
        confirmLabel="Remove items"
        tone="red"
        onConfirm={() => {
          if (confirmBagRemoval === 'all') {
            clearCart();
            setSelectedBagKeys([]);
            setCheckoutError(null);
          } else {
            bagRemovalItems.forEach(removeBagLine);
          }
          setConfirmBagRemoval(null);
        }}
        onCancel={() => setConfirmBagRemoval(null)}
      />

      <ConfirmDialog
        open={confirmPreOrderOpen}
        title="Confirm Online Pre-Order"
        description="Reserve these supplies for counter pickup and get a barcode for the cashier."
        details={[
          { label: 'Total Quantity', value: `${totalCartQty} unit(s)` },
          { label: 'Pre-Order Total', value: formatPHP(getTotal()) },
          ...(orderNotes.trim() ? [{ label: 'Pickup Notes', value: orderNotes.trim() }] : []),
        ]}
        confirmLabel="Confirm Pre-Order"
        isPending={placeOrderMutation.isPending}
        onConfirm={() => placeOrderMutation.mutate()}
        onCancel={() => setConfirmPreOrderOpen(false)}
      />

      {confirmedOrder && createPortal(
        <section
          aria-label="Pre-order confirmation"
          className="fixed inset-x-3 bottom-4 z-[80] max-w-sm rounded-xl border border-emerald-200 bg-white p-4 shadow-xl sm:left-auto sm:right-5 sm:w-full"
        >
          <div className="mb-3 flex items-start gap-2.5">
            <CheckCircle2 aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
            <div role="status" className="min-w-0 flex-1">
              <h3 className="font-display font-semibold text-emerald-950">Pre-order confirmed</h3>
              <p className="text-sm text-slate-600">{confirmedOrder.order_number}</p>
            </div>
            <button
              type="button"
              aria-label="Dismiss pre-order confirmation"
              onClick={() => setConfirmedOrder(null)}
              className="shrink-0 rounded-md p-1 text-slate-600 hover:bg-slate-100"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <p className="text-center text-sm text-slate-700">Show this pickup barcode to the cashier.</p>
          <Code128BarcodeSvg value={confirmedOrder.token_code} className="mx-auto mt-2 h-16 w-full" />
          <p className="text-center font-mono text-sm font-semibold text-slate-900">{confirmedOrder.token_code}</p>
        </section>,
        document.body,
      )}
    </div>
  );
}
