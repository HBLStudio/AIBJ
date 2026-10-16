import { useState } from 'react'
import { useOperationCenter } from './OperationCenter'
import { bulkQuoteCreateConfirmMessage, MATERIAL_OPTIONS, STYLE_OPTIONS, type ImportedProduct } from './quoteImport'
import type { FieldErrors } from './NewQuoteProductCard'
import { PRE_RECOGNITION_SUBMIT_BLOCKED } from './preRecognition'

export function useNewQuoteSubmit({ products, recognitionRunning, onClose, onSubmit, setError, setFieldErrors }: {
  products: ImportedProduct[]
  recognitionRunning: (id: string) => boolean
  onClose: () => void
  onSubmit: (products: ImportedProduct[]) => Promise<string | null | void>
  setError: (error: string) => void
  setFieldErrors: (errors: Record<string, FieldErrors>) => void
}) {
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false)
  const startOperation = useOperationCenter()
  const submit = (confirmed = false) => {
    if (products.some((product) => recognitionRunning(product.id))) {
      setBulkConfirmOpen(false)
      setError(PRE_RECOGNITION_SUBMIT_BLOCKED)
      return
    }
    if (!products.length) {
      setError('请先添加至少一个产品。')
      return
    }
    const errors: Record<string, FieldErrors> = {}
    products.forEach((product) => {
      const fields: FieldErrors = {}
      if (!product.images.length) fields.images = '请补充至少一张产品图片。'
      if (!product.productionRequirement.trim()) fields.productionRequirement = '请输入补充描述。'
      if (!MATERIAL_OPTIONS.includes(product.material as (typeof MATERIAL_OPTIONS)[number])) fields.material = '请选择材质。'
      if (!STYLE_OPTIONS.includes(product.style as (typeof STYLE_OPTIONS)[number])) fields.style = '请选择款式。'
      if (!product.customer.trim()) fields.customer = '请输入客户名称。'
      if (Object.keys(fields).length) errors[product.id] = fields
    })
    if (Object.keys(errors).length) {
      setBulkConfirmOpen(false)
      setFieldErrors(errors)
      setError(`请补齐 ${Object.keys(errors).length} 款产品的必填项。`)
      const first = products.find((product) => errors[product.id])
      document.querySelector(`[data-product-id="${first?.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    if (!confirmed && bulkQuoteCreateConfirmMessage(products.length)) {
      setError('')
      setBulkConfirmOpen(true)
      return
    }
    setBulkConfirmOpen(false)
    setError('')
    onClose()
    const recordTitle = products.length === 1
      ? [products[0]?.material, products[0]?.style, products[0]?.customer].filter(Boolean).join(' · ') || '新建报价'
      : `${products.length} 款产品`
    startOperation({ label: '保存报价', recordTitle, stages: [{ id: 'submit', label: '提交请求' }, { id: 'process', label: '创建报价记录' }, { id: 'finish', label: '刷新报价列表' }], execute: async ({ setStage }) => {
      setStage('process')
      const recordId = await onSubmit(products)
      setStage('finish')
      return recordId
    } })
  }
  return { bulkConfirmOpen, setBulkConfirmOpen, submit }
}
