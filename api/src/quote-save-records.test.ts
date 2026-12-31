import assert from 'node:assert/strict'
import test from 'node:test'
import {
  attachQuoteCreateFollowup,
  bindCreatedQuoteRecord,
  enqueuePendingQuoteSaveRecords,
  enqueueQuoteCommentArchive,
  enqueueQuoteProductUpdate,
  enqueueQuoteStatusUpdate,
  insertQuoteSaveRecord,
} from './quote-save-records.js'

type QueryCall = { sql: string; params?: unknown[] }

function quoteRow(overrides: Record<string, unknown> = {}) {
  return {
    status: 'business_confirmation',
    sync_status: 'synced',
    version: 1,
    deleted_at: null,
    feishu_record_id: 'rec-quote',
    payload: { fields: { 产品描述: '项链' } },
    ...overrides,
  }
}

function mockClient(handler?: (sql: string, params?: unknown[]) => { rows: unknown[]; rowCount?: number } | undefined) {
  const queries: QueryCall[] = []
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      const handled = handler?.(sql, params)
      if (handled) return handled
      if (sql.includes('SELECT status, sync_status, version, deleted_at FROM quotes')) {
        return { rows: [quoteRow()], rowCount: 1 }
      }
      if (sql.includes('SELECT feishu_record_id FROM quotes')) {
        return { rows: [{ feishu_record_id: 'rec-quote' }], rowCount: 1 }
      }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }], rowCount: 1 }
      return { rows: [], rowCount: 1 }
    },
  }
  return { client, queries }
}

test('enqueuePendingQuoteSaveRecords is a no-op after log tables stayed local', async () => {
  const { client, queries } = mockClient((sql) => {
    if (sql.includes('FROM quote_save_records')) return { rows: [{ id: 'save-create-1' }, { id: 'save-copy-1' }] }
  })
  await enqueuePendingQuoteSaveRecords(client as never, 'quote-new')
  assert.equal(queries.length, 0)
})

test('insertQuoteSaveRecord keeps the local archive and skips Feishu when record_id is missing', async () => {
  const { client, queries } = mockClient((sql) => {
    if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: null }], rowCount: 1 }
  })
  const saveRecordId = await insertQuoteSaveRecord(client as never, {
    quoteId: 'quote-new',
    actorId: 'user-1',
    action: 'quote.copy.save',
    version: 1,
    beforeValue: {},
    afterValue: { sourceQuoteId: 'source-1' },
    saveRecordId: 'save-copy-1',
  })
  assert.equal(saveRecordId, 'save-copy-1')
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO quote_save_records')), true)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.quote.save-record'")), false)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO jobs')), false)
})

test('insertQuoteSaveRecord keeps a local archive without enqueueing Feishu projection', async () => {
  const { client, queries } = mockClient()
  await insertQuoteSaveRecord(client as never, {
    quoteId: 'quote-linked',
    actorId: 'user-1',
    action: 'quote.pricing.save',
    beforeValue: {},
    afterValue: { 报价数量: '2' },
  })
  assert.equal(queries.some(({ sql }) => sql.includes('SELECT COALESCE(MAX(version)')), true)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO quote_save_records')), true)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.quote.save-record'")), false)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO jobs')), false)
})

test('enqueueQuoteProductUpdate can mark a product-image write for Feishu', async () => {
  const { client, queries } = mockClient((sql) => {
    if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: 'rec-quote' }], rowCount: 1 }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-images' }], rowCount: 1 }
  })
  assert.equal(await enqueueQuoteProductUpdate(client as never, { quoteId: 'quote-1', version: 8, syncProductImages: true }), true)
  const outbox = queries.find(({ sql }) => sql.includes("'feishu.quote.product.update'"))
  assert.equal((outbox?.params?.[1] as { syncProductImages?: boolean })?.syncProductImages, true)
  const job = queries.find(({ sql }) => sql.includes('INSERT INTO jobs'))
  assert.equal((job?.params?.[0] as { syncProductImages?: boolean })?.syncProductImages, true)
})

test('enqueueQuoteProductUpdate can mark a CAD-image write for Feishu', async () => {
  const { client, queries } = mockClient((sql) => {
    if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: 'rec-quote' }], rowCount: 1 }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-cad-images' }], rowCount: 1 }
  })
  assert.equal(await enqueueQuoteProductUpdate(client as never, { quoteId: 'quote-1', version: 9, syncCadImages: true }), true)
  const outbox = queries.find(({ sql }) => sql.includes("'feishu.quote.product.update'"))
  assert.equal((outbox?.params?.[1] as { syncCadImages?: boolean })?.syncCadImages, true)
  const job = queries.find(({ sql }) => sql.includes('INSERT INTO jobs'))
  assert.equal((job?.params?.[0] as { syncCadImages?: boolean })?.syncCadImages, true)
})

