import '../shared/load-env.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { Client, type Pool } from 'pg'
import { DATA_WORKSPACE_TABLE_NAMES } from '../shared/reference-config.js'
import { getDataTablePermissions } from '../api/src/data-table-permissions.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')
const client = new Client({ connectionString: process.env.DATABASE_URL })
const schema = `aibj_permission_probe_${randomUUID().replaceAll('-', '')}`
const migration = '107_data_table_permissions.sql'
try {
  await client.connect()
  // Only read actual identities; all migration/probe writes live in a rolled-back schema.
  const actual = await client.query<{ name: string; count: number }>(
    `SELECT name, count(*)::int AS count FROM users
     WHERE is_active = true AND feishu_union_id IS NOT NULL AND name = ANY($1::text[]) GROUP BY name`,
    [['黄彬琳', '王沈翔']],
  )
  const actualManagerMatches = Object.fromEntries(['黄彬琳', '王沈翔'].map((name) => [name, actual.rows.find((row) => row.name === name)?.count ?? 0]))
  await client.query('BEGIN')
  await client.query(`CREATE SCHEMA "${schema}"`)
  await client.query(`SET LOCAL search_path TO "${schema}", public`)
  const names = (await readdir('db/migrations')).filter((name) => name.endsWith('.sql') && name < migration).sort()
  for (const name of names) await client.query(await readFile(`db/migrations/${name}`, 'utf8'))
  const people = [
    ['manager-h', '黄彬琳', 'super_admin', true], ['manager-w', '王沈翔', 'quoter', true],
    ['quoter', '普通报价员', 'quoter', true], ['admin', '其他超管', 'super_admin', true],
    ['sales', '业务员', 'sales', true], ['rate-editor', '原汇率维护人', 'sales', true],
    ['inactive', '离职报价员', 'quoter', false],
  ] as const
  for (const [unionId, name, role, active] of people) {
    const user = await client.query<{ id: string }>('INSERT INTO users (feishu_union_id, name, is_active) VALUES ($1, $2, $3) RETURNING id', [unionId, name, active])
    await client.query('INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2', [user.rows[0]!.id, role])
  }
  await client.query("INSERT INTO currency_exchange_rate_managers (union_id) VALUES ('rate-editor')")
  await client.query(await readFile(`db/migrations/${migration}`, 'utf8'))
  const pool = client as unknown as Pick<Pool, 'query'>
  for (const unionId of ['manager-h', 'manager-w']) {
    const access = await getDataTablePermissions(pool, { unionId })
    assert.equal([...access.values()].every((p) => p.canRead && p.canManage && !p.canEdit), true)
  }
  const quoter = await getDataTablePermissions(pool, { unionId: 'quoter' })
  assert.equal([...quoter.values()].every((p) => p.canRead && !p.canManage), true)
  assert.equal([...quoter].filter(([, p]) => p.canEdit).length, DATA_WORKSPACE_TABLE_NAMES.length - 1)
  assert.equal(quoter.get('汇率维护')!.canEdit, false)
  const admin = await getDataTablePermissions(pool, { unionId: 'admin' })
  assert.equal([...admin.values()].every((p) => p.canRead && p.canEdit && !p.canManage), true)
  const rates = await getDataTablePermissions(pool, { unionId: 'rate-editor' })
  assert.equal([...rates.values()].filter((p) => p.canRead).length, 1)
  assert.equal(rates.get('汇率维护')!.canEdit, true)
  for (const unionId of ['sales', 'inactive']) assert.equal([...(await getDataTablePermissions(pool, { unionId })).values()].some((p) => p.canRead), false)
  // A direct grant needs no role, editor implies reading, and an inactive account cannot use retained grants.
  await client.query("INSERT INTO data_table_grants (category, union_id, permission) VALUES ('石头表', 'sales', 'edit'), ('石头表', 'manager-h', 'edit'), ('石头表', 'inactive', 'edit')")
  assert.deepEqual((await getDataTablePermissions(pool, { unionId: 'sales' })).get('石头表'), { canRead: true, canEdit: true, canManage: false })
  assert.equal((await getDataTablePermissions(pool, { unionId: 'manager-h' })).get('石头表')!.canEdit, true)
  assert.equal((await getDataTablePermissions(pool, { unionId: 'inactive' })).get('石头表')!.canRead, false)
  await client.query('ROLLBACK')
  console.info(JSON.stringify({ ok: true, previousMigrations: names.length, migration, actualManagerMatches, probeRolledBack: true }))
} finally {
  await client.query('ROLLBACK').catch(() => undefined)
  await client.end()
}
