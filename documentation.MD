# Agrivit POS and Loan Frontend Progress

Updated December 4, 2026. This update covers the frontend. Runtime verification is pending.

## What changed

| Area | Change | Where to find it |
| --- | --- | --- |
| Mixed units | Set stock in kilograms, liters, pieces, vials, tablets, or packs. Optionally add a priced sack, bottle, box, or smaller measured unit that draws from the same stock. POS quantities count whole selling units. Review the conversion before saving. | Products & Inventory → New Product |
| Register | Each selling unit shows how many can still be added. The active terminal and its pending cash sales are shown above the catalog. Use **F2** for product search, **F4** to add the selected product, and **F8** to review checkout. | POS → POS Register |
| Branch stock | Balances for the selected branch refresh every 30 seconds while the page is active. Refresh is also available on demand. The low-stock filter uses the server’s existing threshold of fewer than 200 base units. Zero stock has an Out of stock badge. Stock totals group quantities by unit. | Products & Inventory → Stock Balances |
| Receiving and shrinkage | Record optional batch, expiry, and supplier line cost in the receipt movement notes. Receiving blocks expiry dates before the current Philippine date when one is supplied. Find receipts, damaged stock, expired stock, and count adjustments in the movement ledger. | Product details → Receive Stock or Adjustment, then Inventory Movements |
| Margins and accounting | Product details estimate gross margin per selling unit. Accounting shows period gross margin and explains that valuation uses current catalog costs. Confirm registration and tax treatment before filing. | Product details → Selling Units, Reports → Accounting |
| Loan repayments | Members see what remains on each installment and the total across multiple overdue installments. Loan processors see the oldest unpaid installment and the balance before and after a proposed payment. | Shareholder Loans and Loan Management |

## Existing workflows to verify

- The desktop register uses the enrolled cashier, assigned branch and terminal, saved product catalog, and local SQLite cash sales. Background sync submits queued sales and downloads catalog and recent receipts. Reconnect and confirm the original local receipt remains available after upload.
- Verify branch stock by signing into two enrolled registers and viewing each branch balance as admin. Sell the last available unit concurrently while connected and confirm the server accepts only the sale with available stock.
- Member loans use the fixed rate recorded on the contract. POS cash transactions and member loan repayments use separate ledgers.

## Still needed for a large operation

