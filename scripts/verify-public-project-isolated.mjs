import { runIsolatedSuite, executeCommand } from './isolated-db-special.mjs'
import process from 'node:process'
import console from 'node:console'

// Reuse the cluster lifecycle and credential-free child environment. No .env is loaded.
const report = await runIsolatedSuite({ pgBin: process.env.AIBJ_DB_SPECIAL_PG_BIN ?? 'C:/Program Files/PostgreSQL/17/bin',
  execute: async (command, args, options) => {
    const result = await executeCommand(command, args, options)
    if (!result.ok || !args.some(arg => String(arg).endsWith('verify-db.ts'))) return result
    const tests = await executeCommand(process.execPath, ['--import', 'tsx', '--test', 'api/src/public-project-owner.postgres.test.ts'],
      { ...options, env: { ...options.env, TEST_DATABASE_URL: options.env.DATABASE_URL }, timeoutMs: 180000 })
    return { ...tests, output: `${result.output}\n${tests.output}` }
  } })
console.info(JSON.stringify({ ok: report.ok, reportDir: report.reportDir, cleanup: report.cleanup, error: report.error }))
process.exitCode = report.ok ? 0 : 1
