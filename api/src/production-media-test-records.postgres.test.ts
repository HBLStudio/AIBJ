import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'
import { bypassFixture, marked, other, owner, postgresOnly, uuid } from '../test-helpers/test-record-bypass.js'

async function mediaFixture(t: TestContext) {
  const fixture = await bypassFixture(t)
  const { client, app, config, pool } = fixture
  config.PRODUCTION_WORKSPACE_TEST_ONLY = false
  await client.query(`DROP TABLE pg_temp.production_orders;
    CREATE TEMP TABLE production_orders (LIKE public.production_orders INCLUDING DEFAULTS);
    CREATE TEMP TABLE personnel_workspace_scopes (LIKE public.personnel_workspace_scopes INCLUDING DEFAULTS);
    INSERT INTO permission_policies(role_code,workspace,action_key,effect)
      SELECT 'super_admin','production',key,'allow'
      FROM unnest(ARRAY['workspace.access','production.submit_sample_photos','production.submit_mold_photos']) key;`)
  for (const [n, isTest, status] of [
    [100, false, '待提交样品图'], [101, true, '待提交模具影像'],
    [102, true, '待提交样品图'], [103, false, '待提交模具影像'],
  ] as const) {
    await client.query(`INSERT INTO production_orders(id,create_method,workflow_status,sku,order_type,
      handler_union_id,salesperson_union_id,payload,created_at)
      VALUES($1,'manual',$2,$3,'大货',$4,'on_sales',$5,$6)`,
    [uuid(n), status, `MEDIA-${n}`, isTest ? owner : other, {
      ...(isTest ? marked : { origin: 'test' }), productImages: [{ asset_id: uuid(n + 100), name: '影像.jpg' }],
      productionRequirements: isTest ? '测试私密影像要求' : '正式影像要求',
    }, new Date(Date.UTC(2026, 10, 13, 0, 0, n))])
  }
  await registerProductionWorkspaceRoutes(app, config, pool)
  return fixture
}

test('mobile media collection defaults to formal records for the real test owner, including counts, search and pages', postgresOnly, async t => {
  const { request } = await mediaFixture(t)
  for (const scope of ['', '&scope=', '&scope=regular']) {
    const response = await request(`/api/production-media-tasks?pageSize=1${scope}`, owner)
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().total, 2)
    assert.deepEqual(response.json().records.map((row: { id: string }) => row.id), [uuid(103)])
    const page2 = await request(`/api/production-media-tasks?pageSize=1&page=2${scope}`, owner)
    assert.deepEqual(page2.json().records.map((row: { id: string }) => row.id), [uuid(100)])
    const searched = await request('/api/production-media-tasks?' + new URLSearchParams({ query: '测试私密影像要求', scope: scope ? 'regular' : '' }), owner)
    assert.equal(searched.json().total, 0)
    assert.deepEqual(searched.json().records, [])
  }
})

test('explicit media test scope selects only test records before kind, search, counts and pagination', postgresOnly, async t => {
  const { request } = await mediaFixture(t)
  const response = await request('/api/production-media-tasks?scope=test&pageSize=1', owner)
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.json().total, 2)
  assert.deepEqual(response.json().records.map((row: { id: string }) => row.id), [uuid(102)])
  const page2 = await request('/api/production-media-tasks?scope=test&pageSize=1&page=2', owner)
  assert.deepEqual(page2.json().records.map((row: { id: string }) => row.id), [uuid(101)])
  const mold = await request('/api/production-media-tasks?scope=test&kind=mold&query=MEDIA-101', owner)
  assert.equal(mold.json().total, 1)
  assert.equal(mold.json().records[0].kind, 'mold')
  assert.equal((await request('/api/production-media-tasks?scope=test&query=MEDIA-100', owner)).json().total, 0)
})

test('other administrators and role previews cannot request the mobile test collection', postgresOnly, async t => {
  const { client, request } = await mediaFixture(t)
  await client.query("UPDATE auth_sessions SET acting_as_role='super_admin' WHERE union_id=$1", [other])
  const regular = await request('/api/production-media-tasks', other)
  assert.equal(regular.statusCode, 200, regular.body)
  assert.equal(regular.json().total, 2)
  const response = await request('/api/production-media-tasks?scope=test', other)
  assert.equal(response.statusCode, 403, response.body)
  assert.equal(response.json().error, 'test_record_scope_forbidden')
})

