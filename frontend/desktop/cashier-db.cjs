const { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const { dirname } = require('node:path');

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

function validItem(item) {
  return item && ['product_id', 'product_name', 'sku', 'unit_id', 'unit_name']
    .every((field) => typeof item[field] === 'string' && item[field] !== '') &&
    ['quantity', 'conversion_factor', 'quantity_base'].every((field) => Number.isFinite(item[field]) && item[field] > 0) &&
    ['unit_price', 'line_total'].every((field) => Number.isFinite(item[field]) && item[field] >= 0);
}

function openCashierDatabase(filename, legacyFilename) {
  mkdirSync(dirname(filename), { recursive: true });

  function readState() {
    if (existsSync(filename)) {
      const parsed = JSON.parse(readFileSync(filename, 'utf8'));
      if (!parsed || (parsed.api_origin !== null && typeof parsed.api_origin !== 'string') ||
          (parsed.catalog !== null && !Array.isArray(parsed.catalog)) || !Array.isArray(parsed.outbox)) {
        throw new Error('The cashier data file is invalid.');
      }
      return parsed;
    }

    if (legacyFilename && existsSync(legacyFilename)) {
      const { DatabaseSync } = require('node:sqlite');
      const legacy = new DatabaseSync(legacyFilename, { readOnly: true });
      try {
        const readSetting = legacy.prepare('SELECT value FROM register_settings WHERE setting = ?');
        const migrated = {
          api_origin: readSetting.get('api_origin')?.value ?? null,
          catalog: JSON.parse(readSetting.get('catalog')?.value ?? 'null'),
          outbox: legacy.prepare('SELECT payload FROM pending_sales ORDER BY rowid')
            .all().map((row) => JSON.parse(row.payload)),
        };
        persist(migrated);
        return migrated;
      } finally {
        legacy.close();
      }
    }

    return { api_origin: null, catalog: null, outbox: [] };
  }

  function persist(nextState) {
    const tempPath = `${filename}.tmp`;
    writeFileSync(tempPath, JSON.stringify(nextState), { encoding: 'utf8', flush: true });
    renameSync(tempPath, filename);
  }

  let state = readState();

  function save(nextState) {
    persist(nextState);
    state = nextState;
  }

  return {
    getApiOrigin: () => state.api_origin,
    setApiOrigin(origin) {
      if (state.api_origin === origin) return false;
      if (state.outbox.length > 0) {
        throw new Error('Sync the pending cash sales before switching servers.');
      }
      save({ ...state, api_origin: origin, catalog: null });
      return true;
    },
    snapshot: () => ({
      catalog: state.catalog,
      outbox: [...state.outbox],
    }),
    saveCatalog(products) {
      if (!Array.isArray(products) || products.some((product) => typeof product?.id !== 'string')) {
        throw new Error('The product catalog is invalid.');
      }
      save({ ...state, catalog: products });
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
      if (!state.outbox.some((item) => item.event_id === event.event_id)) {
        save({ ...state, outbox: [...state.outbox, event] });
      }
      return [...state.outbox];
    },
    acknowledgeSales(ids) {
      if (!Array.isArray(ids) || ids.length > 50 || ids.some((id) => typeof id !== 'string' || !UUID.test(id))) {
        throw new Error('The sync acknowledgement is invalid.');
      }
      const ack = new Set(ids);
      save({ ...state, outbox: state.outbox.filter((item) => !ack.has(item.event_id)) });
      return [...state.outbox];
    },
    close: () => {},
  };
}

module.exports = { openCashierDatabase };
