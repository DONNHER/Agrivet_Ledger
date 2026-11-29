import { useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Download, Mail, Trash2 } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../../lib/api';
import { formatDateTime, formatPHP, formatRoleLabel } from '../../lib/productAssets';
import { exportGenericDataset, exportSystemUsagePdfWithChart } from '../../lib/reportExport';
import { canAccessWorkspace, useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';
import { AdvancedDataTable, type TableColumn } from '../../components/ui/AdvancedDataTable';
import { RecordDetailDialog, type RecordDetailSpec } from '../../components/ui/RecordDetailDialog';
import { LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';

interface UserActivityRow {
  id: string;
  actor_name: string;
  actor_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string;
  created_at: string;
}

interface SystemUsagePayload {
  period: string;
  series: Array<{
    bucket: string;
    requests: number;
    active_users: number;
    avg_latency_ms: number;
    errors: number;
    sales_count: number;
    revenue: number;
  }>;
  top_modules: Array<{ module: string; hits: number }>;
  totals: { total_requests: number; total_errors: number; total_sales: number; total_revenue: number };
}

interface ReportScheduleRow {
  id: string;
  name: string;
  report_type: string;
  frequency: string;
  format: string;
  recipients: string;
  enabled: boolean;
  last_sent_at: string | null;
  created_at: string;
}

export function UserActivityReportPanel() {
  const userRole = useAppStore((s) => s.session?.user.role);
  const navigateToWorkspace = useAppStore((s) => s.navigateToWorkspace);
  const [selectedDetail, setSelectedDetail] = useState<RecordDetailSpec | null>(null);
  const [start, setStart] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [end, setEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [role, setRole] = useState('');
  const [action, setAction] = useState('');

  const query = useQuery({
    queryKey: ['report-user-activity', start, end, role, action],
    queryFn: async () => {
      const qs = new URLSearchParams({ start, end });
      if (role) qs.set('role', role);
      if (action.trim()) qs.set('action', action.trim());
      return (
        await apiRequest<{ total_events: number; rows: UserActivityRow[] }>(
          `/reports/user-activity?${qs.toString()}`
        )
      ).data;
    },
  });

  function openActivityDetail(r: UserActivityRow) {
    const entity = `${r.entity_type} ${r.action}`.toLowerCase();
    const actions: NonNullable<RecordDetailSpec['actions']> = [];
    const canOpen = (ws: 'pos' | 'inventory' | 'orders' | 'loans' | 'shareholders' | 'settings') =>
      Boolean(userRole && canAccessWorkspace(userRole, ws));

    if ((entity.includes('sale') || entity.includes('pos') || entity.includes('return')) && canOpen('pos')) {
      actions.push({
        label: 'Open POS Sales & Returns',
        primary: true,
        onClick: () => navigateToWorkspace('pos', 'sales'),
      });
    } else if ((entity.includes('product') || entity.includes('inventory')) && canOpen('inventory')) {
      actions.push({
        label: 'Open Products & Inventory',
        primary: true,
        onClick: () => navigateToWorkspace('inventory', 'balances'),
      });
    } else if (entity.includes('order') && canOpen('orders')) {
      actions.push({
        label: 'Open Orders',
        primary: true,
        onClick: () => navigateToWorkspace('orders', 'all'),
      });
    } else if (entity.includes('loan') && canOpen('loans')) {
      actions.push({
        label: 'Open Loans',
        primary: true,
        onClick: () => navigateToWorkspace('loans'),
      });
    } else if (entity.includes('shareholder') && canOpen('shareholders')) {
      actions.push({
        label: 'Open Shareholders',
        primary: true,
        onClick: () => navigateToWorkspace('shareholders'),
      });
    } else if (canOpen('settings')) {
      actions.push({
        label: entity.includes('user') || entity.includes('auth') ? 'Open User Management' : 'Open Full Audit Trail',
        primary: true,
        onClick: () => navigateToWorkspace('settings', entity.includes('user') ? 'users' : 'audit'),
      });
    }

    setSelectedDetail({
      title: r.action,
      subtitle: `${r.actor_name} · ${formatDateTime(r.created_at)}`,
      badge: { label: formatRoleLabel(r.actor_role), tone: 'green' },
      fields: [
        { label: 'User / Actor', value: r.actor_name },
        { label: 'Role', value: formatRoleLabel(r.actor_role) },
        { label: 'Action', value: r.action, mono: true },
        { label: 'Entity Type', value: r.entity_type, mono: true },
        { label: 'Entity ID', value: r.entity_id, mono: true },
        { label: 'Timestamp', value: formatDateTime(r.created_at), mono: true },
      ],
      actions,
    });
  }

  const columns: TableColumn<UserActivityRow>[] = [
    { key: 'actor_name', label: 'User', render: (r) => <span className="font-medium text-[#0F172A]">{r.actor_name}</span> },
    { key: 'actor_role', label: 'Role', exportValue: (r) => formatRoleLabel(r.actor_role), render: (r) => <span>{formatRoleLabel(r.actor_role)}</span> },
    { key: 'action', label: 'Action', render: (r) => <span className="font-mono text-[#15803D]">{r.action}</span> },
    { key: 'entity_type', label: 'Module / Entity', exportValue: (r) => `${r.entity_type}:${r.entity_id}`, render: (r) => <span className="font-mono text-[#64748B]">{r.entity_type} · {r.entity_id}</span> },
    { key: 'created_at', label: 'Timestamp', render: (r) => <span className="font-mono text-[#64748B]">{formatDateTime(r.created_at)}</span> },
  ];

  if (query.isLoading) return <LoadingSkeleton rows={5} />;

  return (
    <>
      <AdvancedDataTable
        tableId="report_user_activity"
        title="User Activity Report"
        subtitle="Filterable activity report by date range, user role, and action type · Click any row for details"
        rows={query.data?.rows || []}
        columns={columns}
        onRowClick={openActivityDetail}
        exportFilename="argivit-user-activity-report"
        filterBar={
          <>
            <input type="date" value={start} max={end} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-[#CBD5E1] bg-white px-2 py-1 text-xs" />
            <input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-[#CBD5E1] bg-white px-2 py-1 text-xs" />
            <select value={role} onChange={(e) => setRole(e.target.value)} className="rounded-lg border border-[#CBD5E1] bg-white px-2 py-1 text-xs">
              <option value="">All Roles</option>
              <option value="admin">Admin</option>
              <option value="manager">Loan Processor</option>
              <option value="cashier">Cashier</option>
              <option value="shareholder">Shareholder</option>
            </select>
            <input
              type="text"
              value={action}
              onChange={(e) => setAction(e.target.value)}
              placeholder="Action prefix (e.g. loan, auth)..."
              className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs"
            />
          </>
        }
      />
      <RecordDetailDialog detail={selectedDetail} onClose={() => setSelectedDetail(null)} />
    </>
  );
}

export function SystemUsageReportPanel() {
  const [period, setPeriod] = useState<'monthly' | 'quarterly' | 'yearly'>('monthly');
  const chartWrapRef = useRef<HTMLDivElement | null>(null);

  const query = useQuery({
    queryKey: ['report-system-usage', period],
    queryFn: async () => (await apiRequest<SystemUsagePayload>(`/reports/system-usage?period=${period}`)).data,
  });

  async function handleExportPdfWithGraph() {
    if (!query.data) return;
    let chartImg: string | null = null;
    try {
      const svg = chartWrapRef.current?.querySelector('svg');
      if (svg) {
        const xml = new XMLSerializer().serializeToString(svg);
        const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(svgBlob);
        chartImg = await new Promise<string>((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = 1030;
            canvas.height = 380;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
              resolve(canvas.toDataURL('image/png'));
            } else {
              reject(new Error('No 2d context'));
            }
            URL.revokeObjectURL(url);
          };
          img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('SVG render error'));
          };
          img.src = url;
        });
      }
    } catch {
      chartImg = null;
    }

    const file = exportSystemUsagePdfWithChart(
      `System Usage Statistics (${period.toUpperCase()})`,
      `Requests: ${query.data.totals.total_requests} · Errors: ${query.data.totals.total_errors} · Revenue: ${formatPHP(query.data.totals.total_revenue)}`,
      ['Period Bucket', 'API Requests', 'Active Users', 'Avg Latency (ms)', 'Errors', 'Sales', 'Revenue'],
      query.data.series.map((s) => [
        s.bucket,
        s.requests,
        s.active_users,
        s.avg_latency_ms,
        s.errors,
        s.sales_count,
        formatPHP(s.revenue),
      ]),
      chartImg
    );
    toast.success(`Exported PDF with embedded graph: ${file}`);
  }

  if (query.isLoading) return <LoadingSkeleton rows={5} />;
  const data = query.data;
  if (!data) return null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2E8E4] bg-white p-4">
        <div className="flex items-center gap-1 rounded-lg border border-[#E2E8E4] bg-[#F7F9F8] p-1">
          {(['monthly', 'quarterly', 'yearly'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`rounded-md px-3 py-1 text-xs font-medium capitalize ${
                period === p ? 'bg-[#15803D] text-white' : 'text-[#475569]'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void handleExportPdfWithGraph()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#166534]"
        >
          <Download className="h-3.5 w-3.5" /> Export PDF with Graph
        </button>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
          <div className="text-xs text-[#64748B]">Total API Requests</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#0F172A]">{data.totals.total_requests}</div>
        </div>
        <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
          <div className="text-xs text-[#64748B]">System Errors</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#DC2626]">{data.totals.total_errors}</div>
        </div>
        <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
          <div className="text-xs text-[#64748B]">Completed Sales</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#0F172A]">{data.totals.total_sales}</div>
        </div>
        <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
          <div className="text-xs text-[#64748B]">Revenue</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#15803D]">{formatPHP(data.totals.total_revenue)}</div>
        </div>
      </div>

      <div className="rounded-xl border border-[#E2E8E4] bg-white p-5">
        <h3 className="mb-3 font-display text-sm font-semibold text-[#0F172A]">
          Usage Trend ({period.toUpperCase()})
        </h3>
        <div ref={chartWrapRef} className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data.series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E4" />
              <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: '#475569' }} />
              <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
              <Tooltip contentStyle={{ borderRadius: 8, borderColor: '#E2E8E4', fontSize: 12 }} />
              <Area type="monotone" dataKey="requests" name="API Requests" stroke="#15803D" fill="#DCFCE7" strokeWidth={2} />
              <Area type="monotone" dataKey="active_users" name="Active Users" stroke="#0F766E" fill="#CCFBF1" strokeWidth={2} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

export function CustomReportBuilderPanel({ isAdmin }: { isAdmin: boolean }) {
  const userRole = useAppStore((s) => s.session?.user.role);
  const navigateToWorkspace = useAppStore((s) => s.navigateToWorkspace);
  const [selectedDetail, setSelectedDetail] = useState<RecordDetailSpec | null>(null);
  const [dataset, setDataset] = useState<'sales' | 'loans' | 'inventory' | 'users' | 'audit'>('sales');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [status, setStatus] = useState('');
  const [role, setRole] = useState('');
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [ran, setRan] = useState(false);

  function openCustomRowDetail(r: Record<string, unknown>) {
    const canOpen = (ws: 'pos' | 'inventory' | 'loans' | 'settings') =>
      Boolean(userRole && canAccessWorkspace(userRole, ws));
    const actions: NonNullable<RecordDetailSpec['actions']> = [];
    if (dataset === 'sales' && canOpen('pos')) {
      const saleNum = typeof r.sale_number === 'string' ? r.sale_number : '';
      actions.push({
        label: 'Open in POS Sales & Returns',
        primary: true,
        onClick: () => navigateToWorkspace('pos', 'sales', saleNum ? { query: saleNum } : undefined),
      });
    } else if (dataset === 'loans' && canOpen('loans')) {
      const loanNum = typeof r.loan_number === 'string' ? r.loan_number : '';
      actions.push({
        label: 'Open in Loans',
        primary: true,
        onClick: () => navigateToWorkspace('loans', undefined, loanNum ? { loanNumber: loanNum } : undefined),
      });
    } else if (dataset === 'inventory' && canOpen('inventory')) {
      const sku = typeof r.sku === 'string' ? r.sku : '';
      actions.push({
        label: 'Open in Products & Inventory',
        primary: true,
        onClick: () => navigateToWorkspace('inventory', 'balances', sku ? { query: sku } : undefined),
      });
    } else if (dataset === 'users' && canOpen('settings')) {
      actions.push({
        label: 'Open User Management',
        primary: true,
        onClick: () => navigateToWorkspace('settings', 'users'),
      });
    } else if (dataset === 'audit' && canOpen('settings')) {
      actions.push({
        label: 'Open Full Audit Trail',
        primary: true,
        onClick: () => navigateToWorkspace('settings', 'audit'),
      });
    }

    const titleVal =
      String(r.sale_number || r.loan_number || r.sku || r.name || r.action || r.id || `Custom ${dataset} Record`);
    setSelectedDetail({
      title: titleVal,
      subtitle: `Custom Report Builder · ${dataset.toUpperCase()}`,
      fields: Object.entries(r).map(([k, v]) => ({
        label: k.replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        value: v === null || v === undefined || v === '' ? '—' : String(v),
        mono: true,
      })),
      actions,
    });
  }

  const runMutation = useMutation({
    mutationFn: async () =>
      apiRequest<{ dataset: string; row_count: number; rows: Array<Record<string, unknown>> }>('/reports/custom', {
        method: 'POST',
        body: JSON.stringify({
          dataset,
          start: start || undefined,
          end: end || undefined,
          status: status || undefined,
          role: role || undefined,
        }),
      }),
    onSuccess: (res) => {
      setRows(res.data.rows);
      setRan(true);
      toast.success(`Custom ${dataset} report generated (${res.data.row_count} rows).`);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Report generation failed.'),
  });

  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[#E2E8E4] bg-white p-5 space-y-4">
        <div>
          <h3 className="font-display text-base font-semibold text-[#0F172A]">Custom Report Builder</h3>
          <p className="text-xs text-[#64748B]">Build dynamic cross-module reports with custom filters and export to Excel, CSV, PDF, or JSON</p>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-5 text-xs">
          <select value={dataset} onChange={(e) => setDataset(e.target.value as typeof dataset)} className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-2">
            <option value="sales">POS & Shop Sales</option>
            <option value="loans">Cooperative Loans</option>
            <option value="inventory">Warehouse Inventory</option>
            {isAdmin ? <option value="users">User Accounts</option> : null}
            {isAdmin ? <option value="audit">Audit Trail</option> : null}
          </select>
          <input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-[#CBD5E1] px-3 py-2" aria-label="Start date" />
          <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-[#CBD5E1] px-3 py-2" aria-label="End date" />
          <input type="text" value={status} onChange={(e) => setStatus(e.target.value)} placeholder="Status (optional)" className="rounded-lg border border-[#CBD5E1] px-3 py-2" />
          <button
            type="button"
            disabled={runMutation.isPending}
            onClick={() => runMutation.mutate()}
            className="rounded-lg bg-[#15803D] px-4 py-2 font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
          >
            {runMutation.isPending ? 'Building...' : 'Build Report'}
          </button>
        </div>
        {dataset === 'users' ? (
          <div className="max-w-xs">
            <select value={role} onChange={(e) => setRole(e.target.value)} className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs">
              <option value="">All Roles</option>
              <option value="admin">Admin</option>
              <option value="manager">Loan Processor</option>
              <option value="cashier">Cashier</option>
              <option value="shareholder">Shareholder</option>
            </select>
          </div>
        ) : null}
      </div>

      {ran ? (
        <div className="overflow-hidden rounded-xl border border-[#E2E8E4] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8E4] px-5 py-3">
            <span className="text-xs font-semibold text-[#0F172A]">
              Result Preview ({rows.length} rows)
            </span>
            <div className="flex gap-2">
              {(['xlsx', 'csv', 'pdf', 'json'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  disabled={rows.length === 0}
                  onClick={() => {
                    const file = exportGenericDataset(`Custom ${dataset.toUpperCase()} Report`, `argivit-custom-${dataset}`, headers, rows, fmt);
                    toast.success(`Exported ${file}`);
                  }}
                  className="rounded-lg border border-[#CBD5E1] px-2.5 py-1 text-xs font-medium uppercase hover:border-[#15803D] disabled:opacity-40"
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>
          <div className="overflow-x-auto max-h-96">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-[#475569]">
                <tr>
                  {headers.map((h) => (
                    <th key={h} className="px-4 py-2.5 font-mono">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8E4]">
                {rows.slice(0, 100).map((r, i) => (
                  <tr
                    key={i}
                    onClick={() => openCustomRowDetail(r)}
                    className="cursor-pointer transition-colors hover:bg-emerald-50/50"
                  >
                    {headers.map((h) => (
                      <td key={h} className="px-4 py-2 font-mono text-[#334155]">{String(r[h] ?? '—')}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <RecordDetailDialog detail={selectedDetail} onClose={() => setSelectedDetail(null)} />
    </div>
  );
}

export function ReportSchedulesAndEmailPanel({ isAdmin }: { isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('Monthly Cooperative Executive Summary');
  const [reportType, setReportType] = useState('overview');
  const [frequency, setFrequency] = useState('monthly');
  const [format, setFormat] = useState('pdf');
  const [recipients, setRecipients] = useState('');

  // Quick one-off email report
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('Argivit Store Cooperative Report');
  const [emailSummary, setEmailSummary] = useState('Attached/summarized latest cooperative report metrics.');

  const schedulesQuery = useQuery({
    queryKey: ['report-schedules'],
    enabled: isAdmin,
    queryFn: async () => (await apiRequest<ReportScheduleRow[]>('/reports/schedules')).data,
  });

  const createSchedule = useMutation({
    mutationFn: async (e: FormEvent) => {
      e.preventDefault();
      return apiRequest('/reports/schedules', {
        method: 'POST',
        body: JSON.stringify({ name, report_type: reportType, frequency, format, recipients }),
      });
    },
    onSuccess: (res) => {
      toast.success(res.message);
      setRecipients('');
      queryClient.invalidateQueries({ queryKey: ['report-schedules'] });
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Could not save schedule.'),
  });

  const deleteSchedule = useMutation({
    mutationFn: async (id: string) => apiRequest(`/reports/schedules/${id}`, { method: 'DELETE' }),
    onSuccess: (res) => {
      toast.success(res.message);
      queryClient.invalidateQueries({ queryKey: ['report-schedules'] });
    },
  });

  const emailNow = useMutation({
    mutationFn: async (e: FormEvent) => {
      e.preventDefault();
      return apiRequest('/reports/email', {
        method: 'POST',
        body: JSON.stringify({ to: emailTo, subject: emailSubject, summary: emailSummary }),
      });
    },
    onSuccess: (res) => {
      toast.success(res.message);
      setEmailTo('');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Email dispatch failed.'),
  });

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
      <form onSubmit={(e) => emailNow.mutate(e)} className="rounded-xl border border-[#E2E8E4] bg-white p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Mail className="h-4 w-4 text-[#15803D]" />
          <h3 className="font-display text-sm font-semibold text-[#0F172A]">Email Report Now</h3>
        </div>
        <input
          type="email"
          required
          value={emailTo}
          onChange={(e) => setEmailTo(e.target.value)}
          placeholder="Recipient email address..."
          className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
        />
        <input
          type="text"
          required
          value={emailSubject}
          onChange={(e) => setEmailSubject(e.target.value)}
          className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
        />
        <textarea
          rows={3}
          required
          value={emailSummary}
          onChange={(e) => setEmailSummary(e.target.value)}
          className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs"
        />
        <button
          type="submit"
          disabled={emailNow.isPending}
          className="rounded-lg bg-[#15803D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
        >
          {emailNow.isPending ? 'Sending...' : 'Send Report Email'}
        </button>
      </form>

      {isAdmin ? (
        <div className="rounded-xl border border-[#E2E8E4] bg-white p-5 space-y-4">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-[#15803D]" />
            <h3 className="font-display text-sm font-semibold text-[#0F172A]">Auto-Scheduled Reports (Admin)</h3>
          </div>
          <form onSubmit={(e) => createSchedule.mutate(e)} className="space-y-2.5 text-xs">
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Schedule title"
              className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2"
            />
            <div className="grid grid-cols-3 gap-2">
              <select value={reportType} onChange={(e) => setReportType(e.target.value)} className="rounded-lg border border-[#CBD5E1] bg-white px-2 py-2">
                <option value="overview">Overview</option>
                <option value="pos">POS Sales</option>
                <option value="loans">Loans</option>
                <option value="user_activity">User Activity</option>
                <option value="audit_trail">Audit Trail</option>
                <option value="system_usage">System Usage</option>
              </select>
              <select value={frequency} onChange={(e) => setFrequency(e.target.value)} className="rounded-lg border border-[#CBD5E1] bg-white px-2 py-2">
                <option value="monthly">Monthly</option>
                <option value="weekly">Weekly</option>
                <option value="daily">Daily</option>
              </select>
              <select value={format} onChange={(e) => setFormat(e.target.value)} className="rounded-lg border border-[#CBD5E1] bg-white px-2 py-2">
                <option value="pdf">PDF</option>
                <option value="xlsx">Excel</option>
                <option value="csv">CSV</option>
                <option value="json">JSON</option>
              </select>
            </div>
            <input
              type="text"
              required
              value={recipients}
              onChange={(e) => setRecipients(e.target.value)}
              placeholder="Recipients (comma-separated emails)"
              className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2"
            />
            <button
              type="submit"
              disabled={createSchedule.isPending}
              className="rounded-lg bg-[#0F172A] px-4 py-2 font-semibold text-white disabled:opacity-50"
            >
              Save Schedule
            </button>
          </form>

          <div className="divide-y divide-[#E2E8E4] border-t border-[#E2E8E4] pt-2">
            {(schedulesQuery.data || []).map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                <div>
                  <div className="font-medium text-[#0F172A]">{s.name}</div>
                  <div className="text-[11px] text-[#64748B]">
                    {s.report_type} · {s.frequency} · {s.format.toUpperCase()} → {s.recipients}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusLabel tone="green" label={s.frequency} />
                  <button
                    type="button"
                    onClick={() => deleteSchedule.mutate(s.id)}
                    className="rounded border border-red-200 p-1 text-[#DC2626] hover:bg-red-50"
                    aria-label={`Delete schedule ${s.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
