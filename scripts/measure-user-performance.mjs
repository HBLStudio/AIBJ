import { spawnSync } from 'node:child_process'
import process from 'node:process'
import { fileURLToPath, URL } from 'node:url'
import { measurementEnvironment } from './measure-performance.mjs'

const runner = fileURLToPath(new URL('./performance/run-user.ts', import.meta.url))
const result = spawnSync(process.execPath, ['--import', 'tsx', runner, ...process.argv.slice(2)], {
  cwd: fileURLToPath(new URL('../', import.meta.url)),
  env: { ...measurementEnvironment(process.env), AIBJ_E2E_MODE: '1' },
  stdio: 'inherit',
  timeout: 3_600_000,
  windowsHide: true,
})
if (result.error) process.stderr.write(result.error.code === 'ETIMEDOUT' ? '用户操作性能测量超过总时限。\n' : '未能启动用户操作性能测量。\n')
process.exitCode = result.status ?? 1
