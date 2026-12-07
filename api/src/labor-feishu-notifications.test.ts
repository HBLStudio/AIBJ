import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { buildLaborOrderCreatedCard, buildLaborOutcomeCard, buildLaborReviewCard, sendLaborOrderCreatedNotification } from './labor-feishu-notifications.js'

test('does not send a queued labor reminder after labor confirmation is skipped', async () => {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params })
      if (sql.includes('FROM notifications n')) {
        return { rows: [{
          id: 'notification-1',
          recipient_union_id: 'on-quoter',
          action_url: 'https://aibj.example/labor-fee/recv-1',
          feishu_message_id: null,
          feishu_image_key: null,
          created_at: '2026-10-15T09:01:00.000Z',
          labor_id: 'labor-1',
          feishu_record_id: 'recv-1',
          quote_payload: { fields: { SKU: 'LZR30-P' } },
          quoter_name: '测试报价员',
          labor_status: '审核通过',
          labor_confirmation_status: '审核通过',
          skip_labor_confirmation: true,
        }] }
      }
      return { rows: [] }
    },
  } as unknown as Pool

  const result = await sendLaborOrderCreatedNotification(pool, {
    WEB_BASE_URL: 'https://aibj.example',
  } as AppConfig, 'notification-1')

  assert.equal(result, undefined)
  const cancelled = calls.find((item) => item.sql.includes("SET feishu_status = 'not_applicable'"))
  assert.ok(cancelled)
  assert.match(cancelled.sql, /title = '工费确认已跳过'/)
  assert.deepEqual(cancelled.params, ['notification-1'])
})

const product = {
  imageKey: 'img_v3_labor', recordId: 'labor-uuid-1', sku: 'SKU-001', material: 'S925', style: '戒指',
  actionUrl: 'https://aibj.example/labor-fee/labor-uuid-1',
}

function fieldText(card: { body: { elements: Array<Record<string, unknown>> } }) {
  return card.body.elements.find((item) => item.element_id === 'business_fields')?.fields as Array<{ text: { content: string } }>
}

test('labor review cards use shared layout with real ID and Beijing time', () => {
  const card = buildLaborReviewCard({ ...product, quoter: '报价员甲', submittedAt: '2026-09-15T01:00:00Z' })
  assert.equal(card.schema, '2.0')
  assert.equal(card.header.title.content, '工费待审核')
  assert.equal(card.header.subtitle.content, '尚达 PCM · 工费审核')
  assert.equal(card.header.template, 'blue')
  assert.equal(card.body.elements[0]?.img_key, 'img_v3_labor')
  assert.equal(fieldText(card)[0]?.text.content, 'SKU\nSKU-001')
  assert.equal(fieldText(card)[2]?.text.content, '报价员\n报价员甲')
  assert.match(JSON.stringify(card), /2026-09-15 09:00:00/)
  assert.match(JSON.stringify(card), /工费 ID.*labor-uuid-1/)
  assert.deepEqual(card.body.elements.at(-1)?.behaviors, [{ type: 'open_url', default_url: product.actionUrl }])
  const urgent = buildLaborReviewCard({ ...product, quoter: '', submittedAt: '2026-09-15T01:00:00Z', urgent: true })
  assert.equal(urgent.header.template, 'red')
  assert.match(urgent.header.title.content, /加急/)
})

test('new labor cards show requirements and an accurate next step', () => {
  const card = buildLaborOrderCreatedCard({ ...product, salesperson: '业务员甲', orderedAt: '2026-09-16T01:00:00Z', requirements: '18K白 高品质' })
  assert.equal(card.header.title.content, '工费待报价处理')
  assert.equal(card.header.template, 'blue')
  assert.equal(fieldText(card)[2]?.text.content, '业务员\n业务员甲')
  assert.match(JSON.stringify(card), /生产要求.*18K白 高品质/)
  assert.match(JSON.stringify(card), /完善工费后提交老板审核/)
})

test('empty requirements are omitted and long ones visibly truncated', () => {
  const input = { ...product, imageKey: null, salesperson: '', orderedAt: '2026-09-16T01:00:00Z' }
  assert.doesNotMatch(JSON.stringify(buildLaborOrderCreatedCard({ ...input, requirements: '  ' })), /生产要求/)
  const card = buildLaborOrderCreatedCard({ ...input, requirements: '要'.repeat(200) })
  const section = card.body.elements.find((item) => String(item.element_id).startsWith('section_'))?.text as { content: string }
  assert.equal(section.content.length, '生产要求\n'.length + 160)
  assert.equal(section.content.endsWith('…'), true)
})

test('labor outcomes keep full reasons and use semantic colors with contract navigation', () => {
  const input = { ...product, actor: '审核人甲', actedAt: '2026-09-16T01:00:00Z' }
  const approved = buildLaborOutcomeCard({ ...input, kind: 'labor.approve' })
  assert.equal(approved.header.title.content, '工费审核已通过')
  assert.equal(approved.header.template, 'green')
  assert.equal(fieldText(approved)[2]?.text.content, '审核人\n审核人甲')
  for (const kind of ['labor.return', 'labor.return_to_follower'] as const) {
    const reason = '原始原因'.repeat(80)
    const card = buildLaborOutcomeCard({ ...input, kind, reason })
    assert.equal(card.header.template, 'orange')
    assert.ok(JSON.stringify(card).includes(reason))
    assert.match(JSON.stringify(card), /下一步：/)
  }
  const contract = buildLaborOutcomeCard({ ...input, kind: 'labor.supplier_contract', actionUrl: 'https://aibj.example/supplier-contracts/contract-1' })
  assert.equal(contract.header.subtitle.content, '尚达 PCM · 合同下单')
  assert.match(JSON.stringify(contract), /关联工费 ID/)
  assert.deepEqual(contract.body.elements.at(-1)?.behaviors, [{ type: 'open_url', default_url: 'https://aibj.example/supplier-contracts/contract-1' }])
  assert.doesNotMatch(JSON.stringify(contract), /<at[\s/>]|"tag":"person"/)
})
