import { useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Cpu,
  HardDrive,
  Landmark,
  PackageCheck,
  RefreshCw,
  ShoppingCart,
  Users,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../../lib/api';
import { formatDateTime, formatPHP } from '../../lib/productAssets';
import { useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';
import type { InventoryMovement } from '../../types/domain';
import { PaginationBar, type PaginationMeta } from '../../components/ui/PaginationBar';
import { ErrorState, LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';

type RangeKey = 'today' | 'week' | 'month' | 'custom';

interface ReportsOverview {
  kpis: {
    total_revenue: number;
    sales_count: number;
    inventory_value: number;
    inventory_base_kg: number;
    verified_share_capital: number;
    loan_portfolio_principal: number;
    loan_count: number;
    pending_docs: number;
    pending_loan_apps: number;
    open_sync_conflicts: number;
  };
  sales_by_category: Array<{ category: string; revenue: number }>;
  stock_by_category: Array<{ category: string; quantity_base: number; cost_value: number }>;
  loans_report?: {
    by_status: Array<{ status: string; count: number; total_principal: number }>;
    loans: Array<{
      id: string;
      loan_number: string;
      shareholder_name: string;
      membership_number: string;
      principal: number;
      total_paid: number;
      outstanding_balance: number;
      status: string;
      term_months: number;
    }>;
  };
}

interface DashboardAnalytics {
  range: RangeKey;
  start_iso: string;
  end_iso: string;
  refreshed_at: string;
  user_stats: {
    total_users: number;
    active_now: number;
    new_registrations: number;
    by_role: Array<{ role: string; count: number }>;
    registrations_series: Array<{ day: string; registrations: number }>;
  };
  transaction_series: Array<{
    date: string;
    revenue: number;
    sales_count: number;
    loan_volume: number;
    loan_count: number;
  }>;
  recent_activities: Array<{
    id: string;
    actor_name: string;
    action: string;
    entity_type: string;
    entity_id: string;
    created_at: string;
  }>;
  system_health: {
    database_size_bytes: number;
    storage_total_bytes: number;
    storage_used_bytes: number;
    storage_free_bytes: number;
    storage_used_percent: number;
    storage_warning: boolean;
    uptime_seconds: number | null;
    php_version: string;
    laravel_version: string;
    maintenance_mode: boolean;
  } | null;
  performance_metrics: {
    avg_api_latency_ms: number;
    avg_page_load_ms: number;
    requests_24h: number;
    page_visits_24h: number;
    errors_24h: number;
    error_rate_percent: number;
  } | null;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx++;
  }
  return `${value.toFixed(idx > 1 ? 1 : 0)} ${units[idx]}`;
}

function formatUptime(seconds: number | null): string {
  if (seconds === null || seconds < 0) return 'Online';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function DashboardView() {
  const session = useAppStore((s) => s.session);
  const adminMode = useAppStore((s) => s.adminMode);
  const setActiveWorkspace = useAppStore((s) => s.setActiveWorkspace);
  const navigateToWorkspace = useAppStore((s) => s.navigateToWorkspace);
  const offlineOutbox = useAppStore((s) => s.offlineOutbox);
  const queryClient = useQueryClient();
  const isAdmin = session?.user.role === 'admin';
  const isLoanDashboard = isAdmin && adminMode === 'loan';
  const isPosDashboard = isAdmin && adminMode === 'pos';

  const [movementsPage, setMovementsPage] = useState(1);
  const [movementsPerPage, setMovementsPerPage] = useState(6);
  const [range, setRange] = useState<RangeKey>('month');
  const [customStart, setCustomStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 14);
    return d.toISOString().slice(0, 10);
  });
  const [customEnd, setCustomEnd] = useState(() => new Date().toISOString().slice(0, 10));

  const periodForOverview = range === 'today' ? 'daily' : range === 'week' ? 'weekly' : 'monthly';

  const reportQuery = useQuery({
    queryKey: ['reports-overview', periodForOverview],
    queryFn: async () => (await apiRequest<ReportsOverview>(`/reports/overview?period=${periodForOverview}`)).data,
  });

  const analyticsQuery = useQuery({
    queryKey: ['dashboard-analytics', range, customStart, customEnd],
    queryFn: async () => {
      const params = new URLSearchParams({ range });
      if (range === 'custom') {
        params.set('start', customStart);
        params.set('end', customEnd);
      }
      return (await apiRequest<DashboardAnalytics>(`/dashboard/analytics?${params.toString()}`)).data;
    },
    refetchInterval: 30_000,
  });

  const movementsQuery = useQuery({
    queryKey: ['inventory-movements', 'dashboard', movementsPage, movementsPerPage],
    enabled: !isLoanDashboard,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      apiRequest<InventoryMovement[]>(
        `/inventory/movements?page=${movementsPage}&per_page=${movementsPerPage}`
      ),
  });

  async function handleRefreshAll() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['reports-overview'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard-analytics'] }),
      queryClient.invalidateQueries({ queryKey: ['inventory-movements'] }),
    ]);
    toast.success('Dashboard metrics refreshed.');
  }

  if (reportQuery.isLoading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <LoadingSkeleton rows={1} />
          <LoadingSkeleton rows={1} />
          <LoadingSkeleton rows={1} />
          <LoadingSkeleton rows={1} />
        </div>
        <LoadingSkeleton rows={5} />
      </div>
    );
  }

  if (reportQuery.isError) {
    return (
      <ErrorState
        message={(reportQuery.error as Error).message}
        onRetry={() => reportQuery.refetch()}
      />
    );
  }

  const data = reportQuery.data!;
  const analytics = analyticsQuery.data;
  const { kpis } = data;
  const isRefreshing = reportQuery.isFetching || analyticsQuery.isFetching;

  return (
    <div className="space-y-6">
      {/* Date Range Filters & AJAX Refresh Header */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8E4] bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#E2E8E4] bg-[#F7F9F8] p-1">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: 'week', label: 'Week' },
                { id: 'month', label: 'Month' },
                { id: 'custom', label: 'Custom' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setRange(opt.id)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${range === opt.id ? 'bg-[#15803D] text-white' : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {range === 'custom' ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="date"
                aria-label="Dashboard start date"
                value={customStart}
                max={customEnd}
                onChange={(e) => setCustomStart(e.target.value)}
                className="rounded-lg border border-[#CBD5E1] px-2.5 py-1 text-xs"
              />
              <span className="text-[#64748B]">to</span>
              <input
                type="date"
                aria-label="Dashboard end date"
                value={customEnd}
                min={customStart}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded-lg border border-[#CBD5E1] px-2.5 py-1 text-xs"
              />
            </div>
          ) : null}
        </div>

        <div className="flex items-center gap-3">
          {analytics?.refreshed_at ? (
            <span className="hidden font-mono text-[11px] text-[#64748B] sm:inline">
              Synced {formatDateTime(analytics.refreshed_at)}
            </span>
          ) : null}
          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:border-[#15803D] hover:text-[#15803D] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            {isRefreshing ? 'Refreshing...' : 'Refresh Data'}
          </button>
        </div>
      </section>

      {/* Context-Aware Storage Warning Banner (>= 85%) for Admin */}
      {isAdmin && analytics?.system_health?.storage_warning ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-5 py-3.5 text-sm text-[#92400E]"
        >
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-5 w-5 shrink-0 text-[#D97706]" />
            <div>
              <div className="font-semibold">
                Storage Capacity Warning ({analytics.system_health.storage_used_percent}% Used)
              </div>
              <div className="text-xs">
                Server storage has reached 85% or higher. Clean up expired backup snapshots or archived logs to prevent downtime.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveWorkspace('settings')}
            className="rounded-lg bg-[#D97706] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#B45309]"
          >
            Review Storage & Backups
          </button>
        </div>
      ) : null}

      {/* Primary KPI Strip */}
      <section aria-label="Cooperative key metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {isLoanDashboard ? (
          <>
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
                <span>Loan Portfolio Principal</span>
                <Landmark className="h-4 w-4 text-[#15803D]" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
                {formatPHP(kpis.loan_portfolio_principal)}
              </div>
              <div className="mt-1 text-xs text-[#64748B]">
                {kpis.loan_count} {kpis.loan_count === 1 ? 'loan' : 'loans'} on ledger
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
                <span>Pending Loan Applications</span>
                <Activity className="h-4 w-4 text-[#D97706]" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
                {kpis.pending_loan_apps}
              </div>
              <div className="mt-1 text-xs text-[#64748B]">
                Awaiting credit underwriting review
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
                <span>Verified Share Capital</span>
                <Users className="h-4 w-4 text-[#15803D]" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
                {formatPHP(kpis.verified_share_capital)}
              </div>
              <div className="mt-1 text-xs text-[#64748B]">
                {kpis.pending_docs} document reviews pending
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
                <span>Active Cooperative Accounts</span>
                <Users className="h-4 w-4 text-[#15803D]" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
                {analytics?.user_stats.total_users ?? '—'}
              </div>
              <div className="mt-1 text-xs text-[#64748B]">
                {analytics?.user_stats.active_now ?? 0} active now · +{analytics?.user_stats.new_registrations ?? 0} new ({range})
              </div>
            </div>
          </>
        ) : isPosDashboard ? (
          <>
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
                <span>POS &amp; Shop Revenue</span>
                <ShoppingCart className="h-4 w-4 text-[#15803D]" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
                {formatPHP(kpis.total_revenue)}
              </div>
              <div className="mt-1 text-xs text-[#64748B] tabular-nums">
                {kpis.sales_count} completed {kpis.sales_count === 1 ? 'transaction' : 'transactions'}
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
                <span>Warehouse Valuation</span>
                <PackageCheck className="h-4 w-4 text-[#15803D]" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
                {formatPHP(kpis.inventory_value)}
              </div>
              <div className="mt-1 text-xs text-[#64748B] tabular-nums">
                {kpis.inventory_base_kg.toLocaleString()} kg base stock on hand
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
                <span>Stocked Product Categories</span>
                <PackageCheck className="h-4 w-4 text-[#15803D]" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
                {data.stock_by_category.length}
              </div>
              <div className="mt-1 text-xs text-[#64748B]">
                Active supply lines in warehouse
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
                <span>POS Outbox &amp; Sync</span>
                <Activity className="h-4 w-4 text-[#15803D]" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
                {offlineOutbox.length}
              </div>
              <div className="mt-1 text-xs text-[#64748B]">
                Local queued · {kpis.open_sync_conflicts} sync {kpis.open_sync_conflicts === 1 ? 'conflict' : 'conflicts'}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
                <span>POS &amp; Shop Revenue</span>
                <ShoppingCart className="h-4 w-4 text-[#15803D]" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
                {formatPHP(kpis.total_revenue)}
              </div>
              <div className="mt-1 text-xs text-[#64748B] tabular-nums">
                {kpis.sales_count} completed {kpis.sales_count === 1 ? 'transaction' : 'transactions'}
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
                <span>Warehouse Valuation</span>
                <PackageCheck className="h-4 w-4 text-[#15803D]" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
                {formatPHP(kpis.inventory_value)}
              </div>
              <div className="mt-1 text-xs text-[#64748B] tabular-nums">
                {kpis.inventory_base_kg.toLocaleString()} kg base stock on hand
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
                <span>Verified Share Capital</span>
                <Users className="h-4 w-4 text-[#15803D]" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
                {formatPHP(kpis.verified_share_capital)}
              </div>
              <div className="mt-1 text-xs text-[#64748B]">
                {kpis.pending_docs} document reviews pending
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
              <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
                <span>Loan Portfolio Principal</span>
                <Landmark className="h-4 w-4 text-[#15803D]" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
                {formatPHP(kpis.loan_portfolio_principal)}
              </div>
              <div className="mt-1 text-xs text-[#64748B]">
                {kpis.loan_count} {kpis.loan_count === 1 ? 'loan' : 'loans'} · {kpis.pending_loan_apps}{' '}
                {kpis.pending_loan_apps === 1 ? 'application' : 'applications'} awaiting review
              </div>
            </div>
          </>
        )}
      </section>

      {/* User Statistics + Transaction Overview Time-Series */}
      {analytics ? (
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="rounded-xl border border-[#E2E8E4] bg-white p-5 lg:col-span-5">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F172A]">User Statistics</h2>
                <p className="text-xs text-[#64748B]">Accounts, live active sessions & new registrations</p>
              </div>
              <Users className="h-4 w-4 text-[#15803D]" />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="rounded-lg border border-[#E2E8E4] bg-[#F7F9F8] p-3">
                <div className="text-[11px] text-[#64748B]">Total Users</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#0F172A] tabular-nums">
                  {analytics.user_stats.total_users}
                </div>
              </div>
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
                <div className="text-[11px] text-[#14532D]">Active Now</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#15803D] tabular-nums">
                  {analytics.user_stats.active_now}
                </div>
              </div>
              <div className="rounded-lg border border-[#E2E8E4] bg-[#F7F9F8] p-3">
                <div className="text-[11px] text-[#64748B]">New ({range})</div>
                <div className="mt-1 font-mono text-lg font-bold text-[#0F172A] tabular-nums">
                  +{analytics.user_stats.new_registrations}
                </div>
              </div>
            </div>

            <div className="mt-4 h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={
                    analytics.user_stats.registrations_series.length > 0
                      ? analytics.user_stats.registrations_series
                      : analytics.user_stats.by_role.map((r) => ({ day: r.role, registrations: r.count }))
                  }
                  margin={{ top: 6, right: 8, left: -16, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E4" />
                  <XAxis dataKey="day" tick={{ fontSize: 10, fill: '#475569' }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#475569' }} />
                  <Tooltip contentStyle={{ borderRadius: 8, borderColor: '#E2E8E4', fontSize: 12 }} />
                  <Bar
                    dataKey="registrations"
                    name={analytics.user_stats.registrations_series.length > 0 ? 'Registrations' : 'Users by Role'}
                    fill="#15803D"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8E4] bg-white p-5 lg:col-span-7">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F172A]">
                  {isLoanDashboard
                    ? `Cooperative Loan Volume (${range.toUpperCase()})`
                    : isPosDashboard
                    ? `POS Sales Revenue Trend (${range.toUpperCase()})`
                    : `Transaction Overview (${range.toUpperCase()})`}
                </h2>
                <p className="text-xs text-[#64748B]">
                  {isLoanDashboard
                    ? 'Daily cooperative loan origination volume across the selected date window'
                    : isPosDashboard
                    ? 'Daily POS & online shop revenue across the selected date window'
                    : 'Daily POS revenue and cooperative loan volume across the selected date window'}
                </p>
              </div>
              <Activity className="h-4 w-4 text-[#15803D]" />
            </div>
            <div className="h-64 w-full">
              {analytics.transaction_series.length === 0 ? (
                <div className="grid h-full place-items-center text-xs text-[#64748B]">
                  No transactions recorded in the selected date range.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={analytics.transaction_series} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E4" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                    <Tooltip
                      formatter={(value) => formatPHP(Number(value || 0))}
                      contentStyle={{ borderRadius: 8, borderColor: '#E2E8E4', fontSize: 12 }}
                    />
                    {!isLoanDashboard ? (
                      <Area
                        type="monotone"
                        dataKey="revenue"
                        name="Sales Revenue"
                        stroke="#15803D"
                        fill="#DCFCE7"
                        strokeWidth={2}
                      />
                    ) : null}
                    {!isPosDashboard ? (
                      <Area
                        type="monotone"
                        dataKey="loan_volume"
                        name="Loan Volume"
                        stroke="#0F766E"
                        fill="#CCFBF1"
                        strokeWidth={2}
                      />
                    ) : null}
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </section>
      ) : null}

      {/* Admin-only System Health & Performance Metrics */}
      {isAdmin && analytics?.system_health && analytics?.performance_metrics ? (
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-[#E2E8E4] bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-[#15803D]" />
                <h2 className="font-display text-base font-semibold text-[#0F172A]">System Health (Admin)</h2>
              </div>
              <StatusLabel
                tone={analytics.system_health.storage_warning ? 'amber' : 'green'}
                label={analytics.system_health.maintenance_mode ? 'Maintenance' : 'Healthy'}
              />
            </div>

            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="rounded-lg border border-[#E2E8E4] p-3">
                <div className="text-[#64748B]">Server Uptime</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#0F172A]">
                  {formatUptime(analytics.system_health.uptime_seconds)}
                </div>
              </div>
              <div className="rounded-lg border border-[#E2E8E4] p-3">
                <div className="text-[#64748B]">Database Size</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#0F172A]">
                  {formatBytes(analytics.system_health.database_size_bytes)}
                </div>
              </div>
              <div className="rounded-lg border border-[#E2E8E4] p-3">
                <div className="text-[#64748B]">Runtime</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#0F172A]">
                  PHP {analytics.system_health.php_version.split('.').slice(0, 2).join('.')}
                </div>
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-[#334155]">Storage Capacity</span>
                <span className="font-mono text-[#475569]">
                  {formatBytes(analytics.system_health.storage_used_bytes)} /{' '}
                  {formatBytes(analytics.system_health.storage_total_bytes)} (
                  {analytics.system_health.storage_used_percent}%)
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#E2E8E4]">
                <div
                  className={`h-full rounded-full transition-all ${analytics.system_health.storage_used_percent >= 85
                    ? 'bg-[#DC2626]'
                    : analytics.system_health.storage_used_percent >= 70
                      ? 'bg-[#D97706]'
                      : 'bg-[#15803D]'
                    }`}
                  style={{ width: `${Math.min(100, analytics.system_health.storage_used_percent)}%` }}
                />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8E4] bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-[#15803D]" />
                <h2 className="font-display text-base font-semibold text-[#0F172A]">
                  Performance Metrics (24h · Admin)
                </h2>
              </div>
              <StatusLabel
                tone={analytics.performance_metrics.error_rate_percent > 2 ? 'red' : 'green'}
                label={`${analytics.performance_metrics.error_rate_percent}% Error Rate`}
              />
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
              <div className="rounded-lg border border-[#E2E8E4] p-3">
                <div className="text-[#64748B]">Avg API Time</div>
                <div className="mt-1 font-mono text-base font-semibold text-[#0F172A]">
                  {analytics.performance_metrics.avg_api_latency_ms} ms
                </div>
              </div>
              <div className="rounded-lg border border-[#E2E8E4] p-3">
                <div className="text-[#64748B]">Avg Page Load</div>
                <div className="mt-1 font-mono text-base font-semibold text-[#0F172A]">
                  {analytics.performance_metrics.avg_page_load_ms} ms
                </div>
              </div>
              <div className="rounded-lg border border-[#E2E8E4] p-3">
                <div className="text-[#64748B]">API Requests</div>
                <div className="mt-1 font-mono text-base font-semibold text-[#0F172A]">
                  {analytics.performance_metrics.requests_24h}
                </div>
              </div>
              <div className="rounded-lg border border-[#E2E8E4] p-3">
                <div className="text-[#64748B]">Errors (24h)</div>
                <div className="mt-1 font-mono text-base font-semibold text-[#DC2626]">
                  {analytics.performance_metrics.errors_24h}
                </div>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {/* Quick Actions */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {isLoanDashboard ? (
          <>
            <button
              type="button"
              onClick={() => setActiveWorkspace('shareholders')}
              className="flex items-center justify-between rounded-xl border border-[#E2E8E4] bg-white p-4 text-left transition-colors hover:border-[#15803D]"
            >
              <div>
                <div className="text-xs font-medium text-[#64748B]">Membership Verification</div>
                <div className="mt-1 font-display text-base font-semibold text-[#0F172A]">
                  {kpis.pending_docs} Pending Document Review{kpis.pending_docs === 1 ? '' : 's'}
                </div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-[#15803D]" />
            </button>

            <button
              type="button"
              onClick={() => setActiveWorkspace('loans')}
              className="flex items-center justify-between rounded-xl border border-[#E2E8E4] bg-white p-4 text-left transition-colors hover:border-[#15803D]"
            >
              <div>
                <div className="text-xs font-medium text-[#64748B]">Credit Underwriting</div>
                <div className="mt-1 font-display text-base font-semibold text-[#0F172A]">
                  {kpis.pending_loan_apps} Loan Application{kpis.pending_loan_apps === 1 ? '' : 's'}
                </div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-[#15803D]" />
            </button>

            <button
              type="button"
              onClick={() => setActiveWorkspace('reports')}
              className="flex items-center justify-between rounded-xl border border-[#E2E8E4] bg-white p-4 text-left transition-colors hover:border-[#15803D]"
            >
              <div>
                <div className="text-xs font-medium text-[#64748B]">Cooperative Credit</div>
                <div className="mt-1 font-display text-base font-semibold text-[#0F172A]">
                  Open Loan Reports
                </div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-[#15803D]" />
            </button>
          </>
        ) : isPosDashboard ? (
          <>
            <button
              type="button"
              onClick={() => setActiveWorkspace('pos')}
              className="flex items-center justify-between rounded-xl border border-[#E2E8E4] bg-white p-4 text-left transition-colors hover:border-[#15803D]"
            >
              <div>
                <div className="text-xs font-medium text-[#64748B]">POS &amp; Sync Outbox</div>
                <div className="mt-1 font-display text-base font-semibold text-[#0F172A]">
                  {offlineOutbox.length} Local Outbox · {kpis.open_sync_conflicts} Conflicts
                </div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-[#15803D]" />
            </button>

            <button
              type="button"
              onClick={() => navigateToWorkspace('inventory', 'balances')}
              className="flex items-center justify-between rounded-xl border border-[#E2E8E4] bg-white p-4 text-left transition-colors hover:border-[#15803D]"
            >
              <div>
                <div className="text-xs font-medium text-[#64748B]">Warehouse Inventory</div>
                <div className="mt-1 font-display text-base font-semibold text-[#0F172A]">
                  {kpis.inventory_base_kg.toLocaleString()} kg Stock Balances
                </div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-[#15803D]" />
            </button>

            <button
              type="button"
              onClick={() => setActiveWorkspace('orders')}
              className="flex items-center justify-between rounded-xl border border-[#E2E8E4] bg-white p-4 text-left transition-colors hover:border-[#15803D]"
            >
              <div>
                <div className="text-xs font-medium text-[#64748B]">Online Shop Fulfillment</div>
                <div className="mt-1 font-display text-base font-semibold text-[#0F172A]">
                  View Customer Pre-Orders
                </div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-[#15803D]" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setActiveWorkspace('shareholders')}
              className="flex items-center justify-between rounded-xl border border-[#E2E8E4] bg-white p-4 text-left transition-colors hover:border-[#15803D]"
            >
              <div>
                <div className="text-xs font-medium text-[#64748B]">Membership Verification</div>
                <div className="mt-1 font-display text-base font-semibold text-[#0F172A]">
                  {kpis.pending_docs} Pending Document Review{kpis.pending_docs === 1 ? '' : 's'}
                </div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-[#15803D]" />
            </button>

            <button
              type="button"
              onClick={() => setActiveWorkspace('loans')}
              className="flex items-center justify-between rounded-xl border border-[#E2E8E4] bg-white p-4 text-left transition-colors hover:border-[#15803D]"
            >
              <div>
                <div className="text-xs font-medium text-[#64748B]">Credit Underwriting</div>
                <div className="mt-1 font-display text-base font-semibold text-[#0F172A]">
                  {kpis.pending_loan_apps} Loan Application{kpis.pending_loan_apps === 1 ? '' : 's'}
                </div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-[#15803D]" />
            </button>

            <button
              type="button"
              onClick={() => setActiveWorkspace('pos')}
              className="flex items-center justify-between rounded-xl border border-[#E2E8E4] bg-white p-4 text-left transition-colors hover:border-[#15803D]"
            >
              <div>
                <div className="text-xs font-medium text-[#64748B]">POS &amp; Sync Outbox</div>
                <div className="mt-1 font-display text-base font-semibold text-[#0F172A]">
                  {offlineOutbox.length} Local Outbox · {kpis.open_sync_conflicts} Conflicts
                </div>
              </div>
              <ArrowUpRight className="h-4 w-4 text-[#15803D]" />
            </button>
          </>
        )}
      </section>

      {/* Domain Charts: Loan Status Breakdown vs POS/Inventory Category Charts */}
      {isLoanDashboard ? (
        <section className="rounded-xl border border-[#E2E8E4] bg-white p-5">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0F172A]">
                Loan Portfolio Breakdown by Status (PHP)
              </h2>
              <p className="text-xs text-[#64748B]">
                Total cooperative loan principal grouped by underwriting and repayment status
              </p>
            </div>
            <Landmark className="h-4 w-4 text-[#15803D]" />
          </div>
          <div className="h-64 w-full">
            {(data.loans_report?.by_status || []).length === 0 ? (
              <div className="grid h-full place-items-center text-xs text-[#64748B]">
                No loan records available for this window.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={(data.loans_report?.by_status || []).map((row) => ({
                    ...row,
                    label: row.status.replace('_', ' '),
                  }))}
                  margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E4" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip
                    formatter={(value) => formatPHP(Number(value || 0))}
                    contentStyle={{ borderRadius: 8, borderColor: '#E2E8E4', fontSize: 12 }}
                  />
                  <Bar dataKey="total_principal" name="Total Principal" fill="#0F766E" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>
      ) : (
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
            <div className="mb-4">
              <h2 className="font-display text-base font-semibold text-[#0F172A]">
                Stock Value by Category (PHP)
              </h2>
              <p className="text-xs text-[#64748B]">
                Warehouse cost valuation calculated from base-unit kilogram balances
              </p>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.stock_by_category} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E4" />
                  <XAxis dataKey="category" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip
                    formatter={(value) => formatPHP(Number(value || 0))}
                    contentStyle={{ borderRadius: 8, borderColor: '#E2E8E4', fontSize: 12 }}
                  />
                  <Bar dataKey="cost_value" name="Stock Cost Value" fill="#15803D" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
            <div className="mb-4">
              <h2 className="font-display text-base font-semibold text-[#0F172A]">
                Sales Revenue by Category (PHP)
              </h2>
              <p className="text-xs text-[#64748B]">
                Aggregated from POS sales, fulfilled pre-orders, and offline sync batches
              </p>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.sales_by_category} margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E4" />
                  <XAxis dataKey="category" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip
                    formatter={(value) => formatPHP(Number(value || 0))}
                    contentStyle={{ borderRadius: 8, borderColor: '#E2E8E4', fontSize: 12 }}
                  />
                  <Bar dataKey="revenue" name="Revenue" fill="#166534" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>
      )}

      {/* Recent Activities Feed + Recent Inventory Movements */}
      <section className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {analytics ? (
          <div className="rounded-xl border border-[#E2E8E4] bg-white xl:col-span-5">
            <div className="flex items-center justify-between border-b border-[#E2E8E4] px-5 py-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F172A]">Recent Activities</h2>
                <p className="text-xs text-[#64748B]">Live system actions feed (auto-refreshes every 30s)</p>
              </div>
              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => setActiveWorkspace('settings')}
                  className="rounded-lg border border-[#E2E8E4] px-2.5 py-1 text-xs font-medium text-[#334155] hover:bg-[#F7F9F8]"
                >
                  Full Audit
                </button>
              ) : null}
            </div>
            <div className="divide-y divide-[#E2E8E4] max-h-80 overflow-y-auto">
              {analytics.recent_activities.length === 0 ? (
                <div className="p-5 text-xs text-[#64748B]">No recent activity recorded yet.</div>
              ) : (
                analytics.recent_activities.map((item) => {
                  const suspicious =
                    item.action.includes('suspicious') ||
                    item.action.includes('failed') ||
                    item.action.includes('deleted');
                  return (
                    <div key={item.id} className="flex items-start justify-between gap-3 px-5 py-3 text-xs">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-block h-2 w-2 rounded-full ${suspicious ? 'bg-[#DC2626]' : 'bg-[#15803D]'
                              }`}
                          />
                          <span className="font-mono font-medium text-[#0F172A] truncate">{item.action}</span>
                        </div>
                        <div className="mt-0.5 text-[#64748B]">
                          {item.actor_name} · {item.entity_type} ({item.entity_id})
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-[#64748B]">
                        {formatDateTime(item.created_at)}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : null}

        {isLoanDashboard ? (
          <div className={`overflow-hidden rounded-xl border border-[#E2E8E4] bg-white ${analytics ? 'xl:col-span-7' : 'xl:col-span-12'}`}>
            <div className="flex items-center justify-between border-b border-[#E2E8E4] px-5 py-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F172A]">
                  Recent Cooperative Loans
                </h2>
                <p className="text-xs text-[#64748B]">
                  Latest member loan applications, active disbursements, and repayment balances
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveWorkspace('loans')}
                className="rounded-lg border border-[#E2E8E4] px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F7F9F8] whitespace-nowrap"
              >
                Open Loans
              </button>
            </div>
            {(data.loans_report?.loans || []).length === 0 ? (
              <div className="p-5 text-xs text-[#64748B]">No cooperative loans recorded yet.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-xs font-medium text-[#475569]">
                    <tr>
                      <th className="px-5 py-3">Loan #</th>
                      <th className="px-5 py-3">Shareholder</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Principal</th>
                      <th className="px-5 py-3 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8E4]">
                    {(data.loans_report?.loans || []).slice(0, 8).map((loan) => (
                      <tr key={loan.id} className="hover:bg-[#F7F9F8]/60">
                        <td className="px-5 py-3 font-mono text-xs font-semibold text-[#0F172A]">
                          {loan.loan_number}
                        </td>
                        <td className="px-5 py-3 text-xs text-[#0F172A]">
                          <div className="font-medium">{loan.shareholder_name}</div>
                          <div className="font-mono text-[11px] text-[#64748B]">{loan.membership_number}</div>
                        </td>
                        <td className="px-5 py-3">
                          <StatusLabel
                            tone={
                              loan.status === 'active' || loan.status === 'completed'
                                ? 'green'
                                : loan.status === 'overdue' || loan.status === 'rejected'
                                ? 'red'
                                : 'amber'
                            }
                            label={loan.status.replace('_', ' ')}
                          />
                        </td>
                        <td className="px-5 py-3 text-right font-mono text-xs font-medium text-[#0F172A] tabular-nums">
                          {formatPHP(loan.principal)}
                        </td>
                        <td className="px-5 py-3 text-right font-mono text-xs font-semibold text-[#15803D] tabular-nums">
                          {formatPHP(loan.outstanding_balance)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
        <div className={`overflow-hidden rounded-xl border border-[#E2E8E4] bg-white ${analytics ? 'xl:col-span-7' : 'xl:col-span-12'}`}>
          <div className="flex items-center justify-between border-b border-[#E2E8E4] px-5 py-4">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0F172A]">
                Recent Inventory Ledger Movements
              </h2>
              <p className="text-xs text-[#64748B]">
                Immutable base-unit stock movements across sales, receipts, returns, and adjustments
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigateToWorkspace('inventory', 'movements')}
              className="rounded-lg border border-[#E2E8E4] px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F7F9F8] whitespace-nowrap"
            >
              Open Ledger
            </button>
          </div>

          {movementsQuery.isLoading ? (
            <div className="p-5">
              <LoadingSkeleton rows={4} />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-xs font-medium text-[#475569]">
                    <tr>
                      <th className="px-5 py-3">Product</th>
                      <th className="px-5 py-3">Type</th>
                      <th className="px-5 py-3 text-right">Base Qty</th>
                      <th className="px-5 py-3">Notes</th>
                      <th className="px-5 py-3 text-right">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8E4]">
                    {(movementsQuery.data?.data || []).map((mov) => (
                      <tr key={mov.id} className="hover:bg-[#F7F9F8]/60">
                        <td className="px-5 py-3 font-medium text-[#0F172A]">
                          {mov.product_name}
                          <span className="ml-2 font-mono text-xs text-[#64748B]">{mov.product_sku}</span>
                        </td>
                        <td className="px-5 py-3 text-xs text-[#475569] capitalize">
                          {mov.movement_type.replace('_', ' ')}
                        </td>
                        <td
                          className={`px-5 py-3 text-right font-mono text-xs font-medium tabular-nums ${
                            mov.quantity_base >= 0 ? 'text-[#15803D]' : 'text-[#B45309]'
                          }`}
                        >
                          {mov.quantity_base >= 0 ? `+${mov.quantity_base}` : mov.quantity_base}{' '}
                          {mov.base_unit || 'kg'}
                        </td>
                        <td className="px-5 py-3 text-xs text-[#475569]">{mov.notes || '—'}</td>
                        <td className="px-5 py-3 text-right font-mono text-xs text-[#64748B] tabular-nums">
                          {formatDateTime(mov.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <PaginationBar
                compact
                page={movementsPage}
                perPage={movementsPerPage}
                pageSizes={[6, 10, 25]}
                total={
                  ((movementsQuery.data?.meta as PaginationMeta | undefined)?.total) ??
                  (movementsQuery.data?.data?.length || 0)
                }
                totalPages={
                  ((movementsQuery.data?.meta as PaginationMeta | undefined)?.total_pages) ?? 1
                }
                itemCount={movementsQuery.data?.data?.length || 0}
                isFetching={movementsQuery.isFetching}
                onPageChange={setMovementsPage}
                onPerPageChange={(next) => {
                  setMovementsPerPage(next);
                  setMovementsPage(1);
                }}
              />
            </>
          )}
        </div>
        )}
      </section>
    </div>
  );
}
