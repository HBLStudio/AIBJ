import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from './apiClient'
import { saveLaborDetailChanges, type InFlightLaborSave, type LaborDetailSaveState, type SaveLaborDetailContext } from './laborDetailSave'

function fixture(overrides: Partial<SaveLaborDetailContext> = {}) {
  const originalDraftRef: { current: Record<string, string> } = {
    current: {
      材质: 'S925',
      款式: '耳圈',
      倒模重量: '',
      最终价格: '',
      最终版费: '',
      半成品重量: '0',
      生产要求: '旧要求',
    },
  }
  const draftState: { current: Record<string, string> } = {
    current: {
      ...originalDraftRef.current,
      倒模重量: '2.2',
      最终版费: '17',
    },
  }
  const state = {
    savingHistory: [] as boolean[],
    savedFieldsHistory: [] as Array<Record<string, string>>,
    appliedFieldsHistory: [] as Array<Record<string, string>>,
    detailSaveCalls: 0,
    refreshes: 0,
  }
  const detailSaveRef: { current: LaborDetailSaveState | null } = {
    current: {
      canSave: true,
      saving: false,
      changeSeq: 1,
      save: async () => { state.detailSaveCalls += 1; return true },
      validate: () => null,
      loadError: null,
    },
  }
  const inFlightRef = { current: null as InFlightLaborSave | null }
  const context: SaveLaborDetailContext = {
    recordId: 'GF202610150029',
    getDraft: () => draftState.current,
    originalDraftRef,
    requirementsOnly: false,
    canSaveFields: true,
    getDetailSave: () => detailSaveRef.current,
    saveFields: async (_id, fields) => { state.savedFieldsHistory.push(fields) },
    applySavedFields: (fields) => { state.appliedFieldsHistory.push(fields) },
    onOperationRecordsRefresh: () => { state.refreshes += 1 },
    setLaborSaving: (saving) => { state.savingHistory.push(saving) },
    inFlightRef,
    ...overrides,
  }
  return { context, state, originalDraftRef, draftState, detailSaveRef, inFlightRef }
}

test('工费任一金额非法时不写入其他字段和明细，修正为零或清空后可保存', async () => {
  for (const [field, amount] of [['最终价格', '-2.5'], ['最终版费', '1e2'], ['样品费', '1.2.3']]) {
    const { context, state, draftState, originalDraftRef } = fixture()
    originalDraftRef.current[field] = '50'
    draftState.current[field] = amount
    await assert.rejects(saveLaborDetailChanges(context), (error: unknown) => error instanceof ApiError && Boolean(error.code?.endsWith('_invalid')))
    assert.equal(state.savedFieldsHistory.length, 0)
    assert.equal(state.detailSaveCalls, 0)
    assert.equal(state.refreshes, 0)
    draftState.current[field] = field === '最终价格' ? '0' : ''
    await saveLaborDetailChanges(context)
    assert.equal(state.savedFieldsHistory[0][field], draftState.current[field])
    assert.equal(state.detailSaveCalls, 1)
  }
})

test('commits already-saved fields when detail-rows save fails so retries do not duplicate field writes', async () => {
  let detailAttempts = 0
  const { context, state, originalDraftRef, detailSaveRef } = fixture()
  detailSaveRef.current = {
    canSave: true,
    saving: false,
    changeSeq: 1,
    validate: () => null,
    save: async () => {
      detailAttempts += 1
      if (detailAttempts === 1) throw new ApiError('labor_detail_save_failed', 500, 'labor_detail_save_failed', 'req-1')
      return true
    },
  }

  await assert.rejects(
    saveLaborDetailChanges(context),
    (error: unknown) => error instanceof Error && /部分内容保存失败.*工费明细保存失败/.test(error.message),
  )
  assert.deepEqual(state.savedFieldsHistory, [{ 倒模重量: '2.2', 最终版费: '17' }])
  assert.deepEqual(state.appliedFieldsHistory, [{ 倒模重量: '2.2', 最终版费: '17' }])
  assert.equal(originalDraftRef.current.倒模重量, '2.2')
  assert.equal(originalDraftRef.current.最终版费, '17')
  assert.equal(state.refreshes, 1)

  const retryResult = await saveLaborDetailChanges(context)
  assert.equal(retryResult, 'GF202610150029')
  assert.equal(detailAttempts, 2)
  assert.equal(state.savedFieldsHistory.length, 1, 'retry must not resend already-saved fields')
  assert.equal(state.refreshes, 2)
})

