import type { ImportedProduct } from './quoteImport'
import type { QuoteRow } from './quoteTypes'
import { ApiError, RequestTimeoutError, requestJsonWithIdempotency } from './apiClient'
import { assertImageUploadFileCount, imageTooManyMessage } from '../../shared/upload-limits'
import { IMAGE_TOO_SMALL_MESSAGE, MAX_IMAGE_UPLOAD_LABEL } from './uploadLimits'
import { draftImageToUploadFile } from './quoteSubmissionImages'

export async function submitQuoteProducts(products: ImportedProduct[]) {
  assertImageUploadFileCount(products.reduce((total, product) => total + product.images.length, 0))
  const form = new FormData()
  const metadata = await Promise.all(products.map(async (product, productIndex) => ({
    description: product.productionRequirement.trim(), material: product.material, style: product.style, customer: product.customer.trim(), sku: product.sku.trim(),
    imageFields: await Promise.all(product.images.map(async (image, imageIndex) => {
      const field = `product-${productIndex}-image-${imageIndex}`
      const file = await draftImageToUploadFile(image, `image-${imageIndex}.png`)
      form.append(field, file, image.name || file.name)
      return field
    })),
  })))
  form.append('products', JSON.stringify(metadata))
  const messages: Record<string, string> = {
    unauthenticated: '登录已失效，请重新登录后提交。',
    multipart_required: '报价图片未能正确上传，请重新选择图片后提交。',
    invalid_products: '产品数量无效，请检查后重试。',
    invalid_products_json: '产品信息格式无效，请重新导入后提交。',
    product_fields_required: '请为每款产品补齐图片、补充描述、材质、款式和客户名称。',
    product_image_invalid: '产品图片数据无效，请重新选择图片后提交。',
    image_too_large: `图片不能超过${MAX_IMAGE_UPLOAD_LABEL}。`,
    image_too_many: imageTooManyMessage(),
    image_too_small: IMAGE_TOO_SMALL_MESSAGE,
    local_quote_create_failed: '本地报价保存失败，请稍后重试。',
    feishu_quote_create_failed: '飞书同步失败，本地记录已保存，将自动重试。',
    database_not_configured: '数据库未就绪，请稍后重试。',
  }
  type CreatedQuote = { quote?: QuoteRow; recordId: string | null; localId: string; status: string | null; startedAt: string | null; completedAt: string | null; result: string | null }
  let payload: { records: CreatedQuote[] }
  try {
    payload = await requestJsonWithIdempotency<typeof payload>('/api/quotes', { method: 'POST', headers: { 'Idempotency-Key': globalThis.crypto.randomUUID() }, body: form })
  } catch (reason) {
    if (reason instanceof RequestTimeoutError) throw new Error('报价提交超时，请检查网络后重试。')
    if (reason instanceof ApiError) {
      const message = messages[reason.code ?? ''] ?? `报价提交失败（HTTP ${reason.status}），请稍后重试。`
      throw new Error(`${message}${reason.requestId ? ` 请求 ID：${reason.requestId}` : ''}`)
    }
    throw new Error('无法连接报价服务，请确认 API 已启动。')
  }
  const quotes: QuoteRow[] = [
    ...payload.records.map((record, index) => record.quote ?? {
      feishuRecordId: record.recordId,
      localId: record.localId,
      item: products[index]?.style ? `${products[index].style} · 新建产品` : '待命名产品',
      style: products[index]?.style ?? '',
      customer: products[index]?.customer ?? '未填写',
      sku: products[index]?.sku ?? '',
      material: products[index]?.material ?? '',
      amount: '待计算',
      status: '业务确认',
      image: products[index]?.images[0]?.url ?? null,
      submittedAt: '刚刚',
      description: products[index]?.productionRequirement ?? '',
      recognitionStatus: record.status,
      recognitionStartedAt: record.startedAt,
      recognitionCompletedAt: record.completedAt,
      recognitionResult: record.result,
    }),
  ]
  return { quotes, recordId: payload.records.find((record) => record.recordId)?.recordId ?? null }
}
