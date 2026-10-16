import { parseRecognitionResult } from '../../shared/recognition.js'
import { kGoldPlainChainQuoteFields, type KGoldPlainChainSnapshot } from '../../shared/k-gold-plain-chain.js'
import { lookupKGoldPlainChainByBusinessId } from './k-gold-plain-chain-match.js'

type Queryable = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>
}

export function mergeKGoldPlainChainCatalogFields(
  fields: Record<string, unknown>,
  snapshot: KGoldPlainChainSnapshot,
  castingWeight?: string,
) {
  const catalog = kGoldPlainChainQuoteFields(snapshot)
  const nextWeight = castingWeight?.trim() || String(catalog.倒模重量 ?? '')
  fields.触发识别 = false
  fields.跳过确认工费 = catalog.跳过确认工费
  fields.上架款K金素链 = catalog.上架款K金素链
  fields.半成品重量 = catalog.半成品重量
  if (nextWeight) fields.倒模重量 = nextWeight
  const previous = parseRecognitionResult(fields.识别结果)
  const catalogRecognition = parseRecognitionResult(catalog.识别结果) ?? {}
  fields.识别结果 = JSON.stringify({
    ...(previous ?? {}),
    ...catalogRecognition,
    ...(nextWeight ? { 倒模重量: nextWeight } : {}),
  })
}

export async function applyKGoldPlainChainCatalogSelection(
  client: Queryable,
  fields: Record<string, unknown>,
  businessId: string,
  castingWeight?: string,
): Promise<KGoldPlainChainSnapshot> {
  const snapshot = await lookupKGoldPlainChainByBusinessId(client, businessId)
  if (!snapshot) throw new Error('k_gold_plain_chain_not_found')
  mergeKGoldPlainChainCatalogFields(fields, snapshot, castingWeight)
  return snapshot
}
