import assert from 'node:assert/strict'
import test from 'node:test'
import { resultNotification, writeNotification } from './notification-writer.js'

test('resultNotification creates readable success and failure messages', () => {
  assert.deepEqual(resultNotification({
    recipientUnionId: 'union-1',
    action: 'quote.submit_review',
    label: '提交审核',
    ok: true,
    entityId: 'quote-1',
  }), {
    recipientUnionId: 'union-1',
    notificationType: 'action.success',
    title: '提交审核成功',
    body: '提交审核已完成。',
    entityType: 'quote',
    entityId: 'quote-1',
    actionUrl: undefined,
    dedupeKey: 'action.success:quote.submit_review:quote-1',
  })
  assert.equal(resultNotification({
    recipientUnionId: 'union-1',
    action: 'quote.save',
    label: '保存报价',
    ok: false,
  }).title, '保存报价失败')
  assert.equal(resultNotification({
    recipientUnionId: 'union-1',
    action: 'labor.save',
    label: '保存工费',
    ok: true,
    entityId: 'labor-1',
    entityType: 'labor_fee_confirmation',
  }).entityType, 'labor_fee_confirmation')
  assert.equal(resultNotification({
    recipientUnionId: 'union-1',
    action: 'quote.save',
    label: '保存报价',
    ok: true,
  }).entityType, 'quote')
})

test('writeNotification is recipient-safe and idempotently updates the center entry', async () => {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const client = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      return { rows: [{ id: 'notification-1' }] }
    },
  } as never
  assert.equal(await writeNotification(client, resultNotification({
    recipientUnionId: ' union-1 ',
    action: 'quote.save',
    label: '保存报价',
    ok: true,
    entityId: 'quote-1',
  })), 'notification-1')
  assert.equal(calls.length, 1)
  assert.match(calls[0]!.sql, /ON CONFLICT \(recipient_union_id, dedupe_key\)/)
  assert.equal(calls[0]!.values?.[0], 'union-1')
  assert.equal(calls[0]!.values?.[8], 'system')
  assert.equal(await writeNotification(client, resultNotification({
    recipientUnionId: '   ',
    action: 'quote.save',
    label: '保存报价',
    ok: false,
  })), null)
  assert.equal(calls.length, 1)
})

test('marks Feishu delivery separately from the in-app notification center', async () => {
  const calls: Array<{ values?: unknown[] }> = []
  const client = { query: async (_sql: string, values?: unknown[]) => { calls.push({ values }); return { rows: [{ id: 'notification-2' }] } } } as never
  await writeNotification(client, {
    recipientUnionId: 'union-2', notificationType: 'quote.submit_review', title: '待审核',
    deliveryChannel: 'feishu', dedupeKey: 'quote.submit_review:quote-2:1',
  })
  assert.equal(calls[0]?.values?.[8], 'feishu')
})
