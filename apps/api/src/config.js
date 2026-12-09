import 'dotenv/config'

function required(name, fallback) {
  const value = process.env[name] || fallback
  if (!value) throw new Error(`Missing environment variable: ${name}`)
  return value
}

export const config = {
  port: Number(process.env.PORT || 4000),
  databaseUrl: required('DATABASE_URL'),
  accessSecret: required('JWT_ACCESS_SECRET'),
  refreshSecret: required('JWT_REFRESH_SECRET'),
  webOrigins: (process.env.WEB_ORIGIN || 'http://127.0.0.1:5173,http://127.0.0.1:4173').split(',').map(v => v.trim()),
  production: process.env.NODE_ENV === 'production',
}

if (config.accessSecret.length < 32 || config.refreshSecret.length < 32) {
  throw new Error('JWT secrets must be at least 32 characters.')
}
