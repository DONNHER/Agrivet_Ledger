import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';

export interface PaginationMeta {
  page?: number;
  per_page?: number;
  total?: number;
  total_pages?: number;
  has_more?: boolean;
}

export function PaginationBar({
  page,
  perPage,
  total,
  totalPages,
  itemCount,
  isFetching = false,
  compact = false,
  pageSizes = [10, 25, 50],
  onPageChange,
  onPerPageChange,
}: {
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
  itemCount: number;
  isFetching?: boolean;
  compact?: boolean;
  pageSizes?: number[];
  onPageChange: (nextPage: number) => void;
  onPerPageChange?: (nextPerPage: number) => void;
}) {
  const safePage = Math.max(1, Math.min(page, Math.max(1, totalPages)));
  const start = total === 0 || itemCount === 0 ? 0 : (safePage - 1) * perPage + 1;
  const end = total === 0 || itemCount === 0 ? 0 : Math.min((safePage - 1) * perPage + itemCount, total);

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8E4] bg-[#F7F9F8] text-xs text-[#475569] ${
        compact ? 'px-3 py-2' : 'px-4 py-3'
      }`}
    >
      <div className="flex items-center gap-2">
        <span>
          Showing{' '}
          <span className="font-mono font-medium text-[#0F172A]">
            {start}–{end}
          </span>{' '}
          of <span className="font-mono font-medium text-[#0F172A]">{total}</span> records
        </span>
        {isFetching ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-[#14532D]">
            <Loader2 className="h-3 w-3 animate-spin" />
            Loading…
          </span>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {onPerPageChange ? (
          <label className="inline-flex items-center gap-1.5">
            <span>Rows:</span>
            <select
              aria-label="Rows per page"
              value={perPage}
              onChange={(e) => onPerPageChange(Number(e.target.value))}
              className="rounded border border-[#CBD5E1] bg-white px-2 py-1 text-xs text-[#0F172A]"
            >
              {pageSizes.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safePage <= 1 || isFetching}
            onClick={() => onPageChange(Math.max(1, safePage - 1))}
            className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:border-[#15803D] disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Previous
          </button>
          <span className="px-2 font-mono text-[#0F172A]">
            Page {safePage} / {Math.max(1, totalPages)}
          </span>
          <button
            type="button"
            disabled={safePage >= totalPages || isFetching}
            onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
            className="inline-flex items-center gap-1 rounded border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-medium text-[#0F172A] hover:border-[#15803D] disabled:opacity-40"
          >
            Next
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
