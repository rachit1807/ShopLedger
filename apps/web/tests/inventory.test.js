import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allocateSale, expiryAlert, indiaDate, inventoryProjection, sellableUnits, validDate } from '../src/inventory.js'

const today = '2026-12-05'
const id = 'notebook'
const batch = (id, expiresOn, unitCostPaise = 900) => ({ id, productId: 'notebook', expiresOn, unitCostPaise })
const movement = (batchId, delta) => ({ productId: id, batchId, delta })

test('allocation consumes soonest expiry first and can span multiple batches', () => {
  const batches = [batch('later', '2027-01-01', 600), batch('sooner', '2026-12-08', 700), batch('expired', '2026-12-04')]
  const movements = [movement('later', 4), movement('sooner', 3), movement('expired', 10), movement('sooner', -1), movement(undefined, 3)]
  const stock = inventoryProjection(movements, batches, today).get(id)
  assert.equal(sellableUnits(stock), 9)
  assert.deepEqual(allocateSale(stock, 7), [
    { batchId: 'sooner', quantity: 2, unitCostPaise: 700 },
    { batchId: 'later', quantity: 4, unitCostPaise: 600 },
    { batchId: null, quantity: 1, unitCostPaise: null },
  ])
  assert.equal(allocateSale(stock, 10), null)
})

test('unknown batches cannot sell while older unbatched movements still count', () => {
  const stock = inventoryProjection([movement('missing', 10), movement(undefined, 4), movement(null, -2)], [], today).get(id)
  assert.equal(sellableUnits(stock), 2)
  assert.deepEqual(allocateSale(stock, 2), [{ batchId: null, quantity: 2, unitCostPaise: null }])
})

test('batch safety uses Indian calendar days and the 30-day window includes its endpoints', () => {
  assert.equal(indiaDate('2026-12-04T18:30:00Z'), today)
  assert.equal(expiryAlert('2026-12-04', today), 'Expired')
  assert.equal(expiryAlert(today, today), 'Expires today')
  assert.equal(expiryAlert('2027-01-04', today), 'Expiring soon')
  assert.equal(expiryAlert('2027-01-05', today), null)
  assert.equal(validDate('2026-02-29'), false)
  assert.equal(validDate('2028-02-29'), true)
  const stock = inventoryProjection([movement('today', 1)], [batch('today', today)], today).get(id)
  assert.equal(sellableUnits(stock), 1)
})
