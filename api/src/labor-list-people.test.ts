import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveLaborListPeople } from './labor-list-people.js'

test('labor list people are resolved from local profiles by union id', async () => {
  const records = [
    { salesperson: { unionId: 'on-sales', name: 'on-sales' }, quoter: null },
  ]
  await resolveLaborListPeople({
    query: async () => ({ rows: [{ feishu_union_id: 'on-sales', name: '黄彬琳', avatar_url: '/avatar.png' }] }),
  } as never, records, () => assert.fail('profile resolution should succeed'))

  assert.deepEqual(records[0].salesperson, { unionId: 'on-sales', name: '黄彬琳', avatarUrl: '/avatar.png' })
})

test('labor list remains usable when local profile resolution fails', async () => {
  const records = [
    { salesperson: { unionId: 'on-sales', name: 'on-sales' }, quoter: null },
  ]
  const failure = new Error('database unavailable')
  let logged: unknown

  await resolveLaborListPeople({ query: async () => { throw failure } } as never, records, (error) => { logged = error })

  assert.equal(logged, failure)
  assert.equal(records[0].salesperson?.name, 'on-sales')
})
