import { app } from './app.js'
import { config } from './config.js'
import { pool } from './db.js'

const server = app.listen(config.port, () => console.log(`ShopLedger API listening on http://127.0.0.1:${config.port}`))
async function stop() { server.close(); await pool.end() }
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
