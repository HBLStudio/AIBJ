import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { loadVisibleLaborRow, type LaborQueryRow } from './labor-workspace-access.js'
import { mapLaborDetail } from './labor-workspace-map.js'
import { registerLaborWorkspaceReadRoutes } from './labor-workspace-read-routes.js'

const assetId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const row = {
  id: 'labor-final', production_quote_id: 'pq-final', feishu_record_id: 'rec-final',
  production_record_id: 'production-final', labor_status: '报价处理', fields: {},
} as LaborQueryRow
const attachments = [{ asset_id: assetId, name: '最终确认图片.png' }, { file_token: 'remote-final', name: '最终确认图片2.png' }]

test('labor detail reads all current production final confirmation pictures independently of cad and legacy origin', () => {
  for (const source of [
    { production_source_origin: 'local_production_order' },
    { production_source_origin: 'feishu', legacy_labor_id: 'old-labor' },
  ]) {
    const detail = mapLaborDetail({ ...row, ...source, production_final_confirmation_images: attachments })
    assert.deepEqual(detail.finalConfirmationImages, [
      { url: `/api/labor-fee-confirmations/rec-final/images/${assetId}`, name: '最终确认图片.png', fileToken: assetId },
      { url: '/api/labor-fee-confirmations/rec-final/images/remote-final', name: '最终确认图片2.png', fileToken: 'remote-final' },
    ])
    assert.deepEqual(detail.cadImages, [])
  }
})

test('missing, cleared or malformed production pictures stay empty without snapshot or CAD fallback', () => {
  for (const pictures of [undefined, null, [], {}, 'bad', [null, {}, { name: '缺少附件' }]]) {
    const detail = mapLaborDetail({
      ...row, production_final_confirmation_images: pictures,
      fields: { CAD图: attachments, 最终确认图片: attachments },
    })
    assert.deepEqual(detail.finalConfirmationImages, [])
    assert.equal(detail.cadImages.length, 2)
  }
})

test('labor image query uses the current visible production association for direct and historical links', async () => {
  let captured = ''
  const pool = { query: async (sql: string) => { captured = sql; return { rows: [row] } } }
  await loadVisibleLaborRow(pool as never, row.id, new Set(['quoter']), 'union-quoter')
  assert.match(captured, /CASE WHEN production_order\.final_confirmation_from_cad THEN/)
  assert.match(captured, /WHEN production_order\.production_order_payload \? 'cadImages'/)
  assert.match(captured, /ELSE production_order\.production_order_payload\s*->\s*'finalConfirmationImages'/)
  assert.match(captured, /direct\.id = pq\.production_order_id/)
  assert.match(captured, /fallback\.feishu_record_id = pq\.production_record_id/)
  assert.match(captured, /po\.deleted_at IS NULL/)
  assert.match(captured, /pq\.effective_quoter_union_id = \$2/)
})

test('labor picture route serves the associated original and rejects missing, cleared and foreign pictures before storage', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labor-final-'))
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }))
  const buffer = Buffer.from('final-confirmation-original')
  await fs.writeFile(path.join(dataDir, 'final.png'), buffer)
  let visible = true
  let authenticated = true
  let role = 'quoter'
  let pictures: unknown = attachments
  const storageReads: string[] = []
  const pool = {
    query: async (sql: string, values: unknown[] = []) => {
      if (sql.includes('FROM auth_sessions')) return { rows: authenticated ? [{ union_id: 'union-quoter', name: '测试报价员', user_id: 'user-quoter', acting_as_role: null }] : [] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: role }] }
      if (sql.includes('FROM labor_fee_confirmations')) return { rows: visible ? [{ ...row, production_final_confirmation_images: pictures }] : [] }
      if (sql.includes('FROM file_assets')) {
        storageReads.push(String(values[0]))
        return { rows: [{ storage_path: 'final.png', content_type: 'image/png', original_name: '最终确认图片.png' }] }
      }
      return { rows: [] }
    },
  }
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  await registerLaborWorkspaceReadRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: dataDir }), pool as never)
  const request = (token = assetId) => app.inject({
    method: 'GET', url: `/api/labor-fee-confirmations/rec-final/images/${token}`, headers: { cookie: 'test_session=test' },
  })
  const response = await request()
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.rawPayload, buffer)
  assert.equal(response.headers['content-type'], 'image/png')
  assert.equal(response.headers['cache-control'], 'private, max-age=300')
  assert.deepEqual(storageReads, [assetId])
  assert.equal((await request('foreign-image')).statusCode, 404)
  pictures = []
  assert.equal((await request()).statusCode, 404)
  pictures = attachments
  visible = false
  assert.equal((await request()).statusCode, 404)
  visible = true
  role = 'sales'
  assert.equal((await request()).statusCode, 403)
  authenticated = false
  assert.equal((await request()).statusCode, 401)
  assert.deepEqual(storageReads, [assetId])
})
