import { ChoiceGroup } from './ProductionOrderChoiceGroup'

export function ProductionProductImagesChoice({ value, busy, onChange }: {
  value: boolean | null; busy: boolean; onChange: (value: boolean) => void
}) {
  return <fieldset disabled={busy} className="min-w-0 text-sm text-ink">
    <legend className="font-medium">是否需要提供产品影像 <span className="text-danger">*</span></legend>
    <ChoiceGroup ariaLabel="是否需要提供产品影像" value={value}
      options={[{ label: '需要', value: true }, { label: '不需要', value: false }]} onChange={onChange} />
  </fieldset>
}
