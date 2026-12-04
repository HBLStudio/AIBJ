import { Link } from 'react-router'
import { managementWorkspaceSections, splitWorkspaceNav, workspacePaths, type WorkspaceId, type WorkspaceItem } from './workspaceCatalog'

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2'

function navLinkClass(active: boolean) {
  return `inline-flex h-9 shrink-0 items-center rounded-md px-2.5 text-sm font-semibold transition ${
    active ? 'bg-brand-deep text-white underline decoration-brand-accent decoration-2 underline-offset-4' : 'text-text hover:bg-surface hover:text-brand-ink'
  } ${focusRing}`
}

export function WorkspaceNav({
  workspaces,
  activeId,
  collapseBelowXL = false,
}: {
  workspaces: WorkspaceItem[]
  activeId: WorkspaceId | undefined
  collapseBelowXL?: boolean
}) {
  const { business } = splitWorkspaceNav(workspaces)
  const managementSections = managementWorkspaceSections(workspaces)
  const managementItems = managementSections.flatMap((section) => section.items)

  if (!business.length && !managementItems.length) return null

  return (
    <div className={'hidden shrink-0 items-center gap-1 ' + (collapseBelowXL ? 'xl:flex' : 'md:flex')}>
      <span className="mr-1 hidden h-7 w-px bg-border sm:block" aria-hidden="true" />
      {business.length > 0 && (
        <nav aria-label="业务工作台" className="flex items-center gap-0.5">
          {business.map((item) => {
            const active = item.id === activeId
            return (
              <Link key={item.id} to={workspacePaths[item.id]} aria-current={active ? 'page' : undefined} className={navLinkClass(active)}>
                {item.name}
              </Link>
            )
          })}
        </nav>
      )}
      {business.length > 0 && managementItems.length > 0 && <span className="mx-1 hidden h-7 w-px bg-border sm:block" aria-hidden="true" />}
      {managementItems.length > 0 && (
        <nav aria-label="管理工作台" className="flex items-center gap-0.5">
          {managementItems.map((item) => {
            const active = item.id === activeId
            return <Link key={item.id} to={workspacePaths[item.id]} aria-current={active ? 'page' : undefined} className={navLinkClass(active)}>{item.name}</Link>
          })}
        </nav>
      )}
    </div>
  )
}
