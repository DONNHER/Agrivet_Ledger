<?php

namespace App\Http\Controllers;

use App\Support\Api;
use App\Support\Sql;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;
use Illuminate\Support\Facades\Validator;

final class ReportsController
{
    public function overview(Request $request): JsonResponse
    {
        $period = $request->query('period');
        if (!in_array($period, ['daily', 'weekly', 'monthly', 'annually'], true)) {
            $period = 'monthly';
        }
        [$start, $end, $label] = $this->range($period);
        $dates = [$start, $end];
        $saleDateRange = Sql::dateRange('s.created_at');
        $sales = $this->sales($dates);
        $loans = $this->loans($dates);
        $inventory = Sql::one(<<<'SQL'
            SELECT COALESCE(SUM(ib.quantity_base * p.cost_price), 0) AS total_cost_value,
                   COALESCE(SUM(ib.quantity_base), 0) AS total_base_units
            FROM inventory_balances ib JOIN products p ON p.id = ib.product_id
            SQL);
        $verifiedCapital = Sql::one("SELECT COALESCE(SUM(amount), 0) AS total FROM share_capital_payments WHERE status = 'verified'")['total'];

        return Api::ok('Reports overview generated.', [
            'period' => $period,
            'period_label' => $label,
            'start_iso' => $start,
            'end_iso' => $end,
            'kpis' => [
                'total_revenue' => $sales['total_revenue'],
                'sales_count' => $sales['sales_count'],
                'inventory_value' => round((float) $inventory['total_cost_value'], 2),
                'inventory_base_kg' => round((float) $inventory['total_base_units'], 4),
                'verified_share_capital' => round((float) $verifiedCapital, 2),
                'loan_portfolio_principal' => $loans['total_principal'],
                'loan_count' => $loans['total_loans'],
                'pending_docs' => (int) Sql::one("SELECT COUNT(*) AS count FROM shareholder_documents WHERE review_status = 'pending'")['count'],
                'pending_loan_apps' => (int) Sql::one("SELECT COUNT(*) AS count FROM loan_applications WHERE status IN ('submitted', 'under_review')")['count'],
                'open_sync_conflicts' => (int) Sql::one("SELECT COUNT(*) AS count FROM sync_conflicts WHERE resolution_status = 'open'")['count'],
            ],
            'sales_by_category' => Sql::all(<<<SQL
                SELECT c.name AS category, CAST(ROUND(CAST(COALESCE(SUM(si.line_total), 0) AS NUMERIC), 2) AS DOUBLE PRECISION) AS revenue
                FROM sale_items si JOIN sales s ON s.id = si.sale_id
                JOIN products p ON p.id = si.product_id JOIN categories c ON c.id = p.category_id
                WHERE s.status <> 'returned' AND {$saleDateRange}
                GROUP BY c.name ORDER BY revenue DESC
                SQL, $dates),
            'stock_by_category' => Sql::all(<<<'SQL'
                SELECT c.name AS category, COALESCE(SUM(ib.quantity_base), 0) AS quantity_base,
                       COALESCE(SUM(ib.quantity_base * p.cost_price), 0) AS cost_value
                FROM products p JOIN categories c ON c.id = p.category_id
                LEFT JOIN inventory_balances ib ON ib.product_id = p.id
                GROUP BY c.id
                SQL),
            'pos_report' => $sales,
            'loans_report' => $loans,
        ]);
    }

    public function exportLogs(): JsonResponse
    {
        return Api::ok('Export logs retrieved.', Sql::all('SELECT * FROM export_logs ORDER BY created_at DESC LIMIT 30'));
    }

