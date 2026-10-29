import '../shared/load-env.js'
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { Pool, type PoolClient } from 'pg'
import { loadConfig } from '../shared/config.js'
import { parseJsonObject } from '../shared/json.js'
import {
  LEGACY_QUOTE_DETAILS_COMMENT_SOURCE_KEY,
  LEGACY_QUOTE_SOURCE_BASE_TOKEN,
  LEGACY_QUOTE_SOURCE_TABLE_ID,
  formatLegacyQuoteDetailsComment,
  legacyQuotePayloadFields,
  parseLegacyCreatedDate,
  planLegacyQuoteImport,
  type LegacyImportReady,
  type LegacyLocalUser,
  type LegacyMappedQuote,
} from '../shared/legacy-quote-import.js'
import { loadLegacyReviewData, loadSourceRecords } from './legacy-quote-source.js'
import { MAX_IMAGE_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_TOTAL_BYTES } from '../shared/upload-limits.js'
import { pushLocalQuoteToFeishu } from '../api/src/quote-store.js'
import { updateQuoteRecord, type BaseImage } from '../api/src/feishu-base.js'
import { parseQuotePayload } from '../api/src/quote-payload.js'
import {
  legacyImportAuditAfterValue,
  loadLegacyImportActor,
  upsertLegacyImportAudit,
  type LegacyImportActor,
} from '../api/src/legacy-import-audit.js'

const execFileAsync = promisify(execFile)
const usage = 'usage: npm.cmd run db:import-legacy-quotes -- (--created-date 20260909 | --all-remaining) [--from-file tmp/legacy-quotes-20260909.json] [--repair-existing] [--apply]'
const IMAGE_DIR = 'tmp/legacy-quote-images'

function optionValue(args: string[], option: string) {
  const indexes = args.flatMap((argument, index) => argument === option ? [index] : [])
  if (indexes.length > 1) throw new Error(`${option}_repeated; ${usage}`)
  const index = indexes[0] ?? -1
  if (index === -1) return undefined
  const value = args[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`${option}_value_required; ${usage}`)
  return value
}

function mimeFromName(name: string) {
  const lower = name.toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.gif')) return 'image/gif'
  if (lower.endsWith('.bmp')) return 'image/bmp'
  return 'image/jpeg'
}

async function runCli(args: string[], timeout = 120_000) {
  const cwd = await realpath(process.cwd())
  const { stdout } = await execFileAsync('lark-cli.cmd', args, {
    cwd,
    shell: true,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
    timeout,
    encoding: 'utf8',
  })
  return stdout
}

async function loadLocalUsers(pool: Pool): Promise<LegacyLocalUser[]> {
  const result = await pool.query<LegacyLocalUser>(
    `SELECT u.id, u.name, u.feishu_union_id AS "unionId", u.is_active AS "isActive",
            u.default_quoter_union_id AS "defaultQuoterUnionId", dq.name AS "defaultQuoterName"
       FROM users u
       LEFT JOIN users dq ON dq.feishu_union_id = u.default_quoter_union_id`,
  )
  return result.rows
}

async function downloadLegacyImages(mapped: LegacyMappedQuote): Promise<BaseImage[]> {
  if (mapped.images.length === 0) throw new Error('legacy_images_required')
  const dir = path.posix.join(IMAGE_DIR, mapped.legacyRecordId)
  await mkdir(dir, { recursive: true })
  const stdout = await runCli([
    'base', '+record-download-attachment',
    '--base-token', LEGACY_QUOTE_SOURCE_BASE_TOKEN,
    '--table-id', LEGACY_QUOTE_SOURCE_TABLE_ID,
    '--record-id', mapped.legacyRecordId,
    ...mapped.images.flatMap((image) => ['--file-token', image.fileToken]),
    '--output', dir,
    '--overwrite',
    '--format', 'json',
    '--as', 'user',
  ])
  const parsed = parseJsonObject(stdout)
  const data = parseJsonObject(parsed?.data)
  const downloaded = Array.isArray(data?.downloaded) ? data.downloaded : []
  const images: BaseImage[] = []
  let totalBytes = 0
  for (const image of mapped.images) {
    const item = downloaded.flatMap((entry) => {
      const record = parseJsonObject(entry)
      return record && record.file_token === image.fileToken ? [record] : []
    })[0]
    const savedPath = typeof item?.saved_path === 'string' ? item.saved_path : ''
    if (!savedPath) throw new Error(`legacy_image_missing:${image.fileToken}`)
    const buffer = await readFile(savedPath)
    if (buffer.byteLength > MAX_IMAGE_UPLOAD_BYTES) throw new Error('image_too_large')
    totalBytes += buffer.byteLength
    images.push({
      filename: image.name,
      mimetype: typeof item.content_type === 'string' && item.content_type.startsWith('image/')
        ? item.content_type
        : mimeFromName(image.name),
      buffer,
    })
  }
  if (totalBytes > MAX_IMAGE_UPLOAD_TOTAL_BYTES) throw new Error('image_total_too_large')
  return images
}