test('mobile media collection rejects invalid or repeated scopes and expired sessions', postgresOnly, async t => {
  const { request } = await mediaFixture(t)
  for (const scope of ['scope=all', 'scope=TEST', 'scope=test&scope=regular']) {
    const response = await request(`/api/production-media-tasks?${scope}`, owner)
    assert.equal(response.statusCode, 400, response.body)
    assert.equal(response.json().error, 'invalid_test_record_scope')
  }
  assert.equal((await request('/api/production-media-tasks?scope=test', 'expired')).statusCode, 401)
})

test('test scope preserves existing follower ownership, actionable stages and revoked workspace permission', postgresOnly, async t => {
  const { client, request } = await mediaFixture(t)
  await client.query("INSERT INTO roles VALUES($1,'order_follower')", [uuid(400)])
  await client.query('UPDATE role_assignments SET role_id=$1 WHERE user_id=$2', [uuid(400), uuid(1)])
  await client.query(`INSERT INTO permission_policies(role_code,workspace,action_key,effect)
    SELECT 'order_follower','production',key,'allow'
    FROM unnest(ARRAY['workspace.access','production.submit_sample_photos','production.submit_mold_photos']) key`)
  await client.query('UPDATE production_orders SET handler_union_id=$1 WHERE id=$2', [other, uuid(101)])
  const response = await request('/api/production-media-tasks?scope=test', owner)
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json().records.map((row: { id: string }) => row.id), [uuid(102)])
  await client.query("UPDATE production_orders SET workflow_status='已完成' WHERE id=$1", [uuid(102)])
  assert.equal((await request('/api/production-media-tasks?scope=test', owner)).json().total, 0)
  await client.query("UPDATE permission_policies SET is_published=false WHERE workspace='production'")
  assert.equal((await request('/api/production-media-tasks?scope=test', owner)).statusCode, 403)
})

test('read and edit workspace scopes confer no mobile workflow tasks or test identity', postgresOnly, async t => {
  const { client, request } = await mediaFixture(t)
  for (const [index, role] of ['workspace_reader', 'workspace_editor'].entries()) {
    await client.query('INSERT INTO roles VALUES($1,$2)', [uuid(410 + index), role])
    await client.query('UPDATE role_assignments SET role_id=$1', [uuid(410 + index)])
    await client.query('DELETE FROM personnel_workspace_scopes')
    await client.query("INSERT INTO personnel_workspace_scopes(user_id,role_code,workspace) VALUES($1,$2,'production'),($3,$2,'production')",
      [uuid(1), role, uuid(2)])
    await client.query("INSERT INTO permission_policies(role_code,workspace,action_key,effect) VALUES($1,'production','workspace.access','allow')", [role])
    for (const scope of ['regular', 'test']) {
      const response = await request(`/api/production-media-tasks?scope=${scope}`, owner)
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().total, 0)
    }
    assert.equal((await request('/api/production-media-tasks?scope=test', other)).statusCode, 403)
  }
})

test('media collection keeps dedicated image URLs, record ownership and attachment membership checks', postgresOnly, async t => {
  const { client, request } = await mediaFixture(t)
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('external_media_download_forbidden') })
  await client.query("INSERT INTO file_assets(id,storage_path,content_type,original_name) VALUES($1,'archive.xlsx','image/png','影像.png')", [uuid(201)])
  const collection = await request('/api/production-media-tasks?scope=test&kind=mold', owner)
  assert.equal(collection.statusCode, 200, collection.body)
  const imageUrl = `/api/production-workspace/${uuid(101)}/images/${uuid(201)}`
  assert.equal(collection.json().records[0].image, imageUrl)
  const image = await request(imageUrl, owner)
  assert.equal(image.statusCode, 200, image.body)
  assert.equal(image.body, 'private-test-archive')
  assert.equal((await request(imageUrl, other)).statusCode, 404)
  assert.equal((await request(imageUrl, 'expired')).statusCode, 401)
  assert.equal((await request(`/api/production-workspace/${uuid(100)}/images/${uuid(201)}`, owner)).statusCode, 404)
})
