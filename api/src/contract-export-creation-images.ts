import { normalizeStoredMaterial } from '../../shared/quote-product-options.js'

export function contractExportUsesProductPackagingImages(material: string, designDevUpload: boolean) {
  return designDevUpload && normalizeStoredMaterial(material) === '不锈钢'
}

export function contractExportImageGroups(fields: Record<string, unknown>, material: string, designDevUpload: boolean) {
  if (fields.建单身份 === 'design_dev' || contractExportUsesProductPackagingImages(material, designDevUpload)) return [
    { value: fields.产品图, kind: 'product' as const },
    { value: fields.包装图, kind: 'packaging' as const },
  ]
  if (fields.建单身份 === 'quoter') return Array.isArray(fields.CAD图) && fields.CAD图.length ? [
    { value: fields.CAD图, kind: 'cad' as const },
  ] : [{ value: fields.产品图, kind: 'product' as const }]
  return [
    { value: fields.LOGO图, kind: 'logo' as const },
    { value: fields.CAD图, kind: 'cad' as const },
  ]
}
