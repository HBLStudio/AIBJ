import { createContext, useContext } from 'react'
import type { DocumentKind } from '../../shared/document-relationships'
import { isScopedWorkspaceRole, workspaceScopeAllowsRole } from '../../shared/workspace-scopes'
import type { AdminPreviewUser } from './AdminUserSwitcher'
import type { AuthenticatedUser } from './App'

export type DocumentDetailAccess = {
  currentUser: AuthenticatedUser | null
  previewUser: AdminPreviewUser | null
  workspaceViewKey: string
}

export const DocumentDetailAccessContext = createContext<DocumentDetailAccess>({
  currentUser: null,
  previewUser: null,
  workspaceViewKey: 'anonymous:actual',
})

export function useDocumentDetailAccess() {
  return useContext(DocumentDetailAccessContext)
}

export function resolveDocumentDetailPermissions(access: DocumentDetailAccess, kind: DocumentKind) {
  const { currentUser, previewUser } = access
  const actingRoles = (previewUser?.roles ?? currentUser?.roles ?? [])
    .map((role) => role.code)
    .filter((code) => !isScopedWorkspaceRole(code) || workspaceScopeAllowsRole(previewUser?.workspaceScopes ?? currentUser?.workspaceScopes, code, kind))
  const actingUnionId = previewUser?.unionId ?? currentUser?.unionId ?? null
  const hasActingRole = (...codes: string[]) => codes.some((code) => actingRoles.includes(code))
  return {
    actingRoles,
    actingUnionId,
    canConfigureReferenceTables: !previewUser && (currentUser?.roles.some((role) => role.code === 'super_admin') ?? false),
    workflowEnabled: !previewUser || Boolean(previewUser.previewRoleCode),
    canEditDescription: hasActingRole('super_admin', 'sales', 'quoter'),
    canEditLabor: hasActingRole('super_admin', 'quoter', 'design_dev', 'boss'),
    canEditProductionFields: hasActingRole('workspace_editor'),
    canSalesActProduction: hasActingRole('sales', 'super_admin', 'design_dev', 'quoter'),
    canFollowActProduction: hasActingRole('order_follower', 'design_dev', 'super_admin'),
    canReviewProductionClose: hasActingRole('production_closer'),
    canCommentProduction: hasActingRole('sales', 'super_admin', 'order_follower', 'design_dev', 'quoter'),
  }
}
