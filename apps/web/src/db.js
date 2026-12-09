import Dexie from 'dexie'
import {
  calculateBill, cleanCustomer, financialYear, makeInvoiceNumber, maxQuantity,
  maxUnitPrice, newPrefix, tenderModes, validGstin,
} from './billing.js'
import { allocateSale, indiaDate, inventoryProjection, maxReceiptQuantity, sellableUnits, validDate } from './inventory.js'

export const db = new Dexie('shopledger')
db.version(1).stores({
  settings: 'key',
  products: 'id, &barcode, name',
  bills: 'id, &invoiceNumber, issuedAt',
  stockMovements: 'id, productId, referenceId, createdAt',
  outbox: '++order, &id, status, nextAttemptAt',
})

db.version(2).stores({
  products: 'id, &barcode, name, categoryId',
  categories: 'id, &nameKey, name',
  suppliers: 'id, name',
  purchases: 'id, supplierId, createdAt, &[supplierId+invoiceKey]',
  batches: 'id, productId, expiresOn',
  stockMovements: 'id, productId, referenceId, createdAt, batchId',
})

db.version(3).stores({
  customers: 'id, &phone, name',
  ledgerEntries: 'id, customerId, referenceId, createdAt',
  conflicts: 'id, operationId, status, createdAt',
})

const timestamp = () => new Date().toISOString()

function enqueue(kind, payload, createdAt) {
  return db.outbox.add({
    id: crypto.randomUUID(), kind, payload, status: 'pending', attempts: 0,
    nextAttemptAt: createdAt, createdAt,
  })
}

export async function initialiseDevice() {
  await db.transaction('rw', db.settings, async () => {
    if (!await db.settings.get('device')) {
      await db.settings.add({ key: 'device', id: crypto.randomUUID(), prefix: newPrefix() })
    }
  })
}

export async function saveShop(input) {
  const name = String(input.name ?? '').trim()
  const address = String(input.address ?? '').trim()
  const gstin = String(input.gstin ?? '').trim().toUpperCase()
  if (!name || name.length > 100 || !address || address.length > 240) {
    throw new Error('Enter a shop name and address.')
  }
  if (gstin && !validGstin(gstin)) throw new Error('Check the GSTIN format.')
  const shop = { key: 'shop', name, address, gstin }
  await db.transaction('rw', db.settings, db.outbox, async () => {
    await db.settings.put(shop)
    await enqueue('shop.profile', { shop }, timestamp())
  })
}

export async function readCounter(today = indiaDate()) {
  return db.transaction('r', db.tables, async () => {
    const [device, shop, session, products, movements, bills, outboxCount, syncIssues, categories, batches] = await Promise.all([
      db.settings.get('device'), db.settings.get('shop'), db.settings.get('session'),
      db.products.orderBy('name').toArray(),
      db.stockMovements.toArray(), db.bills.orderBy('issuedAt').reverse().limit(100).toArray(),
      db.outbox.where('status').anyOf('pending', 'failed').count(), db.outbox.where('status').anyOf('failed', 'conflict', 'rejected').count(),
      db.categories.orderBy('name').toArray(),
      db.batches.toArray(),
    ])
    const stock = inventoryProjection(movements, batches, today)
    return {
      device, shop, session, bills, outboxCount, syncIssues, categories,
      products: products.map(product => {
        const buckets = stock.get(product.id)
        const stockLayers = [...(buckets?.values() ?? [])]
        return { ...product, stock: sellableUnits(buckets), stockLayers }
      }),
    }
  })
}

export async function saveSession(session) {
  await db.settings.put({ key: 'session', ...session })
}

export async function clearSession() {
  await db.settings.delete('session')
}

export async function readSession() {
  return db.settings.get('session')
}

function cleanPhone(raw, required = false) {
  let phone = String(raw ?? '').trim().replace(/[\s()-]/g, '').replace(/^\+91/, '')
  if (phone.length === 12 && phone.startsWith('91')) phone = phone.slice(2)
  if ((required || phone) && !/^[6-9]\d{9}$/.test(phone)) throw new Error('Enter a valid Indian mobile number.')
  return phone
}

