import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'

const ssr = register({ namespace: 'operations-nav', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())

const nav = await ssr.import('./OperationsMonitoringNavigation.tsx', import.meta.url) as typeof import('./OperationsMonitoringNavigation.js')
const people = await ssr.import('./OperationsPeopleTab.tsx', import.meta.url) as typeof import('./OperationsPeopleTab.js')

test('operations center defaults to monitor and keeps legacy query views compatible', () => {
  assert.equal(nav.initialOperationsTab(''), 'monitor')
  assert.equal(nav.initialOperationsTab('?view=monitor'), 'monitor')
  assert.equal(nav.initialOperationsTab('?view=health'), 'tasks')
  assert.equal(nav.initialOperationsTab('?view=collaboration'), 'tasks')
  assert.equal(nav.initialOperationsTab('?view=records'), 'audit')
  assert.equal(nav.initialOperationsTab('?view=people'), 'people')
  assert.equal(nav.initialOperationsTab('?view=settings'), 'settings')
  assert.equal(nav.initialOperationsTasksSubTab('?view=collaboration'), 'collaboration')
  assert.equal(nav.initialOperationsTasksSubTab('?view=tasks&sub=scheduled'), 'scheduled')
  assert.equal(nav.initialOperationsTasksSubTab('?view=health'), 'queue')
})

test('operations navigation renders 5 structured modules and optional attention badges', () => {
  const html = renderToStaticMarkup(createElement(nav.OperationsMonitoringNavigation, {
    tab: 'monitor',
    onSelect() {},
    loading: false,
    onRefresh() {},
    badges: { tasks: 3, people: 2 },
  }))
  assert.match(html, /运行监控/)
  assert.match(html, /任务与协作/)
  assert.match(html, /审计与追溯/)
  assert.match(html, /人员与权限/)
  assert.match(html, /系统配置/)
  assert.match(html, /任务与协作（3）/)
  assert.match(html, /人员与权限（2）/)
  assert.doesNotMatch(html, /供应商协作/)
})

test('personnel tab retires gray-enabled toggle and splits access requests into a sub-tab', () => {
  const html = renderToStaticMarkup(createElement(people.OperationsPeopleTab, {
    active: false,
    users: [{
      unionId: 'on_alice',
      name: '张晓明',
      avatarUrl: null,
      isActive: true,
      defaultQuoter: null,
      roles: [{ code: 'sales', name: '业务员' }],
      workspaceScopes: { read: [], edit: [] },
    }],
    userTotal: 1,
    userPage: 1,
    userPageCount: 1,
    userQuery: '',
    userStatus: 'active',
    userRole: '',
    defaultQuoterOptions: [],
    requests: [{
      id: 'req-1',
      applicantUnionId: 'on_bob',
      applicantName: '李华',
      roleCode: 'sales',
      roleName: '业务员',
      status: 'pending',
      grantStatus: null,
      reviewerName: null,
      createdAt: '2026-12-05T02:00:00Z',
      reviewedAt: null,
    }],
    loading: false,
    reviewingId: null,
    savingUnionId: null,
    contactSync: null,
    syncingContact: false,
    pendingDecision: null,
    onDecide() {},
    onCancelDecision() {},
    onConfirmDecision() {},
    onSavePeople() {},
    onSyncContact() {},
    onUserQueryChange() {},
    onUserStatusChange() {},
    onUserRoleChange() {},
    onUserPreviousPage() {},
    onUserNextPage() {},
  }))
  assert.match(html, /人员与角色/)
  assert.match(html, /权限申请/)
  assert.match(html, /有 1 条待审批权限申请/)
  assert.doesNotMatch(html, /灰度启用/)
  assert.doesNotMatch(html, /配置工作台范围/)
})
