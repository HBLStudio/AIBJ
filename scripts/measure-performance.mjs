import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, URL } from 'node:url'

export function parseOptions(args) {
  const options = { rows: 100, runs: 7, warmups: 1, scenario: 'baseline' }
  const seen = new Set()
  for (const arg of args) {
    const match = /^--(rows|runs|warmups|scenario)=([a-z0-9-]+)$/.exec(arg)
    if (!match || seen.has(match[1])) throw new Error('invalid_options')
    const [, key, value] = match
    seen.add(key)
    if (key === 'scenario') {
      if (!['baseline', 'broken-image'].includes(value)) throw new Error('invalid_options')
      options.scenario = value
    } else {
      const max = { rows: 500, runs: 30, warmups: 5 }[key]
      const min = key === 'warmups' ? 0 : 1
      if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) throw new Error('invalid_options')
      options[key] = Number(value)
    }
  }
  return options
}

export function measurementEnvironment(source) {
  // Allowlist, never merge process.env: this also removes PG*, proxies and Node preload hooks.
  const allowed = new Set(['path', 'systemroot', 'windir', 'temp', 'tmp', 'pathext'])
  return {
    ...Object.fromEntries(Object.entries(source).filter(([key]) => allowed.has(key.toLowerCase()))),
    NODE_ENV: 'test', AIBJ_TEST_MODE: '1',
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    parseOptions(process.argv.slice(2))
    const root = fileURLToPath(new URL('../', import.meta.url))
    const child = spawnSync(process.execPath, [
      '--import', 'tsx',
      path.join(root, 'scripts/performance/run.ts'), ...process.argv.slice(2),
    ], {
      cwd: root, env: measurementEnvironment(process.env), encoding: 'utf8',
      timeout: 180_000, maxBuffer: 1024 * 1024, windowsHide: true,
    })
    if (child.stdout) process.stdout.write(child.stdout)
    // Do not copy raw import errors, paths, database errors or request payloads.
    if (child.status !== 0 && !child.stdout?.trim()) process.stderr.write('性能测量未完成，请检查本地运行环境。\n')
    process.exitCode = child.status ?? 1
  } catch {
    process.stderr.write('参数无效。支持 --rows=1至500 --runs=1至30 --warmups=0至5 --scenario=baseline或broken-image。\n')
    process.exitCode = 1
  }
}