test('blocks field write upfront when detail-rows validation fails', async () => {
  let detailCalled = false
  const { context, state, originalDraftRef, detailSaveRef } = fixture()
  detailSaveRef.current = {
    canSave: true,
    saving: false,
    changeSeq: 1,
    validate: () => 'quote_stone_weight_required',
    save: async () => { detailCalled = true; return true },
  }

  await assert.rejects(
    saveLaborDetailChanges(context),
    (error: unknown) => error instanceof ApiError && error.code === 'quote_stone_weight_required',
  )
  assert.equal(state.savedFieldsHistory.length, 0)
  assert.equal(detailCalled, false)
  assert.equal(originalDraftRef.current.倒模重量, '')
  assert.equal(state.refreshes, 0)
})

test('blocks full save when detail-rows failed to load, but allows requirements-only save', async () => {
  const { context, state, detailSaveRef } = fixture()
  detailSaveRef.current = {
    canSave: false,
    saving: false,
    loadError: '加载明细失败，请稍后重试。',
    save: async () => true,
  }

  await assert.rejects(saveLaborDetailChanges(context), /工费明细尚未加载成功/)
  assert.equal(state.savedFieldsHistory.length, 0)

  const reqOnly = fixture({ requirementsOnly: true })
  reqOnly.draftState.current = { 生产要求: '新要求', 倒模重量: '2.2', 最终版费: '17' }
  reqOnly.detailSaveRef.current = {
    canSave: false,
    saving: false,
    loadError: '加载明细失败，请稍后重试。',
    save: async () => assert.fail('requirements-only must not save detail rows'),
  }
  assert.equal(await saveLaborDetailChanges(reqOnly.context), 'GF202610150029')
  assert.deepEqual(reqOnly.state.savedFieldsHistory, [{ 生产要求: '新要求' }])
  assert.equal(reqOnly.originalDraftRef.current.生产要求, '新要求')
  assert.equal(reqOnly.originalDraftRef.current.倒模重量, '', 'unsent fields must stay dirty in originalDraft')
})

test('deduplicates concurrent saves and prevents waiting workflow action from repeating fields or details', async () => {
  let releaseFirst!: () => void
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
  const { context, state } = fixture({
    saveFields: async (_id, fields) => {
      state.savedFieldsHistory.push(fields)
      if (state.savedFieldsHistory.length === 1) await firstGate
    },
  })

  const first = saveLaborDetailChanges(context)
  const skipped = await saveLaborDetailChanges(context)
  assert.equal(skipped, false, 'overlapping save must be skipped instead of sending duplicate PUT')

  const waitingAction = saveLaborDetailChanges({ ...context, waitForInFlight: true })
  releaseFirst()
  assert.equal(await first, 'GF202610150029')
  assert.equal(await waitingAction, 'GF202610150029')
  assert.equal(state.savedFieldsHistory.length, 1, 'waiting action must not re-send already committed fields')
  assert.equal(state.detailSaveCalls, 1, 'waiting action must not re-send detail rows already saved by in-flight save')
})

test('waiting workflow action aborts when the in-flight save fails', async () => {
  let releaseFirst!: () => void
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
  const { context, detailSaveRef } = fixture()
  detailSaveRef.current = {
    canSave: true,
    saving: false,
    changeSeq: 1,
    validate: () => null,
    save: async () => {
      await firstGate
      throw new ApiError('quote_stone_weight_required', 400, 'quote_stone_weight_required', null)
    },
  }

  const first = saveLaborDetailChanges(context)
  const waitingAction = saveLaborDetailChanges({ ...context, waitForInFlight: true })
  releaseFirst()
  await assert.rejects(first, /部分内容保存失败/)
  await assert.rejects(waitingAction, /部分内容保存失败/)
})

test('validates and trims SKU before persisting labor fields', async () => {
  const empty = fixture({ allowedFields: ['SKU', '倒模重量'] })
  empty.originalDraftRef.current = { SKU: 'OLD-SKU', 倒模重量: '' }
  empty.draftState.current = { SKU: '   ', 倒模重量: '' }
  empty.detailSaveRef.current = null
  await assert.rejects(
    saveLaborDetailChanges(empty.context),
    (error: unknown) => error instanceof ApiError && error.code === 'labor_sku_required',
  )
  assert.equal(empty.state.savedFieldsHistory.length, 0)

  const valid = fixture({ allowedFields: ['SKU', '倒模重量'] })
  valid.originalDraftRef.current = { SKU: 'OLD-SKU', 倒模重量: '' }
  valid.draftState.current = { SKU: '  NEW-SKU-88  ', 倒模重量: '' }
  valid.detailSaveRef.current = null
  assert.equal(await saveLaborDetailChanges(valid.context), 'GF202610150029')
  assert.deepEqual(valid.state.savedFieldsHistory, [{ SKU: 'NEW-SKU-88' }])
  assert.deepEqual(valid.state.appliedFieldsHistory, [{ SKU: 'NEW-SKU-88' }])
  assert.equal(valid.originalDraftRef.current.SKU, 'NEW-SKU-88')
})
