import { execFileSync, spawn } from 'node:child_process'
import console from 'node:console'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { availableParallelism, freemem, hostname } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const maxAge = 6 * 60 * 60 * 1000
const here = fileURLToPath(import.meta.url)
const project = path.resolve(path.dirname(here), '..')

export async function sourceSnapshot(root) {
  const entries = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.',
    ':(exclude).local/**', ':(exclude)output/**', ':(exclude)web/public/downloads/**', ':(exclude)deploy/caddy/Caddyfile'], {
    cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024,
  }).split('\0').filter(Boolean)
  const digest = createHash('sha256')
  digest.update(JSON.stringify([realpathSync(root), hostname(), process.version, process.arch, process.platform,
    process.execPath, process.env.npm_config_user_agent, process.env.NODE_OPTIONS, process.env.TZ]))
  const inputs = entries.filter(name => !name.startsWith('docs/') || name === 'docs/开发文档.md').sort()
  inputs.push('node_modules/.package-lock.json')
  for (let offset = 0; offset < inputs.length; offset += 12) {
    const hashes = await Promise.all(inputs.slice(offset, offset + 12).map(async name => {
      try {
        const bytes = await readFile(path.join(root, name))
        return [name, createHash('sha256').update(bytes).digest('hex')]
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        return [name, null]
      }
    }))
    digest.update(JSON.stringify(hashes))
  }
  return digest.digest('hex')
}

export function checkPlan(tier) {
  if (!['fast', 'standard', 'full'].includes(tier)) throw new Error('检查档位无效')
  const quick = tier === 'fast'
  return [
    ['lint', 'typecheck'],
    quick ? ['test', 'test:web'] : ['test:coverage:check --workspace api', 'test:scripts'],
    quick ? ['test:shared', 'test --workspace worker'] : ['test:web', 'test:shared'],
    ...(quick ? [] : [['test --workspace worker']]),
  ]
}

function loadResults(file, snapshot) {
  try {
    const record = JSON.parse(readFileSync(file, 'utf8'))
    if (record.snapshot === snapshot && record.passed && typeof record.passed === 'object' && !Array.isArray(record.passed)) {
      return record.passed
    }
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
  }
  return {}
}

function saveResults(file, snapshot, passed) {
  mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  writeFileSync(temp, JSON.stringify({ snapshot, passed }), { flag: 'wx' })
  renameSync(temp, file)
}

function runNpm(command) {
  const npm = process.env.npm_execpath ?? path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [npm, 'run', ...command.split(' ')], {
      cwd: project, stdio: 'inherit', windowsHide: true,
    })
    child.once('error', reject)
    child.once('close', status => status === 0 ? resolve() : reject(new Error(`${command} 未通过 (${status})`)))
  })
}

export async function runChecks({ tier, root = project, run = runNpm, now = Date.now, fresh = false,
  ci = Boolean(process.env.CI), parallel = availableParallelism() >= 12 && freemem() >= 6 * 1024 ** 3 }) {
  const plan = checkPlan(tier)
  const file = path.join(root, '.tmp', 'release-checks', 'passed.json')
  const started = now()
  const snapshot = ci ? null : await sourceSnapshot(root)
  const passed = ci || fresh ? {} : loadResults(file, snapshot)
  const reused = []
  const executed = []
  const log = message => process.stdout.write(`[验收] ${message}\n`)
  const check = async command => {
    const start = now()
    const saved = passed[command]
    if (Number.isSafeInteger(saved) && start >= saved && start - saved < maxAge) {
      reused.push(command)
      log(`复用 ${command}，通过于 ${new Date(saved).toISOString()}`)
      return
    }
    delete passed[command]
    executed.push(command)
    log(`开始 ${command}`)
    try {
      await run(command)
      passed[command] = now()
      log(`通过 ${command}，耗时 ${((now() - start) / 1000).toFixed(1)} 秒`)
    } catch (error) {
      log(`失败 ${command}，耗时 ${((now() - start) / 1000).toFixed(1)} 秒`)
      throw error
    }
  }
  log(`${tier}，${parallel ? '最多两组并行' : '顺序执行'}，${snapshot?.slice(0, 12) ?? '持续集成强制重验'}`)
  if (!ci && (fresh || Object.keys(passed).length === 0)) saveResults(file, snapshot, {})
  let failure
  try {
    for (const group of plan) {
      if (parallel) {
        const results = await Promise.allSettled(group.map(check))
        const rejected = results.find(result => result.status === 'rejected')
        if (rejected) throw rejected.reason
      } else {
        for (const command of group) await check(command)
      }
    }
    if (tier === 'full') {
      await run('build')
      await run('check:bundle')
    }
  } catch (error) {
    failure = error
  }
  if (!ci) {
    if (snapshot !== await sourceSnapshot(root)) {
      saveResults(file, snapshot, {})
      throw new Error('检查期间源码发生变化，本轮结果不再适用，请重新检查', { cause: failure })
    }
    saveResults(file, snapshot, passed)
  }
  log(`执行 ${executed.length} 组，复用 ${reused.length} 组，总耗时 ${((now() - started) / 1000).toFixed(1)} 秒`)
  if (failure) throw failure
  return { executed, reused }
}

if (process.argv[1] && realpathSync(process.argv[1]) === here) {
  const [tier, ...options] = process.argv.slice(2)
  if (options.some(option => option !== '--fresh')) throw new Error('仅支持 --fresh 强制重新检查')
  await runChecks({ tier, fresh: options.includes('--fresh') })
  if (process.platform === 'win32' && !process.env.CI) {
    try {
      execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', path.join(project, 'scripts/windows/Clear-AIBJDevNoise.ps1'),
        '-Apply', '-Daily'], { cwd: project, windowsHide: true, stdio: 'inherit' })
    } catch (error) {
      console.warn(`本机测试目录整理未完成：${error.message}`)
    }
  }
}
