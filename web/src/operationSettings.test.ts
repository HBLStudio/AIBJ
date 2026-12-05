import assert from 'node:assert/strict'
import test from 'node:test'
import {
  OPERATION_SETTINGS_STORAGE_KEY,
  defaultOperationSettings,
  parseOperationSettings,
  readAutoSaveDetailEdits,
  readListHorizontalScrollbarPosition,
  readListPageVerticalScroll,
  readOpenRecordsInNewTab,
  readOperationSettings,
  readSelectOnlyFromCheckboxColumn,
  setAutoSaveDetailEdits,
  setListHorizontalScrollbarPosition,
  setListPageVerticalScroll,
  setOpenRecordsInNewTab,
  setOpenLegacyRecordsInDialog,
  setSelectOnlyFromCheckboxColumn,
  setWorkspaceActionMode,
  writeOperationSettings,
} from './operationSettings'

test('parseOperationSettings defaults missing or invalid values to new-tab, checkbox-only, page-scroll on, legacy dialog on, top scrollbar and auto-save off', () => {
  assert.deepEqual(parseOperationSettings(null), defaultOperationSettings)
  assert.deepEqual(parseOperationSettings('nope'), defaultOperationSettings)
  assert.deepEqual(parseOperationSettings([]), defaultOperationSettings)
  assert.deepEqual(parseOperationSettings({}), defaultOperationSettings)
  assert.deepEqual(parseOperationSettings({ openRecordsInNewTab: 'yes' }), defaultOperationSettings)
  assert.deepEqual(parseOperationSettings({ openRecordsInNewTab: false }), {
    openRecordsInNewTab: false,
    selectOnlyFromCheckboxColumn: true,
    listPageVerticalScroll: true,
    listHorizontalScrollbarPosition: 'top',
    autoSaveDetailEdits: false,
    openLegacyRecordsInDialog: true,
    useGridCreateForms: false,
    listDensity: 'standard',
    workspaceActionMode: 'buttons',
  })
  assert.deepEqual(parseOperationSettings({ selectOnlyFromCheckboxColumn: false }), {
    openRecordsInNewTab: true,
    selectOnlyFromCheckboxColumn: false,
    listPageVerticalScroll: true,
    listHorizontalScrollbarPosition: 'top',
    autoSaveDetailEdits: false,
    openLegacyRecordsInDialog: true,
    useGridCreateForms: false,
    listDensity: 'standard',
    workspaceActionMode: 'buttons',
  })
  assert.deepEqual(parseOperationSettings({ listPageVerticalScroll: false }), {
    openRecordsInNewTab: true,
    selectOnlyFromCheckboxColumn: true,
    listPageVerticalScroll: false,
    listHorizontalScrollbarPosition: 'top',
    autoSaveDetailEdits: false,
    openLegacyRecordsInDialog: true,
    useGridCreateForms: false,
    listDensity: 'standard',
    workspaceActionMode: 'buttons',
  })
  assert.deepEqual(parseOperationSettings({ listHorizontalScrollbarPosition: 'bottom' }), {
    openRecordsInNewTab: true,
    selectOnlyFromCheckboxColumn: true,
    listPageVerticalScroll: true,
    listHorizontalScrollbarPosition: 'bottom',
    autoSaveDetailEdits: false,
    openLegacyRecordsInDialog: true,
    useGridCreateForms: false,
    listDensity: 'standard',
    workspaceActionMode: 'buttons',
  })
  assert.deepEqual(parseOperationSettings({ autoSaveDetailEdits: true }), {
    openRecordsInNewTab: true,
    selectOnlyFromCheckboxColumn: true,
    listPageVerticalScroll: true,
    listHorizontalScrollbarPosition: 'top',
    autoSaveDetailEdits: true,
    openLegacyRecordsInDialog: true,
    useGridCreateForms: false,
    listDensity: 'standard',
    workspaceActionMode: 'buttons',
  })
  assert.deepEqual(parseOperationSettings({ autoSaveQuoteEdits: true }), {
    openRecordsInNewTab: true,
    selectOnlyFromCheckboxColumn: true,
    listPageVerticalScroll: true,
    listHorizontalScrollbarPosition: 'top',
    autoSaveDetailEdits: true,
    openLegacyRecordsInDialog: true,
    useGridCreateForms: false,
    listDensity: 'standard',
    workspaceActionMode: 'buttons',
  })
  assert.deepEqual(parseOperationSettings({ listHorizontalScrollbarPosition: 'side' }), defaultOperationSettings)
  assert.deepEqual(parseOperationSettings({ openRecordsInNewTab: true, extra: 1 }), defaultOperationSettings)
  assert.equal(parseOperationSettings({ workspaceActionMode: 'unknown' }).workspaceActionMode, 'buttons')
})

