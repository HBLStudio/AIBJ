import '../shared/load-env.js'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import ExcelJS from 'exceljs'
import { loadConfig } from '../shared/config.js'
import { createDbPool } from '../shared/db.js'
import { overwriteSupplierRoster, resolveSupplierOverwrite, type SupplierSourceRow } from '../api/src/supplier-roster-overwrite.js'

const input = process.argv[2]
if (!input || !/\.xlsx$/i.test(input)) throw new Error('Usage: tsx scripts/overwrite-supplier-roster.ts <source.xlsx> [--apply]')
const filename = path.resolve(input)
const buffer = await readFile(filename)
const sha256 = createHash('sha256').update(buffer).digest('hex')
const workbook = new ExcelJS.Workbook()
await workbook.xlsx.load(buffer as never)
const sheet = workbook.worksheets[0]
if (!sheet || String(sheet.getCell('A1').value).trim() !== '供应商唯一编号' || String(sheet.getCell('B1').value).trim() !== '供应商名称' || String(sheet.getCell('C1').value).trim() !== '采购员') throw new Error('supplier_source_headers_invalid')
const rows: SupplierSourceRow[] = []
sheet.eachRow((row, rowNumber) => {
  if (rowNumber === 1) return
  if (row.cellCount > 3 && row.values && Object.values(row.values).slice(4).some((value) => value != null && String(value).trim())) throw new Error(`supplier_source_extra_column:${rowNumber}`)
  const code = row.getCell(1).value, name = row.getCell(2).value, purchaser = row.getCell(3).value
  if (code == null && name == null && purchaser == null) return
  if ((code != null && !['string', 'number'].includes(typeof code)) || !['string', 'number'].includes(typeof name) || !['string', 'number'].includes(typeof purchaser)) throw new Error(`supplier_source_text_required:${rowNumber}`)
  rows.push({ rowNumber, supplierCode: code == null ? undefined : String(code), supplierName: String(name), purchaser: String(purchaser) })
})
const config = loadConfig()
if (!config.DATABASE_URL) throw new Error('DATABASE_URL is required')
const pool = createDbPool(config.DATABASE_URL, 2)
try {
  const people = await pool.query('SELECT name, feishu_union_id AS union_id, is_active FROM users WHERE feishu_union_id IS NOT NULL')
  const resolved = resolveSupplierOverwrite(rows, people.rows)
  const byName = new Map<string, Set<string>>()
  for (const row of resolved) byName.set(row.supplierName, new Set([...(byName.get(row.supplierName) ?? []), row.purchaser]))
  const conflicts = [...byName].filter(([, purchasers]) => purchasers.size > 1).map(([supplier, purchasers]) => ({ supplier, purchasers: [...purchasers] }))
  const summary = { source: filename, sha256, rows: resolved.length, names: byName.size, conflicts }
  if (!process.argv.includes('--apply')) console.log(JSON.stringify({ ...summary, dryRun: true }))
  else {
    const directory = path.resolve('outputs', `supplier-overwrite-${new Date().toISOString().replaceAll(/[:.]/g, '-')}`)
    await mkdir(directory, { recursive: true })
    await copyFile(filename, path.join(directory, 'source.xlsx'))
    const result = await overwriteSupplierRoster(pool, rows, {
      sourceFile: path.basename(filename), sourceSha256: sha256,
      saveBackup: async (snapshot) => { await writeFile(path.join(directory, 'before.json'), JSON.stringify(snapshot, null, 2), { flag: 'wx' }) },
    })
    await writeFile(path.join(directory, 'result.json'), JSON.stringify({ ...summary, ...result }, null, 2))
    console.log(JSON.stringify({ ...summary, ...result, backup: directory, applied: true }))
  }
} finally { await pool.end() }
