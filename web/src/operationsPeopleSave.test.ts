import assert from 'node:assert/strict'
import test from 'node:test'
import type { PersonnelWorkspaceScopes } from '../../shared/workspace-scopes'
import {
  collectDirtyPersonnelSaves,
  orderedPersonnelSaveSteps,
  personSaveClearsRoles,
  personSaveMessage,
  personSaveTitle,
  personnelBatchErrorMessage,
  type PersonnelSaveUser,
} from './operationsPeopleSave'

function user(overrides: Partial<PersonnelSaveUser> & { unionId: string; name: string }): PersonnelSaveUser {
  return {
    defaultQuoter: null,
    roles: [{ code: 'sales', name: '业务员' }],
    ...overrides,
  }
}

test('collects only dirty role and default-quoter drafts', () => {
  const lu = user({ unionId: 'on_lu', name: '卢蕾萍' })
  const xiang = user({
    unionId: 'on_xiang',
    name: '向太琴',
    defaultQuoter: { unionId: 'on_huang', name: '黄晴晴' },
  })
  const unchanged = user({ unionId: 'on_wu', name: '吴晓霞' })
  const dirty = collectDirtyPersonnelSaves(
    [lu, xiang, unchanged],
    { on_lu: ['sales', 'order_follower'], on_wu: ['sales'] },
    { on_xiang: 'on_ling', on_wu: '' },
  )
  assert.equal(dirty.length, 2)
  assert.deepEqual(dirty[0], { user: lu, roleCodes: ['sales', 'order_follower'], defaultQuoterUnionId: undefined })
  assert.deepEqual(dirty[1], { user: xiang, roleCodes: undefined, defaultQuoterUnionId: 'on_ling' })
})

test('batch confirm lists people and warns when roles are cleared', () => {
  const changes = collectDirtyPersonnelSaves(
    [
      user({ unionId: 'on_lu', name: '卢蕾萍' }),
      user({ unionId: 'on_xiang', name: '向太琴' }),
    ],
    { on_lu: [], on_xiang: ['sales'] },
    { on_xiang: 'on_huang' },
  )
  assert.equal(personSaveTitle(changes), '保存已修改人员')
  assert.equal(personSaveClearsRoles(changes), true)
  assert.equal(
    personSaveMessage(changes, [{ unionId: 'on_huang', name: '黄晴晴' }]),
    '将保存 2 人的角色或默认报价员配置：卢蕾萍、向太琴。保存后立即生效。其中 1 人将清除角色，无法进入工作台。',
  )
})

test('single-row confirm keeps the existing role and quoter copy', () => {
  const lu = user({ unionId: 'on_lu', name: '卢蕾萍' })
  const changes = collectDirtyPersonnelSaves([lu], { on_lu: ['quoter', 'sales'] }, {})
  assert.equal(personSaveTitle(changes), '保存角色')
  assert.equal(
    personSaveMessage(changes, []),
    '将把 卢蕾萍 的角色改为「报价员、业务员」。保存后立即生效。',
  )
})

test('batch save applies roles before default quoters', () => {
  const ordered = orderedPersonnelSaveSteps([
    { user: user({ unionId: 'on_b', name: '乙' }), defaultQuoterUnionId: 'on_a' },
    { user: user({ unionId: 'on_a', name: '甲' }), roleCodes: ['quoter'] },
  ])
  assert.deepEqual(ordered.roles.map((item) => item.user.unionId), ['on_a'])
  assert.deepEqual(ordered.quoters.map((item) => item.user.unionId), ['on_b'])
})

test('batch error keeps successful saves and names the failures', () => {
  assert.equal(
    personnelBatchErrorMessage(5, [{ name: '卢蕾萍', reason: '角色保存失败，请稍后重试。' }]),
    '已保存 5 人；未保存：卢蕾萍（角色保存失败，请稍后重试。）',
  )
  assert.equal(
    personnelBatchErrorMessage(0, [{ name: '向太琴', reason: '不能取消最后一个超级管理员。' }]),
    '保存失败：向太琴（不能取消最后一个超级管理员。）',
  )
  assert.equal(personnelBatchErrorMessage(2, []), null)
})

