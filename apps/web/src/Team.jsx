import { useState } from 'react'

export default function Team({ session }) {
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault(); setError(''); setMessage('')
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    const response = await fetch(`${session.apiUrl}/auth/cashiers`, { method:'POST', headers:{
      'Content-Type':'application/json', Authorization:`Bearer ${session.accessToken}` }, body:JSON.stringify({
        name:fields.name, credentials:{ email:fields.email, password:fields.password },
      }) })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) { setError(body.error || 'Unable to add cashier.'); return }
    event.currentTarget.reset(); setMessage(`Cashier ${body.name} can now sign in.`)
  }
  if (session?.user?.role !== 'owner') return <p className="notice">Only the owner can manage cashier accounts.</p>
  return <><div className="page-heading"><div><h1>Team</h1><p className="muted">Create restricted cashier logins</p></div></div>
    <form className="panel editor" onSubmit={submit}><h2>Add cashier</h2><label>Name<input name="name" required maxLength={100}/></label>
      <label>Email<input name="email" type="email" required/></label><label>Temporary password<input name="password" type="password" minLength={8} maxLength={128} required/></label>
      {message && <p className="notice">{message}</p>}{error && <p className="error">{error}</p>}<button className="primary">Create cashier</button></form></>
}