test('enqueueQuoteProductUpdate and status update skip jobs until jewelry record_id exists', async () => {
  const { client, queries } = mockClient((sql) => {
    if (sql.includes('SELECT feishu_record_id FROM quotes')) return { rows: [{ feishu_record_id: null }], rowCount: 1 }
  })
  assert.equal(await enqueueQuoteProductUpdate(client as never, { quoteId: 'quote-new', version: 2 }), false)
  assert.equal(await enqueueQuoteStatusUpdate(client as never, { quoteId: 'quote-new', outboxId: 'status-outbox' }), false)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.quote.product.update'")), false)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO jobs')), false)
})

test('enqueueQuoteCommentArchive is a no-op and does not write outbox', async () => {
  const { client, queries } = mockClient()
  assert.equal(await enqueueQuoteCommentArchive(client as never, 'quote-new', 'comment-1'), false)
  assert.equal(queries.length, 0)
  assert.equal(await enqueueQuoteCommentArchive(client as never, 'quote-new', 'comment-1', 'edit:2026-09-17T02:00:00.000Z'), false)
  assert.equal(queries.length, 0)
})

test('attachQuoteCreateFollowup stamps 识别开始时间, projects pending archives, and starts the timeout clock', async () => {
  const { client, queries } = mockClient((sql) => {
    if (sql.includes('FROM quote_save_records')) return { rows: [{ id: 'save-create-1' }] }
  })
  const now = new Date('2026-09-10T07:10:19.000Z')
  const followup = await attachQuoteCreateFollowup(client as never, {
    quoteId: 'quote-new',
    recordId: 'recvuNBiw3CcHn',
    payload: { fields: { 识别状态: '识别中', 款式: '素链-项链' } },
    now,
  })
  assert.equal(followup.recognitionClockStarted, true)
  const payloadUpdate = queries.find(({ sql }) => sql.includes('UPDATE quotes SET payload'))
  const payload = payloadUpdate?.params?.[1] as { fields?: { 识别状态?: string; 识别开始时间?: string } }
  assert.equal(payloadUpdate?.params?.[0], 'quote-new')
  assert.equal(payload?.fields?.识别状态, '识别中')
  assert.equal(payload?.fields?.识别开始时间, '2026-09-10T07:10:19.000Z')
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.quote.save-record'")), false)
  const timeoutJob = queries.find(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'quote.recognition.timeout')
  assert.ok(timeoutJob)
  assert.equal((timeoutJob?.params?.[0] as { quoteId?: string; recordId?: string }).quoteId, 'quote-new')
  assert.equal((timeoutJob?.params?.[0] as { recordId?: string }).recordId, 'recvuNBiw3CcHn')
})

test('attachQuoteCreateFollowup does not start a recognition clock when the quote is not 识别中', async () => {
  const { client, queries } = mockClient((sql) => {
    if (sql.includes('FROM quote_save_records')) return { rows: [{ id: 'save-copy-1' }] }
  })
  const followup = await attachQuoteCreateFollowup(client as never, {
    quoteId: 'quote-copy',
    recordId: 'rec-copy',
    payload: { fields: { 款式: '项链' } },
  })
  assert.equal(followup.recognitionClockStarted, false)
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE quotes SET payload')), false)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.quote.save-record'")), false)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'quote.recognition.timeout'), false)
})

test('attachQuoteCreateFollowup does not restamp an existing 识别开始时间', async () => {
  const { client, queries } = mockClient((sql) => {
    if (sql.includes('FROM quote_save_records')) return { rows: [] }
  })
  const followup = await attachQuoteCreateFollowup(client as never, {
    quoteId: 'quote-existing',
    recordId: 'rec-existing',
    payload: { fields: { 识别状态: '识别中', 识别开始时间: '2026-09-10T07:10:19.000Z' } },
  })
  assert.equal(followup.recognitionClockStarted, false)
  assert.equal(queries.some(({ sql }) => sql.includes('UPDATE quotes SET payload')), false)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.quote.save-record'")), false)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'quote.recognition.timeout'), true)
})

