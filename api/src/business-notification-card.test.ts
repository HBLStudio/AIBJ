import assert from 'node:assert/strict'
import test from 'node:test'
import { buildBusinessNotificationCard, formatNotificationTime } from './business-notification-card.js'

const input = {
  title: 'CAD 待确认',
  scope: '生产流程',
  body: '跟单已提交 CAD 图。\n下一步：请查看图纸并确认是否可生产。',
  recordLabel: '生产单 ID',
  recordId: 'f61f0007-e793-436b-8c19-16220adbacac',
  createdAt: '2026-10-26T02:05:09.000Z',
  actionUrl: 'https://aibj.example/production-orders/order-1',
  buttonLabel: '查看生产单',
} as const

test('business card uses a consistent Card 2.0 layout and keeps the full id outside the title', () => {
  const card = buildBusinessNotificationCard(input)
  assert.equal(card.schema, '2.0')
  assert.equal(card.header.title.content, 'CAD 待确认')
  assert.equal(card.header.subtitle.content, '尚达 PCM · 生产流程')
  assert.equal(card.header.template, 'blue')
  const serialized = JSON.stringify(card)
  assert.ok(serialized.includes(input.recordId))
  assert.ok(serialized.includes('2026-10-26 10:05:09'))
  assert.ok(serialized.includes('北京时间'))
  assert.ok(serialized.includes('通知时间'))
  assert.ok(serialized.includes(input.body.replace(/\n/g, '\\n')))
  assert.doesNotMatch(serialized, /lark_md|<at|"tag":"person"/)
  const button = card.body.elements.at(-1)
  assert.equal(button?.tag, 'button')
  assert.deepEqual(button?.behaviors, [{ type: 'open_url', default_url: input.actionUrl }])
})

test('timestamps are stable across retries, cross-day boundaries and invalid historic values', () => {
  assert.equal(formatNotificationTime(input.createdAt), '2026-10-26 10:05:09')
  assert.equal(formatNotificationTime('2026-10-25T18:05:09Z'), '2026-10-26 02:05:09')
  assert.equal(formatNotificationTime(new Date(input.createdAt)), formatNotificationTime(input.createdAt))
  for (const value of [null, undefined, '', 'invalid', new Date('invalid')]) {
    assert.equal(formatNotificationTime(value), '未记录')
  }
})

test('unsafe or missing links produce a readable fallback rather than a broken button', () => {
  for (const actionUrl of [null, '', 'javascript:alert(1)', 'not a url']) {
    const card = buildBusinessNotificationCard({ ...input, actionUrl })
    assert.equal(card.body.elements.some((item) => item.tag === 'button'), false)
    assert.match(JSON.stringify(card), /凭记录 ID/)
  }
})

test('all semantic tones share the same layout and literal user text', () => {
  for (const [tone, color] of [['info', 'blue'], ['success', 'green'], ['warning', 'orange'], ['danger', 'red']] as const) {
    const card = buildBusinessNotificationCard({ ...input, tone, body: '<at id=all> *原因* [链接](javascript:alert(1))' })
    assert.equal(card.header.template, color)
    assert.deepEqual(card.body.elements[0], { tag: 'div', element_id: 'notification_content', text: { tag: 'plain_text', content: '<at id=all> *原因* [链接](javascript:alert(1))' } })
    assert.equal(card.body.elements.length, 3)
  }
})
