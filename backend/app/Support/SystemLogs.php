<?php

namespace App\Support;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Throwable;

final class SystemLogs
{
    public static function recordError(Throwable $error, ?Request $request = null, int $statusCode = 500, string $level = 'error'): void
    {
        try {
            $actor = $request ? Api::actor($request) : [];
            $id = (string) Str::uuid();
            DB::table('error_logs')->insert([
                'id' => $id,
                'level' => $level,
                'source' => 'backend',
                'message' => mb_substr($error->getMessage() ?: $error::class, 0, 2000),
                'exception_class' => $error::class,
                'stack_trace' => mb_substr($error->getTraceAsString(), 0, 8000),
                'method' => $request?->method(),
                'path' => $request ? mb_substr('/'.$request->path(), 0, 255) : null,
                'status_code' => $statusCode,
                'user_id' => $actor['id'] ?? null,
                'user_name' => $actor['name'] ?? null,
                'ip' => $request?->ip(),
                'created_at' => Api::now(),
            ]);

            if ($statusCode >= 500) {
                NotificationInbox::notifyAdminsCritical(
                    'err-'.$id,
                    'System error captured ('.$statusCode.')',
                    mb_substr($error->getMessage() ?: $error::class, 0, 180)
                );
            }
        } catch (Throwable) {
            // Never let error logging crash the error response.
        }
    }

    public static function recordClientError(Request $request, array $payload): string
    {
        $actor = Api::actor($request);
        $id = (string) Str::uuid();
        DB::table('error_logs')->insert([
            'id' => $id,
            'level' => $payload['level'] ?? 'error',
            'source' => 'frontend',
            'message' => mb_substr((string) ($payload['message'] ?? 'Frontend runtime error'), 0, 2000),
            'exception_class' => isset($payload['name']) ? mb_substr((string) $payload['name'], 0, 120) : 'ClientError',
            'stack_trace' => isset($payload['stack']) ? mb_substr((string) $payload['stack'], 0, 8000) : null,
            'method' => 'CLIENT',
            'path' => mb_substr((string) ($payload['path'] ?? '/'), 0, 255),
            'status_code' => 0,
            'user_id' => $actor['id'] ?? null,
            'user_name' => $actor['name'] ?? null,
            'ip' => $request->ip(),
            'created_at' => Api::now(),
        ]);

        return $id;
    }

    public static function recordAccess(
        Request $request,
        int $statusCode,
        int $durationMs,
        ?string $module = null,
        ?string $feature = null,
    ): void {
        try {
            $path = '/'.$request->path();
            $actor = Api::actor($request);
            $resolvedModule = $module ?? self::inferModule($path);
            $resolvedFeature = $feature ?? ($request->method().' '.$path);

            DB::table('access_logs')->insert([
                'id' => (string) Str::uuid(),
                'user_id' => $actor['id'] ?? null,
                'user_name' => $actor['name'] ?? null,
                'user_role' => $actor['role'] ?? null,
                'module' => mb_substr($resolvedModule, 0, 64),
                'feature' => mb_substr($resolvedFeature, 0, 120),
                'method' => $request->method(),
                'path' => mb_substr($path, 0, 255),
                'status_code' => $statusCode,
                'duration_ms' => max(0, $durationMs),
                'ip' => $request->ip(),
                'user_agent' => mb_substr((string) $request->userAgent(), 0, 255),
                'created_at' => Api::now(),
            ]);

            if (!empty($actor['id'])) {
                DB::table('users')->where('id', $actor['id'])->update(['last_active_at' => Api::now()]);
            }
        } catch (Throwable) {
            // Non-blocking telemetry
        }
    }

    private static function inferModule(string $path): string
    {
        return match (true) {
            str_contains($path, '/auth/') => 'auth',
            str_contains($path, '/products'), str_contains($path, '/inventory') => 'inventory',
            str_contains($path, '/pos/'), str_contains($path, '/sales') => 'pos',
            str_contains($path, '/orders') => 'orders',
            str_contains($path, '/shareholders') => 'shareholders',
            str_contains($path, '/loans') => 'loans',
            str_contains($path, '/reports'), str_contains($path, '/dashboard') => 'reports',
            str_contains($path, '/users'), str_contains($path, '/admin/') => 'admin',
            str_contains($path, '/notifications') => 'notifications',
            default => 'system',
        };
    }
}