test('attachQuoteCreateFollowup projects pending product and status follow-ups', async () => {
  const { client, queries } = mockClient((sql, params) => {
    if (sql.includes('SELECT status, sync_status, version, deleted_at FROM quotes')) {
      return { rows: [quoteRow({ sync_status: 'pending', version: 3 })], rowCount: 1 }
    }
    if (sql.includes('FROM quote_save_records')) return { rows: [{ id: 'save-product-1' }] }
    if (sql.includes('FROM outbox_messages') && params?.[1] === 'quote.status.changed') {
      return { rows: [{ id: 'status-outbox', payload: { auditId: 'audit-1' } }] }
    }
    if (sql.includes('FROM outbox_messages') && params?.[1] === 'feishu.quote.comment.archive') {
      return { rows: [{ id: 'comment-outbox', payload: { commentId: 'comment-1' } }] }
    }
  })
  const followup = await attachQuoteCreateFollowup(client as never, {
    quoteId: 'quote-new',
    recordId: 'rec-quote',
    payload: { fields: { 产品描述: '已改' } },
  })
  assert.equal(followup.deleted, false)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.quote.save-record'")), false)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.quote.product.update'")), true)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'feishu.quote.status.update'), true)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'feishu.quote.comment.archive'), false)
})

test('attachQuoteCreateFollowup skips follow-ups when the quote was deleted before create finished', async () => {
  const { client, queries } = mockClient((sql) => {
    if (sql.includes('SELECT status, sync_status, version, deleted_at FROM quotes')) {
      return { rows: [quoteRow({ deleted_at: '2026-09-10T08:00:00.000Z' })], rowCount: 1 }
    }
  })
  const followup = await attachQuoteCreateFollowup(client as never, {
    quoteId: 'quote-deleted',
    recordId: 'rec-deleted',
    payload: { fields: { 识别状态: '识别中' } },
  })
  assert.equal(followup.deleted, true)
  assert.equal(followup.recognitionClockStarted, false)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.quote.save-record'")), false)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'quote.recognition.timeout'), false)
})

test('bindCreatedQuoteRecord keeps edits made during create and marks field write pending', async () => {
  const { client, queries } = mockClient((sql) => {
    if (sql.includes('SELECT payload, version, status, sync_status, deleted_at FROM quotes')) {
      return {
        rows: [quoteRow({
          version: 2,
          sync_status: 'pending',
          payload: {
            fields: {
              产品描述: '创建期间已改',
              产品图片: [{ asset_id: 'asset-1', name: 'a.png' }],
            },
          },
        })],
        rowCount: 1,
      }
    }
    if (sql.includes('SELECT status, sync_status, version, deleted_at FROM quotes')) {
      return { rows: [quoteRow({ version: 2, sync_status: 'pending' })], rowCount: 1 }
    }
    if (sql.includes('FROM quote_save_records')) return { rows: [{ id: 'save-create-1' }, { id: 'save-product-1' }] }
  })
  const bound = await bindCreatedQuoteRecord(client as never, {
    quoteId: 'quote-new',
    recordId: 'rec-new',
    appToken: 'app',
    tableId: 'table',
    outboxId: 'create-outbox',
    originalVersion: 1,
    originalImages: [{ asset_id: 'asset-1', name: 'a.png' }],
    fileTokens: ['file-token-1'],
  })
  assert.equal(bound.deleted, false)
  assert.equal(bound.fieldWritePending, true)
  const update = queries.find(({ sql }) => sql.includes('SET feishu_record_id'))
  const payload = update?.params?.[2] as { fields?: { 产品描述?: string; 报价ID?: string; 产品图片?: Array<{ file_token?: string }> } }
  assert.equal(payload?.fields?.产品描述, '创建期间已改')
  assert.equal(payload?.fields?.报价ID, 'rec-new')
  assert.equal(payload?.fields?.产品图片?.[0]?.file_token, 'file-token-1')
  assert.equal(update?.params?.[4], 'pending')
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.quote.save-record'")), false)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.quote.product.update'")), true)
})

test('bindCreatedQuoteRecord writes record_id but skips recognition follow-up when already deleted', async () => {
  const { client, queries } = mockClient((sql) => {
    if (sql.includes('SELECT payload, version, status, sync_status, deleted_at FROM quotes')) {
      return {
        rows: [quoteRow({
          deleted_at: '2026-09-10T08:00:00.000Z',
          payload: { fields: { 产品描述: '已删' } },
        })],
        rowCount: 1,
      }
    }
  })
  const bound = await bindCreatedQuoteRecord(client as never, {
    quoteId: 'quote-deleted',
    recordId: 'rec-deleted',
    appToken: 'app',
    tableId: 'table',
    originalVersion: 1,
    originalImages: [],
    fileTokens: [],
  })
  assert.equal(bound.deleted, true)
  assert.equal(bound.recognitionClockStarted, false)
  assert.equal(queries.some(({ sql }) => sql.includes('SET feishu_record_id')), true)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.quote.save-record'")), false)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'quote.recognition.timeout'), false)
})
