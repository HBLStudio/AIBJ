import { ProductionTaskUpload } from './ProductionCurrentTask'
import { ProductionDetailSection } from './ProductionDetailSection'

export function ProductionDetailCadUpload({ files, disabled, hasSavedFiles, onAdd, onRemove }: {
  files: File[]; disabled: boolean; hasSavedFiles: boolean
  onAdd: (files: File[]) => void; onRemove: (index: number) => void
}) {
  return <ProductionDetailSection title="CAD 文件">
    <ProductionTaskUpload label="上传 CAD 文件" accept="image/*,video/*,.pdf,application/pdf" files={files} disabled={disabled} fill={!hasSavedFiles} onAdd={onAdd} onRemove={onRemove} />
    {hasSavedFiles && <p className="mt-2 text-xs text-muted">上传新 CAD 并保存后替换原 CAD 文件。</p>}
  </ProductionDetailSection>
}
