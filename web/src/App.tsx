import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { WorkspaceLoading } from './WorkspaceLoading'
import { useLocation, useNavigate } from 'react-router'
import { Eye, ShieldCheck, Sparkles } from 'lucide-react'
import { getContractDetailId } from './contractDetailRoute'
import { getLaborDetailId } from './laborDetailRoute'
import { getProductionDetailId } from './productionDetailRoute'
import { getQuoteDetailId } from './quoteDetailRoute'
import { ApiError, requestJson } from './apiClient'
import { readableApiErrorAsync } from './readableApiErrorAsync'
import { runMutationWithReadReconciliation } from './mutationReconcile'
import { useListPageVerticalScroll } from './operationSettings'
import { VersionUpdateBanner } from './VersionUpdateBanner'
import type { AdminPreviewUser } from './AdminUserSwitcher'
import { AsyncLoadBoundary } from './AsyncLoadBoundary'
import { AccessDeniedPage } from './AccessDeniedPageLoader'
import { detailPublicRecordId } from './detailRecordId'
import { getVisibleWorkspaces, getWorkspace, getWorkspaceFromPath, roleHomeWorkspace, workspacePaths, type WorkspaceId } from './workspaceCatalog'
import { AuthUnavailablePage } from './AuthUnavailablePage'
import { AppShell } from './AppShell'
import { AppHeader } from './AppHeader'
import type { BitableRecordReference } from './detailRecordId'
import { isMobileViewport } from './mobileViewport'
import { sessionRecovery } from './sessionRecovery'
import { canViewTestRecords } from '../../shared/test-records'
import { QuoteCadUploadPermission } from './quoteCadUploadPermission'
import { isScopedWorkspaceRole, normalizePersonnelWorkspaceScopes, workspaceScopeAllowsRole, type PersonnelWorkspaceScopes } from '../../shared/workspace-scopes'

const QuoteDetailPage = lazy(() => import('./QuoteDetailPage').then(({ QuoteDetailPage: page }) => ({ default: page })))
const QuotationWorkspace = lazy(() => import('./QuotationWorkspace').then(({ QuotationWorkspace: workspace }) => ({ default: workspace })))
const OperationsWorkspace = lazy(() => import('./OperationsWorkspace').then(({ OperationsWorkspace: workspace }) => ({ default: workspace })))
const LaborWorkspace = lazy(() => import('./LaborWorkspace').then(({ LaborWorkspace: workspace }) => ({ default: workspace })))
const LaborDetailPage = lazy(() => import('./LaborDetailPage').then(({ LaborDetailPage: page }) => ({ default: page })))
const ContractWorkspace = lazy(() => import('./ContractWorkspace').then(({ ContractWorkspace: workspace }) => ({ default: workspace })))
const ContractDetailPage = lazy(() => import('./ContractDetailPage').then(({ ContractDetailPage: page }) => ({ default: page })))
const ProductionWorkspace = lazy(() => import('./ProductionWorkspace').then(({ ProductionWorkspace: workspace }) => ({ default: workspace })))
const ProductionDetailPage = lazy(() => import('./ProductionRecordRoute'))
const DataWorkspace = lazy(() => import('./DataWorkspace').then(({ DataWorkspace: workspace }) => ({ default: workspace })))
const BusinessOverviewWorkspace = lazy(() => import('./BusinessOverviewWorkspace').then(({ BusinessOverviewWorkspace: workspace }) => ({ default: workspace })))
const OperationSettingsPage = lazy(() => import('./OperationSettingsPage').then(({ OperationSettingsPage: page }) => ({ default: page })))
const WorkflowWorkspace = lazy(() => import('./WorkflowWorkspace').then(({ WorkflowWorkspace: workspace }) => ({ default: workspace })))
const MobileBusinessList = lazy(() => import('./MobileBusinessList').then(({ MobileBusinessList: list }) => ({ default: list })))

type PreviewRole = {
  id: string
  name: string
  title: string
  workspaces: WorkspaceId[]
}

export type AuthenticatedUser = {
  unionId: string
  name: string
  enName: string | null
  email: string | null
  avatarUrl: string | null
  grayEnabled?: boolean
  roles: Array<{ code: string; name: string }>
  permissions?: Array<{ workspace: string; actionKey: string | null; fieldKey: string | null; effect: 'allow' | 'deny' }>
  actingRoleCode?: string | null
  workspaceScopes?: PersonnelWorkspaceScopes
}

