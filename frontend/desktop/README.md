# Agrivit Cashier for Windows

Agrivit Cashier includes **Cashier POS** and **Admin** portals. Both connect to the configured Laravel server. The register and inventory work over the local network during an internet outage. If the server becomes unreachable, the cashier workspace pauses until it reconnects.

## Install and connect

1. Run `Agrivit-Cashier-Setup-*.exe` and open **Agrivit Cashier**.
2. On **Server connection**, enter the Laravel origin. For the Kali VM, use `http://192.168.95.128:8081`.
3. Choose **Cashier POS** or **Admin** and sign in with the corresponding account.

Use **Register → Server connection** to update the server address. The app keeps the existing address while offline sales are pending.

The app stores the server address, product cache, and pending sales in `cashier-store.json` under its Windows application data directory. On first launch with a legacy `cashier.sqlite` file and no JSON store, it imports the settings and sales. Keep the same Windows profile and cashier account until existing sales have synced.

## Build and test

From `frontend/` on Windows with Node.js installed:

```powershell
npm.cmd ci
npm.cmd run test:desktop
npm.cmd run desktop:build
```

The build writes the installer to `frontend/release/`. To run the desktop app from source after building React, run `npm.cmd run desktop`. Use a keyboard-mode barcode scanner with the cashier scan field. Completing a sale opens an 80 mm receipt preview with Export PDF. The preview also opens from sales history and can export while offline.
