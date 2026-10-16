import { expect, type Locator, type Page } from '@playwright/test'

export async function clickOpensNewTab(page: Page, target: Locator) {
  const popupPromise = page.waitForEvent('popup')
  await target.click()
  const popup = await popupPromise
  await popup.waitForLoadState('domcontentloaded')
  return popup
}

export async function dblclickOpensNewTab(page: Page, target: Locator) {
  const popupPromise = page.waitForEvent('popup')
  await target.dblclick()
  const popup = await popupPromise
  await popup.waitForLoadState('domcontentloaded')
  return popup
}

export async function pressOpensNewTab(page: Page, target: Locator, key: string) {
  const popupPromise = page.waitForEvent('popup')
  await target.press(key)
  const popup = await popupPromise
  await popup.waitForLoadState('domcontentloaded')
  return popup
}

export async function expectOpenedInNewTab(page: Page, popup: Page, url: RegExp) {
  await expect(popup).toHaveURL(url)
  await expect(page).not.toHaveURL(url)
}