const previewRoles: PreviewRole[] = [
  { id: 'super_admin', name: '超级管理员', title: '全部系统工作台', workspaces: ['quotation', 'production', 'labor', 'contract', 'data', 'operations', 'overview', 'workflow', 'settings'] },
  { id: 'sales', name: '业务员', title: '珠宝报价、生产数据', workspaces: ['quotation', 'production', 'workflow', 'settings'] },
  { id: 'quoter', name: '报价员', title: '珠宝报价、生产数据、工费审核、数据管理', workspaces: ['quotation', 'production', 'labor', 'data', 'workflow', 'settings'] },
  { id: 'design_dev', name: '设计开发', title: '生产数据、工费审核', workspaces: ['production', 'labor', 'workflow', 'settings'] },
  { id: 'boss', name: '老板', title: '工费审核、仪表盘', workspaces: ['labor', 'overview', 'workflow', 'settings'] },
  { id: 'purchaser', name: '采购员', title: '合同下单', workspaces: ['contract', 'workflow', 'settings'] },
  { id: 'order_follower', name: '跟单员', title: '生产数据', workspaces: ['production', 'workflow', 'settings'] },
  { id: 'workspace_reader', name: '仅阅读', title: '已配置工作台的全部记录', workspaces: [] },
  { id: 'workspace_editor', name: '可编辑', title: '已配置工作台的资料编辑', workspaces: [] },
]

function readRequestId(reason: unknown): string | null {
  if (!reason || typeof reason !== 'object' || !('requestId' in reason)) return null
  const requestId = reason.requestId
  return typeof requestId === 'string' && requestId ? requestId : null
}