| Capability | Remaining work |
| --- | --- |
| Expiry alerts and cashier enforcement | Store quantities by branch and batch, allocate the earliest eligible expiry, and enforce expiry across checkout, returns, and offline sync. Receipt notes support searches and manual checks today. |
| Real-time warehouse stock and reorder alerts | Add warehouse-to-branch transfers, live stock updates, per-branch SKU thresholds, and reorder notifications. The branch table and desktop catalog refresh periodically. Concurrent offline terminals may need reconciliation because each sells from its last downloaded stock. |
| Supplier and purchase orders | Add purchase order approvals, partial receiving against an order, structured lot information, and recorded delivery line costs for valuation. Today receiving posts against existing suppliers and saves optional cost and lot details in movement notes. |
| Farmer charge accounts | Add customer charge balances, credit limits, settlement terms, collections, and return credits. Existing cooperative loans cover member borrowing and installment payments. |
| Historical margin and shrinkage valuation | Snapshot unit cost when a delivery or sale posts. The current margin estimates use catalog cost. Damage, expiry, and adjustments can already be reviewed by movement type and branch. |
| BIR invoicing | Confirm the taxpayer classification, applicable invoice format, serial numbering, and POS registration for the deployment. The existing accounting reports and thermal receipts are available for review. See [BIR invoicing guidance](https://bir-cdn.bir.gov.ph/BIR/pdf/RMC%20No.%2077-2024.pdf) and [BIR secondary registration](https://www.bir.gov.ph/secondary-registration). |
| Peak-load readiness | Measure checkout time and sync recovery with multiple registers under expected peak traffic. Capacity and latency are unmeasured. |

## Verification

From the repository’s frontend directory in PowerShell, run these checks. The desktop build creates a Windows installer in the frontend release directory.

```powershell
Set-Location -LiteralPath 'C:\Users\Grace Anne\Downloads\argivit-store\frontend'
npm.cmd run lint
npm.cmd test
npm.cmd run test:desktop
npm.cmd run desktop:build
```

1. In a test branch, create 30 kg of feed with a 30 kg sack and a 1 kg retail unit. Sell two 1 kg units and confirm 28 kg remains and the full sack is unavailable.
2. Create a liquid product and one counted by vial. Verify a bottle or box deducts the configured number of base units. Switch branches and refresh stock.
3. Receive a test delivery with a lot number and expiry date. Find the lot in Inventory Movements. Deduct damaged or expired stock and verify that the branch balance and movement ledger agree.
4. Confirm POS keyboard checkout from search through the existing sale confirmation. Reconnect after an offline cash sale and compare the local original receipt with the synced transaction.
5. Open an overdue loan with a partial payment. Compare the installment balance and the processor’s payment preview with the posted repayment and payment history.

The frontend checks, Windows installer build, and live tests above are pending.

## Online marketplace progress · December 7, 2026

- **Customer profile.** In the Online Shop, open Profile to edit your name, contact number, or address. Account sign-in and cooperative membership continue through the existing system.
- **Seller registration.** Choose Register as Seller on the Online Shop sign-in screen, or open My Store from an existing customer account. Create one store with its business name, pickup address, description, and optional public contact. Publish or hide listings and manage their prices and available quantities.
- **Customer orders.** Open Marketplace to search products or sellers. Select a seller's name to see its store details and listings. Request pickup and track it under Seller Orders. Customers pay the seller at pickup.
- **Seller orders.** Accept to reserve the listed quantity, decline to release it, or mark it picked up. Customers can cancel pending or accepted requests. The server restricts listing and order changes to their owners and prevents repeated actions from deducting or restoring stock twice.
- **Cooperative purchases.** Agrivit's listings identify Agrivit Store as the seller and use the existing pre-order bag, barcode, and cashier workflow. Independent seller stock and pickup payments have separate records.
- **Deployment.** The Firebase, Render, and Neon move was canceled. This marketplace release uses the current Kali deployment and requires the additive marketplace database migration. No seed changes are required.

### Marketplace verification

Run the frontend checks from the repository root in PowerShell.

```powershell
Set-Location -LiteralPath 'C:\Users\Grace Anne\Downloads\argivit-store'
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run build
```

Run the backend contract test from the backend directory with Node 24, PHP dependencies, and a PostgreSQL test role that can create a test database. The fixture creates and removes its own database. If PostgreSQL for tests is unavailable on Windows, use the existing GitHub CI job.

```powershell
Set-Location -LiteralPath 'C:\Users\Grace Anne\Downloads\argivit-store\backend'
node --test --test-concurrency=1 tests/api-contract.test.ts
```

1. Register a seller, save the pickup address, and publish a priced listing with three units.
2. Sign in with a second customer account. Verify the seller name and address, request two units, then accept as the seller. Check that one unit remains. Cancel as the customer and confirm stock returns to three.
3. Edit the customer's profile. Open the cooperative catalog and confirm a pre-order still creates a cashier pickup barcode.
4. Confirm CI passes and verify the existing Kali workflow deploys the marketplace migration. Tests and deployment are pending.

## Marketplace pickup maps · December 7, 2026

- Sellers can save an optional Google Maps pickup pin in **My Store → Edit store details**. Use device location while at the pickup site, or enter or paste a latitude and longitude pair. Preview in Google Maps before saving. Changing the pickup address clears the old pin unless the seller supplies a replacement.
- Customers can open the seller's pickup point from Marketplace listings, the seller's page, and active pickup requests. Stores without pins use their saved address. On the seller's page, allow **Use my location** to get directions from the device, or use **Get directions** to enter a starting point in Google Maps.
- **Profile → My location** opens the saved address or shows an optional device location. Device coordinates stay in the current view unless the customer opens a Google Maps link that uses them. Agrivit stores the public seller pin only. Device location requires HTTPS and browser permission. [Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started)
- The existing Kali deployment applies the new seller pin migration. Run the frontend and backend verification commands above. Then test with browser location both allowed and denied, confirm directions for a seller with and without a pin, and view the customer's profile before signing out. Browser checks, test runs, and deployment are pending.
