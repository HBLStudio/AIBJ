import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'

test('labor operation records include the complete historical labor chain', () => {
  const source = fs.readFileSync(new URL('./labor-workspace-read-routes.ts', import.meta.url), 'utf8')
  const start = source.indexOf("/operation-records'")
  const end = source.indexOf("/references/:componentKey'")
  assert.ok(start >= 0 && end > start)
  const block = source.slice(start, end)

  assert.match(block, /WITH current_labor AS/)
  assert.match(block, /related_labor AS/)
  assert.match(block, /pq\.production_order_id = current_labor\.production_order_id|pq\.production_order_id = current_l\.production_order_id/)
  assert.match(block, /JOIN related_labor rl ON rl\.id = a\.entity_id/)
  assert.match(block, /JOIN related_labor rl ON rl\.id = s\.labor_fee_confirmation_id/)
  assert.doesNotMatch(block, /a\.entity_type = 'labor_fee_confirmation' AND a\.entity_id = \$1/)
  assert.doesNotMatch(block, /s\.labor_fee_confirmation_id = \$1/)
})
