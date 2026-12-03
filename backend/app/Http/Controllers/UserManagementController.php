<?php

namespace App\Http\Controllers;

use App\Support\Api;
use App\Support\LegacyPassword;
use App\Support\Membership;
use App\Support\Sessions;
use App\Support\SiteSettings;
use App\Support\Sql;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\Rules\Password;

final class UserManagementController extends Controller
{
    public const AVAILABLE_PERMISSIONS = [
        'inventory.write',
        'orders.manage',
        'loans.approve',
        'shareholders.verify',
        'reports.export',
        'users.manage',
        'settings.manage',
        'backups.manage',
    ];

    public function index(Request $request): JsonResponse
    {
        $includeDeleted = $request->boolean('include_deleted');
        $clauses = [];
        $bindings = [];
        if (!$includeDeleted) {
            $clauses[] = 'deleted_at IS NULL';
        }
        $role = trim((string) $request->query('role', ''));
        if (in_array($role, ['admin', 'manager', 'branch_manager', 'cashier', 'shareholder'], true)) {
            $clauses[] = 'role = ?';
            $bindings[] = $role;
        }
        $status = trim((string) $request->query('status', ''));
        if (in_array($status, ['active', 'disabled'], true)) {
            $clauses[] = 'account_status = ?';
            $bindings[] = $status;
        }
        $q = trim((string) $request->query('q', ''));
        if ($q !== '') {
            $like = '%'.mb_strtolower($q).'%';
            $clauses[] = "(lower(name) LIKE ? OR lower(email) LIKE ? OR lower(coalesce(phone, '')) LIKE ?)";
            array_push($bindings, $like, $like, $like);
        }
        $where = $clauses === [] ? '' : ' WHERE '.implode(' AND ', $clauses);
        $hasPagination = Api::hasPagination($request);
        $orderBy = Api::resolveOrderBy($request, [
            'created_at' => 'created_at',
            'name' => 'name',
            'email' => 'email',
            'role' => 'role',
            'status' => 'account_status',
        ], 'created_at DESC, id DESC');
        $base = "SELECT id, auth_user_id, name, email, phone, role, account_status, permissions_json, version, last_active_at, deleted_at, created_at, updated_at, location_id FROM users{$where} ORDER BY {$orderBy}";

        $meta = null;
        if ($hasPagination) {
            $total = (int) (Sql::one("SELECT COUNT(*) AS count FROM users{$where}", $bindings)['count'] ?? 0);
            $perPage = Api::resolveLimit($request, 10, 100);
            $page = max(1, (int) $request->query('page', 1));
            $offset = ($page - 1) * $perPage;
            $rows = Sql::all($base.' LIMIT ? OFFSET ?', [...$bindings, $perPage, $offset]);
            $meta = Api::paginationMeta($page, $perPage, $total, count($rows));
        } else {
            $rows = Sql::all($base, $bindings);
        }

        foreach ($rows as &$row) {
            $row['permissions'] = json_decode((string) ($row['permissions_json'] ?? '[]'), true) ?: [];
            $row['version'] = (int) ($row['version'] ?? 1);
            unset($row['permissions_json']);
        }

        return Api::ok('Users retrieved successfully.', $rows, $meta);
    }

