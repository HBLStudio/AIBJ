import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'

const ssr = register({ namespace: 'workspace-action-menu', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { WorkspaceActionButton, WorkspaceIconAction } = await ssr.import('./WorkspaceActionButton.tsx', import.meta.url) as typeof import('./WorkspaceActionButton')
const { WorkspaceSelectionStatus } = await ssr.import('./WorkspaceSelectAllCheckbox.tsx', import.meta.url) as typeof import('./WorkspaceSelectAllCheckbox')
const { WorkspaceActionMenuContext } = await ssr.import('./workspaceActionMenuContext.ts', import.meta.url) as typeof import('./workspaceActionMenuContext')

const context = {
  anchor: null,
  expanded: false,
  mode: 'list' as const,
  menuId: 'workspace-menu-test',
  rowSlot: null,
  listSlot: null,
  submenuSlot: null,
  activeSubmenuId: null,
  setActiveSubmenu: () => {},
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

  const primary = renderInMenu(createElement(WorkspaceActionButton, { variant: 'primary' }, '新建报价'))
  assert.match(primary, /data-accent="true"/)
  assert.doesNotMatch(primary, /data-(?:warning|danger)/)

  const secondary = renderInMenu(createElement(WorkspaceActionButton, {}, '查看详情'))
  assert.doesNotMatch(secondary, /data-(?:accent|warning|danger)/)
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

test('selection status renders a single compact inline bar in context menus', () => {
  const empty = renderInMenu(createElement(WorkspaceSelectionStatus, {
    snapshot: { state: 'none', pageSelected: false, selectedCount: 0, pageSelectedCount: 0, offPageCount: 0 },
    onClear: () => {},
  }))
  assert.match(empty, /data-workspace-selection-summary/)
  assert.match(empty, /data-empty="true"/)
  assert.match(empty, /workspace-menu-selection/)
  assert.match(empty, /未勾选批量记录/)
  assert.doesNotMatch(empty, /border-y/)

  const selected = renderInMenu(createElement(WorkspaceSelectionStatus, {
    snapshot: { state: 'mixed', pageSelected: false, selectedCount: 20, pageSelectedCount: 5, offPageCount: 15 },
    onClear: () => {},
  }))
  assert.match(selected, /workspace-menu-selection/)
  assert.match(selected, /已选择 20 条（含其他页）/)
  assert.match(selected, /role="menuitem"/)
  assert.match(selected, /workspace-menu-selection-clear/)
  assert.match(selected, />取消选择</)
  assert.doesNotMatch(selected, /border-y/)
  assert.doesNotMatch(selected, /workspace-menu-item/)
})
