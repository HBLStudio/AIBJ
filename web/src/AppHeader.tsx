import { lazy, Suspense, useState } from 'react'
import { ArrowLeft, ChevronRight, Menu, Settings, Sparkles } from 'lucide-react'
import { Link } from 'react-router'
import { PersonAvatar } from './PersonBadge'
import type { AdminPreviewUser } from './AdminUserSwitcher'
import { QuoteLegacySystemIdLink } from './QuoteLegacySystemIdLink'
import { LegacyRecordLink } from './LegacyRecordLink'
import { LaborUrgentChip } from './LaborUrgentChip'
import { LaborRelatedQuoteIdChip } from './LaborRelatedQuoteIdChip'
import { WorkspaceNav } from './WorkspaceNav'
import { MobileWorkspaceNav } from './MobileWorkspaceNav'
import { PAGE_SHELL_X } from './AppShell'
import type { WorkspaceId, workspaceCatalog } from './workspaceCatalog'
import type { AuthenticatedUser } from './App'
import { isMobileProductionClient } from '../../shared/production-media'
import type { BitableRecordReference } from './detailRecordId'

const AdminUserSwitcher = lazy(() => import('./AdminUserSwitcher').then(({ AdminUserSwitcher: control }) => ({ default: control })))
const HeaderInbox = lazy(() => import('./HeaderInbox').then(({ HeaderInbox: inbox }) => ({ default: inbox })))

type AppHeaderProps = {
  fillViewport: boolean
  isDetailPage: boolean
  onReturnToList: () => void
  activeWorkspace: WorkspaceId | undefined
  visibleWorkspaces: typeof workspaceCatalog
  currentUser: AuthenticatedUser | null
  previewUser: AdminPreviewUser | null
  onActingRoleSelect: (user: AdminPreviewUser | null) => Promise<void>
  currentRecordId: string | null
  currentSystemId: string | null
  currentBitableRecord: BitableRecordReference | null
  currentLaborLocalId: string | null
  currentSku: string | null
  currentLegacyQuote: { id: string; url: string } | null
  currentLegacyLabor: { id: string; url: string } | null
  currentLaborUrgent: boolean
  currentRelatedQuoteId: string | null
  canLinkRelatedQuote: boolean
  onLinkRelatedQuote: () => void
}

