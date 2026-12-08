import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { BriefcaseBusiness, Check, ChevronRight, Settings } from 'lucide-react'
import { HeaderCenterDrawer } from './HeaderCenterDrawer'
import { managementWorkspaceSections, splitWorkspaceNav, workspacePaths, type WorkspaceId, type WorkspaceItem } from './workspaceCatalog'

const linkClass = 'flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2'

export function MobileWorkspaceNav({ open, onClose, workspaces, activeId }: {
  open: boolean
  onClose: () => void
  workspaces: WorkspaceItem[]
  activeId: WorkspaceId | undefined
}) {
  const { business } = splitWorkspaceNav(workspaces)
  const managementSections = managementWorkspaceSections(workspaces)
  const settings = workspaces.find((item) => item.id === 'settings')

  return (
    <HeaderCenterDrawer open={open} ariaLabel="工作台导航" title="工作台" onClose={onClose}>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 pb-[max(16px,env(safe-area-inset-bottom))]">
        {business.length > 0 && <NavSection title="业务工作台" icon={<BriefcaseBusiness size={16} aria-hidden="true" />} items={business} activeId={activeId} onClose={onClose} />}
        {managementSections.map((section) => <NavSection key={section.label} title={section.label} icon={<ChevronRight size={16} aria-hidden="true" />} items={section.items} activeId={activeId} onClose={onClose} />)}
        {settings && <section className="mt-6 border-t border-border pt-4"><p className="mb-2 flex items-center gap-2 px-3 text-xs font-semibold tracking-wide text-muted"><Settings size={15} aria-hidden="true" />个人设置</p><NavLink item={settings} active={settings.id === activeId} onClose={onClose} /></section>}
      </div>
    </HeaderCenterDrawer>
  )
}

function NavSection({ title, icon, items, activeId, onClose }: { title: string; icon: ReactNode; items: WorkspaceItem[]; activeId: WorkspaceId | undefined; onClose: () => void }) {
  return <section className="mb-5"><p className="mb-2 flex items-center gap-2 px-3 text-xs font-semibold tracking-wide text-muted">{icon}{title}</p><nav aria-label={title} className="space-y-1">{items.map((item) => <NavLink key={item.id} item={item} active={item.id === activeId} onClose={onClose} />)}</nav></section>
}

function NavLink({ item, active, onClose }: { item: WorkspaceItem; active: boolean; onClose: () => void }) {
  return (
    <Link to={workspacePaths[item.id]} aria-current={active ? 'page' : undefined} onClick={onClose} className={`${linkClass} justify-between ${active ? 'bg-brand-surface font-semibold text-brand-ink' : 'text-text hover:bg-surface-muted hover:text-ink-strong'}`}>
      {item.name}
      {active && <Check size={16} aria-hidden="true" className="shrink-0 text-brand" />}
    </Link>
  )
}
