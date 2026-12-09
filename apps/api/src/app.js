import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import { config } from './config.js'
import { requireAuth } from './auth.js'
import authRoutes from './routes/auth.js'
import syncRoutes from './routes/sync.js'

export const app = express()
app.set('trust proxy', 1)
app.use(helmet())
app.use(cors({ origin(origin, callback) { callback(null, !origin || config.webOrigins.includes(origin)) } }))
app.use(express.json({ limit: '1mb' }))
app.use(rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false }))
app.get('/health', (_req, res) => res.json({ ok: true }))
app.use('/auth', rateLimit({ windowMs: 15 * 60_000, limit: 30 }), authRoutes)
app.use('/sync', requireAuth, syncRoutes)
app.use((_req, res) => res.status(404).json({ error: 'Not found.' }))
app.use((error, _req, res, _next) => {
  console.error(error)
  res.status(error.status || 500).json({ error: error.status ? error.message : 'Unexpected server error.' })
})
