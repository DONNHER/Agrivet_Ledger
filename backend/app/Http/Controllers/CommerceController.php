<?php

namespace App\Http\Controllers;

use App\Support\Api;
use App\Support\BranchStaff;
use App\Support\Catalog;
use App\Support\LegacyPassword;
use App\Support\Membership;
use App\Support\NotificationInbox;
use App\Support\Sales;
use App\Support\Sql;
use Carbon\CarbonImmutable;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;

final class CommerceController
{
    private const ORDER_SELECT = "
        SELECT o.*, sp.first_name || ' ' || sp.last_name AS shareholder_name, sp.membership_number
        FROM orders o JOIN shareholder_profiles sp ON sp.id = o.shareholder_id
    ";

    private const CART_RULES = [
        'items' => 'required|array|list|min:1',
        'items.*.product_id' => 'required|string',
        'items.*.unit_id' => 'required|string',
        'items.*.quantity' => 'required|numeric|gt:0',
    ];

    private const TENDER_RULES = [
        'terminal_id' => 'sometimes|required|string',
        'payment_method' => Sales::PAYMENT_RULE,
    ];

    public function catalog(Request $request): JsonResponse
    {
        $category = trim(is_string($request->query('category')) ? $request->query('category') : '');
        $search = trim(is_string($request->query('q')) ? $request->query('q') : '');
        $page = max(1, $request->integer('page', 1));
        $perPage = Api::resolveLimit($request, 12, 50);
        $pagination = Api::hasPagination($request);

        $conditions = ["p.status = 'active'"];
        $bindings = [];
        if ($category !== '' && strtolower($category) !== 'all') {
            $conditions[] = 'c.name = ?';
            $bindings[] = $category;
        }
        if ($search !== '') {
            $conditions[] = '(lower(p.name) LIKE lower(?) OR lower(p.sku) LIKE lower(?) OR p.barcode = ? OR lower(c.name) LIKE lower(?) OR lower(p.description) LIKE lower(?))';
            array_push($bindings, "%{$search}%", "{$search}%", $search, "%{$search}%", "%{$search}%");
        }

        $where = implode(' AND ', $conditions);
        $total = (int) Sql::one("SELECT COUNT(*) AS total FROM products p JOIN categories c ON c.id = p.category_id WHERE {$where}", $bindings)['total'];
        $categories = array_column(Sql::all("
            SELECT DISTINCT c.name FROM products p JOIN categories c ON c.id = p.category_id
            WHERE p.status = 'active' ORDER BY c.name
        "), 'name');
        $sort = $request->query('sort');
        $price = '(SELECT u.selling_price FROM product_units u WHERE u.product_id = p.id
            ORDER BY u.is_default DESC, u.conversion_factor DESC, u.id ASC LIMIT 1)';
        $order = match ($sort) {
            'newest', '-created_at' => 'p.created_at DESC, ',
            'oldest', 'created_at' => 'p.created_at ASC, ',
            'price_asc', 'price' => "$price ASC NULLS LAST, ",
            'price_desc', '-price' => "$price DESC NULLS LAST, ",
            '-name' => 'p.name DESC, ',
            default => '',
        };
        $query = Catalog::SELECT_WITH_STOCK." WHERE {$where} ORDER BY {$order}p.name, p.id";
        $offset = $pagination ? ($page - 1) * $perPage : 0;
        if ($pagination) {
            $query .= ' LIMIT ? OFFSET ?';
            array_push($bindings, $perPage, $offset);
        }
        $rows = Sql::all($query, $bindings);

        return Api::ok('Storefront catalog retrieved.', Catalog::hydrate($rows), [
            'page' => $pagination ? $page : 1,
            'limit' => $pagination ? $perPage : max(1, $total),
            'per_page' => $pagination ? $perPage : max(1, $total),
            'total' => $total,
            'total_pages' => $pagination ? max(1, (int) ceil($total / $perPage)) : 1,
            'has_more' => $pagination && $offset + count($rows) < $total,
            'categories' => $categories,
        ]);
    }

    public function createOrder(Request $request): JsonResponse
    {
        $actor = Api::actor($request);
        $shareholder = Sql::one('SELECT id FROM shareholder_profiles WHERE user_id = ?', [$actor['id']]);
        if ($shareholder === null && $actor['role'] === 'shareholder') {
            $shareholder = Membership::ensureForShareholder($actor);
        }
        if ($shareholder === null) {
            return Api::fail('Only shareholder accounts can place online pre-orders.', 403);
        }

        $data = $request->validate(self::CART_RULES + [
            'notes' => 'nullable|string',
            'status' => 'sometimes|required|in:draft,confirmed',
        ], ['items.required' => 'Cart cannot be empty.', 'items.min' => 'Cart cannot be empty.']);

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($data, $actor, $shareholder): JsonResponse {
            $items = $this->resolveCart($data['items'], true);
            $this->checkStock($items, 'Insufficient warehouse stock for');
            $id = 'ord-'.bin2hex(random_bytes(8));
            $number = 'ORD-'.gmdate('Y').'-'.strtoupper(substr($id, 4));
            $token = 'ARG-ORD-'.strtoupper(bin2hex(random_bytes(5)));
            $expires = $this->expiry();
            $status = $data['status'] ?? 'confirmed';
            DB::table('orders')->insert([
                'id' => $id,
                'order_number' => $number,
                'shareholder_id' => $shareholder['id'],
                'status' => $status,
                'total' => round(array_sum(array_column($items, 'line_total')), 2),
                'token_code' => $token,
                'token_expires_at' => $expires,
                'notes' => $data['notes'] ?? null,
                'created_at' => Api::now(),
            ]);
            $this->storeToken($id, $token, $expires);
            foreach ($items as $item) {
                unset($item['quantity_base']);
                DB::table('order_items')->insert([
                    'id' => Api::id('oi'),
                    'order_id' => $id,
                ] + $item);
            }
            Api::audit($actor, 'order.created', 'order', $id, [
                'order_number' => $number,
                'token_code' => $token,
                'status' => $status,
            ]);
            $message = $status === 'confirmed'
                ? "Pre-order {$number} confirmed. Present token {$token} at POS."
                : "Draft pre-order {$number} saved.";

            return Api::ok($message, $this->withOrderItems(Sql::one('SELECT * FROM orders WHERE id = ?', [$id])), null, 201);
        }, 3);
    }

