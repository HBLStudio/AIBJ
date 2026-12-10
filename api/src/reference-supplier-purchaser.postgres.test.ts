import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { Client, Pool } from 'pg'
import { listReferenceDataRecords } from './reference-data.js'

const connectionString = process.env.TEST_DATABASE_URL
  ?? (process.env.AIBJ_TEST_MODE === '1' && process.env.NODE_ENV === 'test' ? process.env.DATABASE_URL : undefined)

test('supplier roster filters, options, search, and sort resolve purchaser union_id to Chinese user names',
  { skip: !connectionString }, async (t) => {
    assert.equal(process.env.AIBJ_TEST_MODE, '1')
    assert.equal(process.env.NODE_ENV, 'test')
    const url = new URL(connectionString!)
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && (
      /test/i.test(decodeURIComponent(url.pathname)) || /^\/aibj_ci_[0-9a-f]{16}$/.test(url.pathname)
    ), 'only isolated test database is eligible')

    const schema = 'supplier_purchaser_filter_' + randomUUID().replaceAll('-', '')
    const admin = new Client({ connectionString: url.href })
    await admin.connect()
    await admin.query(`CREATE SCHEMA ${schema}`)
    url.searchParams.set('options', '-c search_path=' + schema + ',public,pg_catalog')
    const pool = new Pool({ connectionString: url.href, max: 6, statement_timeout: 15_000, application_name: schema })
    t.after(async () => {
      try {
        await pool.end()
      } finally {
        try { await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`) }
        finally { await admin.end() }
      }
    })
    const migrations = (await fs.readdir('db/migrations')).filter((file) => file.endsWith('.sql')).sort()
    for (const file of migrations) {
      const sql = await fs.readFile(path.join('db/migrations', file), 'utf8')
      if (/\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/i.test(sql)) {
        for (const stmt of sql.split(';').map((s) => s.trim()).filter((s) => (s && !s.startsWith('--')) || /CREATE\s+/i.test(s))) {
          await pool.query(stmt)
        }
      } else {
        await pool.query(sql)
      }
    }

    await pool.query(
      `INSERT INTO users (name, feishu_union_id, is_active)
       VALUES ('邝春丽', 'on_kuang_test', true), ('刘付玉霞', 'on_liufu_test', true)`,
    )
    const rows = [
      { id: randomUUID(), bid: '100', name: '广州市德仁饰品有限公司', fields: { 供应商名称: '广州市德仁饰品有限公司', 采购员: 'on_kuang_test', 货期: '20' } },
      { id: randomUUID(), bid: '101', name: '义乌市欧菲包装制品有限公司', fields: { 供应商名称: '义乌市欧菲包装制品有限公司', 采购员: [{ id: 'on_kuang_test', name: '邝春丽' }], 货期: '20' } },
      { id: randomUUID(), bid: '102', name: '海丰县珠宝饰品厂', fields: { 供应商名称: '海丰县珠宝饰品厂', 采购员: 'on_liufu_test', 货期: '15' } },
      { id: randomUUID(), bid: '103', name: '无采购员供应商', fields: { 供应商名称: '无采购员供应商', 采购员: '', 货期: '20' } },
    ]
    for (const r of rows) {
      await pool.query(
        `INSERT INTO reference_records (id, category, business_id, payload, sync_status)
         VALUES ($1, '供应商花名册', $2, $3, 'synced')`,
        [r.id, r.bid, JSON.stringify({ fields: r.fields })],
      )
    }
    const namesOf = (result: Awaited<ReturnType<typeof listReferenceDataRecords>>) =>
      result.records.map((r) => r.values.供应商名称)

    // 1. Exact filter by Chinese name
    const eqKuang = await listReferenceDataRecords(pool, '供应商花名册', {
      columnFilters: [{ field: '采购员', operator: 'equals', values: ['邝春丽'] }],
    })
    assert.deepEqual(namesOf(eqKuang), ['广州市德仁饰品有限公司', '义乌市欧菲包装制品有限公司'])
    const purchaserMeta = eqKuang.filterFields.find((f) => f.label === '采购员')
    assert.equal(purchaserMeta?.type, 'select')
    assert.deepEqual(purchaserMeta?.options, ['刘付玉霞', '邝春丽'])

    // 2. Exact filter still compatible with union_id
    const eqUnion = await listReferenceDataRecords(pool, '供应商花名册', {
      columnFilters: [{ field: '采购员', operator: 'equals', values: ['on_kuang_test'] }],
    })
    assert.deepEqual(namesOf(eqUnion), ['广州市德仁饰品有限公司', '义乌市欧菲包装制品有限公司'])

    // 3. Contains / notEquals / empty / not_empty
    const contains = await listReferenceDataRecords(pool, '供应商花名册', {
      columnFilters: [{ field: '采购员', operator: 'contains', values: ['玉霞'] }],
    })
    assert.deepEqual(namesOf(contains), ['海丰县珠宝饰品厂'])

    const notEq = await listReferenceDataRecords(pool, '供应商花名册', {
      columnFilters: [{ field: '采购员', operator: 'notEquals', values: ['邝春丽'] }],
    })
    assert.deepEqual(namesOf(notEq), ['海丰县珠宝饰品厂', '无采购员供应商'])

    const onlyEmpty = await listReferenceDataRecords(pool, '供应商花名册', {
      columnFilters: [{ field: '采购员', empty: 'empty' }],
    })
    assert.deepEqual(namesOf(onlyEmpty), ['无采购员供应商'])

    const nonEmpty = await listReferenceDataRecords(pool, '供应商花名册', {
      columnFilters: [{ field: '采购员', empty: 'not_empty' }],
    })
    assert.deepEqual(namesOf(nonEmpty), ['广州市德仁饰品有限公司', '义乌市欧菲包装制品有限公司', '海丰县珠宝饰品厂'])

    // 4. Global search and scoped search by Chinese purchaser name
    const globalSearch = await listReferenceDataRecords(pool, '供应商花名册', { search: '邝春丽' })
    assert.deepEqual(namesOf(globalSearch), ['广州市德仁饰品有限公司', '义乌市欧菲包装制品有限公司'])

    const scopedSearch = await listReferenceDataRecords(pool, '供应商花名册', { search: '邝春丽', searchScope: '采购员' })
    assert.deepEqual(namesOf(scopedSearch), ['广州市德仁饰品有限公司', '义乌市欧菲包装制品有限公司'])

    const fieldContains = await listReferenceDataRecords(pool, '供应商花名册', { filterField: '采购员', filterValue: '春丽' })
    assert.deepEqual(namesOf(fieldContains), ['广州市德仁饰品有限公司', '义乌市欧菲包装制品有限公司'])

    // 5. Sort by purchaser name (empty last)
    const sorted = await listReferenceDataRecords(pool, '供应商花名册', { sortField: '采购员', sortDirection: 'asc' })
    assert.equal(namesOf(sorted)[sorted.records.length - 1], '无采购员供应商')
  })
