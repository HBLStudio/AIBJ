import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import type { Pool } from 'pg'
import { createQuoteCreationFixture } from '../test-support/quote-creation-link.js'
import { applyQuoteRecordFromFeishu } from './quote-store-inbound-sync.js'
import { pushLocalQuoteToFeishu, updateLocalQuoteFieldsInFeishu, updateLocalQuoteStatusInFeishu } from './quote-store-outbound.js'

const connectionString = process.env.TEST_DATABASE_URL

test('quote creation and inbound linking use one original on isolated PostgreSQL', { skip: !connectionString }, async t => {
  const fixture = await createQuoteCreationFixture(t, connectionString!)
  const { admin, pool, config, dataDir, schema, remote, remoteWrites, seed, inbound, assertOne, reset } = fixture

  await t.test('a callback after external success and before local binding retains the original quote', async () => {
    await reset()
    const { id } = await seed()
    remote.set('rec-existing', { 产品描述: '客户寄样耳钉', 材质: '铜', 款式: '耳钉', 报价ID: id, 产品图片: [] })
    await inbound('rec-existing')
    await assertOne(id, 'rec-existing')
  })

  await t.test('the tracking identifier is changed only after local binding commits', async () => {
    await reset()
    const { id } = await seed()
    const recordId = await pushLocalQuoteToFeishu(pool, config, id)
    assert.ok(recordId)
    await assertOne(id, recordId)
    assert.ok(remoteWrites.some(write => write.fields.报价ID === recordId))
    assert.ok(remoteWrites.filter(write => write.fields.报价ID === recordId).every(write => write.bound))
  })

  await t.test('an interruption after remote creation is retried without creating another record', async () => {
    await reset()
    const { id } = await seed()
    fixture.beforeBinding = async () => { throw new Error('simulated_response_lost_after_remote_create') }
    await assert.rejects(pushLocalQuoteToFeishu(pool, config, id), /simulated_response_lost/)
    assert.equal(remote.size, 1)
    await inbound('rec-test-1')
    fixture.beforeBinding = null
    assert.equal(await pushLocalQuoteToFeishu(pool, config, id), 'rec-test-1')
    await assertOne(id, 'rec-test-1')
    assert.equal(fixture.creates, 1)
    assert.equal(remote.get('rec-test-1')!.报价ID, 'rec-test-1')
    assert.equal((await pool.query("SELECT status FROM outbox_messages WHERE topic='feishu.quote.create'")).rows[0].status, 'completed')
  })

  await t.test('an inbound callback waits for an in-flight creation and then updates the same quote', async () => {
    await reset()
    const { id } = await seed()
    let callback: Promise<unknown> | undefined
    fixture.onCreate = recordId => { callback = inbound(recordId) }
    fixture.beforeBinding = async () => {
      for (let attempt = 0; attempt < 200; attempt++) {
        const blocked = await pool.query(`SELECT 1 FROM pg_stat_activity
          WHERE application_name=$1 AND wait_event='advisory'`, [schema])
        if (blocked.rowCount) return
        await new Promise(resolve => setTimeout(resolve, 10))
      }
      assert.fail('the early callback did not wait for the original creation lock')
    }
    assert.equal(await pushLocalQuoteToFeishu(pool, config, id), 'rec-test-1')
    await callback
    await assertOne(id, 'rec-test-1')
    assert.equal(fixture.creates, 1)
  })

  await t.test('a rolled-back local binding leaves the original tracking ID recoverable on retry', async () => {
    await reset()
    const { id } = await seed()
    let failOnce = true
    const interruptedPool = {
      connect: async () => {
        const client = await pool.connect()
        let binding = false
        return {
          query: async (sql: string, values?: unknown[]) => {
            if (sql.includes('SET feishu_record_id')) binding = true
            if (sql === 'COMMIT' && binding && failOnce) {
              failOnce = false
              throw new Error('simulated_binding_commit_failure')
            }
            return client.query(sql, values)
          },
          release: () => client.release(),
        }
      },
    } as unknown as Pool
    await assert.rejects(pushLocalQuoteToFeishu(interruptedPool, config, id), /simulated_binding_commit_failure/)
    assert.equal(remote.get('rec-test-1')!.报价ID, id)
    assert.equal((await pool.query('SELECT feishu_record_id FROM quotes')).rows[0].feishu_record_id, null)
    assert.equal(await pushLocalQuoteToFeishu(pool, config, id), 'rec-test-1')
    await assertOne(id, 'rec-test-1')
    assert.equal(fixture.creates, 1)
  })

  await t.test('a failed final external write is retried through the persisted binding', async () => {
    await reset()
    const { id } = await seed()
    fixture.failFinalize = true
    await assert.rejects(pushLocalQuoteToFeishu(pool, config, id), /simulated_finalize_failure/)
    await assertOne(id, 'rec-test-1')
    assert.equal((await pool.query("SELECT status FROM outbox_messages WHERE topic='feishu.quote.create'")).rows[0].status, 'pending')
    assert.equal(remote.get('rec-test-1')!.报价ID, id)
    assert.equal(await pushLocalQuoteToFeishu(pool, config, id), 'rec-test-1')
    assert.equal(remote.get('rec-test-1')!.报价ID, 'rec-test-1')
    assert.equal(fixture.creates, 1)
  })

  await t.test('repeated callbacks stay on the original and a conflicting external identity is rejected', async () => {
    await reset()
    const { id } = await seed()
    const fields = { 报价ID: id, 产品描述: '客户寄样耳钉', 材质: '铜', 款式: '耳钉' }
    remote.set('rec-original', structuredClone(fields))
    await Promise.all([inbound('rec-original'), inbound('rec-original')])
    await assertOne(id, 'rec-original')
    remote.set('rec-conflict', fields)
    await assert.rejects(inbound('rec-conflict'), /quote_creation_record_conflict/)
    const rows = (await pool.query('SELECT id,feishu_record_id FROM quotes')).rows
    assert.deepEqual(rows, [{ id, feishu_record_id: 'rec-original' }])
    assert.equal(remote.get('rec-conflict')!.报价ID, id)
  })

  await t.test('an ordinary external quote and an unknown local-looking identifier still import once', async () => {
    for (const identifier of ['rec-native', randomUUID()]) {
      await reset()
      remote.set('rec-native', { 报价ID: identifier, 产品描述: '外部原始报价', 材质: '铜', 款式: '耳钉' })
      await inbound('rec-native')
      await inbound('rec-native')
      const rows = (await pool.query('SELECT id,feishu_record_id FROM quotes')).rows
      assert.equal(rows.length, 1)
      await assertOne(rows[0].id, 'rec-native')
    }
  })

  await t.test('a copy creation callback keeps the copy identity and does not change its source', async () => {
    await reset()
    const source = await seed({ 产品描述: '原报价' })
    const copy = await seed({ 产品描述: '复制报价' })
    remote.set('rec-copy', { 报价ID: copy.id, 产品描述: '复制报价', 材质: '铜', 款式: '耳钉' })
    await inbound('rec-copy')
    const rows = (await pool.query('SELECT id,feishu_record_id FROM quotes ORDER BY id')).rows
    assert.deepEqual(rows.find(row => row.id === source.id), { id: source.id, feishu_record_id: null })
    assert.deepEqual(rows.find(row => row.id === copy.id), { id: copy.id, feishu_record_id: 'rec-copy' })
    assert.equal(rows.length, 2)
  })

  await t.test('a callback for a locally deleted creation does not resurrect it', async () => {
    await reset()
    const { id } = await seed()
    await pool.query('UPDATE quotes SET deleted_at=now() WHERE id=$1', [id])
    remote.set('rec-deleted', { 报价ID: id, 产品描述: '客户寄样耳钉', 材质: '铜', 款式: '耳钉' })
    await inbound('rec-deleted')
    await assertOne(id, 'rec-deleted')
    assert.ok((await pool.query('SELECT deleted_at FROM quotes')).rows[0].deleted_at)
    assert.equal(await pushLocalQuoteToFeishu(pool, config, id), 'rec-deleted')
    assert.equal(remote.get('rec-deleted')!.删除标记, '已删除')
  })

  await t.test('deleting after a lost create response still recovers and deletes the existing external record', async () => {
    await reset()
    const { id } = await seed()
    fixture.beforeBinding = async () => { throw new Error('simulated_response_lost_after_remote_create') }
    await assert.rejects(pushLocalQuoteToFeishu(pool, config, id), /simulated_response_lost/)
    await pool.query('UPDATE quotes SET deleted_at=now() WHERE id=$1', [id])
    fixture.beforeBinding = null
    assert.equal(await pushLocalQuoteToFeishu(pool, config, id), 'rec-test-1')
    await assertOne(id, 'rec-test-1')
    assert.equal(remote.get('rec-test-1')!.删除标记, '已删除')
    assert.equal(fixture.creates, 1)
  })

  await t.test('ambiguous external recovery stops without choosing one record or creating another', async () => {
    await reset()
    const { id } = await seed()
    remote.set('rec-ambiguous-1', { 报价ID: id })
    remote.set('rec-ambiguous-2', { 报价ID: id })
    await assert.rejects(pushLocalQuoteToFeishu(pool, config, id), /quote_creation_record_conflict/)
    assert.equal((await pool.query('SELECT feishu_record_id FROM quotes')).rows[0].feishu_record_id, null)
    assert.equal(remote.size, 2)
    assert.equal(fixture.creates, 0)
  })

  await t.test('edits made during creation survive callbacks until the queued product write succeeds', async () => {
    await reset()
    const { id } = await seed()
    fixture.beforeBinding = async () => {
      await pool.query(`UPDATE quotes SET version=2,sync_status='pending',
        payload=jsonb_set(payload,'{fields,产品描述}','"创建期间修改并保留"') WHERE id=$1`, [id])
    }
    assert.equal(await pushLocalQuoteToFeishu(pool, config, id), 'rec-test-1')
    await inbound('rec-test-1')
    const row = (await pool.query('SELECT payload,sync_status FROM quotes')).rows[0]
    assert.equal(row.payload.fields.产品描述, '创建期间修改并保留')
    assert.equal(row.sync_status, 'pending')
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM jobs WHERE job_type='feishu.quote.product.update'")).rows[0].n, 1)
    await updateLocalQuoteFieldsInFeishu(pool, config, id)
    await pool.query("UPDATE outbox_messages SET status='completed' WHERE topic='feishu.quote.product.update'")
    assert.equal(remote.get('rec-test-1')!.产品描述, '创建期间修改并保留')
    await inbound('rec-test-1')
    const final = (await pool.query('SELECT payload,sync_status FROM quotes')).rows[0]
    assert.equal(final.payload.fields.产品描述, '创建期间修改并保留')
    assert.equal(final.sync_status, 'synced')
    await assertOne(id, 'rec-test-1')
  })

  await t.test('multiple uploaded images keep local asset identities and ordering across callbacks', async () => {
    await reset()
    const images = [{ asset_id: randomUUID(), name: 'a.png', content_type: 'image/png' },
      { asset_id: randomUUID(), name: 'b.png', content_type: 'image/png' }]
    for (const image of images) {
      const content = Buffer.from(`test-image-${image.name}`)
      await writeFile(path.join(dataDir, image.name), content)
      await pool.query(`INSERT INTO file_assets(id,storage_path,original_name,content_type,byte_size,sha256,access_scope)
        VALUES($1,$2,$2,'image/png',$3,$4,'private')`, [image.asset_id, image.name, content.byteLength, createHash('sha256').update(content).digest('hex')])
    }
    const { id } = await seed({ 产品图片: images })
    assert.equal(await pushLocalQuoteToFeishu(pool, config, id), 'rec-test-1')
    await inbound('rec-test-1')
    const row = (await pool.query('SELECT payload FROM quotes')).rows[0]
    assert.deepEqual(row.payload.fields.产品图片.map((image: Record<string, unknown>) => image.asset_id), images.map(image => image.asset_id))
    assert.deepEqual(row.payload.fields.产品图片.map((image: Record<string, unknown>) => image.file_token), ['test-image-1', 'test-image-2'])
    assert.equal(fixture.uploads, 2)
    assert.equal(fixture.creates, 1)
    await assertOne(id, 'rec-test-1')
  })

  await t.test('a status sync cannot release the protection of a queued product edit', async () => {
    await reset()
    const { id } = await seed()
    fixture.beforeBinding = async () => {
      await pool.query(`UPDATE quotes SET version=2,sync_status='pending',
        payload=jsonb_set(payload,'{fields,产品描述}','"状态同步前修改"') WHERE id=$1`, [id])
    }
    await pushLocalQuoteToFeishu(pool, config, id)
    await updateLocalQuoteStatusInFeishu(pool, config, id)
    await inbound('rec-test-1')
    assert.equal((await pool.query('SELECT payload FROM quotes')).rows[0].payload.fields.产品描述, '状态同步前修改')
  })

  await t.test('creation finalization cannot overwrite a newer completed product write', async () => {
    await reset()
    const { id } = await seed()
    remote.set('rec-recover', { 报价ID: id, 产品描述: '客户寄样耳钉', 材质: '铜', 款式: '耳钉' })
    fixture.beforeRemoteWrite = async () => {
      fixture.beforeRemoteWrite = null
      await pool.query(`UPDATE quotes SET version=version+1,sync_status='pending',
        payload=jsonb_set(payload,'{fields,产品描述}','"本地最新修改"') WHERE id=$1`, [id])
      await updateLocalQuoteFieldsInFeishu(pool, config, id)
      await pool.query("UPDATE outbox_messages SET status='completed' WHERE topic='feishu.quote.product.update'")
    }
    await pushLocalQuoteToFeishu(pool, config, id)
    await inbound('rec-recover')
    assert.equal(remote.get('rec-recover')!.产品描述, '本地最新修改')
    assert.equal((await pool.query('SELECT payload FROM quotes')).rows[0].payload.fields.产品描述, '本地最新修改')
  })

  await t.test('a successful finalization retry publishes the missing update even without recognition', async () => {
    await reset()
    const { id } = await seed()
    const events: string[] = []
    const onNotification = (message: { payload?: string }) => { if (message.payload?.includes(id)) events.push(message.payload) }
    admin.on('notification', onNotification)
    await admin.query('LISTEN aibj_quote_updated')
    try {
      fixture.failFinalize = true
      await assert.rejects(pushLocalQuoteToFeishu(pool, config, id), /simulated_finalize_failure/)
      await pushLocalQuoteToFeishu(pool, config, id)
      for (let attempt = 0; !events.length && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 10))
      assert.equal(events.length, 1)
    } finally {
      await admin.query('UNLISTEN aibj_quote_updated')
      admin.off('notification', onNotification)
    }
  })

  await t.test('edits after a lost response are queued when creation retries directly before any callback', async () => {
    await reset()
    const { id } = await seed()
    fixture.beforeBinding = async () => { throw new Error('simulated_response_lost_after_remote_create') }
    await assert.rejects(pushLocalQuoteToFeishu(pool, config, id), /simulated_response_lost/)
    fixture.beforeBinding = null
    await pool.query(`UPDATE quotes SET version=2,payload=jsonb_set(payload,'{fields,产品描述}','"失败后重试前的新描述"') WHERE id=$1`, [id])
    await pushLocalQuoteToFeishu(pool, config, id)
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM jobs WHERE job_type='feishu.quote.product.update'")).rows[0].n, 1)
    await inbound('rec-test-1')
    assert.equal((await pool.query('SELECT payload FROM quotes')).rows[0].payload.fields.产品描述, '失败后重试前的新描述')
    await assertOne(id, 'rec-test-1')
  })

  await t.test('a callback waiting for creation protects newer pending edits until the serialized product delivery finishes', async () => {
    await reset()
    const { id } = await seed()
    let callback: Promise<unknown> | undefined
    fixture.onCreate = recordId => { callback = inbound(recordId) }
    fixture.beforeBinding = async () => {
      for (let attempt = 0; attempt < 200; attempt++) {
        if ((await pool.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event='advisory'", [schema])).rowCount) break
        await new Promise(resolve => setTimeout(resolve, 10))
      }
      await pool.query(`UPDATE quotes SET version=2,sync_status='pending',
        payload=jsonb_set(payload,'{fields,产品描述}','"创建并发的新描述"') WHERE id=$1`, [id])
    }
    let delivery: Promise<unknown> | undefined
    fixture.beforeRemoteWrite = async () => {
      fixture.beforeRemoteWrite = null
      // Do not await a second holder from inside the first holder's mock transport.
      delivery = updateLocalQuoteFieldsInFeishu(pool, config, id)
    }
    await pushLocalQuoteToFeishu(pool, config, id)
    await callback
    await delivery
    assert.equal(remote.get('rec-test-1')!.产品描述, '创建并发的新描述')
    assert.equal((await pool.query('SELECT payload FROM quotes')).rows[0].payload.fields.产品描述, '创建并发的新描述')
    await assertOne(id, 'rec-test-1')
  })

  await t.test('a product delivery waits for a refreshed read without reverting pending local product fields', async () => {
    await reset()
    const { id } = await seed()
    fixture.beforeBinding = async () => {
      await pool.query(`UPDATE quotes SET version=2,sync_status='pending',
        payload=jsonb_set(payload,'{fields,产品描述}','"刷新请求期间完成的新描述"') WHERE id=$1`, [id])
    }
    fixture.failFinalize = true
    await assert.rejects(pushLocalQuoteToFeishu(pool, config, id), /simulated_finalize_failure/)
    let delivery: Promise<unknown> | undefined
    fixture.beforeRemoteRead = async () => {
      fixture.beforeRemoteRead = null
      delivery = updateLocalQuoteFieldsInFeishu(pool, config, id)
    }
    await inbound('rec-test-1')
    await delivery
    assert.equal(remote.get('rec-test-1')!.产品描述, '刷新请求期间完成的新描述')
    assert.equal((await pool.query('SELECT payload FROM quotes')).rows[0].payload.fields.产品描述, '刷新请求期间完成的新描述')
  })

  await t.test('a refreshed explicit source for another external record cannot bind the prefetched local origin', async () => {
    await reset()
    const { id } = await seed()
    remote.set('rec-source-changed', { 报价ID: 'rec-other-explicit', 产品描述: '外部资料' })
    await assert.rejects(applyQuoteRecordFromFeishu(pool, config, {
      record_id: 'rec-source-changed', fields: { 报价ID: id, 产品描述: '旧回传' },
    }), /quote_creation_record_conflict/)
    assert.equal((await pool.query('SELECT feishu_record_id FROM quotes')).rows[0].feishu_record_id, null)
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM quotes')).rows[0].n, 1)
  })

  await t.test('a new edit saved during reading is protected until its serialized delivery completes', async () => {
    await reset()
    const { id } = await seed()
    fixture.failFinalize = true
    await assert.rejects(pushLocalQuoteToFeishu(pool, config, id), /simulated_finalize_failure/)
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM outbox_messages WHERE topic='feishu.quote.product.update'")).rows[0].n, 0)
    let delivery: Promise<unknown> | undefined
    fixture.beforeRemoteRead = async () => {
      fixture.beforeRemoteRead = null
      await pool.query(`UPDATE quotes SET version=version+1,sync_status='pending',
        payload=jsonb_set(payload,'{fields,产品描述}','"读取期间新增并已同步的修改"') WHERE id=$1`, [id])
      delivery = updateLocalQuoteFieldsInFeishu(pool, config, id)
    }
    await inbound('rec-test-1')
    await delivery
    assert.equal(remote.get('rec-test-1')!.产品描述, '读取期间新增并已同步的修改')
    assert.equal((await pool.query('SELECT payload FROM quotes')).rows[0].payload.fields.产品描述, '读取期间新增并已同步的修改')
  })

  await t.test('a failed refreshed read leaves no partial binding and releases both locks for retry', async () => {
    await reset()
    const { id } = await seed()
    remote.set('rec-read-failed', { 报价ID: id, 产品描述: '客户寄样耳钉' })
    fixture.beforeRemoteRead = async () => { fixture.beforeRemoteRead = null; throw new Error('simulated_read_failure') }
    await assert.rejects(inbound('rec-read-failed'), /simulated_read_failure/)
    assert.equal((await pool.query('SELECT feishu_record_id FROM quotes')).rows[0].feishu_record_id, null)
    for (const key of [id, 'rec-read-failed']) {
      assert.equal((await admin.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS acquired', [key])).rows[0].acquired, true)
      await admin.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [key])
    }
    await inbound('rec-read-failed')
    await assertOne(id, 'rec-read-failed')
  })
})
