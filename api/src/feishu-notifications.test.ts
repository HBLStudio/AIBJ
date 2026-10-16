import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { archiveQuoteComment, buildQuoteReviewCard, notificationPersonUnionId, notificationText } from './feishu-notifications.js'

test('archiveQuoteComment requires a jewelry Feishu record id', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM quote_comments')) {
        return {
          rows: [{
            id: 'comment-1',
            body: '备注',
            author_union_id: 'on-sales',
            author_name: '业务员',
            quote_id: 'quote-1',
            feishu_record_id: null,
            created_at: new Date('2026-09-10T08:00:00.000Z'),
          }],
          rowCount: 1,
        }
      }
      return { rows: [], rowCount: 0 }
    },
  } as unknown as Pool
  await assert.rejects(
    archiveQuoteComment(pool, loadConfig({
      NODE_ENV: 'test',
      FEISHU_COMMENT_TABLE_ID: 'tbl-comment',
      FEISHU_ROLE_BASE_TOKEN: 'base-token',
    }), 'comment-1'),
    /quote_feishu_record_missing/,
  )
})

test('bounds notification text from drifting payload values', () => {
  let deeplyNested: unknown = 'visible'
  for (let index = 0; index < 12; index += 1) deeplyNested = { value: deeplyNested }
  assert.equal(notificationText(deeplyNested), '')
  assert.equal(notificationText('x'.repeat(501)).length, 500)
  assert.equal(notificationText([null, { name: '业务员' }]), '业务员')
})

test('accepts only explicit or typed union ids from dynamic person fields', () => {
  assert.equal(notificationPersonUnionId([{ union_id: ' on-sales ' }]), 'on-sales')
  assert.equal(notificationPersonUnionId([{ id: 'on-sales' }]), null)
  assert.equal(notificationPersonUnionId([{ id: 'on-sales', id_type: 'union_id' }]), 'on-sales')
  assert.equal(notificationPersonUnionId([{ id: 'on-sales', idType: 'union_id' }]), 'on-sales')
  assert.equal(notificationPersonUnionId([{ union_id: 123, id: { value: 'on-sales' } }]), null)
  assert.equal(notificationPersonUnionId([{ open_id: 'ou-external' }]), null)
  assert.equal(notificationPersonUnionId([{ id: 'on-sales', id_type: 'open_id' }]), null)
  assert.equal(notificationPersonUnionId('on-sales'), null)
})

test('builds a review card with product image, quote fields and link', () => {
  const card = buildQuoteReviewCard({
    imageKey: 'img_v3_product',
    recordId: 'rec-1',
    style: '戒指',
    material: 'S925',
    salesperson: '业务员甲',
    submittedAt: '2026-09-01T01:00:00.000Z',
    actionUrl: 'https://aibj.example/quotes/rec-1',
  }) as { schema: string; header: { title: { content: string }; subtitle: { content: string } }; body: { elements: Array<Record<string, unknown>> } }
  assert.equal(card.schema, '2.0')
  assert.match(card.header.title.content, /报价待审核.*09-01 09:00.*rec-1/)
  assert.equal(card.header.subtitle.content, '业务员已提交报价，请及时处理')
  assert.equal(card.body.elements[0]?.tag, 'img')
  assert.equal(card.body.elements[0]?.img_key, 'img_v3_product')
  assert.equal(card.body.elements[1]?.tag, 'div')
  assert.equal(card.body.elements[1]?.text_size, 'heading')
  assert.equal((card.body.elements[1]?.fields as Array<{ text: { content: string } }>)[0]?.text.content, "材质\n<text_tag color='blue'>S925</text_tag>")
  assert.deepEqual(card.body.elements[2]?.behaviors, [{ type: 'open_url', default_url: 'https://aibj.example/quotes/rec-1' }])
})

test('builds a review card without an image when no image is available', () => {
  const card = buildQuoteReviewCard({ imageKey: null, recordId: 'rec-1', style: '', material: '', salesperson: '', submittedAt: '2026-09-01T01:00:00.000Z', actionUrl: 'https://aibj.example/quotes/1' }) as { body: { elements: Array<Record<string, unknown>> } }
  assert.equal(card.body.elements[0]?.tag, 'div')
  assert.equal(card.body.elements.length, 2)
})

test('shows salesperson name and never uses card at or person ids', async () => {
  const card = buildQuoteReviewCard({ imageKey: null, recordId: 'rec-1', style: '套链', material: '10K', salesperson: '黄彬琳', submittedAt: '2026-09-01T01:00:00.000Z', actionUrl: 'https://aibj.example/quotes/1' }) as { body: { elements: Array<Record<string, unknown>> } }
  const fields = card.body.elements[0]?.fields as Array<{ text: { tag: string; content: string } }>
  assert.equal(fields[2]?.text.tag, 'plain_text')
  assert.equal(fields[2]?.text.content, '业务员\n黄彬琳')
  assert.doesNotMatch(JSON.stringify(card), /<at[\s/>]|"tag":"person"/)
  const source = await notificationSource()
  assert.doesNotMatch(source, /<at id/)
})

