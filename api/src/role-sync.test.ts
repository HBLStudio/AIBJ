import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { roleCodesFromRecordFields, syncRoleFromEvent } from './role-sync.js'

test('maps every configured Base role label', () => {
  assert.deepEqual(roleCodesFromRecordFields({ 角色: ['超级管理员', '业务员'] }), ['super_admin', 'sales'])
  assert.deepEqual(roleCodesFromRecordFields({ 角色: ['确认工费只读'] }), ['workspace_reader'])
  assert.deepEqual(roleCodesFromRecordFields({ 角色: ['工费审核只读'] }), ['workspace_reader'])
  assert.deepEqual(roleCodesFromRecordFields({ 角色: ['生产数据只读'] }), ['workspace_reader'])
  assert.throws(() => roleCodesFromRecordFields({ 角色: ['未知角色'] }), /未映射的 Base 角色/)
})

test('leftover role sync jobs complete without reading Feishu or mutating local roles', async () => {
  const originalFetch = globalThis.fetch
  let fetchCalls = 0
  globalThis.fetch = (async () => {
    fetchCalls += 1
    throw new Error('Feishu must not be called')
  }) as typeof fetch
  const queries: string[] = []
  const pool = {
    connect: async () => {
      throw new Error('local database must not be opened')
    },
    query: async (sql: string) => {
      queries.push(sql)
      throw new Error('local database must not be queried')
    },
  } as never
  try {
    const result = await syncRoleFromEvent(pool, loadConfig({
      NODE_ENV: 'test',
      API_HOST: '127.0.0.1',
      API_PORT: '8791',
      FEISHU_APP_ID: 'app-id',
      FEISHU_APP_SECRET: 'app-secret',
      FEISHU_ROLE_BASE_TOKEN: 'base-token',
      FEISHU_ROLE_TABLE_ID: 'table-id',
    }), 'rec-person')
    assert.deepEqual(result, { ignored: true })
    assert.equal(fetchCalls, 0)
    assert.deepEqual(queries, [])
  } finally {
    globalThis.fetch = originalFetch
  }
})
