# Deployment

## 1. Supabase PostgreSQL

1. Create a free Supabase project and copy its PostgreSQL connection string.
2. Prefer the transaction-pooler connection for Render. Keep SSL enabled.
3. Never put the database URL in the frontend or commit it to Git.

## 2. Render API

Create a Web Service from this repository with root directory `apps/api`, or use `apps/api/render.yaml` as the blueprint.

Set:

- `DATABASE_URL`: Supabase connection string
- `JWT_ACCESS_SECRET`: random value of at least 32 characters
- `JWT_REFRESH_SECRET`: a different random value of at least 32 characters
- `WEB_ORIGIN`: final Vercel origin, with no trailing slash
- `NODE_ENV=production`

Build command: `npm install && npm run migrate`  
Start command: `npm start`  
Health check: `/health`

After deploy, verify `https://YOUR-API.onrender.com/health` returns `{"ok":true}`. Render free services can sleep; the local app still works while the API wakes up and sync retries automatically.

## 3. Vercel web app

Import the repository, set the root directory to `apps/web`, and add:

- `VITE_API_URL=https://YOUR-API.onrender.com`

Deploy, then copy the Vercel origin into the API’s `WEB_ORIGIN` and redeploy the API. The supplied `vercel.json` builds Vite and supports client-side routes.

## 4. Production acceptance

1. Create a disposable shop and owner account.
2. Add a product with opening stock, issue a cash bill and download its PDF.
3. Create a credit bill and record its payment under Udhaar.
4. Add a supplier and receive a dated batch. Confirm stock and expiry alerts.
5. Install the PWA, wait for the offline-ready status, disable networking and issue another bill.
6. Reconnect and confirm pending sync returns to zero.
7. Create a cashier and sign in from another browser profile. Confirm the profit card is absent.
8. Export the sales CSV and inspect invoice totals in paise.

Do not use test GSTINs, customer data or passwords in a live shop.
