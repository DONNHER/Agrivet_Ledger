# Agrivit Cashier for Windows

Agrivit Cashier includes **Cashier POS** and **Admin** portals. Both use the configured Laravel server for online operations. An enrolled cashier can sign in and record cash sales offline using the saved product catalog.

## Install and connect

1. Run `Agrivit-Cashier-Setup-*.exe` and open **Agrivit Cashier**.
2. On **Server connection**, enter the Laravel origin. Use the service's HTTPS address for Render or `http://192.168.95.128:8081` for the Kali VM. Set **Online sync URL** only when using a separate sync service.
3. Choose **Cashier POS** or **Admin** and sign in with the corresponding account. Enroll the cashier while the server is reachable before the first offline checkout.

Use **Register → Server connection** to update the server address. The app keeps the existing address while offline sales are pending.

When the same ledger moves to Render, sync pending sales before the database snapshot. After the Render copy is ready, sign in to the existing enrolled register, open **Register → Server connection**, enter the new HTTPS origin, and select **Move this enrolled register to a new HTTPS address**. The new server must accept the current enrollment. The app then updates both server addresses and keeps the existing SQLite data. [Render cutover guide](../../backend/deploy/RENDER.md)

The desktop app uses embedded SQLite for the server address, cached product catalog, and pending sales. It creates a writable cashier-register.sqlite file in the Windows application data directory. On upgrade it imports cashier-store.json, or the older cashier.sqlite file when the JSON file is absent, once. The original files are retained. Keep the same Windows profile and cashier account until pending sales have synced.

## Build and test

From `frontend/` on Windows with Node.js installed:

```powershell
npm.cmd ci
npm.cmd run test:desktop
npm.cmd run desktop:build
```

The build writes the installer to `frontend/release/`. To run the desktop app from source after building React, run `npm.cmd run desktop`. Use a keyboard-mode barcode scanner with the cashier scan field. Completing a sale opens an 80 mm receipt preview with Export PDF. The preview also opens from sales history and can export while offline.
