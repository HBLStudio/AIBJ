import { defineConfig, devices } from '@playwright/test'

const e2eWebPort = process.env.E2E_WEB_PORT || '5175'
const baseURL = `http://127.0.0.1:${e2eWebPort}`
const browserChannel = process.env.E2E_USE_BUNDLED_BROWSER === '1' ? undefined : 'chrome'

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: true,
  reporter: process.env.CI ? [['line'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    channel: browserChannel,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: browserChannel } },
    { name: 'narrow-desktop', use: { ...devices['Desktop Chrome'], channel: browserChannel, viewport: { width: 900, height: 800 } } },
  ],
  webServer: {
    command: 'node scripts/start-e2e-web.mjs',
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
