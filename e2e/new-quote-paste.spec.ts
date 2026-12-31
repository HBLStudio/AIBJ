import { expect, test, type Page } from '@playwright/test'
import { expectFieldValue, selectFieldValue } from './fieldSelect'

const userPayload = {
  user: {
    unionId: 'e2e-sales-union',
    name: '测试业务员',
    enName: null,
    email: 'sales@example.com',
    avatarUrl: null,
    roles: [{ code: 'sales', name: '业务员' }],
  },
}

async function openNewQuoteModal(page: Parameters<typeof test>[0]['page']) {
  await page.route('**/api/auth/me', async (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(userPayload) }))
  await page.route('**/api/quotes/events', async (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: '' }))
  await page.route('**/api/quotes?*', async (route) => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ quotes: [], total: 0, summary: { all: 0, businessConfirmation: 0, quoteReview: 0, approved: 0, returned: 0 } }),
  }))
  await page.goto('/quotes')
  await page.getByRole('button', { name: '新建报价', exact: true }).click()
  const modal = page.getByRole('dialog', { name: '新建报价' })
  await expect(modal).toBeVisible()
  return modal
}

async function pasteImage(page: Page, name: string) {
  await pasteImages(page, [name])
}

async function pasteImages(page: Page, names: string[]) {
  await page.evaluate((fileNames) => {
    const canvas = document.createElement('canvas')
    canvas.width = 64
    canvas.height = 64
    const context = canvas.getContext('2d')!
    context.fillStyle = '#087f68'
    context.fillRect(0, 0, 64, 64)
    const bytes = Uint8Array.from(atob(canvas.toDataURL('image/png').split(',')[1]), (character) => character.charCodeAt(0))
    const data = new DataTransfer()
    for (const fileName of fileNames) data.items.add(new File([bytes], fileName, { type: 'image/png' }))
    window.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, clipboardData: data }))
  }, names)
}

async function dispatchClipboard(page: Page, type: 'copy' | 'paste', text = '') {
  return page.evaluate(({ type: eventType, text: payload }) => {
    const data = new DataTransfer()
    if (payload) data.setData('text/plain', payload)
    window.dispatchEvent(new ClipboardEvent(eventType, { bubbles: true, cancelable: true, clipboardData: data }))
    return data.getData('text/plain')
  }, { type, text })
}

test('downloads the quote import template without leaving the dialog', async ({ page }) => {
  const officeUrls: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('officeapps.live.com')) officeUrls.push(request.url())
  })
  const modal = await openNewQuoteModal(page)
  await modal.getByRole('tab', { name: 'Excel 导入' }).click()
  const downloadPromise = page.waitForEvent('download')
  await modal.getByRole('button', { name: '下载模板' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('业务导入模板20260818.xlsx')
  expect(officeUrls).toEqual([])
  await expect(modal).toBeVisible()
  await expect(page).toHaveURL(/\/quotes\/?$/)
  await expect(modal.getByRole('alert')).toHaveCount(0)
})