test('operation settings persist all switches and keep unspecified fields at their defaults', () => {
  const memory = new Map<string, string>()
  const previous = globalThis.localStorage
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => { memory.set(key, value) },
      removeItem: (key: string) => { memory.delete(key) },
    },
  })
  try {
    memory.clear()
    writeOperationSettings({
      openRecordsInNewTab: true,
      selectOnlyFromCheckboxColumn: true,
      listPageVerticalScroll: true,
      listHorizontalScrollbarPosition: 'top',
      autoSaveDetailEdits: false,
      openLegacyRecordsInDialog: true,
      useGridCreateForms: false,
      listDensity: 'standard',
      workspaceActionMode: 'buttons',
    })
    assert.equal(readOpenRecordsInNewTab(), true)
    assert.equal(readSelectOnlyFromCheckboxColumn(), true)
    assert.equal(readListPageVerticalScroll(), true)
    assert.equal(readListHorizontalScrollbarPosition(), 'top')
    assert.equal(readAutoSaveDetailEdits(), false)
    assert.equal(readOperationSettings().openLegacyRecordsInDialog, true)
    setOpenRecordsInNewTab(false)
    assert.equal(readOpenRecordsInNewTab(), false)
    assert.equal(readSelectOnlyFromCheckboxColumn(), true)
    assert.equal(readListPageVerticalScroll(), true)
    assert.equal(JSON.parse(memory.get(OPERATION_SETTINGS_STORAGE_KEY) ?? '{}').openRecordsInNewTab, false)
    setSelectOnlyFromCheckboxColumn(false)
    assert.equal(readSelectOnlyFromCheckboxColumn(), false)
    assert.equal(JSON.parse(memory.get(OPERATION_SETTINGS_STORAGE_KEY) ?? '{}').selectOnlyFromCheckboxColumn, false)
    setListPageVerticalScroll(false)
    assert.equal(readListPageVerticalScroll(), false)
    assert.equal(JSON.parse(memory.get(OPERATION_SETTINGS_STORAGE_KEY) ?? '{}').listPageVerticalScroll, false)
    setListHorizontalScrollbarPosition('bottom')
    assert.equal(readListHorizontalScrollbarPosition(), 'bottom')
    assert.equal(JSON.parse(memory.get(OPERATION_SETTINGS_STORAGE_KEY) ?? '{}').listHorizontalScrollbarPosition, 'bottom')
    setAutoSaveDetailEdits(true)
    assert.equal(readAutoSaveDetailEdits(), true)
    assert.equal(JSON.parse(memory.get(OPERATION_SETTINGS_STORAGE_KEY) ?? '{}').autoSaveDetailEdits, true)
    setOpenLegacyRecordsInDialog(false)
    assert.equal(readOperationSettings().openLegacyRecordsInDialog, false)
    assert.equal(JSON.parse(memory.get(OPERATION_SETTINGS_STORAGE_KEY) ?? '{}').openLegacyRecordsInDialog, false)
    setWorkspaceActionMode('context-menu')
    assert.equal(readOperationSettings().workspaceActionMode, 'context-menu')
    assert.equal(readOperationSettings().openLegacyRecordsInDialog, false)
    assert.equal(parseOperationSettings(JSON.parse(memory.get(OPERATION_SETTINGS_STORAGE_KEY) ?? '{}')).workspaceActionMode, 'context-menu')
    writeOperationSettings({
      openRecordsInNewTab: true,
      selectOnlyFromCheckboxColumn: true,
      listPageVerticalScroll: true,
      listHorizontalScrollbarPosition: 'top',
      autoSaveDetailEdits: false,
      openLegacyRecordsInDialog: true,
      useGridCreateForms: false,
      listDensity: 'standard',
      workspaceActionMode: 'buttons',
    })
    assert.deepEqual(readOperationSettings(), defaultOperationSettings)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: previous })
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
