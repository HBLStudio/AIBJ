import assert from 'node:assert/strict'
import test from 'node:test'
import type { PoolClient } from 'pg'
import { laborProductionRequirements, laborRequirementsSnapshot } from './labor-requirements.js'

test('approved requirements never fall back to a changing related quote, including blanks', () => {
  for (const value of [undefined, null, '', '  ']) {
    assert.equal(laborProductionRequirements({ 生产要求: value, 产品描述: '自己的描述' }, { 生产要求: '关联新要求' }, '审核通过'), null)
  }
  assert.equal(laborProductionRequirements({ 生产要求: '原要求' }, { 生产要求: '新要求' }, '审核通过'), '原要求')
  assert.equal(laborProductionRequirements({}, { 生产要求: '关联要求' }, '报价处理'), '关联要求')
})

test('approval snapshots displayed requirements and falls back only at approval time', async () => {
  const queries: unknown[][] = []
  const client = { async query(_sql: string, params: unknown[]) {
    queries.push(params)
    return { rows: [{ payload: { fields: { 产品描述: '关联报价描述' } } }] }
  } } as unknown as Pick<PoolClient, 'query'>
  assert.equal(await laborRequirementsSnapshot(client, { 生产要求: [{ text: '镀金0.03微米' }], 关联报价ID: 'recQuote' }), '镀金0.03微米')
  assert.equal(queries.length, 0)
  assert.equal(await laborRequirementsSnapshot(client, { 生产要求: '', 关联报价ID: 'recQuote', 产品描述: '本单描述' }), '关联报价描述')
  assert.deepEqual(queries, [['recQuote']])
  assert.equal(await laborRequirementsSnapshot(client, { 产品描述: '本单描述' }), '本单描述')
  assert.equal(await laborRequirementsSnapshot(client, {}), '')
})

test('approval fails if its required fallback cannot be read', async () => {
  const client = { async query() { throw new Error('database unavailable') } } as unknown as Pick<PoolClient, 'query'>
  await assert.rejects(laborRequirementsSnapshot(client, { 关联报价ID: 'recQuote' }), /database unavailable/)
})
