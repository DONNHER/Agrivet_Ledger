import { Receipt } from 'lucide-react';
import { useTranslate } from '../../lib/language';
import { formatDateTime, formatPHP } from '../../lib/productAssets';
import type { Sale } from '../../types/domain';

export function PosSavedSales({
  sales,
  lastReceipt,
  offline,
  onPreviewReceipt,
}: {
  sales: Sale[];
  lastReceipt: Sale | null;
  offline: boolean;
  onPreviewReceipt: (sale: Sale) => void;
}) {
  const t = useTranslate();

  return (
    <section className="space-y-4" aria-label={t('Sales & Returns')}>
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-[#E2E8E4] bg-white p-4">
        <div className="min-w-0">
          <p className="text-sm text-[#475569]">
            {offline
              ? t('Reconnect to view server sales and process returns.')
              : t('Use the online ledger for synced sales and returns.')}
          </p>
        </div>
        {lastReceipt && (
          <button
            type="button"
            onClick={() => onPreviewReceipt(lastReceipt)}
            className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-emerald-200 px-3 text-sm font-medium text-[#15803D] hover:bg-emerald-50"
          >
            <Receipt className="h-4 w-4" aria-hidden="true" />
            {t('Last Receipt')}
          </button>
        )}
      </div>
      <div className="space-y-3">
        <h3 className="font-display text-sm font-semibold text-[#0F172A]">{t('Cash sales awaiting sync')}</h3>
        {sales.length === 0 ? (
          <p className="rounded-xl border border-[#E2E8E4] bg-white p-4 text-sm text-[#475569]">
            {t('No cash sales are waiting to sync.')}
          </p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3">
            {sales.map((sale) => (
              <article key={sale.id} className="min-w-0 rounded-xl border border-[#E2E8E4] bg-white p-4">
                <h4 className="break-words font-mono text-sm font-semibold text-[#0F172A]">{sale.sale_number}</h4>
                <p className="mt-1 text-xs text-[#64748B]">{formatDateTime(sale.created_at)}</p>
                <ul className="my-3 space-y-1 text-xs text-[#334155]">
                  {sale.items.map((item) => (
                    <li key={item.id} className="break-words">{item.quantity} × {item.product_name} · {item.unit_name}</li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8E4] pt-3">
                  <span className="font-mono text-sm font-semibold text-[#0F172A]">{formatPHP(sale.total)}</span>
                  <button
                    type="button"
                    onClick={() => onPreviewReceipt(sale)}
                    className="min-h-10 rounded-lg border border-[#CBD5E1] px-3 text-xs font-medium text-[#15803D] hover:bg-emerald-50"
                  >
                    {t('View Receipt')}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
