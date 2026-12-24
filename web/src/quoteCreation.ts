import type { ImportedProduct } from './quoteImport'
import type { QuoteRow } from './quoteTypes'
import { ApiError, RequestConnectionError, RequestTimeoutError, requestJsonWithIdempotency } from './apiClient'
import { readableApiError } from './errorMessages'
import { assertImageUploadFileCount } from '../../shared/upload-limits'
import { IMAGE_FILE_UNREADABLE_MESSAGE, isUnreadableFileError } from './quoteProductImages'
import { draftImageToUploadFile } from './quoteSubmissionImages'
import { quoteProductFieldErrors, type QuoteCreationFailure, type QuoteCreationResult } from './quoteCreationResult'

type Attempt = { key: string; signature: string; form: FormData }
export function createQuoteSubmissionSession() {
  return { batchId: crypto.randomUUID(), positions: new Map<string, number>(), attempts: new Map<string, Attempt>() }
}
export type QuoteSubmissionSession = ReturnType<typeof createQuoteSubmissionSession>
type CreatedQuote = { quote?: QuoteRow; recordId: string | null; localId: string; status: string | null; startedAt: string | null; completedAt: string | null; result: string | null }

function signature(product: ImportedProduct) {
  return JSON.stringify([product.productionRequirement, product.material, product.style, product.customer, product.sku, product.supplierNote ?? '',
    product.images.map((image) => [image.id, image.name, image.url, image.file?.size, image.file?.lastModified, image.file?.type]),
    (product.cadImages ?? []).map((image) => [image.id, image.name, image.url, image.file?.size, image.file?.lastModified, image.file?.type])])
}

async function prepareProduct(product: ImportedProduct) {
  assertImageUploadFileCount(product.images.length + (product.cadImages?.length ?? 0))
  const form = new FormData()
  const imageFields: string[] = []
  for (const [index, image] of product.images.entries()) {
    const field = `product-0-image-${index}`
    try {
      const file = await draftImageToUploadFile(image, `image-${index}.png`)
      form.append(field, file, image.name || file.name)
    } catch (reason) {
      const detail = isUnreadableFileError(reason)
        ? IMAGE_FILE_UNREADABLE_MESSAGE
        : reason instanceof Error
          ? reason.message
          : '图片读取失败，请重新选择。'
      throw new Error(`图片「${image.name || `第 ${index + 1} 张`}」：${detail}`)
    }
    imageFields.push(field)
  }
  const cadImageFields: string[] = []
  for (const [index, image] of (product.cadImages ?? []).entries()) {
    const field = `product-0-cad-image-${index}`
    try {
      const file = await draftImageToUploadFile(image, `cad-image-${index}.png`)
      form.append(field, file, image.name || file.name)
    } catch (reason) {
      const detail = isUnreadableFileError(reason)
        ? IMAGE_FILE_UNREADABLE_MESSAGE
        : reason instanceof Error
          ? reason.message
          : '图片读取失败，请重新选择。'
      throw new Error(`CAD图「${image.name || `第 ${index + 1} 张`}」：${detail}`)
    }
    cadImageFields.push(field)
  }
  form.append('products', JSON.stringify([{ description: product.productionRequirement.trim(), material: product.material,
    style: product.style, customer: product.customer.trim(), sku: product.sku.trim(), supplierNote: product.supplierNote?.trim() ?? '', imageFields, cadImageFields }]))
  return form
}

function createdQuote(record: CreatedQuote, product: ImportedProduct): QuoteRow {
  return record.quote ?? {
    feishuRecordId: record.recordId, localId: record.localId, item: `${product.style} · 新建产品`,
    style: product.style, customer: product.customer, sku: product.sku, material: product.material,
    amount: '待计算', status: '业务确认', image: product.images[0]?.url ?? null, submittedAt: '刚刚',
    description: product.productionRequirement, recognitionStatus: record.status, recognitionStartedAt: record.startedAt,
    recognitionCompletedAt: record.completedAt, recognitionResult: record.result,
  }
}

export async function submitQuoteProducts(products: ImportedProduct[], session = createQuoteSubmissionSession()): Promise<QuoteCreationResult> {
  const result: QuoteCreationResult = { quotes: [], savedProductIds: [], failures: [], recordId: null }
  for (const product of products) {
    if (!session.positions.has(product.id)) session.positions.set(product.id, session.positions.size + 1)
    const index = session.positions.get(product.id)!
    const failure: QuoteCreationFailure = { productId: product.id, index, sku: product.sku, sourceLabel: product.sourceLabel, message: '' }
    let sending = false
    try {
      const previous = session.attempts.get(product.id)
      if (previous && previous.signature !== signature(product)) throw new Error('上次提交结果尚未确认。请恢复该款提交时的内容并重试，确认结果后再编辑，避免重复建单。')
      if (index > 100) throw new Error('每批最多提交 100 款，请将超出的产品另建一批。')
      const fields = Object.values(quoteProductFieldErrors(product))
      if (fields.length) throw new Error(fields.join(' '))
      const attempt = previous ?? { key: crypto.randomUUID(), signature: signature(product), form: await prepareProduct(product) }
      session.attempts.set(product.id, attempt)
      sending = true
      const payload = await requestJsonWithIdempotency<{ records: CreatedQuote[] }>('/api/quotes', {
        method: 'POST', headers: { 'Idempotency-Key': attempt.key, 'X-Quote-Upload-Batch': session.batchId, 'X-Quote-Upload-Seq': String(index) }, body: attempt.form,
      })
      if (!Array.isArray(payload?.records) || payload.records.length !== 1 || !payload.records[0]?.localId) {
        throw new Error('服务未返回保存确认，请保持该款内容不变后重试；系统会核对上次提交，避免重复建单。')
      }
      result.quotes.push(createdQuote(payload.records[0], product))
      result.savedProductIds.push(product.id)
      result.recordId ??= payload.records[0].recordId || payload.records[0].localId
      session.attempts.delete(product.id)
    } catch (reason) {
      if (reason instanceof ApiError) {
        // Preserve the original body/key when the response cannot establish whether the transaction committed.
        if (reason.status >= 400 && reason.status < 500 && reason.status !== 408 && reason.status !== 409) session.attempts.delete(product.id)
        const detail = reason.code === 'image_type_invalid' ? reason.details || product.images.map((image) => image.name).join('、') : ''
        failure.message = `${readableApiError(new ApiError(reason.message, reason.status, reason.code, null, reason.details), `报价提交失败（HTTP ${reason.status}），请重试。`)}${detail ? ` 图片：${detail}` : ''}`
        failure.requestId = reason.requestId
      } else if (reason instanceof RequestTimeoutError) {
        failure.message = '报价提交超时，保存结果待确认。请保持该款内容不变后重试，系统会核对上次提交。'
        failure.requestId = reason.requestId
      } else if (reason instanceof RequestConnectionError) {
        failure.message = '网络连接中断，保存结果待确认。请保持该款内容不变后重试，系统会核对上次提交。'
        failure.requestId = reason.requestId
      } else {
        failure.message = reason instanceof Error ? reason.message : '无法连接报价服务，请重试。'
        if (sending && reason instanceof TypeError) failure.message = '网络连接中断，保存结果待确认。请保持该款内容不变后重试，系统会核对上次提交。'
      }
      result.failures.push(failure)
    }
  }
  return result
}
