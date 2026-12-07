<?php

namespace App\Http\Controllers;

use App\Support\Api;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

final class MarketplaceController extends Controller
{
    public function listings(Request $request): JsonResponse
    {
        $input = $request->validate([
            'store_id' => ['sometimes', 'nullable', 'ulid'],
            'q' => ['sometimes', 'nullable', 'string', 'max:150'],
            'page' => ['sometimes', 'integer', 'min:1', 'max:100000'],
            'per_page' => ['sometimes', 'integer', 'min:1', 'max:100'],
            'limit' => ['sometimes', 'integer', 'min:1', 'max:100'],
        ]);
        $query = $this->listingQuery()
            ->join('users as shop_owner', 'shop_owner.id', '=', 's.owner_id')
            ->where('l.active', true)
            ->where('shop_owner.account_status', 'active')
            ->whereNull('shop_owner.deleted_at');

        if (!empty($input['store_id'])) {
            $query->where('l.store_id', $input['store_id']);
        }

        $term = trim((string) ($input['q'] ?? ''));
        if ($term !== '') {
            $pattern = '%'.addcslashes(mb_strtolower($term), "\\%_").'%';
            $query->where(static function (Builder $search) use ($pattern): void {
                $search->whereRaw('LOWER(l.name) LIKE ?', [$pattern])
                    ->orWhereRaw('LOWER(l.description) LIKE ?', [$pattern])
                    ->orWhereRaw('LOWER(s.name) LIKE ?', [$pattern]);
            });
        }

        $query->orderByDesc('l.created_at')->orderByDesc('l.id');
        if (!Api::hasPagination($request)) {
            return Api::ok('Marketplace listings retrieved.', $query->get()->map($this->listingData(...)));
        }

        $page = (int) ($input['page'] ?? 1);
        $limit = Api::resolveLimit($request, 24);
        $total = (clone $query)->count();
        $rows = $query->forPage($page, $limit)->get()->map($this->listingData(...));

        return Api::ok(
            'Marketplace listings retrieved.',
            $rows,
            Api::paginationMeta($page, $limit, $total, $rows->count()),
        );
    }

    public function myStore(Request $request): JsonResponse
    {
        $store = $this->ownedStore($this->privateActor($request)['id']);
        if ($store === null) {
            return Api::ok('No seller store registered yet.', ['store' => null, 'listings' => [], 'orders' => []])
                ->header('Cache-Control', 'private, no-store');
        }

        return Api::ok('Seller store retrieved.', [
            'store' => $this->storeData($store),
            'listings' => $this->listingQuery()->where('l.store_id', $store->id)
                ->orderByDesc('l.created_at')->orderByDesc('l.id')->get()->map($this->listingData(...)),
            'orders' => $this->orderQuery()->where('o.store_id', $store->id)
                ->orderByDesc('o.created_at')->orderByDesc('o.id')->get()->map($this->orderData(...)),
        ])->header('Cache-Control', 'private, no-store');
    }