    public function myOrders(Request $request): JsonResponse
    {
        $actor = Api::actor($request);
        $shareholder = Sql::one('SELECT id FROM shareholder_profiles WHERE user_id = ?', [$actor['id']]);
        if ($shareholder === null) {
            return Api::ok('No shareholder orders.', [], Api::paginationMeta(1, 10, 0, 0));
        }
        $status = trim((string) $request->query('status', ''));
        $clauses = ['shareholder_id = ?'];
        $bindings = [$shareholder['id']];
        if (in_array($status, ['confirmed', 'fulfilled', 'cancelled', 'pending'], true)) {
            $clauses[] = 'status = ?';
            $bindings[] = $status;
        }
        $where = ' WHERE '.implode(' AND ', $clauses);
        $hasPagination = Api::hasPagination($request);
        $orderBy = Api::resolveOrderBy($request, [
            'created_at' => 'created_at',
            'total' => 'total',
            'status' => 'status',
        ], 'created_at DESC');
        if (!$hasPagination) {
            $orders = Sql::all('SELECT * FROM orders'.$where.' ORDER BY '.$orderBy, $bindings);

            return Api::ok('Shareholder orders retrieved.', array_map([$this, 'withOrderItems'], $orders));
        }

        $total = (int) (Sql::one('SELECT COUNT(*) AS count FROM orders'.$where, $bindings)['count'] ?? 0);
        $perPage = Api::resolveLimit($request, 10, 50);
        $page = max(1, (int) $request->query('page', 1));
        $offset = ($page - 1) * $perPage;
        $orders = Sql::all('SELECT * FROM orders'.$where.' ORDER BY '.$orderBy.' LIMIT ? OFFSET ?', [...$bindings, $perPage, $offset]);

        return Api::ok('Shareholder orders retrieved.', array_map([$this, 'withOrderItems'], $orders), Api::paginationMeta($page, $perPage, $total, count($orders)));
    }

    public function orders(Request $request): JsonResponse
    {
        $status = trim((string) $request->query('status', ''));
        $clauses = [];
        $bindings = [];
        if (in_array($status, ['confirmed', 'fulfilled', 'cancelled', 'pending'], true)) {
            $clauses[] = 'o.status = ?';
            $bindings[] = $status;
        }
        $q = trim((string) $request->query('q', ''));
        if ($q !== '') {
            $like = '%'.mb_strtolower($q).'%';
            $clauses[] = '(lower(o.order_number) LIKE ? OR lower(o.token_code) LIKE ? OR lower(sp.full_name) LIKE ?)';
            array_push($bindings, $like, $like, $like);
        }
        $where = $clauses === [] ? '' : ' WHERE '.implode(' AND ', $clauses);
        $hasPagination = Api::hasPagination($request);
        $orderBy = Api::resolveOrderBy($request, [
            'created_at' => 'o.created_at',
            'total' => 'o.total',
            'status' => 'o.status',
        ], 'o.created_at DESC');
        if (!$hasPagination) {
            $orders = Sql::all(self::ORDER_SELECT.$where.' ORDER BY '.$orderBy, $bindings);

            return Api::ok('All cooperative pre-orders retrieved.', array_map([$this, 'withOrderItems'], $orders));
        }

        $total = (int) (Sql::one('SELECT COUNT(*) AS count FROM orders o JOIN shareholder_profiles sp ON sp.id = o.shareholder_id'.$where, $bindings)['count'] ?? 0);
        $perPage = Api::resolveLimit($request, 10, 50);
        $page = max(1, (int) $request->query('page', 1));
        $offset = ($page - 1) * $perPage;
        $orders = Sql::all(self::ORDER_SELECT.$where.' ORDER BY '.$orderBy.' LIMIT ? OFFSET ?', [...$bindings, $perPage, $offset]);

        return Api::ok('All cooperative pre-orders retrieved.', array_map([$this, 'withOrderItems'], $orders), Api::paginationMeta($page, $perPage, $total, count($orders)));
    }

    public function patchOrderStatus(Request $request, string $id): JsonResponse
    {
        $input = $request->validate(['status' => 'required|in:confirmed,cancelled']);

        return $input['status'] === 'confirmed'
            ? $this->confirmOrder($request, $id)
            : $this->cancelOrder($request, $id);
    }

    public function showOrder(Request $request, string $id): JsonResponse
    {
        $order = $this->authorizedOrder($request, $id, 'view', ['admin', 'manager', 'cashier']);

        return Api::ok('Order retrieved successfully.', $this->withOrderItems($order));
    }

