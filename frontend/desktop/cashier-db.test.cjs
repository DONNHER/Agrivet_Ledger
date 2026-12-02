const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } = require('node:fs');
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
  const path = join(directory, 'register.sqlite');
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
  const newPath = join(directory, 'cashier-register.sqlite');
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

  const migrated = openCashierDatabase(newPath, null, legacyPath);
  assert.equal(migrated.getApiOrigin(), 'http://192.168.95.128:8081');
  assert.deepEqual(migrated.snapshot(), { catalog: [{ id: 'grain' }], outbox: [sale] });
  migrated.acknowledgeSales([sale.event_id]);
  migrated.close();

  const reopened = openCashierDatabase(newPath, null, legacyPath);
  assert.deepEqual(reopened.snapshot(), { catalog: [{ id: 'grain' }], outbox: [] });
  reopened.close();
  assert.deepEqual(readFileSync(legacyPath), original);
});

test('cashier imports the current JSON store once and preserves its source file', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'argivit-register-json-migration-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const jsonPath = join(directory, 'cashier-store.json');
  const sqlitePath = join(directory, 'cashier-register.sqlite');
  const original = JSON.stringify({ api_origin: 'https://store.example.com', catalog: [{ id: 'grain' }], outbox: [sale] });
  writeFileSync(jsonPath, original);

  const register = openCashierDatabase(sqlitePath, jsonPath);
  assert.equal(register.getApiOrigin(), 'https://store.example.com');
  assert.deepEqual(register.snapshot(), { catalog: [{ id: 'grain' }], outbox: [sale] });
  register.acknowledgeSales([id]);
  register.close();

  const reopened = openCashierDatabase(sqlitePath, jsonPath);
  assert.deepEqual(reopened.snapshot().outbox, []);
  reopened.close();
  assert.equal(readFileSync(jsonPath, 'utf8'), original);
});

test('cashier accepts HTTP on its private network and requires HTTPS for public hosts', () => {
  const { normalizeApiOrigin } = require('./loopback.cjs');
  assert.equal(normalizeApiOrigin('http://192.168.95.128:8081'), 'http://192.168.95.128:8081');
  assert.equal(normalizeApiOrigin('http://10.0.5.9:8081'), 'http://10.0.5.9:8081');
  assert.throws(() => normalizeApiOrigin('http://203.0.113.1:8081'));
  assert.equal(normalizeApiOrigin('https://pos.example.test'), 'https://pos.example.test');
});

test('an enrolled cashier can sign in locally after the register is reopened', async (t) => {
  const { openLocalCashier } = require('./local-cashier.cjs');
  const directory = mkdtempSync(join(tmpdir(), 'argivit-local-cashier-'));
  const filename = join(directory, 'register.sqlite');
  let database = openCashierDatabase(filename);
  t.after(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const user = { id: 'cashier', email: 'cashier@example.test', role: 'cashier' };
  const password = 'test-only-password';
  const secureStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(value),
    decryptString: (value) => value.toString(),
  };
  database.setApiOrigin('http://192.168.95.128:8081');
  const network = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ success: true, data: { token: 'pos-sync-test-token', user } }));
  const cashier = openLocalCashier(database, secureStorage);
  assert.equal(cashier.signIn(user.email, password), null);
  await cashier.enroll('test-lan-session', password);
  assert.ok(!JSON.stringify(database.getCashier()).includes(password));
  database.close();

  database = openCashierDatabase(filename);
  const reopened = openLocalCashier(database, secureStorage);
  assert.throws(() => reopened.signIn(user.email, 'wrong password'), /Invalid local cashier credentials/);
  assert.deepEqual(reopened.signIn(user.email, password), user);
  assert.equal(network.mock.callCount(), 1);

  database.setSyncOrigin('https://pos-sync.example.test');
  const order = { id: 'ord-123', token_code: 'ARG-ORD-TEST' };
  network.mock.mockImplementationOnce(async (url, options) => {
    assert.equal(url, 'http://192.168.95.128:8081/api/v1/pos/orders/scan/ARG-ORD-TEST');
    assert.equal(options.headers.Authorization, 'Bearer pos-sync-test-token');
    return Response.json({ success: true, data: order });
  });
  assert.deepEqual(await reopened.retrieveOrder(order.token_code), order);

  const checkout = {
    client_sale_id: '4aa87eed-c781-4df2-966e-a20774cab2f3',
    items: [{ product_id: 'prod-1', unit_id: 'unit-1-sack', quantity: 2 }],
  };
  network.mock.mockImplementationOnce(async (url, options) => {
    assert.equal(url, 'http://192.168.95.128:8081/api/v1/pos/orders/ord-123/fulfill');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), { ...checkout, terminal_id: 'TERMINAL-001', payment_method: 'cash' });
    return Response.json({ success: true, data: { id: 'sale-123' } });
  });
  assert.deepEqual(await reopened.fulfillOrder(order.id, checkout), { id: 'sale-123' });

  network.mock.mockImplementationOnce(async () => new Response('Route not found', { status: 404 }));
  await assert.rejects(reopened.enroll('test-lan-session', password), /configured server does not support cashier enrollment/i);
  assert.deepEqual(reopened.signIn(user.email, password), user);
});
