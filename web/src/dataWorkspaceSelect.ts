export const DATA_WORKSPACE_SELECT_ADD_PREFIX = '__add__:'

export const DATA_WORKSPACE_SELECT_TONES = [
  'bg-[#e8f3ff] text-[#1456f0]',
  'bg-[#d9f5d6] text-[#237b18]',
  'bg-[#fff3e0] text-[#c25705]',
  'bg-[#fde2e2] text-[#c02a26]',
  'bg-[#f0e3ff] text-[#6b2fa0]',
  'bg-[#fff7cc] text-[#8c7000]',
  'bg-[#d6f5f2] text-[#0f6e62]',
  'bg-[#fde8f3] text-[#b33173]',
  'bg-[#e4eaff] text-[#3737b8]',
  'bg-[#f2f3f5] text-[#646a73]',
] as const

export function dataWorkspaceSelectToneIndex(value: string) {
  if (value === '紧急') return 3
  if (value === '正常交期') return 1
  let hash = 0
  for (const char of value) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return hash % DATA_WORKSPACE_SELECT_TONES.length
}

export function dataWorkspaceSelectTone(value: string) {
  return DATA_WORKSPACE_SELECT_TONES[dataWorkspaceSelectToneIndex(value)] ?? DATA_WORKSPACE_SELECT_TONES[0]
}

export function dataWorkspaceSelectItems(options: string[], query: string) {
  const trimmed = query.trim()
  const needle = trimmed.toLowerCase()
  const filtered = needle ? options.filter((option) => option.toLowerCase().includes(needle)) : options
  const canAdd = Boolean(trimmed) && !options.some((option) => option === trimmed)
  const items = canAdd ? [...filtered, `${DATA_WORKSPACE_SELECT_ADD_PREFIX}${trimmed}`] : filtered
  return { trimmed, filtered, canAdd, items }
}

export function isDataWorkspaceSelectAddItem(item: string) {
  return item.startsWith(DATA_WORKSPACE_SELECT_ADD_PREFIX)
}

export function dataWorkspaceSelectItemLabel(item: string, query: string) {
  return isDataWorkspaceSelectAddItem(item) ? `添加「${query.trim()}」` : item
}

export function dataWorkspaceSelectItemValue(item: string, query: string) {
  return isDataWorkspaceSelectAddItem(item) ? query.trim() : item
}
