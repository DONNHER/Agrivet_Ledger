const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('argivitDesktop', {
  snapshot: (terminal) => ipcRenderer.invoke('cashier:snapshot', terminal),
  saveCatalog: (products, terminal) => ipcRenderer.invoke('cashier:save-catalog', products, terminal),
  queueSale: (event) => ipcRenderer.invoke('cashier:queue-sale', event),
  acknowledgeSales: (ids) => ipcRenderer.invoke('cashier:acknowledge-sales', ids),
  serverOrigin: () => ipcRenderer.invoke('cashier:server-origin'),
  localSignIn: (email, password) => ipcRenderer.invoke('cashier:local-sign-in', email, password),
  localSignOut: () => ipcRenderer.invoke('cashier:local-sign-out'),
  localEnroll: (token, password) => ipcRenderer.invoke('cashier:local-enroll', token, password),
  syncOrigin: () => ipcRenderer.invoke('cashier:sync-origin'),
  setSyncOrigin: (origin) => ipcRenderer.invoke('cashier:set-sync-origin', origin),
  syncHealth: () => ipcRenderer.invoke('cashier:sync-health'),
  syncCatalog: () => ipcRenderer.invoke('cashier:sync-catalog'),
  syncSales: () => ipcRenderer.invoke('cashier:sync-sales'),
  receiptHistory: () => ipcRenderer.invoke('cashier:receipt-history'),
  requestSalesLedger: (path, method, body) => ipcRenderer.invoke('cashier:sales-ledger', path, method, body),
  syncReceiptHistory: () => ipcRenderer.invoke('cashier:sync-receipts'),
  retrieveOrder: (token) => ipcRenderer.invoke('cashier:retrieve-order', token),
  fulfillOrder: (orderId, checkout) => ipcRenderer.invoke('cashier:fulfill-order', orderId, checkout),
  internetOnline: () => ipcRenderer.invoke('cashier:internet-online'),
  setServerOrigin: (origin) => ipcRenderer.invoke('cashier:set-server-origin', origin),
});
