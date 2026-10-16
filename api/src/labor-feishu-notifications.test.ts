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

test('builds a labor review card with product image, sku and link', () => {
  const card = buildLaborReviewCard({
    imageKey: 'img_v3_labor',
    recordId: 'GSR1547-18K-6-2.5U',
    sku: 'GSR1547-18K-6-2.5U',
    material: 'S925',
    style: '戒指',
    quoter: '黄晓玲',
    submittedAt: '2026-09-15T01:00:00.000Z',
    actionUrl: 'https://aibj.example/labor-fee/recv-1',
  }) as { schema: string; header: { title: { content: string }; subtitle: { content: string }; template: string }; body: { elements: Array<Record<string, unknown>> } }
  assert.equal(card.schema, '2.0')
  assert.match(card.header.title.content, /工费待审核.*09-15 09:00.*GSR1547-18K-6-2.5U/)
  assert.equal(card.header.subtitle.content, '报价员已提交工费，请及时处理')
  assert.equal(card.header.template, 'orange')
  assert.equal(card.body.elements[0]?.tag, 'img')
  assert.equal(card.body.elements[0]?.img_key, 'img_v3_labor')
  const fields = card.body.elements[1]?.fields as Array<{ text: { tag: string; content: string } }>
  assert.equal(fields[0]?.text.content, "SKU\n<text_tag color='blue'>GSR1547-18K-6-2.5U</text_tag>")
  assert.equal(fields[1]?.text.content, "材质·款式\n<text_tag color='green'>S925 · 戒指</text_tag>")
  assert.equal(fields[2]?.text.tag, 'plain_text')
  assert.equal(fields[2]?.text.content, '报价员\n黄晓玲')
  assert.deepEqual(card.body.elements[2]?.behaviors, [{ type: 'open_url', default_url: 'https://aibj.example/labor-fee/recv-1' }])
})

test('urgent labor review card uses red header and 加急 copy', () => {
  const card = buildLaborReviewCard({
    imageKey: null,
    recordId: 'GSR1547-18K-6-2.5U',
    sku: 'GSR1547-18K-6-2.5U',
    material: 'S925',
    style: '戒指',
    quoter: '黄晓玲',
    submittedAt: '2026-09-15T01:00:00.000Z',
    actionUrl: 'https://aibj.example/labor-fee/recv-1',
    urgent: true,
  }) as { header: { title: { content: string }; subtitle: { content: string }; template: string } }
  assert.match(card.header.title.content, /工费待审核（加急）/)
  assert.equal(card.header.subtitle.content, '报价员已加急提交工费，请尽快处理')
  assert.equal(card.header.template, 'red')
})

test('builds a labor review card without an image and never uses card at or person ids', () => {
  const card = buildLaborReviewCard({
    imageKey: null,
    recordId: '工费',
    sku: '',
    material: '',
    style: '',
    quoter: '黄晓玲',
    submittedAt: '2026-09-15T01:00:00.000Z',
    actionUrl: 'https://aibj.example/labor-fee/labor-1',
  }) as { body: { elements: Array<Record<string, unknown>> } }
  assert.equal(card.body.elements[0]?.tag, 'div')
  assert.equal(card.body.elements.length, 2)
  assert.doesNotMatch(JSON.stringify(card), /<at[\s/>]|"tag":"person"/)
})

test('builds a labor order-created card with salesperson, requirements and green header', () => {
  const card = buildLaborOrderCreatedCard({
    imageKey: 'img_v3_labor',
    recordId: 'GSR1547-18K-6-2.5U',
    sku: 'GSR1547-18K-6-2.5U',
    material: 'S925',
    style: '戒指',
    salesperson: '黄梦林',
    orderedAt: '2026-09-16T01:00:00.000Z',
    requirements: '18K白 高品质',
    actionUrl: 'https://aibj.example/labor-fee/recv-1',
  }) as { schema: string; header: { title: { content: string }; subtitle: { content: string }; template: string }; body: { elements: Array<Record<string, unknown>> } }
  assert.equal(card.schema, '2.0')
  assert.match(card.header.title.content, /工费待处理.*09-16 09:00.*GSR1547-18K-6-2.5U/)
  assert.equal(card.header.subtitle.content, '跟单已提交工费确认，请及时处理')
  assert.equal(card.header.template, 'green')
  assert.equal(card.body.elements[0]?.tag, 'img')
  const fields = card.body.elements[1]?.fields as Array<{ text: { tag: string; content: string } }>
  assert.equal(fields[2]?.text.content, '业务员\n黄梦林')
  assert.match(fields[3]?.text.content ?? '', /^下单时间\n/)
  assert.equal(card.body.elements[2]?.tag, 'div')
  assert.equal((card.body.elements[2]?.text as { content: string }).content, '生产要求\n18K白 高品质')
  assert.deepEqual(card.body.elements[3]?.behaviors, [{ type: 'open_url', default_url: 'https://aibj.example/labor-fee/recv-1' }])
  assert.doesNotMatch(JSON.stringify(card), /<at[\s/>]|"tag":"person"/)
})

