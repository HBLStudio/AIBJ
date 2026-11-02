import { useRef, useState } from 'react'
import { ConfirmDialog } from './ConfirmDialog'
import type { ProductionTableEditing } from './useProductionTableEditing'

type Transition = { kind: 'view' | 'action'; run: () => void }

export function useProductionDraftTransition(editing: ProductionTableEditing) {
  const [pending, setPending] = useState<Transition | null>(null)
  const [error, setError] = useState('')
  const saving = useRef(false)
  const request = (run: () => void, kind: Transition['kind'] = 'view') => {
    if (editing.batchSaving || editing.saving) return
    if (editing.hasPending()) { setError(''); setPending({ kind, run }) }
    else run()
  }
  const save = async () => {
    if (!pending || saving.current) return
    saving.current = true; setError('')
    try {
      if (await editing.saveAll()) { setPending(null); pending.run() }
      else setError('业务数据未全部保存成功，已保留待保存修改。请修正或重试后继续。')
    } catch { setError('保存未完成，修改仍保留，请重试。') }
    finally { saving.current = false }
  }
  const dialog = pending && <ConfirmDialog title={pending.kind === 'view' ? '切换视图前保存业务数据' : '办理前保存业务数据'} message="当前存在未保存的业务数据修改，涉及整个列表的办理保护。结束单元格编辑不代表保存成功；保存个人视图也不会保存业务数据。" busy={editing.batchSaving || editing.saving > 0} error={error} cancelLabel="返回编辑" confirmLabel={pending.kind === 'view' ? '保存并切换' : '保存后继续办理'} onCancel={() => { setPending(null); setError('') }} onConfirm={() => { void save() }} extraAction={pending.kind === 'view' ? { label: '放弃并切换', onClick: () => { editing.discardAll(); setPending(null); pending.run() } } : undefined} />
  return { request, dialog }
}
