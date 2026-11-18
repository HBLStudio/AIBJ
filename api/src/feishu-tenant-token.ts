import { fetchFeishuResponse } from '../../shared/feishu-request.js'
import type { AppConfig } from '../../shared/config.js'
import { parseFeishuJson } from './feishu-json.js'

const FEISHU_API = 'https://open.feishu.cn/open-apis'
export const TENANT_TOKEN_DEFAULT_EXPIRE_SECONDS = 7200
export const TENANT_TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000
export const TENANT_TOKEN_MIN_TTL_MS = 30_000

type CachedTenantToken = { token: string; expiresAtMs: number }

const tenantTokens = new WeakMap<AppConfig, CachedTenantToken>()
const tenantTokenInflight = new WeakMap<AppConfig, Promise<{ tenant_access_token: string }>>()

export function tenantAccessTokenTtlMs(expireSeconds: unknown) {
  const seconds = typeof expireSeconds === 'number' && Number.isFinite(expireSeconds) && expireSeconds > 0
    ? expireSeconds
    : TENANT_TOKEN_DEFAULT_EXPIRE_SECONDS
  return Math.max(TENANT_TOKEN_MIN_TTL_MS, seconds * 1000 - TENANT_TOKEN_REFRESH_MARGIN_MS)
}

export function invalidateTenantAccessToken(config: AppConfig) {
  tenantTokens.delete(config)
}

export async function getTenantAccessToken(config: AppConfig): Promise<{ tenant_access_token: string }> {
  if (!config.FEISHU_APP_ID || !config.FEISHU_APP_SECRET) throw new Error('feishu_app_not_configured')
  const cached = tenantTokens.get(config)
  if (cached && cached.expiresAtMs > Date.now()) return { tenant_access_token: cached.token }
  const pending = tenantTokenInflight.get(config)
  if (pending) return pending

  const request = (async () => {
    const data = await fetchFeishuResponse(`${FEISHU_API}/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ app_id: config.FEISHU_APP_ID, app_secret: config.FEISHU_APP_SECRET }),
    }, config.EXTERNAL_REQUEST_TIMEOUT_MS, response => parseFeishuJson<{ tenant_access_token?: unknown; expire?: unknown }>(response, {
      topLevel: true,
      dataObject: true,
      missingDataCode: 'Feishu response did not include expected data',
    }))
    if (typeof data.tenant_access_token !== 'string' || !data.tenant_access_token) {
      throw new Error('Feishu response did not include expected data')
    }
    tenantTokens.set(config, {
      token: data.tenant_access_token,
      expiresAtMs: Date.now() + tenantAccessTokenTtlMs(data.expire),
    })
    return { tenant_access_token: data.tenant_access_token }
  })()

  tenantTokenInflight.set(config, request)
  try {
    return await request
  } catch (error) {
    invalidateTenantAccessToken(config)
    throw error
  } finally {
    tenantTokenInflight.delete(config)
  }
}
