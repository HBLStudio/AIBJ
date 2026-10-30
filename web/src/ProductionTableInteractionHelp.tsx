import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { CircleHelp } from 'lucide-react'
import { uiButtonClass } from './UiButton'

const tips = [
  ['选中与编辑', '单击选中；直接键入替换。双击、Enter 或 F2 编辑原文；Esc 取消本次编辑。'],
  ['人员选择', '单击选中人员格；双击、Enter/F2 或点箭头打开人员列表。选中后 Delete/Backspace 或点 × 清空；搜索有文字时删除键只编辑搜索。'],
  ['复制文字', '选中格后 Ctrl+C 复制整格。只读格可直接拖选可见文字复制；显示不全时双击或按 Enter/F2 查看全文。拖动格子留白或按住 Shift 可框选单元格。'],
  ['批量粘贴', '选中网格后 Ctrl+V 按行列粘贴；进入文字编辑后只在当前格按光标插入。'],
  ['选区尺寸', '一个值铺满选区；多格尺寸不一致时，从活动格按源尺寸展开，预览后应用。'],
  ['清空内容', '选中后 Delete/Backspace 清空允许清空的格，不删除记录。附件通过本格附件管理清空。'],
  ['向下填充', 'Ctrl+D 从选区顶行填下方；单行或单格取当前页上一行，不跨页。'],
  ['撤销与重做', '未保存的批量操作可用 Ctrl+Z 撤销、Ctrl+Shift+Z 重做；保存后的业务修改不在此撤销。'],
  ['提交修改', '修改先暂存，点击“保存”才提交。只读、必填和选项限制仍生效，跳过或失败请查看明细。'],
] as const

export function ProductionTableInteractionHelp() {
  const root = useRef<HTMLDetailsElement>(null)
  const [placement, setPlacement] = useState({ above: false, maxHeight: 360 })
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (root.current?.open && event.target instanceof Node && !root.current.contains(event.target)) root.current.open = false
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [])
  const keyDown = (event: KeyboardEvent<HTMLDetailsElement>) => {
    if (event.key !== 'Escape' || !root.current?.open) return
    event.preventDefault(); event.stopPropagation()
    root.current.open = false
    root.current.querySelector('summary')?.focus()
  }
  return <details ref={root} className="relative shrink-0" onKeyDown={keyDown} onToggle={(event) => {
    if (!event.currentTarget.open) return
    const rect = event.currentTarget.querySelector('summary')!.getBoundingClientRect()
    const below = window.innerHeight - rect.bottom - 20
    const above = below < 280 && rect.top > below
    setPlacement({ above, maxHeight: Math.max(120, (above ? rect.top - 20 : below)) })
  }}>
    <summary role="button" className={uiButtonClass('secondary', 'cursor-pointer list-none [&::-webkit-details-marker]:hidden')}><CircleHelp size={14} aria-hidden="true" />表格操作说明</summary>
    <div role="region" aria-label="表格操作快捷说明" className={'absolute right-0 z-[80] w-[390px] max-w-[calc(100vw-32px)] overflow-y-auto rounded-panel border border-border bg-surface p-4 text-sm shadow-panel ' + (placement.above ? 'bottom-full mb-2' : 'top-full mt-2')} style={{ maxHeight: placement.maxHeight }}>
      <p className="mb-3 text-xs text-muted">快捷键中的 Ctrl，在 macOS 可使用 ⌘。修改后仍需点击保存。</p>
      <dl className="space-y-3">{tips.map(([title, text]) => <div key={title}><dt className="font-semibold text-ink">{title}</dt><dd className="mt-1 text-xs leading-5 text-muted">{text}</dd></div>)}</dl>
    </div>
  </details>
}
