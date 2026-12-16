import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { highlightedFieldsForScope, parseWorkspaceSearchTerms, type WorkspaceSearchModule } from '../../shared/workspace-search'

type SearchHighlightContextValue = {
  query: string
  terms: readonly string[]
  highlightedFields: ReadonlySet<string> | null
}

const EMPTY_CONTEXT: SearchHighlightContextValue = {
  query: '',
  terms: [],
  highlightedFields: null,
}

const SearchHighlightContext = createContext<SearchHighlightContextValue>(EMPTY_CONTEXT)

export function SearchHighlightProvider({
  query,
  scope = 'all',
  module,
  children,
}: {
  query: string
  scope?: string | null
  module: WorkspaceSearchModule | 'data'
  children: ReactNode
}) {
  const value = useMemo(() => {
    const terms = parseWorkspaceSearchTerms(query)
    return terms.length ? { query, terms, highlightedFields: highlightedFieldsForScope(module, scope) } : EMPTY_CONTEXT
  }, [query, module, scope])
  return <SearchHighlightContext.Provider value={value}>{children}</SearchHighlightContext.Provider>
}

export function useSearchHighlight(field?: string) {
  const ctx = useContext(SearchHighlightContext)
  if (!ctx.terms.length) return [] as readonly string[]
  if (field && ctx.highlightedFields && !ctx.highlightedFields.has(field)) return [] as readonly string[]
  return ctx.terms
}

type TextPart = { text: string; match: boolean }

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function buildHighlightedParts(
  rawText: string,
  terms: readonly string[],
  options?: { snippet?: boolean; snippetTriggerIndex?: number; snippetBefore?: number },
): TextPart[] {
  if (!rawText || !terms.length) return [{ text: rawText, match: false }]
  const uniqueTerms = [...new Set(terms.map((term) => term.trim()).filter(Boolean))]
    .sort((left, right) => right.length - left.length)
  if (!uniqueTerms.length) return [{ text: rawText, match: false }]
  const pattern = new RegExp(`(${uniqueTerms.map(escapeRegex).join('|')})`, 'gi')
  let text = rawText
  if (options?.snippet) {
    const firstMatch = pattern.exec(rawText)
    pattern.lastIndex = 0
    const triggerIndex = options.snippetTriggerIndex ?? 44
    const before = options.snippetBefore ?? 22
    if (firstMatch && firstMatch.index > triggerIndex) {
      const start = Math.max(0, firstMatch.index - before)
      text = `…${rawText.slice(start)}`
    }
  }
  const parts: TextPart[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: text.slice(lastIndex, match.index), match: false })
    }
    const matchedText = match[0]
    if (matchedText) {
      parts.push({ text: matchedText, match: true })
    }
    lastIndex = match.index + matchedText.length
    if (matchedText.length === 0) pattern.lastIndex += 1
  }
  if (lastIndex < text.length) {
    parts.push({ text: text.slice(lastIndex), match: false })
  }
  return parts.length ? parts : [{ text, match: false }]
}

export function HighlightedText({
  text,
  field,
  query,
  snippet = false,
}: {
  text: string | null | undefined
  field?: string
  query?: string
  snippet?: boolean
}) {
  const contextTerms = useSearchHighlight(field)
  const terms = query !== undefined ? parseWorkspaceSearchTerms(query) : contextTerms
  const value = text ?? ''
  if (!value || !terms.length) return <>{value}</>
  const parts = buildHighlightedParts(value, terms, { snippet })
  if (parts.length === 1 && !parts[0]!.match) return <>{parts[0]!.text}</>
  return (
    <>
      {parts.map((part, index) => (
        part.match
          ? <mark key={index} data-search-highlight className="rounded-[2px] bg-[#fef08a]/90 px-[1px] font-medium text-inherit">{part.text}</mark>
          : <span key={index}>{part.text}</span>
      ))}
    </>
  )
}
