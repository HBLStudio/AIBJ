import crypto from 'node:crypto'
import console from 'node:console'
import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

const hash = (text) => crypto.createHash('sha256').update(text).digest('hex')

function datedSections(text) {
  const offsets = [0]
  let offset = 0
  let fence = null
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (marker) {
      if (!fence) fence = marker[1]
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null
    } else if (!fence && /^#{1,3} .*\b20\d{2}-\d{2}-\d{2}\b/.test(line) && offset !== 0) {
      offsets.push(offset)
    }
    offset += line.length
  }
  return offsets.map((start, index) => text.slice(start, offsets[index + 1] ?? text.length))
}

export function planDecisionArchive(text, beforeMonth) {
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(beforeMonth)) throw new Error('archive_month_invalid')
  const outputs = { current: '' }
  const records = []
  for (const content of datedSections(text)) {
    const heading = content.split('\n', 1)[0]
    const month = heading.match(/^#{1,3} .*\b(20\d{2}-\d{2})-\d{2}\b/)?.[1]
    const target = month && month < beforeMonth ? month : 'current'
    outputs[target] ??= ''
    records.push({ target, start: outputs[target].length, length: content.length, sha256: hash(content) })
    outputs[target] += content
  }
  const { current, ...archives } = outputs
  return { current, archives, manifest: { sourceSha256: hash(text), records } }
}

export function reconstructDecisionArchive(plan) {
  const outputs = { current: plan.current, ...plan.archives }
  const text = plan.manifest.records.map((record) => {
    const content = outputs[record.target]?.slice(record.start, record.start + record.length)
    if (content === undefined || hash(content) !== record.sha256) throw new Error('archive_integrity_failed')
    return content
  }).join('')
  if (hash(text) !== plan.manifest.sourceSha256) throw new Error('archive_integrity_failed')
  return text
}

async function main(args) {
  const apply = args.includes('--apply')
  const beforeIndex = args.indexOf('--before')
  const beforeMonth = beforeIndex >= 0 ? args[beforeIndex + 1] : new Date().toISOString().slice(0, 7)
  if (args.some((arg, index) => arg !== '--apply' && arg !== '--before' && !(beforeIndex >= 0 && index === beforeIndex + 1))) {
    throw new Error('usage: archive-decision-records.mjs [--before YYYY-MM] [--apply]')
  }
  const projectRoot = path.resolve(import.meta.dirname, '..')
  const docs = path.join(projectRoot, 'docs')
  const sourceFile = path.join(docs, '会话与决策记录.md')
  const original = await fs.readFile(sourceFile, 'utf8')
  const plan = planDecisionArchive(original, beforeMonth)
  reconstructDecisionArchive(plan)
  const months = Object.keys(plan.archives).sort()
  const summary = {
    apply, beforeMonth, sourceLines: original.split('\n').length,
    currentLines: plan.current.split('\n').length,
    archives: months.map((month) => ({ month, lines: plan.archives[month].split('\n').length })),
    integrity: true,
  }
  if (apply && months.length) {
    const evidence = path.join(projectRoot, '.tmp', `decision-archive-${beforeMonth}`)
    await fs.mkdir(evidence, { recursive: true })
    await fs.writeFile(path.join(evidence, 'before.md'), original, { flag: 'wx' })
    await fs.writeFile(path.join(evidence, 'manifest.json'), JSON.stringify(plan.manifest, null, 2))
    for (const month of months) {
      await fs.writeFile(path.join(docs, `会话与决策记录-${month}.md`), plan.archives[month], { flag: 'wx' })
    }
    // Re-read every written archive, then prove that all original text can be recovered exactly.
    const reread = Object.fromEntries(await Promise.all(months.map(async (month) => [
      month, await fs.readFile(path.join(docs, `会话与决策记录-${month}.md`), 'utf8'),
    ])))
    reconstructDecisionArchive({ ...plan, archives: reread })
    if (hash(await fs.readFile(sourceFile, 'utf8')) !== hash(original)) throw new Error('archive_source_changed')
    const links = months.map((month) => `- [${month} 历史记录](会话与决策记录-${month}.md)`).join('\n')
    const index = '# 会话与决策记录索引\n\n本文件保留当月记录；历史结论按月归档，正文原样保留。现行规则以开发文档和最新确认记录为准，历史“当前版本”只代表当时状态。\n\n'
      + links + '\n\n'
    const temporary = path.join(docs, `.decision-archive-${crypto.randomUUID()}.tmp`)
    await fs.writeFile(temporary, index + plan.current)
    await fs.rename(temporary, sourceFile)
  }
  console.log(JSON.stringify(summary, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(await fs.realpath(process.argv[1])).href) {
  await main(process.argv.slice(2))
}
