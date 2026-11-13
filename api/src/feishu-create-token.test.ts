import assert from 'node:assert/strict'
import test from 'node:test'
import { assertFeishuCreateToken, stableFeishuCreateToken } from './feishu-create-token.js'

test('stable creation UUID is isolated by exact local record, business kind, base and table', () => {
  const token = stableFeishuCreateToken('production_order', 'local-1', 'base-1', 'table-1')
  const tokens = [
    token,
    stableFeishuCreateToken('production_quote', 'local-1', 'base-1', 'table-1'),
    stableFeishuCreateToken('production_order', 'local-2', 'base-1', 'table-1'),
    stableFeishuCreateToken('production_order', 'local-1', 'base-2', 'table-1'),
    stableFeishuCreateToken('production_order', 'local-1', 'base-1', 'table-2'),
  ]
  assert.equal(new Set(tokens).size, 5)
  for (const value of tokens) assert.doesNotThrow(() => assertFeishuCreateToken(value))
  assert.equal(stableFeishuCreateToken('production_order', 'local-1', 'base-1', 'table-1'), token)
})

test('identity tuple has unambiguous component boundaries', () => {
  assert.notEqual(
    stableFeishuCreateToken('production_order', 'a:b', 'c', 'd'),
    stableFeishuCreateToken('production_order', 'a', 'b:c', 'd'),
  )
})

test('time and process-local random UUID state cannot rotate a creation token', (t) => {
  const first = stableFeishuCreateToken('production_quote', 'local-1', 'base', 'table')
  t.mock.method(Date, 'now', () => Date.UTC(2040, 0, 1))
  assert.equal(stableFeishuCreateToken('production_quote', 'local-1', 'base', 'table'), first)
})

test('blank or silently normalized local identities and targets are rejected', () => {
  for (const values of [['', 'base', 'table'], ['local', ' ', 'table'], ['local', 'base', ' table']]) {
    assert.throws(() => stableFeishuCreateToken('production_order', values[0]!, values[1]!, values[2]!), /feishu_create_identity_invalid/)
  }
})
