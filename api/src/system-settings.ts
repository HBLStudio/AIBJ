import { createHash } from 'node:crypto'
import type { Pool } from 'pg'

function systemSettingAuditEntityId(key: string) {
  const bytes = Buffer.from(createHash('sha1').update(`aibj.system_setting.${key}`).digest().subarray(0, 16))
  bytes[6] = (bytes[6] & 0x0f) | 0x50
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

export const SALES_QUOTE_URGENT_DAILY_LIMIT_KEY = 'sales_quote_urgent_daily_limit'
export const SALES_QUOTE_URGENT_DAILY_LIMIT_DEFAULT = 2
export const SALES_QUOTE_URGENT_DAILY_LIMIT_MIN = 0
export const SALES_QUOTE_URGENT_DAILY_LIMIT_MAX = 99

export type SystemSettingType = 'integer'

export type SystemSettingDefinition = {
  key: string
  label: string
  description: string
  type: SystemSettingType
  defaultValue: number
  min: number
  max: number
}

export const SYSTEM_SETTING_DEFINITIONS: readonly SystemSettingDefinition[] = [
  {
    key: SALES_QUOTE_URGENT_DAILY_LIMIT_KEY,
    label: '业务员每日可加急次数',
    description: '每位业务员每个北京自然日可加急报价的次数，含加急提交和报价审核中的独立加急。改为 0 则当天不能加急。',
    type: 'integer',
    defaultValue: SALES_QUOTE_URGENT_DAILY_LIMIT_DEFAULT,
    min: SALES_QUOTE_URGENT_DAILY_LIMIT_MIN,
    max: SALES_QUOTE_URGENT_DAILY_LIMIT_MAX,
  },
]

export function systemSettingDefinition(key: string) {
  return SYSTEM_SETTING_DEFINITIONS.find((item) => item.key === key) ?? null
}

export function parseIntegerSetting(value: unknown, fallback: number, min: number, max: number) {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return fallback
  return parsed
}

export async function getIntegerSystemSetting(
  pool: Pick<Pool, 'query'>,
  key: string,
  fallback: number,
  min: number,
  max: number,
) {
  try {
    const result = await pool.query<{ value: unknown }>(
      'SELECT value FROM system_settings WHERE key = $1 LIMIT 1',
      [key],
    )
    return parseIntegerSetting(result.rows[0]?.value, fallback, min, max)
  } catch {
    return fallback
  }
}

export async function getSalesQuoteUrgentDailyLimit(pool: Pick<Pool, 'query'>) {
  return getIntegerSystemSetting(
    pool,
    SALES_QUOTE_URGENT_DAILY_LIMIT_KEY,
    SALES_QUOTE_URGENT_DAILY_LIMIT_DEFAULT,
    SALES_QUOTE_URGENT_DAILY_LIMIT_MIN,
    SALES_QUOTE_URGENT_DAILY_LIMIT_MAX,
  )
}

export async function listSystemSettings(pool: Pick<Pool, 'query'>) {
  const result = await pool.query<{ key: string; value: unknown }>(
    'SELECT key, value FROM system_settings WHERE key = ANY($1::text[])',
    [SYSTEM_SETTING_DEFINITIONS.map((item) => item.key)],
  )
  const byKey = new Map(result.rows.map((row) => [row.key, row.value]))
  return SYSTEM_SETTING_DEFINITIONS.map((definition) => ({
    key: definition.key,
    label: definition.label,
    description: definition.description,
    type: definition.type,
    min: definition.min,
    max: definition.max,
    value: parseIntegerSetting(byKey.get(definition.key), definition.defaultValue, definition.min, definition.max),
  }))
}

export async function setIntegerSystemSetting(
  pool: Pick<Pool, 'query'>,
  input: { key: string; value: number; actorUserId: string | null },
) {
  const definition = systemSettingDefinition(input.key)
  if (!definition) throw new Error('admin_setting_unknown')
  if (!Number.isInteger(input.value) || input.value < definition.min || input.value > definition.max) {
    throw new Error('admin_setting_invalid')
  }
  const before = await getIntegerSystemSetting(pool, definition.key, definition.defaultValue, definition.min, definition.max)
  await pool.query(
    `INSERT INTO system_settings (key, value, updated_at, updated_by)
     VALUES ($1, $2::jsonb, now(), $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [definition.key, JSON.stringify(input.value), input.actorUserId],
  )
  await pool.query(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, before_value, after_value, source)
     VALUES ($1, 'system_settings.update', 'system_setting', $2, $3, $4, 'web')`,
    [
      input.actorUserId,
      systemSettingAuditEntityId(definition.key),
      { key: definition.key, value: before },
      { key: definition.key, value: input.value },
    ],
  )
  return input.value
}
