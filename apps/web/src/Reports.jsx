import { useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { money } from './billing.js'
import { readReportData } from './db.js'
import { indiaDate } from './inventory.js'

const csvCell = value => `"${String(value ?? '').replaceAll('"', '""')}"`
export default function Reports({ canViewProfit }) {
  const [data, setData] = useState(null)
  useEffect(() => { readReportData().then(setData) }, [])
  const report = useMemo(() => {
    if (!data) return null
    const today = indiaDate()
    const daily = new Map(), items = new Map()
    let profit = 0
    for (const bill of data.bills) {
      const day = indiaDate(bill.issuedAt)
      daily.set(day, (daily.get(day) ?? 0) + bill.totalPaise)
      for (const item of bill.items) items.set(item.name, (items.get(item.name) ?? 0) + item.quantity)
    }
    for (const movement of data.movements.filter(row => row.kind === 'sale')) {
      if (movement.unitCostPaise != null) profit += (-movement.delta) * movement.unitCostPaise
    }
    const sales = data.bills.reduce((sum, bill) => sum + bill.totalPaise, 0)
    const taxableSales = data.bills.reduce((sum, bill) => sum + bill.taxablePaise, 0)
    return { todaySales: daily.get(today) ?? 0, sales, grossProfit: taxableSales - profit,
      chart: [...daily].sort().slice(-14).map(([date, paise]) => ({ date: date.slice(5), sales: paise / 100 })),
      top: [...items].sort((a,b) => b[1]-a[1]).slice(0,10), bills: data.bills }
  }, [data])
  if (!report) return <p>Preparing reports…</p>
  function exportCsv() {
    const rows = [['Invoice','Date','Payment','Taxable paise','Tax paise','Total paise'], ...report.bills.map(b =>
      [b.invoiceNumber,b.issuedAt,b.paymentMode,b.taxablePaise,b.cgstPaise+b.sgstPaise,b.totalPaise])]
    const blob = new Blob([rows.map(row => row.map(csvCell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' })
    const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `shopledger-sales-${indiaDate()}.csv`; link.click(); URL.revokeObjectURL(link.href)
  }
  return <><div className="page-heading"><div><h1>Reports</h1><p className="muted">Sales and item performance</p></div><button className="secondary" onClick={exportCsv}>Export CSV</button></div>
    <div className="report-cards"><section className="panel"><span className="muted">Today</span><strong>{money(report.todaySales)}</strong></section>
      <section className="panel"><span className="muted">All sales</span><strong>{money(report.sales)}</strong></section>
      {canViewProfit && <section className="panel"><span className="muted">Estimated gross profit</span><strong>{money(report.grossProfit)}</strong></section>}</div>
    <div className="counter-grid mt-4"><section className="panel catalog"><h2>Sales trend</h2><div style={{height:280}}><ResponsiveContainer width="100%" height="100%"><BarChart data={report.chart}>
      <CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="date"/><YAxis/><Tooltip formatter={value => `₹${value.toFixed(2)}`}/><Bar dataKey="sales" fill="#0f766e" radius={[5,5,0,0]}/>
    </BarChart></ResponsiveContainer></div></section><section className="panel catalog"><h2>Top items</h2><ol className="mt-3 pl-5 list-decimal">{report.top.map(([name,qty]) => <li key={name} className="py-2">{name} · {qty} units</li>)}</ol></section></div></>
}
