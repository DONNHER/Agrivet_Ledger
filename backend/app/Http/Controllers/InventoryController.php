<?php

namespace App\Http\Controllers;

use App\Support\Api;
use App\Support\BranchStaff;
use App\Support\Catalog;
use App\Support\ProductBarcode;
use App\Support\Sql;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Symfony\Component\HttpFoundation\Response;

final class InventoryController
{
    public function search(Request $request): JsonResponse
    {
        $location = $this->locationId($request);
        $rawQuery = $request->query('q');
        $query = is_string($rawQuery) ? trim($rawQuery) : '';
        $perPage = Api::resolveLimit($request, 10, 30);
        $page = max(1, (int) $request->query('page', 1));
        $offset = ($page - 1) * $perPage;

        if ($query === '') {
            $total = (int) (Sql::one(<<<'SQL'
                SELECT COUNT(*) AS count
                FROM products p
                WHERE p.status = 'active' AND p.deleted_at IS NULL
                SQL)['count'] ?? 0);

            $rows = Sql::all(Catalog::SELECT_WITH_LOCATION_STOCK.' '.<<<'SQL'
                WHERE p.status = 'active' AND p.deleted_at IS NULL
                ORDER BY p.name ASC, p.id ASC
                LIMIT ? OFFSET ?
                SQL, [$location, $perPage, $offset]);
        } else {
            $prefix = $query.'%';
            $contains = '%'.$query.'%';

            $total = (int) (Sql::one(<<<'SQL'
                SELECT COUNT(*) AS count
                FROM products p
                WHERE p.status = 'active' AND p.deleted_at IS NULL
                  AND (p.barcode = ? OR lower(p.sku) LIKE lower(?) OR lower(p.name) LIKE lower(?))
                SQL, [$query, $prefix, $contains])['count'] ?? 0);

            $rows = Sql::all(Catalog::SELECT_WITH_LOCATION_STOCK.' '.<<<'SQL'
                WHERE p.status = 'active' AND p.deleted_at IS NULL
                  AND (p.barcode = ? OR lower(p.sku) LIKE lower(?) OR lower(p.name) LIKE lower(?))
                ORDER BY CASE WHEN p.barcode = ? THEN 0 WHEN lower(p.sku) LIKE lower(?) THEN 1 ELSE 2 END,
                  p.name ASC, p.id ASC
                LIMIT ? OFFSET ?
                SQL, [$location, $query, $prefix, $contains, $query, $prefix, $perPage, $offset]);
        }

        $totalPages = max(1, (int) ceil($total / $perPage));

        return Api::ok('Products retrieved successfully.', Catalog::hydrate($rows), [
            'query' => $query,
            'limit' => $perPage,
            'count' => count($rows),
            'page' => $page,
            'per_page' => $perPage,
            'total' => $total,
            'total_pages' => $totalPages,
            'has_more' => $page < $totalPages,
        ]);
    }

    public function index(Request $request): JsonResponse
    {
        $location = $this->locationId($request);
        $includeDeleted = $request->boolean('include_deleted') && (Api::actor($request)['role'] ?? '') === 'admin';
        $clauses = [];
        $bindings = [$location];
        if (!$includeDeleted) {
            $clauses[] = 'p.deleted_at IS NULL';
        }
        $categoryId = trim((string) $request->query('category_id', ''));
        if ($categoryId !== '') {
            $clauses[] = 'p.category_id = ?';
            $bindings[] = $categoryId;
        }
        $status = trim((string) $request->query('status', ''));
        if (in_array($status, ['active', 'inactive'], true)) {
            $clauses[] = 'p.status = ?';
            $bindings[] = $status;
        } elseif ($status === 'low') {
            $clauses[] = 'COALESCE(ib.quantity_base, 0) < 200';
        }
        $q = trim((string) $request->query('q', ''));
        if ($q !== '') {
            $like = '%'.mb_strtolower($q).'%';
            $clauses[] = "(lower(p.name) LIKE ? OR lower(p.sku) LIKE ? OR lower(coalesce(p.barcode, '')) LIKE ? OR lower(c.name) LIKE ?)";
            array_push($bindings, $like, $like, $like, $like);
        }
        $where = $clauses === [] ? '' : ' WHERE '.implode(' AND ', $clauses);
        $hasPagination = Api::hasPagination($request);
        $orderBy = Api::resolveOrderBy($request, [
            'name' => 'p.name',
            'sku' => 'p.sku',
            'cost_price' => 'p.cost_price',
            'stock_base' => 'COALESCE(ib.quantity_base, 0)',
            'created_at' => 'p.created_at',
            'updated_at' => 'p.updated_at',
        ], 'p.name ASC, p.id ASC');
        $query = Catalog::SELECT_WITH_LOCATION_STOCK.$where.' ORDER BY '.$orderBy;

        if (!$hasPagination) {
            return Api::ok('Products retrieved.', Catalog::hydrate(Sql::all($query, $bindings)));
        }

        $total = (int) (Sql::one('SELECT COUNT(*) AS count FROM products p JOIN categories c ON c.id = p.category_id LEFT JOIN inventory_balances ib ON ib.product_id = p.id AND ib.location_id = ?'.$where, $bindings)['count'] ?? 0);
        $perPage = Api::resolveLimit($request, 10, 100);
        $page = max(1, (int) $request->query('page', 1));
        $offset = ($page - 1) * $perPage;
        $rows = Sql::all($query.' LIMIT ? OFFSET ?', [...$bindings, $perPage, $offset]);

        return Api::ok('Products retrieved.', Catalog::hydrate($rows), Api::paginationMeta($page, $perPage, $total, count($rows)));
    }