test('routes pasted images to the hovered product card', async ({ page }) => {
  const newQuoteCategory = page.getByLabel('批量报价操作').getByRole('button', { name: '其他', exact: true })
  const modal = await openNewQuoteModal(page)
  await expect(modal.getByRole('button', { name: '关闭弹窗' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(modal).toBeHidden()
  await expect(newQuoteCategory).toBeFocused()
  await page.getByRole('button', { name: '新建报价', exact: true }).click()
  await expect(modal).toBeVisible()

  await pasteImage(page, 'first.png')
  const cards = page.locator('[data-product-id]')
  await expect(cards).toHaveCount(1)

  await cards.first().hover()
  await pasteImage(page, 'second.png')
  await expect(cards.first().locator('img')).toHaveCount(2)

  await page.getByRole('heading', { name: '新建报价' }).hover()
  await pasteImage(page, 'third.png')
  await expect(cards).toHaveCount(2)
})

test('places material with style and customer with SKU in two compact columns', async ({ page }) => {
  const modal = await openNewQuoteModal(page)
  await pasteImage(page, 'layout.png')
  const card = modal.locator('[data-product-id]').first()
  await expect(card).toBeVisible()

  const description = card.getByRole('textbox', { name: /补充描述/ })
  const material = card.getByRole('combobox', { name: /材质/ })
  const style = card.getByRole('combobox', { name: /款式/ })
  const customer = card.getByRole('textbox', { name: /客户名称/ })
  const sku = card.getByRole('textbox', { name: /^SKU$/ })
  await description.fill('厚银、白金、电镀颜色、石头品质等')
  await selectFieldValue(material, '9K')
  await selectFieldValue(style, '素链-项链')
  await customer.fill('义乌庞谛')
  await sku.fill('GZR-1')
  await expect(card.locator('em', { hasText: '*' })).toHaveCount(4)

  const imageTile = card.getByRole('button', { name: /放大查看/ })
  const [descriptionBox, materialBox, styleBox, customerBox, skuBox, imageBox] = await Promise.all([
    description.boundingBox(),
    material.boundingBox(),
    style.boundingBox(),
    customer.boundingBox(),
    sku.boundingBox(),
    imageTile.boundingBox(),
  ])
  expect(descriptionBox).toBeTruthy()
  expect(materialBox).toBeTruthy()
  expect(styleBox).toBeTruthy()
  expect(customerBox).toBeTruthy()
  expect(skuBox).toBeTruthy()
  expect(imageBox).toBeTruthy()
  expect(materialBox!.x).toBeGreaterThan(descriptionBox!.x + descriptionBox!.width)
  expect(customerBox!.x).toBeGreaterThan(materialBox!.x + materialBox!.width)
  expect(Math.abs(styleBox!.x - materialBox!.x)).toBeLessThan(8)
  expect(styleBox!.y).toBeGreaterThan(materialBox!.y + materialBox!.height)
  expect(Math.abs(skuBox!.x - customerBox!.x)).toBeLessThan(8)
  expect(skuBox!.y).toBeGreaterThan(customerBox!.y + customerBox!.height)
  expect(customerBox!.width).toBeLessThanOrEqual(224)
  expect(skuBox!.width).toBeLessThanOrEqual(224)
  expect(Math.abs(materialBox!.y - descriptionBox!.y)).toBeLessThan(8)
  expect(Math.abs(customerBox!.y - descriptionBox!.y)).toBeLessThan(8)
  expect(Math.abs(materialBox!.height - customerBox!.height)).toBeLessThan(4)
  const descriptionBottom = descriptionBox!.y + descriptionBox!.height
  expect(Math.abs(descriptionBottom - (styleBox!.y + styleBox!.height))).toBeLessThan(8)
  expect(Math.abs(descriptionBottom - (skuBox!.y + skuBox!.height))).toBeLessThan(8)
  const isWideDesktop = (page.viewportSize()?.width ?? 0) >= 1024
  if (isWideDesktop) {
    expect(Math.abs(imageBox!.y - descriptionBox!.y)).toBeLessThan(8)
    expect(Math.abs((imageBox!.y + imageBox!.height) - descriptionBottom)).toBeLessThan(8)
  }
})

test('allows more than four images on a product card', async ({ page }) => {
  const modal = await openNewQuoteModal(page)
  await pasteImage(page, 'first.png')
  const card = modal.locator('[data-product-id]').first()
  await expect(card.locator('img')).toHaveCount(1)
  await card.hover()
  for (let index = 2; index <= 5; index += 1) {
    await pasteImage(page, `extra-${index}.png`)
  }
  await expect(card.locator('img')).toHaveCount(5)
  await expect(modal.getByRole('alert')).toHaveCount(0)
  await expect(modal).not.toContainText('最多 4 张图片')
})

test('keeps 合金 selected in the material dropdown', async ({ page }) => {
  const modal = await openNewQuoteModal(page)
  await pasteImage(page, 'alloy.png')
  const material = modal.locator('[data-product-id]').first().getByRole('combobox', { name: /材质/ })
  await selectFieldValue(material, '合金')
  await expectFieldValue(material, '合金')
})

test('asks for confirmation before submitting many quotes at once', { timeout: 60_000 }, async ({ page }) => {
  const modal = await openNewQuoteModal(page)
  await pasteImages(page, Array.from({ length: 10 }, (_, index) => `bulk-${index}.png`))
  const cards = modal.locator('[data-product-id]')
  await expect(cards).toHaveCount(10)
  const first = cards.first()
  await first.getByRole('textbox', { name: /补充描述/ }).fill('厚银')
  await selectFieldValue(first.getByRole('combobox', { name: /材质/ }), '9K')
  await selectFieldValue(first.getByRole('combobox', { name: /款式/ }), '素链-项链')
  await first.getByRole('textbox', { name: /客户名称/ }).fill('义乌庞谛')
  for (let index = 1; index < 10; index += 1) {
    const card = cards.nth(index)
    await card.getByRole('textbox', { name: /补充描述/ }).fill('厚银')
    await card.getByRole('textbox', { name: /客户名称/ }).fill('义乌庞谛')
    await card.getByRole('combobox', { name: /材质/ }).hover()
    await dispatchClipboard(page, 'paste', '9K')
    await expectFieldValue(card.getByRole('combobox', { name: /材质/ }), '9K')
    await card.getByRole('combobox', { name: /款式/ }).hover()
    await dispatchClipboard(page, 'paste', '素链-项链')
    await expectFieldValue(card.getByRole('combobox', { name: /款式/ }), '素链-项链')
  }

  await modal.getByRole('button', { name: '提交报价' }).click()
  const confirm = page.getByRole('dialog', { name: '确认批量提交' })
  await expect(confirm).toBeVisible()
  await expect(confirm).toContainText('一次提交 10 条报价')
  await expect(confirm).toContainText('超时')
  await confirm.getByRole('button', { name: '取消' }).click()
  await expect(confirm).toBeHidden()
  await expect(modal).toBeVisible()

  let posted = 0
  await page.route('**/api/quotes', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback()
      return
    }
    posted += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        records: [{
          recordId: `e2e-bulk-${posted}`,
          localId: `e2e-bulk-local-${posted}`,
          status: '识别中',
          startedAt: null,
          completedAt: null,
          result: null,
        }],
      }),
    })
  })

  await modal.getByRole('button', { name: '提交报价' }).click()
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: '继续提交' }).click()
  await expect(modal).toBeHidden()
  await expect.poll(() => posted).toBe(10)
})

