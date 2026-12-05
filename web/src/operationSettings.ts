import { useSyncExternalStore } from 'react'
import { DEFAULT_WORKSPACE_LIST_DENSITY, type WorkspaceListDensity } from './workspaceListDensity'

export const OPERATION_SETTINGS_STORAGE_KEY = 'aibj.operation-settings.v1'

export type ListHorizontalScrollbarPosition = 'top' | 'bottom'
export type WorkspaceActionMode = 'buttons' | 'context-menu'

export type OperationSettings = {
  openRecordsInNewTab: boolean
  selectOnlyFromCheckboxColumn: boolean
  listPageVerticalScroll: boolean
  listHorizontalScrollbarPosition: ListHorizontalScrollbarPosition
  autoSaveDetailEdits: boolean
  openLegacyRecordsInDialog: boolean
  useGridCreateForms: boolean
  listDensity: WorkspaceListDensity
  workspaceActionMode: WorkspaceActionMode
}

export const defaultOperationSettings: OperationSettings = {
  openRecordsInNewTab: true,
  selectOnlyFromCheckboxColumn: true,
  listPageVerticalScroll: true,
  listHorizontalScrollbarPosition: 'top',
  autoSaveDetailEdits: false,
  openLegacyRecordsInDialog: true,
  useGridCreateForms: false,
  listDensity: DEFAULT_WORKSPACE_LIST_DENSITY,
  workspaceActionMode: 'buttons',
}

const listeners = new Set<() => void>()
let snapshot: OperationSettings = { ...defaultOperationSettings }
let snapshotRaw: string | null | undefined

function parseBooleanSetting(value: unknown, fallback: boolean) {
  return typeof value === 'boolean' ? value : fallback
}

function parseHorizontalScrollbarPosition(value: unknown): ListHorizontalScrollbarPosition {
  return value === 'bottom' ? 'bottom' : defaultOperationSettings.listHorizontalScrollbarPosition
}

function parseListDensity(value: unknown): WorkspaceListDensity {
  return value === 'compact' || value === 'comfortable' ? value : DEFAULT_WORKSPACE_LIST_DENSITY
}

export function parseOperationSettings(raw: unknown): OperationSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...defaultOperationSettings }
  const record = raw as {
    openRecordsInNewTab?: unknown
    selectOnlyFromCheckboxColumn?: unknown
    listPageVerticalScroll?: unknown
    listHorizontalScrollbarPosition?: unknown
    autoSaveDetailEdits?: unknown
    autoSaveQuoteEdits?: unknown
    openLegacyRecordsInDialog?: unknown
    useGridCreateForms?: unknown
    listDensity?: unknown
    workspaceActionMode?: unknown
  }
  return {
    openRecordsInNewTab: parseBooleanSetting(record.openRecordsInNewTab, defaultOperationSettings.openRecordsInNewTab),
    selectOnlyFromCheckboxColumn: parseBooleanSetting(record.selectOnlyFromCheckboxColumn, defaultOperationSettings.selectOnlyFromCheckboxColumn),
    listPageVerticalScroll: parseBooleanSetting(record.listPageVerticalScroll, defaultOperationSettings.listPageVerticalScroll),
    listHorizontalScrollbarPosition: parseHorizontalScrollbarPosition(record.listHorizontalScrollbarPosition),
    autoSaveDetailEdits: parseBooleanSetting(
      typeof record.autoSaveDetailEdits === 'boolean' ? record.autoSaveDetailEdits : record.autoSaveQuoteEdits,
      defaultOperationSettings.autoSaveDetailEdits,
    ),
    openLegacyRecordsInDialog: parseBooleanSetting(record.openLegacyRecordsInDialog, defaultOperationSettings.openLegacyRecordsInDialog),
    useGridCreateForms: parseBooleanSetting(record.useGridCreateForms, defaultOperationSettings.useGridCreateForms),
    listDensity: parseListDensity(record.listDensity),
    workspaceActionMode: record.workspaceActionMode === 'context-menu' ? 'context-menu' : 'buttons',
  }
}

function readRaw(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage.getItem(OPERATION_SETTINGS_STORAGE_KEY)
  } catch {
    return null
  }
}

function settingsFromRaw(raw: string | null): OperationSettings {
  if (raw == null) return { ...defaultOperationSettings }
  try {
    return parseOperationSettings(JSON.parse(raw) as unknown)
  } catch {
    return { ...defaultOperationSettings }
  }
}

