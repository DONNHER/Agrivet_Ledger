const { randomBytes, scryptSync, timingSafeEqual } = require('node:crypto');
const { normalizeApiOrigin, verifyApiOrigin } = require('./loopback.cjs');

function openLocalCashier(database, safeStorage) {
  let activeUser = null;
  const terminalFor = (user) => user?.terminal_id ?? 'TERMINAL-001';

  async function call(origin, path, token, options = {}, includeEnvelope = false) {
    if (!origin) throw new Error('Configure the cashier server connection first.');
    const response = await fetch(origin + path, {
      ...options,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (response.status === 404 && path === '/api/v1/pos/enroll') {
      throw new Error('The configured server does not support cashier enrollment. Check the backend and address under Register → Server connection.');
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.success !== true) {
      if (response.status === 401 && token.startsWith('pos-sync-')) {
        throw new Error('Sync enrollment expired. Connect to the cashier server and renew enrollment.');
      }
      throw Object.assign(new Error(result?.message || 'Cashier service unavailable.'), { status: response.status });
    }
    return includeEnvelope ? result : result.data;
  }

  function enrolledToken() {
    const saved = database.getCashier();
    if (!activeUser || saved?.user.id !== activeUser.id) throw new Error('Sign in to the enrolled register first.');
    return safeStorage.decryptString(Buffer.from(saved.token, 'base64'));
  }

  async function callSyncServer(path, token, options) {
    const localOrigin = database.getApiOrigin();
    const origin = database.getSyncOrigin() || localOrigin;
    try {
      return await call(origin, path, token, options);
    } catch (error) {
      const unavailable = error instanceof TypeError || error.name === 'TimeoutError'
        || [404, 502, 503, 504].includes(error.status);
      if (!unavailable || !localOrigin || origin === localOrigin) throw error;
      return call(localOrigin, path, token, options);
    }
  }

  async function pickup(path, options) {
    const token = enrolledToken();
    try {
      return await call(database.getApiOrigin(), path, token, options);
    } catch (error) {
      if (error instanceof TypeError || error.name === 'TimeoutError') {
        throw new Error('Connect to the cashier server to use pre-order pickup.');
      }
      throw error;
    }
  }

  return {
    getActiveUser: () => activeUser,
    async migrateServer(value) {
      const toOrigin = normalizeApiOrigin(value);
      const fromOrigin = database.getApiOrigin();
      if (toOrigin === fromOrigin) return false;
      if (!toOrigin.startsWith('https://')) {
        throw new Error('Use the new HTTPS cashier server address to move this register.');
      }

      const user = activeUser;
      const enrollment = database.getCashier();
      const token = enrolledToken();
      if (database.snapshot().outbox.length) {
        throw new Error('Sync the pending cash sales before switching servers.');
      }

      await verifyApiOrigin(toOrigin);
      function verifyEnrollment() {
        if (activeUser !== user || database.getApiOrigin() !== fromOrigin ||
          database.getCashier()?.token !== enrollment.token) {
          throw new Error('The register enrollment changed. Open Server connection again.');
        }
      }
      verifyEnrollment();

      const { data, meta } = await call(toOrigin, '/api/v1/pos/sales?limit=1', token, { method: 'GET' }, true);
      if (!Array.isArray(data) || data.length > 1 || meta?.limit !== 1 ||
        data.some((sale) => sale?.cashier_id !== user.id || sale.terminal_id !== terminalFor(user))) {
        throw new Error('The new server did not confirm the enrolled cashier ledger.');
      }

      verifyEnrollment();
      return database.migrateApiOrigin({ fromOrigin, toOrigin, enrollmentToken: enrollment.token });
    },
    async enroll(sessionToken, password) {
      if (typeof sessionToken !== 'string' || typeof password !== 'string' || password.length > 1024) {
        throw new Error('Enter valid cashier credentials.');
      }
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows credential encryption is unavailable.');
      const { token, user } = await call(database.getApiOrigin(), '/api/v1/pos/enroll', sessionToken, {
        method: 'POST', body: JSON.stringify({ password }),
      });
      const previous = database.getCashier();
      if (user.role !== 'cashier' || (previous && previous.user.id !== user.id) ||
          database.snapshot().outbox.some((event) => event.cashier_id !== user.id || event.terminal_id !== terminalFor(user))) {
        throw new Error('Enroll this register with the cashier account that owns its saved sales.');
      }
      const salt = randomBytes(16).toString('hex');
      database.setCashier({
        user, salt, verifier: scryptSync(password, salt, 32).toString('hex'),
        token: safeStorage.encryptString(token).toString('base64'),
      });
      activeUser = user;
      return user;
    },
    signIn(email, password) {
      const saved = database.getCashier();
      if (!saved) return null;
      if (typeof email !== 'string' || typeof password !== 'string' || password.length > 1024) {
        throw new Error('Invalid local cashier credentials.');
      }
      if ((saved.retryAt ?? 0) > Date.now()) {
        throw new Error('Too many local sign-in attempts. Try again in a minute.');
      }
      const valid = timingSafeEqual(scryptSync(password, saved.salt, 32), Buffer.from(saved.verifier, 'hex'));
      if (!valid || saved.user.email.toLowerCase() !== email.trim().toLowerCase()) {
        const failures = (saved.failures ?? 0) + 1;
        database.setCashier({ ...saved, failures: failures >= 5 ? 0 : failures, retryAt: failures >= 5 ? Date.now() + 60000 : 0 });
        throw new Error('Invalid local cashier credentials.');
      }
      database.setCashier({ ...saved, failures: 0, retryAt: 0 });
      activeUser = saved.user;
      return activeUser;
    },
    signOut() { activeUser = null; },
    retrieveOrder(token) {
      if (typeof token !== 'string' || !/^[A-Z0-9-]{4,128}$/i.test(token)) throw new Error('Enter a valid pickup token.');
      return pickup('/api/v1/pos/orders/scan/' + encodeURIComponent(token));
    },
    fulfillOrder(orderId, checkout) {
      if (typeof orderId !== 'string' || !/^[A-Z0-9-]{1,128}$/i.test(orderId)) throw new Error('Invalid pre-order reference.');
      return pickup('/api/v1/pos/orders/' + encodeURIComponent(orderId) + '/fulfill', {
        method: 'POST',
        body: JSON.stringify({
          terminal_id: terminalFor(activeUser),
          payment_method: 'cash',
          client_sale_id: checkout.client_sale_id,
          items: checkout.items,
        }),
      });
    },
    async requestSalesLedger(path, method, body) {
      if (typeof path !== 'string' || path.length > 2048) throw new Error('Invalid register ledger request.');
      const [route] = path.split('?');
      const allowed = method === 'GET'
        ? /^\/pos\/(sales|returns|returns\/approvals\/rap-[a-f0-9]+)$/.test(route)
        : method === 'POST' && /^\/pos\/(returns|returns\/approvals|returns\/approvals\/rap-[a-f0-9]+\/cancel)$/.test(route);
      if (!allowed) throw new Error('Invalid register ledger request.');
      try {
        return await call(database.getApiOrigin(), '/api/v1' + path, enrolledToken(), { method, body }, true);
      } catch (error) {
        if (error instanceof TypeError || error.name === 'TimeoutError') {
          throw new Error('Connect to the cashier server to view the live ledger and process returns.');
        }
        throw error;
      }
    },
    receiptHistory() {
      if (!activeUser) throw new Error('Sign in to view saved register receipts.');
      return {
        receipts: database.getReceiptHistory(activeUser.id, terminalFor(activeUser)),
        originals: database.getOriginalSales(activeUser.id, terminalFor(activeUser)),
      };
    },
    async syncReceiptHistory() {
      const token = enrolledToken();
      const user = activeUser;
      const receipts = await callSyncServer('/api/v1/pos/sync/receipts', token);
      if (activeUser !== user) throw new Error('The cashier session changed while receipts were syncing.');
      database.saveReceiptHistory(user.id, receipts, terminalFor(user));
    },
    async sync(kind) {
      const token = enrolledToken();
      if (kind === 'catalog') return callSyncServer('/api/v1/pos/sync/catalog', token);
      const terminal = terminalFor(activeUser);
      const events = database.snapshot().outbox
        .filter((event) => event.cashier_id === activeUser.id && event.terminal_id === terminal).slice(0, 50);
      if (!events.length) return { results: [] };
      return callSyncServer('/api/v1/sync/batches', token, {
        method: 'POST', body: JSON.stringify({ terminal_id: terminal, events }),
      });
    },
  };
}

module.exports = { openLocalCashier };
