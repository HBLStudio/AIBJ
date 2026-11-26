import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { relativeTestFileArgs, testConcurrencyArgs } from './test-runner-args.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourceRoot = process.cwd()
const args = process.argv.slice(2)
const sourcePaths = []
let coverage = false
let minimumLines

for (const arg of args) {
  if (arg === '--coverage') {
    coverage = true
  } else if (arg.startsWith('--min-lines=')) {
    minimumLines = Number(arg.slice('--min-lines='.length))
    if (!Number.isInteger(minimumLines) || minimumLines < 0 || minimumLines > 100) {
      throw new Error('--min-lines must be an integer from 0 to 100')
    }
  } else if (arg.startsWith('--')) {
    throw new Error(`unknown test option: ${arg}`)
  } else {
    sourcePaths.push(arg)
  }
}

if (sourcePaths.length === 0 || (minimumLines !== undefined && !coverage)) {
  throw new Error('usage: node run-tests.mjs [--coverage] [--min-lines=0..100] <test-directory>...')
}

const isTestFile = (file) => /\.test\.(?:mjs|cjs|js|mts|cts|ts|tsx)$/i.test(file)
const testFiles = new Set()

function collectTests(target) {
  const relative = path.relative(sourceRoot, target)
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`test path must stay inside the current workspace: ${target}`)
  }

  const info = statSync(target)
  if (info.isFile()) {
    if (!isTestFile(target)) throw new Error(`only *.test.* files may be executed: ${target}`)
    testFiles.add(target)
    return
  }
  if (!info.isDirectory()) throw new Error(`test path must be a file or directory: ${target}`)

  for (const entry of readdirSync(target, { withFileTypes: true })) {
    if (entry.isDirectory()) collectTests(path.join(target, entry.name))
    else if (entry.isFile() && isTestFile(entry.name)) testFiles.add(path.join(target, entry.name))
  }
}

for (const sourcePath of sourcePaths) collectTests(path.resolve(sourceRoot, sourcePath))

const files = [...testFiles].sort((left, right) => left.localeCompare(right))
if (files.length === 0) throw new Error(`no *.test.* files found under: ${sourcePaths.join(', ')}`)

const tsxCli = path.join(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs')
if (!existsSync(tsxCli)) throw new Error(`tsx test runner not found: ${tsxCli}`)

const childEnv = Object.fromEntries(
  Object.entries(process.env).map(([key, value]) => [key, key.startsWith('FEISHU_') ? '' : value]),
)
Object.assign(childEnv, {
  AIBJ_TEST_MODE: '1',
  NODE_ENV: 'test',
  DATABASE_URL: '',
  TEST_DATABASE_URL: '',
  API_PORT: '8790',
  PUBLIC_BASE_URL: '',
  FEISHU_APP_ID: '',
  FEISHU_APP_SECRET: '',
  FEISHU_OAUTH_REDIRECT_URI: '',
  INTERNAL_DRAIN_TOKEN: '',
  WORKER_STOP_FILE: '',
  WORKER_READY_FILE: '',
  BUSINESS_DATA_DIR: path.join(os.tmpdir(), 'aibj-tests', String(process.pid)),
})

const childArgs = [tsxCli, '--test', ...testConcurrencyArgs()]
if (coverage) childArgs.push('--experimental-test-coverage')
if (minimumLines !== undefined) childArgs.push(`--test-coverage-lines=${minimumLines}`)
childArgs.push(...relativeTestFileArgs(sourceRoot, files))

const result = spawnSync(process.execPath, childArgs, {
  cwd: sourceRoot,
  env: childEnv,
  stdio: 'inherit',
  windowsHide: true,
})

if (result.error) throw result.error
process.exitCode = result.status ?? 1
