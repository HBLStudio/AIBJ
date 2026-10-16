import { publicRecordLabel } from '../../shared/job-labels'

const XML_ESCAPE: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
}

export function escapeXmlText(value: string) {
  return value.replace(/[&<>"']/g, (character) => XML_ESCAPE[character] ?? character)
}

export function normalizeRecordIdWatermarkText(text: string | null | undefined) {
  return publicRecordLabel(text)
}

export function recordIdWatermarkBackground(text: string | null | undefined) {
  const value = normalizeRecordIdWatermarkText(text)
  if (!value) return null
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="240"><text x="50%" y="50%" fill="#123f34" fill-opacity="0.12" font-size="18" font-weight="600" font-family="ui-monospace,SFMono-Regular,Menlo,Consolas,monospace" text-anchor="middle" dominant-baseline="middle" transform="rotate(-24 210 120)">${escapeXmlText(value)}</text></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

export function RecordIdWatermark({ text }: { text: string | null | undefined }) {
  const value = normalizeRecordIdWatermarkText(text)
  const backgroundImage = recordIdWatermarkBackground(value)
  if (!value || !backgroundImage) return null
  return (
    <div
      data-record-id-watermark={value}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[200] select-none"
      style={{ backgroundImage }}
    />
  )
}
