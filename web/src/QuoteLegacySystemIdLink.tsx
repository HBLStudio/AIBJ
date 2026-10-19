import { LegacyRecordLink } from './LegacyRecordLink'

export function QuoteLegacySystemIdLink({ id, url }: { id?: string | null; url?: string | null }) {
  return <LegacyRecordLink id={id} url={url} recordType="报价" className="inline-block max-w-full truncate font-medium text-[#087f68] hover:underline" emptyClassName="block truncate text-center text-[#607078]" />
}
