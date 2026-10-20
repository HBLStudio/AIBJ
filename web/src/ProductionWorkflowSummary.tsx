import { PersonBadge } from './PersonBadge'
import { productionWorkflowSummaryState } from './productionWorkflowSummaryModel'
import type { ProductionDetail } from './productionWorkspaceTypes'

export function ProductionWorkflowSummary({ detail }: { detail: ProductionDetail }) {
  const summary = productionWorkflowSummaryState(detail.status)
  const person = summary.assignee ? detail[summary.assignee] : null

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm" aria-label="生产流程摘要">
      <p className="text-muted">{summary.role ? `等待${summary.role}处理：` : summary.message}</p>
      {summary.role && (person
        ? <PersonBadge person={{ ...person, name: person.name ?? '未分配' }} />
        : <span className="text-muted">未分配</span>)}
    </div>
  )
}
