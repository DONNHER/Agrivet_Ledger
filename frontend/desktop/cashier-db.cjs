const { DatabaseSync } = require('node:sqlite');
const { existsSync, mkdirSync, readFileSync } = require('node:fs');
const { dirname } = require('node:path');

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function validItem(item) {
  return item && ['product_id', 'product_name', 'sku', 'unit_id', 'unit_name']
    .every((field) => typeof item[field] === 'string' && item[field] !== '') &&
    ['quantity', 'conversion_factor', 'quantity_base'].every((field) => Number.isFinite(item[field]) && item[field] > 0) &&
    ['unit_price', 'line_total'].every((field) => Number.isFinite(item[field]) && item[field] >= 0);
}

function openCashierDatabase(filename, jsonFilename, legacyFilename) {
  mkdirSync(dirname(filename), { recursive: true });
  const database = new DatabaseSync(filename);
  const transaction = (operation) => {
    database.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      database.exec('COMMIT');
      return result;
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  };

  try {
    database.exec('PRAGMA busy_timeout = 5000; PRAGMA synchronous = FULL;');
    transaction(() => {
      if (database.prepare('PRAGMA user_version').get().user_version >= 1) return;
      database.exec(`
        CREATE TABLE register_settings (setting TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE pending_sales (event_id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL);
      `);
      const state = readPreviousStore(jsonFilename, legacyFilename);
      if (state) {
        const saveSetting = database.prepare('INSERT INTO register_settings VALUES (?, ?)');
        if (state.api_origin !== null) saveSetting.run('api_origin', JSON.stringify(state.api_origin));
        if (state.catalog !== null) saveSetting.run('catalog', JSON.stringify(state.catalog));
        const saveSale = database.prepare('INSERT INTO pending_sales VALUES (?, ?)');
        for (const event of state.outbox) saveSale.run(event.event_id, JSON.stringify(event));
      }
      database.exec('PRAGMA user_version = 1');
    });
  } catch (error) {
    database.close();
    throw error;
  }

  const setting = database.prepare('SELECT value FROM register_settings WHERE setting = ?');
  const setSetting = database.prepare('INSERT INTO register_settings VALUES (?, ?) ON CONFLICT(setting) DO UPDATE SET value = excluded.value');
  const getSetting = (key) => JSON.parse(setting.get(key)?.value ?? 'null');
  const sales = database.prepare('SELECT payload FROM pending_sales ORDER BY rowid');
  const readOutbox = () => sales.all().map(({ payload }) => JSON.parse(payload));
  const insertSale = database.prepare('INSERT INTO pending_sales VALUES (?, ?) ON CONFLICT(event_id) DO NOTHING');
  const deleteSale = database.prepare('DELETE FROM pending_sales WHERE event_id = ?');

  return {
    getApiOrigin: () => getSetting('api_origin'),
    getSyncOrigin: () => getSetting('sync_origin'),
    setSyncOrigin: (origin) => setSetting.run('sync_origin', JSON.stringify(origin)),
    getCashier: () => getSetting('local_cashier'),
    setCashier: (cashier) => setSetting.run('local_cashier', JSON.stringify(cashier)),
    setApiOrigin(origin) {
      return transaction(() => {
        if (getSetting('api_origin') === origin) return false;
        if (database.prepare('SELECT 1 FROM pending_sales LIMIT 1').get()) {
          throw new Error('Sync the pending cash sales before switching servers.');
        }
        if (getSetting('local_cashier')) {
          throw new Error('This register is already enrolled with its Laravel server.');
        }
        setSetting.run('api_origin', JSON.stringify(origin));
        database.prepare("DELETE FROM register_settings WHERE setting = 'catalog'").run();
        return true;
      });
    },
    snapshot: () => ({ catalog: getSetting('catalog'), outbox: readOutbox() }),
    saveCatalog(products) {
      if (!Array.isArray(products) || products.some((product) => typeof product?.id !== 'string')) {
        throw new Error('The product catalog is invalid.');
      }
      setSetting.run('catalog', JSON.stringify(products));
    },
    queueSale(event) {
      if (typeof event?.event_id !== 'string' || !UUID.test(event.event_id) ||
          event.event_type !== 'pos.sale.completed' || event.terminal_id !== 'TERMINAL-001' ||
          typeof event.cashier_id !== 'string' || !event.cashier_id || !Number.isFinite(Date.parse(event.occurred_at)) ||
          event.payload?.payment_method !== 'cash' || event.payload.sale_id !== event.event_id ||
          !Array.isArray(event.payload.items) || !event.payload.items.length ||
          !event.payload.items.every(validItem) ||
          !Number.isFinite(event.payload.total) || event.payload.total < 0) {
        throw new Error('Only a valid cash sale can be saved for offline sync.');
      }
      insertSale.run(event.event_id, JSON.stringify(event));
      return readOutbox();
    },
    acknowledgeSales(ids) {
      if (!Array.isArray(ids) || ids.length > 50 || ids.some((id) => typeof id !== 'string' || !UUID.test(id))) {
        throw new Error('The sync acknowledgement is invalid.');
      }
      return transaction(() => {
        for (const id of ids) deleteSale.run(id);
        return readOutbox();
      });
    },
    close: () => database.close(),
  };
}

function readPreviousStore(jsonFilename, legacyFilename) {
  if (jsonFilename && existsSync(jsonFilename)) {
    const state = JSON.parse(readFileSync(jsonFilename, 'utf8'));
    if (!state || (state.api_origin !== null && typeof state.api_origin !== 'string') ||
        (state.catalog !== null && !Array.isArray(state.catalog)) || !Array.isArray(state.outbox)) {
      throw new Error('The cashier data file is invalid.');
    }
    return state;
  }
  if (!legacyFilename || !existsSync(legacyFilename)) return null;

  const legacy = new DatabaseSync(legacyFilename, { readOnly: true });
  try {
    const settings = legacy.prepare('SELECT value FROM register_settings WHERE setting = ?');
    return {
      api_origin: settings.get('api_origin')?.value ?? null,
      catalog: JSON.parse(settings.get('catalog')?.value ?? 'null'),
      outbox: legacy.prepare('SELECT payload FROM pending_sales ORDER BY rowid')
        .all().map(({ payload }) => JSON.parse(payload)),
    };
  } finally {
    legacy.close();
  }
}

module.exports = { openCashierDatabase };