    public function logExport(Request $request): JsonResponse
    {
        $validator = Validator::make($request->all(), [
            'export_type' => ['required', 'string'],
            'format' => ['required', 'in:xlsx,csv,pdf,json'],
            'period' => ['required', 'string'],
            'row_count' => ['sometimes', 'required', 'integer', 'min:0'],
            'filters' => ['sometimes', 'array'],
        ]);
        if ($validator->fails()) {
            return Api::fail('Invalid export log payload.', 422, $validator->errors()->toArray());
        }
        $input = $validator->validated() + ['row_count' => 0];
        $actor = Api::actor($request);
        $id = Api::id('exp');
        $now = Api::now();

        DB::transaction(function () use ($input, $actor, $id, $now): void {
            Sql::run(<<<'SQL'
                INSERT INTO export_logs (id, export_type, format, period, filters_json, row_count, status, user_id, user_name, created_at)
                VALUES (?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?)
                SQL, [
                $id, $input['export_type'], $input['format'], $input['period'],
                json_encode((object) ($input['filters'] ?? []), JSON_THROW_ON_ERROR),
                $input['row_count'], $actor['id'], $actor['name'], $now,
            ]);
            Api::audit($actor, 'report.exported', 'export_log', $id, [
                'export_type' => $input['export_type'], 'format' => $input['format'],
                'period' => $input['period'], 'row_count' => $input['row_count'],
            ]);
        });

        return Api::ok('Export logged.', ['id' => $id, 'created_at' => $now], null, 201);
    }

    public function userActivity(Request $request): JsonResponse
    {
        $input = $request->validate([
            'start' => 'sometimes|date_format:Y-m-d',
            'end' => 'sometimes|date_format:Y-m-d',
            'role' => 'sometimes|nullable|in:admin,manager,cashier,shareholder',
            'action' => 'sometimes|nullable|string|max:100',
        ]);
        $start = ($input['start'] ?? now('UTC')->subDays(30)->toDateString()).'T00:00:00.000Z';
        $end = ($input['end'] ?? now('UTC')->toDateString()).'T23:59:59.999Z';

        $query = DB::table('audit_logs as a')
            ->leftJoin('users as u', 'u.id', '=', 'a.actor_id')
            ->where('a.created_at', '>=', $start)
            ->where('a.created_at', '<=', $end);

        if (!empty($input['role'])) {
            $query->where('u.role', $input['role']);
        }
        if (!empty($input['action'])) {
            $query->whereRaw('lower(a.action) LIKE ?', ['%'.mb_strtolower(trim($input['action'])).'%']);
        }

        $rows = $query->orderByDesc('a.created_at')->limit(300)->get([
            'a.id', 'a.actor_id', 'a.actor_name', 'u.role as actor_role',
            'a.action', 'a.entity_type', 'a.entity_id', 'a.created_at',
        ]);

        $byRole = [];
        $byAction = [];
        foreach ($rows as $row) {
            $r = $row->actor_role ?? 'system';
            $byRole[$r] = ($byRole[$r] ?? 0) + 1;
            $prefix = explode('.', (string) $row->action)[0];
            $byAction[$prefix] = ($byAction[$prefix] ?? 0) + 1;
        }

        return Api::ok('User activity report generated.', [
            'start' => substr($start, 0, 10),
            'end' => substr($end, 0, 10),
            'total_events' => $rows->count(),
            'by_role' => array_map(static fn ($k, $v) => ['role' => $k, 'count' => $v], array_keys($byRole), $byRole),
            'by_category' => array_map(static fn ($k, $v) => ['category' => $k, 'count' => $v], array_keys($byAction), $byAction),
            'rows' => $rows,
        ]);
    }

