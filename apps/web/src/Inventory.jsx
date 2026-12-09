import { useEffect, useRef, useState } from 'react'
import { liveQuery } from 'dexie'
import { money, toPaise } from './billing.js'
import { adjustInventory, createCategory, createSupplier, readPurchasing, recordPurchase } from './db.js'
import { Editor } from './Forms.jsx'
import { expiryAlert, indiaDate } from './inventory.js'

const unbatched = 'unbatched'

function AdjustmentForm({ product, onDone }) {
  const layers = product.stockLayers.filter(layer => layer.batchId && layer.quantity !== 0)
  return (
    <Editor title={`Adjust ${product.name}`} submitLabel="Record adjustment" onDone={onDone} save={values => adjustInventory({
      ...values, productId: product.id, batchId: values.batchId === unbatched ? null : values.batchId,
      delta: Number(values.delta),
    })}>
      <label>Stock batch<select name="batchId">
        <option value={unbatched}>Unbatched · {product.stockLayers.find(layer => !layer.batchId)?.quantity ?? 0} units</option>
        {layers.map(layer => <option key={layer.batchId} value={layer.batchId}>
          {layer.lot || 'No lot number'} · {layer.quantity} units{layer.expiresOn ? ` · ${layer.expiresOn}` : ''}
        </option>)}
      </select></label>
      <label>Quantity change<input type="number" min="-999999" max="999999" step="1" name="delta" required /></label>
      <label>Reason<input name="reason" maxLength={160} required placeholder="e.g. Damaged stock" /></label>
      <button type="button" className="secondary justify-self-start" onClick={onDone}>Cancel</button>
    </Editor>
  )
}

