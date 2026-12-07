import { Workflow } from 'lucide-react'

const nodeStyle = {
  primary: { fill: '#eef8f5', stroke: '#087f68' },
  normal: { fill: '#ffffff', stroke: '#b9d8cf' },
  decision: { fill: '#fffaf2', stroke: '#d0a34a' },
  done: { fill: '#f1fbf4', stroke: '#39a865' },
  exception: { fill: '#fffaf2', stroke: '#d0a34a' },
  danger: { fill: '#fff7f5', stroke: '#c96d5b' },
} as const

type NodeKind = keyof typeof nodeStyle

function Box({ x, y, width = 142, height = 58, title, subtitle, kind = 'normal' }: { x: number; y: number; width?: number; height?: number; title: string; subtitle?: string; kind?: NodeKind }) {
  const style = nodeStyle[kind]
  return <g>
    <rect x={x} y={y} width={width} height={height} rx="12" fill={style.fill} stroke={style.stroke} strokeWidth="2" />
    <text x={x + width / 2} y={y + (subtitle ? 24 : 35)} textAnchor="middle" className="workflow-svg-title">{title}</text>
    {subtitle && <text x={x + width / 2} y={y + 43} textAnchor="middle" className="workflow-svg-subtitle">{subtitle}</text>}
  </g>
}

function Diamond({ x, y, title, subtitle }: { x: number; y: number; title: string; subtitle?: string }) {
  return <g>
    <polygon points={`${x + 66},${y} ${x + 132},${y + 42} ${x + 66},${y + 84} ${x},${y + 42}`} fill={nodeStyle.decision.fill} stroke={nodeStyle.decision.stroke} strokeWidth="2" />
    <text x={x + 66} y={y + 39} textAnchor="middle" className="workflow-svg-title">{title}</text>
    {subtitle && <text x={x + 66} y={y + 55} textAnchor="middle" className="workflow-svg-subtitle">{subtitle}</text>}
  </g>
}

function Edge({ d, label, labelX, labelY, dashed = false }: { d: string; label?: string; labelX?: number; labelY?: number; dashed?: boolean }) {
  return <g>
    <path d={d} fill="none" stroke="#6c8984" strokeWidth="2" markerEnd="url(#workflow-arrow)" strokeDasharray={dashed ? '7 6' : undefined} />
    {label && <text x={labelX} y={labelY} textAnchor="middle" className="workflow-svg-edge-label">{label}</text>}
  </g>
}

export function WorkflowWorkspace() {
  return <div className="mx-auto w-full max-w-[1260px] space-y-3">
    <header className="flex items-center gap-2"><Workflow size={19} className="text-brand" aria-hidden="true" /><h1 className="text-xl font-semibold text-ink-strong">系统流程</h1></header>
    <section className="overflow-x-auto rounded-panel border border-border bg-surface p-2 shadow-card sm:p-4" aria-label="尚达 PCM 业务流程图">
      <svg viewBox="0 0 1240 720" role="img" aria-labelledby="workflow-svg-title workflow-svg-desc" className="block min-w-[1060px] w-full">
        <title id="workflow-svg-title">尚达 PCM 业务流程图</title>
        <desc id="workflow-svg-desc">从珠宝报价开始，经过生产数据、CAD图确认、供应商确认、工费审核和合同下单；包含样品后续、重画、退回、作废和退货回路。</desc>
        <defs><marker id="workflow-arrow" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto"><path d="M0,0 L9,4.5 L0,9 z" fill="#6c8984" /></marker></defs>

        <text x="40" y="34" className="workflow-svg-lane">主流程</text>
        <Box x={40} y={62} title="珠宝报价" subtitle="提交审核" kind="primary" />
        <Box x={240} y={62} title="生产数据" subtitle="指派跟单 / CAD图" />
        <Box x={440} y={62} title="业务确认CAD图" subtitle="可生产 / 重画 / 作废" />
        <Box x={690} y={62} width={158} title="确认供应商" subtitle="供应商 / 报价员" />
        <Diamond x={908} y={49} title="需要工费" subtitle="审核？" />
        <Box x={1090} y={62} width={120} title="合同下单" subtitle="采购员" kind="done" />
        <Edge d="M182 91 H240" /><Edge d="M382 91 H440" /><Edge d="M582 91 H690" /><Edge d="M848 91 H908" /><Edge d="M1040 91 H1090" label="否" labelX={1064} labelY={82} />

        <text x="40" y="188" className="workflow-svg-lane">工费审核分支</text>
        <Box x={650} y={216} width={156} title="报价员填写" subtitle="工费报价处理中" kind="decision" />
        <Box x={870} y={216} width={156} title="老板审核" subtitle="通过 / 退回" kind="decision" />
        <Box x={1090} y={216} width={120} title="审核通过" subtitle="进入下单" kind="done" />
        <Edge d="M974 133 V180 H728 V216" label="是" labelX={805} labelY={172} /><Edge d="M806 245 H870" /><Edge d="M1026 245 H1090" /><Edge d="M948 216 V180 H520 V120" label="退回报价 / 跟单" labelX={720} labelY={172} dashed />

        <text x="40" y="358" className="workflow-svg-lane">样品 / 大货后续</text>
        <Box x={530} y={390} width={160} title="跟单提交产品影像" subtitle="照片必填 · 视频可选" /><Box x={750} y={390} width={160} title="业务确认产品" subtitle="入库 / 做大货 / 重做" /><Box x={970} y={390} width={150} title="流程完成" subtitle="已完成" kind="done" />
        <Edge d="M1150 120 V330 H610 V390" label="样品 / 大货" labelX={1070} labelY={320} /><Edge d="M690 419 H750" /><Edge d="M910 419 H970" /><Edge d="M830 390 V340 H610 V390" label="重新制作" labelX={615} labelY={333} dashed /><Edge d="M830 474 V530 H690 V590" label="确认做大货" labelX={755} labelY={522} dashed />

        <text x="40" y="564" className="workflow-svg-lane">异常回路</text>
        <Box x={240} y={590} width={160} title="CAD图重画" subtitle="回到提交CAD图" kind="exception" /><Box x={470} y={590} width={160} title="申请作废" subtitle="待跟单确认" kind="exception" /><Box x={700} y={590} width={160} title="退货 / 重新做" subtitle="业务确认" kind="exception" /><Box x={930} y={590} width={160} title="已作废 / 已退货" subtitle="流程终止" kind="danger" />
        <Edge d="M511 120 V530 H320 V590" label="重画" labelX={480} labelY={522} dashed /><Edge d="M511 120 V550 H550 V590" label="作废" labelX={555} labelY={542} dashed /><Edge d="M830 474 V550 H780 V590" label="退货" labelX={805} labelY={542} dashed /><Edge d="M860 619 H930" /><Edge d="M630 619 H700" /><Edge d="M400 619 H470" />
      </svg>
    </section>
    <div className="flex flex-wrap gap-x-5 gap-y-1 px-1 text-xs text-muted"><span><i className="mr-1 inline-block size-2 rounded-full bg-brand" />业务节点</span><span><i className="mr-1 inline-block size-2 rounded-full bg-[#d0a34a]" />审核节点</span><span><i className="mr-1 inline-block size-2 rounded-full bg-[#d0a34a]" />退回 / 申请</span><span><i className="mr-1 inline-block size-2 rounded-full bg-[#c96d5b]" />作废终态</span><span>实线：主路径&nbsp;&nbsp;虚线：分支或回退</span></div>
  </div>
}