async function upsertLegacyDetailsComment(
  client: Pool,
  input: {
    quoteId: string
    authorUnionId: string
    authorName: string
    body: string
    createdAt: string | Date | null
  },
) {
  if (!input.body) return
  await client.query(
    `INSERT INTO quote_comments (id, quote_id, author_union_id, author_name, body, comment_type, source_key, created_at)
     VALUES ($1, $2, $3, $4, $5, 'private', $6, COALESCE($7::timestamptz, now()))
     ON CONFLICT (quote_id, source_key)
     WHERE source_key IS NOT NULL AND visible_to_union_id IS NULL DO UPDATE SET
       body = EXCLUDED.body,
       author_union_id = EXCLUDED.author_union_id,
       author_name = EXCLUDED.author_name`,
    [
      crypto.randomUUID(),
      input.quoteId,
      input.authorUnionId,
      input.authorName,
      input.body,
      LEGACY_QUOTE_DETAILS_COMMENT_SOURCE_KEY,
      input.createdAt,
    ],
  )
}

async function writeLegacyImportAudit(
  client: Pool | PoolClient,
  actor: LegacyImportActor,
  item: LegacyImportReady,
  quoteId: string,
  createdAt: Date | string | null,
) {
  await upsertLegacyImportAudit(client, {
    quoteId,
    actorId: actor.id,
    createdAt,
    afterValue: legacyImportAuditAfterValue({
      legacyRecordId: item.mapped.legacyRecordId,
      importerName: actor.name,
      legacyBusinessId: item.mapped.legacyBusinessId,
      salesperson: item.match.user.name,
      quoter: item.match.quoter.name,
    }),
  })
}

async function repairExistingQuote(
  pool: Pool,
  config: ReturnType<typeof loadConfig>,
  actor: LegacyImportActor,
  item: LegacyImportReady,
  existing: { id: string; feishu_record_id: string | null; created_at: Date | string | null },
) {
  const current = await pool.query<{ payload: unknown }>(
    'SELECT payload FROM quotes WHERE id = $1 AND deleted_at IS NULL',
    [existing.id],
  )
  const payload = parseQuotePayload(current.rows[0]?.payload)
  const fields = {
    ...payload.fields,
    材质: item.mapped.material,
    款式: item.mapped.style,
    SKU: '',
    旧报价明细: item.mapped.legacyDetails,
  }
  const nextPayload = { ...payload, fields }
  await pool.query(
    `UPDATE quotes
        SET payload = $2::jsonb, updated_at = now()
      WHERE id = $1 AND deleted_at IS NULL`,
    [existing.id, nextPayload],
  )
  await upsertLegacyDetailsComment(pool, {
    quoteId: existing.id,
    authorUnionId: item.match.quoter.unionId,
    authorName: item.match.quoter.name,
    body: formatLegacyQuoteDetailsComment(item.mapped.legacyDetails),
    createdAt: existing.created_at ?? item.mapped.createdAt,
  })
  await writeLegacyImportAudit(pool, actor, item, existing.id, existing.created_at ?? item.mapped.createdAt)
  if (!existing.feishu_record_id) return { quoteId: existing.id, feishuRecordId: null }
  await updateQuoteRecord(config, existing.feishu_record_id, {
    材质: item.mapped.material,
    款式: item.mapped.style,
    旧报价明细: item.mapped.legacyDetails,
  })
  return { quoteId: existing.id, feishuRecordId: existing.feishu_record_id }
}

async function findExisting(pool: Pool, legacyRecordId: string) {
  const result = await pool.query<{ id: string; feishu_record_id: string | null; created_at: Date }>(
    `SELECT id, feishu_record_id, created_at FROM quotes
      WHERE deleted_at IS NULL AND payload #>> '{fields,旧系统ID}' = $1
      ORDER BY created_at ASC
      LIMIT 1`,
    [legacyRecordId],
  )
  return result.rows[0] ?? null
}

