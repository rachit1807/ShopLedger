import crypto from 'node:crypto'

const hash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')

async function insertMovements(client, shopId, movements = []) {
  for (const m of movements) await client.query(`INSERT INTO stock_movements
    (shop_id,id,product_id,batch_id,kind,delta_qty,unit_cost_paise,reference_id,reason,created_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT(shop_id,id) DO NOTHING`,
  [shopId,m.id,m.productId,m.batchId || null,m.kind,m.delta,m.unitCostPaise ?? null,m.referenceId,m.reason || null,m.createdAt])
}

export async function applyOperation(client, identity, operation) {
  const { shopId, deviceId, sub: userId } = identity
  const { kind, payload } = operation
  if (kind === 'shop.profile') {
    await client.query('UPDATE shops SET legal_name=$2,address=$3,gstin=$4,state_code=$5 WHERE id=$1',
      [shopId,payload.shop.name,payload.shop.address,payload.shop.gstin || null,payload.shop.gstin?.slice(0,2) || null])
  } else if (kind === 'product.create' || kind === 'product.update') {
    const p = payload.product
    await client.query(`INSERT INTO products(shop_id,id,name,barcode,hsn,unit,gst_bps,sale_paise,purchase_paise,category_id,low_stock_qty,version)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT(shop_id,id) DO UPDATE SET name=EXCLUDED.name,barcode=EXCLUDED.barcode,hsn=EXCLUDED.hsn,unit=EXCLUDED.unit,
      gst_bps=EXCLUDED.gst_bps,sale_paise=EXCLUDED.sale_paise,purchase_paise=EXCLUDED.purchase_paise,
      category_id=EXCLUDED.category_id,low_stock_qty=EXCLUDED.low_stock_qty,version=GREATEST(products.version,EXCLUDED.version)`,
    [shopId,p.id,p.name,p.barcode || null,p.hsn || null,p.unit || 'NOS',p.gstBps,p.unitPricePaise,p.unitCostPaise,p.categoryId,p.lowStock,p.version])
    await insertMovements(client, shopId, payload.movements)
  } else if (kind === 'category.create') {
    const c = payload.category
    await client.query('INSERT INTO categories(shop_id,id,name) VALUES($1,$2,$3) ON CONFLICT(shop_id,id) DO UPDATE SET name=EXCLUDED.name', [shopId,c.id,c.name])
  } else if (kind === 'supplier.create') {
    const s = payload.supplier
    await client.query(`INSERT INTO suppliers(shop_id,id,name,phone,address) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(shop_id,id) DO UPDATE SET name=EXCLUDED.name,phone=EXCLUDED.phone,address=EXCLUDED.address`, [shopId,s.id,s.name,s.phone || null,s.address || null])
  } else if (kind === 'purchase.record') {
    const p = payload.purchase
    await client.query(`INSERT INTO purchases(shop_id,id,supplier_id,invoice_ref,invoice_date,total_paise,snapshot,created_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(shop_id,id) DO NOTHING`, [shopId,p.id,p.supplierId,p.invoiceRef,p.invoiceDate,p.totalPaise,p,p.createdAt])
    for (const b of payload.batches || []) await client.query(`INSERT INTO batches(shop_id,id,product_id,lot,expires_on,unit_cost_paise,purchase_id,created_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(shop_id,id) DO NOTHING`, [shopId,b.id,b.productId,b.lot || null,b.expiresOn || null,b.unitCostPaise,b.purchaseId,b.createdAt])
    await insertMovements(client, shopId, payload.movements)
  } else if (kind === 'stock.adjust') {
    await insertMovements(client, shopId, [payload.movement])
  } else if (kind === 'bill.issue') {
    const b = payload.bill
    if (payload.customer) {
      const c = payload.customer
      await client.query(`INSERT INTO customers(shop_id,id,name,phone,address,gstin,version) VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(shop_id,id) DO UPDATE SET name=EXCLUDED.name,phone=EXCLUDED.phone,address=EXCLUDED.address,gstin=EXCLUDED.gstin,version=GREATEST(customers.version,EXCLUDED.version)`,
      [shopId,c.id,c.name,c.phone || null,c.address || null,c.gstin || null,c.version || 1])
    }
    await client.query(`INSERT INTO bills(shop_id,id,device_id,invoice_number,issued_at,cashier_id,payment_mode,customer_id,snapshot,
      discount_paise,taxable_paise,cgst_paise,sgst_paise,total_paise) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
      ON CONFLICT(shop_id,id) DO NOTHING`, [shopId,b.id,deviceId,b.invoiceNumber,b.issuedAt,userId,b.paymentMode,b.customerId || null,b,b.discountPaise,b.taxablePaise,b.cgstPaise,b.sgstPaise,b.totalPaise])
    await insertMovements(client, shopId, payload.movements)
    if (payload.ledgerEntry) await insertLedger(client, shopId, payload.ledgerEntry)
  } else if (kind === 'customer.create' || kind === 'customer.update') {
    const c = payload.customer
    await client.query(`INSERT INTO customers(shop_id,id,name,phone,address,gstin,version) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(shop_id,id) DO UPDATE SET name=EXCLUDED.name,phone=EXCLUDED.phone,address=EXCLUDED.address,gstin=EXCLUDED.gstin,version=GREATEST(customers.version,EXCLUDED.version)`,
    [shopId,c.id,c.name,c.phone || null,c.address || null,c.gstin || null,c.version || 1])
  } else if (kind === 'ledger.entry') {
    await insertLedger(client, shopId, payload.entry)
  } else {
    const error = new Error(`Unsupported operation: ${kind}`)
    error.status = 422
    throw error
  }
}

async function insertLedger(client, shopId, e) {
  await client.query(`INSERT INTO ledger_entries(shop_id,id,customer_id,kind,delta_paise,reference_id,note,created_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(shop_id,id) DO NOTHING`, [shopId,e.id,e.customerId,e.kind,e.deltaPaise,e.referenceId,e.note || null,e.createdAt])
}

export async function commitOperation(client, identity, operation) {
  const digest = hash({ kind: operation.kind, payload: operation.payload })
  const prior = await client.query('SELECT payload_hash,revision FROM sync_operations WHERE shop_id=$1 AND id=$2', [identity.shopId,operation.id])
  if (prior.rowCount) {
    if (prior.rows[0].payload_hash !== digest) { const error = new Error('Operation ID was reused with different data.'); error.status=409; throw error }
    return { id: operation.id, revision: Number(prior.rows[0].revision), replay: true }
  }
  await client.query('INSERT INTO sync_heads(shop_id) VALUES($1) ON CONFLICT DO NOTHING', [identity.shopId])
  const head = await client.query('UPDATE sync_heads SET revision=revision+1 WHERE shop_id=$1 RETURNING revision', [identity.shopId])
  const revision = Number(head.rows[0].revision)
  await applyOperation(client, identity, operation)
  await client.query(`INSERT INTO sync_operations(shop_id,id,device_id,kind,payload_hash,revision) VALUES($1,$2,$3,$4,$5,$6)`,
    [identity.shopId,operation.id,identity.deviceId,operation.kind,digest,revision])
  await client.query(`INSERT INTO shop_changes(shop_id,revision,operation_id,kind,payload) VALUES($1,$2,$3,$4,$5)`,
    [identity.shopId,revision,operation.id,operation.kind,operation.payload])
  return { id: operation.id, revision }
}
