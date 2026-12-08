import assert from 'node:assert/strict'
import test from 'node:test'
import {
  filterOtherPreviewUsers,
  filterOwnRolePreviews,
  ownRolePreviewsFor,
  permissionLabel,
  permissionSummaryLabels,
  previewHasPermission,
  selectedPermissionItems,
  showActualIdentityRow,
  type AdminPreviewUser,
} from './adminUserSwitcherModel'

const currentUser = { unionId: 'on_huang', name: '黄彬琳', avatarUrl: null }

function previewUser(overrides: Partial<AdminPreviewUser> = {}): AdminPreviewUser {
  return {
    unionId: 'on_chen',
    name: '陈灿雪',
    avatarUrl: null,
    isActive: true,
    roles: [{ code: 'sales', name: '业务员' }],
    permissions: [
      { workspace: 'quotation', actionKey: 'quote.reidentify', fieldKey: null, effect: 'allow' },
      { workspace: 'quotation', actionKey: 'quote.submit_review', fieldKey: null, effect: 'allow' },
      { workspace: 'quotation', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' },
    ],
    ...overrides,
  }
}

test('permission labels use Chinese workspace and action names', () => {
  assert.equal(permissionLabel({ workspace: 'quotation', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' }), '报价管理工作台')
  assert.equal(permissionLabel({ workspace: 'quotation', actionKey: 'quote.reidentify', fieldKey: null, effect: 'allow' }), '重新识别')
  assert.equal(permissionLabel({ workspace: 'quotation', actionKey: 'quote.submit_review', fieldKey: null, effect: 'allow' }), '提交审核')
  assert.equal(permissionLabel({ workspace: 'quotation', actionKey: 'quote.edit', fieldKey: '产品描述', effect: 'allow' }), '产品描述可编辑')
  assert.equal(permissionLabel({ workspace: 'quotation', actionKey: 'unknown.action', fieldKey: null, effect: 'allow' }), null)
})

test('permission summary puts workspaces first and hides raw action keys', () => {
  assert.deepEqual(permissionSummaryLabels(previewUser().permissions), ['报价管理工作台', '重新识别', '提交审核'])
})

test('preview actions require an action-level allow and are blocked by a matching deny', () => {
  const followerPermissions = [
    { workspace: 'contract', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' as const },
    { workspace: 'contract', actionKey: 'contract.return_modification', fieldKey: null, effect: 'allow' as const },
  ]
  assert.equal(previewHasPermission(followerPermissions, 'contract', 'contract.return_modification'), true)
  assert.equal(previewHasPermission(followerPermissions, 'contract', 'contract.export'), false)
  assert.equal(previewHasPermission([
    ...followerPermissions,
    { workspace: 'contract', actionKey: 'contract.export', fieldKey: null, effect: 'allow' },
    { workspace: 'contract', actionKey: 'contract.export', fieldKey: null, effect: 'deny' },
  ], 'contract', 'contract.export'), false)
})

test('order follower preview lists the production and contract workspaces', () => {
  const follower = ownRolePreviewsFor(currentUser).find((user) => user.previewRoleCode === 'order_follower')
  assert.ok(follower)
  assert.deepEqual(permissionSummaryLabels(selectedPermissionItems(follower)), ['生产管理工作台', '合同管理工作台'])
})

test('boss preview lists labor confirmation and the business overview', () => {
  const boss = ownRolePreviewsFor(currentUser).find((user) => user.previewRoleCode === 'boss')
  assert.ok(boss)
  assert.deepEqual(permissionSummaryLabels(selectedPermissionItems(boss)), ['工费管理工作台', '经营概览工作台'])
})

test('own-role fallback summary lists the role workspaces in Chinese', () => {
  const ownQuoter = ownRolePreviewsFor(currentUser).find((user) => user.previewRoleCode === 'quoter')
  assert.ok(ownQuoter)
  assert.deepEqual(permissionSummaryLabels(selectedPermissionItems(ownQuoter)), ['报价管理工作台', '工费管理工作台', '基础数据工作台'])
})

test('searching a person name hides unmatched own roles and the actual-identity row', () => {
  const ownRoles = ownRolePreviewsFor(currentUser)
  assert.equal(filterOwnRolePreviews(ownRoles, '陈灿', currentUser.name).length, 0)
  assert.equal(showActualIdentityRow('陈灿', currentUser.name), false)
  assert.deepEqual(filterOtherPreviewUsers([previewUser(), { ...previewUser(), unionId: 'on_other', name: '王沈翔' }], '陈灿', currentUser.unionId).map((user) => user.name), ['陈灿雪'])
})

test('searching a role name keeps matching own-role chips and people', () => {
  const ownRoles = filterOwnRolePreviews(ownRolePreviewsFor(currentUser), '业务员', currentUser.name)
  assert.deepEqual(ownRoles.map((user) => user.roles[0]?.name), ['业务员'])
  assert.equal(showActualIdentityRow('业务员', currentUser.name), false)
  assert.equal(filterOtherPreviewUsers([previewUser()], '业务员', currentUser.unionId).length, 1)
})

test('empty search keeps actual identity, all own roles, and other users except self', () => {
  const ownRoles = ownRolePreviewsFor(currentUser)
  assert.equal(filterOwnRolePreviews(ownRoles, '', currentUser.name).length, 9)
  assert.equal(showActualIdentityRow('', currentUser.name), true)
  assert.equal(filterOtherPreviewUsers([previewUser(), { ...previewUser(), unionId: currentUser.unionId, name: currentUser.name }], '', currentUser.unionId).length, 1)
})

test('own scoped previews retain only the actual person scopes and do not assume all workspaces', () => {
  const previews = ownRolePreviewsFor({ ...currentUser, workspaceScopes: { read: ['quotation'], edit: ['contract'] } })
  const reader = previews.find((item) => item.previewRoleCode === 'workspace_reader')
  const editor = previews.find((item) => item.previewRoleCode === 'workspace_editor')
  assert.ok(reader)
  assert.ok(editor)
  assert.deepEqual(permissionSummaryLabels(selectedPermissionItems(reader)), ['报价管理工作台'])
  assert.deepEqual(permissionSummaryLabels(selectedPermissionItems(editor)), ['合同管理工作台'])
  const emptyReader = ownRolePreviewsFor(currentUser).find((item) => item.previewRoleCode === 'workspace_reader')
  assert.ok(emptyReader)
  assert.deepEqual(selectedPermissionItems(emptyReader), [])
  assert.equal(previews.some((item) => ['labor_fee_reader', 'production_reader'].includes(item.previewRoleCode ?? '')), false)
})

test('scoped fallback respects active status and editor read inclusion without adding workflow actions', () => {
  const editor = previewUser({
    permissions: [], roles: [{ code: 'workspace_editor', name: '可编辑' }],
    workspaceScopes: { read: ['labor'], edit: ['contract'] },
  })
  assert.deepEqual(selectedPermissionItems(editor), [
    { workspace: 'contract', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' },
  ])
  assert.deepEqual(selectedPermissionItems({ ...editor, isActive: false }), [])
})
