import { expect, type Locator, type Page } from '@playwright/test'

export async function scrollWorkspaceFilterTriggerIntoView(locator: Locator) {
  await locator.evaluate((el) => {
    el.scrollIntoView({ inline: 'center', block: 'nearest' })
    const table = el.closest('table')
    const scroller = table?.closest<HTMLElement>('[data-workspace-table-scroll]')
    const header = el.closest('th')
    if (!table || !scroller || !header) return
    const style = getComputedStyle(header)
    if (style.left !== 'auto' || style.right !== 'auto') return
    const bounds = scroller.getBoundingClientRect()
    let left = bounds.left
    let right = bounds.right
    for (const fixed of table.querySelectorAll('thead th')) {
      const fixedStyle = getComputedStyle(fixed)
      if (fixedStyle.position !== 'sticky') continue
      const box = fixed.getBoundingClientRect()
      if (fixedStyle.left !== 'auto') left = Math.max(left, box.right)
      if (fixedStyle.right !== 'auto') right = Math.min(right, box.left)
    }
    // Use the actual scrollable gap between frozen columns, as with dragging the scrollbar.
    const trigger = el.getBoundingClientRect()
    if (right > left) scroller.scrollLeft += trigger.left + trigger.width / 2 - (left + right) / 2
  })
}

export async function expectQuoteListShortCellsCentered(page: Page) {
  const skuCell = page.locator('tbody td', { has: page.getByText('GZR-E2E-1', { exact: true }) })
  const customerCell = page.locator('tbody td', { has: page.getByText('测试客户', { exact: true }) })
  const descriptionCell = page.locator('tbody td', { has: page.getByText('报价列表交互测试记录') })
  const materialCell = page.locator('tbody td', { has: page.locator('[data-material-style="S925·戒指"]') })
  for (const cell of [skuCell, customerCell, materialCell]) {
    await expect(cell).toHaveCSS('text-align', 'center')
  }
  await expect(descriptionCell).toHaveCSS('text-align', 'left')
  const thumb = page.locator('[data-quote-list-thumb]')
  await expect(thumb).toBeVisible()
  const cellBox = await page.locator('tbody td', { has: thumb }).boundingBox()
  const thumbBox = await thumb.boundingBox()
  expect(cellBox).toBeTruthy()
  expect(thumbBox).toBeTruthy()
  expect(Math.abs((thumbBox!.x + thumbBox!.width / 2) - (cellBox!.x + cellBox!.width / 2))).toBeLessThan(6)
}

export async function expectMaterialStyleCell(page: Page, material = 'S925', style = '戒指') {
  const joined = `${material}·${style}`
  const cell = page.locator(`[data-material-style="${joined}"]`)
  await expect(cell).toBeVisible()
  await expect(cell.locator('xpath=ancestor::td[1]')).toHaveCSS('text-align', 'center')
  const materialLine = cell.getByText(material, { exact: true })
  const styleLine = cell.getByText(style, { exact: true })
  await expect(materialLine).toBeVisible()
  await expect(styleLine).toBeVisible()
  const materialBox = await materialLine.boundingBox()
  const styleBox = await styleLine.boundingBox()
  expect(materialBox).toBeTruthy()
  expect(styleBox).toBeTruthy()
  expect(styleBox!.y).toBeGreaterThan(materialBox!.y)
}

export async function expectWorkspaceIdentityColumnsFrozen(page: Page, input: {
  checkboxName: string
  imageHeader: string
}) {
  const scroller = page.locator('[data-workspace-table-scroll]')
  const topScroll = page.locator('[data-workspace-table-top-scroll]')
  await expect(scroller).toBeVisible()
  await expect.poll(() => scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(40)
  await expect(topScroll).toHaveAttribute('data-overflowing', 'true')
  await expect(topScroll).toBeVisible()

  const topBox = await topScroll.boundingBox()
  const scrollerBox = await scroller.boundingBox()
  expect(topBox).toBeTruthy()
  expect(scrollerBox).toBeTruthy()
  expect(topBox!.y + topBox!.height).toBeLessThanOrEqual(scrollerBox!.y + 2)

  await expect.poll(() => scroller.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1)
  expect(await scroller.evaluate((el) => getComputedStyle(el).overflowY)).toBe('hidden')

  const checkbox = page.getByRole('checkbox', { name: input.checkboxName })
  const image = page.getByRole('columnheader', { name: input.imageHeader }).first()
  const material = page.getByRole('columnheader', { name: '材质·款式' }).first()
  for (const loc of [checkbox, image, material]) {
    await expect(loc).toBeVisible()
    expect(await loc.evaluate((el) => getComputedStyle(el.closest('th,td') ?? el).position)).toBe('sticky')
  }

  await scroller.evaluate((el) => { el.scrollLeft = Math.min(el.scrollWidth - el.clientWidth, 360) })
  await expect.poll(() => topScroll.evaluate((el) => el.scrollLeft)).toBeGreaterThan(40)
  const scrollerAfterH = await scroller.boundingBox()
  expect(scrollerAfterH).toBeTruthy()
  for (const loc of [checkbox, image, material]) {
    const box = await loc.boundingBox()
    expect(box).toBeTruthy()
    expect(box!.x).toBeGreaterThanOrEqual(scrollerAfterH!.x - 2)
    expect(box!.x).toBeLessThan(scrollerAfterH!.x + 480)
  }

  const syncedLeft = await topScroll.evaluate((el) => {
    el.scrollLeft = Math.min(80, Math.max(0, el.scrollWidth - el.clientWidth))
    return el.scrollLeft
  })
  await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBe(syncedLeft)

  const pageYBefore = await page.evaluate(() => window.scrollY)
  await page.evaluate(() => window.scrollBy(0, 240))
  const pageYAfter = await page.evaluate(() => window.scrollY)
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(0)
  if (pageYAfter > pageYBefore) {
    const headerAfter = await image.boundingBox()
    expect(headerAfter).toBeTruthy()
    expect(headerAfter!.y).toBeLessThan(scrollerAfterH!.y)
  }

  await page.evaluate(() => {
    if (document.documentElement.scrollHeight > window.innerHeight + 80) return
    const pad = document.createElement('div')
    pad.dataset.e2eScrollPad = 'true'
    pad.style.height = '900px'
    document.body.appendChild(pad)
  })
  await page.evaluate(() => window.scrollTo(0, 0))
  const wheelBox = await scroller.boundingBox()
  expect(wheelBox).toBeTruthy()
  await page.mouse.move(wheelBox!.x + Math.min(120, wheelBox!.width / 2), wheelBox!.y + Math.min(48, Math.max(12, wheelBox!.height / 2)))
  const yBeforeWheel = await page.evaluate(() => window.scrollY)
  await page.mouse.wheel(0, 360)
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(0)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(yBeforeWheel)
}