async function insertLocalQuote(pool: Pool, dataDir: string, actor: LegacyImportActor, item: LegacyImportReady, images: BaseImage[]) {
  const quoteId = crypto.randomUUID()
  const payloadFields = legacyQuotePayloadFields({
    quoteId,
    mapped: item.mapped,
    salesperson: { unionId: item.match.user.unionId, name: item.match.user.name },
    quoter: item.match.quoter,
  })
  const client = await pool.connect()
  const writtenFiles: string[] = []
  try {
    await client.query('BEGIN')
    const imageMeta: Array<Record<string, unknown>> = []
    for (const image of images) {
      const assetId = crypto.randomUUID()
      const sha256 = crypto.createHash('sha256').update(image.buffer).digest('hex')
      const safeName = (image.filename || 'image.bin').replace(/[^\w.-]+/g, '_')
      const storagePath = path.posix.join('quote-assets', quoteId, `${assetId}-${safeName}`)
      const absolutePath = path.resolve(dataDir, storagePath)
      await mkdir(path.dirname(absolutePath), { recursive: true })
      await writeFile(absolutePath, image.buffer)
      writtenFiles.push(absolutePath)
      await client.query(
        `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
         VALUES ($1, $2, $3, $4, $5, $6, 'quote')`,
        [assetId, storagePath, image.filename || safeName, image.mimetype, image.buffer.byteLength, sha256],
      )
      imageMeta.push({ asset_id: assetId, name: image.filename || safeName, content_type: image.mimetype })
    }
    const payload = { fields: { ...payloadFields, 产品图片: imageMeta } }
    await client.query(
      `INSERT INTO quotes (id, owner_id, status, payload, sync_status, created_at, updated_at)
       VALUES ($1, $2, 'quote_review', $3, 'pending', COALESCE($4::timestamptz, now()), now())`,
      [quoteId, item.match.user.id, payload, item.mapped.createdAt],
    )
    await client.query('INSERT INTO quote_snapshots (quote_id, version, payload) VALUES ($1, 1, $2)', [quoteId, payload])
    await client.query(
      `INSERT INTO quote_quoter_access (quote_id, quoter_union_id, is_original, can_write)
       VALUES ($1, $2, true, true)`,
      [quoteId, item.match.quoter.unionId],
    )
    await writeLegacyImportAudit(client, actor, item, quoteId, item.mapped.createdAt)
    const commentBody = formatLegacyQuoteDetailsComment(item.mapped.legacyDetails)
    if (commentBody) {
      await client.query(
        `INSERT INTO quote_comments (id, quote_id, author_union_id, author_name, body, comment_type, source_key, created_at)
         VALUES ($1, $2, $3, $4, $5, 'private', $6, COALESCE($7::timestamptz, now()))
         ON CONFLICT (quote_id, source_key)
         WHERE source_key IS NOT NULL AND visible_to_union_id IS NULL DO UPDATE SET
           body = EXCLUDED.body,
           author_union_id = EXCLUDED.author_union_id,
           author_name = EXCLUDED.author_name`,
        [
          crypto.randomUUID(),
          quoteId,
          item.match.quoter.unionId,
          item.match.quoter.name,
          commentBody,
          LEGACY_QUOTE_DETAILS_COMMENT_SOURCE_KEY,
          item.mapped.createdAt,
        ],
      )
    }
    await client.query('COMMIT')
    return quoteId
  } catch (error) {
    await client.query('ROLLBACK')
    await Promise.allSettled(writtenFiles.map((filePath) => rm(filePath, { force: true })))
    throw error
  } finally {
    client.release()
  }
}

function summarize(item: LegacyImportReady) {
  return {
    legacyRecordId: item.mapped.legacyRecordId,
    legacyBusinessId: item.mapped.legacyBusinessId,
    salesperson: item.match.user.name,
    quoter: item.match.quoter.name,
    material: item.mapped.material,
    style: item.mapped.style,
    images: item.mapped.images.length,
    details: item.mapped.detailRows.length,
  }
}

