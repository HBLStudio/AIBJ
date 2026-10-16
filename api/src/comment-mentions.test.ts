import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import {
  LABOR_MENTION_ROLE_CODES,
  MENTION_CANDIDATE_LIMIT,
  QUOTE_MENTION_ROLE_CODES,
  allowedMentionNames,
  listMentionCandidates,
  mentionQueryText,
  validMentionUnionIds,
} from './comment-mentions.js'

test('quote and labor mention roles match the personnel table audiences', () => {
  assert.deepEqual([...QUOTE_MENTION_ROLE_CODES], ['super_admin', 'quoter', 'sales'])
  assert.deepEqual([...LABOR_MENTION_ROLE_CODES], ['super_admin', 'quoter', 'design_dev', 'boss'])
})

test('lists mention candidates from local users by role and searchable name', async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params: params ?? [] })
      return { rows: [{ union_id: 'on-admin', name: '黄彬琳', avatar_url: null, role_name: '超级管理员' }] }
    },
  } as unknown as Pool

  const users = await listMentionCandidates(pool, QUOTE_MENTION_ROLE_CODES, ' 黄 ')
  assert.deepEqual(users, [{ unionId: 'on-admin', name: '黄彬琳', avatarUrl: null, roleName: '超级管理员' }])
  assert.deepEqual(queries[0]?.params, [['super_admin', 'quoter', 'sales'], '黄', MENTION_CANDIDATE_LIMIT])
  assert.match(queries[0]?.sql ?? '', /r\.code = ANY\(\$1::text\[\]\)/)
  assert.match(queries[0]?.sql ?? '', /u\.name ILIKE '%' \|\| \$2 \|\| '%'/)
  assert.doesNotMatch(queries[0]?.sql ?? '', /feishu_union_id = ANY\(\$2/)
})

test('trims mention search text and allows an empty query to list all role users', () => {
  assert.equal(mentionQueryText(' 报价 '), '报价')
  assert.equal(mentionQueryText(undefined), '')
})

test('validates submitted mentions against the same role audience', async () => {
  const pool = {
    query: async (_sql: string, params?: unknown[]) => {
      assert.deepEqual(params?.[0], [...LABOR_MENTION_ROLE_CODES])
      assert.deepEqual(params?.[1], ['on-boss', 'on-other'])
      return { rows: [{ union_id: 'on-boss', name: '老板甲' }] }
    },
  } as unknown as Pool
  const allowed = await allowedMentionNames(pool, LABOR_MENTION_ROLE_CODES, ['on-boss', 'on-other', 'on-boss', ' '])
  assert.deepEqual([...allowed.entries()], [['on-boss', '老板甲']])
  assert.deepEqual(validMentionUnionIds([{ unionId: 'on-boss' }, { unionId: 'on-other' }, { unionId: 'on-boss' }], allowed), ['on-boss'])
})
