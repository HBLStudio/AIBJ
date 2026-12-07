import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'

const ssr = register({ namespace: 'workspace-action-menu', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { WorkspaceActionButton, WorkspaceIconAction } = await ssr.import('./WorkspaceActionButton.tsx', import.meta.url) as typeof import('./WorkspaceActionButton')
const { WorkspaceActionMenuContext } = await ssr.import('./workspaceActionMenuContext.ts', import.meta.url) as typeof import('./workspaceActionMenuContext')

const context = {
  anchor: null,
  expanded: false,
  menuId: 'workspace-menu-test',
  rowSlot: null,
  listSlot: null,
  open: () => {},
  close: () => {},
}

const renderInMenu = (action: ReactNode) => renderToStaticMarkup(
  createElement(WorkspaceActionMenuContext.Provider, { value: context }, action),
)

test('menu button variants expose warning and danger semantics', () => {
  const warning = renderInMenu(createElement(WorkspaceActionButton, { variant: 'warning' }, '退回'))
  assert.match(warning, /role="menuitem"/)
  assert.match(warning, /data-warning="true"/)
  assert.doesNotMatch(warning, /data-danger/)

  const danger = renderInMenu(createElement(WorkspaceActionButton, { variant: 'danger' }, '删除'))
  assert.match(danger, /data-danger="true"/)
  assert.doesNotMatch(danger, /data-warning/)

  const secondary = renderInMenu(createElement(WorkspaceActionButton, {}, '查看详情'))
  assert.doesNotMatch(secondary, /data-(?:warning|danger)/)
})

test('icon actions can mark production return and withdrawal as warning', () => {
  const html = renderInMenu(createElement(WorkspaceIconAction, {
    menuLabel: '退回或撤回',
    warning: true,
    onClick: () => {},
  }, '返回'))
  assert.match(html, /role="menuitem"/)
  assert.match(html, /data-warning="true"/)
  assert.match(html, />退回或撤回</)
})
