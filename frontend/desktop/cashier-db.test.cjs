const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync, rmdirSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { openCashierDatabase } = require('./cashier-db.cjs');

const id = 'f8af6d04-5171-4116-a118-3b94f3e1ac72';
const sale = {
  event_id: id, event_type: 'pos.sale.completed', terminal_id: 'TERMINAL-001',
  cashier_id: 'cashier', occurred_at: '2026-11-21T00:00:00.000Z',
  payload: {
    sale_id: id, payment_method: 'cash', total: 35,
    items: [{ product_id: 'grain', product_name: 'Grain', sku: 'GRAIN', unit_id: 'kg', unit_name: 'kg',
      quantity: 1, conversion_factor: 1, quantity_base: 1, unit_price: 35, line_total: 35 }],
  },
};

test('cashier store keeps cash sales on restart and clears only acknowledged sale IDs', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'argivit-offline-'));
  const path = join(directory, 'register.json');
  let register = openCashierDatabase(path);
  t.after(() => {
    register.close();
    rmSync(path, { force: true });
    rmdirSync(directory);
  });
  register.setApiOrigin('https://store.example.com');
  register.saveCatalog([{ id: 'grain' }]);
  assert.throws(() => register.queueSale({ ...sale, payload: { ...sale.payload, payment_method: 'gcash' } }), /cash sale/);
  assert.deepEqual(register.queueSale(sale), [sale]);
  assert.deepEqual(register.queueSale(sale), [sale]);
  assert.throws(() => register.setApiOrigin('https://other.example.com'), /Sync the pending/);
  register.close();

  register = openCashierDatabase(path);
  assert.deepEqual(register.snapshot(), { catalog: [{ id: 'grain' }], outbox: [sale] });
  assert.deepEqual(register.acknowledgeSales(['ad4272bc-49a6-4448-802d-fd718abce8b2']), [sale]);
  assert.deepEqual(register.acknowledgeSales([id]), []);
  assert.equal(register.setApiOrigin('https://other.example.com'), true);
  assert.deepEqual(register.snapshot(), { catalog: null, outbox: [] });
});

test('cashier imports the legacy SQLite store once and retains acknowledged sales state', (t) => {
  const { DatabaseSync } = require('node:sqlite');
  const directory = mkdtempSync(join(tmpdir(), 'argivit-register-migration-'));
  const legacyPath = join(directory, 'cashier.sqlite');
  const newPath = join(directory, 'cashier-store.json');
  t.after(() => {
    rmSync(legacyPath, { force: true });
    rmSync(newPath, { force: true });
    rmdirSync(directory);
  });

  const legacy = new DatabaseSync(legacyPath);
  legacy.exec(`
    CREATE TABLE register_settings (setting TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE pending_sales (event_id TEXT PRIMARY KEY, payload TEXT NOT NULL);
  `);
  const setting = legacy.prepare('INSERT INTO register_settings VALUES (?, ?)');
  setting.run('api_origin', 'http://192.168.95.128:8081');
  setting.run('catalog', JSON.stringify([{ id: 'grain' }]));
  legacy.prepare('INSERT INTO pending_sales VALUES (?, ?)').run(sale.event_id, JSON.stringify(sale));
  legacy.close();
  const original = readFileSync(legacyPath);

  const migrated = openCashierDatabase(newPath, legacyPath);
  assert.equal(migrated.getApiOrigin(), 'http://192.168.95.128:8081');
  assert.deepEqual(migrated.snapshot(), { catalog: [{ id: 'grain' }], outbox: [sale] });
  migrated.acknowledgeSales([sale.event_id]);
  migrated.close();

  const reopened = openCashierDatabase(newPath, legacyPath);
  assert.deepEqual(reopened.snapshot(), { catalog: [{ id: 'grain' }], outbox: [] });
  reopened.close();
  assert.deepEqual(readFileSync(legacyPath), original);
});

test('cashier accepts HTTP on its private network and requires HTTPS for public hosts', () => {
  const { normalizeApiOrigin } = require('./loopback.cjs');
  assert.equal(normalizeApiOrigin('http://192.168.95.128:8081'), 'http://192.168.95.128:8081');
  assert.equal(normalizeApiOrigin('http://10.0.5.9:8081'), 'http://10.0.5.9:8081');
  assert.throws(() => normalizeApiOrigin('http://203.0.113.1:8081'));
  assert.equal(normalizeApiOrigin('https://pos.example.test'), 'https://pos.example.test');
});
