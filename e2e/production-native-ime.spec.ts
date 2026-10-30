import fs from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { cell, fixture } from './production-table-fixture'

const run = promisify(execFile)
const root = process.env.NATIVE_IME_ROOT || path.resolve('outputs/production-cell-round4')
const field = process.env.NATIVE_IME_FIELD === 'productionRequirements' ? 'productionRequirements' : 'mabangOrder'
test.use({ headless: false })
test.skip(process.env.NATIVE_IME_TEST !== '1', 'Opt in to the owned Windows browser input test only.')

test('real Windows IME confirms and cancels composition in ' + field, async ({ page }) => {
  const evidence = path.join(root, 'ime-final-' + field + '-' + test.info().project.name)
  await fs.mkdir(evidence, { recursive: true })
  const f = await fixture(page, 'sales', false, false, [field])
  const marker = 'AIBJ-Round4-IME-' + Date.now()
  await page.evaluate((title) => {
    document.title = title
    const events: unknown[] = []; Reflect.set(window, 'nativeImeEvents', events)
    for (const type of ['compositionstart', 'compositionupdate', 'compositionend', 'keydown', 'input']) document.addEventListener(type, (event) => {
      const key = event as KeyboardEvent; const composition = event as CompositionEvent
      events.push({ type, trusted: event.isTrusted, key: key.key, composing: key.isComposing, data: composition.data, target: (event.target as HTMLElement).tagName })
    }, true)
  }, marker)
  let step = 0
  const composed = () => page.evaluate(() => (Reflect.get(window, 'nativeImeEvents') as Array<{ type: string; trusted: boolean }>).some((event) => event.type === 'compositionstart' && event.trusted))
  const native = async (action: string) => run(process.env.NATIVE_IME_PYTHON || 'python', [path.join(root, 'native-ime-input.py'), marker, action, path.join(evidence, 'ime-' + (++step) + '-' + action)], { windowsHide: true })
  try {
    await page.bringToFront()
    await cell(page, field).click({ position: { x: 3, y: 3 } })
    await native('activate')
    if (process.env.NATIVE_IME_EDITOR === '1') { await cell(page, field).press('F2'); await cell(page, field).locator('input,textarea').fill('') }
    await native('type')
    const input = cell(page, field).locator('input,textarea')
    if (!await composed()) {
      await native('escape')
      await native('shift')
      await cell(page, field).click({ position: { x: 3, y: 3 } })
      if (process.env.NATIVE_IME_EDITOR === '1') { await cell(page, field).press('F2'); await cell(page, field).locator('input,textarea').fill('') }
      await native('type')
    }
    await expect.poll(composed).toBe(true)
    await native('capture')
    await native('confirm')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('中文')
    await fs.writeFile(path.join(evidence, 'confirmed-value.json'), JSON.stringify({ value: await input.inputValue(), expected: '中文' }))
    await native('type')
    await native('enter')
    await expect(input).toBeFocused()
    const committed = await input.inputValue()
    await native('type')
    await native('escape')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue(committed)
    expect(f.writes).toHaveLength(0)
    await native('escape')
    await expect(cell(page, field)).toHaveText(f.records[0]![field])
  } finally {
    const events = await page.evaluate(() => Reflect.get(window, 'nativeImeEvents'))
    await fs.writeFile(path.join(evidence, 'events.json'), JSON.stringify(events, null, 2))
    await page.screenshot({ path: path.join(evidence, 'browser.png') })
  }
})
