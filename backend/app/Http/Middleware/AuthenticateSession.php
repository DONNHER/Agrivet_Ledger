<?php

namespace App\Http\Middleware;

use App\Http\Controllers\CommerceController;
use App\Support\Api;
use App\Support\Sales;
use App\Support\Sessions;
use App\Support\Sql;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

final class AuthenticateSession
{
    public function handle(Request $request, Closure $next): Response
    {
        $token = $request->bearerToken();
        if (!$token) {
            return Api::fail('Authentication required.', 401);
        }

        if (str_starts_with($token, 'pos-sync-')) {
            $isBatch = $request->isMethod('POST') && $request->is('api/v1/sync/batches');
            $isCatalog = $request->isMethod('GET') && $request->is('api/v1/pos/sync/catalog');
            $isReceiptHistory = $request->isMethod('GET') && $request->is('api/v1/pos/sync/receipts');
            $isPickupLookup = config('argivit.pos_device_pickup')
                && $request->isMethod('GET') && $request->is('api/v1/pos/orders/scan/*');
            $isPickupCheckout = config('argivit.pos_device_pickup')
                && $request->isMethod('POST') && $request->is('api/v1/pos/orders/*/fulfill');
            $registerLedgerActions = match ($request->method()) {
                'GET' => ['sales', 'returns', 'showReturnApproval'],
                'POST' => ['createReturnApproval', 'cancelReturnApproval', 'returnSale'],
                default => [],
            };
            $route = $request->route();
            $isRegisterLedger = config('argivit.pos_device_pickup')
                && $route?->getControllerClass() === CommerceController::class
                && in_array($route->getActionMethod(), $registerLedgerActions, true);
            if (!$isBatch && !$isCatalog && !$isReceiptHistory && !$isPickupLookup && !$isPickupCheckout && !$isRegisterLedger) {
                return Api::fail('This credential is limited to enrolled register operations.', 403);
            }
            $credential = DB::table('cashier_sync_credentials')->where('token_digest', hash('sha256', $token))
                ->where('expires_at', '>', Api::now())->first();
            $actor = $credential ? Sessions::userBy('id', $credential->user_id) : null;
            $passwordHash = $actor ? DB::table('users')->where('id', $actor['id'])->value('password_hash') : null;
            if (!$actor || $actor['role'] !== 'cashier' || !is_string($passwordHash)
                || !hash_equals($credential->password_version, hash('sha256', $passwordHash))) {
                return Api::fail('Register enrollment is expired or unavailable.', 401);
            }
            if ($credential->terminal_id !== ($actor['terminal_id'] ?? Sales::DEFAULT_TERMINAL)) {
                return Api::fail('Renew register enrollment for the assigned terminal.', 401);
            }
            if (($isBatch || $isPickupCheckout) && $request->input('terminal_id') !== $credential->terminal_id) {
                return Api::fail('This credential belongs to another terminal.', 403);
            }
            if ($isPickupCheckout && $request->input('payment_method', 'cash') !== 'cash') {
                return Api::fail('Enrolled registers can only record cash payments.', 403);
            }
            if ($isReceiptHistory || $isRegisterLedger) {
                $request->attributes->set('argivit.register_terminal', $credential->terminal_id);
            }
        } elseif ($claims = Sessions::internal($token)) {
            $session = Sql::one('SELECT id, expires_at, revoked_at, remembered, last_active_at FROM user_sessions WHERE id = ? AND user_id = ?',
                [$claims['jti'], $claims['sub']]);
            if (!$session || $session['revoked_at']) {
                return Api::fail('Session has been revoked. Please sign in again.', 401);
            }
            if ($session['expires_at'] <= Api::now()) {
                return Api::fail('Session has expired.', 401);
            }
            $actor = Sessions::userBy('id', $claims['sub']);
            if ($actor && $actor['account_status'] === 'active') {
                $status = Sessions::describe(Sessions::activateLegacy($session), $actor['role']);
                if ($status['expires_at'] <= Api::now()) {
                    return Api::fail('Your session expired due to inactivity. Sign in again.', 401);
                }
                $request->attributes->set('argivit.session_status', $status);
            }
            $request->attributes->set('argivit.session', $claims['jti']);
            if (isset($claims['impersonated_by'])) {
                $impersonator = (array) $claims['impersonated_by'];
                $admin = Sessions::userBy('id', $impersonator['id'] ?? '');
                $originId = $claims['impersonation_origin'] ?? null;
                $origin = is_string($originId) && $admin && $admin['role'] === 'admin' && $admin['account_status'] === 'active'
                    ? Sessions::validOrigin($originId, $admin) : null;
                if ($origin === null) {
                    return Api::fail('This impersonation session has ended.', 401);
                }
                $status = $request->attributes->get('argivit.session_status');
                if ($status !== null) {
                    $request->attributes->set('argivit.session_status', Sessions::combineImpersonation($status, Sessions::describe($origin, $admin['role'])));
                }
                $request->attributes->set('argivit.impersonator', $impersonator);
                $request->attributes->set('argivit.impersonation_origin', $originId);
            }
        } else {
            $identity = Sessions::external($token);
            if (!$identity) {
                return Api::fail('Invalid or expired authentication token.', 401);
            }
            $actor = Sessions::userBy('auth_user_id', $identity['sub']);
        }

        if (!$actor || !empty($actor['deleted_at'])) {
            return Api::fail('Authenticated user record not found.', 401);
        }
        if ($actor['account_status'] !== 'active') {
            return Api::fail('Your account has been disabled by an administrator.', 403);
        }
        if (($actor['role'] ?? '') !== 'admin' && !$request->is('api/v1/auth/me', 'api/v1/auth/logout')) {
            $maintenance = \App\Support\SiteSettings::category('maintenance');
            if (!empty($maintenance['enabled'])) {
                return Api::fail(
                    (string) ($maintenance['message'] ?: 'System is currently in maintenance mode.'),
                    503
                );
            }
        }
        if ($actor['role'] === 'cashier' && isset($actor['terminal_id'])) {
            $request->attributes->set('argivit.register_terminal', $actor['terminal_id']);
        }
        $request->attributes->set('argivit.actor', $actor);

        return $next($request);
    }
}
