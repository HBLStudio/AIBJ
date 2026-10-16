import { parseJsonObject } from './json.js'

const MAX_RECORD_ROWS = 200
const MAX_RECORD_FIELDS = 500
const MAX_RECORD_CELLS = 100_000
const MAX_TEXT_LENGTH = 200
const MAX_TABLES = 100

type BaseCliSuccess = { ok: true; data?: unknown }
type BaseCliFailure = { ok: false }
export type BaseCliEnvelope = BaseCliSuccess | BaseCliFailure

export type BaseRecordListData = {
  data: unknown[][]
  fields: string[]
  record_id_list: string[]
  rev: number
  has_more: boolean
}

export type BaseRecordListResponse =
  | { ok: true; data: BaseRecordListData }
  | { ok: false }

export type BaseTable = {
  id: string
  name: string
  records_count: number
  rev: number
}

export type BaseTableListResponse =
  | { ok: true; data: { tables: BaseTable[] } }
  | { ok: false }

export function parseBaseCliEnvelope(value: unknown): BaseCliEnvelope {
  const object = parseJsonObject(value)
  if (!object || typeof object.ok !== 'boolean') throw new Error('base_cli_invalid_response')
  return object.ok ? { ok: true, data: object.data } : { ok: false }
}

export function parseBaseRecordListResponse(value: unknown): BaseRecordListResponse {
  const envelope = parseBaseCliEnvelope(value)
  if (!envelope.ok) return envelope
  const data = parseJsonObject(envelope.data)
  if (
    !data ||
    !Array.isArray(data.data) ||
    data.data.length > MAX_RECORD_ROWS ||
    !data.data.every(Array.isArray) ||
    data.data.some((row) => row.length > MAX_RECORD_FIELDS) ||
    data.data.reduce((total, row) => total + row.length, 0) > MAX_RECORD_CELLS ||
    !Array.isArray(data.fields) ||
    data.fields.length > MAX_RECORD_FIELDS ||
    !data.fields.every((field) => typeof field === 'string' && field.length <= MAX_TEXT_LENGTH) ||
    !Array.isArray(data.record_id_list) ||
    data.record_id_list.length > MAX_RECORD_ROWS ||
    !data.record_id_list.every((recordId) => typeof recordId === 'string' && recordId.length <= MAX_TEXT_LENGTH) ||
    data.record_id_list.length !== data.data.length ||
    typeof data.rev !== 'number' ||
    !Number.isFinite(data.rev) ||
    typeof data.has_more !== 'boolean'
  ) throw new Error('base_record_list_invalid_response')
  return {
    ok: true,
    data: {
      data: data.data,
      fields: data.fields,
      record_id_list: data.record_id_list,
      rev: data.rev,
      has_more: data.has_more,
    },
  }
}

export function parseBaseTableListResponse(value: unknown): BaseTableListResponse {
  const envelope = parseBaseCliEnvelope(value)
  if (!envelope.ok) return envelope
  const data = parseJsonObject(envelope.data)
  if (!data || !Array.isArray(data.tables) || data.tables.length > MAX_TABLES) throw new Error('base_table_list_invalid_response')
  const tables = data.tables.flatMap((value) => {
    const table = parseJsonObject(value)
    if (
      !table ||
      typeof table.id !== 'string' ||
      !table.id.trim() ||
      table.id.length > MAX_TEXT_LENGTH ||
      typeof table.name !== 'string' ||
      table.name.length > MAX_TEXT_LENGTH ||
      typeof table.records_count !== 'number' ||
      !Number.isFinite(table.records_count) ||
      table.records_count < 0 ||
      typeof table.rev !== 'number' ||
      !Number.isFinite(table.rev)
    ) return []
    return [{ id: table.id, name: table.name, records_count: table.records_count, rev: table.rev }]
  })
  if (tables.length !== data.tables.length) throw new Error('base_table_list_invalid_response')
  return { ok: true, data: { tables } }
}
