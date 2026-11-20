import { timingSafeEqual } from 'node:crypto'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'

type ExternalToken = { app: string; token: string; unionId: string }
type ExternalApiUser = { userId: string; unionId: string; name: string }

export type ExternalApiIdentity = { app: string; user: ExternalApiUser }
export type ExternalApiIdentityError =
  | 'public_api_configuration_invalid'
  | 'invalid_bearer_token'
  | 'api_identity_unavailable'
export type ExternalApiIdentityResult = ExternalApiIdentity | { error: ExternalApiIdentityError }

function configuredTokens(config: AppConfig): ExternalToken[] | null {
  if (!config.PUBLIC_QUOTE_API_TOKENS?.trim()) return []
  try {
    const parsed: unknown = JSON.parse(config.PUBLIC_QUOTE_API_TOKENS)
    if (!Array.isArray(parsed)) return null
    const tokens = parsed.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
      .map((item) => ({ app: String(item.app ?? '').trim(), token: String(item.token ?? ''), unionId: String(item.unionId ?? '').trim() }))
    const apps = new Set(tokens.map((item) => item.app))
    const secrets = new Set(tokens.map((item) => item.token))
    return tokens.length === parsed.length && apps.size === tokens.length && secrets.size === tokens.length
      && tokens.every((item) => item.app && item.token.length >= 32 && item.unionId)
      ? tokens
      : null
  } catch {
    return null
  }
}

function sameSecret(left: string, right: string) {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}

function bearerToken(value: string | string[] | undefined) {
  if (Array.isArray(value)) return null
  const match = /^Bearer\s+([^\s]+)$/i.exec(value ?? '')
  return match?.[1] ?? null
}

export async function resolveExternalApiIdentity(
  request: { headers: Record<string, string | string[] | undefined> },
  config: AppConfig,
  pool: Pick<Pool, 'query'>,
): Promise<ExternalApiIdentityResult> {
  const tokens = configuredTokens(config)
  if (tokens === null) return { error: 'public_api_configuration_invalid' }
  const provided = bearerToken(request.headers.authorization)
  const credential = provided ? tokens.find((item) => sameSecret(item.token, provided)) : undefined
  if (!credential) return { error: 'invalid_bearer_token' }

  const result = await pool.query<{ id: string; name: string }>(
    'SELECT id, name FROM users WHERE feishu_union_id = $1 AND is_active = true',
    [credential.unionId],
  )
  const user = result.rows[0]
  if (!user) return { error: 'api_identity_unavailable' }
  return {
    app: credential.app,
    user: { userId: user.id, unionId: credential.unionId, name: user.name },
  }
}
