import assert from 'node:assert/strict'
import test from 'node:test'
import { clearProductionAttachmentDraft, productionAttachmentFiles, restoreProductionAttachmentDraft } from './productionAttachmentClear'
import type { ProductionAttachmentDraft } from './useProductionTableAttachments'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const a = { fileToken: 'a', name: 'a.png', url: '/a.png' }
const b = { fileToken: 'b', name: 'b.png', url: '/b.png' }
const draft = (): ProductionAttachmentDraft => ({ record: { id: 'one', productImages: [a, b] } as ProductionListRecord, field: 'image', label: '产品图', slot: 'productImages', files: [new File(['image'], 'pending.png', { type: 'image/png' })], removals: [a] })

test('clear includes each saved token once and preserves the exact previous draft for undo', () => {
  const original = draft()
  const cleared = clearProductionAttachmentDraft(original)
  assert.notEqual(typeof cleared, 'string')
  if (typeof cleared === 'string') return
  assert.equal(cleared.files.length, 0)
  assert.deepEqual(cleared.removals, [a, b])
  assert.deepEqual(restoreProductionAttachmentDraft(cleared), { ...original, error: undefined })
  assert.equal(original.files.length, 1)
  assert.deepEqual(original.removals, [a])
})

test('undo clear removes an otherwise empty attachment draft', () => {
  const original = { ...draft(), files: [], removals: [] }
  const cleared = clearProductionAttachmentDraft(original)
  if (typeof cleared === 'string') throw new Error(cleared)
  assert.equal(restoreProductionAttachmentDraft(cleared), undefined)
})

test('clear refuses unidentifiable saved attachments and legacy single-image URLs', () => {
  const original = draft()
  assert.equal(typeof clearProductionAttachmentDraft({ ...original, record: { ...original.record, productImages: [{ ...a, fileToken: '' }] } }), 'string')
  assert.equal(typeof clearProductionAttachmentDraft({ ...original, record: { ...original.record, productImages: [], image: '/legacy.png' } }), 'string')
})

test('clear of new uploads remains undoable without inventing saved removals', () => {
  const original = { ...draft(), field: 'customerLogos', slot: 'customerLogos' as const, removals: [] }
  assert.deepEqual(productionAttachmentFiles(original.record, original.field), [])
  const cleared = clearProductionAttachmentDraft(original)
  if (typeof cleared === 'string') throw new Error(cleared)
  assert.deepEqual(cleared.removals, [])
  assert.deepEqual(restoreProductionAttachmentDraft(cleared), { ...original, error: undefined })
})
