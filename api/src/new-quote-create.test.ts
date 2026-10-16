import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import {
  attachNewQuoteRecordId,
  createNewQuoteInFeishu,
  feishuLinkRecordIds,
  feishuRecordIds,
  linkedProductionRecordId,
  newQuoteCreateFields,
  newQuoteFormulaFieldsPending,
} from './new-quote-create.js'

test('feishuLinkRecordIds unwraps link objects, arrays and nested record ids', () => {
  assert.deepEqual(feishuLinkRecordIds(['prod-1', 'prod-1']), ['prod-1'])
  assert.deepEqual(feishuLinkRecordIds({ record_ids: [{ record_id: 'prod-2' }, { id: 'prod-3' }] }), ['prod-2', 'prod-3'])
  assert.deepEqual(feishuLinkRecordIds({ text: 'prod-4' }), ['prod-4'])
  assert.deepEqual(feishuLinkRecordIds(null), [])
})

test('linkedProductionRecordId prefers the formula field then the production-order link', () => {
  assert.equal(linkedProductionRecordId({ 生产单记录ID: [{ text: 'recvFormula1' }] }), 'recvFormula1')
  assert.equal(linkedProductionRecordId({
    生产单记录ID: null,
    关联生产单: [{ text: '2026/09/18 10:40', record_ids: ['recvLinked1'], table_id: 'tbl-prod' }],
  }), 'recvLinked1')
  assert.equal(linkedProductionRecordId({
    关联生产单: [{ text: '2026/09/18 10:40', record_ids: [], table_id: 'tbl-prod' }],
  }), null)
  assert.deepEqual(feishuRecordIds({ text: '2026/09/18 10:40', record_ids: ['recvLinked1'] }), ['recvLinked1'])
})

test('newQuoteFormulaFieldsPending is true only when a production order is linked but the formula is still empty', () => {
  assert.equal(newQuoteFormulaFieldsPending({
    生产单记录ID: null,
    关联生产单: [{ record_ids: ['recvLinked1'] }],
  }), true)
  assert.equal(newQuoteFormulaFieldsPending({
    生产单记录ID: [{ text: 'recvLinked1' }],
    关联生产单: [{ record_ids: ['recvLinked1'] }],
  }), false)
  assert.equal(newQuoteFormulaFieldsPending({
    关联生产单: [{ record_ids: [], text: '2026/09/18 10:40' }],
  }), false)
})

test('newQuoteCreateFields writes only writable create fields and copies 生产单记录ID as a link array', () => {
  const fields = newQuoteCreateFields({
    production_record_id: 'prod-fallback',
    labor_type: '涨价工费',
    labor_status: '老板审核',
    contract_status: '未下发',
    payload: {
      fields: {
        生产单记录ID: [{ record_id: 'prod-rec-1' }],
        工费: '1280',
        给供应商的版费: 50,
        修改供应商: '新供应商',
        供应商: '公式供应商',
        最终价格: 99,
        SKU: 'GZ-1',
      },
    },
  })
  assert.deepEqual(fields, {
    工费类型: '涨价工费',
    确认工费状态: '老板审核',
    合同状态: '未下发',
    生产单记录ID: ['prod-rec-1'],
    工费: 1280,
    给供应商的版费: 50,
    修改供应商: '新供应商',
  })
  assert.equal('供应商' in fields, false)
  assert.equal('最终价格' in fields, false)
  assert.equal('SKU' in fields, false)
})

test('newQuoteCreateFields falls back to the production_record_id column', () => {
  const fields = newQuoteCreateFields({
    production_record_id: 'prod-column',
    labor_type: null,
    labor_status: null,
    contract_status: null,
    payload: { fields: {} },
  })
  assert.deepEqual(fields.生产单记录ID, ['prod-column'])
  assert.equal(fields.工费类型, '涨价工费')
  assert.equal(fields.确认工费状态, '报价处理')
  assert.equal(fields.合同状态, '未下发')
})

test('createNewQuoteInFeishu returns an existing Feishu record id without creating again', async () => {
  const sqls: string[] = []
  const pool = {
    async query(sql: string) {
      sqls.push(sql)
      return {
        rows: [{
          id: 'pq-1',
          feishu_record_id: 'rec-existing',
          production_record_id: 'prod-1',
          labor_type: '涨价工费',
          labor_status: '报价处理',
          contract_status: '未下发',
          payload: {},
          source_base_token: 'base',
          source_table_id: 'tbl',
        }],
      }
    },
  } as unknown as Pool
  const recordId = await createNewQuoteInFeishu(
    pool,
    { FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'base', FEISHU_NEW_QUOTE_TABLE_ID: 'tbl' } as AppConfig,
    'pq-1',
  )
  assert.equal(recordId, 'rec-existing')
  assert.equal(sqls.length, 1)
  assert.equal(sqls.some((sql) => sql.includes('sync_status = \'running\'')), false)
})

test('attachNewQuoteRecordId retires an inbound duplicate and enqueues pending save archives', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  let attachUpdates = 0
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql.includes('SELECT id FROM production_quotes')) return { rows: [{ id: 'inbound-1' }] }
      if (sql.includes('SET feishu_record_id = $2')) {
        attachUpdates += 1
        if (attachUpdates === 1) {
          const error = Object.assign(new Error('duplicate key'), { code: '23505' })
          throw error
        }
        return { rows: [], rowCount: 1 }
      }
      if (sql.includes('FROM labor_fee_confirmations WHERE production_quote_id')) return { rows: [{ id: 'labor-new' }] }
      if (sql.includes('FROM labor_save_records')) return { rows: [{ id: 'save-pending' }] }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-save' }] }
      return { rows: [], rowCount: 1 }
    },
    release() {},
  }
  const pool = { connect: async () => client } as unknown as Pool
  await attachNewQuoteRecordId(pool, 'local-1', 'rec-new', 'base', 'tbl')
  assert.equal(attachUpdates, 2)
  assert.equal(queries.some(({ sql }) => sql.includes('pg_advisory_lock')), true)
  assert.equal(queries.filter(({ sql }) => sql.includes('deleted_at = COALESCE(deleted_at, now())')).length >= 2, true)
  const attach = queries.find(({ sql, params }) => sql.includes('SET feishu_record_id = $2') && params?.[0] === 'local-1')
  assert.equal(attach?.params?.[1], 'rec-new')
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.labor.save-record'")), false)
})

test('worker handles feishu.new_quote.create at the same priority as new quote updates', () => {
  const handler = fs.readFileSync(new URL('../../worker/src/job-handlers.ts', import.meta.url), 'utf8')
  const priority = fs.readFileSync(new URL('../../worker/src/job-priority.ts', import.meta.url), 'utf8')
  assert.match(handler, /createNewQuoteInFeishu/)
  assert.match(handler, /job\.job_type === 'feishu\.new_quote\.create'/)
  assert.match(priority, /'feishu\.new_quote\.update',\s*'feishu\.new_quote\.create'/)
})