test('omits empty production requirements and truncates long ones', () => {
  const empty = buildLaborOrderCreatedCard({
    imageKey: null,
    recordId: '工费',
    sku: '',
    material: '',
    style: '',
    salesperson: '黄梦林',
    orderedAt: '2026-09-16T01:00:00.000Z',
    requirements: '  ',
    actionUrl: 'https://aibj.example/labor-fee/labor-1',
  }) as { body: { elements: Array<Record<string, unknown>> } }
  assert.equal(empty.body.elements.length, 2)
  assert.equal(empty.body.elements[0]?.tag, 'div')
  assert.equal(empty.body.elements[1]?.tag, 'button')

  const long = buildLaborOrderCreatedCard({
    imageKey: null,
    recordId: '工费',
    sku: '',
    material: '',
    style: '',
    salesperson: '黄梦林',
    orderedAt: '2026-09-16T01:00:00.000Z',
    requirements: '要'.repeat(200),
    actionUrl: 'https://aibj.example/labor-fee/labor-1',
  }) as { body: { elements: Array<Record<string, unknown>> } }
  const requirements = (long.body.elements[1]?.text as { content: string }).content
  assert.match(requirements, /^生产要求\n/)
  assert.equal(requirements.length, '生产要求\n'.length + 160)
  assert.equal(requirements.endsWith('…'), true)
})

test('builds labor outcome cards with actor, reason and contract link', () => {
  const approved = buildLaborOutcomeCard({
    kind: 'labor.approve',
    imageKey: 'img_v3_labor',
    recordId: 'GSR1547-18K-6-2.5U',
    sku: 'GSR1547-18K-6-2.5U',
    material: 'S925',
    style: '戒指',
    actor: '老板甲',
    actedAt: '2026-09-16T01:00:00.000Z',
    actionUrl: 'https://aibj.example/labor-fee/recv-1',
  }) as { schema: string; header: { title: { content: string }; subtitle: { content: string }; template: string }; body: { elements: Array<Record<string, unknown>> } }
  assert.equal(approved.schema, '2.0')
  assert.match(approved.header.title.content, /工费已确认.*09-16 09:00.*GSR1547-18K-6-2.5U/)
  assert.equal(approved.header.subtitle.content, '老板已审核通过工费')
  assert.equal(approved.header.template, 'green')
  const approvedFields = approved.body.elements[1]?.fields as Array<{ text: { content: string } }>
  assert.equal(approvedFields[2]?.text.content, '审核人\n老板甲')
  assert.deepEqual(approved.body.elements[2]?.behaviors, [{ type: 'open_url', default_url: 'https://aibj.example/labor-fee/recv-1' }])

  const returned = buildLaborOutcomeCard({
    kind: 'labor.return',
    imageKey: null,
    recordId: '工费',
    sku: '',
    material: '',
    style: '',
    actor: '老板甲',
    actedAt: '2026-09-16T01:00:00.000Z',
    reason: '工费偏高',
    actionUrl: 'https://aibj.example/labor-fee/labor-1',
  }) as { header: { template: string }; body: { elements: Array<Record<string, unknown>> } }
  assert.equal(returned.header.template, 'red')
  assert.equal((returned.body.elements[1]?.text as { content: string }).content, '原因\n工费偏高')
  assert.equal((returned.body.elements[2]?.text as { content: string }).content, '查看工费')
  assert.doesNotMatch(JSON.stringify(returned), /<at[\s/>]|"tag":"person"/)

  const returnedToFollower = buildLaborOutcomeCard({
    kind: 'labor.return_to_follower',
    imageKey: null,
    recordId: 'GZE103-14K-5MM-S',
    sku: 'GZE103-14K-5MM-S',
    material: '',
    style: '',
    actor: '黄晓玲',
    actedAt: '2026-09-17T02:38:00.000Z',
    reason: '需补充报价成本信息',
    actionUrl: 'https://aibj.example/labor-fee/recv-1',
  }) as { header: { title: { content: string }; subtitle: { content: string }; template: string }; body: { elements: Array<Record<string, unknown>> } }
  assert.equal(returnedToFollower.header.template, 'red')
  assert.match(returnedToFollower.header.title.content, /工费已退回跟单/)
  assert.equal(returnedToFollower.header.subtitle.content, '报价员已退回跟单，请及时处理')
  assert.doesNotMatch(returnedToFollower.header.subtitle.content, /老板/)
  const followerFields = returnedToFollower.body.elements[0]?.fields as Array<{ text: { content: string } }>
  assert.equal(followerFields[2]?.text.content, '处理人\n黄晓玲')
  assert.equal((returnedToFollower.body.elements[1]?.text as { content: string }).content, '原因\n需补充报价成本信息')

  const contract = buildLaborOutcomeCard({
    kind: 'labor.supplier_contract',
    imageKey: null,
    recordId: 'GSR1547-18K-6-2.5U',
    sku: 'GSR1547-18K-6-2.5U',
    material: 'S925',
    style: '戒指',
    actor: '老板甲',
    actedAt: '2026-09-16T01:00:00.000Z',
    actionUrl: 'https://aibj.example/supplier-contracts/recv-1',
  }) as { header: { title: { content: string }; template: string }; body: { elements: Array<Record<string, unknown>> } }
  assert.equal(contract.header.template, 'blue')
  assert.match(contract.header.title.content, /工费已进入合同下单/)
  assert.equal(contract.body.elements[1]?.element_id, 'open_contract')
  assert.equal((contract.body.elements[1]?.text as { content: string }).content, '查看合同')
  assert.deepEqual(contract.body.elements[1]?.behaviors, [{ type: 'open_url', default_url: 'https://aibj.example/supplier-contracts/recv-1' }])
})
