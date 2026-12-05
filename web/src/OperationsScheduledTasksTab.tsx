import { useCallback, useEffect, useRef, useState } from 'react'
import { CalendarClock, CheckCircle2, Clock3, RefreshCw, RotateCcw } from 'lucide-react'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { LoadingStatus } from './LoadingStatus'
import { formatDateTime } from './OperationsFormat'

export type ScheduledTaskSummary = {
  key: string
  jobType: string
  label: string
  description: string
  schedule: string
  enabled: boolean
  status: string
  running: boolean
  lastRunAt: string | null
  nextRunAt: string | null
  lastError: string | null
  resultSummary: string | null
  canTrigger: boolean
}

const STATUS_BADGES: Record<string, { label: string; cls: string }> = {
  completed: { label: '最近成功', cls: 'border-[#b9d8cf] bg-[#eef8f5] text-[#0f5c4c]' },
  pending: { label: '已排期', cls: 'border-[#dce5e6] bg-[#f8fafb] text-[#40525b]' },
  running: { label: '运行中', cls: 'border-[#f0d6ad] bg-[#fffaf2] text-[#825e2d]' },
  retrying: { label: '重试中', cls: 'border-[#f0d6ad] bg-[#fffaf2] text-[#825e2d]' },
  dead_letter: { label: '最近失败', cls: 'border-[#f4c8be] bg-[#fff7f5] text-[#a94a36]' },
  disabled: { label: '未启用', cls: 'border-[#dce5e6] bg-[#f8fafb] text-[#7c8c92]' },
  idle: { label: '尚未运行', cls: 'border-[#dce5e6] bg-[#f8fafb] text-[#607078]' },
}

export function OperationsScheduledTasksTab({ refreshSeq = 0 }: { refreshSeq?: number }) {
  const [tasks, setTasks] = useState<ScheduledTaskSummary[]>([])
  const [generatedAt, setGeneratedAt] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [triggeringKey, setTriggeringKey] = useState<string | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  const load = useCallback(async () => {
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setLoading(true)
    setError(null)
    try {
      const payload = await requestJson<{ generatedAt: string; tasks: ScheduledTaskSummary[] }>('/api/admin/scheduled-tasks', { signal: controller.signal })
      if (controller.signal.aborted || !mountedRef.current) return
      setTasks(payload.tasks ?? [])
      setGeneratedAt(payload.generatedAt ?? null)
    } catch (reason) {
      if (controller.signal.aborted || !mountedRef.current) return
      setError(readableApiError(reason, '定时任务状态暂时不可用，请稍后重试。'))
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
        if (!controller.signal.aborted && mountedRef.current) setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void load()
    return () => {
      mountedRef.current = false
      controllerRef.current?.abort()
    }
  }, [load, refreshSeq])

  const triggerTask = async (task: ScheduledTaskSummary) => {
    if (task.key !== 'contact_sync') return
    setTriggeringKey(task.key)
    setError(null)
    try {
      await requestJson('/api/admin/contact-sync', { method: 'POST' })
      if (!mountedRef.current) return
      await load()
    } catch (reason) {
      if (!mountedRef.current) return
      setError(readableApiError(reason, '触发任务失败，请稍后重试。'))
    } finally {
      if (mountedRef.current) setTriggeringKey(null)
    }
  }

  if (loading && !tasks.length) {
    return <div className="rounded-lg border border-dashed border-[#cfdcdf] bg-white px-4 py-12 text-center text-sm text-[#607078]"><LoadingStatus>正在加载定时任务...</LoadingStatus></div>
  }

  return <div className="space-y-4">
    {error && <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2 text-sm text-[#a94a36]"><span>{error}</span><button type="button" onClick={() => void load()} title="重试加载" aria-label="重试加载" className="grid size-8 shrink-0 place-items-center rounded-md border border-[#e6aa9c] bg-white hover:bg-[#fff7f5]"><RotateCcw size={14} /></button></div>}
    <section className="rounded-lg border border-[#dce5e6] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.035)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf1f2] px-4 py-3">
        <div className="flex items-center gap-2">
          <CalendarClock size={17} className="text-[#087f68]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#2a3c45]">系统定时与维护任务</h2>
        </div>
        {generatedAt && <span className="text-xs text-[#607078]">更新于 {new Date(generatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>}
      </div>
      <div className="divide-y divide-[#edf1f2]">
        {tasks.map((task) => {
          const badge = STATUS_BADGES[task.status] ?? STATUS_BADGES.idle
          return <article key={task.key} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-[#263c43]">{task.label}</h3>
                <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${badge.cls}`}>{badge.label}</span>
                <span className="inline-flex items-center gap-1 text-xs text-[#607078]"><Clock3 size={12} aria-hidden="true" />{task.schedule}</span>
              </div>
              <p className="text-xs leading-5 text-[#607078]">{task.description}</p>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-[#40525b]">
                <span>上次运行：{task.lastRunAt ? formatDateTime(task.lastRunAt) : '暂无记录'}</span>
                <span>下次计划：{task.nextRunAt ? formatDateTime(task.nextRunAt) : (task.enabled ? '由 Worker 自动排期' : '未启用')}</span>
              </div>
              {task.resultSummary && <p className="flex items-center gap-1 text-xs text-[#0f5c4c]"><CheckCircle2 size={13} aria-hidden="true" />{task.resultSummary}</p>}
              {task.lastError && <p className="text-xs text-[#a94a36]">最近错误：{task.lastError}</p>}
            </div>
            {task.canTrigger && <button
              type="button"
              disabled={!task.enabled || task.running || triggeringKey !== null}
              onClick={() => void triggerTask(task)}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-[#dce5e6] bg-white px-3 text-xs font-semibold text-[#087f68] hover:border-[#8fbcb0] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw size={14} className={task.running || triggeringKey === task.key ? 'animate-spin' : ''} />
              {task.running || triggeringKey === task.key ? '运行中…' : '立即执行'}
            </button>}
          </article>
        })}
      </div>
    </section>
  </div>
}
