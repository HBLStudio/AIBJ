import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const execFileAsync = promisify(execFile)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('CI runs the production OAuth fail-closed configuration check', async () => {
  const workflow = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.github', 'workflows', 'quality.yml'), 'utf8')
  assert.match(workflow, /Verify production OAuth configuration fails closed/)
  assert.match(workflow, /Remove-Item Env:PUBLIC_BASE_URL/)
  assert.match(workflow, /Remove-Item Env:FEISHU_OAUTH_REDIRECT_URI/)
  assert.match(workflow, /npm\.cmd run check:config -- --production/)
  assert.match(workflow, /\$LASTEXITCODE -ne 2/)
})

test('CI runs isolated publish and recovery drills after the quality gate', async () => {
  const workflow = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.github', 'workflows', 'quality.yml'), 'utf8')
  const drills = await readFile(path.join(root, 'scripts/windows/Invoke-AIBJDeploymentDrills.ps1'), 'utf8')
  assert.match(workflow, /Run isolated publish and recovery drills/)
  assert.match(workflow, /run: \.\/scripts\/windows\/Invoke-AIBJDeploymentDrills\.ps1/)
  assert.match(drills, /'drill:deployment:powershell', 'drill:recovery'/)
  assert.match(drills, /& \$NpmExe run \$drill/)
  assert.match(drills, /if \(\$LASTEXITCODE -ne 0\) \{ exit \$LASTEXITCODE \}/)
  assert.ok(workflow.indexOf('Run quality gate') < workflow.indexOf('Run isolated publish and recovery drills'))
})

test('production config check covers core runtime dependencies', async () => {
  const source = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-config.ts'), 'utf8')
  assert.match(source, /DATABASE_URL/)
  assert.match(source, /FEISHU_APP_ID/)
  assert.match(source, /FEISHU_APP_SECRET/)
  assert.match(source, /PUBLIC_BASE_URL/)
  assert.match(source, /WEB_BASE_URL/)
  assert.match(source, /productionIssues\.length/)
  assert.match(source, /process\.exitCode = 2/)
  assert.match(source, /NODE_ENV: 'production'/)
  assert.match(source, /usage: npm\.cmd run check:config -- \[--production\]/)
  assert.match(source, /function isLoopbackUrl/)
  assert.match(source, /function isPlaceholderValue/)
  assert.match(source, /replace-me/)
  assert.match(source, /replace-with/)
  assert.match(source, /PUBLIC_BASE_URL.*isLoopbackUrl/)
  assert.match(source, /FEISHU_OAUTH_REDIRECT_URI.*isLoopbackUrl/)
})

test('production config check rejects repository placeholder values', async () => {
  const env = {
    ...process.env,
    AIBJ_TEST_MODE: '1',
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://aibj:replace-me@db.internal:5432/aibj',
    FEISHU_APP_ID: 'cli_replace_me',
    FEISHU_APP_SECRET: 'replace_me',
    PUBLIC_BASE_URL: 'https://quote.example.com',
    WEB_BASE_URL: 'https://quote.example.com',
    FEISHU_OAUTH_REDIRECT_URI: 'https://quote.example.com/api/auth/feishu/callback',
    INTERNAL_DRAIN_TOKEN: 'replace-with-a-long-random-token',
  }
  let failure
  try {
    await execFileAsync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/check-config.ts', '--production'], { cwd: root, env })
  } catch (error) {
    failure = error
  }
  assert.equal(failure?.code, 2, failure?.stderr ?? failure?.message)
  const result = JSON.parse(failure.stdout)
  assert.deepEqual(result.productionIssues.sort(), ['DATABASE_URL', 'FEISHU_APP_ID', 'FEISHU_APP_SECRET', 'INTERNAL_DRAIN_TOKEN'])
})

test('production config check rejects loopback public and OAuth addresses', async () => {
  const env = {
    ...process.env,
    AIBJ_TEST_MODE: '1',
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://aibj:test@127.0.0.1:55432/aibj',
    FEISHU_APP_ID: 'app-id',
    FEISHU_APP_SECRET: 'app-secret',
    PUBLIC_BASE_URL: 'http://127.0.0.1:8780',
    FEISHU_OAUTH_REDIRECT_URI: 'http://[::1]:8780/api/auth/feishu/callback',
    WEB_BASE_URL: 'https://public.example.com',
    INTERNAL_DRAIN_TOKEN: '0123456789abcdef',
  }
  let failure
  try {
    await execFileAsync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/check-config.ts', '--production'], { cwd: root, env })
  } catch (error) {
    failure = error
  }
  assert.equal(failure?.code, 2, failure?.stderr ?? failure?.message)
  const result = JSON.parse(failure.stdout)
  assert.deepEqual(result.productionIssues.sort(), ['FEISHU_OAUTH_REDIRECT_URI', 'PUBLIC_BASE_URL'])
})

test('production config check rejects unsafe migration timeout values before publish', async () => {
  const env = {
    ...process.env,
    AIBJ_TEST_MODE: '1',
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://aibj:test@127.0.0.1:55432/aibj',
    FEISHU_APP_ID: 'app-id',
    FEISHU_APP_SECRET: 'app-secret',
    PUBLIC_BASE_URL: 'https://quote.example.com',
    WEB_BASE_URL: 'https://quote.example.com',
    FEISHU_OAUTH_REDIRECT_URI: 'https://quote.example.com/api/auth/feishu/callback',
    INTERNAL_DRAIN_TOKEN: '0123456789abcdef',
    AIBJ_MIGRATION_LOCK_TIMEOUT_MS: '999',
    AIBJ_MIGRATION_STATEMENT_TIMEOUT_MS: '600001',
  }
  let failure
  try {
    await execFileAsync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/check-config.ts', '--production'], { cwd: root, env })
  } catch (error) {
    failure = error
  }
  assert.equal(failure?.code, 2, failure?.stderr ?? failure?.message)
  const result = JSON.parse(failure.stdout)
  assert.deepEqual(result.productionIssues.sort(), ['AIBJ_MIGRATION_LOCK_TIMEOUT_MS', 'AIBJ_MIGRATION_STATEMENT_TIMEOUT_MS'])
})