function App() {
  const [auth, setAuth] = useState<'loading' | 'authenticated' | 'unauthenticated' | 'unavailable'>('loading')
  const [authError, setAuthError] = useState<string | null>(null)
  const [authRequestId, setAuthRequestId] = useState<string | null>(null)
  const [authCheckKey, setAuthCheckKey] = useState(0)
  const [currentUser, setCurrentUser] = useState<AuthenticatedUser | null>(null)
  const [previewUser, setPreviewUser] = useState<AdminPreviewUser | null>(null)
  const [currentRecordId, setCurrentRecordId] = useState<string | null>(null)
  const [currentSystemId, setCurrentSystemId] = useState<string | null>(null)
  const [currentBitableRecord, setCurrentBitableRecord] = useState<BitableRecordReference | null>(null)
  const [currentLaborLocalId, setCurrentLaborLocalId] = useState<string | null>(null)
  const [currentSku, setCurrentSku] = useState<string | null>(null)
  const [currentRelatedQuoteId, setCurrentRelatedQuoteId] = useState<string | null>(null)
  const [canLinkRelatedQuote, setCanLinkRelatedQuote] = useState(false)
  const relatedQuoteLinkRef = useRef<(() => void) | null>(null)
  const [currentLegacyQuote, setCurrentLegacyQuote] = useState<{ id: string; url: string } | null>(null)
  const [currentLegacyLabor, setCurrentLegacyLabor] = useState<{ id: string; url: string } | null>(null)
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
      ? new Set(previewRoles.filter((item) => new Set((previewUser?.roles ?? currentUser?.roles ?? []).map((role) => role.code)).has(item.id)).flatMap((item) => {
        if (!isScopedWorkspaceRole(item.id)) return item.workspaces
        const scopes = normalizePersonnelWorkspaceScopes(previewUser?.workspaceScopes ?? currentUser?.workspaceScopes)
        return item.id === 'workspace_editor' ? scopes.edit : scopes.read
      }))
      : new Set(policyPermissions
        .filter((item) => item.actionKey === 'workspace.access' && item.effect === 'allow')
        .filter((item) => !policyPermissions.some((deny) => deny.workspace === item.workspace && deny.actionKey === 'workspace.access' && deny.effect === 'deny'))
        .map((item) => item.workspace))
    const roles = previewUser?.previewRoleCode ? [previewUser.previewRoleCode] : currentUser?.actingRoleCode ? [currentUser.actingRoleCode] : (previewUser?.roles ?? currentUser?.roles ?? []).map((role) => role.code)
    if (!currentUser?.grayEnabled && !roles.some((role) => ['super_admin', 'sales', 'order_follower', 'production_reader', 'workspace_reader', 'workspace_editor'].includes(role))) workspaceIds.delete('production')
    return getVisibleWorkspaces(workspaceIds)
  }, [currentUser, previewUser])
  const rootRoleCodes = previewUser?.previewRoleCode ? [previewUser.previewRoleCode] : (previewUser?.roles ?? currentUser?.roles ?? []).map((role) => role.code)
  const businessWorkspaces = visibleWorkspaces.filter((item) => item.group === 'business')
  const roleHome = roleHomeWorkspace(rootRoleCodes, businessWorkspaces)
  const activeWorkspace = location.pathname === '/' ? roleHome : visibleWorkspaces.some((item) => item.id === routeWorkspace) ? routeWorkspace : businessWorkspaces[0]?.id
  const workspaceViewKey = previewUser
    ? `${previewUser.unionId}:${previewUser.previewRoleCode ?? 'user-preview'}`
    : `${currentUser?.unionId ?? 'anonymous'}:actual`
  const listPageVerticalScroll = useListPageVerticalScroll()

  useEffect(() => {
    if (auth === 'authenticated' && activeWorkspace && routeWorkspace !== activeWorkspace) navigate(workspacePaths[activeWorkspace], { replace: true })
  }, [activeWorkspace, auth, navigate, routeWorkspace])

  const workspace = activeWorkspace ? getWorkspace(activeWorkspace) : undefined
  const isDetailPage = Boolean(getQuoteDetailId(location.pathname) || getLaborDetailId(location.pathname) || getContractDetailId(location.pathname) || getProductionDetailId(location.pathname))
  const isBusinessListPage = (activeWorkspace === 'quotation' || activeWorkspace === 'labor' || activeWorkspace === 'contract' || activeWorkspace === 'production') && !isDetailPage
  const mobileBusinessList = isMobileViewport() && (activeWorkspace === 'quotation' || activeWorkspace === 'labor' || activeWorkspace === 'contract') && !isDetailPage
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
  const handleBitableRecordChange = useCallback((record: BitableRecordReference | null) => setCurrentBitableRecord(record), [])
  const handleProductionRecordIdChange = useCallback((recordId: string | null) => setCurrentRecordId(recordId?.trim() || null), [])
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
      setCurrentSystemId(null)
      setCurrentBitableRecord(null)
      setCurrentSku(null)
      setCurrentRelatedQuoteId(null)
      setCurrentLegacyQuote(null)
      setCurrentLegacyLabor(null)
    }
  }, [location.pathname])

  useEffect(() => {
    if (auth !== 'authenticated') return
    const workspaceId = getWorkspaceFromPath(location.pathname)
    const detail = Boolean(getQuoteDetailId(location.pathname) || getLaborDetailId(location.pathname) || getContractDetailId(location.pathname) || getProductionDetailId(location.pathname))
    const titles: Record<WorkspaceId, [string, string]> = {
      quotation: ['珠宝报价', '报价详情'],
      labor: ['工费审核', '工费审核详情'],
      contract: ['合同下单', '合同详情'],
      production: ['生产数据', '生产数据详情'],
      data: ['数据管理', '数据管理'],
      operations: ['运维管理', '运维管理'],
      overview: ['仪表盘', '仪表盘'],
      workflow: ['流程', '流程'],
      settings: ['操作设置', '操作设置'],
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
          sessionRecovery.identify(payload.user)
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
          const message = await readableApiErrorAsync(reason, '无法读取登录配置，请稍后重试。')
          if (cancelled || controller.signal.aborted) return
          setAuthRequestId(readRequestId(reason))
          setAuthError(message)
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
        sessionRecovery.identify(payload.user)
        setCurrentUser(payload.user)
        setPreviewUser(roleCode ? rolePreviewUser(payload.user, roleCode) : user)
      }
    } catch (reason) {
      if (controller.signal.aborted) return
      const message = await readableApiErrorAsync(reason, '身份切换失败，请稍后重试。')
      if (controller.signal.aborted) return
      throw new Error(message)
    } finally {
      if (actingRoleControllerRef.current === controller) actingRoleControllerRef.current = null
    }
  }, [])

  const refreshCurrentUser = useCallback(async () => {
    const payload = await requestJson<{ user: AuthenticatedUser }>('/api/auth/me')
    sessionRecovery.identify(payload.user)
    setCurrentUser(payload.user)
    setPreviewUser(payload.user.actingRoleCode ? rolePreviewUser(payload.user, payload.user.actingRoleCode) : null)
  }, [])

  if (auth === 'loading') return <div className="grid min-h-screen place-items-center bg-canvas text-sm text-muted">正在检查登录状态…</div>
  if (auth === 'unauthenticated') return <FeishuLogin error={authError} />
  if (auth === 'unavailable') return <AuthUnavailablePage error={authError} requestId={authRequestId} onRetry={() => setAuthCheckKey((value) => value + 1)} />

  const actingRoles = (previewUser?.roles ?? currentUser?.roles ?? []).map((role) => role.code)
    .filter((code) => !isScopedWorkspaceRole(code) || workspaceScopeAllowsRole(previewUser?.workspaceScopes ?? currentUser?.workspaceScopes, code, activeWorkspace))
  const actingUnionId = previewUser?.unionId ?? currentUser?.unionId ?? null
  const canUseTestScope = canViewTestRecords(currentUser?.unionId)
  const hasActingRole = (...codes: string[]) => codes.some((code) => actingRoles.includes(code))
  const canUploadQuoteCad = (!previewUser || previewUser.unionId === currentUser?.unionId)
    && Boolean(currentUser?.roles.some((role) => role.code === 'design_dev'))

  const header = (
    <AppHeader
      fillViewport={fillViewport}
      isDetailPage={isDetailPage}
      onReturnToList={returnToList}
      activeWorkspace={workspace?.id}
      visibleWorkspaces={visibleWorkspaces}
      currentUser={currentUser}
      previewUser={previewUser}
      onActingRoleSelect={handleActingRoleSelect}
      currentRecordId={currentRecordId}
      currentSystemId={currentSystemId}
      currentBitableRecord={currentBitableRecord}
      currentLaborLocalId={currentLaborLocalId}
      currentSku={currentSku}
      currentLegacyQuote={currentLegacyQuote}
      currentLegacyLabor={currentLegacyLabor}
      currentLaborUrgent={currentLaborUrgent}
      currentRelatedQuoteId={currentRelatedQuoteId}
      canLinkRelatedQuote={canLinkRelatedQuote}
      onLinkRelatedQuote={() => relatedQuoteLinkRef.current?.()}
    />
  )

  return (
    <QuoteCadUploadPermission.Provider value={canUploadQuoteCad}>
    <AppShell fillViewport={fillViewport} detailPage={isDetailPage} header={header}>
      <VersionUpdateBanner />
      {previewUser && <div className={`${fillViewport ? 'mb-2 shrink-0' : 'mb-4'} flex items-center gap-2 rounded-control border border-warning-border bg-warning-surface px-3 py-2 text-xs text-warning`}><Eye size={14} /><span>{previewUser.previewRoleCode ? `当前身份为“${previewUser.name} · ${previewUser.roles[0]?.name ?? '未分配角色'}”，请求按该角色权限执行；实际操作者仍为 ${currentUser?.name}。` : `正在以“${previewUser.name}”预览权限；请求仍按实际登录身份 ${currentUser?.name} 处理。`}</span></div>}
      {workspace ? <div key={location.pathname} className={fillViewport ? 'flex h-full min-h-0 flex-1 flex-col overflow-hidden' : 'ui-page'}><AsyncLoadBoundary><Suspense fallback={<WorkspaceLoading />}>{activeWorkspace === 'quotation' && (getQuoteDetailId(location.pathname) ? <QuoteDetailPage key={workspaceViewKey} onRecordIdChange={handleQuoteRecordIdChange} onSystemIdChange={setCurrentSystemId} onBitableRecordChange={handleBitableRecordChange} onLegacyQuoteChange={setCurrentLegacyQuote} onUrgentChange={setCurrentLaborUrgent} canConfigureReferenceTables={!previewUser && (currentUser?.roles.some((role) => role.code === 'super_admin') ?? false)} workflowRoles={actingRoles} workflowEnabled={!previewUser || Boolean(previewUser.previewRoleCode)} canEditDescription={hasActingRole('super_admin', 'sales', 'quoter')} /> : mobileBusinessList ? <MobileBusinessList workspace="quotation" canViewTestRecords={canUseTestScope} key={workspaceViewKey} canCreateQuote={hasActingRole('sales')} /> : <QuotationWorkspace key={workspaceViewKey} canViewTestRecords={canUseTestScope} canCreateQuote={hasActingRole('sales')} canSubmitReview={hasActingRole('sales', 'super_admin')} canReviewQuotes={hasActingRole('quoter', 'super_admin')} canCreateProductionOrder={hasActingRole('sales', 'super_admin')} grayEnabled={Boolean(currentUser?.grayEnabled)} />)}{activeWorkspace === 'labor' && (getLaborDetailId(location.pathname) ? <LaborDetailPage key={workspaceViewKey} onRecordIdChange={handleRecordIdChange} onSystemIdChange={setCurrentSystemId} onBitableRecordChange={handleBitableRecordChange} onLocalLaborIdChange={setCurrentLaborLocalId} onLegacyLaborChange={setCurrentLegacyLabor} onSkuChange={setCurrentSku} onRelatedQuoteChange={setCurrentRelatedQuoteId} onRelatedQuoteLinkChange={(canLink, open) => { relatedQuoteLinkRef.current = canLink && open ? open : null; setCanLinkRelatedQuote(canLink) }} canEdit={hasActingRole('super_admin', 'quoter', 'design_dev', 'boss')} roleCodes={actingRoles} currentUnionId={actingUnionId} /> : mobileBusinessList ? <MobileBusinessList workspace="labor" canViewTestRecords={canUseTestScope} /> : <LaborWorkspace key={workspaceViewKey} canViewTestRecords={canUseTestScope} roleCodes={actingRoles} currentUnionId={actingUnionId} grayEnabled={Boolean(currentUser?.grayEnabled)} />)}{activeWorkspace === 'contract' && (getContractDetailId(location.pathname) ? <ContractDetailPage key={workspaceViewKey} onRecordIdChange={handleRecordIdChange} onSystemIdChange={setCurrentSystemId} onBitableRecordChange={handleBitableRecordChange} onSkuChange={setCurrentSku} /> : mobileBusinessList ? <MobileBusinessList workspace="contract" canViewTestRecords={canUseTestScope} /> : <ContractWorkspace key={workspaceViewKey} canViewTestRecords={canUseTestScope} canViewUnassignedPurchaser={hasActingRole('super_admin')} />)}{activeWorkspace === 'production' && (getProductionDetailId(location.pathname) ? <ProductionDetailPage key={workspaceViewKey} onRecordIdChange={handleProductionRecordIdChange} canEditFields={hasActingRole('workspace_editor')} canSalesAct={hasActingRole('sales', 'super_admin', 'design_dev', 'quoter')} canFollowAct={hasActingRole('order_follower', 'design_dev', 'super_admin')} canComment={hasActingRole('sales', 'super_admin', 'order_follower', 'design_dev', 'quoter')} /> : <ProductionWorkspace key={workspaceViewKey} canViewTestRecords={canUseTestScope} roleCodes={actingRoles} currentUnionId={actingUnionId} canCreateManual={hasActingRole('sales', 'super_admin', 'design_dev', 'quoter')} />)}{activeWorkspace === 'data' && <DataWorkspace key={workspaceViewKey} />}{activeWorkspace === 'operations' && <OperationsWorkspace key={workspaceViewKey} />}{activeWorkspace === 'overview' && <BusinessOverviewWorkspace key={workspaceViewKey} />}{activeWorkspace === 'workflow' && <WorkflowWorkspace />}{activeWorkspace === 'settings' && <OperationSettingsPage />}</Suspense></AsyncLoadBoundary></div> : <AccessDeniedPage userName={currentUser?.name ?? ''} previewing={Boolean(previewUser)} onAccessGranted={refreshCurrentUser} />}
    </AppShell>
    </QuoteCadUploadPermission.Provider>
  )
}

