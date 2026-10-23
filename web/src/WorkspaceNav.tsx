import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { BarChart3, ChevronDown, Database, GitBranch, ServerCog, Settings, ShieldCheck } from 'lucide-react'
import { splitWorkspaceNav, workspacePaths, type WorkspaceId, type WorkspaceItem } from './workspaceCatalog'

const adminIcons: Partial<Record<WorkspaceId, typeof Database>> = {
  data: Database,
  operations: ServerCog,
  overview: BarChart3,
  workflow: GitBranch,
  settings: Settings,
}

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2'

function navLinkClass(active: boolean) {
  return `inline-flex h-9 shrink-0 items-center rounded-md px-2.5 text-sm font-semibold transition ${
    active ? 'bg-brand-surface text-brand-ink' : 'text-text hover:bg-surface hover:text-brand-ink'
  } ${focusRing}`
}

export function WorkspaceNav({
  workspaces,
  activeId,
}: {
  workspaces: WorkspaceItem[]
  activeId: WorkspaceId
}) {
  const { business, admin } = splitWorkspaceNav(workspaces)
  const [open, setOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const activeAdmin = admin.find((item) => item.id === activeId)

  useEffect(() => {
    if (!open) return
    const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
    // Move focus into the menu so keyboard users can navigate it.
    ;(items().find((el) => el.getAttribute('aria-current') === 'page') ?? items()[0])?.focus()

    const handlePointerDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
        return
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      const list = items()
      if (!list.length) return
      event.preventDefault()
      const index = list.indexOf(document.activeElement as HTMLElement)
      const next = event.key === 'ArrowDown' ? (index + 1) % list.length : (index - 1 + list.length) % list.length
      list[next]?.focus()
    }
    window.addEventListener('mousedown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('mousedown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  if (!business.length && !admin.length) return null

  return (
    <div className="flex shrink-0 items-center gap-1">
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
      {business.length > 0 && admin.length > 0 && <span className="mx-1 hidden h-7 w-px bg-border sm:block" aria-hidden="true" />}
      {admin.length === 1 && (
        <nav aria-label="管理工作台">
          <Link
            to={workspacePaths[admin[0]!.id]}
            aria-current={admin[0]!.id === activeId ? 'page' : undefined}
            className={navLinkClass(admin[0]!.id === activeId)}
          >
            {admin[0]!.name}
          </Link>
        </nav>
      )}
      {admin.length > 1 && (
        <div ref={menuRef} className="relative flex items-center">
          <button
            ref={buttonRef}
            type="button"
            aria-label={`管理工作台${activeAdmin ? `：当前 ${activeAdmin.name}` : ''}`}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            onClick={() => setOpen((value) => !value)}
            className={`group inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-sm font-semibold transition ${
              activeAdmin ? 'bg-brand-surface text-brand-ink' : 'text-text hover:bg-surface hover:text-brand-ink'
            } ${focusRing}`}
          >
            <span className="max-w-[120px] truncate">{activeAdmin?.name ?? '管理'}</span>
            <ChevronDown size={15} aria-hidden="true" className={`shrink-0 text-[#79837d] transition ${open ? 'rotate-180' : ''}`} />
          </button>
          {open && (
            <div
              id={menuId}
              role="menu"
              aria-label="管理工作台"
              className="ui-menu absolute left-0 top-[calc(100%+8px)] z-40 w-72 rounded-card border border-border bg-surface p-1.5 shadow-popover"
            >
              <p className="px-2.5 pb-1.5 pt-1 text-[10px] font-semibold tracking-[0.12em] text-subtle" aria-hidden="true">
                管理工作台
              </p>
              {admin.map((item) => {
                const Icon = adminIcons[item.id] ?? Database
                const active = item.id === activeId
                return (
                  <Link
                    role="menuitem"
                    key={item.id}
                    to={workspacePaths[item.id]}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setOpen(false)}
                    className={`flex w-full items-center gap-3 rounded-control px-2.5 py-2.5 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${
                      active ? 'bg-brand-surface text-brand-ink' : 'text-text hover:bg-surface-muted focus-visible:bg-surface-muted'
                    }`}
                  >
                    <div className={`grid size-8 place-items-center rounded-control ${active ? 'bg-surface text-brand' : 'bg-surface-muted text-muted'}`} aria-hidden="true">
                      <Icon size={16} />
                    </div>
                    <span className="min-w-0 flex-1 text-sm font-semibold">{item.name}</span>
                    {active && <ShieldCheck size={15} aria-hidden="true" />}
                  </Link>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
