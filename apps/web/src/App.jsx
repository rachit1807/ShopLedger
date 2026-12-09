import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { liveQuery } from 'dexie'
import { calculateBill, invoiceWhatsApp, maxQuantity, money, payments, toPaise } from './billing.js'
import { initialiseDevice, readCounter, saveBill } from './db.js'
import { ProductForm, ShopForm } from './Forms.jsx'
import { Inventory, Purchases } from './Inventory.jsx'
import { indiaDate } from './inventory.js'
import Customers from './Customers.jsx'
import Team from './Team.jsx'
import { AccountPanel } from './Auth.jsx'
import { startSync, syncNow } from './sync.js'

const Scanner = lazy(() => import('./Scanner.jsx'))
const Reports = lazy(() => import('./Reports.jsx'))

const emptyBuyer = { name: '', phone: '', address: '', gstin: '' }
const formatDate = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
})

function useCounter(today) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    let subscription
    function fail(error) {
      if (active) setError(error.message)
    }
    initialiseDevice().then(() => {
      if (active) subscription = liveQuery(() => readCounter(today)).subscribe({ next: setData, error: fail })
    }).catch(fail)
    return () => {
      active = false
      subscription?.unsubscribe()
    }
  }, [today])
  return { data, error }
}

function useConnectivity() {
  const [online, setOnline] = useState(navigator.onLine)
  const [shell, setShell] = useState(import.meta.env.PROD ? 'Preparing offline app' : 'Development mode')
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    if (import.meta.env.PROD) {
      if ('serviceWorker' in navigator) {
        const workerUrl = new URL('sw.js', document.baseURI)
        navigator.serviceWorker.register(workerUrl)
          .then(() => navigator.serviceWorker.ready)
          .then(() => setShell('Offline app ready'), () => setShell('Offline app cache unavailable'))
      } else {
        setShell('Offline app cache unavailable')
      }
    }
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return { online, shell }
}

