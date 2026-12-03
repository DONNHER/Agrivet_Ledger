<?php

namespace App\Http\Controllers;

use App\Support\Api;
use App\Support\BranchStaff;
use App\Support\Sql;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

final class BranchStaffController
{
    public function index(Request $request): JsonResponse
    {
        $location = Api::actor($request)['location_id'] ?? null;
        abort_unless($location !== null, 403);
        $branch = Sql::one('SELECT id, name, address FROM inventory_locations WHERE id = ?', [$location]);
        $cashiers = Sql::all(<<<'SQL'
            SELECT id, name, email, phone, account_status FROM users
            WHERE location_id = ? AND role = 'cashier' AND deleted_at IS NULL
            ORDER BY name, id
            SQL, [$location]);

        return Api::ok('Branch staff retrieved.', ['branch' => $branch, 'cashiers' => $cashiers]);
    }

    public function store(Request $request): JsonResponse
    {
        $actor = Api::actor($request);
        $location = $actor['location_id'] ?? null;
        abort_unless($location !== null, 403);
        $input = $request->validate([...BranchStaff::accountRules(), 'role' => 'prohibited', 'location_id' => 'prohibited']);

        try {
            $cashier = DB::transaction(fn () => BranchStaff::createAccount($input, 'cashier', $location, $actor));
        } catch (UniqueConstraintViolationException $error) {
            if (DB::table('users')->whereRaw('LOWER(email) = LOWER(?)', [$input['email']])->exists()) {
                throw ValidationException::withMessages(['email' => ['An account with this email already exists.']]);
            }
            throw $error;
        }

        return Api::ok('Cashier account created.', $cashier, null, 201);
    }
}
