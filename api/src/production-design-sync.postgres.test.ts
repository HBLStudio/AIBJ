import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from 'pg'
import { productionBusinessSkuSql, productionFollowerSkuSql, productionBusinessRequirementsSql, productionFollowerRequirementsSql } from './production-order-list-query.js'

test('readonly PostgreSQL keeps explicit synchronized empty and zero sources instead of restoring legacy values', {
  skip: !process.env.TEST_DATABASE_URL,
}, async () => {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL })
  await client.connect()
  try {
    await client.query('BEGIN READ ONLY')
    for (const value of ['', '0', '新资料\n第二行']) {
      const payload = { designSourceSync: true, sku: value, followerSku: value,
        productionRequirements: value, followerRequirements: value,
        fields: { 'SKU(业务提供)': '旧业务', 'SKU(跟单提供)': '旧跟单', '生产要求(业务填写)': '旧要求', '生产要求（跟单填写）': '旧跟单要求' } }
      const result = await client.query(`SELECT ${productionBusinessSkuSql} AS business_sku,
        ${productionFollowerSkuSql} AS follower_sku, ${productionBusinessRequirementsSql} AS business_requirements,
        ${productionFollowerRequirementsSql} AS follower_requirements
        FROM (SELECT $1::jsonb AS payload, '旧单号'::text AS sku) po
        CROSS JOIN (SELECT '{"fields":{"SKU":"旧报价","产品描述":"旧报价要求"}}'::jsonb AS payload) q`, [JSON.stringify(payload)])
      assert.deepEqual(result.rows[0], { business_sku: value, follower_sku: value, business_requirements: value, follower_requirements: value })
    }
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    await client.end()
  }
})
