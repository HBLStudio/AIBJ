export type ClipboardImagePosition = {
  row: number
  column: number
  inlineFile?: File
}

export type ClipboardHtmlTable = {
  cells: string[][]
  imagePositions: ClipboardImagePosition[]
}

function imageFileFromDataUrl(value: string, index: number): File | undefined {
  const match = /^data:(image\/[\w.+-]+);base64,(.+)$/i.exec(value.trim())
  if (!match) return undefined
  try {
    const binary = atob(match[2]!)
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
    const extension = match[1]!.split('/')[1]!.replace('jpeg', 'jpg')
    return new File([bytes], `Excel图片-${index + 1}.${extension}`, { type: match[1] })
  } catch {
    return undefined
  }
}

export function parseClipboardHtmlTable(html: string): ClipboardHtmlTable | null {
  if (!html || typeof DOMParser === 'undefined') return null
  const document = new DOMParser().parseFromString(html, 'text/html')
  const table = document.querySelector('table')
  if (!table) return null
  const imagePositions: ClipboardImagePosition[] = []
  const cells = Array.from(table.rows, (row, rowIndex) => Array.from(row.cells, (cell, columnIndex) => {
    const images = Array.from(cell.querySelectorAll('img'))
    const legacyImages = Array.from(cell.querySelectorAll('v\\:imagedata, imagedata'))
    const imageNodes = [...images, ...legacyImages]
    imageNodes.forEach((node, imageIndex) => {
      const source = node.getAttribute('src') ?? node.getAttribute('o:href') ?? ''
      imagePositions.push({ row: rowIndex, column: columnIndex, inlineFile: imageFileFromDataUrl(source, imageIndex) })
    })
    return cell.textContent ?? ''
  }))
  return { cells, imagePositions }
}

function clipboardFiles(data: DataTransfer): File[] {
  const direct = Array.from(data.files ?? []).filter((file) => file.type.startsWith('image/'))
  if (direct.length) return direct
  return Array.from(data.items ?? [])
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file))
}

/**
 * Maps clipboard images to source rows. Excel and WPS expose the image bytes
 * separately from the TSV/HTML values, so the HTML image cell positions are
 * the only reliable row information available to the browser.
 */
export function clipboardImageFilesByRow(
  data: DataTransfer,
  table: ClipboardHtmlTable | null,
  sourceRows: number,
  sourceColumns: number,
): File[][] {
  return clipboardImageFilesByCell(data, table, sourceRows, sourceColumns).map((row) => row.flat())
}

/** Maps each source image cell to its row and column in the copied rectangle. */
export function clipboardImageFilesByCell(
  data: DataTransfer,
  table: ClipboardHtmlTable | null,
  sourceRows: number,
  sourceColumns: number,
): File[][][] {
  const files = clipboardFiles(data)
  const positions = table?.imagePositions ?? []
  const rowCount = Math.max(1, sourceRows, table?.cells.length ?? 0)
  const columnCount = Math.max(1, sourceColumns, table?.cells.reduce((max, row) => Math.max(max, row.length), 0) ?? 0)
  const result = Array.from({ length: rowCount }, () => Array.from({ length: columnCount }, () => [] as File[]))
  const unpositioned: ClipboardImagePosition[] = []
  for (const position of positions) {
    if (!position.inlineFile) {
      unpositioned.push(position)
      continue
    }
    const row = result[position.row] ?? result[0]!
    const cell = row[position.column] ?? row[0]!
    cell.push(position.inlineFile)
  }

  // Excel may include a second, flattened bitmap flavor for pictures already
  // represented by per-cell HTML image data. Never append that aggregate to a
  // product row when all source image cells have a positioned image.
  if (unpositioned.length && files.length === positions.length) {
    positions.forEach((position, index) => {
      if (position.inlineFile) return
      const row = result[position.row] ?? result[0]!
      const cell = row[position.column] ?? row[0]!
      cell.push(files[index]!)
    })
  } else if (unpositioned.length && files.length === unpositioned.length) {
    unpositioned.forEach((position, index) => {
      const row = result[position.row] ?? result[0]!
      const cell = row[position.column] ?? row[0]!
      cell.push(files[index]!)
    })
  } else if (positions.length === 0) {
    // Without HTML image positions, distribute standalone files over the
    // copied rectangle. Ambiguous files alongside partial HTML mappings are
    // omitted instead of combining unrelated pictures into one product.
    files.forEach((file, index) => {
      const row = Math.min(result.length - 1, Math.floor(index / columnCount))
      const column = index % columnCount
      result[row]![column]!.push(file)
    })
  }
  return result
}