export function AppHeader(props: AppHeaderProps) {
  const { fillViewport, isDetailPage, onReturnToList, activeWorkspace, visibleWorkspaces, currentUser, previewUser, currentRecordId, currentSystemId, currentBitableRecord, currentLaborLocalId, currentSku, currentLegacyQuote, currentLegacyLabor } = props
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const mobileProduction = activeWorkspace === 'production' && typeof navigator !== 'undefined' && isMobileProductionClient(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)
  return (
    <header className={`${fillViewport ? 'shrink-0 ' : ''}sticky top-0 z-30 border-b border-border bg-canvas/90 backdrop-blur`}>
      <div data-app-header-bar className={`flex h-[68px] items-center justify-between ${PAGE_SHELL_X}`}>
        <div className="flex shrink-0 items-center gap-3 sm:gap-4">
          {isDetailPage ? (
            <>
              <nav className="flex min-w-0 shrink-0 items-center gap-1.5 text-sm" aria-label="页面导航">
                <button
                  type="button"
                  aria-label="返回列表"
                  title="返回列表"
                  onClick={onReturnToList}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-control bg-brand-surface px-2.5 text-sm font-semibold text-brand-ink transition hover:bg-brand-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2"
                >
                  <ArrowLeft size={15} strokeWidth={2.4} />
                  <span>列表</span>
                </button>
                {activeWorkspace && !mobileProduction && <>
                  <ChevronRight size={14} aria-hidden="true" className="hidden shrink-0 text-subtle sm:block" />
                  <span className="hidden max-w-28 truncate text-muted sm:inline sm:max-w-none">{visibleWorkspaces.find((item) => item.id === activeWorkspace)?.name ?? '工作台'}</span>
                  <ChevronRight size={14} aria-hidden="true" className="hidden shrink-0 text-subtle sm:block" />
                  <span className="shrink-0 font-medium text-text">详情</span>
                </>}
              </nav>
              <button type="button" aria-label="打开工作台导航" title="打开工作台导航" aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen(true)} className="grid size-9 shrink-0 place-items-center rounded-control border border-border-strong bg-surface text-text md:hidden"><Menu size={18} aria-hidden="true" /></button>
            </>
          ) : (
            <>
              <button type="button" aria-label="打开工作台导航" title="打开工作台导航" aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen(true)} className="grid size-9 shrink-0 place-items-center rounded-control border border-border-strong bg-surface text-text md:hidden"><Menu size={18} aria-hidden="true" /></button>
              <div className="flex shrink-0 items-center gap-2.5 px-1 py-1">
                <div className="grid size-9 place-items-center rounded-card bg-brand-deep text-brand-accent"><Sparkles size={17} strokeWidth={2.5} /></div>
                <div className="hidden sm:block">
                  <p className="font-serif text-lg leading-none">AIBJ2.0</p>
                  <p className="mt-1 text-[9px] tracking-[0.15em] text-muted">JEWELRY OPERATIONS</p>
                </div>
              </div>
              {visibleWorkspaces.length > 0 && (mobileProduction ? <span className="text-sm font-semibold">生产数据</span> : <WorkspaceNav workspaces={visibleWorkspaces} activeId={activeWorkspace} />)}
            </>
          )}
        </div>
        <div className={mobileProduction ? 'hidden' : 'hidden min-w-0 flex-1 items-center justify-center px-4 md:flex'}>
          {activeWorkspace === 'production' && currentRecordId ? (
            <div className="hidden min-w-0 max-w-full flex-col gap-0.5 rounded-control border border-border-strong bg-surface px-3 py-1.5 md:flex xl:flex-row xl:items-center xl:gap-3" aria-label="当前记录信息">
              <span className="shrink-0 text-xs font-semibold text-muted">记录 ID</span>
              <code title={currentRecordId} className="max-w-full select-text break-all text-xs font-bold leading-4 text-brand-ink xl:whitespace-nowrap xl:text-sm">{currentRecordId}</code>
            </div>
          ) : (currentSystemId || currentBitableRecord?.id || currentLegacyLabor || currentLaborLocalId) && (
            <div className="hidden min-w-0 items-center gap-3 rounded-control border border-border-strong bg-surface px-3 py-1.5 md:flex" aria-label="当前记录信息">
              {currentSystemId ? <><span className="shrink-0 text-xs font-semibold text-muted">系统 ID</span><code title={currentSystemId} className="max-w-64 truncate text-sm font-bold text-brand-ink">{currentSystemId}</code></> : activeWorkspace === 'labor' && currentLaborLocalId ? <><span className="shrink-0 text-xs font-semibold text-muted">系统 ID</span><code title={currentLaborLocalId} className="max-w-64 truncate text-sm font-bold text-brand-ink">{currentLaborLocalId}</code></> : null}
              {(currentSystemId || (activeWorkspace === 'labor' && currentLaborLocalId)) && currentBitableRecord?.id && <span className="h-4 w-px bg-border" aria-hidden="true" />}
              {currentBitableRecord?.id && <><span className="shrink-0 text-xs font-semibold text-muted">记录 ID</span>{currentBitableRecord.url ? <a href={currentBitableRecord.url} target="_blank" rel="noopener noreferrer" aria-label={`在新标签页打开多维表格记录 ${currentBitableRecord.id}`} title={`打开多维表格记录 ${currentBitableRecord.id}`} className="max-w-64 truncate text-sm font-bold text-brand-ink hover:underline">{currentBitableRecord.id}</a> : <code title={currentBitableRecord.id} className="max-w-64 truncate text-sm font-bold text-brand-ink">{currentBitableRecord.id}</code>}</>}
              {currentLegacyLabor && <><span className="h-4 w-px bg-border" aria-hidden="true" /><span className="shrink-0 text-xs font-semibold text-muted">旧工费 ID</span><LegacyRecordLink id={currentLegacyLabor.id} url={currentLegacyLabor.url} recordType="工费" className="max-w-64 truncate text-sm font-bold text-brand-ink hover:underline" /></>}
              {currentRecordId && props.currentLaborUrgent ? <LaborUrgentChip /> : null}
              {currentRecordId && currentSku && <><span className="h-4 w-px bg-border" aria-hidden="true" /><span className="shrink-0 text-xs font-semibold text-muted">SKU</span><code className="max-w-64 truncate text-sm font-bold text-brand-ink" title={currentSku}>{currentSku}</code></>}
              {currentRecordId && currentLegacyQuote && <><span className="h-4 w-px bg-border" aria-hidden="true" /><span className="shrink-0 text-xs font-semibold text-muted">旧系统ID</span><QuoteLegacySystemIdLink id={currentLegacyQuote.id} url={currentLegacyQuote.url} /></>}
              {currentRecordId && activeWorkspace === 'labor' && <LaborRelatedQuoteIdChip relatedQuoteId={props.currentRelatedQuoteId} canLink={props.canLinkRelatedQuote} onLink={props.onLinkRelatedQuote} />}
            </div>
          )}
        </div>
        <div className={'flex shrink-0 items-center ' + (mobileProduction ? 'gap-2' : 'gap-3')}>
          {currentUser?.roles.some((role) => role.code === 'super_admin') && <Suspense fallback={null}><AdminUserSwitcher currentUser={currentUser} previewUser={previewUser} onSelect={props.onActingRoleSelect} /></Suspense>}
          <Suspense fallback={<span aria-hidden="true" className="size-10" />}><HeaderInbox /></Suspense>
          <div className="hidden h-8 w-px bg-border sm:block" />
          {!mobileProduction && visibleWorkspaces.some((item) => item.id === 'settings') && <Link to="/settings" aria-label="操作设置" title="操作设置" className="grid size-10 place-items-center rounded-control border border-border-strong bg-surface text-muted transition hover:border-brand/50 hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"><Settings size={18} /></Link>}
          <div className="flex items-center gap-2">
            <PersonAvatar person={{ name: currentUser?.name ?? '未登录', avatarUrl: currentUser?.avatarUrl }} size="md" />
            <div className="hidden max-w-44 sm:block">
              <p className="truncate text-sm font-medium">{currentUser?.name}</p>
              <p className="truncate text-[11px] text-muted">{previewUser ? `当前：${previewUser.name}${previewUser.roles[0] ? ` · ${previewUser.roles[0].name}` : ''}` : currentUser?.roles.length ? currentUser.roles.map((item) => item.name).join('、') : '未分配角色'}</p>
            </div>
          </div>
        </div>
      </div>
      <MobileWorkspaceNav open={mobileNavOpen} onClose={() => setMobileNavOpen(false)} workspaces={visibleWorkspaces} activeId={activeWorkspace} />
    </header>
  )
}
