import { ChoiceGroup } from './ProductionOrderChoiceGroup'

export function ProductionBulkMoldChoice({ value, busy, onChange }: {
  value: boolean | null; busy: boolean; onChange: (value: boolean) => void
}) {
  return <fieldset disabled={busy} className="min-w-0 text-sm text-ink">
    <legend className="font-medium">需要确认版种 <span className="text-danger">*</span></legend>
    <ChoiceGroup ariaLabel="需要确认版种" value={value}
      options={[{ label: '需要', value: true }, { label: '不需要', value: false }]} onChange={onChange} />
    <p className="mt-2 text-xs leading-5 text-muted">请重新确认本次大货是否需要版种影像。</p>
  </fieldset>
}