    public function systemUsage(Request $request): JsonResponse
    {
        $period = $request->query('period', 'monthly');
        if (!in_array($period, ['monthly', 'quarterly', 'yearly'], true)) {
            $period = 'monthly';
        }
        $now = \Carbon\CarbonImmutable::now('UTC');
        $start = match ($period) {
            'quarterly' => $now->subMonths(3)->startOfDay(),
            'yearly' => $now->subYear()->startOfDay(),
            default => $now->subDays(29)->startOfDay(),
        };
        $startIso = $start->format('Y-m-d\TH:i:s.v\Z');
        $bucketLen = $period === 'yearly' ? 7 : 10; // YYYY-MM or YYYY-MM-DD

        $accessBuckets = Sql::all(
            "SELECT substr(created_at, 1, {$bucketLen}) AS bucket, COUNT(*) AS requests, COUNT(DISTINCT user_id) AS active_users, ROUND(AVG(duration_ms), 1) AS avg_latency_ms FROM access_logs WHERE created_at >= ? GROUP BY substr(created_at, 1, {$bucketLen}) ORDER BY bucket ASC",
            [$startIso]
        );
        $errorBuckets = Sql::all(
            "SELECT substr(created_at, 1, {$bucketLen}) AS bucket, COUNT(*) AS errors FROM error_logs WHERE created_at >= ? GROUP BY substr(created_at, 1, {$bucketLen}) ORDER BY bucket ASC",
            [$startIso]
        );
        $salesBuckets = Sql::all(
            "SELECT substr(created_at, 1, {$bucketLen}) AS bucket, COUNT(*) AS sales_count, CAST(ROUND(CAST(COALESCE(SUM(total), 0) AS NUMERIC), 2) AS DOUBLE PRECISION) AS revenue FROM sales WHERE status <> 'returned' AND created_at >= ? GROUP BY substr(created_at, 1, {$bucketLen}) ORDER BY bucket ASC",
            [$startIso]
        );

        $map = [];
        foreach ($accessBuckets as $r) {
            $b = (string) $r['bucket'];
            $map[$b] = [
                'bucket' => $b,
                'requests' => (int) $r['requests'],
                'active_users' => (int) $r['active_users'],
                'avg_latency_ms' => (float) $r['avg_latency_ms'],
                'errors' => 0,
                'sales_count' => 0,
                'revenue' => 0.0,
            ];
        }
        foreach ($errorBuckets as $r) {
            $b = (string) $r['bucket'];
            $map[$b] ??= ['bucket' => $b, 'requests' => 0, 'active_users' => 0, 'avg_latency_ms' => 0.0, 'errors' => 0, 'sales_count' => 0, 'revenue' => 0.0];
            $map[$b]['errors'] = (int) $r['errors'];
        }
        foreach ($salesBuckets as $r) {
            $b = (string) $r['bucket'];
            $map[$b] ??= ['bucket' => $b, 'requests' => 0, 'active_users' => 0, 'avg_latency_ms' => 0.0, 'errors' => 0, 'sales_count' => 0, 'revenue' => 0.0];
            $map[$b]['sales_count'] = (int) $r['sales_count'];
            $map[$b]['revenue'] = (float) $r['revenue'];
        }
        ksort($map);

        $topModules = Sql::all(
            'SELECT module, COUNT(*) AS hits FROM access_logs WHERE created_at >= ? GROUP BY module ORDER BY hits DESC LIMIT 10',
            [$startIso]
        );

        return Api::ok('System usage statistics generated.', [
            'period' => $period,
            'start_iso' => $startIso,
            'end_iso' => Api::now(),
            'series' => array_values($map),
            'top_modules' => $topModules,
            'totals' => [
                'total_requests' => array_sum(array_column($map, 'requests')),
                'total_errors' => array_sum(array_column($map, 'errors')),
                'total_sales' => array_sum(array_column($map, 'sales_count')),
                'total_revenue' => round(array_sum(array_column($map, 'revenue')), 2),
            ],
        ]);
    }