const args = process.argv.slice(2)
const createdDate = optionValue(args, '--created-date')
const fromFile = optionValue(args, '--from-file')
const applyCount = args.filter((argument) => argument === '--apply').length
const repairCount = args.filter((argument) => argument === '--repair-existing').length
const allRemainingCount = args.filter((argument) => argument === '--all-remaining').length
if (applyCount > 1) throw new Error(`apply_repeated; ${usage}`)
if (repairCount > 1) throw new Error(`repair_existing_repeated; ${usage}`)
if (allRemainingCount > 1) throw new Error(`all_remaining_repeated; ${usage}`)
const apply = applyCount === 1
const repairExisting = repairCount === 1
const allRemaining = allRemainingCount === 1
const knownOptions = new Set(['--created-date', '--from-file', '--apply', '--repair-existing', '--all-remaining'])
for (let index = 0; index < args.length; index += 1) {
  const argument = args[index]!
  if (!knownOptions.has(argument)) {
    if (index > 0 && ['--created-date', '--from-file'].includes(args[index - 1]!)) continue
    throw new Error(`unknown_option:${argument}; ${usage}`)
  }
}
if (allRemaining && createdDate) throw new Error(`created_date_conflicts_with_all_remaining; ${usage}`)
if (!allRemaining && !createdDate) throw new Error(`created_date_or_all_remaining_required; ${usage}`)
if (allRemaining && fromFile) throw new Error(`from_file_conflicts_with_all_remaining; ${usage}`)
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

