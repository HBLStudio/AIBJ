import { detailImageTabLabel } from './detailImageSet'

export function DetailImageTabs<TabId extends string>({ label, tabs, selected, onSelect }: {
  label: string
  tabs: readonly { id: TabId; label: string; count: number; allowEmpty?: boolean }[]
  selected: TabId
  onSelect: (tab: TabId) => void
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center justify-center gap-1" role="tablist" aria-label={label}>
      {tabs.map((tab) => {
        const enabled = Boolean(tab.count || tab.allowEmpty)
        const active = selected === tab.id
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={!enabled}
            onClick={() => onSelect(tab.id)}
            className={`h-8 rounded-md px-2.5 text-sm font-medium ${active ? 'bg-brand-surface text-brand' : enabled ? 'text-muted hover:bg-surface-muted' : 'cursor-not-allowed text-[#b7c3c7]'}`}
          >
            {detailImageTabLabel(tab.label, tab.count)}
          </button>
        )
      })}
    </div>
  )
}
