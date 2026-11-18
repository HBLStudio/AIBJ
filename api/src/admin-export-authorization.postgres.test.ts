import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import test from 'node:test'
import { attachmentContractFixture, duringFileRead, postgresOnly, uuid, actor, owner, marked } from '../test-helpers/attachment-contract.js'

const adminUrl = `/api/admin/exports/${uuid(60)}/file`
const contractUrl = `/api/supplier-contracts/${uuid(50)}/exports/${uuid(60)}/file`

test('historical contract payload and labor snapshot never replace the production quote test ownership', postgresOnly, async t => {
  const f = await attachmentContractFixture(t)
  await f.seedArchive()
  await f.pool.query('UPDATE supplier_contracts SET payload=$1 WHERE id=$2', [marked, uuid(50)])
  await f.pool.query(`INSERT INTO labor_fee_confirmations(id,production_quote_id,status,snapshot)
    VALUES($1,$2,'审核通过',$3)`, [uuid(40), uuid(20), marked])
  for (const url of [adminUrl, contractUrl]) {
    const response = await f.request(url)
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.rawPayload, f.archive)
  }
})

test('authorized admin and contract download still distinguish a missing original file', postgresOnly, async t => {
  const f = await attachmentContractFixture(t)
  await f.seedArchive()
  const listed = await f.request('/api/admin/exports')
  assert.equal(listed.statusCode, 200, listed.body)
  assert.equal(listed.json().items[0].recordCount, 2)
  assert.equal(listed.json().items[0].downloadable, true)
  await f.pool.query('UPDATE file_assets SET deleted_at=now() WHERE id=$1', [uuid(81)])
  for (const url of [adminUrl, contractUrl]) {
    const response = await f.request(url)
    assert.equal(response.statusCode, 409, response.body)
    assert.equal(response.json().error, 'export_file_missing')
  }
  assert.deepEqual(await fs.readFile(f.archivePath), f.archive)
})

test('admin download applies the same missing-member guard after a real contract delete cascade', postgresOnly, async t => {
  const f = await attachmentContractFixture(t)
  await f.seedArchive()
  await f.pool.query('UPDATE production_quotes SET payload=$1 WHERE id=$2', [marked, uuid(21)])
  for (const url of [adminUrl, contractUrl]) assert.equal((await f.request(url)).statusCode, 404)
  await f.pool.query('DELETE FROM supplier_contracts WHERE id=$1', [uuid(51)])
  assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM contract_export_items')).rows[0].n, 1)
  for (const url of [adminUrl, contractUrl]) {
    assert.equal((await f.request(url)).statusCode, 404, 'the remaining formal item cannot authorize the original mixed batch')
    assert.equal((await f.request(url, owner)).statusCode, 404, 'owner identity cannot authorize missing membership')
  }
  assert.deepEqual(await fs.readFile(f.archivePath), f.archive)
})

test('admin archive requires current contract reading access as well as operations access', postgresOnly, async t => {
  const f = await attachmentContractFixture(t)
  await f.seedArchive()
  await f.pool.query("DELETE FROM permission_policies WHERE workspace='contract'")
  assert.equal((await f.request(adminUrl)).statusCode, 403)
  await f.pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
    VALUES('contract','super_admin','workspace.access','allow',true)`)
  assert.deepEqual((await f.request(adminUrl)).rawPayload, f.archive)
  await f.pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
    VALUES('contract','purchaser','workspace.access','allow',true)`)
  await f.assign(actor, 'purchaser')
  await f.pool.query("UPDATE production_quotes SET purchaser_union_id='another-buyer' WHERE id=$1", [uuid(21)])
  assert.equal((await f.request(adminUrl)).statusCode, 404, 'operations access cannot widen the second member reading scope')
})

for (const source of ['admin', 'contract'] as const) {
  for (const change of ['session', 'reading', 'test-scope', 'missing-member', 'asset'] as const) {
    test(`${source} archive rechecks ${change} after a real file read wait`, postgresOnly, async t => {
      const f = await attachmentContractFixture(t)
      await f.seedArchive()
      const url = source === 'admin' ? adminUrl : contractUrl
      const response = await duringFileRead(t, file => file === f.archivePath, () => f.request(url), async () => {
        switch (change) {
          case 'session': return f.pool.query('DELETE FROM auth_sessions WHERE id=$1', [actor])
          case 'reading': return f.pool.query("DELETE FROM permission_policies WHERE workspace='contract'")
          case 'test-scope': return f.pool.query('UPDATE production_quotes SET payload=$1 WHERE id=$2', [marked, uuid(21)])
          case 'missing-member': return f.pool.query('DELETE FROM supplier_contracts WHERE id=$1', [uuid(51)])
          case 'asset': return f.pool.query('UPDATE contract_export_records SET file_asset_id=NULL WHERE id=$1', [uuid(60)])
        }
      })
      assert.equal(response.statusCode, change === 'session' ? 401 : change === 'reading' ? 403 : 404,
        'the loaded bytes must retain their current archive/file membership and authorization')
      assert.notDeepEqual(response.rawPayload, f.archive)
      assert.deepEqual(await fs.readFile(f.archivePath), f.archive)
    })
  }
}

test('admin download rechecks operations access after the file read', postgresOnly, async t => {
  const f = await attachmentContractFixture(t)
  await f.seedArchive()
  const response = await duringFileRead(t, file => file === f.archivePath, () => f.request(adminUrl),
    () => f.pool.query("DELETE FROM permission_policies WHERE workspace='operations'"))
  assert.equal(response.statusCode, 403)
})

test('admin and contract downloads preserve deleted members, test ownership and the original file', postgresOnly, async t => {
  const f = await attachmentContractFixture(t)
  await f.seedArchive()
  await f.pool.query('UPDATE production_quotes SET payload=$1,deleted_at=now() WHERE id=$2', [marked, uuid(21)])
  await f.pool.query('UPDATE supplier_contracts SET deleted_at=now() WHERE id=$1', [uuid(51)])
  for (const url of [adminUrl, contractUrl]) {
    assert.equal((await f.request(url)).statusCode, 404)
    const response = await f.request(url, owner)
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.rawPayload, f.archive)
    assert.equal(response.headers['cache-control'], 'private, no-store')
  }
  assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM contract_export_items')).rows[0].n, 2)
  assert.deepEqual(await fs.readFile(f.archivePath), f.archive)
})
