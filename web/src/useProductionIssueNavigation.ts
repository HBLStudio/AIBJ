import { useEffect, useRef, useState } from 'react'
import type { ProductionListRecord } from './productionWorkspaceTypes'

export function useProductionIssueNavigation({ records, loading, error, allowedFields, locate, search }: {
  records: ProductionListRecord[]; loading: boolean; error: string | null; allowedFields: string[]
  locate: (field: string, recordId?: string) => void; search: (id: string) => void
}) {
  const [pending, setPending] = useState<{ recordId: string; field: string } | null>(null)
  const [message, setMessage] = useState('')
  const sawLoading = useRef(false)
  useEffect(() => {
    if (!pending) return
    if (records.some((record) => record.id === pending.recordId)) {
      locate(pending.field, pending.recordId); setPending(null); setMessage('已按记录编号搜索并定位失败项，未保存修改仍保留。')
    } else if (loading) sawLoading.current = true
    else if (sawLoading.current) {
      setPending(null); setMessage(error ? '定位失败：' + error : '未找到此生产单，可能已删除或当前身份无权查看；未保存修改仍保留。')
    }
  }, [error, loading, locate, pending, records])
  return {
    message,
    locate: (record: ProductionListRecord, field: string) => {
      if (!allowedFields.includes(field)) { setMessage('当前身份无法查看此字段，未保存修改仍保留。'); return }
      if (records.some((item) => item.id === record.id)) { locate(field, record.id); setMessage('已定位保存失败的单元格。'); return }
      sawLoading.current = false; setPending({ recordId: record.id, field }); setMessage('正在搜索并定位失败生产单…'); search(record.id)
    },
  }
}
