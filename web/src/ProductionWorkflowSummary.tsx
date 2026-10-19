import { PersonBadge } from './PersonBadge'
import type { ProductionDetail } from './productionWorkspaceTypes'

function nextStepText(status: string) {
  if (status === '工费确认中') return '下一步：工费确认完成后进入合同下单。'
  if (status === '待合同下单') return '下一步：采购员将在合同下单工作台处理。'
  if (status === '已完成') return '生产流程已完成，无需在本页继续操作。'
  if (status === '已作废') return '该生产单已作废，流程不再继续。'
  return '下一步：等待当前负责角色处理后继续。'
}

export function ProductionWorkflowSummary({ detail }: { detail: ProductionDetail }) {
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3" aria-label="生产流程摘要">
      <p className="text-sm text-muted">{nextStepText(detail.status)}</p>
      <div>
        <dl className="flex flex-wrap gap-x-5 gap-y-2">
          {[
            { label: '业务员', person: detail.salesperson },
            { label: '跟单员', person: detail.handler },
          ].map(({ label, person }) => (
            <div key={label} className="flex min-w-0 max-w-full items-center gap-2 text-sm">
              <dt className="shrink-0 text-muted">{label}：</dt>
              <dd className="min-w-0">
                {person ? <PersonBadge person={{ ...person, name: person.name ?? '未分配' }} /> : <span className="text-muted">未分配</span>}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  )
}