    public function store(Request $request): JsonResponse
    {
        $input = $request->validate([
            'name' => ['required', 'string', 'min:2', 'max:120'],
            'email' => ['required', 'email', 'max:254'],
            'phone' => ['sometimes', 'nullable', 'string', 'max:64'],
            'password' => ['required', 'string', 'max:72', $this->passwordRule()],
            'role' => ['required', 'in:admin,manager,cashier,shareholder'],
            'account_status' => ['sometimes', 'in:active,disabled'],
            'permissions' => ['sometimes', 'array'],
            'permissions.*' => ['string', 'in:'.implode(',', self::AVAILABLE_PERMISSIONS)],
        ]);
        $actor = Api::actor($request);
        if ($actor['role'] !== 'admin' && $input['role'] === 'admin') {
            return Api::fail('Loan Processors cannot create Administrator accounts.', 403);
        }
        $email = mb_strtolower(trim($input['email']));

        return DB::transaction(function () use ($input, $actor, $email): JsonResponse {
            if (Sql::one('SELECT id FROM users WHERE lower(email) = lower(?)', [$email])) {
                return Api::fail('The submitted data is invalid.', 422, ['email' => ['An account with this email already exists.']]);
            }
            $id = Api::id('usr');
            $now = Api::now();
            $status = $input['account_status'] ?? 'active';
            $perms = array_values(array_unique($input['permissions'] ?? []));
            $hash = password_hash($input['password'], PASSWORD_DEFAULT);

            DB::table('users')->insert([
                'id' => $id,
                'auth_user_id' => 'local-'.Str::uuid(),
                'name' => trim($input['name']),
                'email' => $email,
                'phone' => isset($input['phone']) && trim((string) $input['phone']) !== '' ? trim((string) $input['phone']) : null,
                'password_hash' => $hash,
                'role' => $input['role'],
                'account_status' => $status,
                'permissions_json' => json_encode($perms, JSON_THROW_ON_ERROR),
                'version' => 1,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
            Sql::run('INSERT INTO role_user (user_id, role_id) VALUES (?, ?)', [$id, 'role-'.$input['role']]);
            if ($input['role'] === 'shareholder') {
                Membership::ensureForShareholder(['id' => $id, 'name' => trim($input['name']), 'email' => $email]);
            }
            Api::audit($actor, 'user.created', 'user', $id, [
                'email' => $email,
                'role' => $input['role'],
                'account_status' => $status,
            ]);

            return Api::ok('User account created successfully.', $this->findUser($id), null, 201);
        });
    }

    public function update(Request $request, string $id): JsonResponse
    {
        $input = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'min:2', 'max:120'],
            'email' => ['sometimes', 'required', 'email', 'max:254'],
            'phone' => ['sometimes', 'nullable', 'string', 'max:64'],
            'role' => ['sometimes', 'required', 'in:admin,manager,cashier,shareholder'],
            'account_status' => ['sometimes', 'required', 'in:active,disabled'],
            'permissions' => ['sometimes', 'array'],
            'permissions.*' => ['string', 'in:'.implode(',', self::AVAILABLE_PERMISSIONS)],
            'password' => ['sometimes', 'nullable', 'string', 'max:72', $this->passwordRule()],
            'version' => ['sometimes', 'integer', 'min:1'],
        ]);
        $actor = Api::actor($request);
        if ($id === $actor['id'] && (($input['account_status'] ?? null) === 'disabled')) {
            return Api::fail('You cannot disable your own account.', 400);
        }
        if ($actor['role'] !== 'admin' && (($input['role'] ?? null) === 'admin')) {
            return Api::fail('Loan Processors cannot assign the Administrator role.', 403);
        }