const config = loadConfig()
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
try {
  const importer = await loadLegacyImportActor(pool)
  const records = await loadSourceRecords({ createdDate, fromFile })
  const users = await loadLocalUsers(pool)
  const reviewDataByRecordId = await loadLegacyReviewData(records.map((record) => record.recordId))
  const plan = planLegacyQuoteImport(records, users, reviewDataByRecordId)
  const existingRows = await pool.query<{
    legacy_id: string
    id: string
    feishu_record_id: string | null
    created_at: Date
    sku: string | null
    material: string | null
    style: string | null
    legacy_details: string | null
  }>(
    `SELECT payload #>> '{fields,旧系统ID}' AS legacy_id, id, feishu_record_id, created_at,
            payload #>> '{fields,SKU}' AS sku,
            payload #>> '{fields,材质}' AS material,
            payload #>> '{fields,款式}' AS style,
            payload #>> '{fields,旧报价明细}' AS legacy_details
       FROM quotes
      WHERE deleted_at IS NULL AND payload #>> '{fields,旧系统ID}' = ANY($1::text[])`,
    [records.map((record) => record.recordId)],
  )
  const existingByLegacyId = new Map(existingRows.rows.map((row) => [row.legacy_id, row]))
  const alreadyImported = plan.importable.filter((item) => existingByLegacyId.get(item.mapped.legacyRecordId)?.feishu_record_id)
  const pendingPush = plan.importable.filter((item) => {
    const existing = existingByLegacyId.get(item.mapped.legacyRecordId)
    return existing && !existing.feishu_record_id
  })
  const toCreate = plan.importable.filter((item) => !existingByLegacyId.has(item.mapped.legacyRecordId))
  const report = {
    createdDate: createdDate ? parseLegacyCreatedDate(createdDate) : null,
    allRemaining,
    apply,
    repairExisting,
    importer: { name: importer.name, unionId: importer.unionId },
    sourceCount: records.length,
    importable: plan.importable.length,
    alreadyImported: alreadyImported.length,
    pendingPush: pendingPush.length,
    toCreate: toCreate.length,
    skippedDeleted: plan.skippedDeleted.map((item) => item.legacyRecordId),
    skippedNoImages: plan.skippedNoImages.map((item) => item.legacyRecordId),
    blocked: plan.blocked.map((item) => ({
      legacyRecordId: item.mapped.legacyRecordId,
      legacyBusinessId: item.mapped.legacyBusinessId,
      salesperson: item.mapped.salespersonName,
      reason: item.match.status,
    })),
    blockedInvalidProduct: plan.blockedInvalidProduct.map((item) => ({
      legacyRecordId: item.mapped.legacyRecordId,
      legacyBusinessId: item.mapped.legacyBusinessId,
      salesperson: item.mapped.salespersonName,
      material: item.mapped.material,
      style: item.mapped.style,
      reason: item.reason,
    })),
    blockedMissingReview: plan.blockedMissingReview.map((item) => ({
      legacyRecordId: item.mapped.legacyRecordId,
      legacyBusinessId: item.mapped.legacyBusinessId,
      salesperson: item.mapped.salespersonName,
      reason: item.reason,
    })),
    repairSample: alreadyImported.slice(0, 8).map((item) => {
      const existing = existingByLegacyId.get(item.mapped.legacyRecordId)
      return {
        legacyRecordId: item.mapped.legacyRecordId,
        currentSku: existing?.sku ?? '',
        currentMaterial: existing?.material ?? '',
        currentStyle: existing?.style ?? '',
        nextMaterial: item.mapped.material,
        nextStyle: item.mapped.style,
        clearSku: true,
        stripProductParams: Boolean(existing?.legacy_details?.includes('"产品参数"')),
        replaceAiDetails: Boolean(existing?.legacy_details && existing.legacy_details !== item.mapped.legacyDetails),
        writePrivateComment: true,
      }
    }),
    sample: plan.importable.slice(0, 8).map(summarize),
  }
  console.info(JSON.stringify(report, null, 2))
  if (plan.blocked.length > 0) {
    console.info(`blocked ${plan.blocked.length} record(s); configure default quoters before importing those rows.`)
  }
  if (plan.blockedInvalidProduct.length > 0) {
    console.info(`blocked ${plan.blockedInvalidProduct.length} record(s); 材质 and 款式 must be non-empty new-system options.`)
  }
  if (plan.blockedMissingReview.length > 0) {
    console.info(`blocked ${plan.blockedMissingReview.length} record(s); saved 报价明细 review data is required.`)
  }
  if (!apply) {
    console.info('dry-run only; pass --apply to import.')
    process.exitCode = 0
  } else {
    const imported: Array<{ legacyRecordId: string; quoteId: string; feishuRecordId: string | null }> = []
    const repaired: Array<{ legacyRecordId: string; quoteId: string; feishuRecordId: string | null }> = []
    const failed: Array<{ legacyRecordId: string; error: string }> = []
    if (repairExisting) {
      for (const item of alreadyImported) {
        try {
          const existing = existingByLegacyId.get(item.mapped.legacyRecordId)
          if (!existing) continue
          const result = await repairExistingQuote(pool, config, importer, item, existing)
          repaired.push({ legacyRecordId: item.mapped.legacyRecordId, ...result })
          console.info(JSON.stringify({
            ok: true,
            repaired: true,
            legacyRecordId: item.mapped.legacyRecordId,
            material: item.mapped.material,
            style: item.mapped.style,
            quoteId: result.quoteId,
            feishuRecordId: result.feishuRecordId,
          }))
        } catch (error) {
          const message = error instanceof Error ? error.message : 'legacy_repair_failed'
          failed.push({ legacyRecordId: item.mapped.legacyRecordId, error: message })
          console.info(JSON.stringify({
            ok: false,
            repaired: true,
            legacyRecordId: item.mapped.legacyRecordId,
            error: message,
          }))
        }
      }
    }
    const queue = [...pendingPush, ...toCreate]
    for (const [index, item] of queue.entries()) {
      try {
        const existing = await findExisting(pool, item.mapped.legacyRecordId)
        let quoteId = existing?.id
        if (!quoteId) {
          const images = await downloadLegacyImages(item.mapped)
          quoteId = await insertLocalQuote(pool, config.BUSINESS_DATA_DIR, importer, item, images)
        } else {
          await writeLegacyImportAudit(pool, importer, item, quoteId, existing?.created_at ?? item.mapped.createdAt)
        }
        const feishuRecordId = existing?.feishu_record_id ?? await pushLocalQuoteToFeishu(pool, config, quoteId)
        imported.push({ legacyRecordId: item.mapped.legacyRecordId, quoteId, feishuRecordId })
        console.info(JSON.stringify({
          ok: true,
          legacyRecordId: item.mapped.legacyRecordId,
          legacyBusinessId: item.mapped.legacyBusinessId,
          salesperson: item.match.user.name,
          quoteId,
          feishuRecordId,
        }))
      } catch (error) {
        const message = error instanceof Error ? error.message : 'legacy_import_failed'
        failed.push({ legacyRecordId: item.mapped.legacyRecordId, error: message })
        console.info(JSON.stringify({
          ok: false,
          legacyRecordId: item.mapped.legacyRecordId,
          legacyBusinessId: item.mapped.legacyBusinessId,
          error: message,
        }))
      } finally {
        await rm(path.join(IMAGE_DIR, item.mapped.legacyRecordId), { recursive: true, force: true })
      }
      if ((index + 1) % 25 === 0 || index + 1 === queue.length) {
        console.info(JSON.stringify({
          progress: index + 1,
          total: queue.length,
          imported: imported.length,
          failed: failed.length,
        }))
      }
    }
    console.info(JSON.stringify({
      imported: imported.length,
      repaired: repaired.length,
      failed: failed.length,
      alreadyImported: alreadyImported.length,
      blocked: plan.blocked.length,
      blockedInvalidProduct: plan.blockedInvalidProduct.length,
      blockedMissingReview: plan.blockedMissingReview.length,
      failedRecords: failed,
    }, null, 2))
    if (failed.length > 0) process.exitCode = 1
  }
} finally {
  await pool.end()
}
