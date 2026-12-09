# Architecture and interview talking points

## Why local-first?

Shop connectivity is unreliable, but billing cannot stop. A checkout therefore commits the invoice, stock movements, sequence counter and outbox operation in one Dexie transaction. The UI confirms success only after that local transaction commits. Network delivery is a later concern.

## Why an append-only stock ledger?

Updating a single `stock` column creates last-write-wins conflicts. ShopLedger records signed movements instead: purchase `+10`, sale `-2`, adjustment `-1`. Current stock is the sum. Sync can union movements by UUID without losing concurrent activity, and every correction remains auditable.

## How are retries safe?

The client generates one UUID per business action and keeps the exact payload in the outbox. PostgreSQL stores `(shop_id, operation_id, payload_hash)`. Replaying the same UUID and hash returns the original revision; reusing the UUID with different data is a conflict. A response can be lost without duplicating a bill.

## How do invoice numbers avoid collisions?

Each enrolled device owns a server-unique six-character prefix. It combines that prefix with the four-digit Indian financial year and a six-digit local counter. The sequence increments inside the same IndexedDB transaction as the bill. Devices can issue numbers offline without coordinating.

## What happens when two offline tills oversell?

Availability cannot be globally locked without a network. Both issued bills are preserved because silently dropping a real sale is worse. After merge, a negative balance is visible and the owner reconciles it with a counted adjustment. Catalog edits use versions; financial and stock facts use append-only compensation.

## How are roles enforced?

JWT claims contain the shop, user, device and role. The API derives tenant scope from the verified token, never from request parameters. Owner-only administration is checked server-side. The frontend also removes profit UI for cashiers. A shared offline browser cannot provide hardware-grade isolation, so production tills should use separate provisioned browser profiles.

## Key trade-offs

- PostgreSQL provides durable multi-device sync; IndexedDB provides instant offline operation.
- Integer paise and `BigInt` intermediates avoid floating-point GST errors.
- Bills snapshot names, tax rates and prices so later product edits cannot change history.
- The change feed is ordered by a per-shop revision locked in the commit transaction.
- Free hosting may cold-start, so retries use capped exponential backoff and the local queue remains visible.