    public function show(Request $request, string $id): JsonResponse
    {
        $row = $this->product($id, $this->locationId($request));

        return $row === null
            ? Api::fail('Product not found.', 404)
            : Api::ok('Product retrieved successfully.', $row);
    }

    public function history(Request $request, string $id): JsonResponse
    {
        $row = $this->product($id, $this->locationId($request));
        if ($row === null) {
            return Api::fail('Product not found.', 404);
        }
        $logs = DB::table('audit_logs')
            ->where('entity_type', 'product')
            ->where('entity_id', $id)
            ->orderByDesc('created_at')
            ->limit(50)
            ->get()
            ->map(static function (object $entry): object {
                $entry->metadata = json_decode($entry->metadata_json) ?? (object) [];
                unset($entry->metadata_json);

                return $entry;
            });

        return Api::ok('Product detail and audit trail retrieved.', [
            'product' => $row,
            'audit_logs' => $logs,
        ]);
    }

    public function cascadeInfo(string $id): JsonResponse
    {
        $row = $this->product($id);
        if ($row === null) {
            return Api::fail('Product not found.', 404);
        }

        return Api::ok('Product dependency check completed.', [
            'product_id' => $id,
            'name' => $row['name'],
            'sku' => $row['sku'],
            'stock_base' => $row['stock_base'],
            'sale_items_count' => (int) DB::table('sale_items')->where('product_id', $id)->count(),
            'order_items_count' => (int) DB::table('order_items')->where('product_id', $id)->count(),
            'movements_count' => (int) DB::table('inventory_movements')->where('product_id', $id)->count(),
        ]);
    }

