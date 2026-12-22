import { useEffect, useRef, useState, type ComponentType, type ReactNode, type SVGProps } from 'react'
import type { WorkspaceTestScope } from './useWorkspaceTestScope'

export type WorkspaceStatusTab = {
  value: string
  label: string
  count: number
  tone?: 'warning' | 'danger'
  disabled?: boolean
  title?: string
  groupStart?: boolean
  className?: string
  icon?: ComponentType<SVGProps<SVGSVGElement> & { size?: number }>
}

export function WorkspaceStatusBar({
  primary,
  secondaryLabel,
  secondary = [],
  selected,
  onChange,
  secondarySelected = selected,
  onSecondaryChange,
  label,
  action,
  personalSlot,
  countsUnavailable = false,
  className = '',
  compactSecondary = false,
  testScope,
}: {
  primary: WorkspaceStatusTab[]
  secondaryLabel: string
  secondary?: WorkspaceStatusTab[]
  selected: string
  onChange: (value: string) => void
  secondarySelected?: string
  onSecondaryChange?: (value: string) => void
  label: string
  action?: ReactNode
  personalSlot?: ReactNode
  countsUnavailable?: boolean
  className?: string
  compactSecondary?: boolean
  testScope?: WorkspaceTestScope
}) {
  const [expanded, setExpanded] = useState(false)
  const primaryRef = useRef<HTMLDivElement>(null)
  const secondaryRef = useRef<HTMLDivElement>(null)
  const primarySelected = testScope?.active ? 'scope:test' : selected
  useEffect(() => {
    const primaryGroup = primaryRef.current
    if (!compactSecondary || !primaryGroup || primaryGroup.scrollWidth <= primaryGroup.clientWidth) return
    primaryGroup.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [compactSecondary, primarySelected])
  useEffect(() => {
    if (!compactSecondary || expanded || window.innerWidth >= 1024) return
    const group = secondaryRef.current
    const active = group?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (group && active) {
      const bounds = group.getBoundingClientRect(), target = active.getBoundingClientRect()
      group.scrollLeft += target.left - bounds.left - Math.max(0, (bounds.width - target.width) / 2)
    }
  }, [compactSecondary, expanded, secondarySelected])
  const buttonClass = 'inline-flex h-9 shrink-0 items-center gap-2 rounded-control px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2'
  const primaryTabs = testScope ? [...primary, { value: 'scope:test', label: '测试数据', count: testScope.count ?? 0 }] : primary
  return <section data-workspace-status-bar aria-label={label} className={`shrink-0 rounded-card border border-border bg-surface ${className}`}>
    <div className={'flex flex-wrap items-start gap-1 border-b border-border px-3 py-1.5 ' + (compactSecondary && personalSlot ? 'lg:flex-nowrap' : '')}>
      <div ref={primaryRef} data-workspace-primary className={'flex min-w-0 items-center gap-1 ' + (compactSecondary ? 'flex-1 flex-nowrap overflow-x-auto min-[55rem]:flex-wrap min-[55rem]:overflow-visible lg:flex-initial' : 'flex-wrap')}>
      {primaryTabs.map(({ value, label: tabLabel, count, icon: Icon, disabled, title, tone }) => <button
        key={value}
        type="button"
        aria-pressed={!disabled && primarySelected === value}
        disabled={disabled}
        title={title}
        onClick={() => {
          if (!disabled && primarySelected === value) return
          if (value === 'scope:test') testScope?.onChange(true)
          else if (testScope?.active) testScope.onChange(false, () => onChange(value))
          else onChange(value)
        }}
        className={`${buttonClass} ${disabled ? 'cursor-default text-muted' : primarySelected === value ? tone === 'danger' ? 'bg-danger-surface font-medium text-danger' : tone === 'warning' ? 'bg-warning-surface font-medium text-warning' : 'bg-brand-surface font-medium text-brand' : 'text-muted hover:bg-surface-muted hover:text-ink-strong'}`}
      >
        {Icon ? <Icon size={15} aria-hidden={true} /> : null}
        <span>{tabLabel}</span>
        <strong
          aria-hidden={testScope?.active && value !== 'scope:test' || undefined}
          aria-label={(value === 'scope:test' ? testScope?.count === undefined : countsUnavailable) ? '数量暂不可用' : undefined}
          className={`ml-1 text-base font-semibold tabular-nums ${testScope?.active && value !== 'scope:test' ? 'invisible' : ''}`}
        >{(value === 'scope:test' ? testScope?.count === undefined : countsUnavailable) ? '—' : count}</strong>
      </button>)}
      </div>
      {personalSlot && <div className="order-last flex min-w-0 basis-full items-center lg:order-none lg:min-w-56 lg:flex-1 lg:basis-0 lg:has-[[data-personal-view-item]]:min-w-80">{personalSlot}</div>}
      {action && <div className="ml-auto shrink-0">{action}</div>}
    </div>
    {secondary.length > 0 ? <div className="flex items-start gap-3 px-4 py-2">
      <div className="shrink-0"><span className="block py-2 text-xs text-muted">{secondaryLabel}</span>{compactSecondary && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="rounded px-1 py-1 text-xs text-brand focus-visible:ring-2 focus-visible:ring-focus lg:hidden">{expanded ? '收起流程' : '全部流程'}</button>}</div>
      <div ref={secondaryRef} role="group" aria-label={secondaryLabel} className={'flex min-w-0 gap-2 ' + (compactSecondary && !expanded ? 'flex-1 flex-nowrap overflow-x-auto py-1 lg:flex-wrap lg:overflow-visible lg:py-0' : 'flex-wrap')}>
        {secondary.map(({ value, label: tabLabel, count, tone, groupStart, className: tabClassName }) => <span key={value} className={groupStart ? 'inline-flex shrink-0 items-center gap-2' : 'contents'}>
          {groupStart && <span role="separator" aria-orientation="vertical" className="mx-1 h-5 border-l border-border-strong" />}
          <button
            type="button"
            aria-pressed={secondarySelected === value}
            onClick={() => {
              if (onSecondaryChange) onSecondaryChange(secondarySelected === value ? '' : value)
              else if (secondarySelected !== value) onChange(value)
            }}
            className={`inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-control border px-2.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 ${secondarySelected === value ? tone === 'danger' ? 'border-danger bg-danger-surface font-medium text-danger' : tone === 'warning' ? 'border-warning-border bg-warning-surface font-medium text-warning' : 'border-brand bg-brand-surface font-medium text-brand' : 'border-transparent bg-surface-muted text-text hover:border-border-strong hover:bg-brand-surface'} ${tabClassName ?? ''}`}
          >
            <span>{tabLabel}</span>
            <strong aria-label={countsUnavailable ? '数量暂不可用' : undefined} className={`inline-flex min-w-5 items-center justify-center rounded px-1 text-xs font-semibold tabular-nums ${!countsUnavailable && count > 0 ? tone === 'danger' ? 'bg-danger-surface text-danger' : tone === 'warning' ? 'bg-warning-surface text-warning' : 'bg-brand-surface text-brand' : 'text-muted'}`}>{countsUnavailable ? '—' : count}</strong>
          </button>
        </span>)}
      </div>
    </div> : null}
  </section>
}
