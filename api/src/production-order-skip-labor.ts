import { insertNewQuoteFieldUpdate } from './labor-outbox.js'
import { isGoldMaterial } from '../../shared/quote-calculation.js'
import { CONTRACT_WORKSPACE_ENTERED_AT_FIELD } from './labor-fields.js'

export const SKIP_LABOR_CONFIRMATION_KEY = 'skipLaborConfirmation'

export function skipLaborConfirmationAllowed(input: { material?: string | null; supplier?: string | null }) {
  const material = input.material?.trim() || ''
  const supplier = input.supplier?.trim() || ''
  return supplier.includes('易发配件') || isGoldMaterial(material)
}

export function assertSkipLaborConfirmationAllowed(input: { material?: string | null; supplier?: string | null }) {
  if (skipLaborConfirmationAllowed(input)) return
  throw Object.assign(new Error('production_order_labor_skip_unsupported'), { statusCode: 400 })
}

const issuedContractStatuses = new Set(['已下发', '已变更', '已撤回'])

type QueryClient = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }>
}

function payloadRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function productionPayloadSkipsLabor(payload: unknown) {
  return payloadRecord(payload)[SKIP_LABOR_CONFIRMATION_KEY] === true
}

export function skipLaborFeishuFields(contractStatus: string) {
  return { 确认工费状态: '审核通过', 合同状态: contractStatus }
}

export function resolveSkipLaborContractStatus(
  existingContractStatus: string | null | undefined,
  inboundContractStatus?: string | null,
) {
  const existing = existingContractStatus?.trim() || ''
  if (issuedContractStatuses.has(existing)) return existing
  const inbound = inboundContractStatus?.trim() || ''
  if (issuedContractStatuses.has(inbound)) return inbound
  return existing || inbound || '未下发'
}

export function resolveSkipLaborInbound(input: {
  skip: boolean
  existingLaborStatus?: string | null
  inboundLaborStatus?: string | null
  existingContractStatus?: string | null
  inboundContractStatus?: string | null
}) {
  if (!input.skip) return null
  const inboundLabor = input.inboundLaborStatus?.trim() || ''
  if (inboundLabor && inboundLabor !== '报价处理') return null
  const existingLabor = input.existingLaborStatus?.trim() || ''
  if (existingLabor && existingLabor !== '审核通过') return null
  const contractStatus = resolveSkipLaborContractStatus(input.existingContractStatus, input.inboundContractStatus)
  return {
    laborStatus: '审核通过',
    contractStatus,
    writeBack: inboundLabor !== '审核通过',
  }
}

export async function applySkipLaborConfirmationToQuotes(client: QueryClient, productionRecordId: string | null | undefined) {
  const recordId = productionRecordId?.trim() || null
  if (!recordId) return
  const quotes = await client.query(
    `SELECT pq.id, pq.feishu_record_id, pq.labor_status, pq.contract_status, l.id AS labor_id
       FROM production_quotes pq
       LEFT JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id AND l.deleted_at IS NULL
      WHERE pq.production_record_id = $1 AND pq.deleted_at IS NULL
      FOR UPDATE OF pq`,
    [recordId],
  )
  for (const row of quotes.rows) {
    const quoteId = String(row.id ?? '')
    if (!quoteId) continue
    await client.query(
      `UPDATE notifications
          SET feishu_status = 'not_applicable', read_at = COALESCE(read_at, now()),
              title = '工费确认已跳过', body = '该单已跳过工费确认，无需处理。'
        WHERE entity_id = $1
          AND notification_type = 'labor.order_created'
          AND delivery_channel = 'feishu'
          AND feishu_message_id IS NULL
          AND feishu_status IN ('pending', 'retrying')`,
      [typeof row.labor_id === 'string' ? row.labor_id : null],
    )
    const laborStatus = typeof row.labor_status === 'string' ? row.labor_status : null
    const contractStatus = resolveSkipLaborContractStatus(typeof row.contract_status === 'string' ? row.contract_status : null)
    await client.query(
      `UPDATE production_quotes
          SET payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{fields}',
                COALESCE(payload->'fields', '{}'::jsonb) || $2::jsonb, true)
        WHERE id = $1`,
      [quoteId, JSON.stringify({ [CONTRACT_WORKSPACE_ENTERED_AT_FIELD]: Date.now() })],
    )
    if (laborStatus === '审核通过' && (row.contract_status || '未下发') === contractStatus) continue
    const fields = skipLaborFeishuFields(contractStatus)
    await client.query(
      `UPDATE production_quotes
          SET labor_status = '审核通过',
              status = '审核通过',
              contract_status = $2,
              payload = jsonb_set(
                COALESCE(payload, '{}'::jsonb),
                '{fields}',
                COALESCE(payload->'fields', '{}'::jsonb) || $3::jsonb,
                true
              ),
              sync_status = 'pending'
        WHERE id = $1`,
      [quoteId, contractStatus, JSON.stringify(fields)],
    )
    await client.query(
      `UPDATE labor_fee_confirmations
          SET status = '审核通过', sync_status = 'pending'
        WHERE production_quote_id = $1 AND deleted_at IS NULL`,
      [quoteId],
    )
    await client.query(
      `UPDATE supplier_contracts
          SET status = $2, sync_status = 'pending'
        WHERE production_quote_id = $1 AND deleted_at IS NULL`,
      [quoteId, contractStatus],
    )
    const feishuRecordId = typeof row.feishu_record_id === 'string' ? row.feishu_record_id.trim() : ''
    if (!feishuRecordId) continue
    await insertNewQuoteFieldUpdate(client as Parameters<typeof insertNewQuoteFieldUpdate>[0], {
      laborId: typeof row.labor_id === 'string' ? row.labor_id : null,
      productionQuoteId: quoteId,
      recordId: feishuRecordId,
      fields,
    })
  }
}
