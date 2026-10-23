import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { loadSyncNotes } from '../api/src/quote-sync-notes.js'

// Called only from verify-quote-sync-labor.ts inside its disposable schema.
export async function verifySyncQuoteNotes(pool: Pool, app: FastifyInstance, actorId: string, unionId: string) {
  const headers = { cookie: 'sync_probe=sync-labor-session' }
  const sourceQuote = randomUUID()
  const targetQuote = randomUUID()
  const sourceLabor = randomUUID()
  const targetLabor = randomUUID()
  const linkedLabor = randomUUID()
  const otherId = randomUUID()
  const otherUnionId = 'on_notes_other_' + randomUUID()
  const assetId = randomUUID()
  const baseFields = { 材质: 'S925', 款式: '吊坠', 银价来源: 'manual', 银价: '15', 倒模重量: '1', 报价员: [{ union_id: unionId }] }
  const castingRows = (quantity: string, subtotal: string) => [{ id: randomUUID(), sourceType: 'custom', groupKey: '倒模费', unitPrice: '0.4', quantity, subtotal, note: '手工倒模费' }]
  const sourceRows = castingRows('8.5', '9.75')
  await pool.query("INSERT INTO users (id,feishu_union_id,name) VALUES ($1,$2,'其他报价员')", [otherId, otherUnionId])
  await pool.query("INSERT INTO role_assignments (user_id,role_id) SELECT $1,id FROM roles WHERE code='quoter'", [otherId])
  for (const [id, record, weight] of [[sourceQuote, 'rec-note-source', '4.2'], [targetQuote, 'rec-note-target', '1']] as const) {
    await pool.query("INSERT INTO quotes (id,feishu_record_id,status,payload) VALUES ($1,$2,'quote_review',$3)", [id, record, { fields: { ...baseFields, 倒模重量: weight } }])
    await pool.query('INSERT INTO quote_detail_sets (quote_id,rows) VALUES ($1,$2)', [id, JSON.stringify(castingRows(weight, id === sourceQuote ? '17' : '0.4'))])
  }
  for (const [id, record, linked] of [[sourceLabor, 'rec-labor-note-source', true], [targetLabor, 'rec-labor-note-target', false], [linkedLabor, 'rec-labor-note-linked', true]] as const) {
    const production = randomUUID()
    const fields = { ...baseFields, 倒模重量: id === sourceLabor ? '8.5' : '1', ...(linked ? { 关联报价ID: 'rec-note-source' } : {}) }
    await pool.query("INSERT INTO production_quotes (id,source_base_token,source_table_id,feishu_record_id,labor_status,effective_quoter_union_id,payload) VALUES ($1,'probe','probe',$2,'报价处理',$3,$4)", [production, record, unionId, { fields }])
    await pool.query('INSERT INTO labor_fee_confirmations (id,production_quote_id) VALUES ($1,$2)', [id, production])
    await pool.query('INSERT INTO labor_detail_sets (labor_fee_confirmation_id,rows) VALUES ($1,$2)', [id, JSON.stringify(id === sourceLabor ? sourceRows : castingRows('1', '0.4'))])
  }
  const seedNote = async (type: 'quote' | 'labor', record: string, body: string, commentType = 'quoter_note', author = unionId, withdrawn = false) => {
    const column = type === 'quote' ? 'quote_id' : 'labor_fee_confirmation_id'
    const id = randomUUID()
    await pool.query('INSERT INTO ' + type + '_comments (id,' + column + ',author_union_id,author_name,body,comment_type,withdrawn_at) VALUES ($1,$2,$3,$4,$5,$6,$7)', [id, record, author, author === unionId ? '同步报价员' : '其他报价员', body, commentType, withdrawn ? new Date() : null])
    return id
  }
  const attachmentNote = await seedNote('quote', sourceQuote, ['报价员备注', '保留第二行'].join(String.fromCharCode(10)))
  await seedNote('quote', sourceQuote, '我的报价私密备注', 'private')
  await seedNote('quote', sourceQuote, '别人的报价私密备注', 'private', otherUnionId)
  await seedNote('quote', sourceQuote, '已撤回的备注', 'quoter_note', unionId, true)
  await seedNote('quote', sourceQuote, '普通评论不复制', 'general')
  await seedNote('quote', targetQuote, '目标原有备注')
  await seedNote('labor', sourceLabor, '工费报价员备注')
  await seedNote('labor', sourceLabor, '我的工费私密备注', 'private')
  await seedNote('labor', sourceLabor, '别人的工费私密备注', 'private', otherUnionId)
  await pool.query("INSERT INTO file_assets (id,storage_path,original_name,byte_size,sha256,access_scope) VALUES ($1,$2,'说明.txt',1,'probe','private')", [assetId, assetId + '/note.txt'])
  await pool.query('INSERT INTO quote_comment_attachments (comment_id,asset_id) VALUES ($1,$2)', [attachmentNote, assetId])
  const syncQuote = async (sourceType: 'quote' | 'labor', sourceRecordId: string) => {
    const draft = await app.inject({ method: 'POST', url: '/api/quotes/' + targetQuote + '/sync-drafts', headers, payload: { sourceType, sourceRecordId } })
    assert.equal(draft.statusCode, 200, draft.body)
    const apply = () => app.inject({ method: 'POST', url: '/api/quotes/' + targetQuote + '/sync-drafts/apply', headers, payload: { draftId: draft.json().draftId } })
    const result = await apply()
    assert.equal(result.statusCode, 200, result.body)
    const repeated = await apply()
    assert.equal(repeated.statusCode, 200, repeated.body)
    assert.equal(repeated.json().version, result.json().version)
  }
  await syncQuote('quote', sourceQuote)
  const savedQuote = (await pool.query('SELECT payload FROM quotes WHERE id=$1', [targetQuote])).rows[0]
  assert.equal(savedQuote.payload.fields.倒模重量, '4.2')
  assert.equal((await pool.query('SELECT rows FROM quote_detail_sets WHERE quote_id=$1', [targetQuote])).rows[0].rows[0].subtotal, '17')
  await syncQuote('labor', sourceLabor)
  let notes = (await pool.query('SELECT * FROM quote_comments WHERE quote_id=$1 ORDER BY created_at', [targetQuote])).rows
  assert.equal(notes.length, 5)
  assert.ok(notes.some((note) => note.body === '目标原有备注'))
  assert.ok(notes.every((note) => note.author_union_id === unionId))
  assert.equal(notes.filter((note) => note.comment_type === 'private').length, 2)
  assert.equal((await pool.query('SELECT ca.* FROM quote_comment_attachments ca JOIN quote_comments c ON c.id=ca.comment_id WHERE c.quote_id=$1', [targetQuote])).rowCount, 1)
  const viewer = { unionId, canReadAllPrivate: false, isBoss: false }
  assert.equal((await loadSyncNotes(pool, { type: 'labor', id: sourceLabor }, viewer)).length, 4)
  assert.equal((await loadSyncNotes(pool, { type: 'labor', id: sourceLabor }, { ...viewer, isBoss: true })).length, 6)
  const syncLabor = () => app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/' + targetLabor + '/sync-apply', headers, payload: { sourceRecordId: sourceLabor } })
  for (let i = 0; i < 2; i += 1) {
    const result = await syncLabor()
    assert.equal(result.statusCode, 200, result.body)
  }
  const savedLabor = (await pool.query('SELECT pq.payload FROM production_quotes pq JOIN labor_fee_confirmations l ON l.production_quote_id=pq.id WHERE l.id=$1', [targetLabor])).rows[0]
  assert.equal(savedLabor.payload.fields.倒模重量, '8.5')
  assert.equal((await pool.query('SELECT rows FROM labor_detail_sets WHERE labor_fee_confirmation_id=$1', [targetLabor])).rows[0].rows[0].subtotal, '9.75')
  assert.equal((await pool.query('SELECT id FROM labor_comments WHERE labor_fee_confirmation_id=$1', [targetLabor])).rowCount, 4)
  for (let i = 0; i < 2; i += 1) {
    const result = await app.inject({ method: 'PUT', url: '/api/labor-fee-confirmations/' + linkedLabor + '/detail-rows', headers, payload: { rows: sourceRows, material: 'S925', style: '吊坠', syncSourceRecordId: sourceLabor } })
    assert.equal(result.statusCode, 200, result.body)
  }
  assert.equal((await pool.query('SELECT id FROM labor_comments WHERE labor_fee_confirmation_id=$1', [linkedLabor])).rowCount, 2)
  await pool.query("INSERT INTO role_assignments (user_id,role_id) SELECT $1,id FROM roles WHERE code='super_admin'", [actorId])
  await syncQuote('labor', sourceLabor)
  notes = (await pool.query('SELECT * FROM quote_comments WHERE quote_id=$1', [targetQuote])).rows
  assert.equal(notes.length, 7)
  assert.equal(notes.filter((note) => note.author_union_id === otherUnionId && note.comment_type === 'private').length, 2)
  await pool.query("DELETE FROM role_assignments WHERE user_id=$1 AND role_id IN (SELECT id FROM roles WHERE code='super_admin')", [actorId])
  const visible = await app.inject({ method: 'GET', url: '/api/quotes/' + targetQuote + '/comments', headers })
  assert.equal(visible.statusCode, 200, visible.body)
  assert.equal(visible.json().comments.length, 5)
  await seedNote('labor', sourceLabor, 'simulate-note-write-failure')
  await pool.query("CREATE FUNCTION reject_probe_note() RETURNS trigger AS $$ BEGIN IF NEW.body='simulate-note-write-failure' THEN RAISE EXCEPTION 'probe_note_failure'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql")
  await pool.query('CREATE TRIGGER reject_probe_note BEFORE INSERT ON labor_comments FOR EACH ROW EXECUTE FUNCTION reject_probe_note()')
  await pool.query('CREATE TRIGGER reject_probe_note BEFORE INSERT ON quote_comments FOR EACH ROW EXECUTE FUNCTION reject_probe_note()')
  const failedDraft = await app.inject({ method: 'POST', url: '/api/quotes/' + targetQuote + '/sync-drafts', headers, payload: { sourceType: 'labor', sourceRecordId: sourceLabor } })
  assert.equal(failedDraft.statusCode, 200, failedDraft.body)
  const quoteBefore = (await pool.query('SELECT payload,version,final_amount FROM quotes WHERE id=$1', [targetQuote])).rows[0]
  const quoteRowsBefore = (await pool.query('SELECT version,rows FROM quote_detail_sets WHERE quote_id=$1', [targetQuote])).rows[0]
  const failedApply = await app.inject({ method: 'POST', url: '/api/quotes/' + targetQuote + '/sync-drafts/apply', headers, payload: { draftId: failedDraft.json().draftId } })
  assert.equal(failedApply.statusCode, 500, failedApply.body)
  assert.deepEqual((await pool.query('SELECT payload,version,final_amount FROM quotes WHERE id=$1', [targetQuote])).rows[0], quoteBefore)
  assert.deepEqual((await pool.query('SELECT version,rows FROM quote_detail_sets WHERE quote_id=$1', [targetQuote])).rows[0], quoteRowsBefore)
  assert.equal((await pool.query('SELECT applied_at FROM quote_sync_drafts WHERE id=$1', [failedDraft.json().draftId])).rows[0].applied_at, null)
  await pool.query('UPDATE labor_detail_sets SET rows=$2 WHERE labor_fee_confirmation_id=$1', [sourceLabor, JSON.stringify(castingRows('8.5', '99'))])
  for (const [method, id, payload, expected] of [
    ['POST', targetLabor, { sourceRecordId: sourceLabor }, 503],
    ['PUT', linkedLabor, { rows: castingRows('8.5', '99'), material: 'S925', style: '吊坠', syncSourceRecordId: sourceLabor }, 500],
  ] as const) {
    const before = (await pool.query('SELECT version,rows FROM labor_detail_sets WHERE labor_fee_confirmation_id=$1', [id])).rows[0]
    const result = await app.inject({ method, url: '/api/labor-fee-confirmations/' + id + (method === 'POST' ? '/sync-apply' : '/detail-rows'), headers, payload })
    assert.equal(result.statusCode, expected, result.body)
    assert.deepEqual((await pool.query('SELECT version,rows FROM labor_detail_sets WHERE labor_fee_confirmation_id=$1', [id])).rows[0], before)
  }
  console.info(JSON.stringify({ ok: true, notesChecks: ['quote/labor-sources', 'weight/manual-casting', 'preserve-target-notes', 'original-authors/types/attachments', 'private-viewer/admin/boss', 'linked-notes-dedup', 'repeat-sync', 'batch/detail-transaction-rollback'] }))
}