    public function customReport(Request $request): JsonResponse
    {
        $input = $request->validate([
            'dataset' => 'required|in:sales,loans,inventory,users,audit',
            'start' => 'sometimes|nullable|date_format:Y-m-d',
            'end' => 'sometimes|nullable|date_format:Y-m-d',
            'status' => 'sometimes|nullable|string|max:40',
            'category_id' => 'sometimes|nullable|string|max:64',
            'role' => 'sometimes|nullable|string|max:32',
        ]);
        $actor = Api::actor($request);
        if (in_array($input['dataset'], ['users', 'audit'], true) && ($actor['role'] ?? '') !== 'admin') {
            return Api::fail('Only administrators can build reports on users or audit trails.', 403);
        }

        $startIso = !empty($input['start']) ? $input['start'].'T00:00:00.000Z' : null;
        $endIso = !empty($input['end']) ? $input['end'].'T23:59:59.999Z' : null;

        $rows = match ($input['dataset']) {
            'sales' => (function () use ($startIso, $endIso, $input) {
                $q = DB::table('sales as s')->leftJoin('users as u', 'u.id', '=', 's.cashier_id');
                if ($startIso) {
                    $q->where('s.created_at', '>=', $startIso);
                }
                if ($endIso) {
                    $q->where('s.created_at', '<=', $endIso);
                }
                if (!empty($input['status'])) {
                    $q->where('s.status', $input['status']);
                }

                return $q->orderByDesc('s.created_at')->limit(500)->get([
                    's.sale_number', 'u.name as cashier_name', 's.payment_method', 's.source', 's.status', 's.total', 's.created_at',
                ])->all();
            })(),
            'loans' => (function () use ($startIso, $endIso, $input) {
                $q = DB::table('loans as l')->join('shareholder_profiles as sp', 'sp.id', '=', 'l.shareholder_id');
                if ($startIso) {
                    $q->where('l.created_at', '>=', $startIso);
                }
                if ($endIso) {
                    $q->where('l.created_at', '<=', $endIso);
                }
                if (!empty($input['status'])) {
                    $q->where('l.status', $input['status']);
                }

                return $q->orderByDesc('l.created_at')->limit(500)->get([
                    'l.loan_number', 'sp.membership_number', 'l.principal', 'l.interest_rate', 'l.interest_amount', 'l.term_months', 'l.status', 'l.created_at',
                ])->all();
            })(),
            'inventory' => (function () use ($input) {
                $q = DB::table('products as p')
                    ->join('categories as c', 'c.id', '=', 'p.category_id')
                    ->leftJoinSub(
                        DB::table('inventory_balances')->selectRaw('product_id, SUM(quantity_base) AS quantity_base')->groupBy('product_id'),
                        'ib', 'ib.product_id', '=', 'p.id',
                    )
                    ->whereNull('p.deleted_at');
                if (!empty($input['status'])) {
                    $q->where('p.status', $input['status']);
                }
                if (!empty($input['category_id'])) {
                    $q->where('p.category_id', $input['category_id']);
                }

                return $q->orderBy('p.name')->limit(500)->get([
                    'p.sku', 'p.name', 'c.name as category', 'p.cost_price', 'ib.quantity_base as stock_kg', 'p.status',
                ])->all();
            })(),
            'users' => (function () use ($input) {
                $q = DB::table('users')->whereNull('deleted_at');
                if (!empty($input['role'])) {
                    $q->where('role', $input['role']);
                }
                if (!empty($input['status'])) {
                    $q->where('account_status', $input['status']);
                }

                return $q->orderByDesc('created_at')->limit(500)->get([
                    'name', 'email', 'phone', 'role', 'account_status', 'last_active_at', 'created_at',
                ])->all();
            })(),
            'audit' => (function () use ($startIso, $endIso) {
                $q = DB::table('audit_logs');
                if ($startIso) {
                    $q->where('created_at', '>=', $startIso);
                }
                if ($endIso) {
                    $q->where('created_at', '<=', $endIso);
                }

                return $q->orderByDesc('created_at')->limit(500)->get([
                    'action', 'actor_name', 'entity_type', 'entity_id', 'created_at',
                ])->all();
            })(),
        };

        return Api::ok('Custom report generated.', [
            'dataset' => $input['dataset'],
            'row_count' => count($rows),
            'rows' => $rows,
        ]);
    }

    public function schedules(): JsonResponse
    {
        $rows = DB::table('scheduled_reports')->orderByDesc('created_at')->get()->map(static function (object $r): object {
            $r->filters = json_decode((string) $r->filters_json, true) ?: [];
            unset($r->filters_json);

            return $r;
        });

        return Api::ok('Scheduled reports retrieved.', $rows);
    }

