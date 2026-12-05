import { PersonBadge, type PersonIdentity } from './PersonBadge'

/** Keep the avatar and name on the same axes in editable and readonly cells. */
export function ProductionPersonValue({ person, fallback = '—', highlightField }: { person?: PersonIdentity | null; fallback?: string; highlightField?: string }) {
  return <div data-production-person-value className="production-person-value flex w-full min-w-0 items-center text-left leading-5">
    {person ? <PersonBadge person={person} size="xs" highlightField={highlightField} /> : <span className="min-w-0 truncate text-[#607078]">{fallback}</span>}
  </div>
}