export async function saveCustomer(input) {
  const name = requiredText(input.name, 'a customer name', 100)
  const phone = cleanPhone(input.phone, true)
  const address = String(input.address ?? '').trim()
  const gstin = String(input.gstin ?? '').trim().toUpperCase()
  if (address.length > 240 || (gstin && !validGstin(gstin))) throw new Error('Check the customer address and GSTIN.')
  const createdAt = timestamp()
  return db.transaction('rw', db.customers, db.outbox, async () => {
    const existing = input.id ? await db.customers.get(input.id) : null
    const duplicate = await db.customers.where('phone').equals(phone).first()
    if (duplicate && duplicate.id !== input.id) throw new Error('A customer with this mobile number already exists.')
    if (input.id && (!existing || existing.version !== input.version)) throw new Error('This customer changed. Open it again.')
    const customer = { id: input.id ?? crypto.randomUUID(), name, phone, address, gstin,
      version: (existing?.version ?? 0) + 1, createdAt: existing?.createdAt ?? createdAt }
    await db.customers.put(customer)
    await enqueue(existing ? 'customer.update' : 'customer.create', { customer, expectedVersion: existing?.version ?? null }, createdAt)
    return customer
  })
}

export async function readCustomers() {
  return db.transaction('r', db.customers, db.ledgerEntries, async () => {
    const [customers, entries] = await Promise.all([db.customers.orderBy('name').toArray(), db.ledgerEntries.orderBy('createdAt').reverse().toArray()])
    const balances = new Map()
    for (const entry of entries) balances.set(entry.customerId, (balances.get(entry.customerId) ?? 0) + entry.deltaPaise)
    return customers.map(customer => ({ ...customer, balancePaise: balances.get(customer.id) ?? 0,
      entries: entries.filter(entry => entry.customerId === customer.id) }))
  })
}

export async function recordCustomerPayment({ customerId, amountPaise, note = '' }) {
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 1) throw new Error('Enter a payment greater than zero.')
  const createdAt = timestamp()
  return db.transaction('rw', db.customers, db.ledgerEntries, db.outbox, async () => {
    if (!await db.customers.get(customerId)) throw new Error('Choose a saved customer.')
    const entries = await db.ledgerEntries.where('customerId').equals(customerId).toArray()
    const balance = entries.reduce((sum, entry) => sum + entry.deltaPaise, 0)
    if (amountPaise > balance) throw new Error('Payment cannot exceed the outstanding balance.')
    const id = crypto.randomUUID()
    const entry = { id, customerId, kind: 'payment', deltaPaise: -amountPaise, referenceId: id,
      note: String(note).trim().slice(0, 160), createdAt }
    await db.ledgerEntries.add(entry)
    await enqueue('ledger.entry', { entry }, createdAt)
    return entry
  })
}

export async function readReportData() {
  return db.transaction('r', db.bills, db.products, db.stockMovements, db.batches, async () => {
    const [bills, products, movements, batches] = await Promise.all([
      db.bills.toArray(), db.products.toArray(), db.stockMovements.toArray(), db.batches.toArray(),
    ])
    return { bills, products, movements, batches }
  })
}

function requiredText(value, label, max) {
  const text = String(value ?? '').trim()
  if (!text || text.length > max) throw new Error(`Enter ${label} (up to ${max} characters).`)
  return text
}

export async function addProduct(input) {
  return saveProduct(input)
}

