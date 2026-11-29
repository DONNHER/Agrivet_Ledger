<?php

namespace App\Http\Controllers;

use App\Support\Api;
use App\Support\Captcha;
use App\Support\SiteSettings;
use App\Support\Sql;
use App\Support\SystemLogs;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class ObservabilityController extends Controller
{
    public function captcha(): JsonResponse
    {
        return Api::ok('Security challenge generated.', Captcha::issue())->header('Cache-Control', 'no-store');
    }

    public function recordPageVisit(Request $request): JsonResponse
    {
        $input = $request->validate([
            'module' => 'required|string|max:64',
            'path' => 'required|string|max:255',
            'load_ms' => 'sometimes|integer|min:0|max:600000',
        ]);
        SystemLogs::recordAccess(
            $request,
            200,
            (int) ($input['load_ms'] ?? 0),
            $input['module'],
            'page.visit:'.$input['module']
        );

        return Api::ok('Page visit recorded.');
    }

    public function recordClientError(Request $request): JsonResponse
    {
        $input = $request->validate([
            'message' => 'required|string|max:2000',
            'name' => 'sometimes|nullable|string|max:120',
            'stack' => 'sometimes|nullable|string|max:8000',
            'path' => 'sometimes|nullable|string|max:255',
            'level' => 'sometimes|in:error,warning,critical',
        ]);
        $id = SystemLogs::recordClientError($request, $input);

        return Api::ok('Client error recorded.', ['id' => $id], null, 201);
    }

    public function errorLogs(Request $request): JsonResponse
    {
        $input = $request->validate([
            'q' => 'sometimes|nullable|string|max:200',
            'level' => 'sometimes|nullable|in:error,warning,critical',
            'source' => 'sometimes|nullable|in:backend,frontend',
            'after' => 'sometimes|date_format:Y-m-d',
            'before' => 'sometimes|date_format:Y-m-d',
        ]);
        $query = DB::table('error_logs');
        if (!empty($input['level'])) {
            $query->where('level', $input['level']);
        }
        if (!empty($input['source'])) {
            $query->where('source', $input['source']);
        }
        if (!empty($input['q'])) {
            $term = '%'.mb_strtolower(trim($input['q'])).'%';
            $query->whereRaw("lower(coalesce(message, '') || ' ' || coalesce(exception_class, '') || ' ' || coalesce(path, '') || ' ' || coalesce(user_name, '')) LIKE ?", [$term]);
        }
        if (!empty($input['after'])) {
            $query->where('created_at', '>=', $input['after']);
        }
        if (!empty($input['before'])) {
            $query->where('created_at', '<', CarbonImmutable::parse($input['before'], 'UTC')->addDay()->toDateString());
        }

        if ($request->query->has('page') || $request->query->has('per_page')) {
            $total = (int) (clone $query)->count();
            $perPage = min(100, max(1, (int) $request->query('per_page', 15) ?: 15));
            $page = max(1, (int) $request->query('page', 1));
            $offset = ($page - 1) * $perPage;
            $rows = $query->orderByDesc('created_at')->offset($offset)->limit($perPage)->get();

            return Api::ok('Error logs retrieved.', $rows, [
                'page' => $page, 'per_page' => $perPage, 'total' => $total,
                'total_pages' => max(1, (int) ceil($total / $perPage)), 'has_more' => $offset + $rows->count() < $total,
            ]);
        }

        return Api::ok('Error logs retrieved.', $query->orderByDesc('created_at')->limit(200)->get());
    }

    public function accessLogs(Request $request): JsonResponse
    {
        $input = $request->validate([
            'q' => 'sometimes|nullable|string|max:200',
            'module' => 'sometimes|nullable|string|max:64',
            'after' => 'sometimes|date_format:Y-m-d',
            'before' => 'sometimes|date_format:Y-m-d',
        ]);
        $query = DB::table('access_logs');
        if (!empty($input['module'])) {
            $query->where('module', $input['module']);
        }
        if (!empty($input['q'])) {
            $term = '%'.mb_strtolower(trim($input['q'])).'%';
            $query->whereRaw("lower(coalesce(user_name, '') || ' ' || coalesce(module, '') || ' ' || coalesce(feature, '') || ' ' || coalesce(path, '')) LIKE ?", [$term]);
        }
        if (!empty($input['after'])) {
            $query->where('created_at', '>=', $input['after']);
        }
        if (!empty($input['before'])) {
            $query->where('created_at', '<', CarbonImmutable::parse($input['before'], 'UTC')->addDay()->toDateString());
        }

        if ($request->query->has('page') || $request->query->has('per_page')) {
            $total = (int) (clone $query)->count();
            $perPage = min(100, max(1, (int) $request->query('per_page', 15) ?: 15));
            $page = max(1, (int) $request->query('page', 1));
            $offset = ($page - 1) * $perPage;
            $rows = $query->orderByDesc('created_at')->offset($offset)->limit($perPage)->get();

            return Api::ok('Access logs retrieved.', $rows, [
                'page' => $page, 'per_page' => $perPage, 'total' => $total,
                'total_pages' => max(1, (int) ceil($total / $perPage)), 'has_more' => $offset + $rows->count() < $total,
            ]);
        }

        return Api::ok('Access logs retrieved.', $query->orderByDesc('created_at')->limit(250)->get());
    }

    public function dashboardAnalytics(Request $request): JsonResponse
    {
        $actor = Api::actor($request);
        $isAdmin = ($actor['role'] ?? '') === 'admin';
        $range = $request->query('range', 'month');
        if (!in_array($range, ['today', 'week', 'month', 'custom'], true)) {
            $range = 'month';
        }

        $now = CarbonImmutable::now('UTC');
        if ($range === 'custom' && $request->query('start') && $request->query('end')) {
            try {
                $startDt = CarbonImmutable::parse((string) $request->query('start'), 'UTC')->startOfDay();
                $endDt = CarbonImmutable::parse((string) $request->query('end'), 'UTC')->endOfDay();
            } catch (\Throwable) {
                $startDt = $now->subDays(29)->startOfDay();
                $endDt = $now->endOfDay();
            }
        } else {
            $startDt = match ($range) {
                'today' => $now->startOfDay(),
                'week' => $now->subDays(6)->startOfDay(),
                default => $now->subDays(29)->startOfDay(),
            };
            $endDt = $now->endOfDay();
        }

        $startIso = $startDt->format('Y-m-d\TH:i:s.v\Z');
        $endIso = $endDt->format('Y-m-d\TH:i:s.v\Z');
        $dates = [$startIso, $endIso];

        // 1. User Statistics
        $totalUsers = (int) DB::table('users')->whereNull('deleted_at')->count();
        $activeThreshold = $now->subMinutes(30)->format('Y-m-d\TH:i:s.v\Z');
        $activeNow = (int) DB::table('user_sessions')
            ->whereNull('revoked_at')
            ->where('expires_at', '>', $now->format('Y-m-d\TH:i:s.v\Z'))
            ->where('last_active_at', '>=', $activeThreshold)
            ->distinct('user_id')
            ->count('user_id');

        $newRegistrations = (int) DB::table('users')
            ->whereNull('deleted_at')
            ->where('created_at', '>=', $startIso)
            ->where('created_at', '<=', $endIso)
            ->count();

        $usersByRole = Sql::all(
            'SELECT role, COUNT(*) AS count FROM users WHERE deleted_at IS NULL GROUP BY role ORDER BY count DESC'
        );

        $regRows = Sql::all(
            'SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS registrations FROM users WHERE deleted_at IS NULL AND created_at >= ? AND created_at <= ? GROUP BY substr(created_at, 1, 10) ORDER BY day ASC',
            $dates
        );

        // 2. Transaction Overview Time-Series (Daily buckets across range)
        $salesSeries = Sql::all(
            "SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS sales_count, CAST(ROUND(CAST(COALESCE(SUM(total), 0) AS NUMERIC), 2) AS DOUBLE PRECISION) AS revenue FROM sales WHERE status <> 'returned' AND created_at >= ? AND created_at <= ? GROUP BY substr(created_at, 1, 10) ORDER BY day ASC",
            $dates
        );
        $loanSeries = Sql::all(
            'SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS loan_count, CAST(ROUND(CAST(COALESCE(SUM(principal), 0) AS NUMERIC), 2) AS DOUBLE PRECISION) AS loan_volume FROM loans WHERE created_at >= ? AND created_at <= ? GROUP BY substr(created_at, 1, 10) ORDER BY day ASC',
            $dates
        );

        $byDay = [];
        foreach ($salesSeries as $row) {
            $d = (string) $row['day'];
            $byDay[$d] = [
                'date' => $d,
                'revenue' => (float) $row['revenue'],
                'sales_count' => (int) $row['sales_count'],
                'loan_volume' => 0.0,
                'loan_count' => 0,
            ];
        }
        foreach ($loanSeries as $row) {
            $d = (string) $row['day'];
            $byDay[$d] ??= ['date' => $d, 'revenue' => 0.0, 'sales_count' => 0, 'loan_volume' => 0.0, 'loan_count' => 0];
            $byDay[$d]['loan_volume'] = (float) $row['loan_volume'];
            $byDay[$d]['loan_count'] = (int) $row['loan_count'];
        }
        ksort($byDay);

        // 3. Recent Activities Feed
        $recentActivities = $isAdmin
            ? DB::table('audit_logs')->orderByDesc('created_at')->limit(15)->get([
                'id', 'actor_name', 'action', 'entity_type', 'entity_id', 'created_at',
            ])->all()
            : DB::table('audit_logs')
                ->whereNotLike('action', 'admin.%')
                ->whereNotLike('action', 'auth.suspicious%')
                ->orderByDesc('created_at')
                ->limit(12)
                ->get(['id', 'actor_name', 'action', 'entity_type', 'entity_id', 'created_at'])
                ->all();

        // 4. Admin-only System Health & Performance Metrics
        $systemHealth = null;
        $performanceMetrics = null;
        if ($isAdmin) {
            $dbPath = DB::connection()->getDatabaseName();
            $dbSize = DB::connection()->getDriverName() === 'pgsql'
                ? (int) (Sql::one('SELECT pg_database_size(current_database()) AS size')['size'] ?? 0)
                : (is_file($dbPath) ? (int) filesize($dbPath) : 0);

            $diskTotal = @disk_total_space(storage_path()) ?: 0;
            $diskFree = @disk_free_space(storage_path()) ?: 0;
            $diskUsed = max(0, $diskTotal - $diskFree);
            $diskPct = $diskTotal > 0 ? round(($diskUsed / $diskTotal) * 100, 1) : 0.0;

            $uptimeSeconds = null;
            if (is_readable('/proc/uptime')) {
                $parts = explode(' ', trim((string) @file_get_contents('/proc/uptime')));
                if (isset($parts[0]) && is_numeric($parts[0])) {
                    $uptimeSeconds = (int) floor((float) $parts[0]);
                }
            }

            $systemHealth = [
                'database_size_bytes' => $dbSize,
                'storage_total_bytes' => (int) $diskTotal,
                'storage_used_bytes' => (int) $diskUsed,
                'storage_free_bytes' => (int) $diskFree,
                'storage_used_percent' => $diskPct,
                'storage_warning' => $diskPct >= 85.0,
                'uptime_seconds' => $uptimeSeconds,
                'php_version' => PHP_VERSION,
                'laravel_version' => app()->version(),
                'maintenance_mode' => (bool) (SiteSettings::category('maintenance')['enabled'] ?? false),
            ];

            $since24h = $now->subHours(24)->format('Y-m-d\TH:i:s.v\Z');
            $reqStats = Sql::one(
                "SELECT COUNT(*) AS total, COALESCE(AVG(duration_ms), 0) AS avg_api_ms, SUM(CASE WHEN status_code >= 500 THEN 1 ELSE 0 END) AS server_errors FROM access_logs WHERE created_at >= ? AND feature NOT LIKE 'page.visit:%'",
                [$since24h]
            );
            $pageStats = Sql::one(
                "SELECT COALESCE(AVG(duration_ms), 0) AS avg_page_ms, COUNT(*) AS visits FROM access_logs WHERE created_at >= ? AND feature LIKE 'page.visit:%'",
                [$since24h]
            );
            $err24h = (int) DB::table('error_logs')->where('created_at', '>=', $since24h)->count();
            $totalReq = (int) ($reqStats['total'] ?? 0);
            $errorRate = $totalReq > 0 ? round(($err24h / $totalReq) * 100, 2) : 0.0;

            $performanceMetrics = [
                'avg_api_latency_ms' => round((float) ($reqStats['avg_api_ms'] ?? 0), 1),
                'avg_page_load_ms' => round((float) ($pageStats['avg_page_ms'] ?? 0), 1),
                'requests_24h' => $totalReq,
                'page_visits_24h' => (int) ($pageStats['visits'] ?? 0),
                'errors_24h' => $err24h,
                'error_rate_percent' => $errorRate,
            ];
        }

        return Api::ok('Dashboard analytics generated.', [
            'range' => $range,
            'start_iso' => $startIso,
            'end_iso' => $endIso,
            'refreshed_at' => Api::now(),
            'user_stats' => [
                'total_users' => $totalUsers,
                'active_now' => max(1, $activeNow),
                'new_registrations' => $newRegistrations,
                'by_role' => $usersByRole,
                'registrations_series' => $regRows,
            ],
            'transaction_series' => array_values($byDay),
            'recent_activities' => $recentActivities,
            'system_health' => $systemHealth,
            'performance_metrics' => $performanceMetrics,
        ]);
    }
}
