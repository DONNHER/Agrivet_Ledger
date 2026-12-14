const { DatabaseSync } = require('node:sqlite');
const { existsSync, mkdirSync, readFileSync } = require('node:fs');
const { dirname } = require('node:path');

const MAIN_TERMINAL = 'TERMINAL-001';

function catalogSetting(terminal) {
  return terminal === MAIN_TERMINAL ? 'catalog' : 'catalog:' + terminal;
}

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
    transaction(() => {
      if (database.prepare('PRAGMA user_version').get().user_version >= 2) return;
      database.exec(`
        CREATE TABLE downloaded_receipts (
          cashier_id TEXT NOT NULL, sale_id TEXT NOT NULL, created_at TEXT NOT NULL, payload TEXT NOT NULL,
          PRIMARY KEY (cashier_id, sale_id)
        );
        CREATE TABLE acknowledged_sales (event_id TEXT PRIMARY KEY, payload TEXT NOT NULL);
      `);
      const legacy = database.prepare("SELECT value FROM register_settings WHERE setting = 'receipt_history'").get();
      if (legacy) {
        const { cashierId, receipts } = JSON.parse(legacy.value);
        const insertReceipt = database.prepare('INSERT OR IGNORE INTO downloaded_receipts VALUES (?, ?, ?, ?)');
        for (const receipt of receipts) {
          insertReceipt.run(cashierId, receipt.id, receipt.created_at, JSON.stringify(receipt));
        }
        database.prepare("INSERT INTO register_settings VALUES ('receipt_history_downloaded', ?)").run(JSON.stringify(cashierId));
        database.prepare("DELETE FROM register_settings WHERE setting = 'receipt_history'").run();
      }
      database.exec('PRAGMA user_version = 2');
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
  const insertSale = database.prepare(`
    INSERT INTO pending_sales
    SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM acknowledged_sales WHERE event_id = ?)
    ON CONFLICT(event_id) DO NOTHING
  `);
  const deleteSale = database.prepare('DELETE FROM pending_sales WHERE event_id = ?');
  const archiveSale = database.prepare(`
    INSERT OR IGNORE INTO acknowledged_sales
    SELECT event_id, payload FROM pending_sales WHERE event_id = ?
  `);
  const readOriginalSales = database.prepare(`
    SELECT payload FROM (
      SELECT payload FROM acknowledged_sales
      WHERE json_extract(payload, '$.cashier_id') = ?
        AND json_extract(payload, '$.terminal_id') = ?
      ORDER BY json_extract(payload, '$.occurred_at') DESC, event_id DESC
      LIMIT 50
    )
    UNION ALL
    SELECT payload FROM pending_sales
    WHERE json_extract(payload, '$.cashier_id') = ?
      AND json_extract(payload, '$.terminal_id') = ?
  `);
  const readReceipts = database.prepare(`
    SELECT payload FROM downloaded_receipts WHERE cashier_id = ?
      AND json_extract(payload, '$.terminal_id') = ?
    ORDER BY created_at DESC, sale_id DESC LIMIT 50
  `);
  const upsertReceipt = database.prepare(`
    INSERT INTO downloaded_receipts VALUES (?, ?, ?, ?)
    ON CONFLICT(cashier_id, sale_id) DO UPDATE SET created_at = excluded.created_at, payload = excluded.payload
  `);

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
        database.prepare("DELETE FROM register_settings WHERE setting IN ('catalog', 'receipt_history_downloaded') OR setting LIKE 'catalog:%'").run();
        database.exec('DELETE FROM downloaded_receipts;');
        return true;
      });
    },
    migrateApiOrigin({ fromOrigin, toOrigin, enrollmentToken }) {
      return transaction(() => {
        const enrolled = getSetting('local_cashier');
        if (getSetting('api_origin') !== fromOrigin || !enrolled || enrolled.token !== enrollmentToken) {
          throw new Error('The register enrollment changed. Open Server connection again.');
        }
        if (database.prepare('SELECT 1 FROM pending_sales LIMIT 1').get()) {
          throw new Error('Sync the pending cash sales before switching servers.');
        }
        setSetting.run('api_origin', JSON.stringify(toOrigin));
        setSetting.run('sync_origin', JSON.stringify(toOrigin));
        return true;
      });
    },
    snapshot: (terminal = MAIN_TERMINAL) => ({ catalog: getSetting(catalogSetting(terminal)), outbox: readOutbox() }),
    saveCatalog(products, terminal = MAIN_TERMINAL) {
      if (!Array.isArray(products) || products.some((product) => typeof product?.id !== 'string')) {
        throw new Error('The product catalog is invalid.');
      }
      setSetting.run(catalogSetting(terminal), JSON.stringify(products));
    },
    getOriginalSales(cashierId, terminal = MAIN_TERMINAL) {
      return readOriginalSales.all(cashierId, terminal, cashierId, terminal).map(({ payload }) => JSON.parse(payload));
    },
    getReceiptHistory(cashierId, terminal = MAIN_TERMINAL) {
      if (getSetting('receipt_history_downloaded') !== cashierId) return null;
      return readReceipts.all(cashierId, terminal).map(({ payload }) => JSON.parse(payload));
    },
    saveReceiptHistory(cashierId, receipts, terminal = MAIN_TERMINAL) {
      if (!Array.isArray(receipts) || receipts.length > 50 || receipts.some((receipt) =>
        typeof receipt?.id !== 'string' || typeof receipt.sale_number !== 'string' ||
        typeof receipt.created_at !== 'string' || receipt.cashier_id !== cashierId || receipt.terminal_id !== terminal ||
        !Array.isArray(receipt.items) || !Number.isFinite(receipt.total)
      )) {
        throw new Error('The register receipt history is invalid.');
      }
      transaction(() => {
        for (const receipt of receipts) {
          upsertReceipt.run(cashierId, receipt.id, receipt.created_at, JSON.stringify(receipt));
        }
        setSetting.run('receipt_history_downloaded', JSON.stringify(cashierId));
      });
    },
    queueSale(event) {
      const terminal = getSetting('local_cashier')?.user.terminal_id ?? MAIN_TERMINAL;
      if (typeof event?.event_id !== 'string' || !UUID.test(event.event_id) ||
          event.event_type !== 'pos.sale.completed' || event.terminal_id !== terminal ||
          typeof event.cashier_id !== 'string' || !event.cashier_id || !Number.isFinite(Date.parse(event.occurred_at)) ||
          event.payload?.payment_method !== 'cash' || event.payload.sale_id !== event.event_id ||
          !Array.isArray(event.payload.items) || !event.payload.items.length ||
          !event.payload.items.every(validItem) ||
          !Number.isFinite(event.payload.total) || event.payload.total < 0) {
        throw new Error('Only a valid cash sale can be saved for offline sync.');
      }
      insertSale.run(event.event_id, JSON.stringify(event), event.event_id);
      return readOutbox();
    },
    acknowledgeSales(ids) {
      if (!Array.isArray(ids) || ids.length > 50 || ids.some((id) => typeof id !== 'string' || !UUID.test(id))) {
        throw new Error('The sync acknowledgement is invalid.');
      }
      return transaction(() => {
        for (const id of ids) {
          archiveSale.run(id);
          deleteSale.run(id);
        }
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
