import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Columns3, Download, FileSpreadsheet, Search } from 'lucide-react';
import { exportGenericDataset } from '../../lib/reportExport';
import { toast } from '../../stores/toast-store';

export interface TableColumn<T> {
  key: string;
  label: string;
  sortable?: boolean;
  searchable?: boolean;
  align?: 'left' | 'right';
  defaultVisible?: boolean;
  exportValue?: (row: T) => string | number;
  sortValue?: (row: T) => string | number;
  render: (row: T) => ReactNode;
}

export interface BulkActionOption<T> {
  id: string;
  label: string;
  tone?: 'default' | 'danger';
  onExecute: (selectedRows: T[]) => void;
}

export interface ServerPaginationConfig {
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
  isFetching?: boolean;
  search?: string;
  onSearchChange?: (query: string) => void;
  onPageChange: (page: number) => void;
  onPerPageChange: (perPage: number) => void;
}

export function AdvancedDataTable<T extends { id: string }>({
  tableId,
  title,
  subtitle,
  rows,
  columns,
  exportFilename,
  headerActions,
  hideExportButtons = false,
  filterBar,
  bulkActions = [],
  emptyTitle = 'No records found',
  emptyDescription = 'Try adjusting your search or filters.',
  rowClassName,
  onRowClick,
  serverPagination,
}: {
  tableId: string;
  title: string;
  subtitle?: string;
  rows: T[];
  columns: TableColumn<T>[];
  exportFilename: string;
  headerActions?: ReactNode;
  hideExportButtons?: boolean;
  filterBar?: ReactNode;
  bulkActions?: BulkActionOption<T>[];
  emptyTitle?: string;
  emptyDescription?: string;
  rowClassName?: (row: T) => string;
  onRowClick?: (row: T) => void;
  serverPagination?: ServerPaginationConfig;
}) {
  const storageKey = `argivit_cols_${tableId}`;
  const [visibleKeys, setVisibleKeys] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as string[];
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return columns.filter((c) => c.defaultVisible !== false).map((c) => c.key);
  });

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(visibleKeys));
    } catch {
      // ignore storage errors
    }
  }, [storageKey, visibleKeys]);

  const [globalSearch, setGlobalSearch] = useState('');
  const [showColumnSearch, setShowColumnSearch] = useState(false);
  const [columnSearch, setColumnSearch] = useState<Record<string, string>>({});
  const [showColMenu, setShowColMenu] = useState(false);
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [perPage, setPerPage] = useState<number>(10);
  const [page, setPage] = useState<number>(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const activeColumns = useMemo(
    () => columns.filter((c) => visibleKeys.includes(c.key)),
    [columns, visibleKeys]
  );

  const filteredRows = useMemo(() => {
    const gTerm = globalSearch.trim().toLowerCase();
    return rows.filter((row) => {
      if (gTerm) {
        const haystack = columns
          .map((col) => {
            const val = col.exportValue ? col.exportValue(row) : (row as Record<string, unknown>)[col.key];
            return String(val ?? '').toLowerCase();
          })
          .join(' ');
        if (!haystack.includes(gTerm)) return false;
      }
      for (const [key, term] of Object.entries(columnSearch)) {
        const t = term.trim().toLowerCase();
        if (!t) continue;
        const col = columns.find((c) => c.key === key);
        const val = col?.exportValue ? col.exportValue(row) : (row as Record<string, unknown>)[key];
        if (!String(val ?? '').toLowerCase().includes(t)) return false;
      }
      return true;
    });
  }, [rows, columns, globalSearch, columnSearch]);

  const sortedRows = useMemo(() => {
    if (!sortKey) return filteredRows;
    const col = columns.find((c) => c.key === sortKey);
    if (!col) return filteredRows;
    return [...filteredRows].sort((a, b) => {
      const av = col.sortValue
        ? col.sortValue(a)
        : col.exportValue
          ? col.exportValue(a)
          : String((a as Record<string, unknown>)[col.key] ?? '');
      const bv = col.sortValue
        ? col.sortValue(b)
        : col.exportValue
          ? col.exportValue(b)
          : String((b as Record<string, unknown>)[col.key] ?? '');
      const cmp =
        typeof av === 'number' && typeof bv === 'number'
          ? av - bv
          : String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [filteredRows, columns, sortKey, sortDir]);

  const effectivePerPage = serverPagination ? serverPagination.perPage : perPage;
  const totalRecords = serverPagination ? serverPagination.total : sortedRows.length;
  const totalPages = serverPagination
    ? Math.max(1, serverPagination.totalPages)
    : Math.max(1, Math.ceil(sortedRows.length / effectivePerPage));
  const safePage = serverPagination
    ? Math.max(1, Math.min(serverPagination.page, totalPages))
    : Math.min(page, totalPages);
  const pageRows = serverPagination
    ? sortedRows
    : sortedRows.slice((safePage - 1) * effectivePerPage, safePage * effectivePerPage);

  const selectedRows = useMemo(
    () => rows.filter((r) => selectedIds.includes(r.id)),
    [rows, selectedIds]
  );

  function toggleSort(key: string) {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  }

  function toggleColumn(key: string) {
    setVisibleKeys((prev) => {
      if (prev.includes(key)) {
        if (prev.length <= 1) return prev;
        return prev.filter((k) => k !== key);
      }
      return [...prev, key];
    });
  }

  function toggleSelectAllPage() {
    const idsOnPage = pageRows.map((r) => r.id);
    const allSelected = idsOnPage.length > 0 && idsOnPage.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !idsOnPage.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...idsOnPage])));
    }
  }

  function handleExport(format: 'xlsx' | 'csv' | 'pdf' | 'json', subset?: T[]) {
    const target = subset && subset.length > 0 ? subset : sortedRows;
    if (target.length === 0) return;
    const exportCols = activeColumns.filter((c) => c.key !== 'actions');
    const headers = exportCols.map((c) => c.label);
    const dataRows = target.map((row) => {
      const obj: Record<string, unknown> = {};
      for (const col of exportCols) {
        obj[col.label] = col.exportValue ? col.exportValue(row) : (row as Record<string, unknown>)[col.key] ?? '';
      }
      return obj;
    });
    const file = exportGenericDataset(title, exportFilename, headers, dataRows, format);
    toast.success(`Exported ${target.length} row(s) to ${file}`);
  }

  const enableBulk = bulkActions.length > 0;

  return (
    <div className="overflow-hidden rounded-xl border border-[#E2E8E4] bg-white">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8E4] px-5 py-4">
        <div>
          <h2 className="font-display text-base font-semibold text-[#0F172A]">{title}</h2>
          {subtitle ? <p className="text-xs text-[#64748B]">{subtitle}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!hideExportButtons ? headerActions : null}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowColMenu((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F7F9F8]"
            >
              <Columns3 className="h-3.5 w-3.5" /> Columns
            </button>
            {showColMenu ? (
              <div className="absolute right-0 z-20 mt-1 w-48 rounded-xl border border-[#E2E8E4] bg-white p-2 shadow-lg">
                <div className="px-2 py-1 text-[11px] font-semibold uppercase text-[#64748B]">
                  Visible Columns
                </div>
                {columns.map((col) => (
                  <label
                    key={col.key}
                    className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-[#F7F9F8]"
                  >
                    <input
                      type="checkbox"
                      checked={visibleKeys.includes(col.key)}
                      onChange={() => toggleColumn(col.key)}
                      className="accent-[#15803D]"
                    />
                    <span>{col.label}</span>
                  </label>
                ))}
              </div>
            ) : null}
          </div>

          {hideExportButtons ? headerActions : (
            <>
              <button
                type="button"
                onClick={() => handleExport('xlsx')}
                disabled={sortedRows.length === 0}
                className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:border-[#15803D] disabled:opacity-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-[#15803D]" /> Excel
              </button>
              <button
                type="button"
                onClick={() => handleExport('csv')}
                disabled={sortedRows.length === 0}
                className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:border-[#15803D] disabled:opacity-50"
              >
                CSV
              </button>
              <button
                type="button"
                onClick={() => handleExport('json')}
                disabled={sortedRows.length === 0}
                className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F172A] hover:border-[#15803D] disabled:opacity-50"
              >
                JSON
              </button>
              <button
                type="button"
                onClick={() => handleExport('pdf')}
                disabled={sortedRows.length === 0}
                className="inline-flex items-center gap-1 rounded-lg bg-[#15803D] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#166534] disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" /> PDF
              </button>
            </>
          )}
        </div>
      </div>

      {/* Search & Filters Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8E4] bg-[#F7F9F8] px-5 py-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative min-w-[200px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
            <input
              type="search"
              aria-label={`Search ${title}`}
              value={serverPagination?.onSearchChange ? (serverPagination.search ?? '') : globalSearch}
              onChange={(e) => {
                if (serverPagination?.onSearchChange) {
                  serverPagination.onSearchChange(e.target.value);
                } else {
                  setGlobalSearch(e.target.value);
                  setPage(1);
                }
              }}
              placeholder="Global search across all columns..."
              className="w-full rounded-lg border border-[#CBD5E1] bg-white py-1.5 pl-8 pr-3 text-xs"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowColumnSearch((v) => !v)}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
              showColumnSearch
                ? 'border-[#15803D] bg-[#F0FDF4] text-[#15803D]'
                : 'border-[#CBD5E1] bg-white text-[#475569]'
            }`}
          >
            Column Filters
          </button>
          {filterBar}
        </div>

        <div className="flex items-center gap-2 text-xs text-[#475569]">
          <label className="inline-flex items-center gap-1.5">
            <span>Rows:</span>
            <select
              aria-label="Rows per page"
              value={effectivePerPage}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (serverPagination) {
                  serverPagination.onPerPageChange(next);
                } else {
                  setPerPage(next);
                  setPage(1);
                }
              }}
              className="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs"
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </label>
        </div>
      </div>

      {/* Bulk Action Selection Bar */}
      {enableBulk && selectedIds.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200 bg-emerald-50 px-5 py-2.5 text-xs">
          <div className="font-semibold text-[#14532D]">
            {selectedIds.length} record{selectedIds.length === 1 ? '' : 's'} selected
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExport('xlsx', selectedRows)}
              className="rounded border border-[#15803D] bg-white px-2.5 py-1 font-medium text-[#15803D] hover:bg-emerald-50"
            >
              Export Selected
            </button>
            {bulkActions.map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={() => {
                  act.onExecute(selectedRows);
                  setSelectedIds([]);
                }}
                className={`rounded px-2.5 py-1 font-medium ${
                  act.tone === 'danger'
                    ? 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
                    : 'bg-[#15803D] text-white hover:bg-[#166534]'
                }`}
              >
                {act.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-[#475569] underline"
            >
              Clear
            </button>
          </div>
        </div>
      ) : null}

      {/* Data Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-[#475569]">
            <tr>
              {enableBulk ? (
                <th className="w-10 px-4 py-3">
                  <input
                    type="checkbox"
                    aria-label="Select all rows on page"
                    checked={pageRows.length > 0 && pageRows.every((r) => selectedIds.includes(r.id))}
                    onChange={toggleSelectAllPage}
                    className="accent-[#15803D]"
                  />
                </th>
              ) : null}
              {activeColumns.map((col) => (
                <th
                  key={col.key}
                  className={`px-4 py-3 font-medium ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                >
                  {col.sortable !== false && col.key !== 'actions' ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key)}
                      className="inline-flex items-center gap-1 hover:text-[#0F172A]"
                    >
                      <span>{col.label}</span>
                      {sortKey === col.key ? (
                        sortDir === 'asc' ? (
                          <ArrowUp className="h-3 w-3 text-[#15803D]" />
                        ) : (
                          <ArrowDown className="h-3 w-3 text-[#15803D]" />
                        )
                      ) : (
                        <ArrowUpDown className="h-3 w-3 opacity-40" />
                      )}
                    </button>
                  ) : (
                    col.label
                  )}
                </th>
              ))}
            </tr>
            {showColumnSearch ? (
              <tr className="bg-white">
                {enableBulk ? <th className="px-4 py-2" /> : null}
                {activeColumns.map((col) => (
                  <th key={col.key} className="px-4 py-2 font-normal">
                    {col.searchable !== false && col.key !== 'actions' ? (
                      <input
                        type="search"
                        value={columnSearch[col.key] || ''}
                        onChange={(e) => {
                          setColumnSearch((prev) => ({ ...prev, [col.key]: e.target.value }));
                          setPage(1);
                        }}
                        placeholder={`Filter ${col.label}...`}
                        className="w-full rounded border border-[#CBD5E1] px-2 py-1 text-[11px]"
                      />
                    ) : null}
                  </th>
                ))}
              </tr>
            ) : null}
          </thead>
          <tbody className="divide-y divide-[#E2E8E4]">
            {pageRows.length === 0 ? (
              <tr>
                <td
                  colSpan={activeColumns.length + (enableBulk ? 1 : 0)}
                  className="px-5 py-8 text-center"
                >
                  <div className="font-medium text-[#0F172A]">{emptyTitle}</div>
                  <div className="mt-1 text-xs text-[#64748B]">{emptyDescription}</div>
                </td>
              </tr>
            ) : (
              pageRows.map((row) => (
                <tr
                  key={row.id}
                  onClick={
                    onRowClick
                      ? (event) => {
                          if ((event.target as HTMLElement).closest('button, a, input, select, label')) return;
                          onRowClick(row);
                        }
                      : undefined
                  }
                  className={`${rowClassName ? rowClassName(row) : 'hover:bg-[#F7F9F8]/70'}${
                    onRowClick ? ' cursor-pointer transition-colors hover:bg-emerald-50/50' : ''
                  }`}
                >
                  {enableBulk ? (
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Select row ${row.id}`}
                        checked={selectedIds.includes(row.id)}
                        onChange={() =>
                          setSelectedIds((prev) =>
                            prev.includes(row.id) ? prev.filter((id) => id !== row.id) : [...prev, row.id]
                          )
                        }
                        className="accent-[#15803D]"
                      />
                    </td>
                  ) : null}
                  {activeColumns.map((col) => (
                    <td
                      key={col.key}
                      className={`px-4 py-3 ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8E4] bg-[#F7F9F8] px-5 py-3 text-xs text-[#475569]">
        <div className="flex items-center gap-2">
          <span>
            Showing{' '}
            <span className="font-mono font-medium text-[#0F172A]">
              {totalRecords === 0 || pageRows.length === 0 ? 0 : (safePage - 1) * effectivePerPage + 1}–
              {totalRecords === 0 || pageRows.length === 0
                ? 0
                : Math.min((safePage - 1) * effectivePerPage + pageRows.length, totalRecords)}
            </span>{' '}
            of <span className="font-mono font-medium text-[#0F172A]">{totalRecords}</span> records
          </span>
          {serverPagination?.isFetching ? (
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-[#14532D]">
              Loading page…
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safePage <= 1 || Boolean(serverPagination?.isFetching)}
            onClick={() => {
              if (serverPagination) {
                serverPagination.onPageChange(Math.max(1, safePage - 1));
              } else {
                setPage((p) => Math.max(1, p - 1));
              }
            }}
            className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium disabled:opacity-40"
          >
            Previous
          </button>
          <span className="px-2 font-mono">
            Page {safePage} / {totalPages}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages || Boolean(serverPagination?.isFetching)}
            onClick={() => {
              if (serverPagination) {
                serverPagination.onPageChange(Math.min(totalPages, safePage + 1));
              } else {
                setPage((p) => Math.min(totalPages, p + 1));
              }
            }}
            className="rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
