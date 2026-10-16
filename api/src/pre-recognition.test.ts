import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { MIN_IMAGE_UPLOAD_BYTES } from '../../shared/upload-limits.js'
import { extractPreRecognitionEventOutput } from './pre-recognition-event-output.js'
import {
  applyPreRecognitionOutputByRecordId,
  createPreRecognitionJob,
  extractPreRecognitionOutput,
  markPreRecognitionJobFailed,
  markPreRecognitionRecordFailed,
  normalizeClientProductId,
  normalizePreRecognitionDescription,
} from './pre-recognition.js'

const JOB_ID = '11111111-1111-4111-8111-111111111111'

function existingRow(overrides: Record<string, unknown> = {}) {
  return {
    id: JOB_ID,
    client_product_id: 'product-1',
    salesperson_union_id: 'on_sales',
    description_input: '厚银',
    output_result: null,
    feishu_record_id: null,
    status: 'pending',
    last_error: null,
    notified_at: null,
    ...overrides,
  }
}

function scriptedPool(handle: (sql: string) => { rows: unknown[]; rowCount: number }) {
  const calls: string[] = []
  const client = {
    query: async (sql: string) => {
      calls.push(sql)
      return handle(sql)
    },
    release: () => undefined,
  }
  return {
    calls,
    pool: { connect: async () => client } as unknown as Pool,
  }
}

test('extracts and bounds the Feishu output field', () => {
  assert.equal(extractPreRecognitionOutput(undefined), null)
  assert.equal(extractPreRecognitionOutput({ 输出结果: '  ' }), null)
  assert.equal(extractPreRecognitionOutput({ 输出结果: [{ type: 'text', text: '抛光' }, { type: 'text', text: '加急' }] }), '抛光加急')
  assert.equal(extractPreRecognitionOutput({ 输出结果: 'x'.repeat(16_001) })?.length, 16_000)
})

test('reads 输出结果 from a bitable change event when the record API omits it', () => {
  const text = '1、品类：项链成套\n2、材质：S925银'
  const payload = {
    action: {
      after_value: [
        { field_id: 'fldOther', field_value: '[{"type":"text","text":"思考"}]' },
        { field_id: 'fldOutput', field_value: JSON.stringify([{ type: 'text', text }]) },
      ],
    },
  }
  assert.equal(extractPreRecognitionEventOutput(payload, 'fldOutput'), text)
  assert.equal(extractPreRecognitionEventOutput(payload, 'fldMissing'), null)
  assert.equal(extractPreRecognitionEventOutput({ action: { after_value: [{ field_id: 'fldOutput', field_value: '' }] } }, 'fldOutput'), null)
})

test('accepts only a bounded client product id', () => {
  assert.equal(normalizeClientProductId(' product-1 '), 'product-1')
  assert.equal(normalizeClientProductId(''), null)
  assert.equal(normalizeClientProductId('has space'), null)
  assert.equal(normalizeClientProductId('x'.repeat(121)), null)
  assert.equal(normalizePreRecognitionDescription(null), '')
  assert.equal(normalizePreRecognitionDescription(12), null)
  assert.equal(normalizePreRecognitionDescription('x'.repeat(2_001)), null)
})

test('reuses an in-progress pre-recognition job instead of inserting another', async () => {
  const { calls, pool } = scriptedPool((sql) => (
    sql.includes('FROM quote_pre_recognition_jobs')
      ? { rows: [existingRow()], rowCount: 1 }
      : { rows: [], rowCount: 0 }
  ))
  const view = await createPreRecognitionJob(pool, {} as AppConfig, {
    clientProductId: 'product-1',
    salespersonUnionId: 'on_sales',
    description: '厚银',
    images: [{ filename: 'a.png', mimetype: 'image/png', buffer: Buffer.concat([Buffer.from('png'), Buffer.alloc(MIN_IMAGE_UPLOAD_BYTES)]) }],
    actorId: null,
  })
  assert.equal(view.jobId, JOB_ID)
  assert.equal(view.status, 'pending')
  assert.equal(calls.some((sql) => sql.includes('INSERT')), false)
})

test('does not send a second IM when the same completed output was already notified', async () => {
  const { calls, pool } = scriptedPool((sql) => (
    sql.includes('FOR UPDATE')
      ? { rows: [existingRow({ status: 'completed', output_result: '抛光', feishu_record_id: 'rec-1', notified_at: '2026-09-22T00:00:00.000Z' })], rowCount: 1 }
      : { rows: [], rowCount: 0 }
  ))
  const result = await applyPreRecognitionOutputByRecordId(pool, 'rec-1', '抛光')
  assert.equal(result.applied, false)
  assert.equal(calls.some((sql) => sql.includes('INSERT INTO notifications')), false)
  assert.equal(calls.some((sql) => sql.startsWith('UPDATE')), false)
})

test('notifies once when output first arrives', async () => {
  const { calls, pool } = scriptedPool((sql) => {
    if (sql.includes('FOR UPDATE')) return { rows: [existingRow({ feishu_record_id: 'rec-1', status: 'waiting_ai' })], rowCount: 1 }
    if (sql.includes('UPDATE quote_pre_recognition_jobs')) {
      return { rows: [existingRow({ status: 'completed', output_result: '抛光', feishu_record_id: 'rec-1', notified_at: '2026-09-22T00:00:00.000Z' })], rowCount: 1 }
    }
    if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: 'notice-1' }], rowCount: 1 }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }], rowCount: 1 }
    return { rows: [], rowCount: 0 }
  })
  const result = await applyPreRecognitionOutputByRecordId(pool, 'rec-1', '抛光')
  assert.equal(result.applied, true)
  assert.equal(calls.filter((sql) => sql.includes('INSERT INTO notifications')).length, 1)
  assert.equal(calls.some((sql) => sql.includes('feishu.notification.quote.pre_recognition')), true)
})

test('a last failure also fails a job that is already waiting on AI', async () => {
  const calls: string[] = []
  const pool = {
    query: async (sql: string) => {
      calls.push(sql)
      if (sql.includes("status = 'failed'")) {
        return { rows: [existingRow({ status: 'failed', feishu_record_id: 'rec-1' })], rowCount: 1 }
      }
      return { rows: [], rowCount: 0 }
    },
  } as unknown as Pool
  await markPreRecognitionJobFailed(pool, JOB_ID, new Error('boom'), true)
  assert.match(calls[0] ?? '', /waiting_ai/)
  assert.match(calls.at(-1) ?? '', /pg_notify/)
  calls.length = 0
  await markPreRecognitionRecordFailed(pool, 'rec-1', new Error('pre_recognition_record_deleted'), true)
  assert.match(calls[0] ?? '', /feishu_record_id/)
  assert.match(calls[0] ?? '', /waiting_ai/)
})
