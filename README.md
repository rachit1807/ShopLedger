<div align="center">
  <img src="apps/web/public/icon-192.png" width="112" alt="ShopLedger logo" />
  <h1>ShopLedger</h1>
  <p><strong>Offline-first billing, inventory and udhaar management for local Indian shops.</strong></p>
  <p>Built for kirana, medical, stationery and other neighbourhood stores that cannot stop billing when the internet goes down.</p>

  [![CI](https://github.com/rachit1807/ShopLedger/actions/workflows/ci.yml/badge.svg)](https://github.com/rachit1807/ShopLedger/actions/workflows/ci.yml)
  ![Version](https://img.shields.io/badge/version-1.0.0-173e32?style=flat-square)
  ![PWA](https://img.shields.io/badge/PWA-offline--first-5a7d2a?style=flat-square&logo=pwa&logoColor=white)
  ![Tests](https://img.shields.io/badge/tests-17%20passing-2e7d32?style=flat-square)
  ![Security](https://img.shields.io/badge/npm%20audit-0%20vulnerabilities-2e7d32?style=flat-square)
  ![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)
</div>

---

## Why ShopLedger?

Most billing tools assume a permanent internet connection. ShopLedger treats the browser as the primary operational database: every bill, purchase, payment and stock adjustment commits to IndexedDB first. A durable outbox synchronises operations to PostgreSQL whenever connectivity returns.

| Capability | Status | Offline support |
|---|:---:|:---:|
| POS billing and GST invoices | ✅ Complete | ✅ Full |
| Inventory, batches and expiry | ✅ Complete | ✅ Full |
| Purchases and suppliers | ✅ Complete | ✅ Full |
| Customer udhaar ledger | ✅ Complete | ✅ Full |
| PDF and WhatsApp sharing | ✅ Complete | PDF offline |
| Reports and CSV export | ✅ Complete | ✅ Full |
| Owner and cashier roles | ✅ Complete | Cached session |
| Idempotent cloud sync | ✅ Complete | Queued locally |
| Installable PWA | ✅ Complete | ✅ App shell |

## Product highlights

- **Fast POS:** product search, typed/USB barcodes and camera scanning.
- **India-ready billing:** cash, UPI and credit payments; discounts; HSN; CGST/SGST; integer-paise arithmetic.
- **Reliable invoices:** client UUIDs, device-prefixed financial-year invoice numbers, immutable invoice snapshots and PDF downloads.
- **Auditable inventory:** append-only stock movements for sales, purchases, adjustments, returns and voids.
- **Batch intelligence:** purchase cost, lot number, expiry date, FEFO allocation, low-stock alerts and 30-day expiry warnings.
- **Udhaar management:** outstanding balances, payment history and pre-filled WhatsApp reminders.
- **Useful reports:** daily sales, gross profit, top items, expiring stock, Recharts visualisations and CSV export.
- **Role safety:** owners can view profit and manage cashiers; cashiers cannot view profit or delete bills.
- **Resilient sync:** ordered outbox, exponential backoff, payload hashes, idempotent retries, pull cursors and visible conflicts.

## Technology stack

<div align="center">

| Frontend | Offline & data | Backend | Security & tooling |
|---|---|---|---|
| ![React](https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB) | ![Dexie](https://img.shields.io/badge/Dexie.js-IndexedDB-8A2BE2) | ![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white) | ![JWT](https://img.shields.io/badge/JWT-auth-000000?logo=jsonwebtokens&logoColor=white) |
| ![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white) | ![PWA](https://img.shields.io/badge/PWA-Service%20Worker-5A0FC8?logo=pwa&logoColor=white) | ![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white) | ![bcrypt](https://img.shields.io/badge/bcrypt-passwords-4A4A4A) |
| ![Tailwind](https://img.shields.io/badge/Tailwind_CSS-3-06B6D4?logo=tailwindcss&logoColor=white) | ![jsPDF](https://img.shields.io/badge/jsPDF-invoices-EA4335?logo=adobeacrobatreader&logoColor=white) | ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15+-4169E1?logo=postgresql&logoColor=white) | ![Helmet](https://img.shields.io/badge/Helmet-security-111111) |
| ![Recharts](https://img.shields.io/badge/Recharts-reports-22B5BF) | ![QR](https://img.shields.io/badge/html5--qrcode-barcode-1F6FEB) | ![Supabase](https://img.shields.io/badge/Supabase-compatible-3FCF8E?logo=supabase&logoColor=white) | ![Zod](https://img.shields.io/badge/Zod-validation-3E67B1?logo=zod&logoColor=white) |

</div>

## Architecture

```mermaid
flowchart LR
  U[Shop owner / Cashier] --> PWA[React PWA]
  PWA -->|Atomic local write| IDB[(IndexedDB / Dexie)]
  IDB --> O[Durable Outbox]
  O -->|When online| API[Express API]
  API -->|JWT + role + validation| PG[(PostgreSQL)]
  PG --> C[Ordered Change Feed]
  C -->|Pull by revision| IDB
  PWA --> PDF[PDF Invoice]
  PWA --> WA[WhatsApp Click-to-Chat]
```

### Offline checkout and sync

```mermaid
sequenceDiagram
  participant Cashier
  participant PWA
  participant Dexie
  participant API
  participant PostgreSQL

  Cashier->>PWA: Save bill
  PWA->>Dexie: Bill + stock movements + outbox
  Dexie-->>PWA: Atomic commit
  PWA-->>Cashier: Invoice ready immediately
  Note over PWA,API: Internet may be unavailable
  PWA->>API: Push operation UUID + payload
  API->>PostgreSQL: Validate and commit transaction
  PostgreSQL-->>API: Shop revision + acknowledgement
  API-->>PWA: Idempotent success
  PWA->>Dexie: Mark operation synced
```

## Engineering progress

```text
Offline billing & invoices  ████████████████████  100%
Inventory & purchases       ████████████████████  100%
Udhaar ledger               ████████████████████  100%
Authentication & sync       ████████████████████  100%
Reports, roles & PWA        ████████████████████  100%
Automated verification      ████████████████████  100%
Cloud deployment            ░░░░░░░░░░░░░░░░░░░░  Not deployed
```

## Data invariants

| Invariant | Implementation |
|---|---|
| No floating-point money | All amounts are integer paise; `BigInt` is used during allocation and tax calculations. |
| No duplicate retries | Every operation has a UUID and server-side payload hash. |
| No stock overwrite conflicts | Current stock is `SUM(delta_qty)` across append-only movements. |
| No invoice collisions | Six-character device prefix + financial year + local sequence. |
| No partial checkout | Bill, movements, sequence and outbox commit in one Dexie transaction. |
| No historical mutation | Bills snapshot shop, customer, item, price and tax data. |
| No cross-tenant access | Shop identity is derived from verified JWT claims. |

## Project structure

```text
ShopLedger/
├── apps/
│   ├── web/                 React PWA, IndexedDB and offline workflows
│   │   ├── public/          Manifest, icons and installable app assets
│   │   ├── src/             Billing, inventory, customers, reports and sync
│   │   └── tests/           Billing, inventory and Dexie transaction tests
│   └── api/                 Express authentication and sync API
│       ├── src/             Routes, PostgreSQL schema and operation processor
│       └── tests/           API security and validation smoke tests
├── docs/                    Architecture, deployment and interview notes
├── .github/workflows/       Continuous integration
└── package.json             npm workspace commands
```

## Run locally

### Requirements

- Node.js 22.12 or newer
- npm
- PostgreSQL 15 or newer

### Setup

```bash
git clone https://github.com/rachit1807/ShopLedger.git
cd ShopLedger
npm install
cp apps/api/.env.example apps/api/.env
```

Set `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` and `WEB_ORIGIN` in `apps/api/.env`, then run:

```bash
npm --workspace apps/api run migrate
npm run dev:api
```

In a second terminal:

```bash
npm run dev:web
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). Save the shop details, then open **Account** to create the first owner account.

## Quality checks

```bash
npm test
npm run build
npm audit --audit-level=high
```

| Check | Current result |
|---|---:|
| Billing and inventory unit tests | 9 passing |
| IndexedDB transaction tests | 5 passing |
| API smoke tests | 3 passing |
| Production PWA build | Passing |
| High/critical npm vulnerabilities | 0 |

## Operational notes

> [!IMPORTANT]
> Use one stable browser origin. IndexedDB data is isolated by origin and browser profile.

> [!NOTE]
> Two offline tills can both sell the last locally visible item. ShopLedger preserves both real sales, exposes the merged shortage after sync, and lets the owner post a counted adjustment. Financial history is never silently rewritten.

> [!WARNING]
> This project supports same-state taxable-goods invoices using CGST and SGST. A shop should confirm its GST, e-invoice and record-retention obligations with a qualified adviser before live use.

## Documentation

- [Architecture and sync design](docs/architecture.md)
- [Deployment guide](docs/deployment.md)
- [Interview talking points](docs/interview-notes.md)
- [Offline billing acceptance checks](docs/phase-1.md)
- [Inventory acceptance checks](docs/phase-2.md)

## License

Released under the [MIT License](LICENSE).

<div align="center">
  <strong>Built for dependable billing—even when the network is not.</strong>
</div>
