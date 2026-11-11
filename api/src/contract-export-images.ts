import type ExcelJS from 'exceljs'

const EMU_PER_PIXEL = 9525
const TILE_PAD = 0.04
const MIN_TILE_PX = 36
const MAX_TILE_COLUMNS = 3
export const CONTRACT_EXPORT_CAD_SHARE = 0.7
export const CONTRACT_EXPORT_LOGO_SHARE = 0.3
export const CONTRACT_EXPORT_PRODUCT_PACKAGING_SHARE = 0.5

export type ContractExportImageKind = 'logo' | 'cad' | 'product' | 'packaging'

export type ContractExportLoadedImage = {
  buffer: Buffer
  extension: NonNullable<ExcelJS.Image['extension']>
  kind?: ContractExportImageKind
}

type ImageRegion = { x0: number; x1: number; y0: number; y1: number }

export type ContractExportImageGrid = { columns: number; rows: number }

export type ContractExportNativeAnchor = {
  nativeCol: number
  nativeColOff: number
  nativeRow: number
  nativeRowOff: number
}

export type ContractExportImageAnchor = {
  tl: ContractExportNativeAnchor
  br: ContractExportNativeAnchor
  editAs: 'twoCell'
}

function excelMediaBuffer(buffer: Uint8Array): NonNullable<ExcelJS.Image['buffer']> {
  return Buffer.from(buffer) as unknown as NonNullable<ExcelJS.Image['buffer']>
}

export function contractExportColumnPixels(worksheet: ExcelJS.Worksheet, column: number) {
  const width = Number(worksheet.getColumn(column).width)
  return Math.max(1, Math.round((Number.isFinite(width) ? width : 8.43) * 7 + 5))
}

export function contractExportRowPixels(worksheet: ExcelJS.Worksheet, rowNumber: number) {
  const height = Number(worksheet.getRow(rowNumber).height)
  return Math.max(1, Math.round((Number.isFinite(height) ? height : 15) * 4 / 3))
}

export function contractExportImageGrid(
  count: number,
  cellWidthPx = 240,
  cellHeightPx = 277,
): ContractExportImageGrid {
  if (count <= 1) return { columns: 1, rows: 1 }
  const maxColumns = Math.max(1, Math.min(MAX_TILE_COLUMNS, count, Math.floor(cellWidthPx / MIN_TILE_PX) || 1))
  let best: ContractExportImageGrid = { columns: 1, rows: count }
  let bestScore = Number.POSITIVE_INFINITY
  for (let columns = 1; columns <= maxColumns; columns += 1) {
    const rows = Math.ceil(count / columns)
    const tileWidth = cellWidthPx / columns
    const tileHeight = cellHeightPx / rows
    const aspectPenalty = Math.abs(Math.log((tileWidth + 0.01) / (tileHeight + 0.01)))
    const unused = columns * rows - count
    const stackedPenalty = count >= 2 && maxColumns >= 2 && columns === 1 ? 1 : 0
    const score = aspectPenalty + unused * 0.2 + stackedPenalty - columns * 0.05
    if (score < bestScore) {
      bestScore = score
      best = { columns, rows }
    }
  }
  return best
}

function regionAnchors(
  count: number,
  region: ImageRegion,
  column: number,
  rowNumber: number,
  cellWidthPx: number,
  cellHeightPx: number,
): ContractExportImageAnchor[] {
  if (count <= 0) return []
  const widthPx = Math.max(1, (region.x1 - region.x0) * cellWidthPx)
  const heightPx = Math.max(1, (region.y1 - region.y0) * cellHeightPx)
  const grid = contractExportImageGrid(count, widthPx, heightPx)
  const colEmu = Math.max(1, cellWidthPx) * EMU_PER_PIXEL
  const rowEmu = Math.max(1, cellHeightPx) * EMU_PER_PIXEL
  const padX = TILE_PAD / grid.columns
  const padY = TILE_PAD / grid.rows
  const spanX = region.x1 - region.x0
  const spanY = region.y1 - region.y0
  return Array.from({ length: count }, (_, index) => {
    const gridColumn = index % grid.columns
    const gridRow = Math.floor(index / grid.columns)
    const x0 = region.x0 + spanX * (gridColumn / grid.columns + padX)
    const y0 = region.y0 + spanY * (gridRow / grid.rows + padY)
    const x1 = region.x0 + spanX * ((gridColumn + 1) / grid.columns - padX)
    const y1 = region.y0 + spanY * ((gridRow + 1) / grid.rows - padY)
    return {
      tl: {
        nativeCol: column - 1,
        nativeColOff: Math.round(x0 * colEmu),
        nativeRow: rowNumber - 1,
        nativeRowOff: Math.round(y0 * rowEmu),
      },
      br: {
        nativeCol: column - 1,
        nativeColOff: Math.round(x1 * colEmu),
        nativeRow: rowNumber - 1,
        nativeRowOff: Math.round(y1 * rowEmu),
      },
      editAs: 'twoCell',
    }
  })
}