function FeishuLogin({ error }: { error: string | null }) {
  return <main className="grid min-h-screen place-items-center bg-canvas px-5"><section className="w-full max-w-md rounded-card border border-border bg-surface p-8 text-center shadow-card"><div className="mx-auto grid size-12 place-items-center rounded-card bg-brand-deep text-brand-accent"><Sparkles size={22} /></div><h1 className="mt-5 text-xl font-semibold text-ink-strong">登录 AIBJ</h1><p className="mt-2 text-sm text-muted">使用飞书账号进入报价工作台。</p>{error && <p className="mt-4 rounded-control bg-danger-surface px-3 py-2 text-left text-xs text-danger">{error}</p>}<button type="button" onClick={() => { window.location.href = '/api/auth/feishu/start' }} className="mt-6 inline-flex h-10 items-center justify-center gap-2 rounded-control bg-brand-deep px-5 text-sm font-semibold text-white hover:bg-brand-deep-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2"><ShieldCheck size={16} />使用飞书登录</button></section></main>
}

function rolePreviewUser(user: AuthenticatedUser, roleCode: string): AdminPreviewUser | null {
  const role = previewRoles.find((item) => item.id === roleCode)
  if (!role || role.id === 'super_admin') return null
  return { unionId: user.unionId, name: user.name, avatarUrl: user.avatarUrl, isActive: true, previewRoleCode: role.id, roles: [{ code: role.id, name: role.name }], workspaceScopes: user.workspaceScopes, permissions: user.permissions ?? [] }
}

export default App