function BillDetail({ bill }) {
  const [pdfError, setPdfError] = useState('')
  const [busy, setBusy] = useState(false)
  const share = invoiceWhatsApp(bill)
  async function download() {
    setBusy(true)
    setPdfError('')
    try {
      const { downloadInvoice } = await import('./invoice.js')
      downloadInvoice(bill)
    } catch {
      setPdfError('PDF download failed. The bill is still saved and can be downloaded again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="panel bill-detail">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2>{bill.shop.gstin ? 'Tax invoice' : 'Sales receipt'}</h2>
          <p className="invoice-id">{bill.invoiceNumber}</p>
        </div>
        <strong className="text-2xl">{money(bill.totalPaise)}</strong>
      </div>
      <p className="muted">{formatDate.format(new Date(bill.issuedAt))} · {payments[bill.paymentMode]}{bill.customer.name && ` · ${bill.customer.name}`}</p>
      <ul className="receipt-items">
        {bill.items.map(item => <li key={item.productId}><span>{item.quantity} × {item.name}</span><strong>{money(item.taxablePaise + item.cgstPaise + item.sgstPaise)}</strong></li>)}
      </ul>
      {bill.shop.gstin && <p className="muted">CGST {money(bill.cgstPaise)} · SGST {money(bill.sgstPaise)}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="primary" onClick={download} disabled={busy}>{busy ? 'Preparing…' : 'Download PDF'}</button>
        {share && <a className="secondary" href={share} target="_blank" rel="noreferrer">Share summary on WhatsApp</a>}
      </div>
      {pdfError && <p className="error mt-3" role="alert">{pdfError}</p>}
    </section>
  )
}

export default function App() {
  const [today, setToday] = useState(() => indiaDate())
  const { data, error: storageError } = useCounter(today)
  useEffect(() => {
    const refresh = () => setToday(indiaDate())
    const timer = setInterval(refresh, 30_000)
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const { online, shell } = useConnectivity()
  const [syncStatus, setSyncStatus] = useState('idle')
  const [syncError, setSyncError] = useState('')
  useEffect(() => startSync((status, message) => {
    setSyncStatus(status); setSyncError(message || '')
  }), [])
  const [view, setView] = useState('billing')
  const [productEditor, setProductEditor] = useState(null)
  const [search, setSearch] = useState('')
  const [scanner, setScanner] = useState(false)
  const [cart, setCart] = useState([])
  const [discount, setDiscount] = useState('')
  const [buyer, setBuyer] = useState(emptyBuyer)
  const [payment, setPayment] = useState('cash')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [selectedBill, setSelectedBill] = useState(null)
  const [notice, setNotice] = useState('')
  const submitLock = useRef(false)
  const attempt = useRef(null)
  const products = data?.products ?? []
  const query = search.trim().toLowerCase()
  const matches = products.filter(product => `${product.name} ${product.barcode ?? ''}`.toLowerCase().includes(query))
  const rows = cart.flatMap(line => {
    const product = products.find(product => product.id === line.productId)
    return product ? [{ ...product, ...line }] : []
  })
  let totals
  let totalError = ''
  try {
    totals = calculateBill(rows, toPaise(discount.trim() || '0', 'Discount'), Boolean(data?.shop?.gstin))
  } catch (failure) {
    totalError = failure.message
  }

  function switchView(next) {
    setScanner(false)
    setError('')
    setNotice('')
    setView(next)
  }

  const pickProduct = useCallback(product => {
    if (submitLock.current) return
    setError('')
    setCart(current => {
      const line = current.find(item => item.productId === product.id)
      if (!line) return [...current, { productId: product.id, quantity: 1 }]
      return current.map(item => item === line
        ? { ...item, quantity: Math.min(item.quantity + 1, product.stock, maxQuantity) }
        : item)
    })
  }, [])

  const scan = useCallback(code => {
    if (submitLock.current) return
    setScanner(false)
    const product = data?.products.find(item => item.barcode === code.trim())
    if (!product || product.stock < 1) {
      setError(product ? 'Scanned item is out of stock.' : 'No product matches this barcode.')
      return
    }
    pickProduct(product)
    setSearch('')
  }, [data, pickProduct])

  async function checkout(event) {
    event.preventDefault()
    if (submitLock.current || !totals || !cart.length) return
    submitLock.current = true
    setBusy(true)
    setError('')
    try {
      const payload = { cart, discountPaise: totals.discountPaise, paymentMode: payment, customer: buyer }
      const key = JSON.stringify(payload)
      if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() }
      const bill = await saveBill({ id: attempt.current.id, ...payload })
      attempt.current = null
      setCart([])
      setDiscount('')
      setBuyer(emptyBuyer)
      setPayment('cash')
      setSelectedBill(bill)
      switchView('bills')
      setNotice('Bill saved on this device.')
    } catch (failure) {
      setError(failure.message)
    } finally {
      submitLock.current = false
      setBusy(false)
    }
  }

  function editProduct(product, from) {
    setProductEditor({ product, from })
    switchView('product')
  }

  const activeView = data && !data.shop ? 'shop' : view
  return (
    <div className="min-h-screen">
      <header className="topbar">
        <div className="frame header-inner">
          <div className="brand">
            <img src="./icon.svg" alt="" width="42" height="42" />
            <div><strong>ShopLedger</strong><span>{data?.shop?.name || 'Shop counter'}</span></div>
          </div>
          <nav aria-label="Main navigation">
            {[['billing', 'Billing'], ['inventory', 'Inventory'], ['purchases', 'Purchases'], ['customers', 'Udhaar'], ['reports', 'Reports'],
              ['bills', 'Bills'], ...(data?.session?.user?.role === 'owner' ? [['team', 'Team']] : []), ['account', 'Account']].map(([id, label]) =>
              <button key={id} type="button" onClick={() => switchView(id)} disabled={!data?.shop || busy}
                aria-current={activeView === id ? 'page' : undefined}>{label}</button>)}
          </nav>
          <div className="connectivity" role="status">
            <strong><span className={online ? 'dot' : 'dot offline'} />{online ? 'Online' : 'Offline'}</strong>
            <button type="button" className="sync-button" onClick={() => { setSyncStatus('syncing'); syncNow().then(r => setSyncStatus(r.status)).catch(e => { setSyncStatus('error'); setSyncError(e.message) }) }}
              disabled={!online || syncStatus === 'syncing'}>{data?.outboxCount ?? 0} pending · {syncStatus === 'error' ? 'Sync issue' : syncStatus === 'syncing' ? 'Syncing…' : data?.session ? 'Sync now' : 'Local only'}</button>
            <span>{shell}</span>
          </div>
        </div>
      </header>
      <main className="frame main">
        {storageError && <p className="error" role="alert">Local storage unavailable. {storageError}</p>}
        {!data && !storageError && <p role="status">Opening local shop data…</p>}
        {notice && <p role="status" className="notice">{notice}</p>}
        {syncError && <p role="alert" className="error mb-4">{syncError}</p>}
        {data && activeView === 'shop' && <ShopForm shop={data.shop} onDone={() => switchView('billing')} />}
        {data?.shop && activeView === 'product' && <ProductForm shop={data.shop} categories={data.categories}
          product={productEditor?.product} onDone={() => switchView(productEditor?.from ?? 'billing')}
          onCancel={() => switchView(productEditor?.from ?? 'billing')} />}
        {data?.shop && activeView === 'inventory' && <Inventory products={products} categories={data.categories}
          today={today} onAdd={() => editProduct(null, 'inventory')} onEdit={product => editProduct(product, 'inventory')} />}
        {data?.shop && activeView === 'purchases' && <Purchases products={products} today={today} />}
        {data?.shop && activeView === 'customers' && <Customers />}
        {data?.shop && activeView === 'reports' && <Suspense fallback={<p>Loading reports…</p>}><Reports canViewProfit={!data.session || data.session.user?.role === 'owner'} /></Suspense>}
        {data?.shop && activeView === 'team' && <Team session={data.session} />}
        {data?.shop && activeView === 'account' && <AccountPanel data={data} onDone={() => setSyncStatus('idle')} />}
        {data?.shop && activeView === 'billing' && <>
          <div className="page-heading">
            <div><h1>Billing counter</h1><p className="muted">{data.shop.gstin ? 'Same-state GST billing' : 'Sales receipts'} · Till {data.device?.prefix}</p></div>
            <button className="secondary" onClick={() => editProduct(null, 'billing')} disabled={busy}>+ Add product</button>
          </div>
          {error && <p className="error mb-4" role="alert">{error}</p>}
          <div className="counter-grid">
            <section className="panel catalog">
              <h2>Products</h2>
              <div className="search-row">
                <form onSubmit={event => { event.preventDefault(); if (search.trim()) scan(search) }}>
                  <label className="sr-only" htmlFor="search">Search by item or barcode</label>
                  <input id="search" placeholder="Search by item or barcode" disabled={busy} value={search} onChange={event => setSearch(event.target.value)} />
                </form>
                <button className="secondary" onClick={() => setScanner(value => !value)} disabled={busy}>{scanner ? 'Hide camera' : 'Scan barcode'}</button>
              </div>
              {scanner && <Suspense fallback={<p className="muted">Opening scanner…</p>}><Scanner onRead={scan} onClose={() => setScanner(false)} /></Suspense>}
              <div className="product-list">
                {matches.length === 0 && <p className="muted p-3">{products.length ? 'No matching products.' : 'Add your first product and its opening stock.'}</p>}
                {matches.map(product => (
                  <button type="button" key={product.id} className="product-row" onClick={() => pickProduct(product)}
                    disabled={busy || product.stock < 1 || (cart.find(item => item.productId === product.id)?.quantity ?? 0) >= Math.min(product.stock, maxQuantity)}>
                    <span><strong>{product.name}</strong><small>{product.stock} available{product.barcode && ` · ${product.barcode}`}</small></span>
                    <span className="price">{money(product.unitPricePaise)} <span aria-hidden="true">+</span></span>
                  </button>
                ))}
              </div>
            </section>
            <form className="panel cart" onSubmit={checkout}>
              <div className="cart-header"><h2>Current bill</h2><span>{cart.reduce((sum, item) => sum + item.quantity, 0)} units</span></div>
              <fieldset disabled={busy} className="cart-body">
                {rows.length === 0 && <p className="empty-cart muted">Add products to start a bill.</p>}
                {rows.map(row => (
                  <div className="cart-row" key={row.id}>
                    <div><strong>{row.name}</strong><small>{money(row.unitPricePaise)} each</small></div>
                    <div className="stepper">
                      <button type="button" aria-label={`Remove one ${row.name}`} onClick={() => setCart(items => items
                        .map(item => item.productId === row.id ? { ...item, quantity: item.quantity - 1 } : item)
                        .filter(item => item.quantity > 0))}>−</button>
                      <span>{row.quantity}</span>
                      <button type="button" aria-label={`Add one ${row.name}`} disabled={row.quantity >= Math.min(row.stock, maxQuantity)} onClick={() => pickProduct(row)}>+</button>
                    </div>
                  </div>
                ))}
                <div className="form-grid mt-4">
                  <label>Discount (₹)<input inputMode="decimal" value={discount} onChange={event => setDiscount(event.target.value)} placeholder="0.00" /></label>
                  <label>Payment<select value={payment} onChange={event => setPayment(event.target.value)}>{Object.entries(payments).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
                </div>
                <details className="customer" open={payment === 'credit' ? true : undefined}>
                  <summary>Customer details{payment === 'credit' && ' (required for credit)'}</summary>
                  <div className="form-grid mt-3">
                    <label>Name<input maxLength={100} required={payment === 'credit'} value={buyer.name} onChange={event => setBuyer({ ...buyer, name: event.target.value })} /></label>
                    <label>Mobile<input type="tel" maxLength={20} required={payment === 'credit'} value={buyer.phone} onChange={event => setBuyer({ ...buyer, phone: event.target.value })} /></label>
                    {data.shop.gstin && <>
                      <label>Local address<input maxLength={240} value={buyer.address} onChange={event => setBuyer({ ...buyer, address: event.target.value })} /></label>
                      <label>Customer GSTIN<input maxLength={15} value={buyer.gstin} onChange={event => setBuyer({ ...buyer, gstin: event.target.value })} /></label>
                    </>}
                  </div>
                </details>
                {totalError && <p className="error" role="alert">{totalError}</p>}
                {totals && <dl className="totals">
                  <div><dt>Subtotal</dt><dd>{money(totals.subtotalPaise)}</dd></div>
                  <div><dt>Discount</dt><dd>{money(totals.discountPaise)}</dd></div>
                  {!!data.shop.gstin && <>
                    <div><dt>CGST</dt><dd>{money(totals.cgstPaise)}</dd></div>
                    <div><dt>SGST</dt><dd>{money(totals.sgstPaise)}</dd></div>
                  </>}
                  <div className="grand-total"><dt>Total</dt><dd>{money(totals.totalPaise)}</dd></div>
                </dl>}
                <button className="primary w-full" disabled={busy || !rows.length || !totals}>{busy ? 'Saving bill…' : 'Save bill'}</button>
              </fieldset>
            </form>
          </div>
        </>}
        {data?.shop && activeView === 'bills' && <>
          <div className="page-heading"><div><h1>Bill history</h1><p className="muted">Latest 100 bills saved on this device</p></div><button className="primary" onClick={() => switchView('billing')}>New bill</button></div>
          <div className="counter-grid">
            <section className="panel catalog">
              {data.bills.length === 0 && <p className="muted">Your saved bills will appear here.</p>}
              {data.bills.map(bill => <button type="button" className="product-row" aria-pressed={selectedBill?.id === bill.id} key={bill.id} onClick={() => setSelectedBill(bill)}>
                <span><strong>{bill.invoiceNumber}</strong><small>{formatDate.format(new Date(bill.issuedAt))} · {payments[bill.paymentMode]}</small></span>
                <strong>{money(bill.totalPaise)}</strong>
              </button>)}
            </section>
            {selectedBill && <BillDetail key={selectedBill.id} bill={selectedBill} />}
          </div>
        </>}
      </main>
    </div>
  )
}
