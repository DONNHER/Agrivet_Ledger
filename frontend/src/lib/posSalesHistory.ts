import type { Sale } from '../types/domain';

export interface SavedSales {
  receipts: readonly Sale[];
  originals: readonly Sale[];
  queued: readonly Sale[];
  lastReceipt: Sale | null;
}

export interface SalesLedgerRow {
  sale: Sale;
  localStatus?: 'Awaiting sync' | 'Saved locally';
}

export function saleReference(sale: Sale): string {
  // Local checkouts use the UUID that the server prefixes with "sale-".
  return sale.id.replace(/^sale-/, '');
}

export function filterSavedSales(
  saved: SavedSales,
  lastLivePage: readonly Sale[],
  search: string,
  status: string,
  payment: string,
): SalesLedgerRow[] {
  const bySaleId = new Map<string, SalesLedgerRow>();
  const add = (sale: Sale, localStatus?: SalesLedgerRow['localStatus']) => {
    bySaleId.set(saleReference(sale), { sale, localStatus });
  };

  if (saved.lastReceipt) add(saved.lastReceipt, 'Saved locally');
  for (const sale of saved.originals) add(sale, 'Saved locally');
  for (const sale of saved.queued) add(sale, 'Awaiting sync');
  for (const sale of saved.receipts) add(sale);
  for (const sale of lastLivePage) add(sale);

  const query = search.toLowerCase();
  return [...bySaleId.values()]
    .filter(({ sale }) =>
      (!status || sale.status === status) &&
      (!payment || sale.payment_method === payment) &&
      (!query || [sale.sale_number, sale.cashier_name ?? '', ...sale.items.flatMap((item) => [item.product_name, item.sku])]
        .some((value) => value.toLowerCase().includes(query)))
    )
    .sort((a, b) => Date.parse(b.sale.created_at) - Date.parse(a.sale.created_at) || b.sale.id.localeCompare(a.sale.id));
}
