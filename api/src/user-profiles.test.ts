import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveLocalPeople, type LocalPerson } from './user-profiles.js'

function poolWith(rows: Array<{ feishu_union_id: string; name: string | null; avatar_url: string | null }>, captured?: { values?: unknown[] }) {
  return {
    query: async (_sql: string, values: unknown[]) => {
      if (captured) captured.values = values
      return { rows }
    },
  }
}

test('fills union id from a unique local user name', async () => {
  const captured: { values?: unknown[] } = {}
  const people: LocalPerson[] = [{ unionId: null, name: '黄彬琳', avatarUrl: null }]
  await resolveLocalPeople(poolWith([{ feishu_union_id: 'on_sales', name: '黄彬琳', avatar_url: 'https://s1-imfile.feishucdn.com/a.png' }], captured) as never, people)
  assert.deepEqual(captured.values?.[1], ['黄彬琳'])
  assert.equal(people[0].unionId, 'on_sales')
  assert.equal(people[0].avatarUrl, 'https://s1-imfile.feishucdn.com/a.png')
})

test('replaces an unmatched person id with the unique local user of the same name', async () => {
  const people: LocalPerson[] = [{ unionId: 'ou_open', name: '黄彬琳', avatarUrl: 'https://s1-imfile.feishucdn.com/snapshot.png' }]
  await resolveLocalPeople(poolWith([{ feishu_union_id: 'on_sales', name: '黄彬琳', avatar_url: 'https://s1-imfile.feishucdn.com/a.png' }]) as never, people)
  assert.equal(people[0].unionId, 'on_sales')
  assert.equal(people[0].avatarUrl, 'https://s1-imfile.feishucdn.com/a.png')
})

test('keeps a Feishu snapshot avatar when the local user has none', async () => {
  const people: LocalPerson[] = [{ unionId: 'on_sales', name: '黄彬琳', avatarUrl: 'https://s1-imfile.feishucdn.com/snapshot.png' }]
  await resolveLocalPeople(poolWith([{ feishu_union_id: 'on_sales', name: '黄彬琳', avatar_url: null }]) as never, people)
  assert.equal(people[0].avatarUrl, 'https://s1-imfile.feishucdn.com/snapshot.png')
})

test('does not guess a user from a role title', async () => {
  let called = false
  const people: LocalPerson[] = [
    { unionId: null, name: '跟单员', avatarUrl: null },
    { unionId: null, name: '采购员', avatarUrl: null },
  ]
  await resolveLocalPeople({ query: async () => { called = true; return { rows: [] } } } as never, people)
  assert.equal(called, false)
  assert.equal(people[0].unionId, null)
  assert.equal(people[1].unionId, null)
})

test('does not apply an ambiguous duplicated name', async () => {
  const people: LocalPerson[] = [{ unionId: null, name: '黄彬琳', avatarUrl: null }]
  await resolveLocalPeople(poolWith([
    { feishu_union_id: 'on_a', name: '黄彬琳', avatar_url: null },
    { feishu_union_id: 'on_b', name: '黄彬琳', avatar_url: null },
  ]) as never, people)
  assert.equal(people[0].unionId, null)
})
