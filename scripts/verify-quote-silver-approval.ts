import '../shared/load-env.js'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import { loadConfig } from '../shared/config.js'
import { createDbPool } from '../shared/db.js'
import { buildApp } from '../api/src/app.js'

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const config = loadConfig()
const client = new Client({ connectionString: process.env.DATABASE_URL })
const pool = createDbPool(process.env.DATABASE_URL, 6)
const suffix = randomUUID().slice(0, 8)
const salesUserId = randomUUID()
const quoterUserId = randomUUID()
const salesSession = `verify-silver-sales-${suffix}`
const quoterSession = `verify-silver-quoter-${suffix}`
const salesUnion = `on_verify_silver_sales_${suffix}`
const quoterUnion = `on_verify_silver_quoter_${suffix}`
const sourceId = randomUUID()
const silverPriceId = randomUUID()
const businessId = `BJ9000${suffix.toUpperCase().replace(/[^0-9A-F]/g, '0')}`
const createdQuoteIds: string[] = [sourceId]
// The verified test-workspace owner is a bound account; using it as a role holder would turn every record into test data.
const testOwnerUnionId = 'on_e9362053db85b48d80c567124032c039'
let superAdminRoleId: string | null = null
let actorId = ''
let actorSession = ''
const pausedSilverPeriods: string[] = []
let setupTransactionOpen = false

