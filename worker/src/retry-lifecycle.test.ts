import assert from 'node:assert/strict'
import test from 'node:test'
import { persistDeadLetterNotifications, persistRetryingNotification } from './retry-lifecycle.js'

test('retry notifications use human-readable job labels instead of raw types', async () => {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params })
      if (sql.includes('FROM quotes')) return { rows: [{ union_id: 'on-sales', entity_id: 'quote-1' }] }
      return { rows: [{ id: 'notification-1' }] }
    },
  }
  await persistRetryingNotification(client as never, {
    id: 'job-1', job_type: 'feishu.quote.sync', payload: { recordId: 'rec-1' }, attempts: 1,
  }, 'external_request_timeout')
  const notification = calls.find((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(notification?.params?.[2], '自动重试中')
  assert.equal(notification?.params?.[3], '报价同步未完成，正在进行第 1/5 次自动重试。原因：飞书请求超时')
  assert.equal(notification?.params?.[6], '/quotes/rec-1')
  assert.doesNotMatch(String(notification?.params?.[3]), /feishu\.quote\.sync/)
})

test('dead-letter notifications hide job types and keep a request id', async () => {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params })
      if (sql.includes('FROM quotes')) return { rows: [{ union_id: 'on-sales', entity_id: 'quote-1' }] }
      if (sql.includes('FROM alert_aggregates') || sql.includes('INSERT INTO alert_aggregates') || sql.includes('UPDATE alert_aggregates')) {
        return { rows: [{ id: 'agg-1', occurrence_count: 1 }], rowCount: 1 }
      }
      return { rows: [{ id: 'notification-1' }] }
    },
  }
  await persistDeadLetterNotifications(client as never, {
    id: 'job-9', job_type: 'feishu.quote.sync', payload: { recordId: 'rec-1' }, attempts: 6,
  }, 'RecordIdNotFound')
  const notification = calls.find((item) => item.sql.includes('INSERT INTO notifications') && item.params?.[2] === '同步失败')
  assert.match(String(notification?.params?.[3]), /报价同步已连续失败 6 次/)
  assert.match(String(notification?.params?.[3]), /飞书记录不存在/)
  assert.match(String(notification?.params?.[3]), /请求 ID：job-9/)
  assert.doesNotMatch(String(notification?.params?.[3]), /feishu\.quote\.sync/)
})
