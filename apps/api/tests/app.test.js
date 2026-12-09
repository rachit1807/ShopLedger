import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import request from 'supertest'

let app
before(async () => {
  process.env.DATABASE_URL = 'postgresql://localhost/shopledger_test'
  process.env.JWT_ACCESS_SECRET = 'test-access-secret-that-is-at-least-32-characters'
  process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-that-is-at-least-32-characters'
  app = (await import('../src/app.js')).app
})

test('health endpoint is available without authentication', async () => {
  const response = await request(app).get('/health')
  assert.equal(response.status, 200)
  assert.deepEqual(response.body, { ok: true })
})

test('sync requires a JWT', async () => {
  const response = await request(app).get('/sync/pull')
  assert.equal(response.status, 401)
})

test('bootstrap rejects incomplete input before touching the database', async () => {
  const response = await request(app).post('/auth/bootstrap').send({})
  assert.equal(response.status, 400)
})
