import { expect, type Locator } from '@playwright/test'

export async function expectUnclipped(option: Locator) {
  await expect(option).toBeInViewport({ ratio: 1, timeout: 2_000 })
  expect(await option.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  })).toBe(true)
}
