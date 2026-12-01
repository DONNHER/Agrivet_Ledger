# Agrivit Cashier for Windows

Agrivit Cashier includes **Cashier POS** and **Admin** portals. Both connect to the configured Laravel server. The register and inventory work over the local network during an internet outage. If the server becomes unreachable, the cashier workspace pauses until it reconnects.

## Install and connect

1. Run `Agrivit-Cashier-Setup-*.exe` and open **Agrivit Cashier**.
2. On **Server connection**, enter the Laravel origin. For the Kali VM, use `http://192.168.95.128:8081`.
3. Choose **Cashier POS** or **Admin** and sign in with the corresponding account.

Use **Register → Server connection** to update the server address. The app keeps the existing address while offline sales are pending.

The desktop app uses embedded SQLite for the server address, cached product catalog, and pending sales. It creates a writable cashier-register.sqlite file in the Windows application data directory. On upgrade it imports cashier-store.json, or the older cashier.sqlite file when the JSON file is absent, once. The original files are retained. Keep the same Windows profile and cashier account until pending sales have synced.

## Build and test

From `frontend/` on Windows with Node.js installed:

```powershell
npm.cmd ci
npm.cmd run test:desktop
npm.cmd run desktop:build
```

The build writes the installer to `frontend/release/`. To run the desktop app from source after building React, run `npm.cmd run desktop`. Use a keyboard-mode barcode scanner with the cashier scan field. Completing a sale opens an 80 mm receipt preview with Export PDF. The preview also opens from sales history and can export while offline.