    public function createStore(Request $request): JsonResponse
    {
        $actor = $this->privateActor($request);
        $input = $this->storeInput($request);
        $id = (string) Str::ulid();

        return DB::transaction(function () use ($input, $actor, $id): JsonResponse {
            $now = Api::now();
            $inserted = DB::table('marketplace_stores')->insertOrIgnore([
                'id' => $id,
                'owner_id' => $actor['id'],
                ...$input,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
            if ($inserted === 0) {
                return Api::fail('You already have a seller store. Open My Store to manage it.', 409);
            }

            Api::audit($actor, 'marketplace.store_created', 'marketplace_store', $id);

            return Api::ok('Seller store created.', $this->storeData($this->ownedStore($actor['id'])), null, 201, '/api/v1/marketplace/store');
        });
    }

    public function updateStore(Request $request): JsonResponse
    {
        $actor = $this->privateActor($request);
        $input = $this->storeInput($request, true);

        return DB::transaction(function () use ($input, $actor): JsonResponse {
            $store = DB::table('marketplace_stores')->where('owner_id', $actor['id'])->lockForUpdate()->first();
            if ($store === null) {
                return Api::fail('Create your seller store first.', 404);
            }

            if (isset($input['address']) && $input['address'] !== $store->address && !array_key_exists('latitude', $input)) {
                $input['latitude'] = null;
                $input['longitude'] = null;
            }

            if ($input !== []) {
                DB::table('marketplace_stores')->where('id', $store->id)
                    ->update([...$input, 'updated_at' => Api::now()]);
                Api::audit($actor, 'marketplace.store_updated', 'marketplace_store', $store->id);
            }

            return Api::ok('Seller store saved.', $this->storeData($this->ownedStore($actor['id'])));
        });
    }

    public function createListing(Request $request): JsonResponse
    {
        $actor = $this->privateActor($request);
        $input = $this->listingInput($request);
        $store = $this->ownedStore($actor['id']);
        if ($store === null) {
            return Api::fail('Create your seller store first.', 404);
        }

        return DB::transaction(function () use ($input, $store, $actor): JsonResponse {
            $id = (string) Str::ulid();
            $now = Api::now();
            DB::table('marketplace_listings')->insert([
                'id' => $id,
                'store_id' => $store->id,
                ...$input,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
            Api::audit($actor, 'marketplace.listing_created', 'marketplace_listing', $id);

            return Api::ok('Listing created.', $this->listingData($this->listingQuery()->where('l.id', $id)->first()), null, 201);
        });
    }

    public function updateListing(Request $request, string $id): JsonResponse
    {
        $actor = $this->privateActor($request);
        $input = $this->listingInput($request, true);
        $expectedStock = $input['expected_stock'] ?? null;
        unset($input['expected_stock']);
        $store = $this->ownedStore($actor['id']);
        if ($store === null) {
            return Api::fail('Listing not found in your store.', 404);
        }

        return DB::transaction(function () use ($id, $input, $expectedStock, $store, $actor): JsonResponse {
            $query = DB::table('marketplace_listings')->where('id', $id)->where('store_id', $store->id);
            $listing = $query->lockForUpdate()->first();
            if ($listing === null) {
                return Api::fail('Listing not found in your store.', 404);
            }
            if ($expectedStock !== null && (int) $listing->stock !== (int) $expectedStock) {
                return Api::fail('Available stock changed. Refresh the listing before editing its quantity.', 409);
            }

            if ($input !== []) {
                $query->update([...$input, 'updated_at' => Api::now()]);
                Api::audit($actor, 'marketplace.listing_updated', 'marketplace_listing', $id);
            }

            return Api::ok('Listing saved.', $this->listingData($this->listingQuery()->where('l.id', $id)->first()));
        }, 3);
    }

    public function myOrders(Request $request): JsonResponse
    {
        $orders = $this->orderQuery()->where('o.buyer_id', $this->privateActor($request)['id'])
            ->orderByDesc('o.created_at')->orderByDesc('o.id')->get()->map($this->orderData(...));

        return Api::ok('Store pickup requests retrieved.', $orders)->header('Cache-Control', 'private, no-store');
    }

    public function createOrder(Request $request): JsonResponse
    {
        $actor = $this->privateActor($request);
        $input = $request->validate([
            'listing_id' => ['required', 'ulid'],
            'quantity' => ['required', 'integer', 'min:1', 'max:1000000'],
            'expected_unit_price' => ['sometimes', 'numeric', 'decimal:0,2', 'min:0.01', 'max:10000000'],
            'request_id' => ['sometimes', 'uuid'],
        ]);
        $quantity = (int) $input['quantity'];
        $expectedPrice = isset($input['expected_unit_price']) ? $this->cents($input['expected_unit_price']) : null;
        $requestId = $input['request_id'] ?? null;

        return DB::transaction(function () use ($actor, $input, $quantity, $expectedPrice, $requestId): JsonResponse {
            $listing = DB::table('marketplace_listings')->where('id', $input['listing_id'])->lockForUpdate()->first();
            if ($listing === null) {
                return Api::fail('Listing is unavailable.', 404);
            }

            if ($requestId !== null) {
                $prior = $this->orderQuery()->where('o.buyer_id', $actor['id'])->where('o.request_id', $requestId)->first();
                if ($prior !== null) {
                    return $this->replayOrder($prior, $listing->id, $quantity, $expectedPrice);
                }
            }

            $owner = DB::table('marketplace_stores as s')
                ->join('users as u', 'u.id', '=', 's.owner_id')
                ->where('s.id', $listing->store_id)
                ->where('u.account_status', 'active')
                ->whereNull('u.deleted_at')
                ->value('s.owner_id');
            if ($owner === null || !$this->active($listing)) {
                return Api::fail('Listing is unavailable.', 404);
            }
            if ($owner === $actor['id']) {
                return Api::fail('You cannot request pickup from your own store.', 422);
            }
            if ($expectedPrice !== null && $expectedPrice !== (int) $listing->price_cents) {
                return Api::fail('The seller changed the price. Review the updated listing before requesting pickup.', 409);
            }
            if ($quantity > (int) $listing->stock) {
                return Api::fail('The requested quantity is no longer available.', 409);
            }

            $id = (string) Str::ulid();
            $now = Api::now();
            $inserted = DB::table('marketplace_orders')->insertOrIgnore([
                'id' => $id,
                'store_id' => $listing->store_id,
                'listing_id' => $listing->id,
                'buyer_id' => $actor['id'],
                'buyer_name' => $actor['name'],
                'product_name' => $listing->name,
                'unit_name' => $listing->unit_name,
                'unit_price_cents' => $listing->price_cents,
                'quantity' => $quantity,
                'status' => 'pending',
                'request_id' => $requestId,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
            if ($inserted === 0) {
                $prior = $requestId === null ? null : $this->orderQuery()
                    ->where('o.buyer_id', $actor['id'])->where('o.request_id', $requestId)->first();

                return $prior === null
                    ? Api::fail('This pickup request could not be created. Try again.', 409)
                    : $this->replayOrder($prior, $listing->id, $quantity, $expectedPrice);
            }

            Api::audit($actor, 'marketplace.order_requested', 'marketplace_order', $id);

            return Api::ok('Pickup requested. Wait for the store to accept it.', $this->orderData($this->orderQuery()->where('o.id', $id)->first()), null, 201);
        }, 3);
    }

    public function updateOrder(Request $request, string $id): JsonResponse
    {
        $actor = $this->privateActor($request);
        $input = $request->validate(['status' => ['required', 'in:accepted,declined,completed,cancelled']]);
        $storeId = $this->ownedStore($actor['id'])?->id;
        $status = $input['status'];

        return DB::transaction(function () use ($id, $actor, $storeId, $status): JsonResponse {
            $order = DB::table('marketplace_orders')->where('id', $id)
                ->where(static function (Builder $scope) use ($actor, $storeId): void {
                    $scope->where('buyer_id', $actor['id']);
                    if ($storeId !== null) {
                        $scope->orWhere('store_id', $storeId);
                    }
                })->lockForUpdate()->first();
            if ($order === null) {
                return Api::fail('Pickup request not found.', 404);
            }

            $isBuyer = $order->buyer_id === $actor['id'];
            if ($isBuyer !== ($status === 'cancelled')) {
                return Api::fail('You cannot make this change to the pickup request.', 403);
            }
            if ($order->status === $status) {
                return Api::ok('Pickup request already updated.', $this->orderData($this->orderQuery()->where('o.id', $id)->first()));
            }

            $allowed = match ($order->status) {
                'pending' => ['accepted', 'declined', 'cancelled'],
                'accepted' => ['declined', 'completed', 'cancelled'],
                default => [],
            };
            if (!in_array($status, $allowed, true)) {
                return Api::fail('This pickup request cannot move to that status.', 409);
            }

            $now = Api::now();
            $listing = DB::table('marketplace_listings')->where('id', $order->listing_id)->where('store_id', $order->store_id);
            if ($status === 'accepted') {
                $changed = $listing->where('active', true)->where('stock', '>=', $order->quantity)
                    ->decrement('stock', $order->quantity, ['updated_at' => $now]);
                if ($changed === 0) {
                    return Api::fail('There is not enough active stock to accept this pickup request.', 409);
                }
            } elseif ($order->status === 'accepted' && in_array($status, ['declined', 'cancelled'], true)) {
                $listing->increment('stock', $order->quantity, ['updated_at' => $now]);
            }

            DB::table('marketplace_orders')->where('id', $id)->update(['status' => $status, 'updated_at' => $now]);
            Api::audit($actor, 'marketplace.order_updated', 'marketplace_order', $id, ['from' => $order->status, 'to' => $status]);

            return Api::ok('Pickup request updated.', $this->orderData($this->orderQuery()->where('o.id', $id)->first()));
        }, 3);
    }

    private function replayOrder(object $order, string $listingId, int $quantity, ?int $expectedPrice): JsonResponse
    {
        if ($order->listing_id !== $listingId || (int) $order->quantity !== $quantity
            || ($expectedPrice !== null && (int) $order->unit_price_cents !== $expectedPrice)) {
            return Api::fail('This request ID was already used with different pickup details.', 409);
        }

        return Api::ok('Pickup request already received.', $this->orderData($order));
    }

    private function privateActor(Request $request): array
    {
        abort_if($request->attributes->has('argivit.impersonator'), 403, 'Exit impersonation before opening private marketplace activity.');

        return Api::actor($request);
    }

    private function ownedStore(string $ownerId): ?object
    {
        return DB::table('marketplace_stores')->where('owner_id', $ownerId)->first();
    }

    private function listingQuery(): Builder
    {
        return DB::table('marketplace_listings as l')
            ->join('marketplace_stores as s', 's.id', '=', 'l.store_id')
            ->select(
                'l.*', 's.name as store_name', 's.description as store_description', 's.address as store_address',
                's.contact as store_contact', 's.latitude as store_latitude', 's.longitude as store_longitude',
            );
    }

    private function orderQuery(): Builder
    {
        return DB::table('marketplace_orders as o')
            ->join('marketplace_stores as s', 's.id', '=', 'o.store_id')
            ->select(
                'o.*', 's.name as store_name', 's.address as store_address', 's.contact as store_contact',
                's.latitude as store_latitude', 's.longitude as store_longitude',
            );
    }

    private function storeData(object $store): array
    {
        return [
            'id' => $store->id,
            'name' => $store->name,
            'description' => $store->description,
            'address' => $store->address,
            'latitude' => $store->latitude === null ? null : (float) $store->latitude,
            'longitude' => $store->longitude === null ? null : (float) $store->longitude,
            'contact' => $store->contact,
        ];
    }

    private function listingData(object $row): array
    {
        return [
            'id' => $row->id,
            'store_id' => $row->store_id,
            'store_name' => $row->store_name,
            'store_description' => $row->store_description,
            'store_address' => $row->store_address,
            'store_latitude' => $row->store_latitude === null ? null : (float) $row->store_latitude,
            'store_longitude' => $row->store_longitude === null ? null : (float) $row->store_longitude,
            'store_contact' => $row->store_contact,
            'name' => $row->name,
            'description' => $row->description,
            'unit_name' => $row->unit_name,
            'price' => (int) $row->price_cents / 100,
            'stock' => (int) $row->stock,
            'active' => $this->active($row),
        ];
    }

    private function orderData(object $row): array
    {
        return [
            'id' => $row->id,
            'listing_id' => $row->listing_id,
            'store_id' => $row->store_id,
            'store_name' => $row->store_name,
            'store_address' => $row->store_address,
            'store_latitude' => $row->store_latitude === null ? null : (float) $row->store_latitude,
            'store_longitude' => $row->store_longitude === null ? null : (float) $row->store_longitude,
            'store_contact' => $row->store_contact,
            'product_name' => $row->product_name,
            'unit_name' => $row->unit_name,
            'unit_price' => (int) $row->unit_price_cents / 100,
            'quantity' => (int) $row->quantity,
            'total' => ((int) $row->unit_price_cents * (int) $row->quantity) / 100,
            'status' => $row->status,
            'created_at' => $row->created_at,
            'buyer_name' => $row->buyer_name,
        ];
    }

    private function storeInput(Request $request, bool $partial = false): array
    {
        $required = $partial ? ['sometimes', 'required'] : ['required'];
        $input = $request->validate([
            'name' => [...$required, 'string', 'min:2', 'max:120'],
            'description' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'address' => [...$required, 'string', 'min:3', 'max:500'],
            'contact' => ['sometimes', 'nullable', 'string', 'max:160'],
            'latitude' => ['sometimes', 'nullable', 'numeric', 'between:-90,90'],
            'longitude' => ['sometimes', 'nullable', 'numeric', 'between:-180,180'],
        ]);
        $latitudeProvided = array_key_exists('latitude', $input);
        $longitudeProvided = array_key_exists('longitude', $input);
        if ($latitudeProvided || $longitudeProvided) {
            $latitude = $input['latitude'] ?? null;
            $longitude = $input['longitude'] ?? null;
            if (!$latitudeProvided || !$longitudeProvided || blank($latitude) !== blank($longitude)) {
                throw ValidationException::withMessages(['latitude' => ['Enter both coordinates or clear both to remove the pickup pin.']]);
            }
            $input['latitude'] = blank($latitude) ? null : $latitude;
            $input['longitude'] = blank($longitude) ? null : $longitude;
        }
        if (isset($input['name'])) {
            $name = mb_strtolower(trim(preg_replace('/\s+/u', ' ', $input['name']) ?? $input['name']));
            if (in_array($name, ['argivit store', 'agrivit store'], true)) {
                throw ValidationException::withMessages(['name' => ['Use your own business name. This name is reserved for the cooperative shop.']]);
            }
        }
        if (array_key_exists('description', $input)) {
            $input['description'] ??= '';
        }
        if (array_key_exists('contact', $input) && $input['contact'] === '') {
            $input['contact'] = null;
        }

        return $input;
    }

    private function listingInput(Request $request, bool $partial = false): array
    {
        $required = $partial ? ['sometimes', 'required'] : ['required'];
        $rules = [
            'name' => [...$required, 'string', 'min:2', 'max:150'],
            'description' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'unit_name' => [...$required, 'string', 'max:50'],
            'price' => [...$required, 'numeric', 'decimal:0,2', 'min:0.01', 'max:10000000'],
            'stock' => [...$required, 'integer', 'min:0', 'max:1000000'],
            'active' => ['sometimes', 'required', 'boolean'],
        ];
        if ($partial) {
            $rules['expected_stock'] = ['required_with:stock', 'integer', 'min:0'];
        }
        $input = $request->validate($rules);
        if (array_key_exists('description', $input)) {
            $input['description'] ??= '';
        }
        if (array_key_exists('price', $input)) {
            $input['price_cents'] = $this->cents($input['price']);
            unset($input['price']);
        }
        if (array_key_exists('active', $input)) {
            $input['active'] = (bool) $input['active'];
        }

        return $input;
    }

    private function cents(string|int|float $value): int
    {
        return (int) round((float) $value * 100);
    }

    private function active(object $row): bool
    {
        return in_array($row->active, [true, 1, '1', 't', 'true'], true);
    }
}
