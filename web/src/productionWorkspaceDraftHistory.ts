import { productionDraftSnapshot, type ProductionDraftSnapshot } from './productionDraftHistory'
import type { ProductionAttachmentSnapshot } from './productionAttachmentPaste'

export type ProductionWorkspaceDraftSnapshot = { cells: ProductionDraftSnapshot; attachments: ProductionAttachmentSnapshot }
const fileIds = new WeakMap<File, number>()
let nextFileId = 0
function fileId(file: File) { if (!fileIds.has(file)) fileIds.set(file, ++nextFileId); return fileIds.get(file) }
function snapshot(value: ProductionWorkspaceDraftSnapshot): ProductionWorkspaceDraftSnapshot {
  return { cells: productionDraftSnapshot(value.cells), attachments: Object.fromEntries(Object.entries(value.attachments).map(([key, draft]) => [key, { ...draft, files: [...draft.files], removals: [...draft.removals], error: undefined }])) }
}
function signature(value: ProductionWorkspaceDraftSnapshot) {
  return JSON.stringify([
    Object.keys(value.cells).sort().map((key) => [key, value.cells[key]!.value, value.cells[key]!.original, value.cells[key]!.status === 'saved']),
    Object.keys(value.attachments).sort().map((key) => { const draft = value.attachments[key]!; return [key, draft.files.map(fileId), draft.removals.map((file) => file.fileToken), draft.pasteMode, draft.expectedAttachments, draft.clearUndo] }),
  ])
}

export class ProductionWorkspaceDraftHistory {
  private past: { before: ProductionWorkspaceDraftSnapshot; after: ProductionWorkspaceDraftSnapshot }[] = []
  private future: typeof this.past = []
  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }
  record(before: ProductionWorkspaceDraftSnapshot, after: ProductionWorkspaceDraftSnapshot) {
    const entry = { before: snapshot(before), after: snapshot(after) }
    if (signature(entry.before) === signature(entry.after)) return
    this.past.push(entry)
    if (this.past.length > 50) this.past.shift()
    this.future = []
  }
  undo() { const entry = this.past.pop(); if (!entry) return null; this.future.push(entry); return snapshot(entry.before) }
  redo() { const entry = this.future.pop(); if (!entry) return null; this.past.push(entry); return snapshot(entry.after) }
  clear() { this.past = []; this.future = [] }
}
