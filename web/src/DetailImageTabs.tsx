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
            className={`h-8 rounded-md px-2.5 text-sm font-medium ${active ? 'bg-[#eaf8f3] text-[#087f68]' : enabled ? 'text-[#607078] hover:bg-[#f4f7f6]' : 'cursor-not-allowed text-[#b7c3c7]'}`}
          >
            {detailImageTabLabel(tab.label, tab.count)}
          </button>
        )
      })}
    </div>
  )
}