test('notification query reads quote payload rather than a non-existent notification payload', async () => {
  const source = await notificationSource()
  assert.match(source, /q\.payload AS quote_payload/)
  assert.doesNotMatch(source, /n\.payload/)
  assert.match(source, /quotePayloadFields\(notification\.quote_payload\)/)
})

test('notification projection keeps single-select role fields when Feishu rejects user-field conversion', async () => {
  const source = await notificationSource()
  assert.match(source, /error\.message !== 'UserFieldConvFail'/)
  assert.match(source, /fieldsWithoutPeople/)
  assert.match(source, /通知发起角色: projection\.startRole/)
  assert.match(source, /通知接收角色: projection\.receiveRole/)
})

test('notification projection writes a sender only when it is a local union-id user', async () => {
  const source = await notificationSource()
  assert.ok(source.includes("u.name = q.payload #>> '{fields,业务员,0,name}'"))
  assert.ok(source.includes('COUNT(*) FROM users same_name'))
  assert.ok(source.includes('LEFT JOIN LATERAL'))
})

test('Feishu senders enforce the Feishu delivery channel', async () => {
  const source = await notificationSource()
  assert.equal((source.match(/delivery_channel = 'feishu'/g) ?? []).length >= 5, true)
})

test('notification projection uses the comment id rather than the recipient union id', async () => {
  const source = await notificationSource()
  assert.ok(source.includes("row.dedupe_key.split(':')[1]"))
  assert.ok(!source.includes("row.dedupe_key.split(':')[2]"))
})

test('recognition success notifications target the salesperson and use the async sender', async () => {
  const source = await notificationSource()
  assert.match(source, /quote\.recognition_success/)
  assert.match(source, /sendQuoteRecognitionSuccessNotification/)
  assert.match(source, /feishuTextNotificationUuid\('quote\.recognition_success'/)
})

test('notification type sync writes every supported type, including recognition success', async () => {
  const source = await notificationSource()
  assert.match(source, /export async function syncNotificationTypesToFeishu/)
  assert.match(source, /Object\.keys\(notificationTypeDefinitions\)/)
  assert.match(source, /'labor.submit_review'/)
  assert.match(source, /'quote.urgent'/)
  assert.match(source, /'labor.urgent'/)
  assert.match(source, /报价待审核（加急）/)
  assert.match(source, /template: input\.urgent \? 'red' : 'blue'/)
  assert.match(source, /sendMessageUrgentApp/)
  assert.match(source, /searchParams\.set\('user_id_type', 'union_id'\)/)
  assert.match(source, /\/urgent_app/)
  assert.match(source, /messages\/\$\{encodeURIComponent\(messageId\)\}\/urgent_app[\s\S]{0,160}method: 'PATCH'/)
  assert.doesNotMatch(source, /messages\/\$\{encodeURIComponent\(messageId\)\}\/urgent_app[\s\S]{0,160}method: 'POST'/)
  assert.match(source, /'labor.order_created'/)
  assert.match(source, /'labor.approve'/)
  assert.match(source, /'labor.return_to_follower': \{ name: '工费退回跟单', startRole: '报价员', receiveRole: '跟单员'/)
  assert.match(source, /'labor.supplier_contract'/)
  assert.match(source, /'quote.approved_updated'/)
  assert.match(source, /quote\.approve', 'quote\.return', 'quote\.transfer', 'quote\.approved_updated/)
  assert.match(source, /relatedRecordType: '工费确认记录'/)
  assert.match(source, /LEFT JOIN labor_fee_confirmations/)
  assert.match(source, /loadNotificationProductImage/)
})

test('text notification senders return the newly sent message id', async () => {
  const source = await notificationSource()
  assert.match(source, /let messageId = notification\.feishu_message_id/)
  assert.match(source, /return messageId/)
})

test('comment archiving uploads local attachments and updates existing records', async () => {
  const source = await notificationSource()
  assert.match(source, /quote_comment_attachments ca/)
  assert.match(source, /uploadBitableFile\(config/)
  assert.match(source, /备注附件: attachmentTokens/)
  assert.match(source, /updateBitableRecord\(config, baseToken, tableId/)
})

async function notificationSource() {
  const { readFile } = await import('node:fs/promises')
  return (await Promise.all(['feishu-notifications.ts', 'feishu-notification-delivery.ts', 'feishu-notification-projection.ts', 'feishu-comment-archive.ts'].map((name) => readFile(new URL(name, import.meta.url), 'utf8')))).join('\n')
}
