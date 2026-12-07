import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import pg from 'pg'
import { loadConfig } from '../shared/config.js'
import { insertContractSaveRecord } from '../api/src/contract-save-records.js'
import {
  enqueueSupplierCollaborationEvent,
  loadCollaborationContractData,
} from '../api/src/supplier-collaboration-outbox.js'
import { listCollaborationImageApprovals } from '../api/src/supplier-collaboration-versioned-images.js'
import { issueImageReviewInput } from '../api/src/contract-issue-images.js'
import { COLLABORATION_ACTIVE_CONTRACT_STATUSES, isCollaborationActiveContractStatus } from '../shared/collaboration-contract-status.js'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const env = dotenv.parse(fs.readFileSync(path.join(repoRoot, '.env')))
const config = loadConfig(env)
const args = process.argv.slice(2)
const apply = args.includes('--apply')
const retryPending = args.includes('--retry-pending')
const limitArg = args.find((arg) => arg.startsWith('--limit='))
const limit = limitArg ? Number(limitArg.slice('--limit='.length)) : 10
const contractArg = args.find((arg) => arg.startsWith('--contract='))
const onlyContract = contractArg ? contractArg.slice('--contract='.length).trim() : null
const actorArg = args.find((arg) => arg.startsWith('--actor='))
const actorName = actorArg ? actorArg.slice('--actor='.length).trim() : '黄彬琳'
const reasonArg = args.find((arg) => arg.startsWith('--reason='))
const reason = reasonArg ? reasonArg.slice('--reason='.length).trim() : '按用户指示补齐首发图片外发核准并补推'

if (!Number.isInteger(limit) || limit < 1 || limit > 500) {
  throw new Error('--limit 必须是 1 到 500 之间的整数')
}
if (config.SUPPLIER_COLLABORATION_SNAPSHOT_V2 !== 'true') {
  throw new Error('当前配置未启用图片分版，停止补推')
}
if (config.SUPPLIER_COLLABORATION_ENV !== '正式') {
  throw new Error('当前不是正式协同环境，停止补推')
}

const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  connectionTimeoutMillis: 8_000,
  statement_timeout: 60_000,
})

type Candidate = {
  contract_id: string
  sync_seq: string
  event_type: string
}

async function findActor() {
  const { rows } = await pool.query<{ id: string; name: string }>(
    `SELECT u.id, u.name
       FROM users u
       JOIN role_assignments ra ON ra.user_id = u.id
       JOIN roles r ON r.id = ra.role_id AND r.code = 'super_admin'
      WHERE u.is_active AND u.name = $1
      ORDER BY u.id
      LIMIT 1`,
    [actorName],
  )
  if (!rows[0]) throw new Error(`未找到有效超级管理员：${actorName}`)
  return rows[0]
}

async function loadCandidates() {
  const { rows } = await pool.query<Candidate>(
    `WITH latest AS (
       SELECT DISTINCT ON (contract_id) contract_id, sync_seq, event_type, payload
         FROM supplier_collaboration_outbox
        WHERE data_scope = '正式业务'
        ORDER BY contract_id, sync_seq DESC
     )
     SELECT latest.contract_id::text, latest.sync_seq::text, latest.event_type
       FROM latest
       JOIN supplier_contracts c ON c.id = latest.contract_id
      WHERE c.deleted_at IS NULL
        AND c.status = ANY($4::text[])
        AND jsonb_array_length(latest.payload #> '{合同快照,附件清单}') = 0
        AND (
          latest.payload #>> '{合同快照,图片栏状态,产品图}' = '待补'
          OR latest.payload #>> '{合同快照,图片栏状态,最终确认图片}' = '待补'
        )
        AND ($1::boolean OR latest.event_type <> '历史补推')
        AND ($2::text IS NULL OR latest.contract_id = $2::uuid)
      ORDER BY latest.contract_id
      LIMIT $3`,
    [retryPending, onlyContract, limit, [...COLLABORATION_ACTIVE_CONTRACT_STATUSES]],
  )
  return rows
}

