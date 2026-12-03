<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rules\Password;
use Illuminate\Validation\ValidationException;

final class BranchStaff
{
    public static function accountRules(string $prefix = ''): array
    {
        $settings = SiteSettings::category('security');
        $password = Password::min(max(8, (int) ($settings['min_password_length'] ?? 8)));
        if ($settings['require_uppercase'] ?? true) {
            $password->mixedCase();
        }
        if ($settings['require_numbers'] ?? true) {
            $password->numbers();
        }
        if ($settings['require_symbols'] ?? true) {
            $password->symbols();
        }

        return [
            $prefix.'name' => ['required', 'string', 'min:2', 'max:120'],
            $prefix.'email' => ['required', 'email', 'max:254'],
            $prefix.'phone' => ['nullable', 'string', 'max:64'],
            $prefix.'password' => ['required', 'string', 'max:72', $password],
        ];
    }

    /** Creates the account and role inside the caller's transaction. */
    public static function createAccount(array $input, string $role, string $location, array $actor, string $errorPrefix = ''): array
    {
        $email = mb_strtolower(trim($input['email']));
        Sql::one("SELECT pg_advisory_xact_lock(hashtext('argivit-auth:' || lower(?)))", [$email]);
        if (Sessions::userBy('email', $email)) {
            throw ValidationException::withMessages([$errorPrefix.'email' => ['An account with this email already exists.']]);
        }
        if (strlen($input['password']) > 72 || str_contains($input['password'], "\0")) {
            throw ValidationException::withMessages([$errorPrefix.'password' => ['Enter at most 72 bytes without null characters.']]);
        }
        $now = Api::now();
        $account = [
            'id' => Api::id('usr'),
            'name' => trim($input['name']),
            'email' => $email,
            'phone' => $input['phone'] ?? null,
            'role' => $role,
            'location_id' => $location,
            'account_status' => 'active',
            'created_at' => $now,
        ];
        DB::table('users')->insert($account + [
            'auth_user_id' => 'local-'.Str::uuid(),
            'password_hash' => password_hash($input['password'], PASSWORD_DEFAULT),
            'updated_at' => $now,
        ]);
        DB::table('role_user')->insert(['user_id' => $account['id'], 'role_id' => 'role-'.$role]);
        Api::audit($actor, 'branch.staff_created', 'user', $account['id'], ['role' => $role, 'location_id' => $location]);

        return $account;
    }

    public static function terminalForLocation(string $location): string
    {
        return $location === Catalog::MAIN_LOCATION ? Sales::DEFAULT_TERMINAL : 'TERMINAL-'.strtoupper(substr($location, 4));
    }

    public static function locationForTerminal(string $terminal): string
    {
        return DB::table('pos_terminals')->where('terminal_code', $terminal)->value('location_id') ?? Catalog::MAIN_LOCATION;
    }

    public static function terminalForSale(array $actor, ?string $requested = null): string
    {
        $location = $actor['location_id'] ?? Catalog::MAIN_LOCATION;
        $assigned = self::terminalForLocation($location);
        if ($actor['role'] === 'cashier' && $requested !== null && $requested !== $assigned) {
            // Older Main Branch registers may use existing terminal codes.
            abort_if(isset($actor['location_id']) || self::locationForTerminal($requested) !== $location, 403,
                'This cashier belongs to another terminal.');
        }

        return $requested ?? $assigned;
    }
}
