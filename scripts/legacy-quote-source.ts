import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { Pool } from 'pg'
import { parseBaseRecordListResponse } from '../shared/base-cli.js'
import {
  LEGACY_QUOTE_SOURCE_BASE_TOKEN,
  LEGACY_QUOTE_SOURCE_TABLE_ID,
  legacyCreatedDateFilter,
  parseLegacyCreatedDate,
  recordsFromLegacyBaseList,
} from '../shared/legacy-quote-import.js'

const execFileAsync = promisify(execFile)
const FILTER_PATH = 'tmp/legacy-quote-import-filter.json'
const PAGE_SIZE = 200
const LEGACY_READ_MODEL_ENV_PATH = 'C:/Users/28400/Documents/报价优化/.env'
export const LEGACY_SOURCE_FIELDS = [
  'ID', '业务员', '材质', '款式', '补充描述', 'AI识别结果', '产品图', '删除标记', '创建时间', '创建日期',
]

export type LegacySourceRecord = { recordId: string; fields: Record<string, unknown> }

async function runCli(args: string[], timeout = 120_000) {
  const { stdout } = await execFileAsync('lark-cli.cmd', args, {
    shell: true,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    timeout,
    encoding: 'utf8',
  })
  return stdout
}

async function listSourcePage(offset: number, filterPath?: string) {
  const fieldArgs = LEGACY_SOURCE_FIELDS.flatMap((field) => ['--field-id', field])
  const filterArgs = filterPath ? ['--filter-json', `@${filterPath}`] : []
  const stdout = await runCli([
    'base', '+record-list',
    '--base-token', LEGACY_QUOTE_SOURCE_BASE_TOKEN,
    '--table-id', LEGACY_QUOTE_SOURCE_TABLE_ID,
    ...filterArgs,
    ...fieldArgs,
    '--offset', String(offset),
    '--limit', String(PAGE_SIZE),
    '--format', 'json',
    '--as', 'user',
  ])
  const parsed = parseBaseRecordListResponse(stdout)
  if (!parsed.ok) throw new Error(`legacy_source_list_failed_offset_${offset}`)
  return parsed.data
}

export async function loadSourceRecords(input: {
  createdDate?: string
  fromFile?: string
}): Promise<LegacySourceRecord[]> {
  if (input.fromFile) {
    const raw = await readFile(input.fromFile, 'utf8')
    const parsed = parseBaseRecordListResponse(raw)
    if (!parsed.ok) throw new Error('legacy_source_file_invalid')
    if (parsed.data.has_more) throw new Error('legacy_source_incomplete')
    return recordsFromLegacyBaseList(parsed.data)
  }
  let filterPath: string | undefined
  if (input.createdDate) {
    parseLegacyCreatedDate(input.createdDate)
    await mkdir('tmp', { recursive: true })
    await writeFile(FILTER_PATH, `${JSON.stringify(legacyCreatedDateFilter(input.createdDate), null, 2)}\n`, 'utf8')
    filterPath = FILTER_PATH
  }
  const records: LegacySourceRecord[] = []
  let offset = 0
  while (true) {
    const page = await listSourcePage(offset, filterPath)
    records.push(...recordsFromLegacyBaseList(page))
    if (!page.has_more || page.record_id_list.length === 0) break
    offset += page.record_id_list.length
  }
  return records
}

export async function resolveLegacyReviewDatabaseUrl() {
  const fromEnv = process.env.LEGACY_QUOTE_READ_MODEL_DATABASE_URL?.trim()
  if (fromEnv) return fromEnv
  try {
    const envFile = await readFile(LEGACY_READ_MODEL_ENV_PATH, 'utf8')
    const match = envFile.match(/^QUOTE_READ_MODEL_DATABASE_URL=(.+)$/m)
    const fallback = match?.[1]?.trim()
    if (fallback) return fallback
  } catch {
    // Fall through to the explicit env error.
  }
  throw new Error('LEGACY_QUOTE_READ_MODEL_DATABASE_URL is required.')
}

export async function loadLegacyReviewData(recordIds: string[]): Promise<Record<string, unknown>> {
  if (recordIds.length === 0) return {}
  const reviewPool = new Pool({ connectionString: await resolveLegacyReviewDatabaseUrl(), max: 1 })
  try {
    const byRecordId: Record<string, unknown> = {}
    const chunkSize = 500
    for (let index = 0; index < recordIds.length; index += chunkSize) {
      const chunk = recordIds.slice(index, index + chunkSize)
      const result = await reviewPool.query<{ record_id: string; review_data: unknown }>(
        `SELECT DISTINCT ON (record_id) record_id, review_data
           FROM quote_review_versions
          WHERE record_id = ANY($1::text[])
          ORDER BY record_id, imported_from_bitable ASC, version_id DESC`,
        [chunk],
      )
      for (const row of result.rows) byRecordId[row.record_id] = row.review_data
    }
    return byRecordId
  } finally {
    await reviewPool.end()
  }
}
