import '../shared/load-env.js'
import { loadConfig } from '../shared/config.js'

const args = process.argv.slice(2)
if (args.some((argument) => argument !== '--production')) throw new Error('usage: npm.cmd run check:config -- [--production]')
const productionMode = args.includes('--production')
const config = loadConfig(productionMode ? { ...process.env, NODE_ENV: 'production' } : process.env)
function isLoopbackUrl(value: string) {
  try {
    const url = new URL(value)
    return ['localhost', '127.0.0.1', '0.0.0.0', '[::1]'].includes(url.hostname.toLowerCase())
  } catch {
    return false
  }
}
function isPlaceholderValue(value: string | undefined) {
  const normalized = value?.trim().toLowerCase() ?? ''
  return normalized.includes('replace-me') || normalized.includes('replace_me') || normalized.includes('replace-with') || normalized.includes('replace_with')
}
function isInvalidBoundedIntegerEnv(name: string, minimum: number, maximum: number) {
  const raw = process.env[name]
  if (raw === undefined) return false
  const value = Number(raw)
  return !Number.isInteger(value) || value < minimum || value > maximum
}
const oauthRedirectConfigured = Boolean(
  config.FEISHU_OAUTH_REDIRECT_URI
  || (config.PUBLIC_BASE_URL && !config.PUBLIC_BASE_URL.includes('replace-with-your-frp-domain')),
)
const productionIssues = config.NODE_ENV === 'production'
  ? [
      !config.DATABASE_URL || isPlaceholderValue(config.DATABASE_URL) ? 'DATABASE_URL' : null,
      !config.FEISHU_APP_ID || isPlaceholderValue(config.FEISHU_APP_ID) ? 'FEISHU_APP_ID' : null,
      !config.FEISHU_APP_SECRET || isPlaceholderValue(config.FEISHU_APP_SECRET) ? 'FEISHU_APP_SECRET' : null,
      !config.PUBLIC_BASE_URL || config.PUBLIC_BASE_URL.includes('replace-with-your-frp-domain') || isLoopbackUrl(config.PUBLIC_BASE_URL) ? 'PUBLIC_BASE_URL' : null,
      !oauthRedirectConfigured || isPlaceholderValue(config.FEISHU_OAUTH_REDIRECT_URI) ? 'FEISHU_OAUTH_REDIRECT_URI' : null,
      isPlaceholderValue(config.WEB_BASE_URL) || isLoopbackUrl(config.WEB_BASE_URL) ? 'WEB_BASE_URL' : null,
      config.FEISHU_OAUTH_REDIRECT_URI && isLoopbackUrl(config.FEISHU_OAUTH_REDIRECT_URI) ? 'FEISHU_OAUTH_REDIRECT_URI' : null,
      !config.INTERNAL_DRAIN_TOKEN || isPlaceholderValue(config.INTERNAL_DRAIN_TOKEN) ? 'INTERNAL_DRAIN_TOKEN' : null,
      isInvalidBoundedIntegerEnv('AIBJ_MIGRATION_LOCK_TIMEOUT_MS', 1000, 60000) ? 'AIBJ_MIGRATION_LOCK_TIMEOUT_MS' : null,
      isInvalidBoundedIntegerEnv('AIBJ_MIGRATION_STATEMENT_TIMEOUT_MS', 1000, 600000) ? 'AIBJ_MIGRATION_STATEMENT_TIMEOUT_MS' : null,
    ].filter((value): value is string => value !== null)
  : []
console.info(JSON.stringify({
  apiHost: config.API_HOST,
  apiPort: config.API_PORT,
  databaseConfigured: Boolean(config.DATABASE_URL),
  publicBaseUrlConfigured: Boolean(config.PUBLIC_BASE_URL),
  oauthRedirectConfigured,
  productionIssues,
  businessDataDirectory: config.BUSINESS_DATA_DIR,
}, null, 2))
if (productionIssues.length) {
  console.error(`Production configuration is incomplete: ${productionIssues.join(', ')}`)
  process.exitCode = 2
}
