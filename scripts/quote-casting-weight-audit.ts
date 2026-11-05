import { inspectQuoteCastingWeight, parseQuoteCastingWeight, readQuoteCastingWeight } from '../shared/quote-casting-weight.js'
import { parseStoredCalculation } from '../shared/quote-calculation.js'
import { fileURLToPath } from 'node:url'
import { realpathSync } from 'node:fs'

export type QuoteCastingWeightAuditInput = {
  fields: Record<string, unknown>
  calculationWeight?: unknown
  productSaves: Array<{ at: string; weight?: unknown }>
  status?: string
}

export function auditQuoteCastingWeight(input: QuoteCastingWeightAuditInput) {
  const current = inspectQuoteCastingWeight(input.fields)
  const calculationWeight = parseQuoteCastingWeight(input.calculationWeight)
  const productSaves = input.productSaves.map((save) => ({
    ...save,
    weight: save.weight === undefined ? undefined : parseQuoteCastingWeight(save.weight),
  }))
  const latestProductSave = productSaves.at(-1) ?? null
  let latestWeightSave: (typeof productSaves)[number] | null = null
  for (const save of productSaves) {
    if (save.weight !== undefined) latestWeightSave = save
  }
  const currentWeight = readQuoteCastingWeight(input.fields)
  const hasCurrentField = Object.hasOwn(input.fields, '倒模重量')
  const cleared = hasCurrentField && (input.fields.倒模重量 == null || String(input.fields.倒模重量).trim() === '')
  const calculationMismatch = calculationWeight !== null && (cleared ? calculationWeight !== 0 : currentWeight !== null && currentWeight !== calculationWeight)
  const latestSaveMismatch = latestWeightSave?.weight != null && currentWeight !== null && latestWeightSave.weight !== currentWeight
  const historyChanged = new Set(productSaves.filter((save) => save.weight != null).map((save) => save.weight)).size > 1
  const needsManualReview = current.state === 'invalid' || calculationMismatch || latestSaveMismatch
  return {
    currentState: cleared ? 'cleared' : currentWeight === null ? 'missing_or_invalid' : hasCurrentField ? 'current_field' : 'recognition_fallback',
    currentTopWeight: current.top,
    currentRecognitionWeight: current.recognized,
    currentWeight,
    calculationWeight,
    calculationMismatch,
    latestProductSave: latestProductSave ? { at: latestProductSave.at, weight: latestProductSave.weight ?? null } : null,
    latestWeightSave: latestWeightSave ? { at: latestWeightSave.at, weight: latestWeightSave.weight } : null,
    productSaveCount: productSaves.length,
    productSaveHistoryChanged: historyChanged,
    latestSaveMismatchMayHaveLaterSync: latestSaveMismatch,
    status: input.status ?? null,
    action: needsManualReview ? 'manual_review' : 'no_action',
    needsManualReview,
  }
}

