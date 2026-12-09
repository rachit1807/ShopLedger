import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import { money, toPaise } from './billing.js'
import { readCustomers, recordCustomerPayment, saveCustomer } from './db.js'
import { Editor } from './Forms.jsx'

const reminder = customer => `https://wa.me/91${customer.phone}?text=${encodeURIComponent(
  `Hello ${customer.name}, your outstanding balance is ${money(customer.balancePaise)}. Please pay at your convenience. — ShopLedger`)}`

export default function Customers() {
  const [customers, setCustomers] = useState([])
  const [selected, setSelected] = useState(null)
  const [form, setForm] = useState('')
  useEffect(() => {
    const subscription = liveQuery(readCustomers).subscribe({ next: setCustomers })
    return () => subscription.unsubscribe()
  }, [])
  const customer = customers.find(row => row.id === selected)
  return <>
    <div className="page-heading"><div><h1>Customers & udhaar</h1><p className="muted">Outstanding credit and payment history</p></div>
      <button className="primary" onClick={() => setForm('customer')}>Add customer</button></div>
    {form === 'customer' && <div className="mb-4"><Editor title="Add customer" submitLabel="Save customer" save={saveCustomer} onDone={() => setForm('')}>
      <label>Name<input name="name" required maxLength={100} /></label><label>Mobile<input name="phone" type="tel" required /></label>
      <label>Address<input name="address" maxLength={240} /></label><label>GSTIN (optional)<input name="gstin" maxLength={15} /></label>
      <button type="button" className="secondary justify-self-start" onClick={() => setForm('')}>Cancel</button>
    </Editor></div>}
    {customer && <section className="panel catalog mb-4"><div className="flex flex-wrap justify-between gap-3"><div><h2>{customer.name}</h2>
      <p className="muted">{customer.phone} · Outstanding <strong>{money(customer.balancePaise)}</strong></p></div>
      {customer.balancePaise > 0 && <a className="secondary" target="_blank" rel="noreferrer" href={reminder(customer)}>WhatsApp reminder</a>}</div>
      {customer.balancePaise > 0 && <Editor title="Record payment" submitLabel="Save payment" onDone={() => {}} save={values => recordCustomerPayment({
        customerId: customer.id, amountPaise: toPaise(values.amount, 'Payment'), note: values.note,
      })}><label>Amount received (₹)<input name="amount" inputMode="decimal" required /></label><label>Note<input name="note" maxLength={160} /></label></Editor>}
      <ul className="receipt-items mt-3">{customer.entries.map(entry => <li key={entry.id}><span>{new Date(entry.createdAt).toLocaleDateString('en-IN')} · {entry.note || entry.kind}</span>
        <strong>{entry.deltaPaise > 0 ? '+' : '−'}{money(Math.abs(entry.deltaPaise))}</strong></li>)}</ul></section>}
    <section className="panel catalog"><h2>Customer balances</h2>{!customers.length && <p className="muted mt-2">No customers yet. Credit bills create customers automatically.</p>}
      {customers.map(row => <button className="product-row w-full text-left" key={row.id} onClick={() => setSelected(row.id)}><span><strong>{row.name}</strong><small>{row.phone}</small></span>
        <strong>{money(row.balancePaise)}</strong></button>)}</section>
  </>
}
