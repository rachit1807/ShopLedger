import { db, saveSession } from './db.js'

export const defaultApiUrl = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:4000').replace(/\/$/, '')

async function request(session, path, options = {}) {
  const send = token => fetch(`${session.apiUrl || defaultApiUrl}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...options.headers },
  })
  let response = await send(session.accessToken)
  if (response.status === 401 && session.refreshToken) {
    const refreshed = await fetch(`${session.apiUrl || defaultApiUrl}/auth/refresh`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: session.refreshToken }),
    })
    if (!refreshed.ok) throw Object.assign(new Error('Sign in again to resume sync.'), { auth: true })
    const body = await refreshed.json()
    session = { ...session, accessToken: body.accessToken }
    await saveSession(session)
    response = await send(session.accessToken)
  }
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(body.error || `Sync failed (${response.status}).`), { status: response.status })
  return { body, session }
}

async function applyChange(change) {
  if (await db.outbox.get(change.id)) return
  const p = change.payload
  await db.transaction('rw', db.tables, async () => {
    if (change.kind === 'shop.profile') await db.settings.put(p.shop)
    else if (change.kind === 'product.create' || change.kind === 'product.update') {
      const local = await db.products.get(p.product.id)
      if (!local || (p.product.version ?? 0) >= (local.version ?? 0)) await db.products.put(p.product)
      if (p.movements?.length) await db.stockMovements.bulkPut(p.movements)
    } else if (change.kind === 'category.create') await db.categories.put(p.category)
    else if (change.kind === 'supplier.create') await db.suppliers.put(p.supplier)
    else if (change.kind === 'purchase.record') {
      await db.purchases.put(p.purchase)
      if (p.batches?.length) await db.batches.bulkPut(p.batches)
      if (p.movements?.length) await db.stockMovements.bulkPut(p.movements)
    } else if (change.kind === 'stock.adjust') await db.stockMovements.put(p.movement)
    else if (change.kind === 'bill.issue') {
      await db.bills.put(p.bill)
      if (p.customer) await db.customers.put(p.customer)
      if (p.movements?.length) await db.stockMovements.bulkPut(p.movements)
      if (p.ledgerEntry) await db.ledgerEntries.put(p.ledgerEntry)
    } else if (change.kind === 'customer.create' || change.kind === 'customer.update') {
      const local = await db.customers.get(p.customer.id)
      if (!local || (p.customer.version ?? 0) >= (local.version ?? 0)) await db.customers.put(p.customer)
    } else if (change.kind === 'ledger.entry') await db.ledgerEntries.put(p.entry)
  })
}

let active = null
export function syncNow() {
  if (active) return active
  active = runSync().finally(() => { active = null })
  return active
}

async function runSync() {
  if (!navigator.onLine) return { status: 'offline' }
  let session = await db.settings.get('session')
  if (!session?.accessToken) return { status: 'signed-out' }
  const now = new Date().toISOString()
  const pending = (await db.outbox.orderBy('order').toArray())
    .filter(row => ['pending', 'failed'].includes(row.status) && (!row.nextAttemptAt || row.nextAttemptAt <= now)).slice(0, 100)
  if (pending.length) {
    await db.outbox.bulkPut(pending.map(row => ({ ...row, status: 'syncing' })))
    try {
      const response = await request(session, '/sync/push', { method: 'POST', body: JSON.stringify({
        operations: pending.map(({ id, kind, payload, createdAt }) => ({ id, kind, payload, createdAt })),
      }) })
      session = response.session
      const resultById = new Map(response.body.results.map(result => [result.id, result]))
      await db.transaction('rw', db.outbox, db.conflicts, async () => {
        for (const row of pending) {
          const result = resultById.get(row.id)
          if (result?.status === 'accepted') await db.outbox.put({ ...row, status: 'synced', syncedAt: new Date().toISOString(), revision: result.revision })
          else {
            const status = result?.status || 'failed'
            await db.outbox.put({ ...row, status, lastError: result?.error || 'No acknowledgement received.' })
            if (status === 'conflict' || status === 'rejected') await db.conflicts.put({
              id: crypto.randomUUID(), operationId: row.id, kind: row.kind, status, message: result.error, createdAt: new Date().toISOString(),
            })
          }
        }
      })
    } catch (error) {
      const attempts = pending.map(row => {
        const count = (row.attempts ?? 0) + 1
        const delay = Math.min(300_000, (2 ** Math.min(count, 8)) * 1000 + Math.floor(Math.random() * 1000))
        return { ...row, status: 'failed', attempts: count, lastError: error.message, nextAttemptAt: new Date(Date.now() + delay).toISOString() }
      })
      await db.outbox.bulkPut(attempts)
      throw error
    }
  }
  let cursor = (await db.settings.get('syncCursor'))?.value ?? 0
  let more = true
  while (more) {
    const response = await request(session, `/sync/pull?cursor=${cursor}`)
    session = response.session
    for (const change of response.body.changes) await applyChange(change)
    cursor = response.body.cursor
    await db.settings.put({ key: 'syncCursor', value: cursor })
    more = response.body.hasMore
  }
  await db.settings.put({ key: 'lastSync', value: new Date().toISOString() })
  return { status: 'synced', cursor }
}

export function startSync(onStatus) {
  let cancelled = false
  const run = async () => {
    try { const result = await syncNow(); if (!cancelled) onStatus?.(result.status) }
    catch (error) { if (!cancelled) onStatus?.(error.auth ? 'auth' : 'error', error.message) }
  }
  const online = () => run()
  window.addEventListener('online', online)
  const timer = setInterval(run, 30_000)
  run()
  return () => { cancelled = true; clearInterval(timer); window.removeEventListener('online', online) }
}
