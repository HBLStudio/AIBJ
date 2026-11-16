import assert from 'node:assert/strict'
import test from 'node:test'
import { blockerId, deferred, quoteListSseFixture, settle, targetId } from '../test-helpers/quote-list-sse-visibility.js'

const invalidation = 'event: quote.scope_changed\ndata: {}\n\n'

for (const idsOnly of [false, true]) {
  for (const scope of ['', 'test']) {
    test(`${scope || 'regular'} ${idsOnly ? 'idsOnly' : 'list'} registers actual returned rows when loss is processed after its read`, async t => {
      const fixture = await quoteListSseFixture()
      const held = deferred()
      t.after(async () => { held.resolve(); await fixture.close() })
      const stream = await fixture.open(scope)
      fixture.setTest(scope === 'test')
      fixture.setVisible(true)
      fixture.setEventGate(held.promise)
      fixture.emit(blockerId)
      await settle()
      fixture.emit()
      const reading = fixture.list({ scope, ...(idsOnly ? { idsOnly: 'true' } : {}) })
      await settle()
      assert.equal(fixture.stats().listReads, 1)
      const result = await reading.result
      assert.ok(idsOnly ? result.ids?.includes('rec-target') : result.quotes?.some(row => row.localId === targetId))
      fixture.setVisible(false)
      fixture.emit(targetId, true)
      await settle()
      held.resolve()
      await settle()
      assert.equal(stream.text(), invalidation)
    })
  }
}

for (const idsOnly of [false, true]) {
  for (const scope of ['', 'test']) {
    test(`${scope || 'regular'} ${idsOnly ? 'idsOnly' : 'list'} invalidates a stale response even when the hidden event was ignored before finish`, async t => {
    const fixture = await quoteListSseFixture()
    const held = deferred()
    t.after(async () => { held.resolve(); await fixture.close() })
    const stream = await fixture.open(scope)
    fixture.setTest(scope === 'test')
    fixture.setVisible(true)
    fixture.setListGate(held.promise)
    const reading = fixture.list({ scope, ...(idsOnly ? { idsOnly: '1' } : {}) })
    await settle()
    fixture.setVisible(false)
    fixture.emit(targetId, true)
    await settle()
    assert.equal(stream.text(), '', 'an unknown hidden event must stay anonymous and quiet until the actual result is known')
    held.resolve()
    await reading.result
    await settle()
    assert.equal(stream.text(), invalidation)
  })
  }
}

for (const idsOnly of [false, true]) {
  test(`${idsOnly ? 'idsOnly' : 'list'} invalidates a late response after an authorized deletion was already delivered`, async t => {
    const fixture = await quoteListSseFixture()
    const held = deferred()
    t.after(async () => { held.resolve(); await fixture.close() })
    const stream = await fixture.open()
    fixture.setVisible(true)
    fixture.setListGate(held.promise)
    const reading = fixture.list(idsOnly ? { idsOnly: '1' } : {})
    await settle()
    fixture.setDeleted(true)
    fixture.emit()
    await settle()
    assert.match(stream.text(), /"action":"deleted"/)
    assert.doesNotMatch(stream.text(), /并发复核客户/)
    stream.clear()
    held.resolve()
    await reading.result
    assert.equal(stream.text(), invalidation)
  })
}

test('unrelated hidden updates during a read neither invalidate nor publish quote identities', async t => {
  const fixture = await quoteListSseFixture()
  const held = deferred()
  t.after(async () => { held.resolve(); await fixture.close() })
  const stream = await fixture.open()
  fixture.setVisible(true)
  fixture.setListGate(held.promise)
  const reading = fixture.list()
  await settle()
  fixture.emit(blockerId)
  await settle()
  held.resolve()
  await reading.result
  await settle()
  assert.equal(stream.text(), '')
})

test('actual list registration reaches every matching connection but isolates identity, role simulation and record range', async t => {
  const fixture = await quoteListSseFixture()
  t.after(() => fixture.close())
  const first = await fixture.open()
  const second = await fixture.open('regular')
  const otherIdentity = await fixture.open('', 'other')
  const acting = await fixture.open('', 'acting')
  const testRange = await fixture.open('test')
  fixture.setVisible(true)
  const before = fixture.stats()
  await fixture.list().result
  assert.equal(fixture.stats().eventReads, before.eventReads, 'list registration must add no per-record database queries')
  assert.equal(first.text() + second.text() + otherIdentity.text() + acting.text() + testRange.text(), '', 'remembering a list must not emit an update and cause a reload loop')
  fixture.setVisible(false)
  fixture.emit()
  await settle()
  assert.equal(first.text(), invalidation)
  assert.equal(second.text(), invalidation)
  for (const stream of [otherIdentity, acting, testRange]) assert.equal(stream.text(), '')
})

test('idsOnly registers both aliases of returned records without remembering the lookahead row', async t => {
  const fixture = await quoteListSseFixture()
  t.after(() => fixture.close())
  const stream = await fixture.open()
  fixture.setVisible(true)
  fixture.setSelectionExtra(true)
  const result = await fixture.list({ idsOnly: '1', idsPageSize: '1' }).result
  assert.deepEqual(result.ids, ['rec-target'])
  fixture.emit(blockerId)
  await settle()
  assert.equal(stream.text(), '', 'the pagination lookahead was not returned to the caller')
  fixture.setVisible(false)
  fixture.emit(targetId, true)
  await settle()
  assert.equal(stream.text(), invalidation, 'local-only events must match the external selection alias')
})

for (const reason of ['failed', 'aborted', 'disconnected', 'stream-closed'] as const) {
  test(`a ${reason} read leaves no late registration or stale in-flight state`, async t => {
    const fixture = await quoteListSseFixture()
    const held = deferred()
    t.after(async () => { held.resolve(); await fixture.close() })
    const stream = await fixture.open()
    fixture.setVisible(true)
    fixture.setListGate(held.promise)
    const reading = fixture.list()
    await settle()
    if (reason === 'failed') fixture.setListFails(true)
    if (reason === 'aborted') reading.abort()
    if (reason === 'disconnected') reading.disconnect()
    if (reason === 'stream-closed') stream.close()
    fixture.setVisible(false)
    fixture.emit()
    await settle()
    held.resolve()
    await reading.result
    await settle()
    assert.equal(stream.text(), '')
    fixture.setListGate()
    fixture.setListFails(false)
    fixture.setVisible(true)
    const current = reason === 'stream-closed' ? await fixture.open() : stream
    await fixture.list().result
    fixture.setVisible(false)
    fixture.emit()
    await settle()
    assert.equal(current.text(), invalidation)
  })
}
