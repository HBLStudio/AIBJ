import { statusBadgeTone } from './StatusBadge'
import { workspaceOrderStatusText, workspaceStatusText } from './workspaceStatusColumn'

export function WorkspaceStatusCell({ workflow, order, tone }: { workflow?: string | null; order?: string | null; tone?: string }) {
  const workflowText = workflow?.trim() || '—'
  const orderText = workspaceOrderStatusText(order)
  const singleVoided = workflowText === '已作废' && orderText === '已作废'
  return <span data-workspace-status className={`inline-block max-w-full rounded-md px-2 py-[3px] text-center text-xs font-medium leading-5 ${statusBadgeTone(tone ?? workflowText).wrap}`} title={singleVoided ? workflowText : workspaceStatusText(workflow, order)}>
    <span data-status={workflowText} data-workspace-workflow-status className="inline-block max-w-full break-words align-top">{workflowText}{singleVoided ? null : <span>·</span>}</span>{singleVoided ? null : <><wbr /><span data-status={orderText} data-workspace-order-status className="inline-block max-w-full break-words align-top">{orderText}</span></>}
  </span>
}
