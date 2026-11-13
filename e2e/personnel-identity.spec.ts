import { expect, test, type Page } from '@playwright/test'
import { realpathSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

async function openFixture(page: Page) {
  const state = { fail: true, saves: [] as Array<{ roleCodes: string[]; workspaceScopes: { read: string[]; edit: string[] } }> }
  await page.route('**/api/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/admin/users/fixture-person/role') {
      const payload = request.postDataJSON()
      state.saves.push(payload)
      if (state.fail) return route.fulfill({ status: 503, json: { error: 'fixture_save_failed' } })
      return route.fulfill({ json: { user: {
        unionId: 'fixture-person', name: '隔离测试人员', avatarUrl: null, isActive: true, defaultQuoter: null, grayEnabled: false,
        roles: payload.roleCodes.map((code: string) => ({ code, name: code === 'workspace_reader' ? '仅阅读' : '可编辑' })),
        workspaceScopes: payload.workspaceScopes,
      } } })
    }
    if (path === '/api/admin/users') return route.fulfill({ json: { users: Array.from({ length: 45 }, (_, index) => ({
      unionId: `other-${index}`, name: `其他测试人员${index}`, avatarUrl: null, isActive: true,
      roles: [{ code: 'workspace_reader', name: '仅阅读' }], permissions: [],
      workspaceScopes: { read: ['labor'], edit: [] },
    })) } })
    return route.fulfill({ status: 503, json: { error: 'unmocked_personnel_fixture_api' } })
  })
  const entry = `/@fs/${realpathSync(resolve('e2e/fixtures/personnel-identity-harness.tsx')).replaceAll('\\', '/')}`
  await page.route('**/__personnel-identity.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<html lang="zh-CN"><meta charset="utf-8"><div id="personnel-root"></div><script type="module">
      import RefreshRuntime from '/@react-refresh'; RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (type) => type;
      window.__vite_plugin_react_preamble_installed__ = true; await import(${JSON.stringify(entry)});
    </script></html>`,
  }))
  await page.goto('/__personnel-identity.html')
  await expect(page.getByRole('heading', { name: '本地人员' })).toBeVisible()
  return state
}

test('four workspace rows stage scopes, cancel safely and retain drafts after failed save', async ({ page }, testInfo) => {
  const state = await openFixture(page)
  const trigger = page.getByRole('button', { name: '隔离测试人员的工作台范围' })
  const save = page.getByRole('button', { name: '保存已修改', exact: true })
  await expect(save).toBeDisabled()
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '隔离测试人员的工作台范围' })
  await expect(dialog.getByRole('row')).toHaveCount(5)
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(0)
  await dialog.getByRole('checkbox', { name: '生产数据可编辑', exact: true }).check()
  await expect(dialog.getByRole('checkbox', { name: '生产数据阅读', exact: true })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '生产数据阅读', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await expect(trigger).toBeFocused()
  await expect(save).toBeDisabled()
  await trigger.click()
  await dialog.getByRole('checkbox', { name: '珠宝报价阅读', exact: true }).check()
  await dialog.getByRole('checkbox', { name: '生产数据可编辑', exact: true }).check()
  await page.screenshot({ path: testInfo.outputPath('personnel-scopes.png'), animations: 'disabled' })
  await writeFile(testInfo.outputPath('personnel-scopes-visible.txt'), await dialog.innerText(), 'utf8')
  await dialog.getByRole('button', { name: '暂存配置' }).click()
  await expect(page.getByTestId('formal-person')).toHaveText('{"read":[],"edit":[]}')
  await page.getByRole('button', { name: '保存已修改（1）' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
  await expect(page.getByRole('button', { name: '保存已修改（1）' })).toBeEnabled()
  await page.getByRole('button', { name: '保存已修改（1）' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '确认保存' }).click()
  await expect(page.getByRole('alert')).toContainText('本次草稿已保留')
  await expect(page.getByTestId('formal-person')).toHaveText('{"read":[],"edit":[]}')
  await trigger.click()
  await expect(dialog.getByRole('checkbox', { name: '珠宝报价阅读', exact: true })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '生产数据可编辑', exact: true })).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  state.fail = false
  await page.getByRole('button', { name: '保存已修改（1）' }).click()
  await page.getByRole('dialog').getByRole('button', { name: '确认保存' }).click()
  await expect(save).toBeDisabled()
  expect(state.saves).toHaveLength(2)
  expect(state.saves[0]).toEqual(state.saves[1])
  expect(state.saves[1]).toEqual({
    roleCodes: ['workspace_reader', 'workspace_editor'],
    workspaceScopes: { read: ['quotation'], edit: ['production'] },
  })
})

test('identity keeps current and restore visible while searching, supports keyboard and bounds scrolling', async ({ page }, testInfo) => {
  await openFixture(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width)
  const trigger = page.getByRole('button', { name: '身份切换', exact: true })
  await trigger.click()
  const panel = page.getByRole('dialog', { name: '身份切换与权限预览' })
  await expect(panel.getByRole('textbox', { name: '搜索姓名或角色' })).toBeFocused()
  await expect(panel.getByRole('heading', { name: '本人身份', exact: true })).toBeVisible()
  await expect(panel.getByRole('heading', { name: '他人权限预览', exact: true })).toBeVisible()
  await expect(panel.getByRole('button', { name: /其他测试人员0 / })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('identity-overview.png'), animations: 'disabled' })
  await panel.getByRole('textbox').fill('其他测试人员44')
  await expect(panel.getByRole('button', { name: '超级管理员（我的实际身份）' })).toBeVisible()
  await panel.getByRole('button', { name: /其他测试人员44/ }).click()
  await expect(page.getByTestId('identity')).toHaveText('other-44')
  await expect(page.getByRole('button', { name: /预览：其他测试人员44/ })).toBeFocused()
  await page.getByRole('button', { name: /预览：其他测试人员44/ }).click()
  await panel.getByRole('textbox').fill('不存在的人')
  await expect(panel.getByText('当前身份', { exact: true })).toBeVisible()
  await expect(panel.getByRole('button', { name: '恢复实际身份' })).toBeVisible()
  await panel.getByRole('button', { name: '恢复实际身份' }).click()
  await trigger.click()
  await panel.getByRole('textbox').fill('')
  const bounds = await panel.boundingBox()
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(page.viewportSize()!.height - 8)
  await writeFile(testInfo.outputPath('identity-visible.txt'), `${await panel.innerText()}\n${await page.locator('[data-app-header-bar]').innerText()}`, 'utf8')
  await panel.getByRole('button', { name: /其他测试人员44/ }).scrollIntoViewIfNeeded()
  await expect(panel.getByRole('textbox')).toBeInViewport()
  await expect(panel.getByRole('button', { name: '超级管理员（我的实际身份）' })).toBeInViewport()
  await panel.getByRole('button', { name: '关闭身份切换' }).focus()
  await page.keyboard.press('Shift+Tab')
  await expect(panel.getByRole('button', { name: /其他测试人员44/ })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(panel.getByRole('button', { name: '关闭身份切换' })).toBeFocused()
  await page.screenshot({ path: testInfo.outputPath('identity-panel.png'), animations: 'disabled' })
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  const summary = page.getByRole('button', { name: '查看完整身份' })
  await summary.click()
  await expect(page.getByRole('dialog', { name: '完整身份' })).toContainText('超级管理员')
  await expect(page.getByRole('dialog', { name: '完整身份' })).toContainText('仅阅读')
  await page.keyboard.press('Escape')
  await expect(summary).toBeFocused()
})

test('a scoped identity without configured ranges stays empty and explains its boundary', async ({ page }) => {
  await openFixture(page)
  await page.getByRole('button', { name: '身份切换', exact: true }).click()
  const panel = page.getByRole('dialog', { name: '身份切换与权限预览' })
  await panel.getByRole('button', { name: '隔离管理员很长的姓名用于验证界面 · 可编辑', exact: true }).click()
  await expect(page.getByTestId('identity')).toHaveText('workspace_editor')
  await page.getByRole('button', { name: /当前：隔离管理员.*可编辑/ }).click()
  await expect(panel.getByText('未配置工作台范围')).toBeVisible()
  await expect(panel.getByText('仅预览入口和权限，资料读取仍按本人权限。', { exact: true })).toBeVisible()
  await panel.getByRole('button', { name: '恢复实际身份' }).click()
  await expect(page.getByTestId('identity')).toHaveText('actual')
})

test('role picker keyboard selection gives a new editor no automatic scope', async ({ page }) => {
  await openFixture(page)
  await page.getByRole('button', { name: '隔离测试人员的工作台范围' }).click()
  let dialog = page.getByRole('dialog', { name: '隔离测试人员的工作台范围' })
  await dialog.getByRole('checkbox', { name: '珠宝报价阅读', exact: true }).check()
  await dialog.getByRole('checkbox', { name: '合同下单可编辑', exact: true }).check()
  await dialog.getByRole('button', { name: '暂存配置' }).click()
  const rolePicker = page.getByRole('button', { name: '隔离测试人员的角色', exact: true })
  await rolePicker.click()
  const menu = page.getByRole('listbox', { name: '隔离测试人员的角色' })
  await menu.getByRole('checkbox', { name: '仅阅读', exact: true }).uncheck()
  await expect(page.getByRole('button', { name: '隔离测试人员的工作台范围' })).toHaveText('阅读 1 项 · 编辑 1 项')
  await menu.getByRole('checkbox', { name: '可编辑', exact: true }).uncheck()
  await page.keyboard.press('Escape')
  await expect(rolePicker).toBeFocused()
  await rolePicker.press('Enter')
  await menu.getByRole('checkbox', { name: '可编辑', exact: true }).focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '隔离测试人员的工作台范围' }).click()
  dialog = page.getByRole('dialog', { name: '隔离测试人员的工作台范围' })
  await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(0)
  await dialog.getByRole('checkbox', { name: '合同下单可编辑' }).check()
  await expect(dialog.getByRole('checkbox', { name: '合同下单阅读', exact: true })).toBeChecked()
  await dialog.getByRole('button', { name: '暂存配置' }).click()
  await page.getByRole('button', { name: '隔离测试人员的工作台范围' }).click()
  await expect(dialog.getByRole('checkbox', { name: '合同下单可编辑' })).toBeChecked()
  await expect(dialog.getByRole('checkbox', { name: '合同下单阅读', exact: true })).toBeChecked()
  await dialog.getByRole('checkbox', { name: '合同下单可编辑' }).uncheck()
  await expect(dialog.getByRole('checkbox', { name: '合同下单阅读', exact: true })).not.toBeChecked()
  await page.keyboard.press('Escape')
})
