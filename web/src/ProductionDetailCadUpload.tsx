import { ProductionTaskUpload } from './ProductionCurrentTask'
import { ProductionDetailSection } from './ProductionDetailSection'

export function ProductionDetailCadUpload({ files, disabled, hasSavedFiles, onAdd, onRemove }: {
  files: File[]; disabled: boolean; hasSavedFiles: boolean
  onAdd: (files: File[]) => void; onRemove: (index: number) => void
}) {
  return <ProductionDetailSection title="CAD图">
    <ProductionTaskUpload label="上传CAD图" accept="image/*,video/*,.pdf,application/pdf" files={files} disabled={disabled} fill={!hasSavedFiles} onAdd={onAdd} onRemove={onRemove} />
    {hasSavedFiles && <p className="mt-2 text-xs text-muted">上传并保存新的CAD图后会替换原版本。</p>}
  </ProductionDetailSection>
}
