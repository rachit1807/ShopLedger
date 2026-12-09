# Phase 1 · Offline billing and invoices

Use Node.js 22.12 or later. Install from npm while connected. Phase 1 is local to one browser profile and origin.

```bash
cd "$HOME/Desktop/ShopLedger/apps/web"
npm install
npm test
npm run test:db
npm run build
npm run preview
```

Open [http://127.0.0.1:4173/](http://127.0.0.1:4173/) in Safari. Use this exact origin consistently so Safari opens the same billing data. For editing with hot reload, run `npm run dev`. The dev origin has its own data and the build is required for an offline app shell.

## Files

| File | Purpose |
|---|---|
| `apps/web/src/App.jsx` | POS, cart, checkout, sync count and bill history |
| `apps/web/src/Forms.jsx` | Shop details and basic catalog setup |
| `apps/web/src/Scanner.jsx` | Camera barcode reader with typed and USB input available in the POS |
| `apps/web/src/billing.js` | Paise arithmetic, taxes, validation, invoice numbers and WhatsApp links |
| `apps/web/src/db.js` | Dexie v1 schema, atomic checkout, stock movements and durable outbox |
| `apps/web/src/invoice.js` | Local PDF rendering and download |
| `apps/web/vite.config.js` | Production build and revisioned offline app cache |
| `apps/web/tests/` | Billing tests and IndexedDB transaction regression checks |

## Acceptance checks in Safari

1. Save shop details and add a product called Notebook. For a sample GST calculation use test GSTIN `09ABCDE1234F1Z5`, HSN `4820`, barcode `1234567890128`, ten units, selling price ₹100.00 before tax and GST 18%. These are test inputs.
2. Type the sample barcode into the search field and press Return. Add one more unit, enter ₹10.00 discount, choose Cash and save. Expect taxable value ₹190.00, CGST ₹17.10, SGST ₹17.10, total ₹224.20, and eight units still available. The first invoice ends in `000001`. Pending sync increases by one because checkout batches the bill and movements.
3. Open bill history and download its PDF. Verify the calculation and invoice number match the saved bill. Try UPI and Credit. A credit bill requires a customer name and mobile number. The WhatsApp link opens a prefilled message when online. Attach the downloaded PDF manually if needed.
4. Wait for **Offline app ready**. Stop the preview server, disconnect the network and reload the exact same URL in Safari. Search existing products, save another sale and download a PDF. Verify that bill history and stock persist when you reload again. Restart the preview server on the same port after this test.
5. Try camera scanning with a real product barcode added to the catalog. On a Mac, a USB barcode scanner that sends Return or typed barcode entry works without camera permission. Use HTTPS for camera scanning on other devices when deployed.
6. Open the same origin in two windows. With one unit left, attempt to sell it in both windows. Expect one sale to succeed. The other should fail without consuming its invoice number or writing a sale movement.

## Current scope

Phase 1 is a single-browser billing release candidate with one shop, whole-unit stock, a basic product catalog, and a durable local queue. UPI is a recorded payment method. Credit is recorded on the bill for Phase 3 to bring into the customer ledger. Phase 4 delivers and retries the queue and provisions production device series. Inventory purchases, batch expiry, cash reconciliation, returns, cashier access and cloud recovery require later phases.

For GST, the current workflow covers same-state taxable goods in states using SGST. It uses tax-exclusive selling prices and an invoice signature line. Before issuing live GST invoices, check applicable requirements with the shop's tax adviser, including whether e-invoicing or special invoice rules apply. Browser storage is tied to an origin and profile and can be cleared by the browser or user. Keep test data separate from live shop records.
