import '../shared/load-env.js'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import fsPromises from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { Client } from 'pg'
import { loadConfig } from '../shared/config.js'
import {
  K_GOLD_PLAIN_CHAIN_ID_FIELD,
  K_GOLD_PLAIN_CHAIN_TABLE,
} from '../shared/reference-config.js'
import { formatReferenceBusinessId } from '../shared/reference-ids.js'
import { isReferenceImageField, isReferenceNumericField } from '../shared/reference-field-types.js'

const DEFAULT_XLSX = 'C:\\Users\\28400\\Downloads\\上架款K金链子.xlsx'
const SHEET_NAME = '素链'
const SELECT_FIELDS = new Set(['材质', '颜色'])
const SKIP_FIELDS = new Set(['序号'])

const config = loadConfig()
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.')

function formulaText(cell: ExcelJS.Cell) {
  const formula = typeof cell.formula === 'string' ? cell.formula : ''
  if (formula) return formula
  const value = cell.value
  if (value && typeof value === 'object') {
    const record = value as { formula?: unknown; sharedFormula?: unknown }
    if (typeof record.formula === 'string') return record.formula
    if (typeof record.sharedFormula === 'string') return record.sharedFormula
  }
  if (typeof value === 'string' && /DISPIMG/i.test(value)) return value.replace(/^=/, '')
  return ''
}

function dispimgIdFromValue(value: unknown) {
  const text = typeof value === 'string' ? value : ''
  return text.match(/DISPIMG\(\s*"([^"]+)"/i)?.[1] ?? ''
}

function cellScalar(cell: ExcelJS.Cell): unknown {
  const formula = formulaText(cell)
  if (/DISPIMG/i.test(formula)) return formula
  const value = cell.value
  if (value && typeof value === 'object') {
    const record = value as {
      result?: unknown
      text?: unknown
      richText?: Array<{ text?: string }>
      hyperlink?: unknown
    }
    if (record.result !== undefined && record.result !== null) return record.result
    if (typeof record.text === 'string') return record.text
    if (Array.isArray(record.richText)) return record.richText.map((part) => part.text ?? '').join('')
    if (typeof record.hyperlink === 'string') return record.hyperlink
  }
  return value ?? null
}

function asTrimmedText(value: unknown) {
  if (value == null) return ''
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return String(value).trim()
}

function asNumber(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const text = asTrimmedText(value)
  if (!text) return null
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : null
}

function contentTypeFor(filename: string) {
  const ext = path.extname(filename).toLowerCase()
  if (ext === '.png') return 'image/png'
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.gif') return 'image/gif'
  if (ext === '.webp') return 'image/webp'
  return 'application/octet-stream'
}

function parseCellImageMap(cellImagesXml: string, relsXml: string) {
  const rels = new Map<string, string>()
  for (const match of relsXml.matchAll(/Id="([^"]+)"[^>]*Target="([^"]+)"/g)) {
    rels.set(match[1]!, match[2]!.replace(/^\.\//, ''))
  }
  const idToRel = new Map<string, string>()
  const blocks = cellImagesXml.split(/<\/etc:cellImage>|<etc:cellImage[\s>]/)
  for (const block of blocks) {
    const name = block.match(/\bname="(ID_[^"]+)"/i)?.[1]
    const embed = block.match(/r:embed="([^"]+)"/i)?.[1]
    if (name && embed) idToRel.set(name, embed)
  }
  const idToFile = new Map<string, string>()
  for (const [dispId, relId] of idToRel) {
    const target = rels.get(relId)
    if (target) idToFile.set(dispId, target.replace(/^\/+/, ''))
  }
  return idToFile
}

function extractXlsx(xlsxPath: string) {
  const extractDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aibj-k-gold-chains-'))
  const result = spawnSync('tar', ['-xf', xlsxPath, '-C', extractDir], { encoding: 'utf8' })
  if (result.status !== 0) {
    fs.rmSync(extractDir, { recursive: true, force: true })
    throw new Error(`Failed to unzip xlsx: ${result.stderr || result.stdout || result.status}`)
  }
  return extractDir
}

async function storeImage(
  client: Client,
  recordId: string,
  buffer: Buffer,
  filename: string,
  contentType: string,
) {
  const assetId = crypto.randomUUID()
  const safeName = filename.replace(/[^\w.-]+/g, '_')
  const storagePath = path.posix.join('reference-assets', recordId, `${assetId}-${safeName}`)
  const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
  await fsPromises.mkdir(path.dirname(absolutePath), { recursive: true })
  await fsPromises.writeFile(absolutePath, buffer)
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex')
  await client.query(
    `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
     VALUES ($1, $2, $3, $4, $5, $6, 'reference')`,
    [assetId, storagePath, filename, contentType, buffer.byteLength, sha256],
  )
  return { absolutePath, image: { asset_id: assetId, name: filename, content_type: contentType } }
}