    public function createSchedule(Request $request): JsonResponse
    {
        $input = $request->validate([
            'name' => 'required|string|min:2|max:120',
            'report_type' => 'required|in:overview,pos,loans,user_activity,audit_trail,system_usage',
            'frequency' => 'required|in:daily,weekly,monthly',
            'format' => 'required|in:pdf,xlsx,csv,json',
            'recipients' => 'required|string|max:500',
            'filters' => 'sometimes|array',
        ]);
        $actor = Api::actor($request);
        $id = Api::id('rsch');
        $now = Api::now();
        DB::table('scheduled_reports')->insert([
            'id' => $id,
            'name' => trim($input['name']),
            'report_type' => $input['report_type'],
            'frequency' => $input['frequency'],
            'format' => $input['format'],
            'recipients' => trim($input['recipients']),
            'filters_json' => json_encode($input['filters'] ?? [], JSON_THROW_ON_ERROR),
            'enabled' => true,
            'created_by' => $actor['id'],
            'created_at' => $now,
        ]);
        Api::audit($actor, 'report.schedule_created', 'scheduled_report', $id, [
            'name' => trim($input['name']), 'frequency' => $input['frequency'], 'report_type' => $input['report_type'],
        ]);

        return Api::ok('Report schedule saved.', ['id' => $id], null, 201);
    }

    public function deleteSchedule(Request $request, string $id): Response
    {
        $deleted = DB::table('scheduled_reports')->where('id', $id)->delete();
        if ($deleted === 0) {
            return Api::fail('Scheduled report not found.', 404);
        }
        Api::audit(Api::actor($request), 'report.schedule_deleted', 'scheduled_report', $id);

        return response()->noContent();
    }

    public function emailReport(Request $request): JsonResponse
    {
        $input = $request->validate([
            'to' => 'required|email|max:254',
            'subject' => 'required|string|min:2|max:160',
            'summary' => 'required|string|min:5|max:8000',
        ]);
        $sent = \App\Support\NotificationInbox::emailUser($input['to'], $input['subject'], $input['summary']);
        if (!$sent) {
            return Api::fail('Could not send report email. Configure SMTP credentials in Site Settings or server .env.', 503);
        }
        Api::audit(Api::actor($request), 'report.emailed', 'report', 'email', ['to' => $input['to'], 'subject' => $input['subject']]);

        return Api::ok('Report emailed to '.$input['to'].'.');
    }

    private function range(string $period): array
    {
        $today = new DateTimeImmutable('now', new DateTimeZone('UTC'));
        $start = match ($period) {
            'weekly' => $today->modify('-6 days'),
            'monthly' => $today->modify('first day of this month'),
            'annually' => $today->setDate((int) $today->format('Y'), 1, 1),
            default => $today,
        };
        $label = match ($period) {
            'weekly' => 'Weekly ('.$start->format('Y-m-d').' to '.$today->format('Y-m-d').')',
            'monthly' => 'Monthly ('.$start->format('Y-m').')',
            'annually' => 'Annual ('.$start->format('Y').')',
            default => 'Daily ('.$start->format('Y-m-d').')',
        };

        return [
            $start->setTime(0, 0)->format('Y-m-d\TH:i:s.v\Z'),
            $today->setTime(23, 59, 59, 999000)->format('Y-m-d\TH:i:s.v\Z'),
            $label,
        ];
    }

