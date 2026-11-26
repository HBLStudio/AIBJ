import type { FastifyRequest } from 'fastify'
import { MAX_IMAGE_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_TOTAL_BYTES, multipartLimitError } from '../../shared/upload-limits.js'
import type { BaseImage } from './feishu-base.js'
import { validateQuoteImageUploads } from './quote-image-write.js'
import { parseCreationContext, publicCreationError } from './public-project-owner.js'
import { parseProductsInput } from './quote-create-routes.js'
import { parsePublicOrder } from './public-labor-api.js'
import type { PreparedOrder } from './design-dev-orders.js'
import type { LocalQuoteProduct } from './quote-store-create.js'

export function requiredProjectKey(value: unknown) {
  if (typeof value !== 'string' || !/^[-A-Za-z0-9._:]{1,200}$/.test(value.trim())) throw publicCreationError('creation_idempotency_key_invalid')
  return value.trim()
}

export async function readProjectInput(request: FastifyRequest, kind: 'quote' | 'labor') {
  if (!request.isMultipart()) throw publicCreationError('multipart_required')
  const fieldName = kind === 'quote' ? 'products' : 'orders'
  const fields = new Map<string, unknown>()
  const images = new Map<string, BaseImage>()
  let size = 0
  try {
    for await (const part of request.parts()) {
      if (part.type === 'field') {
        if (part.fieldname !== 'context' && part.fieldname !== fieldName) throw publicCreationError('unexpected_multipart_field')
        if (fields.has(part.fieldname)) throw publicCreationError(part.fieldname === 'context' ? 'invalid_creation_context' : `invalid_${fieldName}_json`)
        fields.set(part.fieldname, part.value)
      } else {
        if (!part.mimetype.startsWith('image/')) throw publicCreationError('image_type_invalid', 415)
        if (images.has(part.fieldname)) throw publicCreationError('duplicate_image_file_field')
        if (images.size >= 20) throw publicCreationError('image_too_many')
        const buffer = await part.toBuffer()
        size += buffer.byteLength
        if (buffer.byteLength > MAX_IMAGE_UPLOAD_BYTES || size > MAX_IMAGE_UPLOAD_TOTAL_BYTES) throw publicCreationError('image_total_too_large', 413)
        images.set(part.fieldname, { filename: part.filename || 'image.png', mimetype: part.mimetype, buffer })
      }
    }
  } catch (error) {
    const limit = multipartLimitError(error)
    if (limit) throw publicCreationError(limit, limit === 'image_too_large' ? 413 : 400)
    throw error
  }
  const context = parseCreationContext(fields.get('context'))
  return { context, value: fields.get(fieldName), images }
}

function referencedImages(images: Map<string, BaseImage>, product: string[], cad: string[]) {
  const refs = [...product, ...cad]
  if (!product.length || new Set(refs).size !== refs.length || refs.some(ref => !images.has(ref))
    || [...images.keys()].some(ref => !refs.includes(ref))) throw publicCreationError('image_references_invalid')
  const result = { images: product.map(ref => images.get(ref)!), cadImages: cad.map(ref => images.get(ref)!) }
  validateQuoteImageUploads(result.images)
  validateQuoteImageUploads(result.cadImages)
  return result
}

export function projectQuoteInput(value: unknown, images: Map<string, BaseImage>): LocalQuoteProduct {
  const products = parseProductsInput(value, true)
  if (!products) throw publicCreationError('invalid_products_json')
  const product = products[0]
  if (!product.sku || !product.description || !product.material || !product.style || !product.customer) throw publicCreationError('product_fields_required')
  return { description: product.description, material: product.material, style: product.style, customer: product.customer,
    sku: product.sku, supplierNote: product.supplierNote, ...referencedImages(images, product.imageFields ?? [], product.cadImageFields ?? []) }
}

export function projectLaborInput(value: unknown, images: Map<string, BaseImage>): PreparedOrder {
  const parsed = parsePublicOrder(value)
  if ('error' in parsed) throw publicCreationError(parsed.error)
  const order = parsed.order
  return { ...order, remark: order.supplierRemark, castingWeight: '', packagingImageFields: [], packagingImages: [],
    ...referencedImages(images, order.imageFields, order.cadImageFields) }
}
