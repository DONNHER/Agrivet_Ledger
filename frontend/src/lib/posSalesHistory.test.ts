import assert from 'node:assert/strict';
import test from 'node:test';
import type { Sale } from '../types/domain';
import { filterSavedSales } from './posSalesHistory';

const sale: Sale = {
  id: 'checkout-1',
  sale_number: 'SALE-001',
  cashier_id: 'cashier-1',
  cashier_name: 'Lea Mendoza',
  terminal_id: 'TERMINAL-001',
  total: 250,
  payment_method: 'cash',
  status: 'completed',
  source: 'offline_sync',
  created_at: '2026-12-02T03:00:00Z',
  items: [{
    id: 'item-1',
    sale_id: 'checkout-1',
    product_id: 'feed',
    product_name: 'Broiler grower',
    sku: 'FEED-001',
    quantity: 1,
    unit_id: 'sack',
    unit_name: '25 kg sack',
    conversion_factor: 25,
    quantity_base: 25,
    unit_price: 250,
    line_total: 250,
  }],
};

test('saved rows prefer the latest server receipt over local copies of the same sale', () => {
  const downloaded: Sale = { ...sale, id: 'sale-checkout-1' };
  const returned: Sale = { ...downloaded, status: 'returned', refunded_total: 250 };
  const saved = { receipts: [downloaded], originals: [sale], queued: [sale], lastReceipt: sale };

  assert.deepEqual(filterSavedSales(saved, [returned], '', '', ''), [
    { sale: returned, localStatus: undefined },
  ]);
  assert.equal(filterSavedSales(saved, [returned], '', 'completed', '').length, 0);
});

test('saved rows show queued checkouts and use the same search and filters', () => {
  const older: Sale = {
    ...sale,
    id: 'sale-checkout-2',
    sale_number: 'SALE-002',
    created_at: '2026-12-01T03:00:00Z',
    payment_method: 'gcash',
  };
  const saved = { receipts: [older], originals: [sale], queued: [sale], lastReceipt: sale };

  assert.deepEqual(
    filterSavedSales(saved, [], 'feed-001', 'completed', '').map(({ sale, localStatus }) => [sale.id, localStatus]),
    [['checkout-1', 'Awaiting sync'], ['sale-checkout-2', undefined]],
  );
  assert.deepEqual(filterSavedSales(saved, [], 'lea', '', 'gcash').map(({ sale }) => sale.id), ['sale-checkout-2']);
  assert.equal(filterSavedSales(saved, [], 'missing', '', '').length, 0);
  assert.deepEqual(filterSavedSales({ ...saved, queued: [], lastReceipt: null }, [], 'feed-001', '', 'cash'), [
    { sale, localStatus: 'Saved locally' },
  ]);
});
