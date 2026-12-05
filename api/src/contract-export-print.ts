import type ExcelJS from 'exceljs'

/** Template data rows are 208pt; about 6 SKUs fit one A4 portrait page when scaled to fit. */
export const CONTRACT_EXPORT_PRINT_ROWS_PER_PAGE = 6

function columnLetter(column: number) {
  let value = column
  let letter = ''
  while (value > 0) {
    const remainder = (value - 1) % 26
    letter = String.fromCharCode(65 + remainder) + letter
    value = Math.floor((value - 1) / 26)
  }
  return letter
}

function lastHeaderColumn(worksheet: ExcelJS.Worksheet, headerRow: number) {
  let lastColumn = 1
  worksheet.getRow(headerRow).eachCell({ includeEmpty: false }, (_cell, column) => {
    if (worksheet.getColumn(column).hidden) return
    lastColumn = Math.max(lastColumn, column)
  })
  return lastColumn
}

export function applyContractExportPrintSetup(
  worksheet: ExcelJS.Worksheet,
  headerRow: number,
  totalRowNumber: number,
  dataRowCount: number,
) {
  const lastColumn = columnLetter(lastHeaderColumn(worksheet, headerRow))
  worksheet.pageSetup.printArea = `A1:${lastColumn}${totalRowNumber}`
  worksheet.pageSetup.printTitlesRow = `1:${headerRow}`
  worksheet.pageSetup.orientation = 'portrait'
  worksheet.pageSetup.paperSize = 9
  worksheet.pageSetup.fitToPage = true
  worksheet.pageSetup.fitToWidth = 1
  worksheet.pageSetup.fitToHeight = Math.max(
    1,
    Math.ceil(Math.max(1, dataRowCount) / CONTRACT_EXPORT_PRINT_ROWS_PER_PAGE),
  )
}