export async function saveProduct(input) {
  const name = requiredText(input.name, 'a product name', 100)
  const barcode = String(input.barcode ?? '').trim()
  const hsn = String(input.hsn ?? '').trim()
  const { id, categoryId, unitPricePaise, gstBps, openingQuantity = 0, lowStock = 5, unitCostPaise = null } = input
  if (barcode.length > 48 || (hsn && !/^\d{4,8}$/.test(hsn))) {
    throw new Error('Check the barcode and HSN code.')
  }
  if (![openingQuantity, lowStock].every(value => Number.isInteger(value) && value >= 0 && value <= maxReceiptQuantity)) {
    throw new Error('Stock quantities must be whole numbers from 0 to 999,999.')
  }
  if (!Number.isInteger(unitPricePaise) || unitPricePaise < 1 || unitPricePaise > maxUnitPrice
    || !Number.isInteger(gstBps) || gstBps < 0 || gstBps > 10_000
    || (unitCostPaise !== null && (!Number.isInteger(unitCostPaise) || unitCostPaise < 0 || unitCostPaise > maxUnitPrice))) {
    throw new Error('Check the item prices and GST rate.')
  }
  const createdAt = timestamp()
  return db.transaction('rw', db.settings, db.products, db.categories, db.stockMovements, db.outbox, async () => {
    if (!await db.settings.get('shop')) throw new Error('Set up your shop first.')
    const existing = id ? await db.products.get(id) : null
    if (id && (!existing || (existing.version ?? 0) !== input.version)) {
      throw new Error('This product changed in another window. Open it again before editing.')
    }
    if (categoryId && !await db.categories.get(categoryId)) throw new Error('Choose a saved category.')
    const match = barcode && await db.products.where('barcode').equals(barcode).first()
    if (match && match.id !== id) throw new Error('This barcode is already assigned.')
    const product = {
      id: id ?? crypto.randomUUID(), name, hsn, unitPricePaise, unitCostPaise, gstBps, lowStock,
      categoryId: categoryId || null, unit: existing?.unit ?? 'NOS',
      createdAt: existing?.createdAt ?? createdAt, version: (existing?.version ?? 0) + 1,
    }
    if (barcode) product.barcode = barcode
    await db.products.put(product)
    const movements = []
    if (!existing && openingQuantity > 0) {
      movements.push({
        id: crypto.randomUUID(), productId: product.id, kind: 'adjustment', batchId: null,
        delta: openingQuantity, referenceId: product.id, reason: 'opening stock', createdAt,
      })
      await db.stockMovements.bulkAdd(movements)
    }
    await enqueue(existing ? 'product.update' : 'product.create', {
      product, movements, expectedVersion: existing ? input.version : null,
    }, createdAt)
    return product
  })
}

export async function createCategory(input) {
  const name = requiredText(input.name, 'a category name', 70)
  const category = { id: crypto.randomUUID(), name, nameKey: name.toLowerCase(), createdAt: timestamp() }
  await db.transaction('rw', db.categories, db.outbox, async () => {
    if (await db.categories.where('nameKey').equals(category.nameKey).first()) throw new Error('This category already exists.')
    await db.categories.add(category)
    await enqueue('category.create', { category }, category.createdAt)
  })
  return category
}

export async function createSupplier(input) {
  const name = requiredText(input.name, 'a supplier name', 100)
  const phone = String(input.phone ?? '').trim()
  const address = String(input.address ?? '').trim()
  if ((phone && !/^\+?[0-9 ()-]{7,24}$/.test(phone)) || address.length > 240) {
    throw new Error('Check the supplier phone number and address.')
  }
  const supplier = { id: crypto.randomUUID(), name, phone, address, createdAt: timestamp() }
  await db.transaction('rw', db.suppliers, db.outbox, async () => {
    await db.suppliers.add(supplier)
    await enqueue('supplier.create', { supplier }, supplier.createdAt)
  })
  return supplier
}

export async function readPurchasing() {
  return db.transaction('r', db.suppliers, db.purchases, async () => {
    const [suppliers, purchases] = await Promise.all([
      db.suppliers.orderBy('name').toArray(), db.purchases.orderBy('createdAt').reverse().limit(100).toArray(),
    ])
    return { suppliers, purchases }
  })
}