async function main() {
  const xlsxPath = path.resolve(process.argv[2] || DEFAULT_XLSX)
  if (!fs.existsSync(xlsxPath)) throw new Error(`Excel not found: ${xlsxPath}`)

  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(xlsxPath)
  const sheet = workbook.getWorksheet(SHEET_NAME)
  if (!sheet) throw new Error(`Sheet not found: ${SHEET_NAME}`)

  const headers: string[] = []
  sheet.getRow(1).eachCell({ includeEmpty: true }, (cell, col) => {
    headers[col] = asTrimmedText(cell.value)
  })
  if (headers[2] !== 'SKU' || headers[3] !== '图样') {
    throw new Error(`Unexpected 素链 headers: ${headers.filter(Boolean).join(', ')}`)
  }

  const extractDir = extractXlsx(xlsxPath)
  const writtenFiles: string[] = []
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  await client.connect()
  try {
    const cellImagesXml = await fsPromises.readFile(path.join(extractDir, 'xl', 'cellimages.xml'), 'utf8')
    const relsXml = await fsPromises.readFile(path.join(extractDir, 'xl', '_rels', 'cellimages.xml.rels'), 'utf8')
    const dispimgFiles = parseCellImageMap(cellImagesXml, relsXml)
    const mediaCache = new Map<string, Buffer>()

    const existing = await client.query<{ business_id: string }>(
      `SELECT business_id
         FROM reference_records
        WHERE category = $1 AND deleted_at IS NULL`,
      [K_GOLD_PLAIN_CHAIN_TABLE],
    )
    const existingIds = new Set(existing.rows.map((row) => row.business_id))

    let inserted = 0
    let skipped = 0
    let missingImages = 0

    await client.query('BEGIN')
    try {
      for (let rowNumber = 2; rowNumber <= sheet.rowCount; rowNumber += 1) {
        const row = sheet.getRow(rowNumber)
        const sku = asTrimmedText(cellScalar(row.getCell(2)))
        if (!sku) continue
        const serial = asNumber(cellScalar(row.getCell(1)))
        if (!serial || serial < 1) throw new Error(`Row ${rowNumber} missing 序号`)
        const businessId = formatReferenceBusinessId(K_GOLD_PLAIN_CHAIN_TABLE, serial)
        if (existingIds.has(businessId)) {
          skipped += 1
          continue
        }

        const fields: Record<string, unknown> = {
          自动编号: serial,
          [K_GOLD_PLAIN_CHAIN_ID_FIELD]: businessId,
          SKU: sku,
        }
        const imageIds: Record<string, string> = {}
        for (let col = 3; col < headers.length; col += 1) {
          const name = headers[col]
          if (!name || SKIP_FIELDS.has(name) || name === 'SKU') continue
          const raw = cellScalar(row.getCell(col))
          if (isReferenceImageField(name)) {
            const dispId = dispimgIdFromValue(raw)
            if (dispId) imageIds[name] = dispId
            continue
          }
          if (SELECT_FIELDS.has(name)) {
            const text = asTrimmedText(raw)
            if (text) fields[name] = [text]
            continue
          }
          if (isReferenceNumericField(name)) {
            const number = asNumber(raw)
            if (number != null) fields[name] = number
            continue
          }
          const text = typeof raw === 'string' ? raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n') : asTrimmedText(raw)
          if (text) fields[name] = text
        }

        const recordId = crypto.randomUUID()
        for (const [column, dispId] of Object.entries(imageIds)) {
          const relative = dispimgFiles.get(dispId)
          if (!relative) {
            missingImages += 1
            console.warn(`Missing DISPIMG mapping ${dispId} for ${sku} ${column}`)
            continue
          }
          const mediaPath = path.join(extractDir, 'xl', relative.replace(/\//g, path.sep))
          let buffer = mediaCache.get(mediaPath)
          if (!buffer) {
            buffer = await fsPromises.readFile(mediaPath)
            mediaCache.set(mediaPath, buffer)
          }
          const filename = path.basename(relative)
          const stored = await storeImage(client, recordId, buffer, filename, contentTypeFor(filename))
          writtenFiles.push(stored.absolutePath)
          fields[column] = [stored.image]
        }

        await client.query(
          `INSERT INTO reference_records (
             id, category, business_id, feishu_record_id, source_version, payload,
             sync_status, last_sync_error, synced_at, deleted_at,
             created_at, created_by_union_id, updated_at, updated_by_union_id
           ) VALUES ($1, $2, $3, NULL, 1, $4::jsonb, 'synced', NULL, now(), NULL, now(), NULL, now(), NULL)`,
          [recordId, K_GOLD_PLAIN_CHAIN_TABLE, businessId, JSON.stringify({ source: { import: 'k-gold-plain-chains' }, fields })],
        )
        existingIds.add(businessId)
        inserted += 1
      }
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      for (const file of writtenFiles) await fsPromises.unlink(file).catch(() => undefined)
      throw error
    }

    console.info(JSON.stringify({
      table: K_GOLD_PLAIN_CHAIN_TABLE,
      inserted,
      skipped,
      missingImages,
      xlsx: xlsxPath,
    }))
  } finally {
    await client.end().catch(() => undefined)
    fs.rmSync(extractDir, { recursive: true, force: true })
  }
}

await main()
