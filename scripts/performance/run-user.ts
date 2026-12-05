import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, preview } from 'vite'
import { createImageFixtures, sampleImage } from './fixtures.js'
import { browserWorkload, measureBrowser } from './user-browser.js'
import { exportCase } from './workloads.js'
import { compareTimings } from './user-comparison.js'

const root = await realpath(fileURLToPath(new URL('../../', import.meta.url)))
const workbookRows = 100
const names: Record<string, string> = {
  openLargeList: '打开大列表', selectFilteredPages: '筛选后跨页全选',
  openImageDetail: '打开多图详情', exportWorkbook: '生成含图 Excel',
}

function parseArgs(args: string[]) {
  const options = { runs: 3, warmups: 1, baseline: '' }
  const seen = new Set<string>()
  for (const arg of args) {
    const match = /^--(runs|warmups|baseline)=(.+)$/.exec(arg)
    if (!match || seen.has(match[1]!)) throw new Error('支持 --runs=1至20、--warmups=0至5、--baseline=上次的报告路径。')
    const [, key, value] = match
    seen.add(key!)
    if (key === 'baseline') options.baseline = value!
    else if ((key === 'runs' || key === 'warmups') && /^\d+$/.test(value!) && Number(value) >= (key === 'runs' ? 1 : 0) && Number(value) <= (key === 'runs' ? 20 : 5)) {
      options[key] = Number(value)
    } else throw new Error('测量次数应为 1 至 20，预热次数应为 0 至 5。')
  }
  return options
}

async function run() {
  if (process.env.AIBJ_E2E_MODE !== '1' || process.env.AIBJ_TEST_MODE !== '1' || process.env.NODE_ENV !== 'test'
    || Object.keys(process.env).some(key => /^(DATABASE|TEST_DATABASE|PG|FEISHU|NODE_OPTIONS|HTTP_PROXY|HTTPS_PROXY|BUSINESS_DATA)/i.test(key))) {
    throw new Error('请通过用户操作性能测量入口运行。')
  }
  const { runs, warmups, baseline } = parseArgs(process.argv.slice(2))
  const previous = baseline ? JSON.parse(await readFile(baseline, 'utf8')) : null
  const parent = path.join(root, '.tmp', 'user-performance')
  await mkdir(parent, { recursive: true })
  const actualParent = await realpath(parent)
  const relative = path.relative(root, actualParent)
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('报告目录不在项目内。')
  const directory = await mkdtemp(path.join(actualParent, 'run-'))
  const reportFile = path.join(directory, 'report.json')
  const web = { root: path.join(root, 'web'), configFile: path.join(root, 'web', 'vite.config.ts'), envFile: false } as const
  const outDir = path.join(directory, 'web')
  const buildSettings = { outDir, copyPublicDir: false }
  const revision = {
    commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    workingTreeChanges: Boolean(execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim()),
  }
  let phase = '浏览器测量准备'
  try {
    const imageDir = path.join(directory, 'detail-images')
    await mkdir(imageDir)
    const { files } = await createImageFixtures(imageDir, browserWorkload.detailImages, false)
    const images = await Promise.all(files.map(file => readFile(file)))
    await build({ ...web, mode: 'production', build: buildSettings, logLevel: 'silent' })
    const server = await preview({ ...web, build: buildSettings, preview: { host: '127.0.0.1', port: 0, proxy: {} }, logLevel: 'silent' })
    const browser = await (async () => {
      try {
        const address = server.httpServer.address()
        if (!address || typeof address === 'string' || address.address !== '127.0.0.1') throw new Error('本机预览未启动。')
        phase = '浏览器场景'
        return await measureBrowser(`http://127.0.0.1:${address.port}`, images, warmups, runs, (name, width) => {
          process.stdout.write(`正在测量${names[name]}（${width} 像素）\n`)
        })
      } finally {
        await server.close()
      }
    })()
    phase = '含图 Excel'
    process.stdout.write('正在测量生成含图 Excel\n')
    const workbook = await exportCase({ rows: workbookRows, runs, warmups, scenario: 'baseline' }, directory, 'workbook', workbookRows)
    if (workbook.measurement.successes !== runs || !workbook.phases.workbook) throw new Error('含图工作簿生成或回读失败。')
    const report = {
      schemaVersion: 1, createdAt: new Date().toISOString(), ok: true, revision,
      settings: {
        ...browserWorkload, workbookRows, runs, warmups, sampleImage, browserVersion: browser.browserVersion,
        node: process.version, platform: process.platform, arch: process.arch, osRelease: os.release(),
        cpu: os.cpus()[0]?.model, logicalCpus: os.availableParallelism(), memory: os.totalmem(),
      },
      scenarios: [...browser.scenarios, {
        name: 'exportWorkbook', samplesMs: workbook.phaseSamplesMs.workbook, timing: workbook.phases.workbook,
      }],
      workbook,
    }
    phase = '基准比较'
    const comparison = previous ? compareTimings(previous, report) : undefined
    await writeFile(reportFile, JSON.stringify({ ...report, comparison }, null, 2), { flag: 'wx' })
    for (const scenario of report.scenarios) {
      const [name, width] = scenario.name.split('@')
      const change = comparison?.find(item => item.name === scenario.name)
      const difference = change ? `，中位耗时变化 ${change.deltaMs} 毫秒${change.slower ? '，明显变慢' : ''}` : ''
      process.stdout.write(`${names[name!] ?? name}${width ? `（${width} 像素）` : ''} ${scenario.timing.p50Ms} 毫秒（中位数），${scenario.timing.p95Ms} 毫秒（P95）${difference}\n`)
    }
    process.stdout.write(`报告 ${reportFile}\n`)
    return comparison?.some(item => item.slower) ? 2 : 0
  } catch (error) {
    await writeFile(reportFile, JSON.stringify({ schemaVersion: 1, ok: false, phase, revision }, null, 2), { flag: 'wx' })
    process.stderr.write(`性能测量未完成，阶段为${phase}。报告 ${reportFile}\n`)
    throw error
  }
}

try {
  process.exitCode = await run()
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : '运行失败。'}\n`)
  if (error instanceof Error && error.cause instanceof Error) process.stderr.write(`${error.cause.message}\n`)
  process.exitCode = 1
}