test('scope-only edits travel with current roles in the atomic role save step', () => {
  const person = user({
    unionId: 'scope-reader', name: '范围测试人员',
    roles: [{ code: 'workspace_reader', name: '仅阅读' }],
    workspaceScopes: { read: ['production'], edit: [] },
  })
  const changes = collectDirtyPersonnelSaves([person], {}, {}, {
    'scope-reader': { read: ['quotation', 'production'], edit: [] },
  })
  assert.equal(changes.length, 1)
  assert.deepEqual(changes[0].roleCodes, ['workspace_reader'])
  assert.deepEqual(changes[0].workspaceScopes, { read: ['quotation', 'production'], edit: [] })
  assert.deepEqual(orderedPersonnelSaveSteps(changes).roles[0].workspaceScopes, changes[0].workspaceScopes)
  assert.match(personSaveMessage(changes, []), /报价管理、生产管理/)
})

test('a new scoped role without a scope remains empty instead of granting all workspaces', () => {
  const person = user({ unionId: 'new-reader', name: '新阅读人员' })
  const [change] = collectDirtyPersonnelSaves([person], { 'new-reader': ['sales', 'workspace_reader'] }, {})
  assert.deepEqual(change.workspaceScopes, { read: [], edit: [] })
  assert.match(personSaveMessage([change], []), /未配置/)
})

test('scope order alone is not dirty and successful server values settle the draft', () => {
  const person = user({
    unionId: 'editor', name: '编辑人员',
    roles: [{ code: 'workspace_reader', name: '仅阅读' }, { code: 'workspace_editor', name: '可编辑' }],
    workspaceScopes: { read: ['quotation', 'production'], edit: ['production'] },
  })
  assert.deepEqual(collectDirtyPersonnelSaves([person], {}, {}, {
    editor: { read: ['production', 'quotation'], edit: ['production'] },
  }), [])
  const drafts: Record<string, PersonnelWorkspaceScopes> = { editor: { read: ['quotation', 'production'], edit: ['quotation', 'production'] } }
  const first = collectDirtyPersonnelSaves([person], {}, {}, drafts)
  assert.equal(first.length, 1)
  assert.deepEqual(collectDirtyPersonnelSaves([person], {}, {}, drafts), first, 'a failed save must keep the same retry payload')
  assert.deepEqual(collectDirtyPersonnelSaves([{ ...person, workspaceScopes: drafts.editor }], {}, {}, drafts), [])
})

test('explicitly clearing every scope is saved instead of falling back to previous grants', () => {
  const person = user({
    unionId: 'clear', name: '清空范围',
    roles: [{ code: 'workspace_reader', name: '仅阅读' }],
    workspaceScopes: { read: ['contract'], edit: [] },
  })
  const [change] = collectDirtyPersonnelSaves([person], {}, {}, { clear: { read: [], edit: [] } })
  assert.deepEqual(change.workspaceScopes, { read: [], edit: [] })
  assert.deepEqual(change.roleCodes, ['workspace_reader'])
})

test('removing a scoped role clears its saved scope without making a successful response dirty again', () => {
  const person = user({
    unionId: 'remove', name: '移除阅读身份',
    roles: [{ code: 'workspace_reader', name: '仅阅读' }, { code: 'workspace_editor', name: '可编辑' }],
    workspaceScopes: { read: ['quotation'], edit: ['production'] },
  })
  const roles = { remove: ['workspace_editor'] }
  const scopes = { remove: person.workspaceScopes! }
  const [change] = collectDirtyPersonnelSaves([person], roles, {}, scopes)
  assert.deepEqual(change.workspaceScopes, { read: [], edit: ['production'] })
  const saved = { ...person, roles: [{ code: 'workspace_editor', name: '可编辑' }], workspaceScopes: change.workspaceScopes }
  assert.deepEqual(collectDirtyPersonnelSaves([saved], roles, {}, scopes), [])
})
