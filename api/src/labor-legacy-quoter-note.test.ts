import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { findLaborCommentMutationTarget, listLaborWorkspaceComments } from './labor-comment-list.js'

function fixture(legacy = true, existing: unknown[] = []) {
  const queries: string[] = []
  const pool = { query: async (sql: string) => {
    queries.push(sql)
    if (sql.includes('FROM labor_comments')) return { rows: existing }
    if (sql.includes('SELECT legacy_labor_id')) return { rows: legacy ? [{ legacy_labor_id: 'old-labor' }] : [] }
    return { rows: [] }
  } } as unknown as Pool
  return { pool, queries }
}

const current = {
  id: 'current', authorUnionId: 'user', authorName: '报价员', body: '现有内容',
  commentType: 'quoter_note', sourceKey: null, approvalAction: null,
  createdAt: '2026-11-01T00:00:00Z', source: 'labor', attachments: [], mentions: [],
}

test('imported labor note joins current quoter notes with stable provenance and no invented author/time', async () => {
  const { pool } = fixture(true, [current])
  const fields = { fields: { 报价备注: '工费不含厚金电镀费\n等实际电镀出来再添加', 业务备注: '业务内容', 跟单备注: '跟单内容' } }
  const first = await listLaborWorkspaceComments(pool, 'labor', fields, 'labor')
  const second = await listLaborWorkspaceComments(pool, 'labor', fields, 'labor')
  assert.deepEqual(second, first)
  assert.equal(first.length, 2)
  const note = first.find((comment) => comment.sourceKey === 'legacy_labor_quoter_note')!
  assert.equal(note.body, fields.fields.报价备注)
  assert.equal(note.commentType, 'quoter_note')
  assert.equal(note.authorUnionId, null)
  assert.equal(note.createdAt, '')
  assert.equal(first.find((comment) => comment.id === 'current')?.body, '现有内容')
})

test('empty, missing and explicitly cleared history stay absent; text zero remains valid', async () => {
  for (const value of [undefined, null, '', '  \n ']) {
    const { pool, queries } = fixture()
    assert.deepEqual(await listLaborWorkspaceComments(pool, 'labor', { fields: { 报价备注: value } }), [])
    assert.equal(queries.some((sql) => sql.includes('SELECT legacy_labor_id')), false)
  }
  const { pool } = fixture()
  const notes = await listLaborWorkspaceComments(pool, 'labor', { fields: { 报价备注: '0' } })
  assert.equal(notes[0]?.body, '0')
})

test('nonimported or missing labor never receives historical projection', async () => {
  const { pool } = fixture(false)
  assert.deepEqual(await listLaborWorkspaceComments(pool, 'new-labor', { fields: { 报价备注: '旧值' } }), [])
  assert.deepEqual(await listLaborWorkspaceComments(pool, null, { fields: { 报价备注: '旧值' } }), [])
})

test('provenance prevents duplication and resurrection of withdrawn or private migrated notes', async () => {
  for (const state of [{}, { withdrawnAt: '2026-11-02T00:00:00Z' }, { commentType: 'private' }]) {
    const migrated = { ...current, sourceKey: 'legacy_labor_quoter_note', ...state }
    const { pool } = fixture(true, [migrated])
    const notes = await listLaborWorkspaceComments(pool, 'labor', { fields: { 报价备注: '历史原文' } }, 'labor', { viewerUnionId: 'other' })
    assert.equal(notes.some((comment) => comment.id.startsWith('legacy-labor-quoter-note:')), false)
    assert.equal(notes.length, state.withdrawnAt || state.commentType ? 0 : 1)
  }
})

test('unrelated private notes remain hidden without swallowing historical original of same text', async () => {
  const { pool } = fixture(true, [{ ...current, commentType: 'private', body: '相同内容' }])
  const notes = await listLaborWorkspaceComments(pool, 'labor', { fields: { 报价备注: '相同内容' } }, 'labor', { viewerUnionId: 'other' })
  assert.equal(notes.length, 1)
  assert.equal(notes[0]?.sourceKey, 'legacy_labor_quoter_note')
})

test('history load failure rejects whole read for retry instead of silently losing the note', async () => {
  const { pool } = fixture()
  const original = pool.query.bind(pool)
  pool.query = (async (sql: string) => {
    if (sql.includes('SELECT legacy_labor_id')) throw new Error('database unavailable')
    return original(sql)
  }) as typeof pool.query
  await assert.rejects(listLaborWorkspaceComments(pool, 'labor', { fields: { 报价备注: '正文' } }), /database unavailable/)
})

test('historical projection cannot be edited, withdrawn or privatized through a direct mutation lookup', async () => {
  const { pool, queries } = fixture()
  assert.equal(await findLaborCommentMutationTarget(pool, 'labor', {}, 'legacy-labor-quoter-note:labor'), null)
  assert.equal(queries.length, 0)
})
