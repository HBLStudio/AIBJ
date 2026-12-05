import { Activity, History, RefreshCw, Settings2, ShieldCheck, Users, Workflow } from 'lucide-react'
import type { KeyboardEvent } from 'react'

export type OpsTab = 'monitor' | 'tasks' | 'audit' | 'people' | 'settings'
export type OpsTasksSubTab = 'queue' | 'collaboration' | 'scheduled'

export const operationsTabs = [
  { id: 'monitor', label: '运行监控', icon: Activity, description: '查看服务器资源、接口完成耗时、数据库、服务心跳与实时趋势。' },
  { id: 'tasks', label: '任务与协作', icon: Workflow, description: '处理后台队列异常、供应商协作外发与定时维护任务。' },
  { id: 'audit', label: '审计与追溯', icon: History, description: '按业务单据查看单据关系图与全链路履历、检索系统全局日志与合同导出归档。' },
  { id: 'people', label: '人员与权限', icon: Users, description: '管理在职人员角色、工作台范围、默认报价员与权限申请。' },
  { id: 'settings', label: '系统配置', icon: Settings2, description: '维护运行参数，查看系统接入状态与运行环境概览。' },
] satisfies Array<{ id: OpsTab; label: string; icon: typeof Activity; description: string }>

const LEGACY_TAB_MAP: Record<string, OpsTab> = {
  health: 'tasks',
  collaboration: 'tasks',
  records: 'audit',
}

export function initialOperationsTab(search: string): OpsTab {
  const view = new URLSearchParams(search).get('view') ?? ''
  const mapped = LEGACY_TAB_MAP[view] ?? view
  return operationsTabs.find((item) => item.id === mapped)?.id ?? 'monitor'
}

export function initialOperationsTasksSubTab(search: string): OpsTasksSubTab {
  const params = new URLSearchParams(search)
  const sub = params.get('sub')
  if (sub === 'queue' || sub === 'collaboration' || sub === 'scheduled') return sub
  if (params.get('view') === 'collaboration') return 'collaboration'
  return 'queue'
}

export function OperationsMonitoringNavigation({
  tab,
  onSelect,
  loading,
  onRefresh,
  badges,
}: {
  tab: OpsTab
  onSelect: (tab: OpsTab) => void
  loading: boolean
  onRefresh: () => void
  badges?: Partial<Record<OpsTab, number>>
}) {
  const selected = operationsTabs.find((item) => item.id === tab)!
  const keydown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? operationsTabs.length - 1
      : event.key === 'ArrowRight' ? (index + 1) % operationsTabs.length
        : event.key === 'ArrowLeft' ? (index + operationsTabs.length - 1) % operationsTabs.length : null
    if (target === null) return
    event.preventDefault()
    onSelect(operationsTabs[target].id)
    document.getElementById(`operations-tab-${operationsTabs[target].id}`)?.focus()
  }
  return <header className="min-w-0 overflow-hidden rounded-lg border border-[#dce5e6] bg-white">
    <div className="flex items-center justify-between gap-3 px-4 py-4 sm:px-5">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-[#087f68]"><ShieldCheck size={14} aria-hidden="true" />运维中心</p>
        <h1 className="mt-1 text-xl font-semibold text-[#263c43]">{selected.label}</h1>
        <p className="mt-1 text-sm leading-6 text-[#607078]">{selected.description}</p>
      </div>
      {tab !== 'monitor' && <button type="button" onClick={onRefresh} disabled={loading} title="刷新当前模块数据" aria-label="刷新当前模块数据" className="grid size-9 shrink-0 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /></button>}
    </div>
    <div className="overflow-x-auto border-t border-[#edf1f2] px-2 sm:px-3">
      <div role="tablist" aria-label="运维功能" className="flex w-max min-w-full gap-1">
        {operationsTabs.map((item, index) => {
          const badge = badges?.[item.id] ?? 0
          const active = tab === item.id
          return <button
            id={`operations-tab-${item.id}`}
            key={item.id}
            type="button"
            role="tab"
            aria-label={badge > 0 ? `${item.label}（${badge}）` : item.label}
            aria-controls={`operations-panel-${item.id}`}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onKeyDown={(event) => keydown(event, index)}
            onClick={() => onSelect(item.id)}
            className={`my-2 flex h-10 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-semibold transition-colors ${active ? 'bg-[#087f68] text-white' : 'text-[#607078] hover:bg-[#f4f8f7] hover:text-[#087f68]'}`}
          >
            <item.icon size={16} aria-hidden="true" />
            <span>{item.label}</span>
            {badge > 0 && <span className={`inline-flex min-w-5 items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums leading-none ${active ? 'bg-white/20 text-white' : 'bg-[#fff2ee] text-[#a94a36]'}`}>{badge > 99 ? '99+' : badge}</span>}
          </button>
        })}
      </div>
    </div>
  </header>
}
