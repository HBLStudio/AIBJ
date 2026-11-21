import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { WorkspaceColumnFilter, WorkspaceColumnFilterMeta } from './workspaceListModel'
import type { WorkspaceFilterOperator } from './workspaceFilterSort'

export type WorkspaceFilterFieldOption = {
  field: string
  label: string
  icon?: LucideIcon
  /** Keep the source order for schema driven tables such as 数据管理. */
  preserveOrder?: boolean
  /** Keep an existing condition readable without offering a duplicate field for new conditions. */
  selectable?: boolean
}

export type WorkspaceFilterEditorArgs = {
  field: string
  meta: WorkspaceColumnFilterMeta | undefined
  selectedFilter: WorkspaceColumnFilter | undefined
  operator?: WorkspaceFilterOperator
  onOperatorChange?: (operator: WorkspaceFilterOperator) => void
  onFilter: (filter: Omit<WorkspaceColumnFilter, 'field'>) => void
}

export type WorkspaceFilterEditorRenderer = (args: WorkspaceFilterEditorArgs) => ReactNode
