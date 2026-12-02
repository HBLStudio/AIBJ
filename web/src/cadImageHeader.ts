export function normalizeCadImageHeader(label: string): string {
  const match = /^CAD(?:图(?:片|纸)?|文件)?(\d*)$/i.exec(label.replace(/\s/g, ''))
  return match ? `CAD图${match[1]}` : label
}
