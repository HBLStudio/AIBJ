import assert from 'node:assert/strict'
import test from 'node:test'
import {
  WORKFLOW_NEXT_EMPTY_MESSAGE,
  WORKFLOW_NEXT_FAILED_MESSAGE,
  WORKFLOW_NEXT_OPENED_MESSAGE,
  advanceToNextWorkflowRecord,
  nextWorkflowRecordId,
  shouldAdvanceAfterWorkflowAction,
  workflowDetailPath,
  workflowNextPath,
} from './workflowNext'

test('only submit review and approve advance to the next pending record', () => {
  assert.equal(shouldAdvanceAfterWorkflowAction('submit_review'), true)
  assert.equal(shouldAdvanceAfterWorkflowAction('approve'), true)
  assert.equal(shouldAdvanceAfterWorkflowAction('return'), false)
  assert.equal(shouldAdvanceAfterWorkflowAction('transfer'), false)
  assert.equal(shouldAdvanceAfterWorkflowAction('return_to_follower'), false)
  assert.equal(shouldAdvanceAfterWorkflowAction('withdraw_review'), false)
  assert.equal(shouldAdvanceAfterWorkflowAction('withdraw_approval'), false)
  assert.equal(shouldAdvanceAfterWorkflowAction('save'), false)
})

test('workflow next path encodes record type, current id and action', () => {
  assert.equal(
    workflowNextPath('quote', 'rec/current', 'submit_review'),
    '/api/workflow/next?recordType=quote&currentRecordId=rec%2Fcurrent&afterAction=submit_review',
  )
  assert.equal(
    workflowNextPath('laborFee', 'rec-labor', 'approve'),
    '/api/workflow/next?recordType=laborFee&currentRecordId=rec-labor&afterAction=approve',
  )
})

test('workflow detail path uses the matching workspace route', () => {
  assert.equal(workflowDetailPath('quote', 'rec A'), '/quotes/rec%20A')
  assert.equal(workflowDetailPath('laborFee', 'rec-labor'), '/labor-fee/rec-labor')
})

test('nextWorkflowRecordId ignores empty or current ids', () => {
  assert.equal(nextWorkflowRecordId({ recordId: 'rec-next' }, 'rec-current'), 'rec-next')
  assert.equal(nextWorkflowRecordId({ recordId: ' rec-next ' }, 'rec-current'), 'rec-next')
  assert.equal(nextWorkflowRecordId({ recordId: 'rec-current' }, 'rec-current'), null)
  assert.equal(nextWorkflowRecordId({ recordId: null }, 'rec-current'), null)
  assert.equal(nextWorkflowRecordId({ recordId: '' }, 'rec-current'), null)
  assert.equal(nextWorkflowRecordId({}, 'rec-current'), null)
})

async function withMockFetch<T>(handler: typeof fetch, run: () => Promise<T>) {
  const original = globalThis.fetch
  globalThis.fetch = handler
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

test('advanceToNextWorkflowRecord skips return and transfer', async () => {
  const result = await advanceToNextWorkflowRecord({
    recordType: 'quote',
    currentRecordId: 'rec-current',
    afterAction: 'return',
    locationState: null,
    navigate: (() => {
      throw new Error('should not navigate')
    }) as never,
    notify: () => {
      throw new Error('should not notify')
    },
  })
  assert.equal(result, 'skipped')
})

test('advanceToNextWorkflowRecord opens the next record and keeps location state', async () => {
  const navigated: Array<{ path: string; state: unknown }> = []
  const notes: string[] = []
  const result = await withMockFetch(async () => new Response(JSON.stringify({ recordId: 'rec-next' }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  }), () => advanceToNextWorkflowRecord({
    recordType: 'quote',
    currentRecordId: 'rec-current',
    afterAction: 'submit_review',
    locationState: { from: '/quotes' },
    navigate: ((path: string, options?: { state?: unknown }) => {
      navigated.push({ path, state: options?.state })
    }) as never,
    notify: (_tone, title) => { notes.push(title) },
  }))
  assert.equal(result, 'opened')
  assert.deepEqual(navigated, [{ path: '/quotes/rec-next', state: { from: '/quotes' } }])
  assert.deepEqual(notes, [WORKFLOW_NEXT_OPENED_MESSAGE])
})

for (const recordType of ['quote', 'laborFee'] as const) {
  test(`next ${recordType} request and detail stay in the test range while keeping the return state`, async () => {
    const state = { returnTo: recordType === 'quote' ? '/quotes?scope=test&status=报价审核' : '/labor-fee?scope=test&status=老板审核' }
    const paths: unknown[] = []
    const result = await withMockFetch(async input => {
      assert.equal(new URL(String(input), 'https://local.invalid').searchParams.get('scope'), 'test')
      return Response.json({ recordId: 'next-test' })
    }, () => advanceToNextWorkflowRecord({
      recordType, currentRecordId: 'current-test', afterAction: 'approve', scope: 'test',
      locationState: state, navigate: ((path: string, options?: { state?: unknown }) => paths.push({ path, state: options?.state })) as never,
      notify: () => {},
    }))
    assert.equal(result, 'opened')
    assert.deepEqual(paths, [{ path: `${recordType === 'quote' ? '/quotes' : '/labor-fee'}/next-test?scope=test`, state }])
  })
}

test('advanceToNextWorkflowRecord stays when the queue is empty', async () => {
  const notes: string[] = []
  const result = await withMockFetch(async () => new Response(JSON.stringify({ recordId: null }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  }), () => advanceToNextWorkflowRecord({
    recordType: 'laborFee',
    currentRecordId: 'rec-labor',
    afterAction: 'approve',
    locationState: null,
    navigate: (() => {
      throw new Error('should not navigate')
    }) as never,
    notify: (_tone, title) => { notes.push(title) },
  }))
  assert.equal(result, 'empty')
  assert.deepEqual(notes, [WORKFLOW_NEXT_EMPTY_MESSAGE])
})

test('advanceToNextWorkflowRecord reports a readable failure without navigating', async () => {
  const notes: Array<{ tone: string; title: string }> = []
  const result = await withMockFetch(async () => new Response(JSON.stringify({ error: 'workflow_next_unavailable' }), {
    status: 500,
    headers: { 'content-type': 'application/json' },
  }), () => advanceToNextWorkflowRecord({
    recordType: 'quote',
    currentRecordId: 'rec-current',
    afterAction: 'approve',
    locationState: null,
    navigate: (() => {
      throw new Error('should not navigate')
    }) as never,
    notify: (tone, title) => { notes.push({ tone, title }) },
  }))
  assert.equal(result, 'failed')
  assert.deepEqual(notes, [{ tone: 'failure', title: WORKFLOW_NEXT_FAILED_MESSAGE }])
})