test('filters new-quote material and style options from the dropdown search box', async ({ page }) => {
  const modal = await openNewQuoteModal(page)
  await pasteImage(page, 'search.png')
  const card = modal.locator('[data-product-id]').first()
  const style = card.getByRole('combobox', { name: /款式/ })
  await style.click()
  const listbox = page.getByRole('listbox', { name: '款式' })
  const search = page.getByRole('textbox', { name: '搜索款式' })
  await expect(search).toBeFocused()
  await search.fill('耳')
  await expect(listbox.getByRole('option', { name: '耳钉', exact: true })).toBeVisible()
  await expect(listbox.getByRole('option', { name: '耳圈', exact: true })).toBeVisible()
  await expect(listbox.getByRole('option', { name: '戒指', exact: true })).toHaveCount(0)
  await listbox.getByRole('option', { name: '耳钉', exact: true }).click()
  await expectFieldValue(style, '耳钉')
  await expect(modal).toBeVisible()
})

test('copies and pastes hovered material and style inside the new-quote dialog', async ({ page }) => {
  const modal = await openNewQuoteModal(page)
  await pasteImage(page, 'clipboard.png')
  const card = modal.locator('[data-product-id]').first()
  const material = card.getByRole('combobox', { name: /材质/ })
  const style = card.getByRole('combobox', { name: /款式/ })
  await selectFieldValue(material, 'S925')
  await selectFieldValue(style, '戒指')

  await material.hover()
  expect(await dispatchClipboard(page, 'copy')).toBe('S925')
  await dispatchClipboard(page, 'paste', '14K')
  await expectFieldValue(material, '14K')
  await dispatchClipboard(page, 'paste', 'S925银')
  await expectFieldValue(material, 'S925')
  await dispatchClipboard(page, 'paste', '耳钉')
  await expectFieldValue(material, 'S925')

  await style.hover()
  expect(await dispatchClipboard(page, 'copy')).toBe('戒指')
  await dispatchClipboard(page, 'paste', '耳钉')
  await expectFieldValue(style, '耳钉')
  await dispatchClipboard(page, 'paste', 'S925')
  await expectFieldValue(style, '耳钉')
  await expect(modal).toBeVisible()
})

