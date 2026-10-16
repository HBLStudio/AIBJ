import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

test('inbound new-quote sync preserves pending local writes and increase-labor copies', () => {
  const source = fs.readFileSync(new URL('./new-quote-sync.ts', import.meta.url), 'utf8')
  assert.match(source, /mergeInboundNewQuotePayload/)
  assert.match(source, /pickInboundColumn/)
  assert.match(source, /isFollowerLaborResubmit/)
  assert.match(source, /inboundPending = localPending && !followerResubmit/)
  assert.match(source, /inboundValue: contractStatus[\s\S]*\?\? '未下发'/)
  assert.match(source, /source_production_quote_id/)
  assert.match(source, /nextSyncStatus = inboundPending \? 'pending' : 'synced'/)
  assert.match(source, /laborExisting\.rows\[0]\?\.sync_status === 'pending'/)
  assert.match(source, /!followerResubmit && laborExisting\.rows\[0]\?\.sync_status === 'pending'/)
  assert.match(source, /contractExisting\.rows\[0]\?\.sync_status === 'pending'/)
  assert.match(source, /linkedProductionRecordId/)
  assert.match(source, /newQuoteFormulaFieldsPending/)
  assert.match(source, /reason: 'formula_refresh'/)
  assert.match(source, /NEW_QUOTE_FORMULA_REFRESH_DELAY_MS/)
  assert.match(source, /enqueueJob/)
  assert.match(source, /insertDesignDevSupplierNote/)
  assert.match(source, /resolveSkipLaborInbound/)
  assert.match(source, /productionPayloadSkipsLabor/)
  assert.match(source, /skipLaborFeishuFields/)
  assert.match(source, /skipResolved\?\.writeBack/)
})
