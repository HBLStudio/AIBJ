import { readFile, writeFile, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseOptions } from '../measure-performance.mjs'
import { measurePostgresLists } from './postgres-workload.js'

const root = fileURLToPath(new URL('../../', import.meta.url))
const destination = process.env.AIBJ_PERFORMANCE_REPORT!
let result
try {
  const options = parseOptions(process.argv.slice(2))
  const sources = [
    'scripts/measure-list-performance.mjs', 'scripts/performance/postgres-workload.ts',
    'scripts/performance/production-concurrency.ts', 'scripts/performance/postgres-fixtures.ts', 'scripts/performance/verify-list-search.ts', 'scripts/performance/measurement.ts',
    'api/src/production-order-list-routes.ts', 'api/src/production-order-list-query.ts', 'api/src/production-pushed-at.ts',
    'api/src/quote-list-routes.ts', 'api/src/quote-list-query.ts', 'api/src/related-order-status.ts',
    'api/src/list-conditional-counts.ts', 'api/src/list-facet-counts.ts', 'api/src/list-people-options.ts',
    'api/src/labor-list-routes.ts', 'api/src/labor-list-query.ts', 'api/src/list-column-filters.ts', 'package-lock.json',
    ...(await readdir(path.join(root, 'db/migrations'))).filter(file => file.endsWith('.sql')).map(file => `db/migrations/${file}`),
  ]
  const sourceHashes = Object.fromEntries(await Promise.all(sources.map(async file => [
    file, createHash('sha256').update(await readFile(path.join(root, file))).digest('hex'),
  ])))
  result = {
    schemaVersion: 1, createdAt: new Date().toISOString(), options, node: process.version, sourceHashes,
    methodology: {
      queryPhases: '真实pool.query的墙钟耗时，包含连接池等待、本机传输与数据库执行；同阶段并发区间取并集',
      request: '真实列表路由进程内调用，包含会话、权限、查询、映射及序列化，不含HTTP或浏览器',
      cache: '完整迁移和合成建样后ANALYZE；预热后串行重复，不清系统或数据库缓存',
      boundary: '串行与并发分别测量；并发使用最多5个不同管理员合成身份，不代表真实角色分布、普通电脑或公网容量',
      phases: '阶段分位不可相加；筛选候选与人员读取同组；没有人为延迟',
    },
    ...await measurePostgresLists(options, process.env),
  }
} catch {
  result = { schemaVersion: 1, ok: false, error: 'isolated_list_measurement_failed' }
}
await writeFile(destination, JSON.stringify(result, null, 2), { flag: 'wx' })
process.exitCode = result.ok ? 0 : 1