    public function destroy(Request $request, string $id): Response
    {
        $input = $request->validate(['confirm_password' => 'required|string']);
        $actor = Api::actor($request);
        $actorRow = Sql::one('SELECT password_hash FROM users WHERE id = ?', [$actor['id']]);
        if (!$actorRow || !\App\Support\LegacyPassword::verify($input['confirm_password'], $actorRow['password_hash'])) {
            return Api::fail('Incorrect password. Deletion aborted.', 403, ['confirm_password' => ['Password verification failed.']]);
        }

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($id, $actor): Response {
            $product = $this->product($id);
            if ($product === null || !empty($product['deleted_at'])) {
                return Api::fail('Product not found.', 404);
            }
            $now = Api::now();
            DB::table('products')->where('id', $id)->update([
                'deleted_at' => $now,
                'status' => 'inactive',
                'version' => ((int) ($product['version'] ?? 1)) + 1,
                'updated_at' => $now,
            ]);
            Api::audit($actor, 'product.soft_deleted', 'product', $id, [
                'sku' => $product['sku'],
                'name' => $product['name'],
                'deleted_at' => $now,
            ]);

            return response()->noContent();
        });
    }

    public function restore(Request $request, string $id): JsonResponse
    {
        $actor = Api::actor($request);

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($id, $actor): JsonResponse {
            $product = $this->product($id);
            if ($product === null || empty($product['deleted_at'])) {
                return Api::fail('Deleted product not found.', 404);
            }
            $now = Api::now();
            DB::table('products')->where('id', $id)->update([
                'deleted_at' => null,
                'status' => 'active',
                'version' => ((int) ($product['version'] ?? 1)) + 1,
                'updated_at' => $now,
            ]);
            Api::audit($actor, 'product.restored', 'product', $id, ['sku' => $product['sku'], 'name' => $product['name']]);

            return Api::ok('Product restored successfully.', $this->product($id));
        });
    }

    public function bulkAction(Request $request): JsonResponse
    {
        $input = $request->validate([
            'action' => ['required', 'in:activate,deactivate,delete'],
            'ids' => ['required', 'array', 'min:1', 'max:100'],
            'ids.*' => ['required', 'string'],
            'confirm_password' => ['required_if:action,delete', 'nullable', 'string'],
        ]);
        $actor = Api::actor($request);
        if ($input['action'] === 'delete') {
            $actorRow = Sql::one('SELECT password_hash FROM users WHERE id = ?', [$actor['id']]);
            if (!$actorRow || !\App\Support\LegacyPassword::verify((string) ($input['confirm_password'] ?? ''), $actorRow['password_hash'])) {
                return Api::fail('Incorrect password. Bulk deletion aborted.', 403, ['confirm_password' => ['Password verification failed.']]);
            }
        }

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($input, $actor): JsonResponse {
            $now = Api::now();
            $query = DB::table('products')->whereIn('id', $input['ids'])->whereNull('deleted_at');
            $affected = match ($input['action']) {
                'activate' => $query->update(['status' => 'active', 'updated_at' => $now]),
                'deactivate' => $query->update(['status' => 'inactive', 'updated_at' => $now]),
                'delete' => $query->update(['deleted_at' => $now, 'status' => 'inactive', 'updated_at' => $now]),
            };
            Api::audit($actor, 'products.bulk_'.$input['action'], 'product', 'bulk', [
                'affected_count' => $affected,
                'ids' => array_slice($input['ids'], 0, 25),
            ]);

            return Api::ok("Bulk {$input['action']} completed for {$affected} product(s).", [
                'action' => $input['action'],
                'affected_count' => $affected,
            ]);
        });
    }

    public function create(Request $request): JsonResponse
    {
        $location = $this->locationId($request);
        $input = $request->validate([
            'category_id' => ['required', 'string', 'exists:categories,id'],
            'sku' => ['required', 'string', 'min:2'],
            'barcode' => ['sometimes', ...ProductBarcode::RULES],
            'name' => ['required', 'string', 'min:2'],
            'description' => ['required', 'string', 'min:2'],
            'base_unit' => ['sometimes', 'required', 'string'],
            'cost_price' => ['required', 'numeric', 'min:0'],
            'image_key' => ['sometimes', 'required', 'in:fertilizer,seeds,feed'],
            'initial_stock_base' => ['sometimes', 'required', 'numeric', 'min:0'],
            'units' => ['required', 'array', 'min:1'],
            'units.*.unit_name' => ['required', 'string'],
            'units.*.conversion_factor' => ['required', 'numeric', 'gt:0'],
            'units.*.selling_price' => ['required', 'numeric', 'min:0'],
            'units.*.is_default' => ['sometimes', 'required', 'boolean'],
        ]);
        $actor = Api::actor($request);
        $sku = strtoupper(trim($input['sku']));
        $barcode = $this->barcode($input['barcode'] ?? null);
        $id = Api::id('prod');
        $now = Api::now();

        try {
            return Sql::serialized(Sql::REGISTER_WRITES, function () use ($input, $actor, $sku, $barcode, $id, $now, $location): JsonResponse {
                if (Sql::one('SELECT id FROM products WHERE lower(sku) = lower(?)', [$sku])) {
                    return Api::fail('The submitted data is invalid.', 422, ['sku' => ['SKU already exists.']]);
                }
                if ($barcode !== null && Sql::one('SELECT id FROM products WHERE barcode = ?', [$barcode])) {
                    return $this->duplicateBarcode();
                }

                $this->insertProduct($id, $sku, $barcode ?? ProductBarcode::generate(), $input, $now);
                foreach ($input['units'] as $unit) {
                    $this->insertUnit($id, $unit['unit_name'], (float) $unit['conversion_factor'],
                        (float) $unit['selling_price'], (bool) ($unit['is_default'] ?? false));
                }
                $stock = (float) ($input['initial_stock_base'] ?? 0);
                $this->insertBalance($id, $stock, $location);
                if ($stock > 0) {
                    $this->movement($id, 'receipt', $stock, 'product_init', $id, $actor['id'], 'Opening balance on product creation', $now, $location);
                }
                Api::audit($actor, 'product.created', 'product', $id, ['sku' => $input['sku'], 'location_id' => $location]);

                return Api::ok('Product created successfully.', $this->product($id, $location), null, 201);
            });
        } catch (UniqueConstraintViolationException $error) {
            if ($barcode !== null && Sql::one('SELECT id FROM products WHERE barcode = ?', [$barcode])) {
                return $this->duplicateBarcode();
            }
            if (Sql::one('SELECT id FROM products WHERE lower(sku) = lower(?)', [$sku])) {
                return Api::fail('The submitted data is invalid.', 422, ['sku' => ['SKU already exists.']]);
            }
            throw $error;
        }
    }

    public function update(Request $request, string $id): JsonResponse
    {
        $input = $request->validate([
            'category_id' => ['sometimes', 'required', 'string', 'exists:categories,id'],
            'barcode' => ['sometimes', ...ProductBarcode::RULES],
            'name' => ['sometimes', 'required', 'string', 'min:2'],
            'description' => ['sometimes', 'required', 'string', 'min:2'],
            'cost_price' => ['sometimes', 'required', 'numeric', 'min:0'],
            'status' => ['sometimes', 'required', 'in:active,inactive'],
            'version' => ['sometimes', 'integer', 'min:1'],
        ]);
        $expectedVersion = $input['version'] ?? null;
        unset($input['version']);
        if (array_key_exists('barcode', $input)) {
            $input['barcode'] = $this->barcode($input['barcode']);
        }
        $barcode = $input['barcode'] ?? null;
        $actor = Api::actor($request);

        try {
            return Sql::serialized(Sql::REGISTER_WRITES, function () use ($id, $input, $barcode, $actor, $expectedVersion): JsonResponse {
                $before = $this->product($id);
                if (!$before || !empty($before['deleted_at'])) {
                    return Api::fail('Product not found.', 404);
                }
                if ($expectedVersion !== null && (int) ($before['version'] ?? 1) !== (int) $expectedVersion) {
                    return Api::fail('Concurrent edit conflict: this product was updated by another user. Reload and retry.', 409);
                }
                if ($barcode !== null && Sql::one('SELECT id FROM products WHERE barcode = ? AND id <> ?', [$barcode, $id])) {
                    return $this->duplicateBarcode();
                }
                if (array_key_exists('barcode', $input) && $barcode === null) {
                    $input['barcode'] = ProductBarcode::isScannable($before['barcode'] ?? null)
                        ? $before['barcode']
                        : ProductBarcode::generate();
                }
                if ($input !== []) {
                    DB::table('products')->where('id', $id)->update($input + [
                        'version' => ((int) ($before['version'] ?? 1)) + 1,
                        'updated_at' => Api::now(),
                    ]);
                }
                $after = $this->product($id);
                Api::audit($actor, 'product.updated', 'product', $id, Api::diff($before, $after ?? $input));

                return Api::ok('Product updated successfully.', $after);
            });
        } catch (UniqueConstraintViolationException $error) {
            if ($barcode !== null && Sql::one('SELECT id FROM products WHERE barcode = ? AND id <> ?', [$barcode, $id])) {
                return $this->duplicateBarcode();
            }
            throw $error;
        }
    }

    public function importLogs(): JsonResponse
    {
        $logs = Sql::all('SELECT * FROM import_logs ORDER BY created_at DESC LIMIT 30');
        foreach ($logs as &$log) {
            $log['failures'] = json_decode($log['failures_json'] ?? '[]', true) ?? [];
        }

        return Api::ok('Product import logs retrieved.', $logs);
    }

    public function import(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'filename' => ['required', 'string'],
            'format' => ['sometimes', 'required', 'string'],
            'duplicate_mode' => ['sometimes', 'required', 'in:skip,update'],
            'chunk_index' => ['sometimes', 'required', 'integer', 'min:0'],
            'total_chunks' => ['sometimes', 'required', 'integer', 'min:1'],
            'rows' => ['required', 'array', 'list', 'min:1', 'max:1000'],
            'rows.*' => ['array'],
        ]);
        if ($validator->fails()) {
            return Api::fail('Invalid import batch payload.', 422, $validator->errors()->toArray());
        }
        $batch = $validator->validated() + ['format' => 'xlsx', 'duplicate_mode' => 'skip', 'chunk_index' => 0, 'total_chunks' => 1];
        $categories = array_fill_keys(array_column(Sql::all('SELECT id FROM categories'), 'id'), true);
        $actor = Api::actor($request);
        $now = Api::now();

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($batch, $categories, $actor, $now): JsonResponse {
            $counts = ['created_count' => 0, 'updated_count' => 0, 'skipped_count' => 0, 'failed_count' => 0];
            $failures = [];
            foreach ($batch['rows'] as $index => $raw) {
                $rowNumber = is_numeric($raw['rowNumber'] ?? null) ? (int) $raw['rowNumber'] : $index + 2;
                $row = Validator::make($raw, [
                    'rowNumber' => ['required', 'integer', 'min:1'],
                    'sku' => ['required', 'string', 'min:2', 'max:64'],
                    'name' => ['required', 'string', 'max:255'],
                    'category_id' => ['required', 'string'],
                    'description' => ['required', 'string', 'min:2'],
                    'cost_price' => ['required', 'numeric', 'gt:0', 'max:999999.99'],
                    'stock_base' => ['required', 'numeric', 'min:0'],
                    'barcode' => ProductBarcode::RULES,
                    'sack_factor' => ['sometimes', 'required', 'numeric', 'gt:0', 'max:1000'],
                    'sack_price' => ['sometimes', 'required', 'numeric', 'gt:0', 'max:999999.99'],
                    'kg_price' => ['sometimes', 'required', 'numeric', 'gt:0', 'max:999999.99'],
                    'image_key' => ['sometimes', 'required', 'in:fertilizer,seeds,feed'],
                ]);
                if ($row->fails()) {
                    $counts['failed_count']++;
                    $failures[] = [
                        'rowNumber' => $rowNumber,
                        'sku' => is_scalar($raw['sku'] ?? null) ? (string) $raw['sku'] : '—',
                        'name' => is_scalar($raw['name'] ?? null) ? (string) $raw['name'] : '—',
                        'reason' => $row->errors()->first(),
                    ];
                    continue;
                }

                $item = $row->validated() + ['sack_factor' => 50, 'image_key' => 'fertilizer'];
                $sku = strtoupper(trim($item['sku']));
                $barcode = $this->barcode($item['barcode'] ?? null);
                $existing = Sql::one('SELECT * FROM products WHERE lower(sku) = lower(?)', [$sku]);
                $owner = $barcode !== null ? Sql::one('SELECT id, sku FROM products WHERE barcode = ?', [$barcode]) : null;
                $reason = match (true) {
                    !isset($categories[$item['category_id']]) => 'Unknown category ID "'.$item['category_id'].'".',
                    $owner !== null && $owner['id'] !== ($existing['id'] ?? null) => "Barcode $barcode is already assigned to SKU {$owner['sku']}.",
                    default => null,
                };
                if ($reason !== null) {
                    $counts['failed_count']++;
                    $failures[] = ['rowNumber' => $rowNumber, 'sku' => $sku, 'name' => $item['name'], 'reason' => $reason];
                    continue;
                }
                if ($existing && $batch['duplicate_mode'] === 'skip') {
                    $counts['skipped_count']++;
                    continue;
                }

                $item['cost_price'] = round((float) $item['cost_price'], 2);
                $stock = round((float) $item['stock_base'], 4);
                if ($existing) {
                    $id = $existing['id'];
                    $barcode ??= ProductBarcode::isScannable($existing['barcode'] ?? null)
                        ? $existing['barcode']
                        : ProductBarcode::generate();
                    Sql::run('UPDATE products SET category_id = ?, barcode = ?, name = ?, description = ?, cost_price = ?, image_key = ? WHERE id = ?', [
                        $item['category_id'], $barcode, trim($item['name']), trim($item['description']),
                        $item['cost_price'], $item['image_key'], $id,
                    ]);
                    $this->insertBalance($id, 0, Catalog::MAIN_LOCATION, true);
                    Sql::run('UPDATE inventory_balances SET quantity_base = ? WHERE product_id = ? AND location_id = ?', [$stock, $id, Catalog::MAIN_LOCATION]);
                    $this->movement($id, 'adjustment_in', $stock, 'excel_import', $batch['filename'], $actor['id'], "Excel import update ({$batch['filename']})", $now);
                    $counts['updated_count']++;
                    continue;
                }

                $id = Api::id('prod');
                $kgPrice = $item['kg_price'] ?? round($item['cost_price'] * 1.25, 2);
                $sackPrice = $item['sack_price'] ?? round($kgPrice * $item['sack_factor'] * 0.94, 2);
                $this->insertProduct($id, $sku, $barcode ?? ProductBarcode::generate(), $item, $now);
                $this->insertUnit($id, "sack ({$item['sack_factor']} kg)", (float) $item['sack_factor'], (float) $sackPrice, true);
                $this->insertUnit($id, 'kg', 1, (float) $kgPrice, false);
                $this->insertBalance($id, $stock);
                if ($stock > 0) {
                    $this->movement($id, 'receipt', $stock, 'excel_import', $batch['filename'], $actor['id'], "Excel bulk import ({$batch['filename']})", $now);
                }
                $counts['created_count']++;
            }

            $id = Api::id('imp');
            $processed = $counts['created_count'] + $counts['updated_count'] + $counts['skipped_count'];
            $status = match (true) {
                $counts['failed_count'] === 0 => 'completed',
                $processed > 0 => 'completed_with_errors',
                default => 'failed',
            };
            DB::table('import_logs')->insert([
                'id' => $id, 'filename' => $batch['filename'], 'format' => $batch['format'],
                'duplicate_mode' => $batch['duplicate_mode'], 'total_rows' => count($batch['rows']), 'processed_rows' => $processed,
                ...$counts, 'failures_json' => json_encode($failures, JSON_THROW_ON_ERROR), 'status' => $status,
                'user_id' => $actor['id'], 'user_name' => $actor['name'], 'created_at' => $now,
            ]);
            Api::audit($actor, 'products.bulk_imported', 'import_log', $id, [
                'filename' => $batch['filename'], 'duplicate_mode' => $batch['duplicate_mode'], ...$counts,
                'chunk_index' => $batch['chunk_index'], 'total_chunks' => $batch['total_chunks'],
            ]);

            $chunk = $batch['chunk_index'] + 1;
            $message = "Import chunk $chunk/{$batch['total_chunks']} processed: {$counts['created_count']} created, {$counts['updated_count']} updated, {$counts['skipped_count']} skipped, {$counts['failed_count']} failed.";

            return Api::ok($message, ['import_log_id' => $id, ...$counts, 'failures' => $failures, 'status' => $status], null, 201);
        });
    }

    public function createBranch(Request $request): JsonResponse
    {
        $input = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:100'],
            'address' => ['required', 'string', 'max:500'],
            ...BranchStaff::accountRules('manager.'),
        ]);
        $name = trim($input['name']);
        $actor = Api::actor($request);

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($input, $name, $actor): JsonResponse {
            if (DB::table('inventory_locations')->whereRaw('LOWER(name) = LOWER(?)', [$name])->exists()
                || in_array(mb_strtolower($name), ['main branch', 'main cooperative warehouse'], true)) {
                return Api::fail('There is already a branch with that name.', 409);
            }
            $branch = [
                'id' => Api::id('loc'), 'name' => $name, 'location_type' => 'branch', 'address' => trim($input['address']),
            ];
            DB::table('inventory_locations')->insert($branch);
            $this->provisionBranchManager($branch, $input['manager'], $actor);
            Api::audit($actor, 'inventory.branch_created', 'inventory_location', $branch['id'], ['name' => $name]);

            return Api::ok('Branch and manager account created.', $branch + ['has_manager' => true], null, 201);
        });
    }

    public function updateBranch(Request $request, string $id): JsonResponse
    {
        $input = $request->validate([
            'address' => ['required', 'string', 'max:500'],
            ...($request->has('manager') ? BranchStaff::accountRules('manager.') : []),
        ]);

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($input, $id, $request): JsonResponse {
            $branch = Sql::one('SELECT * FROM inventory_locations WHERE id = ?', [$id]);
            if ($branch === null) {
                return Api::fail('Branch not found.', 404);
            }
            $hasManager = DB::table('users')->where('location_id', $id)->where('role', 'branch_manager')->exists();
            if (isset($input['manager'])) {
                if ($hasManager) {
                    return Api::fail('This branch already has a manager account.', 409);
                }
                $this->provisionBranchManager($branch, $input['manager'], Api::actor($request));
                $hasManager = true;
            }
            $branch['address'] = trim($input['address']);
            DB::table('inventory_locations')->where('id', $id)->update(['address' => $branch['address']]);
            Api::audit(Api::actor($request), 'inventory.branch_updated', 'inventory_location', $id, ['name' => $branch['name']]);

            return Api::ok('Branch updated.', $branch + ['has_manager' => $hasManager]);
        });
    }

    private function provisionBranchManager(array $branch, array $manager, array $actor): void
    {
        BranchStaff::createAccount($manager, 'branch_manager', $branch['id'], $actor, 'manager.');
        $terminal = BranchStaff::terminalForLocation($branch['id']);
        DB::table('pos_terminals')->insertOrIgnore([
            'id' => $terminal,
            'terminal_code' => $terminal,
            'location_id' => $branch['id'],
            'location_name' => $branch['name'],
        ]);
    }

    public function metadata(): JsonResponse
    {
        return Api::ok('Inventory metadata retrieved.', [
            'categories' => Sql::all('SELECT * FROM categories ORDER BY name ASC'),
            'suppliers' => Sql::all('SELECT * FROM suppliers ORDER BY name ASC'),
            'units' => Sql::all('SELECT * FROM units ORDER BY name ASC'),
            'locations' => Sql::all(<<<'SQL'
                SELECT l.*, EXISTS (SELECT 1 FROM users u
                    WHERE u.location_id = l.id AND u.role = 'branch_manager') AS has_manager
                FROM inventory_locations l ORDER BY l.name ASC
                SQL),
        ]);
    }

    public function balances(Request $request): JsonResponse
    {
        $location = $this->locationId($request);
        $includeDeleted = $request->boolean('include_deleted') && (Api::actor($request)['role'] ?? '') === 'admin';
        $where = $includeDeleted ? '' : ' WHERE p.deleted_at IS NULL';
        $hasPagination = Api::hasPagination($request);
        $total = (int) Sql::one('SELECT COUNT(*) AS count FROM products p'.$where)['count'];
        $orderBy = Api::resolveOrderBy($request, [
            'stock_base' => 'stock_base',
            'name' => 'p.name',
            'sku' => 'p.sku',
            'cost_price' => 'p.cost_price',
        ], 'stock_base ASC, p.id ASC');
        $query = Catalog::SELECT_WITH_LOCATION_STOCK.$where.' ORDER BY '.$orderBy;
        if (!$hasPagination) {
            return Api::ok('Inventory balances retrieved.', Catalog::hydrate(Sql::all($query, [$location])), Api::paginationMeta(1, $total ?: 1, $total, $total));
        }

        $perPage = Api::resolveLimit($request, 8, 50);
        $page = min(intdiv(PHP_INT_MAX, $perPage), max(1, (int) $request->query('page', 1)));
        $offset = ($page - 1) * $perPage;
        $rows = Sql::all($query.' LIMIT ? OFFSET ?', [$location, $perPage, $offset]);

        return Api::ok('Inventory balances retrieved.', Catalog::hydrate($rows), Api::paginationMeta($page, $perPage, $total, count($rows)));
    }

    public function movements(Request $request): JsonResponse
    {
        $hasPagination = Api::hasPagination($request);
        $clauses = ['m.location_id = ?'];
        $bindings = [$this->locationId($request)];
        $type = trim((string) $request->query('movement_type', $request->query('status', '')));
        if ($type !== '') {
            $clauses[] = 'm.movement_type = ?';
            $bindings[] = $type;
        }
        $q = trim((string) $request->query('q', ''));
        if ($q !== '') {
            $like = '%'.mb_strtolower($q).'%';
            $clauses[] = "(lower(p.name) LIKE ? OR lower(p.sku) LIKE ? OR lower(coalesce(m.notes, '')) LIKE ? OR lower(u.name) LIKE ?)";
            array_push($bindings, $like, $like, $like, $like);
        }
        $where = $clauses === [] ? '' : ' WHERE '.implode(' AND ', $clauses);
        $orderBy = Api::resolveOrderBy($request, [
            'created_at' => 'm.created_at',
            'quantity_base' => 'm.quantity_base',
            'movement_type' => 'm.movement_type',
            'product_name' => 'p.name',
        ], 'm.created_at DESC, m.id DESC');

        $baseSelect = "SELECT m.*, p.name AS product_name, p.sku AS product_sku, COALESCE(m.original_base_unit, p.base_unit) AS base_unit, u.name AS created_by_name FROM inventory_movements m JOIN products p ON p.id = m.product_id JOIN users u ON u.id = m.created_by{$where} ORDER BY {$orderBy}";

        if (!$hasPagination) {
            return Api::ok('Inventory movements retrieved.', Sql::all($baseSelect.' LIMIT 100', $bindings));
        }

        $total = (int) (Sql::one("SELECT COUNT(*) AS count FROM inventory_movements m JOIN products p ON p.id = m.product_id JOIN users u ON u.id = m.created_by{$where}", $bindings)['count'] ?? 0);
        $perPage = Api::resolveLimit($request, 10, 100);
        $page = max(1, (int) $request->query('page', 1));
        $offset = ($page - 1) * $perPage;
        $rows = Sql::all($baseSelect.' LIMIT ? OFFSET ?', [...$bindings, $perPage, $offset]);

        return Api::ok('Inventory movements retrieved.', $rows, Api::paginationMeta($page, $perPage, $total, count($rows)));
    }

    public function receive(Request $request): JsonResponse
    {
        $location = $this->locationId($request);
        $input = $request->validate([
            'supplier_id' => ['required', 'string', 'exists:suppliers,id'],
            'product_id' => ['required', 'string'],
            'unit_id' => ['required', 'string'],
            'quantity' => ['required', 'numeric', 'gt:0'],
            'notes' => ['nullable', 'string'],
        ]);
        $actor = Api::actor($request);
        $id = Api::id('rcpt');
        $receiptNumber = 'RCPT-'.strtoupper(substr($id, 5));
        $now = Api::now();

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($input, $actor, $id, $receiptNumber, $now, $location): JsonResponse {
            $unit = Sql::one(<<<'SQL'
                SELECT u.* FROM product_units u JOIN products p ON p.id = u.product_id
                WHERE u.id = ? AND u.product_id = ? AND p.deleted_at IS NULL
                SQL, [$input['unit_id'], $input['product_id']]);
            if (!$unit) {
                return Api::fail('Invalid product unit selected.', 404);
            }
            $quantityBase = round($input['quantity'] * $unit['conversion_factor'], 4);
            $this->insertBalance($input['product_id'], 0, $location, true);
            Sql::run('UPDATE inventory_balances SET quantity_base = ROUND(CAST(quantity_base + ? AS NUMERIC), 4) WHERE product_id = ? AND location_id = ?',
                [$quantityBase, $input['product_id'], $location]);
            Sql::run('INSERT INTO stock_receipts (id, supplier_id, received_by, receipt_number, created_at, location_id) VALUES (?, ?, ?, ?, ?, ?)',
                [$id, $input['supplier_id'], $actor['id'], $receiptNumber, $now, $location]);
            Sql::run('INSERT INTO stock_receipt_items (id, receipt_id, product_id, quantity, unit_id, conversion_factor) VALUES (?, ?, ?, ?, ?, ?)',
                [Api::id('ri'), $id, $input['product_id'], $input['quantity'], $input['unit_id'], $unit['conversion_factor']]);
            $notes = $input['notes'] ?? "Received {$input['quantity']} × {$unit['unit_name']}";
            $this->movement($input['product_id'], 'receipt', $quantityBase, 'stock_receipt', $id, $actor['id'], $notes, $now, $location);
            Api::audit($actor, 'inventory.receipt_posted', 'stock_receipt', $id, [
                'product_id' => $input['product_id'], 'quantity_base' => $quantityBase, 'location_id' => $location,
            ]);

            return Api::ok("Stock receipt $receiptNumber posted (+$quantityBase base units).", [
                'receipt_id' => $id, 'receipt_number' => $receiptNumber, 'quantity_base' => $quantityBase,
            ], null, 201);
        });
    }

    public function adjust(Request $request): JsonResponse
    {
        $location = $this->locationId($request);
        $input = $request->validate([
            'product_id' => ['required', 'string'],
            'direction' => ['required', 'in:increase,decrease'],
            'condition' => ['sometimes', 'required', 'in:damaged,expired'],
            'version' => ['sometimes', 'required', 'integer', 'min:1'],
            'quantity_base' => ['required', 'numeric', 'gt:0'],
            'notes' => ['required', 'string', 'min:3'],
        ]);
        $actor = Api::actor($request);
        $id = Api::id('adj');
        $now = Api::now();
        $isIncrease = $input['direction'] === 'increase';
        $delta = $input['quantity_base'] * ($isIncrease ? 1 : -1);
        $condition = $input['condition'] ?? null;
        if ($condition !== null && $isIncrease) {
            return Api::fail('Damaged or expired stock must be deducted from sellable stock.', 422);
        }
        $type = $condition ?? ($isIncrease ? 'adjustment_in' : 'adjustment_out');

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($input, $actor, $id, $now, $isIncrease, $delta, $location, $type): JsonResponse {
            $productId = $input['product_id'];
            $product = DB::table('products')->where('id', $productId)->whereNull('deleted_at')->first();
            if ($product === null) {
                return Api::fail('Product not found.', 404);
            }
            if (isset($input['version']) && (int) $product->version !== (int) $input['version']) {
                return Api::fail('This product changed. Refresh its details and try again.', 409);
            }
            if ($isIncrease) {
                $this->insertBalance($productId, 0, $location, true);
            }
            $affected = Sql::run(<<<'SQL'
                UPDATE inventory_balances SET quantity_base = ROUND(CAST(quantity_base + ? AS NUMERIC), 4)
                WHERE product_id = ? AND location_id = ? AND quantity_base + ? >= 0
                SQL, [$delta, $productId, $location, $delta]);
            if ($affected === 0) {
                $balance = Sql::one('SELECT quantity_base FROM inventory_balances WHERE product_id = ? AND location_id = ?', [$productId, $location]);
                $available = $balance['quantity_base'] ?? 0;

                return Api::fail('Adjustment would reduce branch stock below zero.', 422, [
                    'quantity_base' => ["Only {$available} base units available."],
                ]);
            }

            Sql::run('INSERT INTO inventory_adjustments (id, product_id, direction, quantity_base, created_by, notes, created_at, location_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                [$id, $productId, $input['direction'], $input['quantity_base'], $actor['id'], trim($input['notes']), $now, $location]);
            $this->movement($productId, $type, $delta, 'inventory_adjustment', $id, $actor['id'], trim($input['notes']), $now, $location);
            Api::audit($actor, 'inventory.adjusted', 'product', $productId, [
                'delta' => $delta, 'notes' => $input['notes'], 'location_id' => $location, 'movement_type' => $type,
            ]);

            return Api::ok('Auditable inventory adjustment recorded.', ['id' => $id, 'delta' => $delta], null, 201);
        });
    }

    public function addSellingUnit(Request $request, string $id): JsonResponse
    {
        $location = $this->locationId($request);
        $input = $request->validate([
            'unit_name' => ['required', 'string', 'max:80'],
            'conversion_factor' => ['required', 'numeric', 'decimal:0,4', 'min:0.0001'],
            'selling_price' => ['required', 'numeric', 'decimal:0,2', 'min:0'],
            'kg_per_base_unit' => ['nullable', 'numeric', 'decimal:0,4', 'min:0.0001'],
            'version' => ['required', 'integer', 'min:1'],
        ]);
        $actor = Api::actor($request);

        return Sql::serialized(Sql::REGISTER_WRITES, function () use ($id, $input, $actor, $location): JsonResponse {
            $before = $this->product($id, $location);
            if ($before === null || $before['deleted_at'] !== null || $before['status'] !== 'active') {
                return Api::fail('Active product not found.', 404);
            }
            if ($before['version'] !== (int) $input['version']) {
                return Api::fail('This product changed. Refresh its details and try again.', 409);
            }

            $name = trim($input['unit_name']);
            if ($name === '') {
                return Api::fail('Enter a selling unit name.', 422);
            }
            $duplicate = DB::table('product_units')->where('product_id', $id)
                ->whereRaw('LOWER(unit_name) = ?', [mb_strtolower($name)])->exists();
            if ($duplicate) {
                return Api::fail('This product already has a selling unit with that name.', 409);
            }

            $weight = isset($input['kg_per_base_unit']) ? (float) $input['kg_per_base_unit'] : null;
            $base = $before['base_unit'];
            if ($weight !== null && !in_array($base, ['pack', 'sack', 'bag'], true)) {
                return Api::fail('Only pack, sack or bag stock can be converted to kilograms.', 422);
            }

            $factor = (float) $input['conversion_factor'];
            $stock = round($before['stock_base'] * ($weight ?? 1), 4);
            $targetUnit = $weight === null ? $base : 'kg';
            if ($stock < $factor) {
                return Api::fail("There is only {$stock} {$targetUnit} in stock. At least {$factor} {$targetUnit} is required.", 422);
            }

            $price = (float) $input['selling_price'];
            if ($weight !== null) {
                $this->convertPackStockToKilograms($id, $base, $weight);
            }
            $this->insertUnit($id, $name, $factor, $price, false);
            DB::table('products')->where('id', $id)->update([
                'updated_at' => Api::now(),
                'version' => $before['version'] + 1,
            ]);

            Api::audit($actor, 'inventory.selling_unit_added', 'product', $id, [
                'unit_name' => $name,
                'conversion_factor' => $factor,
                'selling_price' => $price,
                ...($weight === null ? [] : [
                    'old' => ['base_unit' => $base, 'stock_base' => $before['stock_base'], 'cost_price' => $before['cost_price']],
                    'new' => ['base_unit' => 'kg', 'stock_base' => $stock, 'cost_price' => $before['cost_price'] / $weight],
                    'kg_per_previous_base_unit' => $weight,
                ]),
            ]);

            return Api::ok('Selling unit added.', $this->product($id, $location), null, 201);
        });
    }

    private function convertPackStockToKilograms(string $id, string $base, float $weight): void
    {
        // Old ledger entries keep their recorded quantity and its unit of measure.
        DB::table('inventory_movements')->where('product_id', $id)->whereNull('original_base_unit')
            ->update(['original_base_unit' => $base]);
        Sql::run('UPDATE inventory_balances SET quantity_base = ROUND(CAST(quantity_base * ? AS NUMERIC), 4) WHERE product_id = ?', [$weight, $id]);

        // Express saved conversion factors in kg for fulfillment, refunds and cost reporting.
        foreach (['product_units', 'stock_receipt_items', 'order_items', 'sale_items'] as $table) {
            Sql::run("UPDATE {$table} SET conversion_factor = conversion_factor * ? WHERE product_id = ?", [$weight, $id]);
        }
        Sql::run('UPDATE sale_items SET quantity_base = ROUND(CAST(quantity * conversion_factor AS NUMERIC), 4) WHERE product_id = ?', [$id]);
        Sql::run("UPDATE products SET base_unit = 'kg', cost_price = cost_price / ? WHERE id = ?", [$weight, $id]);
    }

    private function locationId(Request $request): string
    {
        $actor = Api::actor($request);
        $assigned = $actor['location_id'] ?? Catalog::MAIN_LOCATION;
        if (!$request->has('location_id')) {
            return $assigned;
        }
        $input = $request->validate(['location_id' => ['required', 'string', 'exists:inventory_locations,id']]);
        abort_unless($input['location_id'] === $assigned || $actor['role'] === 'admin', 403);

        return $input['location_id'];
    }

    private function product(string $id, string $location = Catalog::MAIN_LOCATION): ?array
    {
        return Catalog::hydrate(Sql::all(Catalog::SELECT_WITH_LOCATION_STOCK.' WHERE p.id = ?', [$location, $id]))[0] ?? null;
    }

    private function barcode(?string $barcode): ?string
    {
        $value = trim($barcode ?? '');

        return $value === '' ? null : $value;
    }

    private function duplicateBarcode(): JsonResponse
    {
        return Api::fail('This barcode is already assigned to another product.', 409, [
            'barcode' => ['Scan a different barcode or generate a new one.'],
        ]);
    }

    private function insertProduct(string $id, string $sku, string $barcode, array $input, string $now): void
    {
        Sql::run(<<<'SQL'
            INSERT INTO products (id, category_id, sku, barcode, name, description, base_unit, cost_price, status, image_key, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
            SQL, [$id, $input['category_id'], $sku, $barcode, trim($input['name']), trim($input['description']),
            $input['base_unit'] ?? 'kg', $input['cost_price'], $input['image_key'] ?? 'fertilizer', $now]);
    }

    private function insertUnit(string $id, string $name, float $factor, float $price, bool $default): void
    {
        Sql::run('INSERT INTO product_units (id, product_id, unit_name, conversion_factor, selling_price, is_default) VALUES (?, ?, ?, ?, ?, ?)',
            [Api::id('unit'), $id, $name, $factor, $price, (int) $default]);
    }

    private function insertBalance(string $id, float $stock, string $location = Catalog::MAIN_LOCATION, bool $ifMissing = false): void
    {
        $row = [
            'id' => 'bal-'.$id.($location === Catalog::MAIN_LOCATION ? '' : '-'.$location),
            'product_id' => $id,
            'location_id' => $location,
            'location_name' => DB::table('inventory_locations')->where('id', $location)->value('name'),
            'quantity_base' => $stock,
        ];
        $table = DB::table('inventory_balances');
        if ($ifMissing) {
            $table->insertOrIgnore($row);
        } else {
            $table->insert($row);
        }
    }

    private function movement(string $product, string $type, float $quantity, string $referenceType, string $reference, string $actor, string $notes, string $now, string $location = Catalog::MAIN_LOCATION): void
    {
        Sql::run(<<<'SQL'
            INSERT INTO inventory_movements (id, product_id, movement_type, quantity_base, reference_type, reference_id, created_by, notes, created_at, location_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            SQL, [Api::id('mov'), $product, $type, $quantity, $referenceType, $reference, $actor, $notes, $now, $location]);
    }
}
