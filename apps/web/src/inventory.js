export const maxReceiptQuantity = 999_999

const shopDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function indiaDate(value = new Date()) {
  const { year, month, day } = Object.fromEntries(shopDate.formatToParts(new Date(value)).map(part => [part.type, part.value]))
  return `${year}-${month}-${day}`
}

export function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function inventoryProjection(movements, batches, today) {
  const batchById = new Map(batches.map(batch => [batch.id, batch]))
  const products = new Map()
  for (const movement of movements) {
    const { productId, batchId = null, delta } = movement
    if (!products.has(productId)) products.set(productId, new Map())
    const buckets = products.get(productId)
    if (!buckets.has(batchId)) {
      const batch = batchById.get(batchId)
      buckets.set(batchId, {
        batchId, quantity: 0, expiresOn: batch?.expiresOn ?? '', lot: batch?.lot ?? '',
        unitCostPaise: batch?.unitCostPaise ?? null, createdAt: batch?.createdAt ?? '',
        sellable: batchId === null || (batch?.productId === productId && (!batch.expiresOn || batch.expiresOn >= today)),
      })
    }
    buckets.get(batchId).quantity += delta
  }
  return products
}

export function sellableUnits(buckets) {
  if (!buckets) return 0
  return Math.max(0, [...buckets.values()].reduce((sum, bucket) => sum + (bucket.sellable ? bucket.quantity : 0), 0))
}

export function allocateSale(buckets, quantity) {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > sellableUnits(buckets)) return null
  const candidates = [...buckets.values()].filter(bucket => bucket.sellable && bucket.quantity > 0)
    .sort((a, b) => (a.expiresOn || '9999').localeCompare(b.expiresOn || '9999')
      || a.createdAt.localeCompare(b.createdAt) || (a.batchId ?? '').localeCompare(b.batchId ?? ''))
  let remaining = quantity
  const allocation = []
  for (const bucket of candidates) {
    const units = Math.min(remaining, bucket.quantity)
    allocation.push({ batchId: bucket.batchId, quantity: units, unitCostPaise: bucket.unitCostPaise })
    remaining -= units
    if (!remaining) return allocation
  }
  return null
}

export function expiryAlert(expiresOn, today) {
  if (!expiresOn) return null
  const difference = (Date.parse(expiresOn) - Date.parse(today)) / 86_400_000
  if (difference < 0) return 'Expired'
  if (difference <= 30) return difference === 0 ? 'Expires today' : 'Expiring soon'
  return null
}
