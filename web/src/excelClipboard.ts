import { MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'

const EXCEL_EXTENSIONS = /\.(xlsx|xls)$/i

export function excelFileFromClipboard(data: DataTransfer): File {
  const files = new Set<File>(Array.from(data.files))
  for (const item of Array.from(data.items)) {
    if (item.kind === 'file') {
      const file = item.getAsFile()
      if (file) files.add(file)
    }
  }
  const file = Array.from(files).find((item) => EXCEL_EXTENSIONS.test(item.name))
  if (!file) throw new Error('剪贴板中没有 Excel 文件，请先复制 Excel 文件，或点击“选择 Excel 文件”。')
  if (file.size > MAX_EXCEL_IMPORT_BYTES) throw new Error(excelImportFileTooLargeMessage())
  return file
}
