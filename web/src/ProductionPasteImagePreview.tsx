import { useEffect, useState } from 'react'
import type { ProductionImagePasteTarget } from './productionAttachmentPaste'
import { productionAttachmentFiles } from './productionAttachmentClear'

function ImageGroup({ target }: { target: ProductionImagePasteTarget }) {
  const [urls, setUrls] = useState<string[]>([])
  useEffect(() => { const values = target.files.map((file) => URL.createObjectURL(file)); setUrls(values); return () => values.forEach((url) => URL.revokeObjectURL(url)) }, [target.files])
  return <tr className="border-t border-border"><td className="p-2 align-top">{target.record.businessId || target.record.id}<br />{target.record.sku || '未填写SKU'} · {target.label}</td><td className="p-2 align-top">{target.mode === 'append' ? '追加' : '覆盖'} {target.files.length} 张图片{target.mode === 'replace' && <>，原有 {productionAttachmentFiles(target.record, target.field).length} 个附件将替换</>}</td><td className="p-2"><div className="flex flex-wrap gap-1">{urls.map((url, index) => <img key={url} src={url} alt={target.files[index]?.name ?? '待粘贴图片'} className="size-14 rounded border border-border object-contain" />)}</div></td></tr>
}

export function ProductionPasteImagePreview({ targets }: { targets: ProductionImagePasteTarget[] }) {
  if (!targets.length) return null
  return <div aria-label="图片与生产单对应关系" className="max-h-64 overflow-auto rounded-control border border-border"><table className="w-full text-left text-xs leading-5"><thead className="sticky top-0 bg-surface-muted"><tr><th className="p-2">目标生产单 / 图片列</th><th className="p-2">处理方式</th><th className="p-2">图片（前20格）</th></tr></thead><tbody>{targets.slice(0, 20).map((target) => <ImageGroup key={target.record.id + ':' + target.field} target={target} />)}</tbody></table></div>
}
