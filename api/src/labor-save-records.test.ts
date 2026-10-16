import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {
  enqueuePendingLaborSaveRecords,
  insertLaborSaveRecord,
  LABOR_SAVE_RELATED_RECORD_TYPE,
  laborSaveRecordFeishuFields,
  writeLaborSaveRecord,
} from './labor-save-records.js'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'

test('labor save archive projects as 工费确认记录 onto the shared Feishu save table', () => {
  const fields = laborSaveRecordFeishuFields({
    saveRecordId: 'save-1',
    action: 'labor.fields.save',
    beforeValue: { 工费: 10 },
    afterValue: { 工费: 20 },
    relatedRecordId: 'recvuHp6nUcvZH',
    actorUnionId: 'on_boss',
    savedAt: 1_725_000_000_000,
  })
  assert.equal(LABOR_SAVE_RELATED_RECORD_TYPE, '工费确认记录')
  assert.deepEqual(fields, {
    保存时间: 1_725_000_000_000,
    保存前数据: JSON.stringify({ action: 'labor.fields.save', data: { 工费: 10 } }),
    保存后数据: JSON.stringify({ action: 'labor.fields.save', data: { 工费: 20 } }),
    保存人: [{ id: 'on_boss' }],
    保存记录ID: 'save-1',
    关联记录类型: '工费确认记录',
    关联记录ID: 'recvuHp6nUcvZH',
  })
  assert.equal(JSON.stringify(fields).includes('珠宝报价记录'), false)
})

test('insertLaborSaveRecord locks the labor row, versions from MAX, and stays local', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql.includes('FOR UPDATE OF l')) return { rows: [{ feishu_record_id: 'recvuHp6nUcvZH' }] }
      if (sql.includes('MAX(version)')) return { rows: [{ version: 3 }] }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-save' }] }
      return { rows: [], rowCount: 1 }
    },
  }
  const saveRecordId = await insertLaborSaveRecord(client as never, {
    laborId: 'labor-1',
    actorId: 'user-1',
    action: 'labor.detail.save',
    beforeValue: { rows: [] },
    afterValue: { rows: [{ name: '链条' }] },
  })
  assert.match(saveRecordId, /^[0-9a-f-]{36}$/)
  assert.equal(queries.some(({ sql }) => sql.includes('FOR UPDATE OF l') && sql.includes('pq.feishu_record_id')), true)
  const insert = queries.find(({ sql }) => sql.includes('INSERT INTO labor_save_records'))
  assert.equal(insert?.params?.[1], 'labor-1')
  assert.equal(insert?.params?.[3], 'labor.detail.save')
  assert.equal(insert?.params?.[4], 3)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.labor.save-record'")), false)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'feishu.labor.save-record'), false)
})

test('insertLaborSaveRecord skips Feishu projection when the new quote has no record id yet', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql.includes('FOR UPDATE OF l')) return { rows: [{ feishu_record_id: null }] }
      if (sql.includes('MAX(version)')) return { rows: [{ version: 1 }] }
      return { rows: [], rowCount: 1 }
    },
  }
  await insertLaborSaveRecord(client as never, {
    laborId: 'labor-pending',
    actorId: 'user-1',
    action: 'labor.fields.save',
    beforeValue: {},
    afterValue: { 修改供应商: '新供应商' },
  })
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO labor_save_records')), true)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.labor.save-record'")), false)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'feishu.labor.save-record'), false)
})

test('enqueuePendingLaborSaveRecords is a no-op after log tables stayed local', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql.includes('FROM labor_fee_confirmations WHERE production_quote_id')) return { rows: [{ id: 'labor-new' }] }
      if (sql.includes('FROM labor_save_records')) return { rows: [{ id: 'save-a' }, { id: 'save-b' }] }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-pending' }] }
      return { rows: [], rowCount: 1 }
    },
  }
  await enqueuePendingLaborSaveRecords(client as never, 'pq-new')
  assert.equal(queries.length, 0)
})

test('writeLaborSaveRecord treats a missing archive as a permanent lookup miss', async () => {
  const pool = {
    async query() {
      return { rows: [] }
    },
  } as unknown as Pick<Pool, 'query'>
  await assert.rejects(
    writeLaborSaveRecord(pool, { FEISHU_ROLE_BASE_TOKEN: 'base' } as AppConfig, 'missing-id'),
    /labor_save_record_not_found/,
  )
})

test('writeLaborSaveRecord returns an already-synced Feishu record without rewriting', async () => {
  const queries: string[] = []
  const pool = {
    async query(sql: string) {
      queries.push(sql)
      return { rows: [{ labor_fee_confirmation_id: 'labor-1', actor_id: null, action: 'labor.fields.save', before_value: {}, after_value: {}, feishu_record_id: 'rec-save-1' }] }
    },
  } as unknown as Pick<Pool, 'query'>
  const recordId = await writeLaborSaveRecord(pool, { FEISHU_ROLE_BASE_TOKEN: 'base' } as AppConfig, 'save-1')
  assert.equal(recordId, 'rec-save-1')
  assert.equal(queries.length, 1)
})

test('writeLaborSaveRecord fails permanently when the labor Feishu record id is missing', async () => {
  const pool = {
    async query(sql: string) {
      if (sql.includes('FROM labor_save_records')) {
        return { rows: [{ labor_fee_confirmation_id: 'labor-1', actor_id: null, action: 'labor.fields.save', before_value: {}, after_value: {}, feishu_record_id: null }] }
      }
      return { rows: [{ feishu_record_id: null }] }
    },
  } as unknown as Pick<Pool, 'query'>
  await assert.rejects(
    writeLaborSaveRecord(pool, { FEISHU_ROLE_BASE_TOKEN: 'base' } as AppConfig, 'save-1'),
    /labor_feishu_record_missing/,
  )
})

test('worker completes leftover labor save-record jobs without writing Feishu', () => {
  const source = fs.readFileSync(new URL('../../worker/src/job-handlers.ts', import.meta.url), 'utf8')
  assert.match(source, /isRetiredFeishuLogProjectionJob/)
  assert.match(source, /Ignoring leftover Feishu log-table projection/)
  assert.doesNotMatch(source, /writeLaborSaveRecord/)
  assert.doesNotMatch(source, /writeContractSaveRecord/)
})

test('Feishu related record id falls back from labor confirmation to production quote', () => {
  const source = fs.readFileSync(new URL('./labor-save-records.ts', import.meta.url), 'utf8')
  assert.match(source, /COALESCE\(NULLIF\(l\.feishu_record_id, ''\), pq\.feishu_record_id\)/)
})
