import crypto from 'node:crypto'
import jwt from 'jsonwebtoken'
import { config } from './config.js'

export function accessToken(identity) {
  return jwt.sign(identity, config.accessSecret, { expiresIn: '15m', issuer: 'shopledger-api', audience: 'shopledger-web' })
}

export function refreshToken(identity) {
  return jwt.sign(identity, config.refreshSecret, { expiresIn: '30d', issuer: 'shopledger-api', audience: 'shopledger-refresh' })
}

export const tokenHash = token => crypto.createHash('sha256').update(token).digest('hex')

export function requireAuth(req, res, next) {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]
  if (!token) return res.status(401).json({ error: 'Authentication required.' })
  try {
    req.identity = jwt.verify(token, config.accessSecret, { issuer: 'shopledger-api', audience: 'shopledger-web' })
    next()
  } catch {
    res.status(401).json({ error: 'Session expired.', code: 'TOKEN_EXPIRED' })
  }
}

export function randomId() { return crypto.randomUUID() }