export function parseAuditArgs(args: string[]) {
  const result: { systemId?: string; recordId?: string; limit: number } = { limit: 100000 }
  for (let index = 0; index < args.length; index += 1) {
    const key = args[index]
    const value = args[index + 1]
    if (key === '--system-id' || key === '--record-id') {
      if (!value || value.startsWith('--') || value.length > 200) throw new Error(`invalid_${key.slice(2)}`)
      if (key === '--system-id') result.systemId = value
      else result.recordId = value
      index += 1
      continue
    }
    if (key === '--limit') {
      if (!value || !/^\d+$/.test(value)) throw new Error('invalid_limit')
      const limit = Number(value)
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100000) throw new Error('limit_out_of_range')
      result.limit = limit
      index += 1
      continue
    }
    throw new Error('invalid_arguments')
  }
  if (result.systemId && !/^BJ\d{8,12}$/i.test(result.systemId)) throw new Error('invalid_system_id')
  return result
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const { Client } = await import('pg')
  await import('../shared/load-env.js')
  const args = parseAuditArgs(process.argv.slice(2))
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const values: unknown[] = []
    const conditions = ['q.deleted_at IS NULL']
    if (args.systemId) {
      values.push(args.systemId.toUpperCase())
      conditions.push(`EXISTS (SELECT 1 FROM business_record_ids bri WHERE bri.module = 'quotation' AND bri.record_id = q.id AND bri.business_id = $${values.length})`)
    }
    if (args.recordId) {
      values.push(args.recordId)
      conditions.push(`q.feishu_record_id = $${values.length}`)
    }
    const filterValues = [...values]
    const countResult = await client.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM quotes q WHERE ${conditions.join(' AND ')}`,
      filterValues,
    )
    values.push(args.limit)
    const quoteResult = await client.query<{
      id: string
      feishu_record_id: string | null
      status: string
      version: string | number
      payload: unknown
    }>(`SELECT q.id, q.feishu_record_id, q.status, q.version, q.payload
        FROM quotes q
        WHERE ${conditions.join(' AND ')}
        ORDER BY q.updated_at DESC, q.id DESC
        LIMIT $${values.length}`, values)
    const quoteIds = quoteResult.rows.map((row) => row.id)
    const calculations = quoteIds.length
      ? await client.query<{ quote_id: string; inputs: unknown }>('SELECT DISTINCT ON (quote_id) quote_id, inputs FROM quote_calculations WHERE quote_id = ANY($1::uuid[]) ORDER BY quote_id, version DESC, created_at DESC, id DESC', [quoteIds])
      : { rows: [] }
    const saves = quoteIds.length
      ? await client.query<{ quote_id: string; action: string; created_at: Date | string; after_value: Record<string, unknown> | null }>(`SELECT quote_id, action, created_at, after_value
          FROM quote_save_records
          WHERE quote_id = ANY($1::uuid[])
            AND action IN ('quote.product.save', 'quote.product.update')
          ORDER BY quote_id, created_at ASC, id ASC`, [quoteIds])
      : { rows: [] }
    const calculationByQuote = new Map(calculations.rows.map((row) => {
      const fields = parseStoredCalculation(row.inputs)?.inputs.fields
      return [row.quote_id, fields ? readQuoteCastingWeight(fields) : null]
    }))
    const savesByQuote = new Map<string, Array<{ at: string; weight?: unknown }>>()
    for (const row of saves.rows) {
      const after = row.after_value ?? {}
      const weight = after.castingWeight ?? after.倒模重量
      const list = savesByQuote.get(row.quote_id) ?? []
      list.push({ at: new Date(row.created_at).toISOString(), weight })
      savesByQuote.set(row.quote_id, list)
    }
    const rows = quoteResult.rows.map((row) => {
      const fields = row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
        && 'fields' in row.payload && row.payload.fields && typeof row.payload.fields === 'object' && !Array.isArray(row.payload.fields)
        ? row.payload.fields as Record<string, unknown> : {}
      return {
        localId: row.id,
        systemId: null,
        feishuRecordId: row.feishu_record_id,
        version: Number(row.version),
        ...auditQuoteCastingWeight({ fields, calculationWeight: calculationByQuote.get(row.id), productSaves: savesByQuote.get(row.id) ?? [], status: row.status }),
      }
    })
    const systemIds = quoteIds.length ? await client.query<{ record_id: string; business_id: string }>(`SELECT record_id, business_id FROM business_record_ids WHERE module = 'quotation' AND record_id = ANY($1::uuid[])`, [quoteIds]) : { rows: [] }
    const systemByQuote = new Map(systemIds.rows.map((row) => [row.record_id, row.business_id]))
    for (const row of rows) row.systemId = systemByQuote.get(row.localId) ?? null
    const total = Number(countResult.rows[0]?.total ?? rows.length)
    console.log(JSON.stringify({
      generatedAt: new Date().toISOString(),
      mode: 'read_only',
      total,
      inspected: rows.length,
      truncated: total > rows.length,
      manualReview: rows.filter((row) => row.needsManualReview).length,
      rows,
    }, null, 2))
    await client.query('COMMIT')
  } finally {
    await client.end()
  }
}
