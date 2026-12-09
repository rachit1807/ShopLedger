import { Router } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { accessToken, randomId, refreshToken, tokenHash, requireAuth } from '../auth.js'
import { config } from '../config.js'
import { pool, tx } from '../db.js'

const router = Router()
const deviceShape = z.object({ id: z.uuid(), prefix: z.string().regex(/^[A-Z0-9]{6}$/), label: z.string().trim().min(1).max(60).default('Till') })
const credentials = z.object({ email: z.email().max(200), password: z.string().min(8).max(128) })

function sessionPayload(row, deviceId) {
  const base = { sub: row.user_id, shopId: row.shop_id, role: row.role, deviceId, name: row.name }
  const access = accessToken(base)
  const refreshId = randomId()
  const refresh = refreshToken({ ...base, sid: refreshId })
  return { base, access, refresh, refreshId }
}

async function saveSession(client, result) {
  await client.query(`INSERT INTO refresh_sessions(id,user_id,shop_id,device_id,token_hash,expires_at)
    VALUES($1,$2,$3,$4,$5,now()+interval '30 days')`,
  [result.refreshId, result.base.sub, result.base.shopId, result.base.deviceId, tokenHash(result.refresh)])
}

router.post('/bootstrap', async (req, res) => {
  const parsed = z.object({
    ownerName: z.string().trim().min(2).max(100), shopName: z.string().trim().min(2).max(100),
    address: z.string().trim().min(3).max(240), gstin: z.string().trim().max(15).optional().default(''),
    credentials, device: deviceShape,
  }).safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'Check the shop, owner and device details.' })
  try {
    const response = await tx(async client => {
      const input = parsed.data
      const passwordHash = await bcrypt.hash(input.credentials.password, 12)
      const shop = (await client.query(`INSERT INTO shops(legal_name,address,gstin,state_code) VALUES($1,$2,$3,$4) RETURNING id`,
        [input.shopName, input.address, input.gstin || null, input.gstin?.slice(0, 2) || null])).rows[0]
      const user = (await client.query(`INSERT INTO users(email,password_hash,name) VALUES($1,$2,$3) RETURNING id`,
        [input.credentials.email.toLowerCase(), passwordHash, input.ownerName])).rows[0]
      await client.query('INSERT INTO memberships(shop_id,user_id,role) VALUES($1,$2,$3)', [shop.id, user.id, 'owner'])
      await client.query('INSERT INTO devices(id,shop_id,prefix,label,last_seen_at) VALUES($1,$2,$3,$4,now())',
        [input.device.id, shop.id, input.device.prefix, input.device.label])
      await client.query('INSERT INTO sync_heads(shop_id) VALUES($1)', [shop.id])
      const session = sessionPayload({ user_id: user.id, shop_id: shop.id, role: 'owner', name: input.ownerName }, input.device.id)
      await saveSession(client, session)
      return { accessToken: session.access, refreshToken: session.refresh, user: session.base }
    })
    res.status(201).json(response)
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'That email or device prefix is already registered.' })
    throw error
  }
})

router.post('/login', async (req, res) => {
  const parsed = z.object({ credentials, device: deviceShape }).safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'Enter a valid email, password and device.' })
  const { credentials: login, device } = parsed.data
  const result = await pool.query(`SELECT u.id user_id,u.name,u.password_hash,m.shop_id,m.role
    FROM users u JOIN memberships m ON m.user_id=u.id WHERE u.email=$1 ORDER BY m.role='owner' DESC LIMIT 1`, [login.email.toLowerCase()])
  const row = result.rows[0]
  if (!row || !await bcrypt.compare(login.password, row.password_hash)) return res.status(401).json({ error: 'Email or password is incorrect.' })
  try {
    const response = await tx(async client => {
      await client.query(`INSERT INTO devices(id,shop_id,prefix,label,last_seen_at) VALUES($1,$2,$3,$4,now())
        ON CONFLICT(id) DO UPDATE SET last_seen_at=now()`, [device.id, row.shop_id, device.prefix, device.label])
      const session = sessionPayload(row, device.id)
      await saveSession(client, session)
      return { accessToken: session.access, refreshToken: session.refresh, user: session.base }
    })
    res.json(response)
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'This till prefix belongs to another device.' })
    throw error
  }
})

router.post('/refresh', async (req, res) => {
  const raw = req.body?.refreshToken
  try {
    const identity = jwt.verify(raw, config.refreshSecret, { issuer: 'shopledger-api', audience: 'shopledger-refresh' })
    const session = await pool.query(`SELECT rs.id,u.name,m.role FROM refresh_sessions rs
      JOIN users u ON u.id=rs.user_id JOIN memberships m ON m.user_id=rs.user_id AND m.shop_id=rs.shop_id
      WHERE rs.id=$1 AND rs.token_hash=$2 AND rs.revoked_at IS NULL AND rs.expires_at>now()`, [identity.sid, tokenHash(raw)])
    if (!session.rowCount) throw new Error('invalid')
    res.json({ accessToken: accessToken({ sub: identity.sub, shopId: identity.shopId, role: session.rows[0].role,
      deviceId: identity.deviceId, name: session.rows[0].name }) })
  } catch {
    res.status(401).json({ error: 'Please sign in again.' })
  }
})

router.post('/cashiers', requireAuth, async (req, res) => {
  if (req.identity.role !== 'owner') return res.status(403).json({ error: 'Only an owner can add cashiers.' })
  const parsed = z.object({ name: z.string().trim().min(2).max(100), credentials }).safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: 'Check the cashier name, email and password.' })
  try {
    const passwordHash = await bcrypt.hash(parsed.data.credentials.password, 12)
    const user = await pool.query(`INSERT INTO users(email,password_hash,name) VALUES($1,$2,$3) RETURNING id`,
      [parsed.data.credentials.email.toLowerCase(), passwordHash, parsed.data.name])
    await pool.query('INSERT INTO memberships(shop_id,user_id,role) VALUES($1,$2,$3)', [req.identity.shopId,user.rows[0].id,'cashier'])
    res.status(201).json({ id: user.rows[0].id, name: parsed.data.name, email: parsed.data.credentials.email, role: 'cashier' })
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'That email already has an account.' })
    throw error
  }
})

export default router
