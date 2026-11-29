import { Fragment, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Activity, AlertOctagon, ChevronDown, ChevronUp, Search } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { formatDateTime } from '../../lib/productAssets';
import { PaginationBar, type PaginationMeta } from '../../components/ui/PaginationBar';
import { EmptyState, ErrorState, LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';

interface ErrorLogRow {
  id: string;
  level: string;
  source: string;
  message: string;
  exception_class: string | null;
  stack_trace: string | null;
  method: string | null;
  path: string | null;
  status_code: number | null;
  user_name: string | null;
  ip: string | null;
  created_at: string;
}

interface AccessLogRow {
  id: string;
  user_id: string | null;
  user_name: string | null;
  user_role: string | null;
  module: string;
  feature: string;
  method: string | null;
  path: string;
  status_code: number;
  duration_ms: number;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
}

export function ErrorLogsPanel() {
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(15);

  const query = useQuery({
    queryKey: ['admin-error-logs', search, source, page, perPage],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(page),
        per_page: String(perPage),
      });
      if (search.trim()) params.set('q', search.trim());
      if (source) params.set('source', source);
      return apiRequest<ErrorLogRow[]>(`/admin/error-logs?${params.toString()}`);
    },
  });
  const rows = query.data?.data || [];
  const meta = (query.data?.meta as PaginationMeta | undefined) || {};

  return (
    <div className="overflow-hidden rounded-xl border border-[#E2E8E4] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8E4] px-5 py-4">
        <div className="flex items-center gap-2">
          <AlertOctagon className="h-4 w-4 text-[#DC2626]" />
          <div>
            <h3 className="font-display text-sm font-semibold text-[#0F172A]">
              System Error Logs & Stack Traces
            </h3>
            <p className="text-xs text-[#64748B]">
              Captured backend exceptions and client runtime errors with stack traces
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => query.refetch()}
          className="rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F7F9F8]"
        >
          Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 border-b border-[#E2E8E4] bg-[#F7F9F8] px-5 py-3 sm:grid-cols-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search error message, exception, path, user..."
            className="w-full rounded-lg border border-[#CBD5E1] bg-white py-1.5 pl-8 pr-3 text-xs"
          />
        </div>
        <select
          aria-label="Filter by error source"
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            setPage(1);
          }}
          className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs"
        >
          <option value="">All Sources</option>
          <option value="backend">Backend (Laravel API)</option>
          <option value="frontend">Frontend (Browser)</option>
        </select>
      </div>

      {query.isLoading ? (
        <div className="p-5"><LoadingSkeleton rows={4} /></div>
      ) : query.isError ? (
        <div className="p-5"><ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} /></div>
      ) : rows.length === 0 ? (
        <div className="p-5">
          <EmptyState title="No error logs recorded" description="System errors and stack traces will appear here when captured." />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-[#475569]">
              <tr>
                <th className="px-4 py-3">Level</th>
                <th className="px-4 py-3">Source</th>
                <th className="px-4 py-3">Message & Path</th>
                <th className="px-4 py-3">User / IP</th>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-4 py-3 text-right">Stack</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8E4]">
              {rows.map((row) => {
                const open = expandedId === row.id;
                return (
                  <Fragment key={row.id}>
                    <tr className="hover:bg-red-50/40">
                      <td className="px-4 py-3">
                        <StatusLabel tone="red" label={row.level} />
                      </td>
                      <td className="px-4 py-3 font-mono uppercase text-[#475569]">{row.source}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[#0F172A] line-clamp-2">{row.message}</div>
                        <div className="font-mono text-[11px] text-[#64748B]">
                          {row.method || ''} {row.path || '—'} {row.status_code ? `(${row.status_code})` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[#475569]">
                        <div>{row.user_name || 'Guest'}</div>
                        <div className="font-mono text-[11px] text-[#64748B]">{row.ip || '—'}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[#64748B] tabular-nums">{formatDateTime(row.created_at)}</td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setExpandedId(open ? null : row.id)}
                          className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] px-2 py-1 text-[11px] font-medium text-[#334155]"
                        >
                          {open ? <>Hide <ChevronUp className="h-3 w-3" /></> : <>Trace <ChevronDown className="h-3 w-3" /></>}
                        </button>
                      </td>
                    </tr>
                    {open ? (
                      <tr className="bg-[#FEF2F2]/60">
                        <td colSpan={6} className="px-4 py-3">
                          <div className="rounded-lg border border-red-200 bg-white p-3">
                            <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#991B1B]">
                              {row.exception_class || 'Exception'} Stack Trace
                            </div>
                            <pre className="max-h-64 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-[#0F172A]">
                              {row.stack_trace || 'No stack trace captured.'}
                            </pre>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <PaginationBar
            page={page}
            perPage={perPage}
            total={meta.total ?? rows.length}
            totalPages={meta.total_pages ?? 1}
            itemCount={rows.length}
            isFetching={query.isFetching}
            pageSizes={[15, 25, 50]}
            onPageChange={setPage}
            onPerPageChange={(next) => {
              setPerPage(next);
              setPage(1);
            }}
          />
        </div>
      )}
    </div>
  );
}

export function AccessLogsPanel() {
  const [search, setSearch] = useState('');
  const [moduleFilter, setModuleFilter] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(15);

  const query = useQuery({
    queryKey: ['admin-access-logs', search, moduleFilter, page, perPage],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const params = new URLSearchParams({
        page: String(page),
        per_page: String(perPage),
      });
      if (search.trim()) params.set('q', search.trim());
      if (moduleFilter) params.set('module', moduleFilter);
      return apiRequest<AccessLogRow[]>(`/admin/access-logs?${params.toString()}`);
    },
  });
  const rows = query.data?.data || [];
  const meta = (query.data?.meta as PaginationMeta | undefined) || {};

  return (
    <div className="overflow-hidden rounded-xl border border-[#E2E8E4] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8E4] px-5 py-4">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-[#15803D]" />
          <div>
            <h3 className="font-display text-sm font-semibold text-[#0F172A]">
              Access Logs — Page Visits & Feature Usage
            </h3>
            <p className="text-xs text-[#64748B]">
              Tracked workspace page visits, API endpoint usage, latency, and client IP
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => query.refetch()}
          className="rounded-lg border border-[#CBD5E1] px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F7F9F8]"
        >
          Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 border-b border-[#E2E8E4] bg-[#F7F9F8] px-5 py-3 sm:grid-cols-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search user, module, feature, or path..."
            className="w-full rounded-lg border border-[#CBD5E1] bg-white py-1.5 pl-8 pr-3 text-xs"
          />
        </div>
        <select
          aria-label="Filter by module"
          value={moduleFilter}
          onChange={(e) => {
            setModuleFilter(e.target.value);
            setPage(1);
          }}
          className="w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs"
        >
          <option value="">All Modules</option>
          <option value="dashboard">Dashboard</option>
          <option value="inventory">Inventory</option>
          <option value="pos">POS</option>
          <option value="shop">Online Shop</option>
          <option value="orders">Orders</option>
          <option value="shareholders">Shareholders</option>
          <option value="loans">Loans</option>
          <option value="reports">Reports</option>
          <option value="admin">Admin</option>
          <option value="auth">Auth</option>
        </select>
      </div>

      {query.isLoading ? (
        <div className="p-5"><LoadingSkeleton rows={4} /></div>
      ) : query.isError ? (
        <div className="p-5"><ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} /></div>
      ) : rows.length === 0 ? (
        <div className="p-5">
          <EmptyState title="No access records yet" description="Page visits and API feature calls appear here automatically." />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-[#475569]">
              <tr>
                <th className="px-4 py-3">User / Role</th>
                <th className="px-4 py-3">Module</th>
                <th className="px-4 py-3">Feature / Path</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Duration</th>
                <th className="px-4 py-3">IP</th>
                <th className="px-4 py-3 text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8E4]">
              {rows.map((row) => (
                <tr key={row.id} className="hover:bg-[#F7F9F8]">
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-[#0F172A]">{row.user_name || 'Guest'}</div>
                    <div className="text-[11px] capitalize text-[#64748B]">{row.user_role || 'public'}</div>
                  </td>
                  <td className="px-4 py-2.5 font-mono uppercase text-[#15803D]">{row.module}</td>
                  <td className="px-4 py-2.5 font-mono text-[#334155]">{row.feature}</td>
                  <td className="px-4 py-2.5">
                    <StatusLabel
                      tone={row.status_code >= 500 ? 'red' : row.status_code >= 400 ? 'amber' : 'green'}
                      label={String(row.status_code)}
                    />
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#475569]">
                    {row.duration_ms} ms
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[#64748B]">{row.ip || '—'}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#64748B]">
                    {formatDateTime(row.created_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <PaginationBar
            page={page}
            perPage={perPage}
            total={meta.total ?? rows.length}
            totalPages={meta.total_pages ?? 1}
            itemCount={rows.length}
            isFetching={query.isFetching}
            pageSizes={[15, 25, 50]}
            onPageChange={setPage}
            onPerPageChange={(next) => {
              setPerPage(next);
              setPage(1);
            }}
          />
        </div>
      )}
    </div>
  );
}