        return DB::transaction(function () use ($input, $actor, $id): JsonResponse {
            $before = $this->findUser($id);
            if (!$before || !empty($before['deleted_at'])) {
                return Api::fail('User not found.', 404);
            }
            if ($before['location_id'] !== null && isset($input['role']) && $input['role'] !== $before['role']) {
                return Api::fail('Branch staff accounts keep their assigned role.', 422);
            }
            if ($actor['role'] !== 'admin' && $before['role'] === 'admin') {
                return Api::fail('Loan Processors cannot modify Administrator accounts.', 403);
            }
            if (isset($input['version']) && (int) $before['version'] !== (int) $input['version']) {
                return Api::fail('Concurrent edit conflict: this user was modified by another admin. Reload and retry.', 409);
            }

            $updates = [];
            if (isset($input['name'])) {
                $updates['name'] = trim($input['name']);
            }
            if (isset($input['email'])) {
                $email = mb_strtolower(trim($input['email']));
                if (Sql::one('SELECT id FROM users WHERE lower(email) = lower(?) AND id <> ?', [$email, $id])) {
                    return Api::fail('The submitted data is invalid.', 422, ['email' => ['Email is already in use.']]);
                }
                $updates['email'] = $email;
            }
            if (array_key_exists('phone', $input)) {
                $updates['phone'] = trim((string) ($input['phone'] ?? '')) ?: null;
            }
            if (isset($input['role'])) {
                $updates['role'] = $input['role'];
            }
            if (isset($input['account_status'])) {
                $updates['account_status'] = $input['account_status'];
            }
            if (array_key_exists('permissions', $input)) {
                $updates['permissions_json'] = json_encode(array_values(array_unique($input['permissions'] ?? [])), JSON_THROW_ON_ERROR);
            }
            if (!empty($input['password'])) {
                $updates['password_hash'] = password_hash($input['password'], PASSWORD_DEFAULT);
            }
            $updates['version'] = ((int) $before['version']) + 1;
            $updates['updated_at'] = Api::now();

            DB::table('users')->where('id', $id)->update($updates);
            if (isset($input['role']) && $input['role'] !== $before['role']) {
                Sql::run('DELETE FROM role_user WHERE user_id = ?', [$id]);
                Sql::run('INSERT INTO role_user (user_id, role_id) VALUES (?, ?)', [$id, 'role-'.$input['role']]);
                if ($input['role'] === 'shareholder') {
                    Membership::ensureForShareholder(['id' => $id, 'name' => $updates['name'] ?? $before['name'], 'email' => $updates['email'] ?? $before['email']]);
                }
            }
            if (($input['account_status'] ?? null) === 'disabled') {
                Sessions::revokeAll($id);
            }

            $after = $this->findUser($id);
            $diffMeta = Api::diff($before, $after ?? []);
            if (!empty($input['password'])) {
                $diffMeta['password_changed'] = true;
            }
            Api::audit($actor, 'user.updated', 'user', $id, $diffMeta);

            return Api::ok('User updated successfully.', $after);
        });
    }

    public function cascadeInfo(string $id): JsonResponse
    {
        $user = $this->findUser($id);
        if (!$user) {
            return Api::fail('User not found.', 404);
        }
        $profileId = DB::table('shareholder_profiles')->where('user_id', $id)->value('id');

        return Api::ok('User dependency check completed.', [
            'user_id' => $id,
            'name' => $user['name'],
            'email' => $user['email'],
            'active_sessions' => (int) DB::table('user_sessions')->where('user_id', $id)->whereNull('revoked_at')->count(),
            'sales_recorded' => (int) DB::table('sales')->where('cashier_id', $id)->count(),
            'orders_count' => $profileId ? (int) DB::table('orders')->where('shareholder_id', $profileId)->count() : 0,
            'loans_count' => $profileId ? (int) DB::table('loans')->where('shareholder_id', $profileId)->count() : 0,
        ]);
    }

    public function destroy(Request $request, string $id): Response
    {
        $input = $request->validate(['confirm_password' => 'required|string']);
        $actor = Api::actor($request);
        if ($id === $actor['id']) {
            return Api::fail('You cannot delete your own administrator account.', 400);
        }
        $actorRow = Sql::one('SELECT password_hash FROM users WHERE id = ?', [$actor['id']]);
        if (!$actorRow || !LegacyPassword::verify($input['confirm_password'], $actorRow['password_hash'])) {
            return Api::fail('Incorrect password. Deletion aborted.', 403, ['confirm_password' => ['Password verification failed.']]);
        }

        return DB::transaction(function () use ($id, $actor): Response {
            $user = $this->findUser($id);
            if (!$user || !empty($user['deleted_at'])) {
                return Api::fail('User not found.', 404);
            }
            if ($actor['role'] !== 'admin' && $user['role'] === 'admin') {
                return Api::fail('Loan Processors cannot delete Administrator accounts.', 403);
            }
            $now = Api::now();
            DB::table('users')->where('id', $id)->update([
                'deleted_at' => $now,
                'account_status' => 'disabled',
                'version' => ((int) $user['version']) + 1,
                'updated_at' => $now,
            ]);
            Sessions::revokeAll($id);
            Api::audit($actor, 'user.soft_deleted', 'user', $id, ['email' => $user['email'], 'name' => $user['name']]);

            return response()->noContent();
        });
    }

    public function restore(Request $request, string $id): JsonResponse
    {
        $actor = Api::actor($request);

        return DB::transaction(function () use ($id, $actor): JsonResponse {
            $user = $this->findUser($id);
            if (!$user || empty($user['deleted_at'])) {
                return Api::fail('Deleted user not found.', 404);
            }
            if ($actor['role'] !== 'admin' && $user['role'] === 'admin') {
                return Api::fail('Loan Processors cannot restore Administrator accounts.', 403);
            }
            $now = Api::now();
            DB::table('users')->where('id', $id)->update([
                'deleted_at' => null,
                'account_status' => 'active',
                'version' => ((int) $user['version']) + 1,
                'updated_at' => $now,
            ]);
            Api::audit($actor, 'user.restored', 'user', $id, ['email' => $user['email']]);

            return Api::ok('User account restored.', $this->findUser($id));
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
        $ids = array_values(array_filter($input['ids'], static fn (string $uid) => $uid !== $actor['id']));
        if ($ids === []) {
            return Api::fail('No eligible target users selected (you cannot bulk-disable/delete yourself).', 400);
        }
        if ($actor['role'] !== 'admin') {
            $hasAdminTarget = DB::table('users')->whereIn('id', $ids)->where('role', 'admin')->exists();
            if ($hasAdminTarget) {
                return Api::fail('Loan Processors cannot bulk-modify Administrator accounts.', 403);
            }
        }
        if ($input['action'] === 'delete') {
            $actorRow = Sql::one('SELECT password_hash FROM users WHERE id = ?', [$actor['id']]);
            if (!$actorRow || !LegacyPassword::verify((string) ($input['confirm_password'] ?? ''), $actorRow['password_hash'])) {
                return Api::fail('Incorrect password. Bulk deletion aborted.', 403, ['confirm_password' => ['Password verification failed.']]);
            }
        }

        return DB::transaction(function () use ($input, $ids, $actor): JsonResponse {
            $now = Api::now();
            $query = DB::table('users')->whereIn('id', $ids)->whereNull('deleted_at');
            $affected = match ($input['action']) {
                'activate' => $query->update(['account_status' => 'active', 'updated_at' => $now]),
                'deactivate' => $query->update(['account_status' => 'disabled', 'updated_at' => $now]),
                'delete' => $query->update(['deleted_at' => $now, 'account_status' => 'disabled', 'updated_at' => $now]),
            };
            if ($input['action'] !== 'activate') {
                DB::table('user_sessions')->whereIn('user_id', $ids)->whereNull('revoked_at')->update(['revoked_at' => $now]);
            }
            Api::audit($actor, 'users.bulk_'.$input['action'], 'user', 'bulk', ['affected_count' => $affected, 'ids' => array_slice($ids, 0, 25)]);

            return Api::ok("Bulk {$input['action']} completed for {$affected} user(s).", ['affected_count' => $affected]);
        });
    }

    public function bulkImport(Request $request): JsonResponse
    {
        $input = $request->validate([
            'duplicate_mode' => ['sometimes', 'in:skip,update'],
            'rows' => ['required', 'array', 'min:1', 'max:200'],
            'rows.*' => ['array'],
        ]);
        $mode = $input['duplicate_mode'] ?? 'skip';
        $actor = Api::actor($request);

        return DB::transaction(function () use ($input, $mode, $actor): JsonResponse {
            $created = $updated = $skipped = $failed = 0;
            $failures = [];
            $now = Api::now();

            foreach ($input['rows'] as $idx => $raw) {
                $rowNum = is_numeric($raw['rowNumber'] ?? null) ? (int) $raw['rowNumber'] : $idx + 2;
                $v = Validator::make($raw, [
                    'name' => ['required', 'string', 'min:2', 'max:120'],
                    'email' => ['required', 'email', 'max:254'],
                    'role' => ['required', 'in:admin,manager,cashier,shareholder'],
                    'phone' => ['nullable', 'string', 'max:64'],
                    'password' => ['sometimes', 'nullable', 'string', 'min:8', 'max:72'],
                ]);
                if ($v->fails()) {
                    $failed++;
                    $failures[] = [
                        'rowNumber' => $rowNum,
                        'email' => (string) ($raw['email'] ?? '—'),
                        'reason' => $v->errors()->first(),
                    ];
                    continue;
                }
                $row = $v->validated();
                if ($actor['role'] !== 'admin' && $row['role'] === 'admin') {
                    $failed++;
                    $failures[] = [
                        'rowNumber' => $rowNum,
                        'email' => (string) ($row['email'] ?? '—'),
                        'reason' => 'Loan Processors cannot assign the Administrator role.',
                    ];
                    continue;
                }
                $email = mb_strtolower(trim($row['email']));
                $existing = Sql::one('SELECT id, name, role, location_id FROM users WHERE lower(email) = lower(?)', [$email]);
                if ($existing) {
                    if ($mode === 'skip') {
                        $skipped++;
                        continue;
                    }
                    if ($existing['location_id'] !== null && $row['role'] !== $existing['role']) {
                        $failed++;
                        $failures[] = ['rowNumber' => $rowNum, 'email' => $email, 'reason' => 'Branch staff accounts keep their assigned role.'];
                        continue;
                    }
                    if ($actor['role'] !== 'admin' && $existing['role'] === 'admin') {
                        $failed++;
                        $failures[] = [
                            'rowNumber' => $rowNum,
                            'email' => $email,
                            'reason' => 'Loan Processors cannot modify Administrator accounts.',
                        ];
                        continue;
                    }
                    DB::table('users')->where('id', $existing['id'])->update([
                        'name' => trim($row['name']),
                        'role' => $row['role'],
                        'phone' => isset($row['phone']) ? trim((string) $row['phone']) : null,
                        'updated_at' => $now,
                    ]);
                    Sql::run('DELETE FROM role_user WHERE user_id = ?', [$existing['id']]);
                    Sql::run('INSERT INTO role_user (user_id, role_id) VALUES (?, ?)', [$existing['id'], 'role-'.$row['role']]);
                    $updated++;
                    continue;
                }

                $id = Api::id('usr');
                $pwd = !empty($row['password']) ? $row['password'] : 'Argivit#'.bin2hex(random_bytes(4));
                DB::table('users')->insert([
                    'id' => $id,
                    'auth_user_id' => 'local-'.Str::uuid(),
                    'name' => trim($row['name']),
                    'email' => $email,
                    'phone' => isset($row['phone']) && trim((string) $row['phone']) !== '' ? trim((string) $row['phone']) : null,
                    'password_hash' => password_hash($pwd, PASSWORD_DEFAULT),
                    'role' => $row['role'],
                    'account_status' => 'active',
                    'permissions_json' => '[]',
                    'version' => 1,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
                Sql::run('INSERT INTO role_user (user_id, role_id) VALUES (?, ?)', [$id, 'role-'.$row['role']]);
                if ($row['role'] === 'shareholder') {
                    Membership::ensureForShareholder(['id' => $id, 'name' => trim($row['name']), 'email' => $email]);
                }
                $created++;
            }

            Api::audit($actor, 'users.bulk_imported', 'user', 'bulk', [
                'created' => $created, 'updated' => $updated, 'skipped' => $skipped, 'failed' => $failed,
            ]);

            return Api::ok("User import finished: {$created} created, {$updated} updated, {$skipped} skipped, {$failed} failed.", [
                'created_count' => $created,
                'updated_count' => $updated,
                'skipped_count' => $skipped,
                'failed_count' => $failed,
                'failures' => $failures,
            ], null, 201);
        });
    }

    public function analytics(string $id): JsonResponse
    {
        $user = $this->findUser($id);
        if (!$user) {
            return Api::fail('User not found.', 404);
        }

        $topFeatures = Sql::all(
            'SELECT module, feature, COUNT(*) AS hits, MAX(created_at) AS last_used_at FROM access_logs WHERE user_id = ? GROUP BY module, feature ORDER BY hits DESC LIMIT 10',
            [$id]
        );
        $topModules = Sql::all(
            'SELECT module, COUNT(*) AS hits FROM access_logs WHERE user_id = ? GROUP BY module ORDER BY hits DESC LIMIT 8',
            [$id]
        );
        $loginCount = (int) DB::table('audit_logs')->where('actor_id', $id)->where('action', 'auth.signed_in')->count();
        $totalActions = (int) DB::table('audit_logs')->where('actor_id', $id)->count();
        $auditTrail = DB::table('audit_logs')
            ->where(function ($q) use ($id): void {
                $q->where('actor_id', $id)->orWhere(function ($sub) use ($id): void {
                    $sub->where('entity_type', 'user')->where('entity_id', $id);
                });
            })
            ->orderByDesc('created_at')
            ->limit(30)
            ->get()
            ->map(static function (object $entry): object {
                $entry->metadata = json_decode($entry->metadata_json) ?? (object) [];
                unset($entry->metadata_json);

                return $entry;
            });

        return Api::ok('User activity analytics retrieved.', [
            'user' => $user,
            'last_active_at' => $user['last_active_at'],
            'login_count' => $loginCount,
            'total_audit_actions' => $totalActions,
            'top_modules' => $topModules,
            'top_features' => $topFeatures,
            'audit_logs' => $auditTrail,
        ]);
    }

    private function findUser(string $id): ?array
    {
        $row = Sql::one(
            'SELECT id, auth_user_id, name, email, phone, role, account_status, permissions_json, version, last_active_at, deleted_at, created_at, updated_at, location_id FROM users WHERE id = ?',
            [$id]
        );
        if (!$row) {
            return null;
        }
        $row['permissions'] = json_decode((string) ($row['permissions_json'] ?? '[]'), true) ?: [];
        $row['version'] = (int) ($row['version'] ?? 1);
        unset($row['permissions_json']);

        return $row;
    }

    private function passwordRule(): Password
    {
        $sec = SiteSettings::category('security');
        $rule = Password::min(max(8, (int) ($sec['min_password_length'] ?? 8)));
        if ($sec['require_uppercase'] ?? true) {
            $rule = $rule->mixedCase();
        }
        if ($sec['require_numbers'] ?? true) {
            $rule = $rule->numbers();
        }
        if ($sec['require_symbols'] ?? true) {
            $rule = $rule->symbols();
        }

        return $rule;
    }
}
