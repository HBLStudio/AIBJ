import type ExcelJS from 'exceljs'

/** ExcelJS row insertion does not move merge definitions with the cells. */
export function preserveContractExportRowMerges(
  worksheet: ExcelJS.Worksheet,
  firstShiftedRow: number,
  delta: number,
  resizeRows: () => void,
) {
  const merges = (worksheet.model.merges ?? []).flatMap((range) => {
    const match = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(range)
    if (!match || Number(match[2]) < firstShiftedRow) return []
    return [{ range, shifted: `${match[1]}${Number(match[2]) + delta}:${match[3]}${Number(match[4]) + delta}` }]
  })
  for (const { range } of merges) worksheet.unMergeCells(range)
  resizeRows()
  for (const { shifted } of merges) worksheet.mergeCells(shifted)
}