async function backfillOne(candidate: Candidate, actor: { id: string; name: string }) {
  const client = await pool.connect()
  let committed = false
  try {
    await client.query('BEGIN')
    const locked = await client.query<{ last_sync_seq: string }>(
      'SELECT last_sync_seq FROM supplier_contract_sync_state WHERE contract_id = $1 FOR UPDATE',
      [candidate.contract_id],
    )
    if (!locked.rows[0]) throw new Error('同步状态不存在')
    if (Number(locked.rows[0].last_sync_seq) !== Number(candidate.sync_seq)) {
      throw new Error(`同步序号已变化：候选 ${candidate.sync_seq}，当前 ${locked.rows[0].last_sync_seq}`)
    }
    const loaded = await loadCollaborationContractData(client, candidate.contract_id, true)
    if (!loaded) throw new Error('合同数据不存在')
    if (loaded.row.deleted_at || !isCollaborationActiveContractStatus(loaded.row.contract_status)) {
      throw new Error('合同状态不允许补推')
    }
    if (loaded.row.test_record_owner_union_id) throw new Error('不是正式业务合同')
    if (!loaded.row.supplier_code || !loaded.row.purchaser_union_id) {
      throw new Error('供应商唯一编号或采购员身份缺失')
    }
    if (!loaded.syncState) throw new Error('协同同步状态不存在')
    const roster = await client.query<{ purchaser: string }>(
      `SELECT u.feishu_union_id AS purchaser
         FROM reference_records r
         JOIN users u ON u.feishu_union_id = BTRIM(COALESCE(r.payload #>> '{fields,采购员,0}', r.payload #>> '{fields,采购员}'))
                     AND u.is_active
        WHERE r.supplier_code = $1
          AND r.category = '供应商花名册'
          AND r.deleted_at IS NULL
        LIMIT 1`,
      [loaded.row.supplier_code],
    )
    if (roster.rows[0]?.purchaser !== loaded.row.purchaser_union_id) {
      throw new Error('供应商名册采购员与合同采购员不一致')
    }
    const candidates = await listCollaborationImageApprovals(client as unknown as pg.Pool, config, issueImageReviewInput(loaded))
    const images = candidates.filter((item) => item.category === '产品' || item.category === '最终确认')
    if (images.some((item) => !item.sourceDigest)) throw new Error('存在不可读的原图')
    const approvals = images
      .filter((item) => Boolean(item.sourceDigest))
      .map((item) => ({ attachmentId: item.attachmentId, sourceDigest: item.sourceDigest as string }))
    if (!approvals.length) throw new Error('没有可外发的图片')
    const result = await enqueueSupplierCollaborationEvent(client, {
      contractId: candidate.contract_id,
      env: '正式',
      eventType: '历史补推',
      config,
      actorId: actor.id,
      imageApprovals: approvals,
    })
    if (!result || result.skipped) throw new Error('未生成新版协同事件')
    const afterPictures = result.payload.合同快照.图片栏状态
    const previous = await client.query<{ pictures: unknown }>(
      `SELECT payload #> '{合同快照,图片栏状态}' AS pictures
         FROM supplier_collaboration_outbox
        WHERE contract_id = $1 AND sync_seq = $2`,
      [candidate.contract_id, candidate.sync_seq],
    )
    await insertContractSaveRecord(client, {
      contractId: candidate.contract_id,
      actorId: actor.id,
      action: 'contract.collaboration.backfill',
      beforeValue: {
        同步序号: Number(candidate.sync_seq),
        图片栏状态: previous.rows[0]?.pictures ?? null,
      },
      afterValue: {
        同步序号: result.syncSeq,
        图片栏状态: afterPictures,
        图片数量: approvals.length,
        补推依据: reason,
      },
    })
    await client.query(
      `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
       VALUES ($1, 'super_admin', 'contract.collaboration.backfill', 'supplier_contract', $2, $3, $4, 'system')`,
      [
        actor.id,
        candidate.contract_id,
        { 同步序号: Number(candidate.sync_seq), 图片数量: 0 },
        { 同步序号: result.syncSeq, 图片栏状态: afterPictures, 图片数量: approvals.length, 补推依据: reason },
      ],
    )
    await client.query('COMMIT')
    committed = true
    return {
      contractId: candidate.contract_id,
      previousSeq: Number(candidate.sync_seq),
      newSeq: result.syncSeq,
      images: approvals.length,
      pictures: afterPictures,
    }
  } finally {
    if (!committed) await client.query('ROLLBACK').catch(() => undefined)
    client.release()
  }
}

async function main() {
  const actor = await findActor()
  const candidates = await loadCandidates()
  console.log(JSON.stringify({
    mode: apply ? 'apply' : 'dry-run',
    actor: actor.name,
    reason,
    candidates: candidates.length,
    contracts: candidates.map((item) => ({ contractId: item.contract_id, syncSeq: Number(item.sync_seq), lastEvent: item.event_type })),
  }, null, 2))
  if (!apply) {
    console.log('未写入。确认清单后加 --apply 实际补推。')
    return
  }
  const succeeded: unknown[] = []
  const failed: Array<{ contractId: string; error: string }> = []
  for (const candidate of candidates) {
    try {
      succeeded.push(await backfillOne(candidate, actor))
      console.log(`已补推 ${candidate.contract_id}`)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      failed.push({ contractId: candidate.contract_id, error: message })
      console.error(`跳过 ${candidate.contract_id}：${message}`)
    }
  }
  console.log(JSON.stringify({ succeeded: succeeded.length, failed: failed.length, failures: failed, results: succeeded }, null, 2))
}

try {
  await main()
} finally {
  await pool.end()
}
