import { useState } from 'react'
import { UiButton, type UiButtonVariant } from '../web/src/UiButton'
import { LoadingStatus } from '../web/src/LoadingStatus'
import { ConfirmDialog } from '../web/src/ConfirmDialog'
import { DetailSaveFeedback } from '../web/src/DetailSaveFeedback'

export function ControlsGallery() {
  const [dialog, setDialog] = useState(false)
  const [failed, setFailed] = useState(true)
  const tones: Array<{ variant: UiButtonVariant; label: string }> = [
    { variant: 'primary', label: '主要操作' }, { variant: 'secondary', label: '次要操作' },
    { variant: 'warning', label: '警告操作' }, { variant: 'danger', label: '危险操作' },
  ]
  return <div className="mx-auto max-w-4xl space-y-5 text-text">
    <header><h1 className="text-xl font-semibold text-ink-strong">UI 状态对照</h1><p className="mt-1 text-sm text-muted">仅用于本地测试；展示现有组件，不连接业务服务。</p></header>
    <section className="rounded-panel border border-border bg-surface p-5" aria-label="按钮状态">
      <h2 className="mb-4 font-semibold text-ink">按钮 · 正常 / 禁用</h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{tones.map(({ variant, label }) => <div key={variant} className="flex flex-col items-start gap-3">
        <UiButton variant={variant}>{label}</UiButton><UiButton variant={variant} disabled>{label}（禁用）</UiButton>
      </div>)}</div>
      <button type="button" className="mt-4 cursor-grab rounded-control border border-border px-3 py-2 text-sm">拖动控件</button>
    </section>
    <section className="rounded-panel border border-border bg-surface p-5" aria-label="输入状态">
      <h2 className="mb-4 font-semibold text-ink">输入 · 键盘焦点 / 禁用</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-2 text-sm"><span className="block">焦点输入示例</span><input aria-label="焦点输入示例" placeholder="使用 Tab 或点击输入"
          className="h-10 w-full rounded-control border border-border px-3 outline-none focus:border-brand focus:ring-2 focus:ring-brand/15" /></label>
        <label className="space-y-2 text-sm"><span className="block">禁用输入示例</span><input aria-label="禁用输入示例" disabled value="当前不可编辑" readOnly
          className="h-10 w-full cursor-not-allowed rounded-control border border-border bg-surface-muted px-3 text-muted" /></label>
      </div>
    </section>
    <section className="rounded-panel border border-border bg-surface p-5" aria-label="读取状态">
      <h2 className="mb-4 font-semibold text-ink">读取 · 加载 / 错误 / 空态</h2>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-control bg-surface-muted p-3 text-sm"><LoadingStatus>正在读取记录…</LoadingStatus></div>
        <div className="space-y-3 rounded-control border border-danger-border bg-danger-surface p-3">
          {failed ? <><p role="alert" className="text-sm text-danger">示例：暂时无法读取记录。</p><UiButton size="sm" onClick={() => setFailed(false)}>重试示例</UiButton></>
            : <p role="status" className="text-sm text-muted">示例重试完成，暂无记录。</p>}
        </div>
        <p className="rounded-control border border-border p-3 text-sm text-muted">当前没有符合条件的记录。</p>
      </div>
    </section>
    <section className="rounded-panel border border-border bg-surface p-5" aria-label="保存状态对照">
      <h2 className="mb-4 font-semibold text-ink">保存 · 未保存 / 保存中 / 已保存 / 失败</h2>
      <div className="flex flex-wrap gap-4">
        <DetailSaveFeedback dirty saving={false} outcome="idle" />
        <DetailSaveFeedback dirty saving outcome="idle" />
        <DetailSaveFeedback dirty={false} saving={false} outcome="saved" />
        <DetailSaveFeedback dirty saving={false} outcome="failed" />
      </div>
    </section>
    <section className="flex flex-wrap items-center gap-3 rounded-panel border border-border bg-surface p-5">
      <UiButton onClick={() => setDialog(true)}>打开示例弹窗</UiButton>
      {['quote', 'production', 'labor', 'copy', 'silver', 'settings'].map((view) => <a key={view} href={`?view=${view}`} className="text-sm text-brand underline">{({ quote: '报价建单', production: '生产建单', labor: '工费建单', copy: '复制准备', silver: '银价历史', settings: '操作设置' })[view]}</a>)}
    </section>
    {dialog && <ConfirmDialog title="控件状态弹窗" message="检查焦点进入、Tab 环绕与关闭后的焦点恢复；此示例不提交业务数据。"
      onCancel={() => setDialog(false)} onConfirm={() => setDialog(false)} />}
  </div>
}
