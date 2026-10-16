import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { PERSONNEL_ROLE_CODES } from '../../shared/roles.js'

type JsonObject = Record<string, unknown>

function objectValue(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : {}
}

function textValue(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null
  if (Array.isArray(value)) return value.map(textValue).find(Boolean) ?? null
  const object = objectValue(value)
  const nested = object.text ?? object.name ?? object.value
  return nested === undefined || nested === null ? null : textValue(nested)
}

function roleValues(value: unknown) {
  const values = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value]
  return values.map(textValue).filter((role): role is string => Boolean(role))
}

export function roleCodesFromRecordFields(fields: Record<string, unknown>) {
  const labels = roleValues(fields['角色'])
  const codes = labels.map((label) => PERSONNEL_ROLE_CODES[label])
  const unknown = labels.find((label) => !PERSONNEL_ROLE_CODES[label])
  if (unknown) throw new Error(`未映射的 Base 角色：${unknown}`)
  return codes
}

/** Leftover inbound jobs complete without reading Feishu or overwriting local roles. */
export async function syncRoleFromEvent(_pool: Pool, _config: AppConfig, _recordId: string) {
  return { ignored: true as const }
}
