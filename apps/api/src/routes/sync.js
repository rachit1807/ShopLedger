import { Router } from 'express'
import { z } from 'zod'
import { pool, tx } from '../db.js'
import { commitOperation } from '../sync.js'

const router = Router()
const operation = z.object({ id: z.uuid(), kind: z.string().min(1).max(60), payload: z.record(z.string(), z.unknown()), createdAt: z.iso.datetime().optional() })

router.post('/push', async (req, res) => {
  const parsed = z.object({ operations: z.array(operation).min(1).max(100) }).safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'Invalid sync batch.' })
  const results = []
  for (const item of parsed.data.operations) {
    try { results.push({ status: 'accepted', ...await tx(client => commitOperation(client, req.identity, item)) }) }
    catch (error) {
      if (!error.status || error.status >= 500) throw error
      results.push({ id: item.id, status: error.status === 409 ? 'conflict' : 'rejected', error: error.message })
    }
  }
  res.json({ results })
})

router.get('/pull', async (req, res) => {
  const cursor = Math.max(0, Number(req.query.cursor || 0))
  if (!Number.isSafeInteger(cursor)) return res.status(400).json({ error: 'Invalid sync cursor.' })
  const result = await pool.query(`SELECT revision,operation_id id,kind,payload,created_at FROM shop_changes
    WHERE shop_id=$1 AND revision>$2 ORDER BY revision LIMIT 200`, [req.identity.shopId,cursor])
  const changes = result.rows.map(row => ({ ...row, revision: Number(row.revision) }))
  res.json({ changes, cursor: changes.at(-1)?.revision ?? cursor, hasMore: changes.length === 200 })
})

export default router
