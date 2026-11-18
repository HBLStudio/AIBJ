import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import type { MonitorCheck, SystemMonitoringSnapshot } from '../../shared/system-monitoring.js'
import { requireSuperAdmin, sendAdminAccessError } from './admin-access.js'
import { createRuntimeTelemetry, shouldMeasureRequest } from './runtime-telemetry.js'
import { readMonitoringDatabase } from './system-monitoring-database.js'
import { readDeploymentChecks, readMonitoringDisk } from './system-monitoring-files.js'

function summarize(checks: MonitorCheck[]): SystemMonitoringSnapshot['status'] {
  const failed = checks.filter(check => check.state === 'problem')
  if (failed.length) return { level: 'problem', title: '运行异常', detail: failed.map(check => check.label).join('、') + '需要检查。' }
  const attention = checks.filter(check => check.state === 'attention')
  if (attention.length) return { level: 'attention', title: '需要关注', detail: attention.map(check => check.label).join('、') + '有待核对。' }
  if (checks.some(check => check.state === 'unknown')) return { level: 'unknown', title: '部分指标未接入', detail: '已取得的运行指标见下方，未取得的检查不视为正常。' }
  return { level: 'ok', title: '运行正常', detail: '本机服务、资源与任务检查均正常；公网可达性请结合独立运行验收。' }
}

export function registerSystemMonitoringRoutes(
  app: FastifyInstance, config: AppConfig, pool: Pool | null,
  activity: () => { active: number; sseConnections: number },
  sources = { deployment: readDeploymentChecks, disk: readMonitoringDisk },
) {
  const telemetry = createRuntimeTelemetry()
  type DatabaseSnapshot = Awaited<ReturnType<typeof readMonitoringDatabase>>
  let cached: { at: number; value: DatabaseSnapshot } | null = null
  let pending: Promise<DatabaseSnapshot> | null = null
  app.addHook('onResponse', async (request, reply) => {
    if (shouldMeasureRequest(request.url)) {
      try { telemetry.recordResponse(reply.elapsedTime, reply.statusCode) } catch { /* diagnostics cannot affect a business response */ }
    }
  })
  app.addHook('onClose', async () => { telemetry.close() })

  const simulationStillAuthorized = async (session: { userId: string | null; actingAsRole?: string | null } | null) => {
    if (!session?.actingAsRole) return true
    if (!session.userId) return false
    const actual = await pool!.query(
      `SELECT 1 AS monitoring_admin
         FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
        WHERE ra.user_id = $1 AND ra.is_active = true AND r.code = 'super_admin'
        LIMIT 1`,
      [session.userId],
    )
    return actual.rows.length > 0
  }

  const databaseSnapshot = async () => {
    if (cached && Date.now() - cached.at < 5000) return cached.value
    if (!pending) {
      pending = readMonitoringDatabase(pool!).then(value => {
        cached = { at: Date.now(), value }
        return value
      }).finally(() => { pending = null })
    }
    return pending
  }

  const collect = async (data: DatabaseSnapshot): Promise<SystemMonitoringSnapshot> => {
    // Read time-sensitive heartbeats after database and authorization waits.
    // Only database aggregates are cached; old heartbeats are never re-stamped.
    const [deployment, disk] = await Promise.all([sources.deployment(config), sources.disk(config.BUSINESS_DATA_DIR)])
    if (data.database.state === 'problem') app.log.warn({ event: 'system_monitoring_database_unavailable' }, 'Read-only monitoring collection failed')
    const current = activity()
    const runtime = telemetry.snapshot(current.active, current.sseConnections, data.tasks?.active ?? null)
    const checks: MonitorCheck[] = [
      { key: 'api', label: '接口服务', state: 'ok', detail: '当前接口服务已响应本次监控读取。' },
      { key: 'database', label: '数据库', state: data.database.state, detail: data.database.state === 'problem' ? '运行汇总暂时读取失败，未将缺失值计为零。' : data.database.state === 'attention' ? '存在连接或业务锁等待，请结合耗时检查。' : '只读运行汇总已取得。' },
      ...deployment,
    ]
    const memoryPercent = runtime.host.memoryTotalBytes > 0 ? runtime.host.memoryUsedBytes / runtime.host.memoryTotalBytes * 100 : null
    checks.push({ key: 'memory', label: '主机内存', state: memoryPercent === null ? 'unknown' : memoryPercent >= 95 ? 'problem' : memoryPercent >= 85 ? 'attention' : 'ok', detail: memoryPercent === null ? '暂时无法取得内存容量。' : `当前使用 ${memoryPercent.toFixed(1)}%。` })
    const diskPercent = disk && disk.totalBytes > 0 ? disk.availableBytes / disk.totalBytes * 100 : null
    checks.push({ key: 'disk', label: '业务资料磁盘', state: diskPercent === null ? 'unknown' : diskPercent < 5 ? 'problem' : diskPercent < 15 ? 'attention' : 'ok', detail: diskPercent === null ? '暂时无法读取业务资料所在磁盘。' : `当前可用 ${diskPercent.toFixed(1)}%。` })
    const tasks = data.tasks
    checks.push({
      key: 'tasks', label: '后台任务', state: !tasks ? 'unknown' : tasks.deadLetterLast24h > 0 || (tasks.oldestActiveAgeSeconds ?? 0) >= 1800 ? 'problem' : tasks.retrying > 0 || tasks.deadLetter > 0 ? 'attention' : 'ok',
      detail: !tasks ? '暂时无法取得队列汇总。' : `当前排队及处理中 ${tasks.active} 条，近24小时新增失败 ${tasks.deadLetterLast24h} 条。`,
    })
    if (runtime.http.errors5xx > 0) checks.push({ key: 'http-errors', label: '接口服务错误', state: 'attention', detail: `统计窗口内出现 ${runtime.http.errors5xx} 次服务错误。` })
    return {
      generatedAt: new Date().toISOString(), refreshIntervalSeconds: 10, retentionMinutes: 15,
      status: summarize(checks), checks,
      runtime: { ...runtime.runtime, releaseId: config.AIBJ_RELEASE_ID ?? null, nodeVersion: process.version },
      host: { ...runtime.host, disk }, process: runtime.process, http: runtime.http,
      database: data.database, tasks, history: runtime.history,
    }
  }

  app.get('/api/admin/system-monitoring', async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const access = await requireSuperAdmin(request, config, pool)
    if (access.status !== 200) return sendAdminAccessError(request, reply, access.status)
    try {
      if (!await simulationStillAuthorized(access.session)) return sendAdminAccessError(request, reply, 403)
      const data = await databaseSnapshot()
      // A shared collection may wait for a connection or a statement. Permission
      // must still be current when this request receives the result.
      const current = await requireSuperAdmin(request, config, pool)
      if (current.status !== 200) return sendAdminAccessError(request, reply, current.status)
      if (!await simulationStillAuthorized(current.session)) return sendAdminAccessError(request, reply, 403)
      return await collect(data)
    } catch {
      request.log.warn('System monitoring snapshot unavailable')
      return reply.code(503).send({ error: 'system_monitoring_unavailable', requestId: request.id })
    }
  })
}
