import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import { OperationsPeopleTab, type OperationsUser } from '../../web/src/OperationsPeopleTab'
import { AppHeader } from '../../web/src/AppHeader'
import { orderedPersonnelSaveSteps, type PersonnelSaveChange } from '../../web/src/operationsPeopleSave'
import type { AdminPreviewUser } from '../../web/src/adminUserSwitcherModel'
import { requestJson } from '../../web/src/apiClient'
import { OperationCenterProvider } from '../../web/src/OperationCenter'
import { workspaceCatalog } from '../../web/src/workspaceCatalog'
import '../../web/src/styles.css'

const name = '隔离测试人员'
const initialUser: OperationsUser = {
  unionId: 'fixture-person', name, avatarUrl: null, isActive: true,
  defaultQuoter: null, grayEnabled: false,
  roles: [{ code: 'workspace_reader', name: '仅阅读' }, { code: 'workspace_editor', name: '可编辑' }],
  workspaceScopes: { read: [], edit: [] },
}
const admin = {
  unionId: 'fixture-admin', name: '隔离管理员很长的姓名用于验证界面', avatarUrl: null,
  enName: null, email: null,
  roles: [{ code: 'super_admin', name: '超级管理员' }, { code: 'sales', name: '业务员' }, { code: 'quoter', name: '报价员' }, { code: 'workspace_reader', name: '仅阅读' }],
  workspaceScopes: { read: ['production' as const], edit: [] },
}

function Fixture() {
  const [users, setUsers] = useState([initialUser])
  const [saving, setSaving] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [preview, setPreview] = useState<AdminPreviewUser | null>(null)
  const [query, setQuery] = useState('')
  async function save(changes: PersonnelSaveChange[]) {
    setSaving('*')
    setError('')
    try {
      for (const step of orderedPersonnelSaveSteps(changes).roles) {
        const result = await requestJson<{ user: OperationsUser }>(`/api/admin/users/${step.user.unionId}/role`, {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ roleCodes: step.roleCodes, workspaceScopes: step.workspaceScopes }),
        })
        setUsers((current) => current.map((user) => user.unionId === result.user.unionId ? result.user : user))
      }
    } catch {
      setError('保存失败，请重试；本次草稿已保留。')
    } finally { setSaving(null) }
  }
  return <BrowserRouter><OperationCenterProvider>
    <AppHeader fillViewport={false} isDetailPage={false} onReturnToList={() => {}}
      activeWorkspace="operations" visibleWorkspaces={workspaceCatalog.filter((item) => ['quotation', 'production', 'labor', 'contract', 'operations', 'settings'].includes(item.id))}
      currentUser={admin} previewUser={preview} onActingRoleSelect={async (value) => { setPreview(value) }}
      currentRecordId={null} currentSystemId={null} currentBitableRecord={null} currentLaborLocalId={null}
      currentSku={null} currentLegacyQuote={null} currentLegacyLabor={null}
      currentLaborUrgent={false} currentRelatedQuoteId={null} canLinkRelatedQuote={false} onLinkRelatedQuote={() => {}} />
    <main className="p-4">
      {error && <p role="alert">{error}</p>}
      <OperationsPeopleTab users={users} userTotal={1} userPage={1} userPageCount={1} userQuery={query} userStatus="active" userRole=""
        defaultQuoterOptions={[]} requests={[]} loading={false} reviewingId={null} savingUnionId={saving}
        onToggleGrayEnabled={() => {}} contactSync={null} syncingContact={false} pendingDecision={null}
        onDecide={() => {}} onCancelDecision={() => {}} onConfirmDecision={() => {}}
        onSavePeople={(changes) => void save(changes)} onSyncContact={() => {}} onUserQueryChange={setQuery}
        onUserStatusChange={() => {}} onUserRoleChange={() => {}} onUserPreviousPage={() => {}} onUserNextPage={() => {}} />
      <output className="sr-only" data-testid="formal-person">{JSON.stringify(users[0].workspaceScopes)}</output>
      <output className="sr-only" data-testid="identity">{preview?.previewRoleCode ?? preview?.unionId ?? 'actual'}</output>
    </main>
  </OperationCenterProvider></BrowserRouter>
}
createRoot(document.getElementById('personnel-root')!).render(<StrictMode><Fixture /></StrictMode>)
