import assert from 'node:assert/strict'
import test from 'node:test'
import { encodeNotificationCursor, notificationCursor } from './notification-list-query.js'

test('notification cursors preserve database microseconds and stable tie-breaking ids', () => {
  const time = '2026-11-12 01:02:03.123456+00'
  const id = '11111111-1111-4111-8111-111111111111'
  assert.deepEqual(notificationCursor(encodeNotificationCursor(time, id)), { time, id })
  for (const bad of ['', 'bad', 'x'.repeat(501), encodeNotificationCursor('tomorrow', id), encodeNotificationCursor(time, 'wrong')]) {
    assert.equal(notificationCursor(bad), null)
  }
})
