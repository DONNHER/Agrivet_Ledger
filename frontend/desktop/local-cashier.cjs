const { randomBytes, scryptSync, timingSafeEqual } = require('node:crypto');

function openLocalCashier(database, safeStorage) {
  let activeUser = null;

  async function call(origin, path, token, options = {}) {
    if (!origin) throw new Error('Configure the cashier server connection first.');
    const response = await fetch(origin + path, {
      ...options,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (response.status === 404 && path === '/api/v1/pos/enroll') {
      throw new Error('The configured server does not support cashier enrollment. Update the Kali backend, then check the LAN address under Register → Server connection.');
    }
    const result = await response.json();
    if (!response.ok || result.success !== true) {
      if (response.status === 401 && token.startsWith('pos-sync-')) {
        throw new Error('Sync enrollment expired. Renew the register on the local network.');
      }
      throw new Error(result.message || 'Cashier service unavailable.');
    }
    return result.data;
  }

  function enrolledToken() {
    const saved = database.getCashier();
    if (!activeUser || saved?.user.id !== activeUser.id) throw new Error('Sign in to the enrolled register first.');
    return safeStorage.decryptString(Buffer.from(saved.token, 'base64'));
  }

  async function pickup(path, options) {
    const token = enrolledToken();
    try {
      return await call(database.getApiOrigin(), path, token, options);
    } catch (error) {
      if (error instanceof TypeError || error.name === 'TimeoutError') {
        throw new Error('Connect to the Kali server on the local network to use pre-order pickup.');
      }
      throw error;
    }
  }

  return {
    getActiveUser: () => activeUser,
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
          database.snapshot().outbox.some((event) => event.cashier_id !== user.id)) {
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
          terminal_id: 'TERMINAL-001',
          payment_method: 'cash',
          client_sale_id: checkout.client_sale_id,
          items: checkout.items,
        }),
      });
    },
    async sync(kind) {
      const token = enrolledToken();
      const origin = database.getSyncOrigin() || database.getApiOrigin();
      if (kind === 'catalog') return call(origin, '/api/v1/pos/sync/catalog', token);
      const events = database.snapshot().outbox.filter((event) => event.cashier_id === activeUser.id).slice(0, 50);
      if (!events.length) return { results: [] };
      return call(origin, '/api/v1/sync/batches', token, {
        method: 'POST', body: JSON.stringify({ terminal_id: 'TERMINAL-001', events }),
      });
    },
  };
}

module.exports = { openLocalCashier };
