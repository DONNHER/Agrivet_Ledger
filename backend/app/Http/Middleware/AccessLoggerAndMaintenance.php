<?php

namespace App\Http\Middleware;

use App\Support\Api;
use App\Support\SiteSettings;
use App\Support\SystemLogs;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class AccessLoggerAndMaintenance
{
    public function handle(Request $request, Closure $next): Response
    {
        if (filter_var(env('FORCE_HTTPS', false), FILTER_VALIDATE_BOOLEAN)
            && app()->environment('production')
            && !$request->isSecure()
            && strtolower((string) $request->header('X-Forwarded-Proto')) !== 'https') {
            return Api::fail('HTTPS is required for API requests.', 426);
        }

        $started = hrtime(true);
        $response = $next($request);
        $durationMs = (int) round((hrtime(true) - $started) / 1_000_000);

        if ($this->shouldLogAccess($request)) {
            SystemLogs::recordAccess($request, $response->getStatusCode(), $durationMs);
        }

        return $response;
    }

    private function shouldLogAccess(Request $request): bool
    {
        if (!$request->is('api/v1/*')) {
            return false;
        }
        // Skip noisy heartbeat/SSE/telemetry self-logging endpoints
        if ($request->is(
            'api/v1/health',
            'api/v1/notifications/events',
            'api/v1/auth/session/activity',
            'api/v1/telemetry/*',
            'api/v1/admin/access-logs',
            'api/v1/admin/error-logs',
        )) {
            return false;
        }

        return true;
    }
}
