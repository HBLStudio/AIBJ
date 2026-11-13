import assert from 'node:assert/strict'
import test from 'node:test'
import { createSessionRecovery, sameSessionPermissions } from './sessionRecovery'

const user = { unionId: 'original', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }], actingRoleCode: null }

test('initial login failure does not start recovery; repeated failures share a single state', () => {
  const store = createSessionRecovery()
  let updates = 0
  store.subscribe(() => updates++)
  store.expire(0, 'initial')
  assert.equal(store.getSnapshot(), null)
  store.identify(user)
  const generation = store.generation()
  store.expire(generation, 'failed-save')
  const expired = store.getSnapshot()
  store.expire(generation, 'another-failure')
  assert.equal(store.getSnapshot(), expired)
  assert.equal(expired?.requestId, 'failed-save')
  assert.equal(updates, 1)
})

test('late old requests cannot invalidate a recovered session; account changes cannot resume it', () => {
  const store = createSessionRecovery()
  store.identify(user)
  const generation = store.generation()
  store.expire(generation, null)
  assert.equal(store.resume({ ...user, unionId: 'other' }), false)
  assert.ok(store.getSnapshot())
  assert.equal(store.resume(user), true)
  store.expire(generation, 'late')
  assert.equal(store.getSnapshot(), null)
})

test('body request metadata may enrich the current failure without reopening a recovered login', () => {
  const store = createSessionRecovery()
  store.identify(user)
  const generation = store.generation()
  store.expire(generation, null)
  store.expire(generation, 'body-only-request')
  assert.equal(store.getSnapshot()?.requestId, 'body-only-request')
  store.resume(user)
  store.expire(generation, 'late-body')
  assert.equal(store.getSnapshot(), null)
})

test('permission comparison includes role, acting identity, explicit denies and gray access, independent of order', () => {
  const permissions = [
    { workspace: 'quotation', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' as const },
    { workspace: 'quotation', actionKey: null, fieldKey: 'customer', effect: 'deny' as const },
  ]
  const original = { ...user, permissions }
  assert.equal(sameSessionPermissions(original, { ...original, name: '新显示姓名', permissions: [...permissions].reverse() }), true)
  for (const changed of [
    { ...original, roles: [] }, { ...original, actingRoleCode: 'quoter' },
    { ...original, permissions: [permissions[0]] }, { ...original, grayEnabled: true },
    { ...original, unionId: 'other' }, { ...original, permissions: undefined },
  ]) assert.equal(sameSessionPermissions(original, changed), false)
})

test('recovery cannot resume a draft after workspace scope changes with otherwise identical roles and policies', () => {
  const original = {
    ...user, roles: [{ code: 'workspace_editor', name: '可编辑' }],
    workspaceScopes: { read: [] as never[], edit: ['production' as const] },
  }
  const changed = { ...original, workspaceScopes: { read: [], edit: ['labor' as const] } }
  const store = createSessionRecovery()
  store.identify(original)
  store.expire(store.generation(), 'scope-save')
  assert.equal(sameSessionPermissions(original, changed), false)
  assert.equal(store.resume(changed), false)
  assert.ok(store.getSnapshot())
})
