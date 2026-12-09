# Phase 2 · Inventory and purchases

Open `~/Desktop/ShopLedger` in VS Code. With Node 22.12 or newer and npm registry access, use the integrated terminal.

```bash
cd "$HOME/Desktop/ShopLedger/apps/web"
npm install
npm test
npm run test:db
npm run build
npm run preview
```

Open [http://127.0.0.1:4173/](http://127.0.0.1:4173/) in the same Safari profile and origin used in Phase 1. If an earlier production tab is still open, close all tabs for this origin so the updated service worker can activate, then reopen the URL. Keep normal website data to preserve the shop, invoices, and stock. Use a separate profile for disposable test data.

## Check the workflows

1. Confirm the earlier bill, product balances and pending sync count still appear. Phase 2 upgrades the existing IndexedDB database in place.
2. In **Inventory**, add a **Stationery** category. Edit a product to assign the category, set its default purchase price, and set a low-stock threshold. Verify the category filter and low-stock flag. Compare an old invoice PDF to verify the historical price is unchanged.
3. In **Purchases**, add a supplier. Record their invoice with a product and two lines with different batch numbers, unit costs and future expiry dates. Verify that the purchase total is the sum of quantities multiplied by unit costs. Reusing the same invoice reference for the same supplier should fail without adding units.
4. Check **Inventory** for the new quantities and any batches expiring in the next 30 days. Sell enough to exhaust the earliest-expiring batch and take one unit from the next. Verify both changes under **Stock breakdown**, with the later batch decreasing by the remaining quantity.
5. Record a test batch with a past expiry date. Verify it is listed under **Expiry alerts** and is excluded from POS stock. Use a negative adjustment with a reason to dispose of the expired units. Attempt to remove more than the batch holds and confirm the change is rejected.
6. Once **Offline app ready** appears, stop the preview server and reload the exact URL. Open Inventory and Purchases, record a test purchase and confirm the new stock is sellable. Relaunch the preview server on the same port afterward.

## Source files

| File | Responsibility |
|---|---|
| `apps/web/src/Inventory.jsx` | Inventory, expiry alerts, adjustments, suppliers, and purchase entry |
| `apps/web/src/inventory.js` | Shop dates, expiry classification, stock projection, and sale allocation |
| `apps/web/src/db.js` | Dexie v2 upgrade, versioned products, purchase transactions and sale movements |
| `apps/web/src/Forms.jsx` | Editing costs, prices, categories and reorder thresholds |
| `apps/web/tests/inventory.test.js` | Dependency-free stock and expiry tests |
| `apps/web/tests/db.test.js` | IndexedDB transaction tests, including purchase retries and batch sales |

Uploads and cross-device sync remain queued for Phase 4. Empty expiry dates are allowed for non-dated stock. A purchase cost is captured for each received line, with purchase tax and supplier balances outside this phase.