export async function recordPurchase(input) {
  const { id, supplierId, invoiceDate } = input
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new Error('A valid purchase ID is required.')
  const invoiceRef = requiredText(input.invoiceRef, 'a supplier invoice reference', 80)
  const invoiceKey = invoiceRef.toLowerCase()
  const createdAt = timestamp()
  if (!validDate(invoiceDate) || invoiceDate > indiaDate(createdAt)) throw new Error('Choose a valid invoice date through today.')
  if (!Array.isArray(input.lines) || !input.lines.length || input.lines.length > 50) {
    throw new Error('A purchase must contain 1 to 50 lines.')
  }
  const lines = input.lines.map(line => {
    const lot = String(line.lot ?? '').trim()
    const expiresOn = String(line.expiresOn ?? '')
    if (lot.length > 60 || (expiresOn && (!validDate(expiresOn) || !lot))) {
      throw new Error('Enter a valid expiry date and lot number for expiring items.')
    }
    const { productId, quantity, unitCostPaise } = line
    if (typeof productId !== 'string' || !productId || !Number.isInteger(quantity) || quantity < 1
      || quantity > maxReceiptQuantity || !Number.isInteger(unitCostPaise) || unitCostPaise < 0 || unitCostPaise > maxUnitPrice) {
      throw new Error('Choose a product and enter a valid quantity and cost for each line.')
    }
    return { productId, quantity, unitCostPaise, lot, expiresOn }
  })
  return db.transaction('rw', db.products, db.suppliers, db.purchases, db.batches, db.stockMovements, db.outbox, async () => {
    const prior = await db.purchases.get(id)
    if (prior) return prior
    const supplier = await db.suppliers.get(supplierId)
    if (!supplier) throw new Error('Choose a saved supplier.')
    if (await db.purchases.where('[supplierId+invoiceKey]').equals([supplierId, invoiceKey]).first()) {
      throw new Error('This supplier invoice reference is already recorded.')
    }
    const products = await db.products.bulkGet(lines.map(line => line.productId))
    if (products.some(product => !product)) throw new Error('A selected product is unavailable.')
    const batches = lines.map(line => ({
      id: crypto.randomUUID(), productId: line.productId, lot: line.lot, expiresOn: line.expiresOn || null,
      unitCostPaise: line.unitCostPaise, purchaseId: id, createdAt,
    }))
    const movements = batches.map((batch, index) => ({
      id: crypto.randomUUID(), productId: batch.productId, batchId: batch.id, referenceId: id,
      delta: lines[index].quantity, kind: 'purchase', createdAt,
    }))
    const purchase = {
      id, supplierId, supplierName: supplier.name, invoiceRef, invoiceKey, invoiceDate, createdAt,
      lines: lines.map((line, index) => ({ ...line, name: products[index].name, batchId: batches[index].id })),
      totalPaise: lines.reduce((sum, line) => sum + line.quantity * line.unitCostPaise, 0),
    }
    await db.purchases.add(purchase)
    await db.batches.bulkAdd(batches)
    await db.stockMovements.bulkAdd(movements)
    await enqueue('purchase.record', { purchase, batches, movements }, createdAt)
    return purchase
  })
}

export async function adjustInventory({ productId, batchId = null, delta, reason: rawReason }) {
  const reason = requiredText(rawReason, 'an adjustment reason', 160)
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > maxReceiptQuantity) {
    throw new Error('Enter a nonzero whole-number stock change between −999,999 and 999,999.')
  }
  const createdAt = timestamp()
  return db.transaction('rw', db.products, db.batches, db.stockMovements, db.outbox, async () => {
    const product = await db.products.get(productId)
    const batch = batchId ? await db.batches.get(batchId) : null
    if (!product || (batchId && batch?.productId !== productId)) throw new Error('Choose a batch for this product.')
    if (delta < 0) {
      const rows = await db.stockMovements.where('productId').equals(productId).toArray()
      const quantity = rows.filter(row => (row.batchId ?? null) === batchId).reduce((sum, row) => sum + row.delta, 0)
      if (quantity + delta < 0) throw new Error('This adjustment exceeds the stock in the selected batch.')
    }
    const id = crypto.randomUUID()
    const movement = { id, productId, batchId, delta, kind: 'adjustment', reason, referenceId: id, createdAt }
    await db.stockMovements.add(movement)
    await enqueue('stock.adjust', { movement }, createdAt)
    return movement
  })
}

