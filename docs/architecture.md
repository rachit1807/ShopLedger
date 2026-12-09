# ShopLedger architecture

## Folder structure

```text
ShopLedger/
  docs/architecture.md       Schemas, invariants and sync protocol
  docs/phase-1.md            Run and acceptance checks
  apps/web/
    src/                    POS, billing rules, Dexie and invoice PDF
    public/                 Local assets and web app metadata
    tests/                  Billing regression checks
  apps/api/                 Phase 4 · Express, authentication, sync and SQL migrations
```

## Data model

IndexedDB v1 uses the indexes shown below. Dexie stores other fields in the same records without indexes. All operational tables are scoped to a shop when multi-shop enrollment arrives. Phase 1 has one local shop and one browser profile.

| Record | IndexedDB indexes | PostgreSQL target |
|---|---|---|
| Shop profile | `key` in `settings` | `shops(id uuid PK, legal_name, address, gstin, state_code, version)` |
| Devices and counters | `key` in `settings` | `devices(id uuid PK, shop_id FK, prefix, revoked_at, UNIQUE(shop_id,prefix))` |
| Products | `id, &barcode, name` | `products(shop_id,id uuid,barcode,name,hsn,unit,gst_bps,sale_paise,category_id,low_stock_qty,version,archived_at)` |
| Bills | `id, &invoiceNumber, issuedAt` | `bills(shop_id,id uuid,device_id,invoice_number,issued_at,cashier_id,payment_mode,customer_id,shop_snapshot jsonb,customer_snapshot jsonb,discount_paise,taxable_paise,cgst_paise,sgst_paise,total_paise)` |
| Bill lines | Nested immutable array on bill | `bill_lines(shop_id,bill_id,line_no,product_id,description,hsn,unit,qty,unit_price_paise,discount_paise,taxable_paise,gst_bps,cgst_paise,sgst_paise)` |
| Stock movements | `id, productId, referenceId, createdAt` | `stock_movements(shop_id,id uuid,product_id,batch_id,kind,delta_qty,reference_id,created_at)` |
| Outbox | `++order, &id, status, nextAttemptAt` | `sync_operations(shop_id,id uuid,device_id,payload_hash,outcome,created_at)` |
| Categories and batches | Phase 2 · `id, name` and `id, productId, expiresOn` | `categories(shop_id,id,name,version)`, `batches(shop_id,id,product_id,lot,expires_on,unit_cost_paise)` |
| Suppliers and purchases | Phase 2 · `id, name` and `id, supplierId, createdAt` | `suppliers(shop_id,id,name,phone,version)`, `purchases(shop_id,id,supplier_id,created_at,total_paise)`, `purchase_lines(shop_id,purchase_id,line_no,batch_id,qty,unit_cost_paise)` |
| Customers and udhaar | Phase 3 · `id, &phone, name` and `id, customerId, referenceId, createdAt` | `customers(shop_id,id,name,phone,version)`, `ledger_entries(shop_id,id,customer_id,reference_id,delta_paise,kind,created_at)` |
| Pull cursor and changes | Phase 4 · cursor in `settings`, conflicts by `id,status` | `shop_sync_heads(shop_id PK,revision)`, `shop_changes(shop_id,revision,mutation jsonb)` |
| Accounts | Phase 4 · shop-scoped session and device grants | `users(id,email,password_hash)`, `memberships(shop_id,user_id,role)`, refresh-session records with hashed tokens |

Tenant-owned server rows use composite primary or unique keys containing `shop_id` and tenant-scoped foreign keys. Invoice numbers are unique per shop. Barcodes are unique per shop when present. PostgreSQL uses `bigint` for paise, integer quantities for packaged items, and check constraints for allowed signs, rates, quantities and roles. API values must stay inside the shared JavaScript safe-integer limits. The source of stock is `SUM(delta_qty)` by product or batch. Stock corrections and voids post compensating entries with a reason. Product and shop edits never rewrite issued invoice snapshots.

## Sync design

