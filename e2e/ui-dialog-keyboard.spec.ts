import { test, expect, type Page } from '@playwright/test'
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { makePng } from '../shared/test-image-bytes'

// Vite transforms the real components; only the fixture shell and API transport are replaced.
async function openFixture(page: Page, scenario: string, query = '') {
  await page.route('**/api/**', (route) => {
    if (new URL(route.request().url()).pathname === '/api/supplier-contracts/fixture/history') {
      return route.fulfill({ json: { approvals: [], exports: [], changes: [] } })
    }
    return route.fulfill({ status: 503, json: { error: 'unmocked_dialog_fixture_api' } })
  })
  const entry = `/@fs/${realpathSync(resolve('e2e/fixtures/ui-dialog-harness.tsx')).replaceAll('\\', '/')}`
  await page.route('**/__ui-dialog.html?*', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<html lang="zh-CN"><meta charset="utf-8"><div id="ui-dialog-root"></div><script type="module">
      import RefreshRuntime from '/@react-refresh';
      RefreshRuntime.injectIntoGlobalHook(window);
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => (type) => type;
      window.__vite_plugin_react_preamble_installed__ = true;
      await import(${JSON.stringify(entry)});
    </script></html>`,
  }))
  await page.goto(`/__ui-dialog.html?scenario=${scenario}${query}`)
  await page.getByRole('heading', { name: '真实弹窗组件 · 合成数据' }).waitFor()
  await page.getByRole('button', { name: scenario === 'links' ? '查看和编辑链接' : '打开弹窗', exact: true }).click()
}

async function toggleBusy(page: Page) {
  // Emulate an external async save starting while the modal is open.
  await page.getByTestId('toggle-busy').evaluate((button: HTMLButtonElement) => button.click())
}

for (const label of ['取消', '关闭数量弹窗']) {
  test(`quantity Enter on ${label} cancels without confirming`, async ({ page }) => {
    await openFixture(page, 'bulk')
    const button = page.getByRole('button', { name: label, exact: true })
    await button.focus()
    await button.press('Enter')
    await expect(page.getByTestId('confirmed')).toHaveText('0')
    await expect(page.getByTestId('cancelled')).toHaveText('1')
    await expect(page.getByRole('button', { name: '打开弹窗', exact: true })).toBeFocused()
  })
}

test('quantity confirm button Enter activates once', async ({ page }) => {
  await openFixture(page, 'bulk')
  await page.getByRole('radio', { name: '不需要', exact: true }).click()
  await page.getByRole('button', { name: '确认做大货', exact: true }).press('Enter')
  await expect(page.getByTestId('confirmed')).toHaveText('1')
})

test('holding Enter on quantity confirmation does not submit again', async ({ page }) => {
  await openFixture(page, 'bulk')
  await page.getByRole('radio', { name: '不需要', exact: true }).click()
  await page.getByRole('button', { name: '确认做大货', exact: true }).focus()
  await page.keyboard.down('Enter')
  await expect(page.getByTestId('confirmed')).toHaveText('1')
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await expect(page.getByTestId('confirmed')).toHaveText('1')
})

test('quantity input ignores composition and repeated Enter before one valid submission', async ({ page }) => {
  await openFixture(page, 'bulk')
  const input = page.getByRole('spinbutton', { name: '转大货数量' })
  await expect(input).toBeFocused()
  for (const event of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
    await input.dispatchEvent('keydown', { key: 'Enter', bubbles: true, ...event })
    await expect(page.getByTestId('confirmed')).toHaveText('0')
  }
  await input.fill('0')
  await input.press('Enter')
  await expect(page.getByTestId('confirmed')).toHaveText('0')
  await input.fill('12')
  await input.press('Enter')
  await expect(page.getByTestId('confirmed')).toHaveText('0')
  await page.getByRole('radio', { name: '需要', exact: true }).click()
  await input.press('Enter')
  await expect(page.getByTestId('confirmed')).toHaveText('1')
})

test('quantity busy state blocks editing, submission and Escape without leaking focus', async ({ page }) => {
  await openFixture(page, 'bulk')
  await toggleBusy(page)
  const input = page.getByRole('spinbutton', { name: '转大货数量' })
  await expect(input).toBeDisabled()
  await expect(page.getByRole('radio', { name: '需要', exact: true })).toBeDisabled()
  await expect(page.getByRole('radio', { name: '不需要', exact: true })).toBeDisabled()
  await input.dispatchEvent('keydown', { key: 'Enter', bubbles: true })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('dialog')).toBeFocused()
  await expect(page.getByTestId('confirmed')).toHaveText('0')
  await expect(page.getByTestId('cancelled')).toHaveText('0')
  await toggleBusy(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

for (const scenario of ['bulk', 'contract', 'links']) {
  test(`${scenario} focus enters, wraps in both directions and restores after Escape`, async ({ page }) => {
    await openFixture(page, scenario)
    const dialog = page.getByRole('dialog')
    await expect.poll(() => dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true)
    if (scenario === 'bulk') await page.getByRole('radio', { name: '需要', exact: true }).click()
    const first = dialog.getByRole('button', { name: scenario === 'bulk' ? '关闭数量弹窗' : scenario === 'contract' ? '关闭合同历史' : '关闭链接弹窗', exact: true })
    const last = scenario === 'bulk' ? dialog.getByRole('button', { name: '确认做大货', exact: true })
      : scenario === 'contract' ? dialog.getByRole('button', { name: '关闭', exact: true })
      : dialog.getByRole('textbox', { name: '输入链接' })
    await last.focus()
    await page.keyboard.press('Tab')
    await expect(first).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(last).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('button', { name: scenario === 'links' ? '查看和编辑链接' : '打开弹窗', exact: true })).toBeFocused()
  })
}

for (const backwards of [false, true]) {
  test(`holding ${backwards ? 'Shift+Tab' : 'Tab'} keeps focus inside history`, async ({ page }) => {
    await openFixture(page, 'contract')
    const first = page.getByRole('button', { name: '关闭合同历史', exact: true })
    const last = page.getByRole('button', { name: '关闭', exact: true })
    await (backwards ? first : last).focus()
    if (backwards) await page.keyboard.down('Shift')
    await page.keyboard.down('Tab')
    await page.keyboard.down('Tab')
    await page.keyboard.down('Tab')
    await page.keyboard.up('Tab')
    if (backwards) await page.keyboard.up('Shift')
    await expect(backwards ? last : first).toBeFocused()
  })
}

test('links show duplicate explanation and disable adding a trimmed duplicate', async ({ page }) => {
  await openFixture(page, 'links', '&links=1')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: '输入链接' }).fill('  https://example.invalid/link-1  ')
  await expect(dialog.getByRole('button', { name: '添加链接' })).toBeDisabled()
  await expect(dialog.getByRole('status')).toContainText(/已存在|重复/)
  await expect(dialog).toContainText('1 / 20')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('link-count')).toHaveText('1')
})

test('link limit explains disabled add and deleting frees capacity for the retained draft', async ({ page }, testInfo) => {
  await openFixture(page, 'links', '&links=20')
  const dialog = page.getByRole('dialog')
  const input = dialog.getByRole('textbox', { name: '输入链接' })
  await input.fill('https://example.invalid/new')
  await expect(dialog.getByRole('button', { name: '添加链接' })).toBeDisabled()
  await expect(dialog.getByRole('status')).toContainText(/上限|最多/)
  await expect(dialog).toContainText('20 / 20')
  await page.screenshot({ path: testInfo.outputPath('link-limit.png') })
  await dialog.getByRole('button', { name: '删除链接', exact: true }).first().click()
  await expect(page.getByTestId('link-count')).toHaveText('19')
  await expect(input).toHaveValue('https://example.invalid/new')
  await expect(dialog.getByRole('button', { name: '添加链接' })).toBeEnabled()
  await dialog.getByRole('button', { name: '添加链接' }).click()
  await expect(page.getByTestId('link-count')).toHaveText('20')
  await expect(dialog.getByRole('link', { name: 'https://example.invalid/new', exact: true })).toBeVisible()
  await expect(input).toHaveValue('')
})

test('link input cannot add through Enter while disabled', async ({ page }) => {
  await openFixture(page, 'links')
  const input = page.getByRole('textbox', { name: '输入链接' })
  await input.fill('https://example.invalid/new')
  await toggleBusy(page)
  await expect(input).toBeDisabled()
  await input.dispatchEvent('keydown', { key: 'Enter', bubbles: true })
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('link-count')).toHaveText('0')
  await expect(page.getByRole('dialog')).toBeVisible()
  await toggleBusy(page)
  await input.press('Enter')
  await expect(page.getByTestId('link-count')).toHaveText('1')
})

test('link Enter ignores composition and repeat, then adds once', async ({ page }) => {
  await openFixture(page, 'links')
  const input = page.getByRole('textbox', { name: '输入链接' })
  await input.fill('https://example.invalid/new')
  for (const event of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
    await input.dispatchEvent('keydown', { key: 'Enter', bubbles: true, ...event })
    await expect(page.getByTestId('link-count')).toHaveText('0')
  }
  await input.press('Enter')
  await expect(page.getByTestId('link-count')).toHaveText('1')
})

for (const scenario of ['bulk', 'links']) {
  test(`${scenario} leaves the input method commit key uncancelled`, async ({ page }) => {
    await openFixture(page, scenario)
    const input = page.getByRole(scenario === 'bulk' ? 'spinbutton' : 'textbox', { name: scenario === 'bulk' ? '转大货数量' : '输入链接' })
    if (scenario === 'links') await input.fill('https://example.invalid/输入中')
    const cancelled = await input.evaluate((element) => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })
      element.dispatchEvent(event)
      return event.defaultPrevented
    })
    expect(cancelled).toBe(false)
    await expect(page.getByTestId(scenario === 'bulk' ? 'confirmed' : 'link-count')).toHaveText('0')
  })
}

test('nested Escape closes only history even when focus has escaped to body', async ({ page }) => {
  await openFixture(page, 'nested')
  const trigger = page.getByRole('button', { name: '打开嵌套合同历史' })
  await trigger.click()
  await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus() })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '合同历史', exact: true })).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: '母弹窗', exact: true })).toBeVisible()
  await expect(trigger).toBeFocused()
})

test('holding Escape after closing history does not close its parent', async ({ page }) => {
  await openFixture(page, 'nested')
  await page.getByRole('button', { name: '打开嵌套合同历史' }).click()
  await page.keyboard.down('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await page.keyboard.down('Escape')
  await page.keyboard.up('Escape')
  await expect(page.getByRole('dialog', { name: '母弹窗', exact: true })).toBeVisible()
})

test('nested link Escape and image Escape preserve the parent and restore their triggers', async ({ page }) => {
  await openFixture(page, 'nested')
  for (const name of ['查看和编辑链接', '打开图片']) {
    const trigger = page.getByRole('button', { name, exact: true })
    await trigger.click()
    await expect(page.getByRole('dialog')).toHaveCount(2)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await expect(page.getByRole('textbox', { name: '母弹窗文本' })).toHaveValue('保留草稿')
    await expect(trigger).toBeFocused()
  }
})

for (const name of ['普通下拉', '数据下拉']) {
  test(`${name} portalled search Escape leaves the parent open`, async ({ page }) => {
    await openFixture(page, 'nested')
    await page.getByRole(name === '普通下拉' ? 'combobox' : 'button', { name, exact: true }).click()
    await expect(page.getByRole('listbox')).toBeVisible()
    await page.getByRole('textbox', { name: `搜索${name}` }).press('Escape')
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: '母弹窗' })).toBeVisible()
    await expect(page.getByTestId('cancelled')).toHaveText('0')
  })
}

test('focus trap skips hidden controls and recovers a focus outside the modal', async ({ page }) => {
  await openFixture(page, 'nested')
  await page.getByRole('button', { name: '母弹窗末项' }).focus()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused()
  await page.getByRole('button', { name: '背景操作' }).focus()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused()
})

test('composition Escape does not dismiss the modal and an unmounted trigger is safe', async ({ page }) => {
  await openFixture(page, 'contract')
  const dialog = page.getByRole('dialog')
  await dialog.dispatchEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })
  await expect(dialog).toBeVisible()
  await page.getByTestId('remove-trigger').evaluate((button: HTMLButtonElement) => button.click())
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId('cancelled')).toHaveText('1')
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('toggle-busy')).toBeFocused()
})

for (const escapedFocus of [false, true]) {
  test(`nested confirmation consumes Escape before unmounting (focus outside=${escapedFocus})`, async ({ page }) => {
    await openFixture(page, 'nested')
    const trigger = page.getByRole('button', { name: '打开二次确认', exact: true })
    await trigger.click()
    if (escapedFocus) await page.evaluate(() => { document.body.tabIndex = -1; document.body.focus() })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: '二次确认', exact: true })).toHaveCount(0)
    await expect(page.getByRole('textbox', { name: '母弹窗文本' })).toHaveValue('保留草稿')
    await expect(trigger).toBeFocused()
    await expect(page.getByTestId('cancelled')).toHaveText('0')
  })
}

for (const name of ['普通下拉', '数据下拉']) {
  test(`${name} portalled options stay in the modal Tab order`, async ({ page }) => {
    await openFixture(page, 'nested')
    const trigger = page.getByRole(name === '普通下拉' ? 'combobox' : 'button', { name, exact: true })
    await trigger.click()
    const search = page.getByRole('textbox', { name: `搜索${name}` })
    await expect(search).toBeFocused()
    await search.press('Tab')
    await expect(page.getByRole('option').first()).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(search).toBeFocused()
    await page.getByRole('option').last().focus()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: name === '普通下拉' ? '数据下拉' : '查看和编辑链接', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await expect(page.getByRole('dialog', { name: '母弹窗', exact: true })).toBeVisible()
  })
}

test('legacy quote bulk-confirm Escape preserves all ten image drafts without submitting', async ({ page }) => {
  await openFixture(page, 'legacy-create')
  const dialog = page.getByRole('dialog', { name: '新建报价', exact: true })
  await dialog.locator('input[type=file][accept="image/*"]').first().setInputFiles(
    Array.from({ length: 10 }, (_, index) => ({ name: `draft-${index}.png`, mimeType: 'image/png', buffer: makePng(64, 64) })),
  )
  await expect(dialog.locator('[data-product-id]')).toHaveCount(10)
  await dialog.getByRole('button', { name: '提交报价', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: '确认批量提交', exact: true })
  await expect(confirm).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(confirm).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[data-product-id]')).toHaveCount(10)
  await expect(page.getByTestId('confirmed')).toHaveText('0')
})
