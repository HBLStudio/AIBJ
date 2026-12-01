import { Activity, History, RefreshCw, Send, Settings2, ShieldCheck, Users, Workflow } from 'lucide-react'
import type { KeyboardEvent } from 'react'

export type OpsTab = 'health' | 'monitor' | 'records' | 'people' | 'settings' | 'collaboration'

export const operationsTabs = [
  { id: 'health', label: '同步', icon: Workflow, description: '查看同步排队、自动重试与需人工处理的失败。' },
  { id: 'monitor', label: '系统监控', icon: Activity, description: '查看服务器资源、接口完成耗时、数据库与后台运行状态。' },
  { id: 'records', label: '记录履历', icon: History, description: '按业务记录追溯操作、审批和同步经过。' },
  { id: 'people', label: '人员', icon: Users, description: '管理在职人员、工作台范围与权限申请。' },
  { id: 'settings', label: '系统配置', icon: Settings2, description: '维护系统运行参数。修改后请在当前页面保存。' },
  { id: 'collaboration', label: '供应商协作', icon: Send, description: '按授权逐笔回补合同协作资料。' },
] satisfies Array<{ id: OpsTab; label: string; icon: typeof Activity; description: string }>

export function initialOperationsTab(search: string): OpsTab {
  const view = new URLSearchParams(search).get('view')
  return operationsTabs.find(t => t.id === view)?.id ?? 'health'
}

export function OperationsMonitoringNavigation({ tab, onSelect, loading, onRefresh }: {
  tab: OpsTab; onSelect: (tab: OpsTab) => void; loading: boolean; onRefresh: () => void
}) {
  const selected = operationsTabs.find(t => t.id === tab)!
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
      {tab !== 'monitor' && tab !== 'collaboration' && <button type="button" onClick={onRefresh} disabled={loading} title="刷新运维数据" aria-label="刷新运维数据" className="grid size-9 shrink-0 place-items-center rounded-md border border-[#dce5e6] bg-white text-[#607078] hover:border-[#8fbcb0] hover:text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50"><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /></button>}
    </div>
    <div className="overflow-x-auto border-t border-[#edf1f2] px-2 sm:px-3">
      <div role="tablist" aria-label="运维功能" className="flex w-max min-w-full gap-1">
        {operationsTabs.map((item, index) => <button id={`operations-tab-${item.id}`} key={item.id} type="button" role="tab" aria-label={item.label} aria-controls={`operations-panel-${item.id}`} aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1} onKeyDown={event => keydown(event, index)} onClick={() => onSelect(item.id)} className={`my-2 flex h-10 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-semibold ${tab === item.id ? 'bg-[#087f68] text-white' : item.id === 'monitor' ? 'bg-[#eef8f5] text-[#087f68] hover:bg-[#d5eadc]' : 'text-[#607078] hover:bg-[#f8fafb] hover:text-[#087f68]'}`}>
          <item.icon size={16} aria-hidden="true" />{item.label}
        </button>)}
      </div>
    </div>
  </header>
}