```mermaid
flowchart TD
  A["POS action"] --> B["IndexedDB transaction"]
  B --> C["Bill, movements and outbox"]
  C --> D["Push ordered operations"]
  D --> E["Validate JWT, role and payload"]
  E --> F["PostgreSQL transaction"]
  F --> G["Commit data, receipt and shop revision"]
  G --> H["Mark acknowledged and pull changes"]
  E --> I["Show rejected or conflicting operation"]
  D --> J["Back off after network failure"]
  J --> D
```

1. One local transaction allocates the invoice number and commits the bill, sale movements and one outbox operation. Catalog initialization, profile changes and opening stock also enqueue transactions. Every bill, movement and operation has a client-generated UUID. Retrying an operation sends the identical ID and payload.
2. Phase 4 pushes outbox entries in creation order, with one active worker per local shop and replay-safe handling on the server. The server locks the per-shop revision row inside the write transaction. An existing operation UUID with the same payload hash returns its committed acknowledgement. A mismatched hash produces a conflict. Data, receipt and change feed commit together. A lost response therefore cannot duplicate a sale.
3. Pull by committed shop revision using pagination. Apply incoming rows by UUID and update the cursor in the same local transaction. The row lock keeps revision order consistent with commit order. Preserve pending local edits while newer server versions are reconciled.
4. Retry timeouts, rate limits and temporary server failures using capped exponential backoff with jitter and `Retry-After` where supplied. Pause the queue for expired credentials or permissions. Surface validation failures and catalog version conflicts for review. Keep rejected sales and their local audit trail visible. Independent operations can proceed when dependency checks permit.
5. Two offline tills can both sell the last locally visible unit. Preserve both issued sales, flag the negative merged quantity and let the owner reconcile with a counted adjustment. Edits to catalog data use expected versions and explicit resolution. Financial records remain append-only.
6. The invoice string is a six-character device prefix, four financial-year digits and a six-digit sequence. The sequence increments atomically per financial year in India time. Before production enrollment, Phase 1 uses a random prefix suitable for one browser profile. Phase 4 registers a unique prefix per shop before enabling interconnected device issuance and imports legacy bills as issued. An existing prefix conflict must be reviewed before enabling a new series. Historical invoices must retain their original number.
7. Cashier API responses will omit costs and profit data. For shared tills, offline grants must be scoped to a provisioned device and may expire. Revocation takes effect when the device reconnects or its grant expires. Browser storage is origin- and profile-specific. Separate local data by authenticated shop and role when introducing enrollment.

Phase 1 implements the browser-side transaction and queue. Sync delivery starts in Phase 4. Phase 1 bills cover a limited same-state checkout workflow using tax-exclusive prices. Validate applicable invoice requirements before issuing live GST invoices.

[CBIC invoice rules](https://cbic-gst.gov.in/pdf/amended-01012022-CGST-Rules-2017-Part-A.pdf#page=56)

## Phase 2 inventory decisions

Dexie schema v2 adds `categories`, `suppliers`, `purchases` and `batches`. It adds a category index to products, a batch index to movements, and a unique supplier-and-normalized-invoice-reference index to purchases. The upgrade keeps the same database name and does not rewrite old bills, movements or outbox entries. Records without a batch ID remain in the unbatched stock bucket.

A purchase is one operation with the receipt, immutable batch cost layers and corresponding positive movements. Each received line has a batch ID, including purchases without a printed batch number. Several purchases can therefore have the same lot code with different costs. Purchase cost is entered per received unit. The product's default purchase price only prefills that field. Unbatched stock has unknown acquisition cost unless a later workflow records it explicitly.

Billing consumes units first from the earliest valid expiry date, then from batches without an expiry date. When expiry dates match, the receipt timestamp and batch ID make the order deterministic. Each sale allocation produces a movement with its batch ID and unit cost. An expired batch remains on hand for disposal but cannot supply a bill. Dates are assessed against the India calendar date. Product updates use an expected version. Inventory adjustments append a reason and a signed quantity to the selected stock bucket.
