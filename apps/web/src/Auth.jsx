import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { clearSession, db, saveSession } from './db.js'
import { defaultApiUrl } from './sync.js'

async function call(apiUrl, path, body) {
  const response = await fetch(`${apiUrl.replace(/\/$/, '')}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || 'Unable to connect to the server.')
  return result
}

export function AccountPanel({ data, onDone }) {
  const [mode, setMode] = useState(data.session ? 'account' : 'login')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [issues, setIssues] = useState([])
  useEffect(() => {
    const subscription = liveQuery(async () => {
      const [outbox, conflicts] = await Promise.all([
        db.outbox.filter(row => ['failed', 'rejected', 'conflict'].includes(row.status)).toArray(), db.conflicts.toArray(),
      ])
      return [...outbox.map(row => ({ id: row.id, kind: row.kind, status: row.status, message: row.lastError })), ...conflicts]
    }).subscribe({ next: setIssues })
    return () => subscription.unsubscribe()
  }, [])
  async function submit(event) {
    event.preventDefault(); setBusy(true); setError('')
    try {
      const fields = Object.fromEntries(new FormData(event.currentTarget))
      const apiUrl = fields.apiUrl || defaultApiUrl
      const device = { id: data.device.id, prefix: data.device.prefix, label: fields.deviceLabel || 'Main counter' }
      const payload = mode === 'register'
        ? { ownerName: fields.ownerName, shopName: data.shop.name, address: data.shop.address, gstin: data.shop.gstin,
          credentials: { email: fields.email, password: fields.password }, device }
        : { credentials: { email: fields.email, password: fields.password }, device }
      const result = await call(apiUrl, mode === 'register' ? '/auth/bootstrap' : '/auth/login', payload)
      await saveSession({ apiUrl, accessToken: result.accessToken, refreshToken: result.refreshToken, user: result.user })
      onDone?.()
    } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  if (data.session && mode === 'account') return <section className="panel editor">
    <h2>Cloud account</h2><p><strong>{data.session.user?.name}</strong> · {data.session.user?.role}</p>
    <p className="muted">Signed in to {data.session.apiUrl}. Billing remains available offline.</p>
    {issues.length > 0 && <div><h3 className="font-bold">Sync issues</h3><ul className="mt-2 text-sm">{issues.map(issue =>
      <li key={issue.id} className="error mb-2"><strong>{issue.kind}</strong> · {issue.status}<br/>{issue.message}</li>)}</ul></div>}
    <button className="secondary justify-self-start" onClick={async () => { await clearSession(); onDone?.() }}>Sign out on this device</button>
  </section>
  return <form className="panel editor" onSubmit={submit}>
    <h2>{mode === 'register' ? 'Create owner account' : 'Connect cloud sync'}</h2>
    {mode === 'register' && <label>Owner name<input name="ownerName" required maxLength={100} /></label>}
    <label>Email<input type="email" name="email" required autoComplete="username" /></label>
    <label>Password<input type="password" name="password" required minLength={8} maxLength={128} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} /></label>
    <label>This counter name<input name="deviceLabel" defaultValue="Main counter" required maxLength={60} /></label>
    <label>API address<input name="apiUrl" defaultValue={defaultApiUrl} required /></label>
    {error && <p className="error" role="alert">{error}</p>}
    <button className="primary" disabled={busy}>{busy ? 'Connecting…' : mode === 'register' ? 'Create and sync' : 'Sign in'}</button>
    <button type="button" className="secondary justify-self-start" onClick={() => setMode(mode === 'register' ? 'login' : 'register')}>
      {mode === 'register' ? 'I already have an account' : 'First device? Create owner account'}
    </button>
  </form>
}
