import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  calculateBill, cleanCustomer, financialYear, invoiceWhatsApp, makeInvoiceNumber,
  maxUnitPrice, maxQuantity, newPrefix, toPaise,
} from '../src/billing.js'

const line = (id, unitPricePaise, quantity = 1, gstBps = 1800) =>
  ({ productId: id, unitPricePaise, quantity, gstBps })
const shop = { name: 'North Market Store', gstin: '09ABCDE1234F1Z5' }

test('parses paise without decimal rounding and rejects invalid amounts', () => {
  for (const [raw, expected] of [['0', 0], ['12.01', 1201], ['8.1', 810], ['0.29', 29]]) {
    assert.equal(toPaise(raw), expected)
  }
  for (const raw of ['-1', '1e2', 'Infinity', '12.011', '']) assert.throws(() => toPaise(raw))
})

test('applies a proportional discount before tax and reconciles GST and bill totals', () => {
  const bill = calculateBill([line('A', 10_000, 2, 1800), line('B', 5_000, 1, 500)], 1000, true)
  assert.deepEqual(bill.items.map(item => [item.discountPaise, item.cgstPaise, item.sgstPaise]), [
    [800, 1728, 1728], [200, 120, 120],
  ])
  assert.equal(bill.totalPaise, 27_696)
  assert.equal(bill.totalPaise, bill.taxablePaise + bill.cgstPaise + bill.sgstPaise)
})

test('large values and awkward discount splits use exact integers', () => {
  const bill = calculateBill([line('A', maxUnitPrice, maxQuantity, 9999), line('B', 3)], 1, true)
  assert.equal(bill.items.reduce((sum, item) => sum + item.discountPaise, 0), 1)
  const tax = (BigInt(maxUnitPrice) * BigInt(maxQuantity) * 9999n + 10000n) / 20000n
  assert.equal(bill.items[0].cgstPaise, Number(tax))
  assert.equal(bill.items[0].sgstPaise, Number(tax))
})

test('receipts charge no tax and invalid carts are rejected', () => {
  assert.equal(calculateBill([line('A', 200)], 100, false).totalPaise, 100)
  assert.equal(calculateBill([], 0, false).totalPaise, 0)
  assert.throws(() => calculateBill([line('A', 200)], 201, false))
  assert.throws(() => calculateBill([line('A', 200), line('A', 300)], 0, true))
  assert.throws(() => calculateBill([line('A', 200, 0.2)], 0, true))
})

test('invoice numbers start the fiscal year at midnight in India', () => {
  assert.equal(financialYear('2026-03-31T18:29:59Z'), '2526')
  assert.equal(financialYear('2026-03-31T18:30:00Z'), '2627')
  assert.equal(makeInvoiceNumber('A20H6Y', '2627', 1), 'A20H6Y2627000001')
  assert.throws(() => makeInvoiceNumber('A20H6Y', '2627', 1_000_000))
  for (let index = 0; index < 200; index += 1) assert.match(newPrefix(), /^[A-Z0-9]{6}$/)
})

test('credit requires an identified customer and WhatsApp normalizes the country code', () => {
  assert.throws(() => cleanCustomer({}, 'credit', shop))
  assert.throws(() => cleanCustomer({ name: 'Buyer', address: 'Other state', gstin: '07ABCDE1234F1Z5' }, 'cash', shop))
  const customer = cleanCustomer({ name: 'Buyer', phone: '+91 98765 43210' }, 'credit', shop)
  assert.equal(customer.phone, '9876543210')
  const url = new URL(invoiceWhatsApp({
    shop, customer, invoiceNumber: 'A20H6Y2627000001', paymentMode: 'credit', totalPaise: 2100,
  }))
  assert.equal(url.pathname, '/919876543210')
  assert.match(url.searchParams.get('text'), /A20H6Y2627000001/)
})