export async function saveBill({ id, cart, discountPaise, paymentMode, customer }) {
  return db.transaction('rw', db.tables, async () => {
    const previous = await db.bills.get(id)
    if (previous) return previous
    if (!cart.length || cart.length > 100 || !tenderModes.includes(paymentMode)) {
      throw new Error('Add 1 to 100 distinct items and select a payment method.')
    }
    const [shop, device] = await Promise.all([db.settings.get('shop'), db.settings.get('device')])
    if (!shop || !device) throw new Error('Set up your shop before billing.')
    const buyer = cleanCustomer(customer, paymentMode, shop)
    let customerRecord = null
    if (buyer.phone) {
      customerRecord = await db.customers.where('phone').equals(buyer.phone).first()
      if (!customerRecord) {
        customerRecord = { id: crypto.randomUUID(), ...buyer, version: 1, createdAt: timestamp() }
        await db.customers.add(customerRecord)
      }
    }
    const ids = cart.map(line => line.productId)
    const [products, moves, batches] = await Promise.all([
      db.products.bulkGet(ids), db.stockMovements.where('productId').anyOf(ids).toArray(),
      db.batches.where('productId').anyOf(ids).toArray(),
    ])
    const issuedAt = timestamp()
    const available = inventoryProjection(moves, batches, indiaDate(issuedAt))
    const allocations = new Map()
    const lines = cart.map(({ productId, quantity }, index) => {
      const product = products[index]
      if (!product || !Number.isInteger(quantity) || quantity < 1 || quantity > maxQuantity
        || quantity > sellableUnits(available.get(productId))) {
        throw new Error(`Check available stock for ${product?.name ?? 'this product'}.`)
      }
      if (shop.gstin && !product.hsn) throw new Error(`Enter an HSN code for ${product.name} before GST billing.`)
      const allocation = allocateSale(available.get(productId), quantity)
      if (!allocation) throw new Error(`Check available stock for ${product.name}.`)
      allocations.set(productId, allocation)
      const { name, hsn, gstBps, unit, unitPricePaise } = product
      return { productId, quantity, name, hsn, gstBps, unit, unitPricePaise }
    })
    if (shop.gstin && lines.some(line => line.gstBps === 0)) {
      throw new Error('This phase supports GST tax invoices for taxable items only.')
    }
    const amounts = calculateBill(lines, discountPaise, Boolean(shop.gstin))
    if (shop.gstin && amounts.taxablePaise >= 5_000_000 && (!buyer.name || !buyer.address)) {
      throw new Error('Enter the customer name and local address for this invoice value.')
    }
    if (paymentMode === 'credit' && amounts.totalPaise === 0) {
      throw new Error('Select Cash or UPI for a zero-value bill.')
    }
    const year = financialYear(issuedAt)
    const counterKey = `sequence:${year}`
    const sequence = ((await db.settings.get(counterKey))?.value ?? 0) + 1
    const invoiceNumber = makeInvoiceNumber(device.prefix, year, sequence)
    const bill = {
      id, deviceId: device.id, invoiceNumber, issuedAt, paymentMode,
      customerId: customerRecord?.id ?? null, customer: buyer, shop: { name: shop.name, address: shop.address, gstin: shop.gstin },
      ...amounts,
    }
    const movements = lines.flatMap(line => allocations.get(line.productId).map(allocation => ({
      id: crypto.randomUUID(), productId: line.productId, batchId: allocation.batchId,
      unitCostPaise: allocation.unitCostPaise, delta: -allocation.quantity,
      kind: 'sale', referenceId: id, createdAt: issuedAt,
    })))
    await db.settings.put({ key: counterKey, value: sequence })
    await db.bills.add(bill)
    await db.stockMovements.bulkAdd(movements)
    let ledgerEntry = null
    if (paymentMode === 'credit') {
      ledgerEntry = { id: crypto.randomUUID(), customerId: customerRecord.id, kind: 'credit_sale',
        deltaPaise: bill.totalPaise, referenceId: bill.id, note: `Invoice ${bill.invoiceNumber}`, createdAt: issuedAt }
      await db.ledgerEntries.add(ledgerEntry)
    }
    await enqueue('bill.issue', { bill, movements, ledgerEntry, customer: customerRecord }, issuedAt)
    return bill
  })
}