function notify() {
  for (const listener of listeners) listener()
}

export function readOperationSettings(): OperationSettings {
  if (snapshotRaw !== undefined) return snapshot
  const raw = readRaw()
  snapshotRaw = raw
  snapshot = settingsFromRaw(raw)
  return snapshot
}

export function writeOperationSettings(next: OperationSettings) {
  snapshot = parseOperationSettings(next)
  const serialized = JSON.stringify(snapshot)
  snapshotRaw = serialized
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(OPERATION_SETTINGS_STORAGE_KEY, serialized)
  } catch {
    /* keep the in-memory snapshot so this session still uses the chosen value */
  }
  notify()
}

export function readOpenRecordsInNewTab() {
  return readOperationSettings().openRecordsInNewTab
}

export function setOpenRecordsInNewTab(openRecordsInNewTab: boolean) {
  writeOperationSettings({ ...readOperationSettings(), openRecordsInNewTab })
}

export function readSelectOnlyFromCheckboxColumn() {
  return readOperationSettings().selectOnlyFromCheckboxColumn
}

export function setSelectOnlyFromCheckboxColumn(selectOnlyFromCheckboxColumn: boolean) {
  writeOperationSettings({ ...readOperationSettings(), selectOnlyFromCheckboxColumn })
}

export function readListPageVerticalScroll() {
  return readOperationSettings().listPageVerticalScroll
}

export function setListPageVerticalScroll(listPageVerticalScroll: boolean) {
  writeOperationSettings({ ...readOperationSettings(), listPageVerticalScroll })
}

export function readListHorizontalScrollbarPosition() {
  return readOperationSettings().listHorizontalScrollbarPosition
}

export function setListHorizontalScrollbarPosition(listHorizontalScrollbarPosition: ListHorizontalScrollbarPosition) {
  writeOperationSettings({ ...readOperationSettings(), listHorizontalScrollbarPosition: parseHorizontalScrollbarPosition(listHorizontalScrollbarPosition) })
}

export function readAutoSaveDetailEdits() {
  return readOperationSettings().autoSaveDetailEdits
}

export function setAutoSaveDetailEdits(autoSaveDetailEdits: boolean) {
  writeOperationSettings({ ...readOperationSettings(), autoSaveDetailEdits })
}

export function setOpenLegacyRecordsInDialog(openLegacyRecordsInDialog: boolean) {
  writeOperationSettings({ ...readOperationSettings(), openLegacyRecordsInDialog })
}

export function setUseGridCreateForms(useGridCreateForms: boolean) {
  writeOperationSettings({ ...readOperationSettings(), useGridCreateForms })
}

export function setListDensity(listDensity: WorkspaceListDensity) {
  writeOperationSettings({ ...readOperationSettings(), listDensity: parseListDensity(listDensity) })
}

function subscribe(onStoreChange: () => void) {
  listeners.add(onStoreChange)
  if (typeof window === 'undefined') return () => { listeners.delete(onStoreChange) }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== OPERATION_SETTINGS_STORAGE_KEY && event.key !== null) return
    snapshotRaw = undefined
    onStoreChange()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(onStoreChange)
    window.removeEventListener('storage', onStorage)
  }
}

export function useOperationSettings() {
  return useSyncExternalStore(subscribe, readOperationSettings, () => defaultOperationSettings)
}

export function setWorkspaceActionMode(workspaceActionMode: WorkspaceActionMode) {
  writeOperationSettings({ ...readOperationSettings(), workspaceActionMode })
}

export function useOpenRecordsInNewTab() {
  return useOperationSettings().openRecordsInNewTab
}

export function useSelectOnlyFromCheckboxColumn() {
  return useOperationSettings().selectOnlyFromCheckboxColumn
}

export function useListPageVerticalScroll() {
  return useOperationSettings().listPageVerticalScroll
}

export function useListHorizontalScrollbarPosition() {
  return useOperationSettings().listHorizontalScrollbarPosition
}

export function useAutoSaveDetailEdits() {
  return useOperationSettings().autoSaveDetailEdits
}

export function useOpenLegacyRecordsInDialog() {
  return useOperationSettings().openLegacyRecordsInDialog
}

export function useWorkspaceListDensity() {
  return useOperationSettings().listDensity
}
