import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { productionCreationInputSchema } from '../../shared/production-creation-input.js'
import { permissionLockFixture } from '../test-helpers/permission-remediation.js'
import { other, postgresOnly, uuid } from '../test-helpers/test-record-bypass.js'
import { designDevOrderFingerprint, parseDesignDevOrdersInput, registerDesignDevOrderRoutes } from './design-dev-orders.js'
import { registerProductionManualCreateRoute } from './production-order-manual.js'

for (const operation of ['manual_production', 'design_labor'] as const) {
  for (const replay of [false, true]) {
    for (const revoke of [false, true]) {
      test(`${operation} ${replay ? 'receipt replay' : 'commit'} ${revoke ? 'rejects revoked' : 'retains valid'} authority after a real lock wait`, postgresOnly, async t => {
        const { pool, app, config, waitForLock } = await permissionLockFixture(t)
        const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-create-permission-'))
        config.BUSINESS_DATA_DIR = directory
        t.after(async () => {
          assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep))
          await fs.rm(directory, { recursive: true, force: true })
        })
        await registerProductionManualCreateRoute(app, config, pool)
        await registerDesignDevOrderRoutes(app, config, pool)
        await pool.query('UPDATE users SET gray_enabled=true')
        await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
          VALUES('production','super_admin','workspace.access','allow',true),
            ('production','super_admin','production.order.create','allow',true),
            ('labor','super_admin','workspace.access','allow',true),
            ('labor','super_admin','labor.design_dev_order.create','allow',true)`)
        const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNCkAAAAASUVORK5CYII=', 'base64')
        const imageFile = { filename: 'product.png', mimetype: 'image/png', buffer: image }
        const manual = { creationRole: 'sales', sku: 'AUTH-LOCK', material: 'S925', style: '戒指',
          productionRequirements: '独立权限检查', orderType: '样品', needsCadConfirmation: false, urgency: '正常交期', orderQuantity: '1' }
        const labor = [{ origin: 'design_dev', sku: 'AUTH-LOCK', orderType: '样品', imageFields: ['product'] }]
        const form = new FormData()
        form.append(operation === 'manual_production' ? 'payload' : 'orders', JSON.stringify(operation === 'manual_production' ? manual : labor))
        form.append(operation === 'manual_production' ? 'productImages' : 'product', new Blob([image], { type: 'image/png' }), 'product.png')
        const multipart = new Request('http://localhost', { method: 'POST', body: form })
        const payload = Buffer.from(await multipart.arrayBuffer())
        const requestTable = operation === 'manual_production' ? 'manual_production_order_import_requests' : 'design_dev_order_requests'
        const recordTable = operation === 'manual_production' ? 'production_orders' : 'labor_fee_confirmations'
        const fingerprint = operation === 'manual_production'
          ? crypto.createHash('sha256').update(JSON.stringify({ input: productionCreationInputSchema.parse(manual),
            files: [{ slot: 'productImages', filename: imageFile.filename, sha256: crypto.createHash('sha256').update(image).digest('hex') }] })).digest('hex')
          : designDevOrderFingerprint(parseDesignDevOrdersInput(JSON.stringify(labor))!.map(order => ({
            ...order, images: [imageFile], packagingImages: [], cadImages: [],
          })))
        if (replay) {
          await pool.query(`INSERT INTO ${recordTable}(id,status) VALUES($1,$2)`, [uuid(10), operation === 'manual_production' ? 'created' : '报价处理'])
        }
        const blocker = await pool.connect()
        try {
          await blocker.query('BEGIN')
          if (replay) {
            await blocker.query(`INSERT INTO ${requestTable}(idempotency_key,owner_union_id,request_fingerprint,order_ids)
              VALUES('create-lock',$1,$2,$3)`, [other, fingerprint, [uuid(10)]])
          } else {
            await blocker.query('LOCK TABLE audit_logs IN ACCESS EXCLUSIVE MODE')
          }
          const pending = Promise.resolve(app.inject({
            method: 'POST', url: operation === 'manual_production' ? '/api/production-workspace' : '/api/labor-fee-confirmations/design-dev-orders',
            cookies: { permission_lock: 'session' },
            headers: { 'content-type': multipart.headers.get('content-type')!, 'idempotency-key': 'create-lock' }, payload,
          }))
          await waitForLock()
          if (revoke) await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
          await blocker.query('COMMIT')
          const response = await pending
          assert.equal(response.statusCode, revoke ? 403 : operation === 'manual_production' ? 201 : 200, response.body)
          assert.equal((await pool.query(`SELECT count(*) FROM ${recordTable}`)).rows[0].count, replay || !revoke ? '1' : '0')
          assert.equal((await pool.query('SELECT count(*) FROM audit_logs')).rows[0].count, replay || revoke ? '0' : '1')
          if (revoke) {
            assert.equal((await pool.query('SELECT count(*) FROM file_assets')).rows[0].count, '0')
            assert.equal((await pool.query('SELECT count(*) FROM jobs')).rows[0].count, '0')
            assert.equal((await pool.query('SELECT count(*) FROM production_quotes')).rows[0].count, '0')
          }
        } finally { await blocker.query('ROLLBACK'); blocker.release() }
      })
    }
  }
}
