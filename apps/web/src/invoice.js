import { jsPDF } from 'jspdf'
import { payments } from './billing.js'

const date = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
})
const amount = paise => `INR ${(paise / 100).toFixed(2)}`

export function downloadInvoice(bill) {
  const pdf = new jsPDF({ format: 'a4', unit: 'mm', compress: true })
  const left = 16
  let y = 21
  const canvas = document.createElement('canvas')
  let ctx = canvas.getContext('2d')

  function pageSpace(height) {
    if (y + height <= 277) return
    pdf.addPage()
    y = 20
    pdf.setFontSize(9)
    pdf.text(bill.invoiceNumber, left, y)
    y += 8
  }

  function text(value, size = 10, bold = false) {
    const content = String(value)
    pdf.setFont('helvetica', bold ? 'bold' : 'normal')
    pdf.setFontSize(size)
    const height = size * 0.45 + 2
    if (/^[\x20-\x7e]*$/.test(content) || !ctx) {
      const lines = pdf.splitTextToSize(content, 176)
      for (const line of lines) {
        pageSpace(height)
        pdf.setFontSize(size)
        pdf.text(line, left, y)
        y += height
      }
      return
    }
    // Browser text shaping preserves local scripts in a self-contained PDF.
    const font = `${bold ? '600' : '400'} ${size * 4}px sans-serif`
    const width = 176 * 11.34
    ctx.font = font
    const lines = []
    let line = ''
    for (const character of content) {
      if (character === '\n' || ctx.measureText(line + character).width > width) {
        lines.push(line)
        line = character === '\n' ? '' : character
      } else {
        line += character
      }
    }
    lines.push(line)
    for (const segment of lines) {
      pageSpace(height)
      canvas.width = Math.ceil(width)
      canvas.height = Math.ceil(size * 6.2)
      ctx = canvas.getContext('2d')
      ctx.font = font
      ctx.fillStyle = '#182921'
      ctx.fillText(segment, 0, size * 4.6)
      pdf.addImage(canvas, 'PNG', left, y - size * 0.38, 176, canvas.height / 11.34)
      y += height
    }
  }

  function rule() {
    pageSpace(7)
    pdf.setDrawColor(202, 213, 207)
    pdf.line(left, y, 194, y)
    y += 6
  }

  const isTaxInvoice = Boolean(bill.shop.gstin)
  text(isTaxInvoice ? 'TAX INVOICE' : 'SALES RECEIPT', 20, true)
  text(bill.shop.name, 14, true)
  text(bill.shop.address)
  if (isTaxInvoice) text(`GSTIN ${bill.shop.gstin}`)
  text(`Invoice ${bill.invoiceNumber}   |   ${date.format(new Date(bill.issuedAt)).replace(/[^\x20-\x7e]/g, ' ')}`)
  text(`Payment mode: ${payments[bill.paymentMode]}`)
  if (bill.customer.name) text(`Customer: ${bill.customer.name}`)
  if (bill.customer.phone) text(`Mobile: +91 ${bill.customer.phone}`)
  if (bill.customer.address) text(bill.customer.address)
  if (bill.customer.gstin) text(`Customer GSTIN: ${bill.customer.gstin}`)
  if (isTaxInvoice) text(`Same-state supply | State code ${bill.shop.gstin.slice(0, 2)} | Reverse charge: No`)
  rule()
  for (const item of bill.items) {
    pageSpace(29)
    text(item.name, 11, true)
    text(`${item.quantity} ${item.unit} x ${amount(item.unitPricePaise)}${item.hsn ? ` | HSN ${item.hsn}` : ''} | Net ${amount(item.taxablePaise)}`)
    if (item.discountPaise) text(`Discount ${amount(item.discountPaise)}`)
    if (isTaxInvoice) {
      const halfPercent = item.gstBps / 200
      text(`CGST ${halfPercent}% ${amount(item.cgstPaise)} | SGST ${halfPercent}% ${amount(item.sgstPaise)}`)
    }
    y += 2
  }
  pageSpace(61)
  rule()
  text(`Subtotal   ${amount(bill.subtotalPaise)}`)
  text(`Discount   ${amount(bill.discountPaise)}`)
  if (isTaxInvoice) {
    text(`Taxable value   ${amount(bill.taxablePaise)}`)
    text(`CGST   ${amount(bill.cgstPaise)}   |   SGST   ${amount(bill.sgstPaise)}`)
  }
  text(`Total   ${amount(bill.totalPaise)}`, 15, true)
  if (bill.paymentMode === 'credit') text('Payment due')
  if (isTaxInvoice) {
    y += 7
    text('Authorised signature ___________________')
  }
  pdf.save(`ShopLedger-${bill.invoiceNumber}.pdf`)
}
