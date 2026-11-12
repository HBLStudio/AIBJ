import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import type { LaborListExportRecord } from '../../api/src/labor-list-export-workbook.js'

export const sampleImage = { width: 320, height: 240, format: 'jpeg', quality: 80, seed: 20261112 }

export async function createImageFixtures(directory: string, count: number, corrupt: boolean) {
  const files: string[] = []
  let totalBytes = 0
  for (let index = 0; index < count; index++) {
    const pixels = Buffer.alloc(sampleImage.width * sampleImage.height * 3)
    let state = (sampleImage.seed + index) >>> 0
    for (let i = 0; i < pixels.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      pixels[i] = state >>> 24
    }
    const buffer = corrupt ? Buffer.from('corrupt-synthetic-image') : await sharp(pixels, {
      raw: { width: sampleImage.width, height: sampleImage.height, channels: 3 },
    }).jpeg({ quality: sampleImage.quality }).toBuffer()
    const file = path.join(directory, `sample-${index}.jpg`)
    await writeFile(file, buffer, { flag: 'wx' })
    files.push(file)
    totalBytes += buffer.length
  }
  return { files, totalBytes }
}

export function syntheticRecords(rows: number, images: number): LaborListExportRecord[] {
  return Array.from({ length: rows }, (_, index) => ({
    id: `synthetic-${index}`, productionQuoteId: `synthetic-${index}`,
    businessId: String(index + 1), feishuRecordId: null, legacyLaborId: null, legacyLaborUrl: null,
    isDirectDesignDevEntry: true, productionRecordId: null, relatedQuoteId: null, relatedQuoteBusinessId: null,
    sku: `合成${index + 1}`, quantity: '5', productionRequirements: '性能测量合成样本\n无实际业务资料',
    image: images ? `synthetic-image-${index % images}` : '',
    material: '铜', style: '耳钉', supplierName: '合成供应商', supplierNotes: '合成备注',
    orderType: '大货', laborType: '原始工费', laborStatus: '报价处理', contractStatus: null,
    quoter: null, salesperson: null, purchaser: null, finalAmount: 3.547,
    purchaseCost: 2, plateFee: 0, finalPlateFee: 0, syncStatus: 'pending',
    createdAt: '2026-11-12T00:00:00Z', updatedAt: '2026-11-12T00:00:00Z', urgentAt: null,
  }))
}
