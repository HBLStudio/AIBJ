import { useEffect, useRef } from 'react'
import { PersonAvatar } from './PersonBadge'

export type MentionCandidate = { unionId: string; name: string; avatarUrl?: string | null; roleName: string }

type Props = {
  query: string
  loading: boolean
  candidates: MentionCandidate[]
  onQueryChange: (query: string) => void
  onSelect: (candidate: MentionCandidate) => void
  onClose: () => void
}

export function CommentMentionPicker({ query, loading, candidates, onQueryChange, onSelect, onClose }: Props) {
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    searchRef.current?.focus()
    searchRef.current?.select()
  }, [])

  return (
    <div className="ui-menu absolute bottom-28 left-3 right-3 z-20 overflow-hidden rounded-lg border border-[#d7e0df] bg-white shadow-xl" role="listbox" aria-label="提及人员">
      <div className="border-b border-[#edf1f2] px-2 py-2">
        <input
          ref={searchRef}
          type="search"
          value={query}
          placeholder="搜索名字"
          aria-label="搜索名字"
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault()
              onClose()
              return
            }
            if (event.key === 'Enter' && candidates[0]) {
              event.preventDefault()
              onSelect(candidates[0])
            }
          }}
          className="w-full rounded-md border border-[#dce5e6] px-2 py-1.5 text-sm text-[#2a3c45] outline-none focus:border-[#6fb9aa] focus:ring-2 focus:ring-[#d9f3eb]"
        />
      </div>
      <div className="max-h-48 overflow-y-auto p-1">
        {loading && <p className="px-2 py-2 text-xs text-[#8a979d]">正在搜索...</p>}
        {!loading && candidates.length === 0 && <p className="px-2 py-2 text-xs text-[#8a979d]">未找到匹配的人员</p>}
        {candidates.map((candidate) => (
          <button
            type="button"
            key={candidate.unionId}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelect(candidate)}
            className="flex w-full items-center gap-2 rounded px-2 py-2 text-left hover:bg-[#f2f8f5]"
          >
            <PersonAvatar person={candidate} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-[#2a3c45]">{candidate.name}</span>
              <span className="block text-[11px] text-[#8a979d]">{candidate.roleName}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}
