import { useState } from 'react'
import { saveProduct, saveShop } from './db.js'
import { toPaise } from './billing.js'

export function Editor({ title, submitLabel, save, onDone, children }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await save(Object.fromEntries(new FormData(event.currentTarget)))
      onDone()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="panel editor" onSubmit={submit}>
      <h2>{title}</h2>
      {children}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
    </form>
  )
}

export function ShopForm({ shop, onDone }) {
  return (
    <Editor key={shop?.name} title="Shop details" submitLabel="Save shop details" save={saveShop} onDone={onDone}>
      <label>Shop name<input name="name" required defaultValue={shop?.name} maxLength={100} autoFocus /></label>
      <label>Shop address<textarea name="address" required defaultValue={shop?.address} maxLength={240} /></label>
      <label>GSTIN (optional)<input name="gstin" defaultValue={shop?.gstin} maxLength={15} autoCapitalize="characters" /></label>
      <p className="muted">Leave GSTIN blank to issue sales receipts. GST billing in this phase covers taxable goods sold within your state.</p>
    </Editor>
  )
}

const decimal = value => value == null ? '' : (value / 100).toFixed(2)

export function ProductForm({ shop, onDone, categories, product, onCancel }) {
  return (
    <Editor title={product ? 'Edit product' : 'Add product'} submitLabel="Save product" onDone={onDone} save={values => saveProduct({
      ...values, id: product?.id, version: product?.version ?? 0,
      unitPricePaise: toPaise(values.price, 'Selling price'),
      unitCostPaise: values.cost.trim() ? toPaise(values.cost, 'Purchase price') : null,
      gstBps: toPaise(values.gstRate, 'GST rate'), openingQuantity: Number(values.openingQuantity ?? 0),
      lowStock: Number(values.lowStock),
    })}>
      <label>Product name<input name="name" required defaultValue={product?.name} maxLength={100} autoFocus /></label>
      <div className="form-grid">
        <label>Barcode (optional)<input name="barcode" maxLength={48} defaultValue={product?.barcode} /></label>
        <label>HSN{shop.gstin ? '' : ' (optional)'}<input name="hsn" defaultValue={product?.hsn} inputMode="numeric" maxLength={8} pattern="[0-9]{4,8}" required={Boolean(shop.gstin)} /></label>
        <label>Category<select name="categoryId" defaultValue={product?.categoryId ?? ''}>
          <option value="">Uncategorized</option>
          {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select></label>
        <label>Selling price before tax (₹)<input name="price" required inputMode="decimal" defaultValue={decimal(product?.unitPricePaise)} /></label>
        <label>Default purchase price (₹)<input name="cost" inputMode="decimal" defaultValue={decimal(product?.unitCostPaise)} /></label>
        <label>GST rate (%)<input name="gstRate" required defaultValue={product ? decimal(product.gstBps) : shop.gstin ? '' : '0'} inputMode="decimal" /></label>
        <label>Low-stock threshold (units)<input name="lowStock" type="number" min="0" max="999999" step="1" required defaultValue={product?.lowStock ?? 5} /></label>
        {!product && <label>Opening stock (units)<input name="openingQuantity" type="number" min="0" max="999999" step="1" required defaultValue="0" /></label>}
      </div>
      <button type="button" className="secondary justify-self-start" onClick={onCancel}>Cancel</button>
    </Editor>
  )
}
