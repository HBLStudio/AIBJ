import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { register } from 'tsx/esm/api'
import type { WpsOriginalImagesAccess } from './useWpsOriginalImages'
import * as helper from './productionWpsOriginalImages'

const ssr = register({ namespace: 'wps-compact-access', tsconfig: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) })
after(() => ssr.unregister())
const { ProductionWpsImageAccess } = await ssr.import('./ProductionWpsImageAccess.tsx', import.meta.url) as typeof import('./ProductionWpsImageAccess')

test('the previously published 1.1.0 helper must update before a cached connection can read originals', async () => {
  const previous = globalThis.fetch
  globalThis.fetch = async () => Response.json({ app: 'aibj-wps-images', version: '1.1.0' })
  try { await assert.rejects(helper.checkWpsImageHelper(), new RegExp('当前版本1\\.1\\.0.*' + helper.WPS_HELPER_VERSION.replaceAll('.', '\\.'))) }
  finally { globalThis.fetch = previous }
})

test('the published 1.2.2 helper keeps working without a forced update', async () => {
  const previous = globalThis.fetch
  globalThis.fetch = async () => Response.json({ app: 'aibj-wps-images', version: helper.WPS_HELPER_MINIMUM_VERSION })
  try { await helper.checkWpsImageHelper() }
  finally { globalThis.fetch = previous }
})

test('the defective 1.3.0 helper is updated while fixed 1.3.1 is accepted', async () => {
  const previous = globalThis.fetch
  try {
    globalThis.fetch = async () => Response.json({ app: 'aibj-wps-images', version: '1.3.0' })
    await assert.rejects(helper.checkWpsImageHelper(), error => {
      assert.ok(error instanceof helper.WpsHelperUpdateRequiredError)
      assert.equal(error.installedVersion, '1.3.0')
      return true
    })
    globalThis.fetch = async () => Response.json({ app: 'aibj-wps-images', version: helper.WPS_HELPER_VERSION })
    await helper.checkWpsImageHelper()
  } finally { globalThis.fetch = previous }
})

test('using or authorizing the helper never leaves a permanent panel in the production list', () => {
  for (const authorized of [true, false]) {
    const state = { needed: true, authorized, opened: false, authorizing: false, message: '' } as WpsOriginalImagesAccess
    assert.equal(renderToStaticMarkup(h(ProductionWpsImageAccess, { state })), '')
  }
})

test('saved site trust resumes a fresh connection without reading clipboard or opening authorization', async () => {
  const calls: { route: string; options?: RequestInit }[] = []
  const fetchBefore = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    const route = String(url).replace(helper.WPS_HELPER_URL, '')
    calls.push({ route, options })
    return Response.json(route === '/health' ? { app: 'aibj-wps-images', version: helper.WPS_HELPER_VERSION } : { token: 'b'.repeat(64) })
  }
  try {
    assert.equal(typeof helper.resumeWpsOriginalImages, 'function')
    assert.equal(await helper.resumeWpsOriginalImages(), 'b'.repeat(64))
    assert.deepEqual(calls.map(call => call.route), ['/health', '/session'])
    assert.equal(calls[1]!.options?.method, 'POST')
    assert.equal(new Headers(calls[1]!.options?.headers).has('Authorization'), false)
    assert.equal(calls[1]!.options?.body, '{}')
  } finally { globalThis.fetch = fetchBefore }
})

test('untrusted and incompatible helpers require explicit setup and cannot silently grant access', async () => {
  const fetchBefore = globalThis.fetch
  try {
    assert.equal(typeof helper.resumeWpsOriginalImages, 'function')
    let calls: string[] = []
    globalThis.fetch = async url => {
      const route = String(url).replace(helper.WPS_HELPER_URL, '')
      calls.push(route)
      return route === '/health' ? Response.json({ app: 'aibj-wps-images', version: '1.0.0' }) : Response.json({ token: 'c'.repeat(64) })
    }
    await assert.rejects(helper.resumeWpsOriginalImages(), error => {
      assert.ok(error instanceof helper.WpsHelperUpdateRequiredError)
      assert.equal(error.installedVersion, '1.0.0')
      assert.match(error.message, new RegExp('1\\.0\\.0.*' + helper.WPS_HELPER_VERSION.replaceAll('.', '\\.')))
      return true
    })
    assert.deepEqual(calls, ['/health'])
    calls = []
    globalThis.fetch = async url => {
      const route = String(url).replace(helper.WPS_HELPER_URL, '')
      calls.push(route)
      return route === '/health' ? Response.json({ app: 'aibj-wps-images', version: helper.WPS_HELPER_VERSION }) : Response.json({ error: '请确认信任此网站' }, { status: 401 })
    }
    await assert.rejects(helper.resumeWpsOriginalImages(), /信任/)
    assert.deepEqual(calls, ['/health', '/session'])
  } finally { globalThis.fetch = fetchBefore }
})
