import assert from 'node:assert/strict'
import test from 'node:test'
import { productionAttachmentSaveDrafts, stageProductionAttachmentPaste } from './productionAttachmentPaste'
import type { ProductionAttachmentDraft } from './useProductionTableAttachments'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const old = { fileToken: 'old', name: '旧图.png', url: '/old.png' }
const record = { id: 'one', productImages: [old], cadImages: [old] } as ProductionListRecord
const file = (name: string) => new File([name], name, { type: 'image/png' })
const target = (mode: 'replace' | 'append', files: File[], field = 'image') => ({ record, field, label: field === 'image' ? '产品图' : 'CAD图', slot: field === 'image' ? 'productImages' as const : 'cadImages' as const, files, mode })

test('ordinary image uploads and removals carry a locked baseline without requiring a detail read', () => {
  for (const [field, slot] of [['image', 'productImages'], ['customerLogos', 'customerLogos'], ['cadImages', 'cadImages'], ['finalConfirmationImages', 'finalConfirmationImages']] as const) {
    const current = { ...record, [slot]: [old] }
    const draft = { record: current, field, label: field, slot, files: [file('新图.png')], removals: [] }
    const normalized = productionAttachmentSaveDrafts([draft])[0]!
    assert.equal(normalized.pasteMode, slot === 'cadImages' ? 'replace' : 'append')
    assert.deepEqual(normalized.expectedAttachments, ['old'])
    assert.equal('pasteMode' in draft, false)
  }
})

test('the 1024MB save budget is shared across fields on the same production order', () => {
  const sized = (size: number) => Object.defineProperty(file('大图.png'), 'size', { value: size })
  const half = 512 * 1024 * 1024
  const initial = stageProductionAttachmentPaste({}, [target('replace', [sized(half)])])
  const atLimit = stageProductionAttachmentPaste(initial, [target('replace', [sized(half)], 'cadImages')])
  assert.equal(Object.keys(atLimit).length, 2)
  assert.throws(() => stageProductionAttachmentPaste(atLimit, [target('append', [sized(1)], 'cadImages')]), /1024MB/)
  assert.equal(atLimit['one:cadImages']!.files.length, 1)
})

test('selected replace then editing append retains only the current effective draft', () => {
  let drafts: Record<string, ProductionAttachmentDraft> = {}
  drafts = stageProductionAttachmentPaste(drafts, [target('replace', [file('甲.png')])])
  drafts = stageProductionAttachmentPaste(drafts, [target('append', [file('乙.png')])])
  assert.deepEqual(drafts['one:image']!.files.map((file) => file.name), ['甲.png', '乙.png'])
  assert.deepEqual(drafts['one:image']!.removals, [old])
  assert.equal(drafts['one:image']!.pasteMode, 'replace')
  drafts = stageProductionAttachmentPaste(drafts, [target('replace', [file('丙.png')])])
  assert.deepEqual(drafts['one:image']!.files.map((file) => file.name), ['丙.png'])
})

test('CAD append preserves old images and counts them against the shared limit', () => {
  const drafts = stageProductionAttachmentPaste({}, [target('append', [file('新图.png')], 'cadImages')])
  assert.equal(drafts['one:cadImages']!.pasteMode, 'append')
  assert.deepEqual(drafts['one:cadImages']!.removals, [])
  assert.throws(() => stageProductionAttachmentPaste({}, [target('append', Array.from({ length: 10 }, (_, i) => file(i + '.png')), 'cadImages')]), /10/)
})

test('replacement counts new effective files and keeps a baseline for concurrent save checks', () => {
  const drafts = stageProductionAttachmentPaste({}, [target('replace', Array.from({ length: 10 }, (_, i) => file(i + '.png')))])
  assert.equal(drafts['one:image']!.files.length, 10)
  assert.deepEqual(drafts['one:image']!.expectedAttachments, ['old'])
})

test('batch validation is atomic and never changes the input draft or accepts unidentified originals', () => {
  const original = stageProductionAttachmentPaste({}, [target('replace', [file('甲.png')])])
  assert.throws(() => stageProductionAttachmentPaste(original, [target('replace', [file('乙.png')]), target('replace', [new File([], 'empty.png', { type: 'image/png' })], 'cadImages')]), /空文件/)
  assert.deepEqual(original['one:image']!.files.map((file) => file.name), ['甲.png'])
  assert.throws(() => stageProductionAttachmentPaste({}, [{ ...target('replace', [file('新图.png')]), record: { ...record, productImages: [{ ...old, fileToken: '' }] } }]), /历史附件/)
})

test('mixing a pasted field with existing upload or removal drafts supplies all affected image modes and baselines', () => {
  const image = stageProductionAttachmentPaste({}, [target('replace', [file('甲.png')])])['one:image']!
  const cad = { record, field: 'cadImages', label: 'CAD图', slot: 'cadImages' as const, files: [file('CAD.png')], removals: [] }
  const logos = { ...cad, field: 'customerLogos', label: 'LOGO图', slot: 'customerLogos' as const, files: [], removals: [old], record: { ...record, customerLogos: [old] } }
  const result = productionAttachmentSaveDrafts([image, cad, logos])
  assert.deepEqual(result.map((draft) => [draft.slot, draft.pasteMode, draft.expectedAttachments]), [['productImages', 'replace', ['old']], ['cadImages', 'replace', ['old']], ['customerLogos', 'append', ['old']]])
  assert.equal(cad.files.length, 1)
  assert.equal('pasteMode' in cad, false)
})

test('append after a legacy CAD replacement upload must not bring back old CAD', () => {
  const legacy = { record, field: 'cadImages', label: 'CAD图', slot: 'cadImages' as const, files: [file('甲.png')], removals: [] }
  const next = stageProductionAttachmentPaste({ 'one:cadImages': legacy }, [target('append', [file('乙.png')], 'cadImages')])['one:cadImages']!
  assert.equal(next.pasteMode, 'replace')
  assert.deepEqual(next.files.map((file) => file.name), ['甲.png', '乙.png'])
  assert.deepEqual(next.removals, [old])
})

test('a removal-only CAD draft in mixed save must preserve the unremoved CAD files', () => {
  const second = { ...old, fileToken: 'other-old', name: '应保留.png' }
  const cad = { record: { ...record, cadImages: [old, second] }, field: 'cadImages', label: 'CAD图', slot: 'cadImages' as const, files: [], removals: [old] }
  const image = stageProductionAttachmentPaste({}, [target('replace', [file('新图.png')])])['one:image']!
  const normalized = productionAttachmentSaveDrafts([image, cad])[1]!
  assert.equal(normalized.pasteMode, 'append')
  assert.deepEqual(normalized.expectedAttachments, ['old', 'other-old'])
  assert.deepEqual(normalized.removals, [old])
})
