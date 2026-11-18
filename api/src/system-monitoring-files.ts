import { open, stat, statfs } from 'node:fs/promises'
import path from 'node:path'
import type { AppConfig } from '../../shared/config.js'
import type { MonitorCheck, SystemMonitoringSnapshot } from '../../shared/system-monitoring.js'

async function readBounded(file: string, limit = 64 * 1024) {
  const handle = await open(file, 'r')
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.size > limit) throw new Error('monitoring_file_too_large')
    const buffer = Buffer.alloc(limit + 1)
    let size = 0
    while (size < buffer.length) {
      const read = await handle.read(buffer, size, buffer.length - size, size)
      if (read.bytesRead === 0) break
      size += read.bytesRead
    }
    if (size > limit) throw new Error('monitoring_file_too_large')
    return { text: buffer.subarray(0, size).toString('utf8'), mtimeMs: info.mtimeMs }
  } finally { await handle.close() }
}

export function heartbeatCheck(expectedPid: number, content: string, ageSeconds: number): MonitorCheck {
  const check = { key: 'worker', label: '后台任务服务' }
  if (!Number.isInteger(expectedPid) || expectedPid <= 0 || content.trim() !== String(expectedPid)) {
    return { ...check, state: 'problem', detail: '后台服务心跳与当前发布实例不一致。' }
  }
  if (!Number.isFinite(ageSeconds) || ageSeconds < -5) return { ...check, state: 'unknown', detail: '心跳时间无法核对，请检查主机时钟。' }
  if (ageSeconds > 45) return { ...check, state: 'problem', detail: `已 ${Math.floor(ageSeconds)} 秒没有更新心跳。` }
  return { ...check, state: 'ok', detail: `${Math.max(0, Math.floor(ageSeconds))} 秒前更新心跳。` }
}

export function watcherCheck(data: Record<string, unknown>, releaseId: string, now = Date.now()): MonitorCheck {
  const age = (now - Date.parse(String(data.updatedAt ?? ''))) / 1000
  const check = { key: 'watcher', label: '运行守护' }
  if (data.releaseId !== releaseId) return { ...check, state: 'problem', detail: '守护记录与当前活动版本不一致。' }
  if (!Number.isFinite(age) || age < -30) return { ...check, state: 'unknown', detail: '无法核对守护记录的更新时间。' }
  if (data.status !== 'healthy' || data.consecutiveFailures !== 0 || age > 120) {
    return { ...check, state: 'problem', detail: age > 120 ? '守护状态超过两分钟未更新。' : '守护服务正在恢复或报告异常，请检查运行记录。' }
  }
  return { ...check, state: 'ok', detail: `${Math.max(0, Math.floor(age))} 秒前确认运行正常。` }
}

export async function readDeploymentChecks(config: AppConfig, root = process.cwd()): Promise<MonitorCheck[]> {
  if (!config.AIBJ_RELEASE_ID) return [
    { key: 'release', label: '发布版本', state: 'unknown', detail: '本地开发实例未接入生产发布状态。' },
    { key: 'worker', label: '后台任务服务', state: 'unknown', detail: '本地开发实例未接入发布心跳。' },
    { key: 'watcher', label: '运行守护', state: 'unknown', detail: '本地开发实例未接入生产守护。' },
  ]
  const statePath = path.join(root, 'deploy', 'state.json')
  try {
    const state = JSON.parse((await readBounded(statePath)).text) as Record<string, unknown>
    const releaseId = typeof state.releaseId === 'string' && /^[a-z0-9_-]{1,128}$/i.test(state.releaseId) ? state.releaseId : null
    if (!releaseId) throw new Error('invalid_state')
    const checks: MonitorCheck[] = [{
      key: 'release', label: '发布版本', state: releaseId === config.AIBJ_RELEASE_ID ? 'ok' : 'attention',
      detail: releaseId === config.AIBJ_RELEASE_ID ? '接口实例与磁盘活动版本一致。' : '当前接口实例与活动版本不同，可能正在切流。',
    }]
    const [worker, watcher, transition] = await Promise.allSettled([
      (async () => {
        const readyPath = path.join(root, 'releases', releaseId, 'worker.ready')
        const ready = await readBounded(readyPath, 64)
        return heartbeatCheck(Number(state.workerPid), ready.text, (Date.now() - ready.mtimeMs) / 1000)
      })(),
      (async () => watcherCheck(JSON.parse((await readBounded(`${statePath}.watch.json`)).text), releaseId))(),
      stat(`${statePath}.transition.json`),
    ])
    checks.push(worker.status === 'fulfilled' ? worker.value : { key: 'worker', label: '后台任务服务', state: 'unknown', detail: '暂时无法读取当前实例心跳。' })
    checks.push(watcher.status === 'fulfilled' ? watcher.value : { key: 'watcher', label: '运行守护', state: 'unknown', detail: '暂时无法读取守护状态。' })
    const transitionMissing = transition.status === 'rejected' && (transition.reason as NodeJS.ErrnoException)?.code === 'ENOENT'
    checks.push({
      key: 'transition', label: '发布事务',
      state: transition.status === 'fulfilled' ? 'attention' : transitionMissing ? 'ok' : 'unknown',
      detail: transition.status === 'fulfilled' ? '存在尚未收敛的发布或恢复事务。' : transitionMissing ? '当前没有未完成的发布事务。' : '暂时无法核对发布事务。',
    })
    return checks
  } catch {
    return [{ key: 'release', label: '发布状态', state: 'unknown', detail: '暂时无法读取活动发布状态。' }]
  }
}

export async function readMonitoringDisk(directory: string): Promise<SystemMonitoringSnapshot['host']['disk']> {
  try {
    const disk = await statfs(directory)
    return { totalBytes: disk.blocks * disk.bsize, availableBytes: disk.bavail * disk.bsize }
  } catch { return null }
}
