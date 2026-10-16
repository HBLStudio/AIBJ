import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { WorkspaceLoading } from './WorkspaceLoading'
import { useLocation, useNavigate } from 'react-router'
import {
  ArrowLeft,
  Eye,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { getContractDetailId } from './contractDetailRoute'
import { getLaborDetailId } from './laborDetailRoute'
import { getProductionDetailId } from './productionDetailRoute'
import { getQuoteDetailId } from './quoteDetailRoute'
import { ApiError, requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { runMutationWithReadReconciliation } from './mutationReconcile'
import { useListPageVerticalScroll } from './operationSettings'
import { PersonAvatar } from './PersonBadge'
import { VersionUpdateBanner } from './VersionUpdateBanner'
import type { AdminPreviewUser } from './AdminUserSwitcher'
import { AsyncLoadBoundary } from './AsyncLoadBoundary'
import { AccessDeniedPage } from './AccessDeniedPage'
import { detailPublicRecordId } from './detailRecordId'
import { QuoteLegacySystemIdLink } from './QuoteLegacySystemIdLink'
import { LaborUrgentChip } from './LaborUrgentChip'
import { LaborRelatedQuoteIdChip } from './LaborRelatedQuoteIdChip'
import { WorkspaceNav } from './WorkspaceNav'
import { HeaderInbox } from './HeaderInbox'
import { OperationSettingsButton } from './OperationSettingsDialog'
import { getWorkspace, getWorkspaceFromPath, workspaceCatalog, workspacePaths, type WorkspaceId } from './workspaceCatalog'
import { AuthUnavailablePage } from './AuthUnavailablePage'

const QuoteDetailPage = lazy(() => import('./QuoteDetailPage').then(({ QuoteDetailPage: page }) => ({ default: page })))
const QuotationWorkspace = lazy(() => import('./QuotationWorkspace').then(({ QuotationWorkspace: workspace }) => ({ default: workspace })))
const OperationsWorkspace = lazy(() => import('./OperationsWorkspace').then(({ OperationsWorkspace: workspace }) => ({ default: workspace })))
const LaborWorkspace = lazy(() => import('./LaborWorkspace').then(({ LaborWorkspace: workspace }) => ({ default: workspace })))
const LaborDetailPage = lazy(() => import('./LaborDetailPage').then(({ LaborDetailPage: page }) => ({ default: page })))
const ContractWorkspace = lazy(() => import('./ContractWorkspace').then(({ ContractWorkspace: workspace }) => ({ default: workspace })))
const ContractDetailPage = lazy(() => import('./ContractDetailPage').then(({ ContractDetailPage: page }) => ({ default: page })))
const ProductionWorkspace = lazy(() => import('./ProductionWorkspace').then(({ ProductionWorkspace: workspace }) => ({ default: workspace })))
const ProductionDetailPage = lazy(() => import('./ProductionDetailPage').then(({ ProductionDetailPage: page }) => ({ default: page })))
const DataWorkspace = lazy(() => import('./DataWorkspace').then(({ DataWorkspace: workspace }) => ({ default: workspace })))
const BusinessOverviewWorkspace = lazy(() => import('./BusinessOverviewWorkspace').then(({ BusinessOverviewWorkspace: workspace }) => ({ default: workspace })))
const AdminUserSwitcher = lazy(() => import('./AdminUserSwitcher').then(({ AdminUserSwitcher: control }) => ({ default: control })))



type PreviewRole = {
  id: string
  name: string
  title: string
  workspaces: WorkspaceId[]
}

type AuthenticatedUser = {
  unionId: string
  name: string
  enName: string | null
  email: string | null
  avatarUrl: string | null
  roles: Array<{ code: string; name: string }>
  permissions?: Array<{ workspace: string; actionKey: string | null; fieldKey: string | null; effect: 'allow' | 'deny' }>
  actingRoleCode?: string | null
}

const previewRoles: PreviewRole[] = [
  { id: 'super_admin', name: '超级管理员', title: '全部系统工作台', workspaces: ['quotation', 'production', 'labor', 'contract', 'data', 'operations', 'overview'] },
  { id: 'sales', name: '业务员', title: '珠宝报价、生产数据', workspaces: ['quotation', 'production'] },
  { id: 'quoter', name: '报价员', title: '珠宝报价、工费确认、数据管理', workspaces: ['quotation', 'labor', 'data'] },
  { id: 'design_dev', name: '设计开发', title: '工费确认', workspaces: ['labor'] },
  { id: 'boss', name: '老板', title: '工费确认、仪表盘', workspaces: ['labor', 'overview'] },
  { id: 'purchaser', name: '采购员', title: '合同下单', workspaces: ['contract'] },
  { id: 'order_follower', name: '跟单员', title: '生产数据', workspaces: ['production'] },
  { id: 'labor_fee_reader', name: '确认工费只读', title: '工费确认', workspaces: ['labor'] },
]

function readRequestId(reason: unknown): string | null {
  if (!reason || typeof reason !== 'object' || !('requestId' in reason)) return null
  const requestId = reason.requestId
  return typeof requestId === 'string' && requestId ? requestId : null
}

const PAGE_SHELL_X = 'w-full px-4 lg:px-6'

function App() {
  const [auth, setAuth] = useState<'loading' | 'authenticated' | 'unauthenticated' | 'unavailable'>('loading')
  const [authError, setAuthError] = useState<string | null>(null)
  const [authRequestId, setAuthRequestId] = useState<string | null>(null)
  const [authCheckKey, setAuthCheckKey] = useState(0)
  const [currentUser, setCurrentUser] = useState<AuthenticatedUser | null>(null)
  const [previewUser, setPreviewUser] = useState<AdminPreviewUser | null>(null)
  const [headerPopover, setHeaderPopover] = useState<'inbox' | 'settings' | null>(null)
  useEffect(() => {
    const closeHeaderPopover = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('[data-header-popover], [data-floating-window], [data-operation-toast]')) return
      setHeaderPopover(null)
    }
    document.addEventListener('pointerdown', closeHeaderPopover)
    return () => document.removeEventListener('pointerdown', closeHeaderPopover)
  }, [])
  const [currentRecordId, setCurrentRecordId] = useState<string | null>(null)
  const [currentSku, setCurrentSku] = useState<string | null>(null)
  const [currentRelatedQuoteId, setCurrentRelatedQuoteId] = useState<string | null>(null)
  const [canLinkRelatedQuote, setCanLinkRelatedQuote] = useState(false)
  const relatedQuoteLinkRef = useRef<(() => void) | null>(null)
  const [currentLegacyQuote, setCurrentLegacyQuote] = useState<{ id: string; url: string } | null>(null)
  const [currentLaborUrgent, setCurrentLaborUrgent] = useState(false)
  const authControllerRef = useRef<AbortController | null>(null)
  const actingRoleControllerRef = useRef<AbortController | null>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const routeWorkspace = getWorkspaceFromPath(location.pathname)
  const visibleWorkspaces = useMemo(() => {
    // Older embedded clients may omit permissions; production /api/auth/me always includes the policy snapshot.
    const policyPermissions = currentUser?.permissions === undefined ? undefined : (previewUser?.permissions ?? currentUser.permissions)
    const workspaceIds = policyPermissions === undefined
      ? new Set(previewRoles.filter((item) => new Set((previewUser?.roles ?? currentUser?.roles ?? []).map((role) => role.code)).has(item.id)).flatMap((item) => item.workspaces))
      : new Set(policyPermissions
        .filter((item) => item.actionKey === 'workspace.access' && item.effect === 'allow')
        .filter((item) => !policyPermissions.some((deny) => deny.workspace === item.workspace && deny.actionKey === 'workspace.access' && deny.effect === 'deny'))
        .map((item) => item.workspace))
    return workspaceCatalog.filter((item) => workspaceIds.has(item.id))
  }, [currentUser, previewUser])
  const activeWorkspace = visibleWorkspaces.some((item) => item.id === routeWorkspace) ? routeWorkspace : visibleWorkspaces[0]?.id
  const workspaceViewKey = previewUser
    ? `${previewUser.unionId}:${previewUser.previewRoleCode ?? 'user-preview'}`
    : `${currentUser?.unionId ?? 'anonymous'}:actual`
  const listPageVerticalScroll = useListPageVerticalScroll()

  useEffect(() => {
    if (activeWorkspace && routeWorkspace !== activeWorkspace) navigate(workspacePaths[activeWorkspace], { replace: true })
  }, [activeWorkspace, navigate, routeWorkspace])

  const workspace = activeWorkspace ? getWorkspace(activeWorkspace) : undefined
  const isDetailPage = Boolean(getQuoteDetailId(location.pathname) || getLaborDetailId(location.pathname) || getContractDetailId(location.pathname) || getProductionDetailId(location.pathname))
  const isBusinessListPage = (activeWorkspace === 'quotation' || activeWorkspace === 'labor' || activeWorkspace === 'contract' || activeWorkspace === 'production') && !isDetailPage
  const fillViewport = activeWorkspace === 'data' || isDetailPage || (isBusinessListPage && !listPageVerticalScroll)
  const routeState = location.state as { returnTo?: unknown } | null
  const returnTo = typeof routeState?.returnTo === 'string' && routeState.returnTo.startsWith('/') && !routeState.returnTo.startsWith('//') ? routeState.returnTo : null
  const returnToList = () => {
    if (returnTo) {
      navigate(returnTo)
      return
    }
    navigate(workspacePaths[activeWorkspace ?? 'quotation'])
  }
  const handleRecordIdChange = useCallback((recordId: string | null) => setCurrentRecordId(detailPublicRecordId(recordId)), [])
  const handleQuoteRecordIdChange = useCallback((recordId: string | null) => {
    handleRecordIdChange(recordId)
    setCurrentSku(null)
    setCurrentRelatedQuoteId(null)
    if (!recordId) setCurrentLegacyQuote(null)
  }, [handleRecordIdChange])

  useEffect(() => {
    if (!getLaborDetailId(location.pathname) && !getQuoteDetailId(location.pathname)) setCurrentLaborUrgent(false)
    if (!getQuoteDetailId(location.pathname) && !getLaborDetailId(location.pathname) && !getContractDetailId(location.pathname) && !getProductionDetailId(location.pathname)) {
      setCurrentRecordId(null)
      setCurrentSku(null)
      setCurrentRelatedQuoteId(null)
      setCurrentLegacyQuote(null)
    }
  }, [location.pathname])

  useEffect(() => {
    if (auth !== 'authenticated') return
    const workspaceId = getWorkspaceFromPath(location.pathname)
    const detail = Boolean(getQuoteDetailId(location.pathname) || getLaborDetailId(location.pathname) || getContractDetailId(location.pathname) || getProductionDetailId(location.pathname))
    const titles: Record<WorkspaceId, [string, string]> = {
      quotation: ['珠宝报价', '报价详情'],
      labor: ['工费确认', '工费详情'],
      contract: ['合同下单', '合同详情'],
      production: ['生产数据', '生产数据详情'],
      data: ['数据管理', '数据管理'],
      operations: ['运维管理', '运维管理'],
      overview: ['仪表盘', '仪表盘'],
    }
    const pair = titles[workspaceId]
    document.title = `AIBJ2.0 | ${detail ? pair[1] : pair[0]}`
  }, [auth, location.pathname])

  useEffect(() => {
    authControllerRef.current?.abort()
    const controller = new AbortController()
    authControllerRef.current = controller
    let cancelled = false
    setAuth('loading')
    setAuthError(null)
    setAuthRequestId(null)
    setCurrentUser(null)
    setPreviewUser(null)
    const loadAuth = async () => {
      try {
        try {
          const payload = await requestJson<{ user: AuthenticatedUser }>('/api/auth/me', { signal: controller.signal })
          if (cancelled || controller.signal.aborted) return
          setCurrentUser(payload.user)
          setPreviewUser(payload.user.actingRoleCode ? rolePreviewUser(payload.user, payload.user.actingRoleCode) : null)
          setAuth('authenticated')
          return
        } catch (reason) {
          if (cancelled || controller.signal.aborted) return
          if (!(reason instanceof ApiError) || reason.status !== 401) {
            const status = reason instanceof ApiError ? reason.status : 0
            setAuthRequestId(readRequestId(reason))
            setAuthError(status === 503 ? '登录服务暂不可用，请稍后重试。' : '登录服务发生错误，请稍后重试。')
            setAuth('unavailable')
            return
          }
        }
        try {
          const config = await requestJson<{ configured?: boolean }>('/api/auth/config', { signal: controller.signal })
          if (cancelled || controller.signal.aborted) return
          if (!config.configured) setAuthError('飞书登录尚未配置应用凭据。')
          setAuth('unauthenticated')
        } catch (reason) {
          if (cancelled || controller.signal.aborted) return
          setAuthRequestId(readRequestId(reason))
          setAuthError(readableApiError(reason, '无法读取登录配置，请稍后重试。'))
          setAuth('unavailable')
        }
      } catch {
        if (cancelled || controller.signal.aborted) return
        setAuthError('无法连接登录服务，请确认 API 已启动。')
        setAuth('unavailable')
      }
    }
      void loadAuth()
      return () => {
        cancelled = true
        controller.abort()
        if (authControllerRef.current === controller) authControllerRef.current = null
      }
  }, [authCheckKey])

  useEffect(() => () => {
    actingRoleControllerRef.current?.abort()
  }, [])

  const handleActingRoleSelect = useCallback(async (user: AdminPreviewUser | null) => {
    actingRoleControllerRef.current?.abort()
    const controller = new AbortController()
    actingRoleControllerRef.current = controller
    try {
      const roleCode = user?.previewRoleCode ?? null
      await runMutationWithReadReconciliation(
        () => requestJson('/api/auth/acting-role', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ roleCode }),
          signal: controller.signal,
        }),
        () => requestJson<{ user?: AuthenticatedUser }>('/api/auth/me', { signal: controller.signal }),
        (current) => (current.user?.actingRoleCode ?? null) === roleCode,
      )
      if (!controller.signal.aborted) {
        const payload = await requestJson<{ user: AuthenticatedUser }>('/api/auth/me', { signal: controller.signal })
        setCurrentUser(payload.user)
        setPreviewUser(roleCode ? rolePreviewUser(payload.user, roleCode) : user)
      }
    } catch (reason) {
      if (controller.signal.aborted) return
      throw new Error(readableApiError(reason, '身份切换失败，请稍后重试。'))
    } finally {
      if (actingRoleControllerRef.current === controller) actingRoleControllerRef.current = null
    }
  }, [])

  const refreshCurrentUser = useCallback(async () => {
    const payload = await requestJson<{ user: AuthenticatedUser }>('/api/auth/me')
    setCurrentUser(payload.user)
    setPreviewUser(payload.user.actingRoleCode ? rolePreviewUser(payload.user, payload.user.actingRoleCode) : null)
  }, [])

  if (auth === 'loading') return <div className="grid min-h-screen place-items-center bg-[#f5f7f8] text-sm text-[#607078]">正在检查登录状态…</div>
  if (auth === 'unauthenticated') return <FeishuLogin error={authError} />
  if (auth === 'unavailable') return <AuthUnavailablePage error={authError} requestId={authRequestId} onRetry={() => setAuthCheckKey((value) => value + 1)} />

  const actingRoles = (previewUser?.roles ?? currentUser?.roles ?? []).map((role) => role.code)
  const actingUnionId = previewUser?.unionId ?? currentUser?.unionId ?? null
  const hasActingRole = (...codes: string[]) => codes.some((code) => actingRoles.includes(code))

  return (
    <div className={`${fillViewport ? 'h-screen overflow-hidden' : 'min-h-screen'} bg-[#f5f7f8] text-[#1f3038]`}>
      <a href="#workspace-content" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[150] focus:rounded-md focus:bg-brand focus:px-4 focus:py-2 focus:text-white">跳到主内容</a>
      <main className={fillViewport ? 'flex h-full flex-col overflow-hidden' : undefined}>
        <header className={`${fillViewport ? 'shrink-0 ' : ''}sticky top-0 z-30 border-b border-[#dce5e6] bg-[#f5f7f8]/90 backdrop-blur`}>
          <div data-app-header-bar className={`flex h-[68px] items-center justify-between ${PAGE_SHELL_X}`}>
            <div className="flex shrink-0 items-center gap-3 sm:gap-4">
              {isDetailPage ? (
                <div className="flex shrink-0 items-center gap-1" aria-label="页面导航">
                  <button
                    type="button"
                    aria-label="返回列表"
                    title="返回列表"
                    onClick={returnToList}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md bg-[#e8f3ec] px-2.5 text-sm font-semibold text-[#1f5f46] transition hover:bg-[#d5eadc] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8fbcb0] focus-visible:ring-offset-2"
                  >
                    <ArrowLeft size={15} strokeWidth={2.4} />
                    <span>列表</span>
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex shrink-0 items-center gap-2.5 px-1 py-1">
                    <div className="grid size-9 place-items-center rounded-lg bg-[#163128] text-[#d6fa72]"><Sparkles size={17} strokeWidth={2.5} /></div>
                    <div className="hidden sm:block">
                      <p className="font-serif text-lg leading-none">AIBJ2.0</p>
                      <p className="mt-1 text-[9px] tracking-[0.15em] text-[#7b867f]">JEWELRY OPERATIONS</p>
                    </div>
                  </div>
                  {workspace && <WorkspaceNav workspaces={visibleWorkspaces} activeId={workspace.id} />}
                </>
              )}
            </div>
            <div className="flex min-w-0 flex-1 items-center justify-center px-4">
              {currentRecordId && <div className="hidden min-w-0 items-center gap-3 rounded-md border border-[#b9d8cf] bg-white px-3 py-1.5 md:flex" aria-label="当前飞书记录信息"><span className="shrink-0 text-xs font-semibold text-[#61727b]">记录 ID</span><code className="select-text whitespace-nowrap text-sm font-bold text-[#123f34]">{currentRecordId}</code>{currentLaborUrgent ? <LaborUrgentChip /> : null}{currentSku && <><span className="h-4 w-px bg-[#d7e5e0]" aria-hidden="true" /><span className="shrink-0 text-xs font-semibold text-[#61727b]">SKU</span><code className="max-w-64 truncate text-sm font-bold text-[#123f34]" title={currentSku}>{currentSku}</code></>}{currentLegacyQuote && <><span className="h-4 w-px bg-[#d7e5e0]" aria-hidden="true" /><span className="shrink-0 text-xs font-semibold text-[#61727b]">旧系统ID</span><QuoteLegacySystemIdLink id={currentLegacyQuote.id} url={currentLegacyQuote.url} /></>}{activeWorkspace === 'labor' && <LaborRelatedQuoteIdChip relatedQuoteId={currentRelatedQuoteId} canLink={canLinkRelatedQuote} onLink={() => relatedQuoteLinkRef.current?.()} />}</div>}
            </div>
            <div className="flex shrink-0 items-center gap-3">
            {currentUser?.roles.some((role) => role.code === 'super_admin') && <Suspense fallback={null}><AdminUserSwitcher currentUser={currentUser} previewUser={previewUser} onSelect={handleActingRoleSelect} /></Suspense>}
            <HeaderInbox open={headerPopover === 'inbox'} onOpenChange={(open) => setHeaderPopover(open ? 'inbox' : null)} />
            <div className="hidden h-8 w-px bg-[#d7ddd5] sm:block" />
            <OperationSettingsButton open={headerPopover === 'settings'} onOpenChange={(open) => setHeaderPopover(open ? 'settings' : null)} />
            <div className="flex items-center gap-2"><PersonAvatar person={{ name: currentUser?.name ?? '未登录', avatarUrl: currentUser?.avatarUrl }} size="md" /><div className="hidden max-w-44 sm:block"><p className="truncate text-sm font-medium">{currentUser?.name}</p><p className="truncate text-[11px] text-[#7a857e]">{previewUser ? `当前：${previewUser.name}${previewUser.roles[0] ? ` · ${previewUser.roles[0].name}` : ''}` : currentUser?.roles.length ? currentUser.roles.map((item) => item.name).join('、') : '未分配角色'}</p></div></div>
          </div>
          </div>
        </header>

        <section id="workspace-content" tabIndex={-1} data-app-page-shell className={fillViewport
          ? `flex min-h-0 flex-1 flex-col overflow-hidden ${PAGE_SHELL_X} py-3`
          : `${PAGE_SHELL_X} py-7`}>
          <VersionUpdateBanner />
          {previewUser && <div className={`${fillViewport ? 'mb-2 shrink-0' : 'mb-4'} flex items-center gap-2 rounded-md border border-[#f0d6ad] bg-[#fffaf2] px-3 py-2 text-xs text-[#825e2d]`}><Eye size={14} /><span>{previewUser.previewRoleCode ? `当前身份为“${previewUser.name} · ${previewUser.roles[0]?.name ?? '未分配角色'}”，请求按该角色权限执行；实际操作者仍为 ${currentUser?.name}。` : `正在以“${previewUser.name}”预览权限；请求仍按实际登录身份 ${currentUser?.name} 处理。`}</span></div>}
          {workspace ? <div key={location.pathname} className={fillViewport ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden' : 'ui-page'}><AsyncLoadBoundary><Suspense fallback={<WorkspaceLoading />}>{activeWorkspace === 'quotation' && (getQuoteDetailId(location.pathname) ? <QuoteDetailPage key={workspaceViewKey} onRecordIdChange={handleQuoteRecordIdChange} onLegacyQuoteChange={setCurrentLegacyQuote} onUrgentChange={setCurrentLaborUrgent} canConfigureReferenceTables={!previewUser && (currentUser?.roles.some((role) => role.code === 'super_admin') ?? false)} workflowRoles={actingRoles} workflowEnabled={!previewUser || Boolean(previewUser.previewRoleCode)} canEditDescription={hasActingRole('super_admin', 'sales', 'quoter')} /> : <QuotationWorkspace key={workspaceViewKey} canCreateQuote={hasActingRole('sales')} canSubmitReview={hasActingRole('sales', 'super_admin')} canReviewQuotes={hasActingRole('quoter', 'super_admin')} canCreateProductionOrder={hasActingRole('sales', 'super_admin')} />)}{activeWorkspace === 'labor' && (getLaborDetailId(location.pathname) ? <LaborDetailPage key={workspaceViewKey} onRecordIdChange={handleRecordIdChange} onSkuChange={setCurrentSku} onRelatedQuoteChange={setCurrentRelatedQuoteId} onRelatedQuoteLinkChange={(canLink, open) => { relatedQuoteLinkRef.current = canLink && open ? open : null; setCanLinkRelatedQuote(canLink) }} onUrgentChange={setCurrentLaborUrgent} canEdit={hasActingRole('super_admin', 'quoter', 'design_dev', 'boss')} roleCodes={actingRoles} currentUnionId={actingUnionId} /> : <LaborWorkspace key={workspaceViewKey} roleCodes={actingRoles} currentUnionId={actingUnionId} />)}{activeWorkspace === 'contract' && (getContractDetailId(location.pathname) ? <ContractDetailPage key={workspaceViewKey} onRecordIdChange={handleRecordIdChange} onSkuChange={setCurrentSku} /> : <ContractWorkspace key={workspaceViewKey} />)}{activeWorkspace === 'production' && (getProductionDetailId(location.pathname) ? <ProductionDetailPage key={workspaceViewKey} onRecordIdChange={handleRecordIdChange} canSalesAct={hasActingRole('sales', 'super_admin')} canFollowAct={hasActingRole('order_follower', 'super_admin')} /> : <ProductionWorkspace key={workspaceViewKey} canCreateManual={hasActingRole('sales', 'super_admin')} canSalesAct={hasActingRole('sales', 'super_admin')} canFollowAct={hasActingRole('order_follower', 'super_admin')} />)}{activeWorkspace === 'data' && <DataWorkspace key={workspaceViewKey} />}{activeWorkspace === 'operations' && <OperationsWorkspace key={workspaceViewKey} />}{activeWorkspace === 'overview' && <BusinessOverviewWorkspace key={workspaceViewKey} />}</Suspense></AsyncLoadBoundary></div> : <AccessDeniedPage userName={currentUser?.name ?? ''} previewing={Boolean(previewUser)} onAccessGranted={refreshCurrentUser} />}
        </section>
      </main>
    </div>
  )
}

function FeishuLogin({ error }: { error: string | null }) {
  return <main className="grid min-h-screen place-items-center bg-[#f5f7f8] px-5"><section className="w-full max-w-md rounded-lg border border-[#dce5e6] bg-white p-8 text-center shadow-sm"><div className="mx-auto grid size-12 place-items-center rounded-lg bg-[#163128] text-[#d6fa72]"><Sparkles size={22} /></div><h1 className="mt-5 text-xl font-semibold text-[#1f3038]">登录 AIBJ</h1><p className="mt-2 text-sm text-[#607078]">使用飞书账号进入报价工作台。</p>{error && <p className="mt-4 rounded-md bg-danger-surface px-3 py-2 text-left text-xs text-danger">{error}</p>}<button type="button" onClick={() => { window.location.href = '/api/auth/feishu/start' }} className="mt-6 inline-flex h-10 items-center justify-center gap-2 rounded-md bg-[#163128] px-5 text-sm font-semibold text-white hover:bg-[#214d3d]"><ShieldCheck size={16} />使用飞书登录</button></section></main>
}

function rolePreviewUser(user: AuthenticatedUser, roleCode: string): AdminPreviewUser | null {
  const role = previewRoles.find((item) => item.id === roleCode)
  if (!role || role.id === 'super_admin') return null
  return { unionId: user.unionId, name: user.name, avatarUrl: user.avatarUrl, isActive: true, previewRoleCode: role.id, roles: [{ code: role.id, name: role.name }], permissions: user.permissions ?? [] }
}

export default App