try {
  await client.connect()
  await client.query('BEGIN')
  setupTransactionOpen = true
  const owner = await client.query<{ id: string; union_id: string; has_super_admin: boolean }>(
    `SELECT u.id, u.feishu_union_id AS union_id,
            EXISTS (SELECT 1 FROM role_assignments r JOIN roles c ON c.id = r.role_id AND c.code = 'super_admin'
                    WHERE r.user_id = u.id AND r.is_active = true) AS has_super_admin
       FROM users u WHERE u.feishu_union_id IN ($1, $2) AND u.is_active = true
      ORDER BY (u.feishu_union_id = $1) DESC LIMIT 1`,
    [testOwnerUnionId, 'on_silver_verify_actor'],
  )
  // A fresh isolated database has no accounts yet; create the non-test operator instead of borrowing a bound identity.
  const actorUnion = owner.rows[0]?.union_id ?? 'on_silver_verify_actor'
  actorId = owner.rows[0]?.id ?? '11111111-1111-4111-8111-111111111111'
  if (!owner.rows[0]) {
    await client.query(`INSERT INTO users (id, feishu_union_id, name, is_active) VALUES ($1, $2, '银价验收操作人', true)`, [actorId, actorUnion])
  }
  actorSession = `verify-silver-actor-${suffix}`
  if (!owner.rows[0]?.has_super_admin) {
    const role = await client.query<{ id: string }>(`SELECT id FROM roles WHERE code = 'super_admin' LIMIT 1`)
    if (!role.rows[0]) throw new Error('missing super_admin role for the isolated check')
    superAdminRoleId = role.rows[0].id
  }
  await client.query(
    `INSERT INTO users (id, feishu_union_id, name, is_active) VALUES ($1, $2, 'silver-verify-sales', true), ($3, $4, 'silver-verify-quoter', true)`,
    [salesUserId, salesUnion, quoterUserId, quoterUnion],
  )
  await client.query(`INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = 'sales'`, [salesUserId])
  await client.query(`INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = 'quoter'`, [quoterUserId])
  if (superAdminRoleId) await client.query('INSERT INTO role_assignments (user_id, role_id) VALUES ($1, $2)', [actorId, superAdminRoleId])
  await client.query(
    `INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $2, 'silver-verify-sales', now() + interval '10 minutes'), ($3, $4, 'silver-verify-quoter', now() + interval '10 minutes'), ($5, $6, 'silver-verify-actor', now() + interval '10 minutes')`,
    [salesSession, salesUnion, quoterSession, quoterUnion, actorSession, actorUnion],
  )
  await client.query(
    `INSERT INTO silver_price_periods (id, price, effective_at, created_by, updated_by) VALUES ($1, $2, now(), $3, $3)`,
    [silverPriceId, '11.500000', salesUserId],
  )
  const openPeriods = await client.query<{ id: string }>('SELECT id FROM silver_price_periods WHERE ended_at IS NULL AND id <> $1', [silverPriceId])
  pausedSilverPeriods.push(...openPeriods.rows.map((period) => period.id))
  await client.query('UPDATE silver_price_periods SET ended_at = now() WHERE ended_at IS NULL AND id <> $1', [silverPriceId])
  const originalSilver = await client.query<{ price: string }>(
    `SELECT price::text AS price FROM silver_price_periods WHERE id <> $1 ORDER BY effective_at DESC LIMIT 1`,
    [silverPriceId],
  )
  const oldPrice = originalSilver.rows[0]?.price ?? '13.000000'
  const sourcePayload = {
    fields: {
      单据编号: businessId,
      产品描述: 'silver-approval-verify',
      材质: 'S925',
      款式: '戒指',
      客户名称: '银价验收客户',
      报价数量: '1',
      倒模重量: '10',
      银价: oldPrice,
      银价来源: 'auto',
      业务员: [{ id: salesUnion, name: 'silver-verify-sales', id_type: 'union_id' }],
      报价员: [{ id: quoterUnion, name: 'silver-verify-quoter', id_type: 'union_id' }],
    },
  }
  await client.query(
    `INSERT INTO quotes (id, status, owner_id, payload, final_amount) VALUES ($1, 'approved', $2, $3, NULL)`,
    [sourceId, actorId, sourcePayload],
  )
  await client.query('COMMIT')
  setupTransactionOpen = false

  const app = await buildApp(config, pool)
  const salesHeaders = { cookie: `${config.AUTH_SESSION_COOKIE}=${actorSession}` }
  const quoterHeaders = { cookie: `${config.AUTH_SESSION_COOKIE}=${actorSession}` }
  try {
    const copied = await app.inject({ method: 'POST', url: `/api/quotes/${sourceId}/copy`, headers: salesHeaders })
    if (copied.statusCode !== 200) throw new Error(`copy returned ${copied.statusCode}: ${copied.body}`)
    const copiedId = copied.json().quote.localId as string
    createdQuoteIds.push(copiedId)
    const copiedPricing = await app.inject({ method: 'GET', url: `/api/quotes/${copiedId}/pricing-inputs`, headers: salesHeaders })
    if (copiedPricing.statusCode !== 200) throw new Error(`pricing inputs returned ${copiedPricing.statusCode}: ${copiedPricing.body}`)
    const copySilver = copiedPricing.json().silverPrice as string
    if (Number(copySilver) !== 11.5) throw new Error(`copy inherited a stale silver price: ${copySilver}`)

    const submitted = await app.inject({
      method: 'POST', url: `/api/quotes/${copiedId}/actions`, headers: salesHeaders,
      payload: { action: 'submit_review', targetUnionId: quoterUnion },
    })
    if (submitted.statusCode !== 200) throw new Error(`submit_review returned ${submitted.statusCode}: ${submitted.body}`)
    const approved = await app.inject({ method: 'POST', url: `/api/quotes/${copiedId}/actions`, headers: quoterHeaders, payload: { action: 'approve' } })
    if (approved.statusCode !== 200) throw new Error(`approve returned ${approved.statusCode}: ${approved.body}`)

    const detailPricing = (await app.inject({ method: 'GET', url: `/api/quotes/${copiedId}/pricing-inputs`, headers: salesHeaders })).json()
    const list = await app.inject({ method: 'GET', url: '/api/quotes?pageSize=50', headers: salesHeaders })
    if (list.statusCode !== 200) throw new Error(`list returned ${list.statusCode}: ${list.body}`)
    const record = (list.json().quotes ?? []).find((item: { localId: string }) => item.localId === copiedId)
    if (!record) throw new Error(`approved copy is missing from the list (total=${list.json().total})`)
    const stored = await client.query<{ status: string; silver: string | null; source: string | null; final_amount: string | null }>(
      `SELECT status, payload #>> '{fields,银价}' AS silver, payload #>> '{fields,银价来源}' AS source, final_amount::text AS final_amount FROM quotes WHERE id = $1`,
      [copiedId],
    )
    const latestCalculation = await client.query<{ silver: string | null; result_amount: string | null }>(
      `SELECT inputs #>> '{inputs,fields,银价}' AS silver, result_amount::text AS result_amount FROM quote_calculations WHERE quote_id = $1 ORDER BY version DESC, created_at DESC LIMIT 1`,
      [copiedId],
    )
    const row = stored.rows[0]
    const calculation = latestCalculation.rows[0]
    const detailSilver = Number(detailPricing.silverPrice)
    const listSilver = Number(record.metalPrice?.silverPrice)
    const detailAmount = Number(detailPricing.calculation.result.toFixed(2))
    const listAmount = Number(String(record.purchaseCost).replace(/[^0-9.-]/g, ''))
    const failures = [
      row?.status !== 'approved' ? `status=${row?.status}` : null,
      detailSilver !== 11.5 ? `detail silver=${detailSilver}` : null,
      listSilver !== 11.5 ? `list silver=${listSilver}` : null,
      Number(row?.silver) !== 11.5 ? `stored silver=${row?.silver}` : null,
      Number(calculation?.silver) !== 11.5 ? `calculation silver=${calculation?.silver}` : null,
      Number(row?.final_amount).toFixed(2) !== detailAmount.toFixed(2) ? `stored amount=${row?.final_amount} detail=${detailAmount}` : null,
      Number(calculation?.result_amount).toFixed(2) !== detailAmount.toFixed(2) ? `calculation amount=${calculation?.result_amount} detail=${detailAmount}` : null,
      listAmount !== detailAmount ? `list amount=${listAmount} detail=${detailAmount}` : null,
    ].filter(Boolean)
    if (failures.length) throw new Error(`silver price mismatch after approval: ${failures.join('; ')}`)
    console.info(JSON.stringify({ ok: true, copiedId, silver: detailSilver, detailAmount, listAmount, storedAmount: row?.final_amount, calculationAmount: calculation?.result_amount }))

    // A quote that still carries an older frozen price when it reaches approval must be corrected to the live price.
    const staleId = randomUUID()
    createdQuoteIds.push(staleId)
    const staleBusinessId = `${businessId}S`
    const stalePayload = {
      fields: {
        单据编号: staleBusinessId, 产品描述: 'silver-stale-verify', 材质: 'S925', 款式: '戒指',
        客户名称: '银价验收客户', 报价数量: '1', 倒模重量: '10', 银价: '13.000000', 银价来源: 'auto',
        业务员: [{ id: actorUnion, name: '银价验收操作人', id_type: 'union_id' }],
        报价员: [{ id: actorUnion, name: '银价验收操作人', id_type: 'union_id' }],
      },
    }
    await client.query(
      `INSERT INTO quotes (id, status, owner_id, payload, final_amount) VALUES ($1, 'quote_review', $2, $3, NULL)`,
      [staleId, actorId, stalePayload],
    )
    const approvedStale = await app.inject({ method: 'POST', url: `/api/quotes/${staleId}/actions`, headers: quoterHeaders, payload: { action: 'approve' } })
    if (approvedStale.statusCode !== 200) throw new Error(`stale approve returned ${approvedStale.statusCode}: ${approvedStale.body}`)
    const staleDetail = (await app.inject({ method: 'GET', url: `/api/quotes/${staleId}/pricing-inputs`, headers: salesHeaders })).json()
    const staleStored = await client.query<{ silver: string | null; amount: string | null }>(
      `SELECT payload #>> '{fields,银价}' AS silver, final_amount::text AS amount FROM quotes WHERE id = $1`, [staleId],
    )
    const staleCalculation = await client.query<{ silver: string | null; amount: string | null }>(
      `SELECT inputs #>> '{inputs,fields,银价}' AS silver, result_amount::text AS amount FROM quote_calculations WHERE quote_id = $1 ORDER BY version DESC, created_at DESC LIMIT 1`, [staleId],
    )
    const staleAmount = Number(staleDetail.calculation.result.toFixed(2))
    const staleFailures = [
      Number(staleDetail.silverPrice) !== 11.5 ? `detail silver=${staleDetail.silverPrice}` : null,
      Number(staleStored.rows[0]?.silver) !== 11.5 ? `stored silver=${staleStored.rows[0]?.silver}` : null,
      Number(staleCalculation.rows[0]?.silver) !== 11.5 ? `calculation silver=${staleCalculation.rows[0]?.silver}` : null,
      Number(staleStored.rows[0]?.amount).toFixed(2) !== staleAmount.toFixed(2) ? `stored amount=${staleStored.rows[0]?.amount} detail=${staleAmount}` : null,
      Number(staleCalculation.rows[0]?.amount).toFixed(2) !== staleAmount.toFixed(2) ? `calculation amount=${staleCalculation.rows[0]?.amount} detail=${staleAmount}` : null,
    ].filter(Boolean)
    if (staleFailures.length) throw new Error(`stale silver price not corrected on approval: ${staleFailures.join('; ')}`)
    console.info(JSON.stringify({ ok: true, staleId, silver: 11.5, amount: staleAmount }))
  } finally {
    await app.close()
  }
} finally {
  if (setupTransactionOpen) await client.query('ROLLBACK').catch(() => undefined)
  for (const quoteId of createdQuoteIds) {
    await client.query(`DELETE FROM notifications WHERE entity_id = $1`, [quoteId]).catch(() => undefined)
    await client.query(`DELETE FROM jobs WHERE payload->>'quoteId' = $1`, [quoteId]).catch(() => undefined)
    await client.query(`DELETE FROM outbox_messages WHERE aggregate_id = $1`, [quoteId]).catch(() => undefined)
    await client.query('DELETE FROM feishu_record_links WHERE entity_id = $1', [quoteId]).catch(() => undefined)
    await client.query('DELETE FROM quote_save_records WHERE quote_id = $1', [quoteId]).catch(() => undefined)
    await client.query('DELETE FROM audit_logs WHERE entity_id = $1', [quoteId]).catch(() => undefined)
    await client.query('DELETE FROM quote_calculations WHERE quote_id = $1', [quoteId]).catch(() => undefined)
    await client.query('DELETE FROM quote_snapshots WHERE quote_id = $1', [quoteId]).catch(() => undefined)
    await client.query('DELETE FROM quote_detail_sets WHERE quote_id = $1', [quoteId]).catch(() => undefined)
    await client.query('DELETE FROM quote_reference_selections WHERE quote_id = $1', [quoteId]).catch(() => undefined)
    await client.query('DELETE FROM quote_copy_requests WHERE source_quote_id = $1 OR copied_quote_id = $1', [quoteId]).catch(() => undefined)
    await client.query('DELETE FROM quote_quoter_access WHERE quote_id = $1', [quoteId]).catch(() => undefined)
    await client.query('DELETE FROM quotes WHERE id = $1', [quoteId]).catch(() => undefined)
  }
  await client.query('DELETE FROM silver_price_periods WHERE id = $1', [silverPriceId]).catch(() => undefined)
  for (const periodId of pausedSilverPeriods) {
    await client.query('UPDATE silver_price_periods SET ended_at = NULL WHERE id = $1', [periodId]).catch(() => undefined)
  }
  await client.query('DELETE FROM auth_sessions WHERE id = ANY($1)', [[salesSession, quoterSession, actorSession]]).catch(() => undefined)
  // The verified account predates this run; only remove the probe users and their own sessions.
  await client.query('DELETE FROM role_assignments WHERE user_id = ANY($1)', [[salesUserId, quoterUserId]]).catch(() => undefined)
  if (superAdminRoleId) {
    await client.query('DELETE FROM role_assignments WHERE user_id = $1 AND role_id = $2', [actorId, superAdminRoleId]).catch(() => undefined)
  }
  // The verified account predates this run and must survive it.
  await client.query('DELETE FROM users WHERE id = ANY($1)', [[salesUserId, quoterUserId]]).catch(() => undefined)
  await client.end().catch(() => undefined)
  await pool.end().catch(() => undefined)
}
