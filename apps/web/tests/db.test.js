import 'fake-indexeddb/auto'
import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { indiaDate } from '../src/inventory.js'
import { addProduct, adjustInventory, createSupplier, db, initialiseDevice, readCounter, recordPurchase, saveBill, saveShop } from '../src/db.js'

let product

beforeEach(async () => {
  await db.delete()
  await db.open()
  await initialiseDevice()
  await saveShop({ name: 'Example Shop', address: 'Lucknow, Uttar Pradesh', gstin: '09ABCDE1234F1Z5' })
  product = await addProduct({
    name: 'Notebook', barcode: '1234567890128', hsn: '4820',
    unitPricePaise: 10_000, gstBps: 1800, openingQuantity: 3,
  })
})

after(() => db.delete())

function order(quantity = 1, customer = {}, paymentMode = 'cash') {
  return {
    id: crypto.randomUUID(),
    cart: [{ productId: product.id, quantity }],
    discountPaise: 0, customer, paymentMode,
  }
}

test('retry returns the original invoice without another debit or outbox entry', async () => {
  const payload = order(2)
  const bill = await saveBill(payload)
  assert.deepEqual(await saveBill(payload), bill)
  const state = await readCounter()
  assert.equal(state.bills.length, 1)
  assert.equal(state.products[0].stock, 1)
  assert.equal(state.outboxCount, 3)
  assert.equal((await db.stockMovements.where('referenceId').equals(bill.id).toArray()).length, 1)
  assert.equal(bill.totalPaise, 23_600)
})

test('concurrent sales cannot both debit the same local stock', async () => {
  const outcomes = await Promise.allSettled([saveBill(order(2)), saveBill(order(2))])
  assert.deepEqual(outcomes.map(result => result.status).sort(), ['fulfilled', 'rejected'])
  const state = await readCounter()
  assert.equal(state.bills.length, 1)
  assert.equal(state.products[0].stock, 1)
  assert.equal(state.outboxCount, 3)
})

test('validation failure leaves no partial bill, movement or invoice sequence gap', async () => {
  await assert.rejects(saveBill(order(4)), /stock/)
  await assert.rejects(saveBill(order(1, {}, 'credit')), /customer/)
  const state = await readCounter()
  assert.equal(state.bills.length, 0)
  assert.equal(state.products[0].stock, 3)
  assert.equal(state.outboxCount, 2)
  const first = await saveBill(order())
  const second = await saveBill(order())
  assert.match(first.invoiceNumber, /000001$/)
  assert.match(second.invoiceNumber, /000002$/)
})

test('purchase retry is idempotent and same-supplier duplicate invoice is blocked', async () => {
  const supplier = await createSupplier({ name: 'Paper distributor' })
  const payload = {
    id: crypto.randomUUID(), supplierId: supplier.id, invoiceRef: 'S-001', invoiceDate: indiaDate(),
    lines: [{ productId: product.id, quantity: 5, unitCostPaise: 6000, lot: 'LOT-1' }],
  }
  const purchase = await recordPurchase(payload)
  assert.deepEqual(await recordPurchase(payload), purchase)
  await assert.rejects(recordPurchase({ ...payload, id: crypto.randomUUID(), invoiceRef: 's-001' }), /already recorded/)
  assert.equal(await db.purchases.count(), 1)
  assert.equal(await db.batches.count(), 1)
  assert.equal((await readCounter()).products[0].stock, 8)
  const pending = await db.outbox.toArray()
  assert.equal(pending.filter(operation => operation.kind === 'purchase.record').length, 1)
})

test('purchase batch and its stock entry are used together at checkout', async () => {
  const supplier = await createSupplier({ name: 'Paper distributor' })
  const purchase = await recordPurchase({
    id: crypto.randomUUID(), supplierId: supplier.id, invoiceRef: 'S-002', invoiceDate: indiaDate(),
    lines: [
      { productId: product.id, quantity: 2, unitCostPaise: 6000, lot: 'LOT-2', expiresOn: indiaDate() },
      { productId: product.id, quantity: 4, unitCostPaise: 6500, lot: 'OLD', expiresOn: '2020-01-01' },
    ],
  })
  assert.equal((await readCounter()).products[0].stock, 5)
  const bill = await saveBill(order(3))
  const movements = await db.stockMovements.where('referenceId').equals(bill.id).toArray()
  assert.equal(movements.find(row => row.batchId === purchase.lines[0].batchId).delta, -2)
  assert.equal(movements.find(row => row.batchId === null).delta, -1)
  assert.equal((await readCounter()).products[0].stock, 2)
  await assert.rejects(adjustInventory({
    productId: product.id, batchId: purchase.lines[1].batchId, delta: -5, reason: 'Disposal',
  }), /exceeds/)
  await adjustInventory({
    productId: product.id, batchId: purchase.lines[1].batchId, delta: -4, reason: 'Disposal',
  })
  assert.equal((await readCounter()).products[0].stock, 2)
})
