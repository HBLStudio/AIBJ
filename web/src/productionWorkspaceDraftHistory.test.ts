import assert from 'node:assert/strict'
import test from 'node:test'
import { ProductionWorkspaceDraftHistory } from './productionWorkspaceDraftHistory'
import type { ProductionAttachmentDraft } from './useProductionTableAttachments'

test('mixed image and text paste undo and redo restore one complete operation', () => {
  const history = new ProductionWorkspaceDraftHistory()
  const file = new File(['a'], '甲.png', { type: 'image/png' })
  const after = { cells: {}, attachments: { image: { files: [file], removals: [] } as unknown as ProductionAttachmentDraft } }
  history.record({ cells: {}, attachments: {} }, after)
  assert.deepEqual(history.undo(), { cells: {}, attachments: {} })
  assert.equal(history.redo()!.attachments.image!.files[0], file)
})

test('replacing a same-named file with different bytes is a distinct undo step', () => {
  const history = new ProductionWorkspaceDraftHistory()
  const attachment = (text: string) => ({ cells: {}, attachments: { image: { files: [new File([text], '同名.png', { type: 'image/png', lastModified: 1 })], removals: [] } as unknown as ProductionAttachmentDraft } })
  const first = attachment('a')
  const second = attachment('b')
  history.record(first, second)
  assert.equal(history.undo()!.attachments.image!.files[0], first.attachments.image.files[0])
})