    private function sales(array $dates): array
    {
        $saleDateRange = Sql::dateRange('s.created_at');
        $totals = Sql::one(<<<SQL
            SELECT COALESCE(SUM(total), 0) AS revenue, COUNT(*) AS sales_count,
                   COALESCE(SUM(CASE WHEN source = 'preorder_fulfillment' THEN 1 ELSE 0 END), 0) AS preorder_fulfillments
            FROM sales s
            WHERE status <> 'returned' AND {$saleDateRange}
            SQL, $dates);
        $revenue = round((float) $totals['revenue'], 2);
        $saleCount = (int) $totals['sales_count'];

        return [
            'total_revenue' => $revenue,
            'sales_count' => $saleCount,
            'average_ticket' => $saleCount > 0 ? round($revenue / $saleCount, 2) : 0,
            'preorder_fulfillments' => (int) $totals['preorder_fulfillments'],
            'by_payment_method' => Sql::all(<<<SQL
                SELECT COALESCE(payment_method, 'cash') AS payment_method, COUNT(*) AS count, CAST(ROUND(CAST(SUM(total) AS NUMERIC), 2) AS DOUBLE PRECISION) AS revenue
                FROM sales s
                WHERE status <> 'returned' AND {$saleDateRange}
                GROUP BY 1 ORDER BY MAX(created_at) DESC
                SQL, $dates),
            'top_products' => Sql::all(<<<SQL
                SELECT MAX(si.product_name) AS product_name, si.sku, CAST(ROUND(CAST(SUM(si.quantity_base) AS NUMERIC), 4) AS DOUBLE PRECISION) AS quantity_base,
                       CAST(ROUND(CAST(SUM(si.line_total) AS NUMERIC), 2) AS DOUBLE PRECISION) AS revenue
                FROM sale_items si JOIN sales s ON s.id = si.sale_id
                JOIN products p ON p.id = si.product_id JOIN categories c ON c.id = p.category_id
                WHERE s.status <> 'returned' AND {$saleDateRange}
                GROUP BY si.sku ORDER BY revenue DESC LIMIT 12
                SQL, $dates),
            'recent_sales' => Sql::all(<<<SQL
                SELECT s.id, s.sale_number, COALESCE(u.name, 'Cashier') AS cashier_name, s.terminal_id,
                       s.payment_method, s.source, s.status, s.total, s.created_at
                FROM sales s LEFT JOIN users u ON u.id = s.cashier_id
                WHERE s.status <> 'returned' AND {$saleDateRange}
                ORDER BY s.created_at DESC LIMIT 50
                SQL, $dates),
        ];
    }

    private function loans(array $dates): array
    {
        $loanDateRange = Sql::dateRange('COALESCE(l.disbursed_at, l.created_at)');
        $rows = Sql::all(<<<SQL
            SELECT l.id, l.loan_number, sp.first_name || ' ' || sp.last_name AS shareholder_name,
                   sp.membership_number, l.principal, l.interest_rate, l.interest_amount, l.term_months, l.status, l.created_at,
                   COALESCE(SUM(i.fees_due), 0) AS total_fees, COALESCE(SUM(i.amount_paid), 0) AS amount_paid
            FROM loans l JOIN shareholder_profiles sp ON sp.id = l.shareholder_id
            LEFT JOIN loan_installments i ON i.loan_id = l.id
            WHERE {$loanDateRange}
            GROUP BY l.id, sp.first_name, sp.last_name, sp.membership_number ORDER BY l.created_at DESC
            SQL, $dates);
        $byStatus = [];
        $principal = $interest = $collected = $outstanding = 0;
        foreach ($rows as &$loan) {
            $status = $loan['status'];
            $totalPayable = round($loan['principal'] + $loan['interest_amount'] + $loan['total_fees'], 2);
            $loan['total_paid'] = round((float) $loan['amount_paid'], 2);
            $loan['outstanding_balance'] = round(max(0, $totalPayable - $loan['total_paid']), 2);
            unset($loan['total_fees'], $loan['amount_paid']);
            $principal += $loan['principal'];
            $interest += $loan['interest_amount'];
            $collected += $loan['total_paid'];
            $outstanding += $loan['outstanding_balance'];
            $byStatus[$status] ??= ['status' => $status, 'count' => 0, 'principal' => 0];
            $byStatus[$status]['count']++;
            $byStatus[$status]['principal'] = round($byStatus[$status]['principal'] + $loan['principal'], 2);
        }

        return [
            'total_loans' => count($rows),
            'active_loans' => ($byStatus['active']['count'] ?? 0) + ($byStatus['disbursed']['count'] ?? 0),
            'overdue_loans' => $byStatus['overdue']['count'] ?? 0,
            'fully_paid_loans' => $byStatus['fully_paid']['count'] ?? 0,
            'total_principal' => round($principal, 2),
            'total_interest' => round($interest, 2),
            'total_collected' => round($collected, 2),
            'total_outstanding' => round($outstanding, 2),
            'by_status' => array_values($byStatus),
            'loans' => $rows,
        ];
    }
}
