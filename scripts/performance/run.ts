import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { parseOptions } from '../measure-performance.mjs'

// This file must be started via the sanitizing launcher, not a business API process.
const root = await realpath(fileURLToPath(new URL('../../', import.meta.url)))
const parent = path.join(root, '.tmp', 'optimization-performance-20261112')
let reportFile: string | undefined
try {
  const options = parseOptions(process.argv.slice(2))
  if (process.env.NODE_ENV !== 'test' || process.env.AIBJ_TEST_MODE !== '1'
    || Object.keys(process.env).some(key => /^(DATABASE|TEST_DATABASE|PG|FEISHU|NODE_OPTIONS|HTTP_PROXY|HTTPS_PROXY|BUSINESS_DATA)/i.test(key))) {
    throw new Error('unsafe_environment')
  }
  await mkdir(parent, { recursive: true })
  const actualParent = await realpath(parent)
  const relative = path.relative(root, actualParent)
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('unsafe_output')
  const directory = await mkdtemp(path.join(actualParent, 'run-'))
  reportFile = path.join(directory, 'report.json')
  const { runWorkloads } = await import('./workloads.js')
  const sourceFiles = [
    'scripts/measure-performance.mjs', 'scripts/performance/run.ts', 'scripts/performance/measurement.ts',
    'scripts/performance/workloads.ts', 'scripts/performance/fixtures.ts', 'scripts/performance/list-boundaries.ts',
    'api/src/production-order-list-routes.ts', 'api/src/labor-list-routes.ts',
    'api/src/labor-list-export-workbook.ts', 'api/src/labor-list-export-images.ts', 'package-lock.json',
  ]
  const sourceHashes = Object.fromEntries(await Promise.all(sourceFiles.map(async file => [
    file, createHash('sha256').update(await readFile(path.join(root, file))).digest('hex'),
  ])))
  const report = {
    schemaVersion: 1, createdAt: new Date().toISOString(), options,
    machine: {
      node: process.version, platform: process.platform, arch: process.arch,
      logicalCpus: os.availableParallelism(), cpuModel: os.cpus()[0]?.model, totalMemoryBytes: os.totalmem(),
    },
    safety: { inheritedCredentials: false, realDatabase: false, remoteImages: false, httpListener: false },
    methodology: {
      percentile: 'nearest-rank', concurrency: '单次串行测量；图片文件最多8路读取',
      imageRead: '仅新生成合成JPEG的本地文件读取；不含样本生成，不代表远端下载',
      workbook: '实际工费全量工作簿；输入已读入内存，包含图片转换、去重、排版及压缩',
      readback: '实际重新打开工作簿并检查24列、全部行、三位单价及每张图片行列',
      cache: '不清空操作系统缓存；预热后重复读取；每轮重建工作簿及其媒体缓存',
      total: '测量次数含读取、工作簿生成与回读校验；阶段分位不可相加',
    },
    sourceHashes, ...await runWorkloads(options, directory),
  }
  await writeFile(reportFile, JSON.stringify(report, null, 2), { flag: 'wx' })
  process.stdout.write(`${reportFile}\n`)
  process.exitCode = report.ok ? 0 : 1
} catch {
  if (reportFile) {
    await writeFile(reportFile, JSON.stringify({ schemaVersion: 1, ok: false, error: 'measurement_setup_failed' }), { flag: 'wx' })
    process.stdout.write(`${reportFile}\n`)
  }
  process.exitCode = 1
}
