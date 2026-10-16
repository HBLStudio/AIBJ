const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const ISO_TIMESTAMPTZ_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/
const PG_TIMESTAMPTZ_RE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d{1,9})?(Z|[+-]\d{2}(?::\d{2})?)$/

export type ListTimeCursor = { afterCreatedAt: string; afterId: string }

export function timestamptzCursorSql(expression: string) {
  return `to_char(${expression} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
}

export function normalizeTimestamptzCursor(value: Date | string | null | undefined): string | null {
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) return null
    return value.toISOString()
  }
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (ISO_TIMESTAMPTZ_RE.test(trimmed)) return trimmed
  const pg = PG_TIMESTAMPTZ_RE.exec(trimmed)
  if (pg) {
    const offset = pg[4] === 'Z' || pg[4].includes(':') ? pg[4] : `${pg[4]}:00`
    return `${pg[1]}T${pg[2]}${pg[3] ?? ''}${offset}`
  }
  const parsed = Date.parse(trimmed)
  if (!Number.isFinite(parsed)) return null
  return new Date(parsed).toISOString()
}

export function parseListTimeCursor(afterCreatedAt?: string, afterId?: string): ListTimeCursor | null {
  if (!afterCreatedAt && !afterId) return null
  if (!afterCreatedAt || !afterId) return null
  const time = normalizeTimestamptzCursor(afterCreatedAt)
  if (!time || !UUID_RE.test(afterId)) return null
  return { afterCreatedAt: time, afterId }
}

export function listDescTimeIdKeysetSql(input: {
  timeSql: string
  idSql: string
  cursor: ListTimeCursor | null
  addValue: (value: string) => string
  nullsLast?: boolean
}) {
  if (!input.cursor) return ''
  const timeParam = `${input.addValue(input.cursor.afterCreatedAt)}::timestamptz`
  const idParam = `${input.addValue(input.cursor.afterId)}::uuid`
  if (!input.nullsLast) return ` AND (${input.timeSql}, ${input.idSql}) < (${timeParam}, ${idParam})`
  return ` AND (
    (${input.timeSql} IS NOT NULL AND (${input.timeSql}, ${input.idSql}) < (${timeParam}, ${idParam}))
    OR ${input.timeSql} IS NULL
  )`
}

export function withListKeyset<T>(input: {
  whereSql: string
  values: readonly T[]
  cursor: ListTimeCursor | null
  timeSql: string
  idSql: string
  nullsLast?: boolean
}): { listWhere: string; listValues: T[] } {
  const listValues = [...input.values]
  const listWhere = input.cursor
    ? `${input.whereSql}${listDescTimeIdKeysetSql({
      timeSql: input.timeSql,
      idSql: input.idSql,
      cursor: input.cursor,
      addValue: (value) => {
        listValues.push(value as T)
        return `$${listValues.length}`
      },
      nullsLast: input.nullsLast,
    })}`
    : input.whereSql
  return { listWhere, listValues }
}

export function nextListTimeCursor(input: {
  lastTime: Date | string | null | undefined
  lastId: string | null | undefined
  page: number
  pageSize: number
  total: number
  rowCount: number
}): ListTimeCursor | null {
  const afterCreatedAt = normalizeTimestamptzCursor(input.lastTime)
  if (!afterCreatedAt || !input.lastId || !UUID_RE.test(input.lastId)) return null
  if (input.rowCount < input.pageSize) return null
  if (input.page * input.pageSize >= input.total) return null
  return { afterCreatedAt, afterId: input.lastId }
}
