import { test as base, type Page } from '@playwright/test'
import { WPS_HELPER_VERSION } from '../shared/wps-image-helper-version'

export async function mockInstalledWpsHelper(page: Page) {
  await page.context().route('http://127.0.0.1:8794/health', (route) => route.fulfill({
    headers: { 'Access-Control-Allow-Origin': route.request().headers().origin ?? '*' },
    json: { app: 'aibj-wps-images', version: WPS_HELPER_VERSION },
  }))
}

export const test = base.extend<{ installedWpsHelper: void }>({
  installedWpsHelper: [async ({ page }, use) => {
    await mockInstalledWpsHelper(page)
    await use()
  }, { auto: true }],
})