export function contractExportImageAnchors(input: {
  count: number
  kinds?: Array<ContractExportImageKind | undefined>
  column: number
  rowNumber: number
  cellWidthPx: number
  cellHeightPx: number
}): ContractExportImageAnchor[] {
  const count = Math.max(0, input.count)
  if (!count) return []
  const cadIndexes: number[] = []
  const logoIndexes: number[] = []
  const productIndexes: number[] = []
  const packagingIndexes: number[] = []
  const otherIndexes: number[] = []
  for (let index = 0; index < count; index += 1) {
    const kind = input.kinds?.[index]
    if (kind === 'cad') cadIndexes.push(index)
    else if (kind === 'logo') logoIndexes.push(index)
    else if (kind === 'product') productIndexes.push(index)
    else if (kind === 'packaging') packagingIndexes.push(index)
    else otherIndexes.push(index)
  }
  if (productIndexes.length && packagingIndexes.length) {
    const productRegion: ImageRegion = { x0: 0, x1: CONTRACT_EXPORT_PRODUCT_PACKAGING_SHARE, y0: 0, y1: 1 }
    const packagingRegion: ImageRegion = { x0: CONTRACT_EXPORT_PRODUCT_PACKAGING_SHARE, x1: 1, y0: 0, y1: 1 }
    const productAnchors = regionAnchors(
      productIndexes.length + otherIndexes.length,
      productRegion,
      input.column,
      input.rowNumber,
      input.cellWidthPx,
      input.cellHeightPx,
    )
    const packagingAnchors = regionAnchors(
      packagingIndexes.length,
      packagingRegion,
      input.column,
      input.rowNumber,
      input.cellWidthPx,
      input.cellHeightPx,
    )
    const byIndex = new Map<number, ContractExportImageAnchor>()
    const productGroup = [...productIndexes, ...otherIndexes]
    productGroup.forEach((imageIndex, local) => {
      const range = productAnchors[local]
      if (range) byIndex.set(imageIndex, range)
    })
    packagingIndexes.forEach((imageIndex, local) => {
      const range = packagingAnchors[local]
      if (range) byIndex.set(imageIndex, range)
    })
    return Array.from({ length: count }, (_, index) => byIndex.get(index)).filter(
      (item): item is ContractExportImageAnchor => Boolean(item),
    )
  }
  if (cadIndexes.length && logoIndexes.length) {
    const cadRegion: ImageRegion = { x0: 0, x1: CONTRACT_EXPORT_CAD_SHARE, y0: 0, y1: 1 }
    const logoRegion: ImageRegion = { x0: CONTRACT_EXPORT_CAD_SHARE, x1: 1, y0: 0, y1: 1 }
    const cadAnchors = regionAnchors(
      cadIndexes.length + otherIndexes.length,
      cadRegion,
      input.column,
      input.rowNumber,
      input.cellWidthPx,
      input.cellHeightPx,
    )
    const logoAnchors = regionAnchors(
      logoIndexes.length,
      logoRegion,
      input.column,
      input.rowNumber,
      input.cellWidthPx,
      input.cellHeightPx,
    )
    const byIndex = new Map<number, ContractExportImageAnchor>()
    const cadGroup = [...cadIndexes, ...otherIndexes]
    cadGroup.forEach((imageIndex, local) => {
      const range = cadAnchors[local]
      if (range) byIndex.set(imageIndex, range)
    })
    logoIndexes.forEach((imageIndex, local) => {
      const range = logoAnchors[local]
      if (range) byIndex.set(imageIndex, range)
    })
    return Array.from({ length: count }, (_, index) => byIndex.get(index)).filter(
      (item): item is ContractExportImageAnchor => Boolean(item),
    )
  }
  return regionAnchors(
    count,
    { x0: 0, x1: 1, y0: 0, y1: 1 },
    input.column,
    input.rowNumber,
    input.cellWidthPx,
    input.cellHeightPx,
  )
}

export function addContractExportImages(
  workbook: ExcelJS.Workbook,
  worksheet: ExcelJS.Worksheet,
  images: ContractExportLoadedImage[],
  column: number | undefined,
  rowNumber: number,
  rowCount = 1,
) {
  if (!images.length || !column) return
  const rowPixels = Array.from({ length: rowCount }, (_, offset) => contractExportRowPixels(worksheet, rowNumber + offset))
  const anchors = contractExportImageAnchors({
    count: images.length,
    kinds: images.map((image) => image.kind),
    column,
    rowNumber,
    cellWidthPx: contractExportColumnPixels(worksheet, column),
    cellHeightPx: rowPixels.reduce((sum, height) => sum + height, 0),
  })
  images.forEach((image, index) => {
    const range = anchors[index]
    if (!range) return
    for (const anchor of [range.tl, range.br]) {
      for (let offset = 0; offset < rowPixels.length - 1; offset += 1) {
        const heightEmu = rowPixels[offset]! * EMU_PER_PIXEL
        if (anchor.nativeRowOff < heightEmu) break
        anchor.nativeRow += 1
        anchor.nativeRowOff -= heightEmu
      }
    }
    const imageId = workbook.addImage({ buffer: excelMediaBuffer(image.buffer), extension: image.extension })
    worksheet.addImage(imageId, range as unknown as Parameters<ExcelJS.Worksheet['addImage']>[1])
  })
}
