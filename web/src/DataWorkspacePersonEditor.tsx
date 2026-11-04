import { useState } from 'react'
import { ConfirmDialog } from './ConfirmDialog'
import { PersonPicker } from './PersonBadge'
import { purchaserLabel, type PurchaserPerson } from './usePurchaserPeople'

export function DataWorkspacePersonEditor({ column, value, people, labels, disabled, onCommit, onCancel }: {
  column: string; value: string; people: PurchaserPerson[]; labels: Record<string, string>; disabled: boolean
  onCommit: (value: string) => void; onCancel: () => void
}) {
  const [clearing, setClearing] = useState(false)
  return <div className="min-w-0 px-1.5 py-1" onKeyDown={(event) => {
    if (event.key === 'Escape' && !clearing) { event.stopPropagation(); onCancel() }
  }}>
    <PersonPicker ariaLabel={'编辑' + column} options={people} value={value} disabled={disabled}
      selectedPerson={value ? { unionId: value, name: purchaserLabel(people, labels, value) } : undefined}
      emptyLabel={'请选择' + column} clearLabel={'清空' + column} size="cell" zIndex={80}
      onChange={(next) => { if (!next && value) setClearing(true); else if (next === value) onCancel(); else onCommit(next) }} />
    {clearing && <ConfirmDialog title={'清空' + column} message={'确认移除当前' + column + '「' + purchaserLabel(people, labels, value) + '」？这会修改此供应商的业务资料。'}
      confirmLabel={'确认清空' + column} variant="danger" busy={disabled} onCancel={() => setClearing(false)}
      onConfirm={() => { setClearing(false); onCommit('') }} />}
  </div>
}
