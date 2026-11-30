import { LegacyRecordLink } from './LegacyRecordLink'

export function QuoteLegacySystemIdLink({ id, url, highlightField }: { id?: string | null; url?: string | null; highlightField?: string }) {
  return <LegacyRecordLink id={id} url={url} recordType="报价" highlightField={highlightField} className="inline-block max-w-full truncate font-medium text-[#087f68] hover:underline" emptyClassName="block truncate text-center text-[#607078]" />
}
