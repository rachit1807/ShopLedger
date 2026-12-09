const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
const accountingDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit',
})

export const money = paise => rupees.format(paise / 100)
export const payments = { cash: 'Cash', upi: 'UPI', credit: 'Credit' }
export const tenderModes = Object.keys(payments)
export const maxUnitPrice = 99_999_999
export const maxQuantity = 9_999

export function toPaise(raw, label = 'Amount') {
  const value = String(raw).trim()
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(value)) {
    throw new Error(`${label} must be a rupee amount with up to two decimal places.`)
  }
  const [whole, fraction = ''] = value.split('.')
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
}

export function financialYear(timestamp) {
  const parts = accountingDate.formatToParts(new Date(timestamp))
  const year = Number(parts.find(part => part.type === 'year').value)
  const month = Number(parts.find(part => part.type === 'month').value)
  const start = month < 4 ? year - 1 : year
  return String(start).slice(-2) + String(start + 1).slice(-2)
}

export function makeInvoiceNumber(prefix, year, sequence) {
  if (!/^[A-Z0-9]{6}$/.test(prefix) || !/^\d{4}$/.test(year)
    || !Number.isInteger(sequence) || sequence < 1 || sequence > 999_999) {
    throw new Error('This invoice series cannot issue another invoice.')
  }
  return prefix + year + String(sequence).padStart(6, '0')
}

export function newPrefix() {
  const alphabet = '0123456789ABCDEFGHJKLMNPQRTUVWXY'
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => alphabet[byte & 31]).join('')
}

export function cleanCustomer(customer, paymentMode, shop) {
  const name = String(customer.name ?? '').trim()
  const rawPhone = String(customer.phone ?? '').trim()
  let phone = rawPhone.replace(/[\s()-]/g, '').replace(/^\+91/, '')
  if (phone.length === 12 && phone.startsWith('91')) phone = phone.slice(2)
  const address = String(customer.address ?? '').trim()
  const gstin = String(customer.gstin ?? '').trim().toUpperCase()
  if (name.length > 100 || address.length > 240) throw new Error('Customer details are too long.')
  if (rawPhone && !/^[6-9]\d{9}$/.test(phone)) throw new Error('Enter a valid Indian mobile number.')
  if (paymentMode === 'credit' && (!name || !phone)) throw new Error('Credit requires a customer name and mobile number.')
  if (gstin && (!validGstin(gstin) || !shop.gstin || gstin.slice(0, 2) !== shop.gstin.slice(0, 2) || !name || !address)) {
    throw new Error('For a registered customer, enter their name, address and same-state GSTIN.')
  }
  return { name, phone, address, gstin }
}

export function validGstin(value) {
  return /^(0[1-9]|[12]\d|3[0-8]|97)[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value)
}

export function calculateBill(lines, discountPaise, chargeTax) {
  if (lines.length > 100 || new Set(lines.map(line => line.productId)).size !== lines.length) {
    throw new Error('A bill can contain up to 100 distinct products.')
  }
  const grossAmounts = lines.map(line => {
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > maxQuantity
      || !Number.isInteger(line.unitPricePaise) || line.unitPricePaise < 1 || line.unitPricePaise > maxUnitPrice
      || !Number.isInteger(line.gstBps) || line.gstBps < 0 || line.gstBps > 10_000) {
      throw new Error('Check the item quantity, unit price and GST rate.')
    }
    return line.quantity * line.unitPricePaise
  })
  const subtotalPaise = grossAmounts.reduce((total, amount) => total + amount, 0)
  if (!Number.isSafeInteger(discountPaise) || discountPaise < 0 || discountPaise > subtotalPaise) {
    throw new Error('Discount cannot exceed the subtotal.')
  }
  let cumulativeGross = 0
  let discountAllocated = 0
  const totals = {
    subtotalPaise, discountPaise, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, totalPaise: 0,
  }
  const items = lines.map((line, index) => {
    cumulativeGross += grossAmounts[index]
    const cumulativeDiscount = Number(BigInt(cumulativeGross) * BigInt(discountPaise) / BigInt(subtotalPaise))
    const lineDiscount = cumulativeDiscount - discountAllocated
    discountAllocated = cumulativeDiscount
    const taxablePaise = grossAmounts[index] - lineDiscount
    const gstBps = chargeTax ? line.gstBps : 0
    // Round each tax component per line using exact integer arithmetic.
    const cgstPaise = Number((BigInt(taxablePaise) * BigInt(gstBps) + 10_000n) / 20_000n)
    const sgstPaise = cgstPaise
    totals.taxablePaise += taxablePaise
    totals.cgstPaise += cgstPaise
    totals.sgstPaise += sgstPaise
    totals.totalPaise += taxablePaise + cgstPaise + sgstPaise
    return { ...line, gstBps, discountPaise: lineDiscount, taxablePaise, cgstPaise, sgstPaise }
  })
  return { ...totals, items }
}

export function invoiceWhatsApp(bill) {
  if (!bill.customer.phone) return null
  const text = [
    `Hello${bill.customer.name ? ' ' + bill.customer.name : ''}, here is your bill summary from ${bill.shop.name}.`,
    `Invoice ${bill.invoiceNumber} · ${money(bill.totalPaise)} · ${payments[bill.paymentMode]}`,
  ].join('\n')
  return `https://wa.me/91${bill.customer.phone}?text=${encodeURIComponent(text)}`
}
