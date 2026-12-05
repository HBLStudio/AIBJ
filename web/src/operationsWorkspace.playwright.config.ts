import { defineConfig } from '@playwright/test'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  testDir: fileURLToPath(new URL('.', import.meta.url)),
  testMatch: 'operationsWorkspace.browser.spec.ts',
  outputDir: fileURLToPath(new URL('../../.tmp/operations-workspace-browser', import.meta.url)),
  workers: 1,
  reporter: 'line',
  use: { baseURL: 'http://127.0.0.1:5196', channel: 'chrome', headless: true },
  webServer: {
    command: 'node ../node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5196 --strictPort',
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    url: 'http://127.0.0.1:5196',
    reuseExistingServer: false,
    timeout: 60_000,
  },
})
