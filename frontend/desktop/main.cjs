const { app, BrowserWindow, Menu, dialog, ipcMain, safeStorage } = require('electron');
const { join } = require('node:path');
const { openCashierDatabase } = require('./cashier-db.cjs');
const { openLocalCashier } = require('./local-cashier.cjs');
const { ORIGIN, normalizeApiOrigin, verifyApiOrigin, openLoopback } = require('./loopback.cjs');

async function launch() {
  if (process.platform !== 'win32') throw new Error('The standalone register targets Windows.');
  const userData = app.getPath('userData');
  const database = openCashierDatabase(
    join(userData, 'cashier-register.sqlite'),
    join(userData, 'cashier-store.json'),
    join(userData, 'cashier.sqlite'),
  );
  if (!database.getApiOrigin() && process.env.ARGIVIT_API_URL) {
    database.setApiOrigin(normalizeApiOrigin(process.env.ARGIVIT_API_URL));
  }
  let mainWindow;
  const cashier = openLocalCashier(database, safeStorage);
  const server = await openLoopback({
    dist: join(__dirname, '..', 'dist'), desktopPath: __dirname, getApiOrigin: database.getApiOrigin,
  });
  app.on('before-quit', () => { server.close(); database.close(); });

  function handle(channel, action, page) {
    ipcMain.handle(`cashier:${channel}`, (event, ...args) => {
      const sender = event.senderFrame;
      const caller = sender && new URL(sender.url);
      if (event.sender !== mainWindow?.webContents || sender !== event.sender.mainFrame ||
          caller?.origin !== ORIGIN || (page && caller.pathname !== page)) {
        throw new Error('The register denied this request.');
      }
      return action(...args);
    });
  }
  handle('snapshot', database.snapshot);
  handle('save-catalog', database.saveCatalog);
  handle('queue-sale', (sale) => {
    const enrolled = database.getCashier();
    if (enrolled && cashier.getActiveUser()?.id !== sale?.cashier_id) {
      throw new Error('Sign in with this register’s enrolled cashier before saving sales.');
    }
    return database.queueSale(sale);
  });
  handle('acknowledge-sales', database.acknowledgeSales);
  handle('server-origin', database.getApiOrigin);
  handle('migrate-server', cashier.migrateServer, '/setup.html');
  handle('local-sign-in', cashier.signIn);
  handle('local-sign-out', cashier.signOut);
  handle('local-enroll', cashier.enroll);
  handle('sync-origin', database.getSyncOrigin);
  handle('set-sync-origin', async (value) => {
    const origin = normalizeApiOrigin(value);
    if (!origin.startsWith('https://')) throw new Error('Use an HTTPS address for online sync.');
    database.setSyncOrigin(await verifyApiOrigin(origin));
  });
  handle('sync-health', async () => {
    const localOrigin = database.getApiOrigin();
    const syncOrigin = database.getSyncOrigin();
    try {
      await verifyApiOrigin(syncOrigin || localOrigin);
    } catch (error) {
      if (!localOrigin || !syncOrigin || syncOrigin === localOrigin) throw error;
      await verifyApiOrigin(localOrigin);
    }
    return true;
  });
  handle('sync-catalog', () => cashier.sync('catalog'));
  handle('sync-sales', () => cashier.sync('sales'));
  handle('receipt-history', cashier.receiptHistory);
  handle('sales-ledger', cashier.requestSalesLedger);
  handle('sync-receipts', cashier.syncReceiptHistory);
  handle('retrieve-order', cashier.retrieveOrder);
  handle('fulfill-order', cashier.fulfillOrder);
  handle('internet-online', async () => {
    try {
      const response = await fetch('https://www.cloudflare.com/cdn-cgi/trace', {
        redirect: 'error',
        signal: AbortSignal.timeout(3500),
      });
      return response.ok && /^colo=\w+$/m.test(await response.text());
    } catch {
      return false;
    }
  });
  handle('set-server-origin', async (value) => {
    const origin = await verifyApiOrigin(value);
    return database.setApiOrigin(origin);
  });

  mainWindow = new BrowserWindow({
    title: 'Agrivit Cashier', width: 1360, height: 900, minWidth: 900, minHeight: 640,
    show: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false,
    },
  });
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });
  mainWindow.webContents.on('dom-ready', cashier.signOut);
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== ORIGIN) event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url, disposition }) => {
    if (url === 'about:blank' && (disposition === 'new-window' || disposition === 'foreground-tab')) {
      return { action: 'allow', overrideBrowserWindowOptions: {
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: undefined },
      } };
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));

  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Register', submenu: [
    { label: 'Server connection…', click: () => { void mainWindow.loadURL(`${ORIGIN}/setup.html`); } },
    { role: 'reload' }, { type: 'separator' }, { role: 'quit' },
  ] }]));
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  return mainWindow.loadURL(database.getApiOrigin() ? ORIGIN : `${ORIGIN}/setup.html`);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(launch).catch((error) => {
    dialog.showErrorBox('Agrivit Cashier could not start', error.message);
    app.quit();
  });
}
