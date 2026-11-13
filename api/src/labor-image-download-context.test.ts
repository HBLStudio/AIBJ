import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import {
  findLaborImageDownloadRef, laborImageAttachmentRefs, resetLaborImageFieldCachesForTests, resolveLaborImageDownloadExtra,
} from './labor-image-download-context.js'

const source = { feishu_record_id: 'rec-current', source_base_token: 'base-current', source_table_id: 'tbl-current' }
const permission = { tableId: 'tbl-current', rev: 29 }
const incomplete = JSON.stringify({ bitablePerm: permission })
const attachment = { file_token: 'product-token', name: '产品图.png', url: `https://open.feishu.cn/download?extra=${encodeURIComponent(incomplete)}` }
const config = () => loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'labor-context-unit', FEISHU_APP_SECRET: 'test-secret' })

test('attachment lookup follows visible local identity, bounded JSON and only the four image fields', () => {
  const row = { ...source, fields: { 普通文字: [{ ...attachment, extra: 'wrong' }], 产品图: JSON.stringify([attachment]) } }
  const ref = findLaborImageDownloadRef(row, 'product-token')!
  assert.equal(ref.extra, incomplete)
  assert.deepEqual(ref.source, { recordId: 'rec-current', baseToken: 'base-current', tableId: 'tbl-current', fieldName: '产品图' })
  assert.equal(findLaborImageDownloadRef({ ...row, fields: { 普通文字: [attachment] } }, 'product-token'), undefined)
  assert.equal(findLaborImageDownloadRef({ ...row, fields: { 产品图: [] } }, 'product-token'), undefined)
  assert.equal(findLaborImageDownloadRef({ ...row, fields: { 产品图: [{ ...attachment, asset_id: 'local-asset' }] } }, 'product-token'), undefined)
  assert.equal(findLaborImageDownloadRef({ ...row, fields: { 产品图: [{ ...attachment, asset_id: 'local-asset' }] } }, 'local-asset')?.assetId, 'local-asset')
  assert.deepEqual(laborImageAttachmentRefs('[bad JSON]'), [])
  assert.deepEqual(laborImageAttachmentRefs([{ file_token: 'x'.repeat(501) }]), [])
  for (const url of ['https://evil.example/?extra=wrong', 'http://open.feishu.cn/?extra=wrong', 'https://user:pass@open.feishu.cn/?extra=wrong']) {
    assert.equal(laborImageAttachmentRefs([{ ...attachment, url }])[0]?.extra, undefined)
  }
})

test('complete existing attachment context and context without a verified current source do not load field definitions', async (t) => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => { throw new Error('unexpected external request') }) as typeof fetch
  t.after(() => { globalThis.fetch = originalFetch })
  const full = JSON.stringify({ bitablePerm: { tableId: 'tbl-production', attachments: { 'fld-original': { 'rec-production': ['product-token'] } } } })
  const ref = laborImageAttachmentRefs([attachment], source, '产品图')[0]!
  assert.equal(await resolveLaborImageDownloadExtra(config(), { ...ref, extra: full }), full)
  assert.equal(await resolveLaborImageDownloadExtra(config(), { ...ref, extra: 'legacy-context' }), 'legacy-context')
  assert.equal(await resolveLaborImageDownloadExtra(config(), { ...ref, extra: undefined }), undefined)
  assert.equal(await resolveLaborImageDownloadExtra(config(), { ...ref, source: undefined }), incomplete)
  assert.equal(await resolveLaborImageDownloadExtra(config(), { ...ref, source: { ...ref.source!, tableId: 'tbl-other' } }), incomplete)
})

test('concurrent images share source field loading but retain their own record and attachment mapping', async (t) => {
  resetLaborImageFieldCachesForTests()
  const originalFetch = globalThis.fetch
  let fieldReads = 0
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes('/auth/')) return Response.json({ tenant_access_token: 'test-tenant' })
    fieldReads += 1
    await new Promise(resolve => setTimeout(resolve, 20))
    return Response.json({ code: 0, data: { items: [{ field_id: 'fld-current-product', field_name: '产品图', type: 20 }] } })
  }) as typeof fetch
  t.after(() => { globalThis.fetch = originalFetch; resetLaborImageFieldCachesForTests() })
  const ref = laborImageAttachmentRefs([attachment], source, '产品图')[0]!
  const ref2 = { ...ref, fileToken: 'second-token', source: { ...ref.source!, recordId: 'rec-second' } }
  const currentConfig = config()
  const [first, second] = await Promise.all([
    resolveLaborImageDownloadExtra(currentConfig, ref), resolveLaborImageDownloadExtra(currentConfig, ref2),
  ])
  assert.equal(fieldReads, 1)
  assert.deepEqual(JSON.parse(first!), { bitablePerm: { ...permission, attachments: { 'fld-current-product': { 'rec-current': ['product-token'] } } } })
  assert.deepEqual(JSON.parse(second!), { bitablePerm: { ...permission, attachments: { 'fld-current-product': { 'rec-second': ['second-token'] } } } })
  await resolveLaborImageDownloadExtra(currentConfig, ref)
  assert.equal(fieldReads, 1)
})

test('failed or incomplete field definitions remain retryable without guessing a field or record', async (t) => {
  resetLaborImageFieldCachesForTests()
  const originalFetch = globalThis.fetch
  let fieldReads = 0
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    if (String(input).includes('/auth/')) return Response.json({ tenant_access_token: 'test-tenant' })
    fieldReads += 1
    if (fieldReads === 1) throw new Error('field read failed')
    return Response.json({ code: 0, data: { items: fieldReads === 2 ? [] : [{ field_id: 'fld-recovered', field_name: '产品图', type: 20 }] } })
  }) as typeof fetch
  t.after(() => { globalThis.fetch = originalFetch; resetLaborImageFieldCachesForTests() })
  const ref = laborImageAttachmentRefs([attachment], source, '产品图')[0]!
  const currentConfig = config()
  await assert.rejects(() => resolveLaborImageDownloadExtra(currentConfig, ref), /field read failed/)
  await assert.rejects(() => resolveLaborImageDownloadExtra(currentConfig, ref), /labor_image_source_field_unavailable/)
  const extra = await resolveLaborImageDownloadExtra(currentConfig, ref)
  assert.deepEqual(JSON.parse(extra!).bitablePerm.attachments, { 'fld-recovered': { 'rec-current': ['product-token'] } })
  assert.equal(fieldReads, 3)
})
