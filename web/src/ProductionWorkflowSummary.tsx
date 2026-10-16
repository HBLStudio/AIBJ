import { ArrowRight, CheckCircle2, Users } from 'lucide-react'
import { PersonBadge } from './PersonBadge'
import { productionStepDescription } from '../../shared/production-workflow-steps'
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
    <div className="space-y-5" aria-label="生产流程摘要">
      <div className="rounded-control border border-[#d6e8e1] bg-[#f4fbf8] px-4 py-3">
        <p className="text-sm font-semibold text-ink">{productionStepDescription(detail.status)}</p>
        <p className="mt-1 flex items-center gap-1.5 text-sm text-text"><ArrowRight size={14} aria-hidden="true" />{nextStepText(detail.status)}</p>
      </div>
      <div>
        <h3 className="flex items-center gap-1.5 text-xs font-semibold text-text"><Users size={14} aria-hidden="true" />相关人员</h3>
        <dl className="mt-3 flex flex-wrap gap-5">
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
      <p className="flex items-center gap-1.5 text-xs text-muted"><CheckCircle2 size={14} className="text-brand" aria-hidden="true" />当前页面没有待处理动作。</p>
    </div>
  )
}
