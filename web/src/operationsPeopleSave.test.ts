import assert from 'node:assert/strict'
import test from 'node:test'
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