    public function confirmOrder(Request $request, string $id): JsonResponse
    {
        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($request, $id): JsonResponse {
            $order = $this->authorizedOrder($request, $id, 'confirm', ['admin', 'manager']);
            if (in_array($order['status'], ['fulfilled', 'cancelled'], true)) {
                return Api::fail("Order in status '{$order['status']}' cannot be confirmed.", 409);
            }

            $this->checkStock($this->orderSaleItems($id), 'Insufficient warehouse stock for');
            $expires = $this->expiry();
            Sql::run("UPDATE orders SET status = 'confirmed', token_expires_at = ? WHERE id = ?", [$expires, $id]);
            $this->storeToken($id, $order['token_code'], $expires);
            Api::audit(Api::actor($request), 'order.confirmed', 'order', $id, ['token_code' => $order['token_code']]);

            return Api::ok("Order {$order['order_number']} confirmed with token {$order['token_code']}.", [
                'id' => $id,
                'status' => 'confirmed',
                'token_code' => $order['token_code'],
                'token_expires_at' => $expires,
            ]);
        }, 3);
    }

    public function cancelOrder(Request $request, string $id): JsonResponse
    {
        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($request, $id): JsonResponse {
            $order = $this->authorizedOrder($request, $id, 'cancel', ['admin', 'manager']);
            if ($order['status'] === 'fulfilled') {
                return Api::fail('Fulfilled orders cannot be cancelled.', 400);
            }

            Sql::run("UPDATE orders SET status = 'cancelled' WHERE id = ?", [$id]);
            Api::audit(Api::actor($request), 'order.cancelled', 'order', $id);

            return Api::ok('Pre-order cancelled.', ['id' => $id, 'status' => 'cancelled']);
        }, 3);
    }

    public function scanOrder(Request $request, string $token): JsonResponse
    {
        if ((Api::actor($request)['location_id'] ?? Catalog::MAIN_LOCATION) !== Catalog::MAIN_LOCATION) {
            return Api::fail('This pre-order pickup is handled at Main Branch.', 403);
        }
        $token = strtoupper(trim($token));
        $order = Sql::one(self::ORDER_SELECT.' WHERE upper(o.token_code) = ? OR upper(o.order_number) = ?', [$token, $token]);
        if ($order === null) {
            return Api::fail('No pre-order matches that token or order number.', 404);
        }
        if ($order['status'] === 'fulfilled' || $order['token_used_at']) {
            return Api::fail('This pre-order token has already been fulfilled.', 409);
        }
        if ($order['status'] === 'cancelled') {
            return Api::fail('This pre-order was cancelled.', 400);
        }

        if ($order['status'] !== 'confirmed') {
            return Api::fail('Confirm this pre-order before pickup.', 409);
        }

        return Api::ok('Pre-order retrieved for POS fulfillment.', $this->withOrderItems($order))
            ->header('Cache-Control', 'no-store');
    }

    public function fulfillOrder(Request $request, string $id): JsonResponse
    {
        $validator = Validator::make($request->all(), array_replace(self::CART_RULES, self::TENDER_RULES, [
            'items' => 'sometimes|array|list|max:200',
            'client_sale_id' => 'sometimes|required|uuid',
        ]));
        if ($validator->fails()) {
            return Api::fail('Invalid fulfillment payload.', 422);
        }
        $data = $validator->validated();
        $actor = Api::actor($request);
        $terminal = BranchStaff::terminalForSale($actor, $data['terminal_id'] ?? null);
        if (BranchStaff::locationForTerminal($terminal) !== Catalog::MAIN_LOCATION) {
            return Api::fail('This pre-order pickup is handled at Main Branch.', 403);
        }
        $saleId = Sales::saleId($data['client_sale_id'] ?? null);

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($id, $data, $actor, $terminal, $saleId): JsonResponse {
            if (isset($data['client_sale_id'])) {
                $existing = Sql::one('SELECT * FROM sales WHERE id = ?', [$saleId]);
                if ($existing !== null) {
                    if ($existing['order_id'] !== $id || $existing['cashier_id'] !== $actor['id'] || $existing['terminal_id'] !== $terminal) {
                        return Api::fail('This sale reference already belongs to another transaction.', 409);
                    }

                    return Api::ok('This pre-order sale was already recorded.', Sales::withItems($existing));
                }
            }
            $order = Sql::one('SELECT * FROM orders WHERE id = ?', [$id]);
            if ($order === null) {
                return Api::fail('Pre-order not found.', 404);
            }
            if ($order['status'] !== 'confirmed' || $order['token_used_at']) {
                return Api::fail('Order cannot be fulfilled in its current state.', 409);
            }

            $items = array_merge($this->orderSaleItems($id), $this->resolveCart($data['items'] ?? [], false));
            $this->checkStock($items, 'Insufficient stock for');
            $now = Api::now();
            $number = Sales::saleNumber($saleId);
            $sale = Sales::record([
                'id' => $saleId,
                'sale_number' => $number,
                'cashier_id' => $actor['id'],
                'terminal_id' => $terminal,
                'order_id' => $id,
                'shareholder_id' => $order['shareholder_id'],
                'total' => round(array_sum(array_column($items, 'line_total')), 2),
                'payment_method' => $data['payment_method'] ?? 'cash',
                'status' => 'completed',
                'source' => 'preorder_fulfillment',
                'created_at' => $now,
            ], $items, 'order_fulfillment', $now, orderNumber: $order['order_number']);
            Sql::run("UPDATE orders SET status = 'fulfilled', token_used_at = ? WHERE id = ?", [$now, $id]);
            Sql::run('UPDATE order_tokens SET used_at = ? WHERE order_id = ?', [$now, $id]);
            Api::audit($actor, 'pos.order_fulfilled', 'sale', $saleId, [
                'order_number' => $order['order_number'],
                'sale_number' => $number,
            ]);

            return Api::ok("Pre-order fulfilled as POS sale {$number}.", $sale, null, 201);
        }, 3);
    }

    public function checkout(Request $request): JsonResponse
    {
        $data = $request->validate(self::CART_RULES + self::TENDER_RULES + [
            'client_sale_id' => 'sometimes|required|uuid',
            'shareholder_id' => 'nullable|string',
        ], ['items.required' => 'POS cart cannot be empty.', 'items.min' => 'POS cart cannot be empty.']);
        $actor = Api::actor($request);
        $terminal = BranchStaff::terminalForSale($actor, $data['terminal_id'] ?? null);
        $location = BranchStaff::locationForTerminal($terminal);
        $saleId = Sales::saleId($data['client_sale_id'] ?? null);

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($data, $actor, $terminal, $saleId, $location): JsonResponse {
            if (isset($data['client_sale_id'])) {
                $existing = Sql::one('SELECT * FROM sales WHERE id = ?', [$saleId]);
                if ($existing !== null) {
                    if ($existing['cashier_id'] !== $actor['id'] || $existing['terminal_id'] !== $terminal) {
                        return Api::fail('This sale reference already belongs to another register session.', 409);
                    }

                    return Api::ok('This sale was already recorded.', Sales::withItems($existing));
                }
            }
            if (!empty($data['shareholder_id'])
                && Sql::one('SELECT id FROM shareholder_profiles WHERE id = ?', [$data['shareholder_id']]) === null) {
                return Api::fail('Shareholder not found.', 404);
            }
            $items = $this->resolveCart($data['items'], false, $location);
            $this->checkStock($items, 'Insufficient stock for', $location);
            $now = Api::now();
            $number = Sales::saleNumber($saleId);
            $total = round(array_sum(array_column($items, 'line_total')), 2);
            $sale = Sales::record([
                'id' => $saleId,
                'sale_number' => $number,
                'cashier_id' => $actor['id'],
                'terminal_id' => $terminal,
                'shareholder_id' => $data['shareholder_id'] ?? null,
                'total' => $total,
                'payment_method' => $data['payment_method'] ?? 'cash',
                'status' => 'completed',
                'source' => 'online_pos',
                'created_at' => $now,
            ], $items, 'pos_sale', $now);
            Api::audit($actor, 'pos.sale_completed', 'sale', $saleId, ['sale_number' => $number, 'total' => $total]);

            return Api::ok("Sale {$number} completed.", $sale, null, 201);
        }, 3);
    }

    public function sales(Request $request): JsonResponse
    {
        [$scope, $bindings] = $this->registerSaleScope($request);
        $clauses = [$scope];
        $status = trim((string) $request->query('status', ''));
        if (in_array($status, ['completed', 'partially_returned', 'returned'], true)) {
            $clauses[] = 's.status = ?';
            $bindings[] = $status;
        }
        $paymentMethod = trim((string) $request->query('payment_method', ''));
        if (in_array($paymentMethod, ['cash', 'gcash', 'bank_transfer'], true)) {
            $clauses[] = 's.payment_method = ?';
            $bindings[] = $paymentMethod;
        }
        $q = trim((string) $request->query('q', ''));
        if ($q !== '') {
            $like = '%'.mb_strtolower($q).'%';
            $clauses[] = '(lower(s.sale_number) LIKE ? OR lower(u.name) LIKE ? OR EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id AND (lower(si.product_name) LIKE ? OR lower(si.sku) LIKE ?)))';
            array_push($bindings, $like, $like, $like, $like);
        }
        $where = $clauses === [] ? '' : ' WHERE '.implode(' AND ', $clauses);

        $hasPagination = Api::hasPagination($request);
        $orderBy = Api::resolveOrderBy($request, [
            'created_at' => 's.created_at',
            'total' => 's.total',
            'status' => 's.status',
            'sale_number' => 's.sale_number',
        ], 's.created_at DESC, s.id DESC');
        $columns = $request->attributes->has('argivit.register_terminal')
            ? 's.id, s.sale_number, s.terminal_id, s.cashier_id, s.total, s.payment_method, s.status, s.source, s.created_at'
            : 's.*';
        $base = "SELECT {$columns}, u.name AS cashier_name FROM sales s JOIN users u ON u.id = s.cashier_id{$where} ORDER BY {$orderBy}";
        if (!$hasPagination) {
            $sales = Sql::all($base.' LIMIT 40', $bindings);

            return Api::ok('Sales retrieved.', array_map([Sales::class, 'withItems'], $sales))
                ->header('Cache-Control', 'private, no-store');
        }

        $total = (int) (Sql::one("SELECT COUNT(*) AS count FROM sales s JOIN users u ON u.id = s.cashier_id{$where}", $bindings)['count'] ?? 0);
        $perPage = Api::resolveLimit($request, 10, 100);
        $page = max(1, (int) $request->query('page', 1));
        $offset = ($page - 1) * $perPage;
        $sales = Sql::all($base.' LIMIT ? OFFSET ?', [...$bindings, $perPage, $offset]);

        $summary = $request->attributes->has('argivit.register_terminal') ? [] : ['summary' => $this->salesLedgerSummary()];

        return Api::ok(
            'Sales retrieved.',
            array_map([Sales::class, 'withItems'], $sales),
            Api::paginationMeta($page, $perPage, $total, count($sales), $summary)
        )->header('Cache-Control', 'private, no-store');
    }

    public function returns(Request $request): JsonResponse
    {
        [$scope, $bindings] = $this->registerSaleScope($request);
        $clauses = [$scope];
        $q = trim((string) $request->query('q', ''));
        if ($q !== '') {
            $like = '%'.mb_strtolower($q).'%';
            $clauses[] = '(lower(r.id) LIKE ? OR lower(s.sale_number) LIKE ? OR lower(r.reason) LIKE ? OR lower(u.name) LIKE ?)';
            array_push($bindings, $like, $like, $like, $like);
        }
        $where = $clauses === [] ? '' : ' WHERE '.implode(' AND ', $clauses);
        $orderBy = Api::resolveOrderBy($request, [
            'created_at' => 'r.created_at',
            'total' => 'r.total',
        ], 'r.created_at DESC, r.id DESC');
        $base = <<<SQL
            SELECT r.*, s.sale_number, s.payment_method, s.status AS sale_status, u.name AS processed_by_name
            FROM returns r
            JOIN sales s ON s.id = r.sale_id
            JOIN users u ON u.id = r.processed_by
            {$where}
            ORDER BY {$orderBy}
            SQL;

        $total = (int) (Sql::one("SELECT COUNT(*) AS count FROM returns r JOIN sales s ON s.id = r.sale_id JOIN users u ON u.id = r.processed_by{$where}", $bindings)['count'] ?? 0);
        $perPage = Api::resolveLimit($request, 10, 100);
        $page = max(1, (int) $request->query('page', 1));
        $offset = ($page - 1) * $perPage;
        $rows = Sql::all($base.' LIMIT ? OFFSET ?', [...$bindings, $perPage, $offset]);

        foreach ($rows as &$ret) {
            $items = Sql::all(<<<'SQL'
                SELECT ri.id, ri.sale_item_id, ri.quantity, ri.refund_amount,
                       si.product_id, si.product_name, si.sku, si.unit_name, si.conversion_factor,
                       COALESCE(p.base_unit, 'kg') AS base_unit
                FROM return_items ri
                JOIN sale_items si ON si.id = ri.sale_item_id
                LEFT JOIN products p ON p.id = si.product_id
                WHERE ri.return_id = ?
                ORDER BY ri.id ASC
                SQL, [$ret['id']]);
            $baseRestored = 0.0;
            foreach ($items as &$item) {
                $qtyBase = round((float) $item['quantity'] * (float) $item['conversion_factor'], 4);
                $item['quantity'] = (float) $item['quantity'];
                $item['refund_amount'] = round((float) $item['refund_amount'], 2);
                $item['conversion_factor'] = (float) $item['conversion_factor'];
                $item['quantity_base'] = $qtyBase;
                $baseRestored = round($baseRestored + $qtyBase, 4);
            }
            $ret['total'] = round((float) $ret['total'], 2);
            $ret['total_base_restored'] = $baseRestored;
            $ret['items'] = $items;
        }

        $summary = $request->attributes->has('argivit.register_terminal') ? [] : ['summary' => $this->salesLedgerSummary()];

        return Api::ok(
            'POS returns ledger retrieved.',
            $rows,
            Api::paginationMeta($page, $perPage, $total, count($rows), $summary)
        )->header('Cache-Control', 'private, no-store');
    }

    public function createReturnApproval(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'sale_id' => 'required|string',
            'reason' => 'required|string|min:3|max:500',
            'items' => 'required|array|list|min:1',
            'items.*.sale_item_id' => 'required|string',
            'items.*.quantity' => 'required|numeric|gt:0',
        ]);
        if ($validator->fails()) {
            return Api::fail('Invalid return approval request.', 422, $validator->errors()->toArray());
        }
        $data = $validator->validated();
        $actor = Api::actor($request);

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($request, $data, $actor): JsonResponse {
            $sale = $this->returnableSale($request, $data['sale_id']);
            if ($sale === null) {
                return Api::fail('Original sale not found.', 404);
            }
            if ($sale['status'] === 'returned') {
                return Api::fail('This sale has already been fully returned.', 409);
            }

            $lines = $this->validateReturnLines($sale['id'], $data['items']);
            if ($lines instanceof JsonResponse) {
                return $lines;
            }

            $total = round(array_sum(array_column($lines, 'refund_amount')), 2);
            $totalBaseRestored = round(array_sum(array_column($lines, 'quantity_base')), 4);
            $nowUtc = CarbonImmutable::now('UTC');
            $now = $nowUtc->format('Y-m-d\TH:i:s.v\Z');
            $expiresAt = $nowUtc->addMinutes(5)->format('Y-m-d\TH:i:s.v\Z');
            $approvalId = Api::id('rap');
            $reason = trim($data['reason']);

            // Cancel older pending requests from the same requester on the same sale
            DB::table('return_approval_requests')
                ->where('sale_id', $sale['id'])
                ->where('requested_by', $actor['id'])
                ->where('status', 'pending')
                ->update(['status' => 'cancelled', 'decided_at' => $now]);

            DB::table('return_approval_requests')->insert([
                'id' => $approvalId,
                'sale_id' => $sale['id'],
                'sale_number' => $sale['sale_number'],
                'requested_by' => $actor['id'],
                'requested_by_name' => $actor['name'],
                'reason' => $reason,
                'items_json' => json_encode($lines, JSON_THROW_ON_ERROR),
                'refund_total' => $total,
                'total_base_restored' => $totalBaseRestored,
                'status' => 'pending',
                'expires_at' => $expiresAt,
                'created_at' => $now,
            ]);

            $formatted = number_format($total, 2);
            NotificationInbox::operators(
                ['admin'],
                'return-approval-'.$approvalId,
                'warning',
                "Admin verification needed: Return {$sale['sale_number']}",
                "{$actor['name']} requested approval to refund ₱{$formatted} (+{$totalBaseRestored} base units) for {$sale['sale_number']}. Reason: {$reason}"
            );

            Api::audit($actor, 'pos.return_approval_requested', 'return_approval', $approvalId, [
                'sale_number' => $sale['sale_number'],
                'refund_total' => $total,
                'total_base_restored' => $totalBaseRestored,
            ]);

            $row = Sql::one('SELECT * FROM return_approval_requests WHERE id = ?', [$approvalId]);

            return Api::ok('Admin verification requested. Waiting for an Administrator to approve.', $this->formatApproval($row), null, 201);
        }, 3);
    }

    public function pendingReturnApprovals(): JsonResponse
    {
        $this->expireStaleReturnApprovals();
        $rows = Sql::all("SELECT * FROM return_approval_requests WHERE status = 'pending' ORDER BY created_at ASC");

        return Api::ok('Pending return approvals retrieved.', array_map([$this, 'formatApproval'], $rows))
            ->header('Cache-Control', 'no-store');
    }

    public function showReturnApproval(Request $request, string $id): JsonResponse
    {
        $this->expireStaleReturnApprovals();
        $actor = Api::actor($request);
        $row = $this->returnApprovalForRegister($request, $id);
        if ($row === null) {
            return Api::fail('Return approval request not found.', 404);
        }
        if (($actor['role'] ?? '') !== 'admin' && $row['requested_by'] !== $actor['id']) {
            return Api::fail('You do not have permission to view this approval request.', 403);
        }

        return Api::ok('Return approval status retrieved.', $this->formatApproval($row))
            ->header('Cache-Control', 'no-store');
    }

    public function verifyReturnApproval(Request $request, string $id): JsonResponse
    {
        $actor = Api::actor($request);
        $isRemoteAdmin = ($actor['role'] ?? '') === 'admin';
        $input = $request->validate([
            'email' => $isRemoteAdmin ? 'sometimes|nullable|email|max:254' : 'required|email|max:254',
            'password' => 'required|string|max:128',
        ]);

        $email = mb_strtolower(trim((string) ($isRemoteAdmin && empty($input['email']) ? $actor['email'] : $input['email'])));
        $admin = Sql::one(
            "SELECT id, name, email, role, account_status, password_hash FROM users WHERE lower(email) = ? AND deleted_at IS NULL",
            [$email]
        );
        if (
            $admin === null
            || $admin['role'] !== 'admin'
            || $admin['account_status'] !== 'active'
            || !LegacyPassword::verify($input['password'], (string) $admin['password_hash'])
        ) {
            return Api::fail('Invalid Administrator credentials. Verification failed.', 403, [
                'password' => ['Incorrect administrator email or password.'],
            ]);
        }

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($id, $admin, $actor, $isRemoteAdmin): JsonResponse {
            $this->expireStaleReturnApprovals();
            $row = Sql::one('SELECT * FROM return_approval_requests WHERE id = ?', [$id]);
            if ($row === null) {
                return Api::fail('Return approval request not found.', 404);
            }
            if ($row['status'] === 'approved') {
                return Api::ok('Return request was already approved.', $this->formatApproval($row));
            }
            if ($row['status'] !== 'pending') {
                return Api::fail("This return approval request is already {$row['status']}.", 409);
            }

            $now = Api::now();
            $via = $isRemoteAdmin ? 'admin_remote' : 'cashier_terminal';
            DB::table('return_approval_requests')->where('id', $id)->update([
                'status' => 'approved',
                'approved_by' => $admin['id'],
                'approved_by_name' => $admin['name'],
                'approved_via' => $via,
                'decided_at' => $now,
            ]);

            NotificationInbox::add(
                $row['requested_by'],
                'return-approved-'.$id,
                'system',
                "Return approved for {$row['sale_number']}",
                "Admin {$admin['name']} verified and approved your return request. You can now finish the refund and restore stock."
            );

            Api::audit($admin, 'pos.return_approval_verified', 'return_approval', $id, [
                'sale_number' => $row['sale_number'],
                'requested_by' => $row['requested_by_name'],
                'approved_via' => $via,
                'submitted_by' => $actor['id'],
            ]);

            $updated = Sql::one('SELECT * FROM return_approval_requests WHERE id = ?', [$id]);

            return Api::ok("Verified by Admin {$admin['name']}. Return is ready to finish.", $this->formatApproval($updated));
        }, 3);
    }

    public function rejectReturnApproval(Request $request, string $id): JsonResponse
    {
        $actor = Api::actor($request);
        $input = $request->validate([
            'rejection_reason' => 'sometimes|nullable|string|max:300',
        ]);

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($id, $actor, $input): JsonResponse {
            $this->expireStaleReturnApprovals();
            $row = Sql::one('SELECT * FROM return_approval_requests WHERE id = ?', [$id]);
            if ($row === null) {
                return Api::fail('Return approval request not found.', 404);
            }
            if ($row['status'] !== 'pending') {
                return Api::fail("This return approval request is already {$row['status']}.", 409);
            }

            $now = Api::now();
            $reason = trim((string) ($input['rejection_reason'] ?? '')) ?: 'Declined by Administrator.';
            DB::table('return_approval_requests')->where('id', $id)->update([
                'status' => 'rejected',
                'approved_by' => $actor['id'],
                'approved_by_name' => $actor['name'],
                'approved_via' => 'admin_remote',
                'rejection_reason' => $reason,
                'decided_at' => $now,
            ]);

            NotificationInbox::add(
                $row['requested_by'],
                'return-rejected-'.$id,
                'warning',
                "Return declined for {$row['sale_number']}",
                "Admin {$actor['name']} declined the return request: {$reason}"
            );

            Api::audit($actor, 'pos.return_approval_rejected', 'return_approval', $id, [
                'sale_number' => $row['sale_number'],
                'reason' => $reason,
            ]);

            $updated = Sql::one('SELECT * FROM return_approval_requests WHERE id = ?', [$id]);

            return Api::ok('Return approval request rejected.', $this->formatApproval($updated));
        }, 3);
    }

    public function cancelReturnApproval(Request $request, string $id): JsonResponse
    {
        $actor = Api::actor($request);

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($request, $id, $actor): JsonResponse {
            $row = $this->returnApprovalForRegister($request, $id);
            if ($row === null) {
                return Api::fail('Return approval request not found.', 404);
            }
            if (($actor['role'] ?? '') !== 'admin' && $row['requested_by'] !== $actor['id']) {
                return Api::fail('You do not have permission to cancel this request.', 403);
            }
            if ($row['status'] === 'pending') {
                DB::table('return_approval_requests')->where('id', $id)->update([
                    'status' => 'cancelled',
                    'decided_at' => Api::now(),
                ]);
            }

            $updated = Sql::one('SELECT * FROM return_approval_requests WHERE id = ?', [$id]);

            return Api::ok('Return approval request cancelled.', $this->formatApproval($updated));
        }, 3);
    }

    public function returnSale(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'sale_id' => 'required|string',
            'reason' => 'required|string|min:3|max:500',
            'items' => 'required|array|list|min:1',
            'items.*.sale_item_id' => 'required|string',
            'items.*.quantity' => 'required|numeric|gt:0',
            'approval_id' => 'sometimes|nullable|string|max:80',
            'admin_password' => 'sometimes|nullable|string|max:128',
        ]);
        if ($validator->fails()) {
            return Api::fail('Invalid return request.', 422, $validator->errors()->toArray());
        }
        $data = $validator->validated();
        $actor = Api::actor($request);
        $isAdmin = ($actor['role'] ?? '') === 'admin';

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($request, $data, $actor, $isAdmin): JsonResponse {
            $this->expireStaleReturnApprovals();

            $approvedByName = null;
            $approvalId = !empty($data['approval_id']) ? trim((string) $data['approval_id']) : null;

            if (!$isAdmin) {
                if ($approvalId === null) {
                    return Api::fail('Administrator verification is required before finishing a return and refund.', 403, [
                        'approval_id' => ['Request Administrator approval first.'],
                    ]);
                }
                $approval = Sql::one('SELECT * FROM return_approval_requests WHERE id = ?', [$approvalId]);
                if (
                    $approval === null
                    || $approval['requested_by'] !== $actor['id']
                    || $approval['sale_id'] !== $data['sale_id']
                ) {
                    return Api::fail('Matching Administrator approval record not found.', 403);
                }
                if ($approval['status'] !== 'approved') {
                    return Api::fail("Administrator approval is currently '{$approval['status']}' and cannot be used.", 403);
                }
                if (!empty($approval['consumed_at'])) {
                    return Api::fail('This Administrator approval has already been used.', 409);
                }
                // Use the exact items & reason approved by Admin so quantities cannot be altered post-approval
                $approvedItems = json_decode((string) $approval['items_json'], true) ?: [];
                $data['items'] = array_map(static fn (array $i) => [
                    'sale_item_id' => $i['sale_item_id'],
                    'quantity' => $i['quantity'],
                ], $approvedItems);
                $data['reason'] = $approval['reason'];
                $approvedByName = $approval['approved_by_name'];
            } else {
                if ($approvalId !== null) {
                    $approval = Sql::one('SELECT * FROM return_approval_requests WHERE id = ?', [$approvalId]);
                    if ($approval === null || $approval['status'] !== 'approved' || !empty($approval['consumed_at'])) {
                        return Api::fail('Invalid or already-used Administrator approval.', 403);
                    }
                    $approvedByName = $approval['approved_by_name'];
                } else {
                    $adminPassword = (string) ($data['admin_password'] ?? '');
                    if ($adminPassword === '') {
                        return Api::fail('Please enter your Administrator password to confirm this refund.', 403, [
                            'admin_password' => ['Administrator password is required.'],
                        ]);
                    }
                    $adminRow = Sql::one('SELECT password_hash FROM users WHERE id = ?', [$actor['id']]);
                    if ($adminRow === null || !LegacyPassword::verify($adminPassword, (string) $adminRow['password_hash'])) {
                        return Api::fail('Incorrect Administrator password. Refund aborted.', 403, [
                            'admin_password' => ['Incorrect password.'],
                        ]);
                    }
                    $approvedByName = $actor['name'];
                }
            }

            $sale = $this->returnableSale($request, $data['sale_id']);
            if ($sale === null) {
                return Api::fail('Original sale not found.', 404);
            }
            if ($sale['status'] === 'returned') {
                return Api::fail('This sale has already been fully returned.', 409);
            }

            $lines = $this->validateReturnLines($sale['id'], $data['items']);
            if ($lines instanceof JsonResponse) {
                return $lines;
            }

            $total = round(array_sum(array_column($lines, 'refund_amount')), 2);
            $totalBaseRestored = round(array_sum(array_column($lines, 'quantity_base')), 4);
            $returnId = Api::id('ret');
            $now = Api::now();
            $reason = trim($data['reason']);
            $location = BranchStaff::locationForTerminal($sale['terminal_id']);

            DB::table('returns')->insert([
                'id' => $returnId,
                'sale_id' => $sale['id'],
                'processed_by' => $actor['id'],
                'reason' => $reason,
                'total' => $total,
                'created_at' => $now,
            ]);
            foreach ($lines as $line) {
                DB::table('return_items')->insert([
                    'id' => Api::id('reti'),
                    'return_id' => $returnId,
                    'sale_item_id' => $line['sale_item_id'],
                    'quantity' => $line['quantity'],
                    'refund_amount' => $line['refund_amount'],
                ]);
                Sales::moveStock(
                    $line['product_id'],
                    $line['quantity_base'],
                    'return',
                    'return',
                    $returnId,
                    $actor['id'],
                    "Return {$returnId} from {$sale['sale_number']} ({$line['quantity']} × {$line['unit_name']}, verified by {$approvedByName}): {$reason}",
                    $now,
                    $location,
                );
            }

            if ($approvalId !== null) {
                DB::table('return_approval_requests')->where('id', $approvalId)->update([
                    'consumed_at' => $now,
                ]);
            }

            // Determine whether the entire sale is now returned or only partially returned.
            $remainingRow = Sql::one(<<<'SQL'
                SELECT COUNT(*) AS unreturned_lines
                FROM sale_items si
                WHERE si.sale_id = ?
                  AND si.quantity > COALESCE((SELECT SUM(ri.quantity) FROM return_items ri WHERE ri.sale_item_id = si.id), 0) + 0.0001
                SQL, [$sale['id']]);
            $nextStatus = ((int) ($remainingRow['unreturned_lines'] ?? 0)) === 0 ? 'returned' : 'partially_returned';
            Sql::run('UPDATE sales SET status = ? WHERE id = ?', [$nextStatus, $sale['id']]);

            Api::audit($actor, 'pos.return_processed', 'return', $returnId, [
                'sale_id' => $sale['id'],
                'sale_number' => $sale['sale_number'],
                'sale_status' => $nextStatus,
                'refund_total' => $total,
                'total_base_restored' => $totalBaseRestored,
                'verified_by' => $approvedByName,
                'approval_id' => $approvalId,
                'reason' => $reason,
            ]);
            $formatted = number_format($total, 2, '.', '');

            return Api::ok("Return processed (verified by {$approvedByName}). Refunded ₱{$formatted} and restored {$totalBaseRestored} base units.", [
                'id' => $returnId,
                'sale_id' => $sale['id'],
                'sale_number' => $sale['sale_number'],
                'sale_status' => $nextStatus,
                'refund_total' => $total,
                'total_base_restored' => $totalBaseRestored,
                'verified_by' => $approvedByName,
                'restored_items' => $lines,
            ], null, 201);
        }, 3);
    }

    private function registerSaleScope(Request $request): array
    {
        $terminal = $request->attributes->get('argivit.register_terminal');

        return is_string($terminal) ? [
            's.terminal_id = ? AND s.cashier_id = ?',
            [$terminal, Api::actor($request)['id']],
        ] : ['1 = 1', []];
    }

    private function returnableSale(Request $request, string $id): ?array
    {
        [$scope, $bindings] = $this->registerSaleScope($request);

        return Sql::one("SELECT s.* FROM sales s WHERE s.id = ? AND {$scope}", [$id, ...$bindings]);
    }

    private function returnApprovalForRegister(Request $request, string $id): ?array
    {
        [$scope, $bindings] = $this->registerSaleScope($request);

        return Sql::one(
            "SELECT ra.* FROM return_approval_requests ra JOIN sales s ON s.id = ra.sale_id WHERE ra.id = ? AND {$scope}",
            [$id, ...$bindings]
        );
    }

    private function validateReturnLines(string $saleId, array $rawItems): array|JsonResponse
    {
        $lines = [];
        $requested = [];
        foreach ($rawItems as $line) {
            $item = Sql::one(<<<'SQL'
                SELECT si.*, COALESCE(p.base_unit, 'kg') AS base_unit
                FROM sale_items si
                LEFT JOIN products p ON p.id = si.product_id
                WHERE si.id = ? AND si.sale_id = ?
                SQL, [$line['sale_item_id'], $saleId]);
            if ($item === null) {
                return Api::fail('Sale item not found.', 404);
            }
            $quantity = round((float) $line['quantity'], 4);
            $requested[$item['id']] = round(($requested[$item['id']] ?? 0) + $quantity, 4);
            $previous = Sql::one('SELECT COALESCE(SUM(quantity), 0) AS quantity FROM return_items WHERE sale_item_id = ?', [$item['id']]);
            $prevQty = (float) ($previous['quantity'] ?? 0);
            if ($requested[$item['id']] + $prevQty > (float) $item['quantity'] + 0.0001) {
                $remaining = round(max(0.0, (float) $item['quantity'] - $prevQty), 4);

                return Api::fail("Return quantity exceeds remaining returnable quantity ({$remaining} {$item['unit_name']}) for {$item['product_name']}.", 422);
            }
            $lines[] = [
                'sale_item_id' => $item['id'],
                'product_id' => $item['product_id'],
                'product_name' => $item['product_name'],
                'sku' => $item['sku'],
                'unit_name' => $item['unit_name'],
                'base_unit' => $item['base_unit'],
                'quantity' => $quantity,
                'quantity_base' => round($quantity * (float) $item['conversion_factor'], 4),
                'refund_amount' => round($quantity * (float) $item['unit_price'], 2),
            ];
        }

        return $lines;
    }

    private function expireStaleReturnApprovals(): void
    {
        $now = Api::now();
        DB::table('return_approval_requests')
            ->where('status', 'pending')
            ->where('expires_at', '<=', $now)
            ->update(['status' => 'expired', 'decided_at' => $now]);
    }

    private function formatApproval(array $row): array
    {
        $nowTs = CarbonImmutable::now('UTC')->getTimestamp();
        $expTs = CarbonImmutable::parse((string) $row['expires_at'], 'UTC')->getTimestamp();

        return [
            'id' => $row['id'],
            'sale_id' => $row['sale_id'],
            'sale_number' => $row['sale_number'],
            'requested_by' => $row['requested_by'],
            'requested_by_name' => $row['requested_by_name'],
            'reason' => $row['reason'],
            'items' => json_decode((string) ($row['items_json'] ?? '[]'), true) ?: [],
            'refund_total' => round((float) $row['refund_total'], 2),
            'total_base_restored' => round((float) $row['total_base_restored'], 4),
            'status' => $row['status'],
            'approved_by' => $row['approved_by'] ?? null,
            'approved_by_name' => $row['approved_by_name'] ?? null,
            'approved_via' => $row['approved_via'] ?? null,
            'rejection_reason' => $row['rejection_reason'] ?? null,
            'expires_at' => $row['expires_at'],
            'seconds_remaining' => max(0, $expTs - $nowTs),
            'decided_at' => $row['decided_at'] ?? null,
            'consumed_at' => $row['consumed_at'] ?? null,
            'created_at' => $row['created_at'],
        ];
    }

    private function salesLedgerSummary(): array
    {
        $salesAgg = Sql::one('SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS gross FROM sales') ?? ['cnt' => 0, 'gross' => 0];
        $returnsAgg = Sql::one('SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS refunded FROM returns') ?? ['cnt' => 0, 'refunded' => 0];
        $restoredAgg = Sql::one(<<<'SQL'
            SELECT COALESCE(SUM(ri.quantity * si.conversion_factor), 0) AS base_restored
            FROM return_items ri
            JOIN sale_items si ON si.id = ri.sale_item_id
            SQL) ?? ['base_restored' => 0];

        $gross = round((float) $salesAgg['gross'], 2);
        $refunded = round((float) $returnsAgg['refunded'], 2);

        return [
            'sales_count' => (int) $salesAgg['cnt'],
            'gross_sales' => $gross,
            'returns_count' => (int) $returnsAgg['cnt'],
            'total_refunded' => $refunded,
            'net_sales' => round(max(0.0, $gross - $refunded), 2),
            'base_units_restored' => round((float) $restoredAgg['base_restored'], 4),
        ];
    }

    private function resolveCart(array $cart, bool $onlineOrder, string $location = Catalog::MAIN_LOCATION): array
    {
        $items = [];
        foreach ($cart as $line) {
            $product = Sql::one(
                "SELECT p.id, p.name, p.sku, u.id AS unit_id, u.unit_name, u.conversion_factor, u.selling_price
                FROM products p JOIN product_units u ON u.product_id = p.id
                JOIN inventory_balances b ON b.product_id = p.id AND b.location_id = ?
                WHERE p.id = ? AND u.id = ? AND p.status = 'active'",
                [$location, $line['product_id'], $line['unit_id']],
            );
            if ($product === null) {
                $message = $onlineOrder ? 'One or more products in cart are unavailable.' : 'Product or selling unit not found.';
                throw new HttpResponseException(Api::fail($message, 404));
            }

            $quantity = (float) $line['quantity'];
            $conversion = (float) $product['conversion_factor'];
            $unitPrice = (float) $product['selling_price'];
            $quantityBase = round($quantity * $conversion, 4);
            if ($quantityBase <= 0) {
                throw new HttpResponseException(Api::fail('Quantity is too small for the selling unit.', 422));
            }
            $items[] = [
                'product_id' => $product['id'],
                'product_name' => $product['name'],
                'sku' => $product['sku'],
                'quantity' => $quantity,
                'unit_id' => $product['unit_id'],
                'unit_name' => $product['unit_name'],
                'conversion_factor' => $conversion,
                'quantity_base' => $quantityBase,
                'unit_price' => $unitPrice,
                'line_total' => round($quantity * $unitPrice, 2),
            ];
        }

        return $items;
    }

    private function checkStock(array $items, string $messagePrefix, string $location = Catalog::MAIN_LOCATION): void
    {
        $conflict = Sales::stockConflict($items, $location);
        if ($conflict !== null) {
            $name = $conflict['product_name'];
            throw new HttpResponseException(Api::fail("{$messagePrefix} {$name}.", 422, [
                'items' => [
                    "Requested {$conflict['requested_base_qty']} base units of {$name}, only {$conflict['available_base_qty']} available.",
                ],
            ]));
        }
    }

    private function withOrderItems(array $order): array
    {
        $order['items'] = Sql::all('SELECT * FROM order_items WHERE order_id = ? ORDER BY '.Sql::rowSequence(), [$order['id']]);

        return $order;
    }

    private function orderSaleItems(string $id): array
    {
        $items = Sql::all('SELECT * FROM order_items WHERE order_id = ? ORDER BY '.Sql::rowSequence(), [$id]);
        foreach ($items as &$item) {
            $item['quantity_base'] = round($item['quantity'] * $item['conversion_factor'], 4);
        }

        return $items;
    }

    private function authorizedOrder(Request $request, string $id, string $action, array $staff): array
    {
        $actor = Api::actor($request);
        $order = Sql::one(self::ORDER_SELECT.' WHERE o.id = ?', [$id]);
        if ($order === null) {
            throw new HttpResponseException(Api::fail('Order not found.', 404));
        }
        $owner = Sql::one('SELECT user_id FROM shareholder_profiles WHERE id = ?', [$order['shareholder_id']]);
        if (!in_array($actor['role'], $staff, true) && $owner['user_id'] !== $actor['id']) {
            throw new HttpResponseException(Api::fail("You do not have permission to {$action} this order.", 403));
        }

        return $order;
    }

    private function expiry(): string
    {
        return now('UTC')->addDays(7)->format('Y-m-d\TH:i:s.v\Z');
    }

    private function storeToken(string $id, string $token, string $expires): void
    {
        Sql::run('
            INSERT INTO order_tokens (id, order_id, token_hash, expires_at, used_at) VALUES (?, ?, ?, ?, NULL)
            ON CONFLICT(token_hash) DO UPDATE SET expires_at = excluded.expires_at
        ', ['otok-'.$id, $id, hash('sha256', strtoupper(trim($token))), $expires]);
    }
}
