import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { CONTRACT_SAVE_RELATED_RECORD_TYPE, contractSaveRecordFeishuFields } from './contract-save-records.js'

test('contract save records project as 供应商合同记录', () => {
  const fields = contractSaveRecordFeishuFields({
    saveRecordId: 'save-1',
    action: 'contract.export.save',
    beforeValue: { status: '未下发' },
    afterValue: { status: '已下发' },
    relatedRecordId: 'rec-new-quote',
    actorUnionId: 'on-buy',
    savedAt: 1_726_000_000_000,
  })
  assert.equal(fields.关联记录类型, CONTRACT_SAVE_RELATED_RECORD_TYPE)
  assert.equal(fields.关联记录类型, '供应商合同记录')
  assert.equal(fields.关联记录ID, 'rec-new-quote')
  assert.equal(fields.保存记录ID, 'save-1')
  assert.deepEqual(fields.保存人, [{ id: 'on-buy' }])
})

test('contract save archives stay local and still lock the production quote record id', () => {
  const source = fs.readFileSync(new URL('./contract-save-records.ts', import.meta.url), 'utf8')
  assert.match(source, /INSERT INTO contract_save_records/)
  assert.match(source, /SELECT pq\.feishu_record_id/)
  assert.doesNotMatch(source, /feishu\.contract\.save-record/)
  assert.doesNotMatch(source, /COALESCE\(NULLIF\(c\.feishu_record_id/)
})
