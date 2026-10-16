import { expect, test } from '@playwright/test'

test('unmocked API requests are rejected by the isolated E2E server', async ({ request }) => {
  const response = await request.get('/api/e2e-safety-check')

  expect(response.status()).toBe(503)
  await expect(response.json()).resolves.toEqual({ error: 'e2e_api_unmocked' })
})