export function Inventory({ products, categories, today, onAdd, onEdit }) {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [showCategory, setShowCategory] = useState(false)
  const [adjustment, setAdjustment] = useState(null)
  const filter = search.trim().toLowerCase()
  const matching = products.filter(product => (!category || (product.categoryId ?? unbatched) === category)
    && `${product.name} ${product.barcode ?? ''}`.toLowerCase().includes(filter))
  const alerts = products.flatMap(product => product.stockLayers.flatMap(layer => {
    const alert = layer.quantity > 0 && expiryAlert(layer.expiresOn, today)
    return alert ? [{ ...layer, name: product.name, alert }] : []
  })).sort((a, b) => a.expiresOn.localeCompare(b.expiresOn))
  const categoryNames = new Map(categories.map(entry => [entry.id, entry.name]))
  const adjusted = products.find(product => product.id === adjustment)

  return <>
    <div className="page-heading">
      <div><h1>Inventory</h1><p className="muted">Products, stock and expiry alerts</p></div>
      <div className="flex flex-wrap gap-2">
        <button className="secondary" onClick={() => setShowCategory(value => !value)}>{showCategory ? 'Close' : 'Add category'}</button>
        <button className="primary" onClick={onAdd}>Add product</button>
      </div>
    </div>
    {showCategory && <div className="mb-4"><Editor title="New category" submitLabel="Save category" save={createCategory} onDone={() => setShowCategory(false)}>
      <label>Category name<input name="name" required maxLength={70} autoFocus /></label>
    </Editor></div>}
    {adjusted && <div className="mb-4"><AdjustmentForm key={adjusted.id} product={adjusted} onDone={() => setAdjustment(null)} /></div>}
    {alerts.length > 0 && <section className="panel catalog mb-4">
      <h2>Expiry alerts</h2>
      <ul className="mt-2">
        {alerts.map(item => <li key={item.batchId} className="product-row">
          <span><strong>{item.name} · {item.lot}</strong><small>{item.quantity} units · {item.expiresOn}</small></span>
          <strong>{item.alert}</strong>
        </li>)}
      </ul>
    </section>}
    <section className="panel catalog">
      <div className="form-grid mb-4">
        <label>Search products<input value={search} onChange={event => setSearch(event.target.value)} placeholder="Name or barcode" /></label>
        <label>Category<select value={category} onChange={event => setCategory(event.target.value)}>
          <option value="">All categories</option><option value={unbatched}>Uncategorized</option>
          {categories.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
        </select></label>
      </div>
      {!matching.length && <p className="muted">No products match.</p>}
      {matching.map(product => {
        const onHand = product.stockLayers.reduce((sum, layer) => sum + layer.quantity, 0)
        const low = product.stock <= (product.lowStock ?? 5)
        return <article key={product.id} className="inventory-product">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="font-bold">{product.name}</h3>
              <p className="muted text-sm">{categoryNames.get(product.categoryId) ?? 'Uncategorized'} · {money(product.unitPricePaise)} selling price
                {product.unitCostPaise != null && ` · ${money(product.unitCostPaise)} default purchase price`}</p>
              <p className="text-sm">{product.stock} sellable · {onHand} on hand {low && <strong>· Low stock</strong>}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="secondary" onClick={() => setAdjustment(product.id)}>Adjust stock</button>
              <button className="secondary" onClick={() => onEdit(product)}>Edit product</button>
            </div>
          </div>
          {product.stockLayers.some(layer => layer.quantity !== 0) && <details className="mt-2">
            <summary>Stock breakdown</summary>
            <ul className="mt-1 pl-4 text-sm">
              {product.stockLayers.filter(layer => layer.quantity !== 0).map(layer =>
                <li key={layer.batchId ?? unbatched}>{layer.lot || (layer.batchId ? 'No lot number' : 'Unbatched opening or adjusted stock')}
                  {' · '}{layer.quantity} units{layer.expiresOn ? ` · Expires ${layer.expiresOn}` : ''}
                  {layer.unitCostPaise != null ? ` · ${money(layer.unitCostPaise)} per unit` : ''}</li>)}
            </ul>
          </details>}
        </article>
      })}
    </section>
  </>
}

const emptyLine = () => ({ key: crypto.randomUUID(), productId: '', quantity: '1', cost: '', lot: '', expiresOn: '' })

function PurchaseForm({ suppliers, products, today, onDone }) {
  const [lines, setLines] = useState(() => [emptyLine()])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const purchaseId = useRef(null)

  function change(key, patch) {
    setLines(current => current.map(line => line.key === key ? { ...line, ...patch } : line))
  }

  async function save(event) {
    event.preventDefault()
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      purchaseId.current ??= crypto.randomUUID()
      await recordPurchase({
        ...Object.fromEntries(new FormData(event.currentTarget)), id: purchaseId.current,
        lines: lines.map(line => ({
          ...line, quantity: Number(line.quantity), unitCostPaise: toPaise(line.cost, 'Unit cost'),
        })),
      })
      onDone()
    } catch (failure) {
      setError(failure.message)
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return <form className="panel catalog mb-4" onSubmit={save}>
    <fieldset disabled={busy} className="grid gap-4">
      <h2>Record purchase</h2>
      <div className="purchase-fields">
        <label>Supplier<select required name="supplierId" defaultValue="">
          <option value="">Choose supplier</option>
          {suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
        </select></label>
        <label>Supplier invoice reference<input name="invoiceRef" maxLength={80} required /></label>
        <label>Invoice date<input type="date" name="invoiceDate" defaultValue={today} max={today} required /></label>
      </div>
      {lines.map((line, index) => <fieldset className="purchase-line" key={line.key}>
        <legend className="font-semibold px-1">Line {index + 1}</legend>
        <div className="purchase-fields">
          <label>Product<select required value={line.productId} onChange={event => {
            const product = products.find(product => product.id === event.target.value)
            change(line.key, { productId: event.target.value, cost: product?.unitCostPaise == null ? '' : (product.unitCostPaise / 100).toFixed(2) })
          }}>
            <option value="">Choose product</option>
            {products.map(product => <option key={product.id} value={product.id}>{product.name}{product.barcode ? ` · ${product.barcode}` : ''}</option>)}
          </select></label>
          <label>Received units<input type="number" min="1" max="999999" step="1" required value={line.quantity} onChange={event => change(line.key, { quantity: event.target.value })} /></label>
          <label>Unit purchase cost (₹)<input inputMode="decimal" required value={line.cost} onChange={event => change(line.key, { cost: event.target.value })} /></label>
          <label>Batch or lot number<input maxLength={60} required={Boolean(line.expiresOn)} value={line.lot} onChange={event => change(line.key, { lot: event.target.value })} /></label>
          <label>Expiry date (optional)<input type="date" value={line.expiresOn} onChange={event => change(line.key, { expiresOn: event.target.value })} /></label>
        </div>
        {lines.length > 1 && <button type="button" className="secondary mt-2" onClick={() => setLines(current => current.filter(row => row.key !== line.key))}>Remove line {index + 1}</button>}
      </fieldset>)}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="secondary" disabled={lines.length >= 50} onClick={() => setLines(current => [...current, emptyLine()])}>Add line</button>
        <button type="button" className="secondary" onClick={onDone}>Cancel</button>
        <button className="primary">{busy ? 'Saving…' : 'Save purchase'}</button>
      </div>
    </fieldset>
  </form>
}

export function Purchases({ products, today }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [form, setForm] = useState('')
  useEffect(() => {
    const listener = liveQuery(readPurchasing).subscribe({ next: setData, error: failure => setError(failure.message) })
    return () => listener.unsubscribe()
  }, [])
  const suppliers = data?.suppliers ?? []
  const purchases = data?.purchases ?? []
  return <>
    <div className="page-heading">
      <div><h1>Purchases</h1><p className="muted">Suppliers and received stock</p></div>
      <div className="flex flex-wrap gap-2">
        <button className="secondary" onClick={() => setForm('supplier')}>Add supplier</button>
        <button className="primary" disabled={!products.length || !suppliers.length} onClick={() => setForm('purchase')}>Record purchase</button>
      </div>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {data && !form && (!products.length || !suppliers.length) && <p className="notice">Add a product and a supplier before recording a purchase.</p>}
    {form === 'supplier' && <div className="mb-4"><Editor title="Add supplier" submitLabel="Save supplier" save={createSupplier} onDone={() => setForm('')}>
      <label>Supplier name<input name="name" required maxLength={100} autoFocus /></label>
      <label>Phone (optional)<input name="phone" type="tel" maxLength={25} /></label>
      <label>Address (optional)<textarea name="address" maxLength={240} /></label>
      <button className="secondary justify-self-start" type="button" onClick={() => setForm('')}>Cancel</button>
    </Editor></div>}
    {form === 'purchase' && <PurchaseForm products={products} suppliers={suppliers} today={today} onDone={() => setForm('')} />}
    <div className="counter-grid">
      <section className="panel catalog">
        <h2>Recent purchases</h2>
        {!purchases.length && <p className="muted mt-2">No purchases recorded.</p>}
        {purchases.map(purchase => <details key={purchase.id} className="inventory-product">
          <summary>{purchase.supplierName} · {purchase.invoiceRef} · {money(purchase.totalPaise)}</summary>
          <p className="muted text-sm">{purchase.invoiceDate}</p>
          <ul className="mt-2 text-sm">
            {purchase.lines.map(line => <li key={line.batchId}>{line.quantity} × {line.name} · {money(line.unitCostPaise)} each
              {line.lot ? ` · Batch ${line.lot}` : ''}{line.expiresOn ? ` · Expires ${line.expiresOn}` : ''}</li>)}
          </ul>
        </details>)}
      </section>
      <section className="panel catalog">
        <h2>Suppliers</h2>
        {!suppliers.length && <p className="muted mt-2">No suppliers saved.</p>}
        {suppliers.map(supplier => <div className="inventory-product" key={supplier.id}>
          <h3 className="font-bold">{supplier.name}</h3>
          {supplier.phone && <p className="text-sm">{supplier.phone}</p>}
          {supplier.address && <p className="text-sm">{supplier.address}</p>}
        </div>)}
      </section>
    </div>
  </>
}