test('keeps the new-quote dialog open when escaping a material dropdown', async ({ page }) => {
  const modal = await openNewQuoteModal(page)
  await pasteImage(page, 'escape.png')
  const material = modal.locator('[data-product-id]').first().getByRole('combobox', { name: /材质/ })
  await material.click()
  await expect(page.getByRole('listbox', { name: '材质' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox', { name: '材质' })).toHaveCount(0)
  await expect(modal).toBeVisible()
})

test('asks for a product image before pre-recognition', async ({ page }) => {
  const modal = await openNewQuoteModal(page)
  await pasteImage(page, 'gem.png')
  const card = modal.locator('[data-product-id]').first()
  await card.getByRole('button', { name: /移除 / }).click()
  const recognize = card.getByRole('button', { name: 'AI识别' })
  const clipped = await recognize.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const text = range.getBoundingClientRect()
    const box = element.getBoundingClientRect()
    return text.width === 0 || text.top < box.top - 0.5 || text.bottom > box.bottom + 0.5 || text.left < box.left - 0.5 || text.right > box.right + 0.5
  })
  expect(clipped).toBe(false)
  await expect(recognize).toHaveCSS('font-size', '12px')
  await recognize.click()
  await expect(card.getByText('请补充至少一张产品图片。')).toBeVisible()
})

test('writes the pre-recognition result into 补充描述', async ({ page }) => {
  const modal = await openNewQuoteModal(page)
  await pasteImage(page, 'gem.png')
  const card = modal.locator('[data-product-id]').first()
  const productId = await card.getAttribute('data-product-id')
  expect(productId).toBeTruthy()
  const jobId = '11111111-1111-4111-8111-111111111111'
  await page.route('**/api/quotes/pre-recognition', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback()
      return
    }
    expect(route.request().postData() ?? '').toContain(productId)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        jobId,
        clientProductId: productId,
        status: 'pending',
        outputResult: null,
        lastError: null,
      }),
    })
  })
  await page.route(`**/api/quotes/pre-recognition/${jobId}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        jobId,
        clientProductId: productId,
        status: 'completed',
        outputResult: '抛光、加急',
        lastError: null,
      }),
    })
  })
  await card.getByRole('button', { name: 'AI识别' }).click()
  await expect(card.getByRole('button', { name: '识别中' })).toBeDisabled()
  await expect(card.getByText('识别中，完成后会覆盖补充描述。')).toBeVisible()
  await expect(card.getByRole('textbox', { name: /补充描述/ })).toHaveValue('抛光、加急')
  await expect(card.getByText('已写入补充描述。')).toBeVisible()
  await page.setViewportSize({ width: 390, height: 800 })
  await expect(card.getByRole('button', { name: 'AI识别' })).toBeVisible()
})

test('blocks delete, description edits, and submit while a row is recognizing', async ({ page }) => {
  const modal = await openNewQuoteModal(page)
  await pasteImage(page, 'gem.png')
  const cards = modal.locator('[data-product-id]')
  const card = cards.first()
  const productId = await card.getAttribute('data-product-id')
  expect(productId).toBeTruthy()
  const jobId = '22222222-2222-4222-8222-222222222222'
  let jobStatus: 'pending' | 'completed' = 'pending'
  await page.route('**/api/quotes/pre-recognition', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.fallback()
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        jobId,
        clientProductId: productId,
        status: 'pending',
        outputResult: null,
        lastError: null,
      }),
    })
  })
  await page.route(`**/api/quotes/pre-recognition/${jobId}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        jobId,
        clientProductId: productId,
        status: jobStatus,
        outputResult: jobStatus === 'completed' ? '抛光、加急' : null,
        lastError: null,
      }),
    })
  })

  const description = card.getByRole('textbox', { name: /补充描述/ })
  await description.fill('原描述')
  await card.getByRole('button', { name: 'AI识别' }).click()
  const remove = card.getByRole('button', { name: '删除产品 1' })
  const submit = modal.getByRole('button', { name: '提交报价' })
  await expect(card.getByRole('button', { name: '识别中' })).toBeDisabled()
  await expect(remove).toBeDisabled()
  await expect(description).not.toBeEditable()
  await expect(description).toHaveValue('原描述')
  await expect(submit).toBeDisabled()
  await expect(modal.getByText('有产品正在识别，完成后才能提交。')).toBeVisible()
  await card.getByRole('textbox', { name: /客户名称/ }).fill('义乌庞谛')

  await page.getByRole('heading', { name: '新建报价' }).hover()
  await pasteImage(page, 'other.png')
  await expect(cards).toHaveCount(2)
  const other = cards.nth(1)
  await other.getByRole('textbox', { name: /补充描述/ }).fill('另一行')
  await expect(other.getByRole('button', { name: '删除产品 2' })).toBeEnabled()
  await other.getByRole('button', { name: '删除产品 2' }).click()
  await expect(cards).toHaveCount(1)
  await expect(remove).toBeDisabled()
  await expect(submit).toBeDisabled()

  jobStatus = 'completed'
  await expect(description).toHaveValue('抛光、加急', { timeout: 10_000 })
  await expect(description).toBeEditable()
  await expect(remove).toBeEnabled()
  await expect(submit).toBeEnabled()
  await expect(modal.getByText('有产品正在识别，完成后才能提交。')).toHaveCount(0)
  await description.fill('改后的描述')
  await expect(description).toHaveValue('改后的描述')
})
