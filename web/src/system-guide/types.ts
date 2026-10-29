export type GuideField = { column: string; name: string; description: string }
export type GuideSection = { title: string; items: string[] }
export type ExportGuide = {
  id: string
  category: string
  title: string
  summary: string
  entry: string
  permission: string
  limit: string
  output: string
  match: string[]
  flow: string[]
  fields: GuideField[]
  sections: GuideSection[]
  sources: string[]
}

export function orderedFields(items: Array<[string, string]>): GuideField[] {
  return items.map(([name, description], index) => {
    let number = index + 1
    let column = ''
    while (number > 0) {
      number -= 1
      column = String.fromCharCode(65 + number % 26) + column
      number = Math.floor(number / 26)
    }
    return { column, name, description }
  })
}
