export const WORKSPACE_CHECKBOX_COL_WIDTH = 44
export const WORKSPACE_INDEX_COL_WIDTH = 52
export const WORKSPACE_FROZEN_DATA_COLUMN_IDS = ['image', 'materialStyle'] as const

export type WorkspaceStickyTone = 'header' | 'default' | 'selected' | 'recognizing' | 'unread' | 'withdrawn' | 'urgent' | 'urgentSelected'

export function isWorkspaceFrozenDataColumn(id: string) {
  return (WORKSPACE_FROZEN_DATA_COLUMN_IDS as readonly string[]).includes(id)
}

export function pinWorkspaceFrozenColumns<T extends string>(visibleIds: T[], frozenIds: readonly string[] = WORKSPACE_FROZEN_DATA_COLUMN_IDS): T[] {
  const frozen = frozenIds === WORKSPACE_FROZEN_DATA_COLUMN_IDS
    ? visibleIds.filter((id) => frozenIds.includes(id))
    : frozenIds.filter((id): id is T => visibleIds.includes(id as T))
  const rest = visibleIds.filter((id) => !frozenIds.includes(id))
  return [...frozen, ...rest]
}

export function workspaceFrozenColumnLefts(visibleIds: string[], widthOf: (id: string) => number, frozenIds: readonly string[] = WORKSPACE_FROZEN_DATA_COLUMN_IDS, includeCheckbox = true) {
  const indexLeft = includeCheckbox ? WORKSPACE_CHECKBOX_COL_WIDTH : 0
  const lefts = new Map<string, number>([
    ...(includeCheckbox ? [['__checkbox', 0] as const] : []),
    ['__index', indexLeft],
  ])
  let left = indexLeft + WORKSPACE_INDEX_COL_WIDTH
  for (const id of frozenIds) {
    if (!visibleIds.includes(id)) continue
    lefts.set(id, left)
    left += widthOf(id)
  }
  return { lefts, lastFrozenId: [...lefts.keys()].at(-1) ?? '__index' }
}

export function workspaceStickyFill(tone: WorkspaceStickyTone = 'default') {
  if (tone === 'header') return 'bg-surface-muted'
  if (tone === 'recognizing') return 'bg-warning-surface group-hover:bg-[#fff1d6] group-focus-visible:bg-brand-surface'
  if (tone === 'urgent') return 'bg-danger-surface group-hover:bg-[#ffeee8] group-focus-visible:bg-[#ffeee8]'
  if (tone === 'urgentSelected') return 'bg-[#fde8e1] group-hover:bg-[#fce0d7] group-focus-visible:bg-[#fce0d7]'
  if (tone === 'unread') return 'bg-[#ecf8f2] group-hover:bg-[#e2f5eb] group-focus-visible:bg-brand-surface'
  if (tone === 'withdrawn') return 'bg-[#fffaf3] group-hover:bg-[#fff4e3] group-focus-visible:bg-brand-surface'
  if (tone === 'selected') return 'bg-brand-surface group-hover:bg-[#e1f2eb] group-focus-visible:bg-brand-surface'
  return 'bg-white group-hover:bg-surface-muted group-focus-visible:bg-brand-surface'
}

export function workspaceStickyClass(input: { header?: boolean; last?: boolean; tone?: WorkspaceStickyTone } = {}) {
  const tone = input.header ? 'header' : (input.tone ?? 'default')
  const z = input.header ? 'z-[5]' : 'z-[2]'
  const edge = input.last ? 'shadow-[1px_0_0_var(--color-border),4px_0_10px_-4px_rgb(31_35_41/0.12)]' : ''
  return `sticky ${input.header ? 'top-0 ' : ''}${z} ${workspaceStickyFill(tone)} ${edge}`.trim()
}

export function workspaceStickyStyle(left: number | undefined) {
  return left == null ? undefined : { left }
}

export function workspaceStickyTone(input: { recognizing?: boolean; unreadRecognition?: boolean; selected?: boolean; withdrawn?: boolean; urgent?: boolean }): WorkspaceStickyTone {
  if (input.recognizing) return 'recognizing'
  if (input.urgent) return input.selected ? 'urgentSelected' : 'urgent'
  if (input.unreadRecognition) return 'unread'
  if (input.selected) return 'selected'
  if (input.withdrawn) return 'withdrawn'
  return 'default'
}
