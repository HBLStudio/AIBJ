import { useEffect, useState } from 'react'
import { requestJson } from './apiClient'
import type { MentionCandidate } from './CommentMentionPicker'

export function useCommentMentionCandidates(endpointPrefix: string, recordId: string, mentionQuery: string, mentionStart: number | null) {
  const [mentions, setMentions] = useState<MentionCandidate[]>([])
  const [mentionLoading, setMentionLoading] = useState(false)
  useEffect(() => {
    if (mentionStart === null) {
      setMentionLoading(false)
      return
    }
    const controller = new AbortController()
    setMentionLoading(true)
    const timer = window.setTimeout(async () => {
      try {
        const result = await requestJson<{ users?: MentionCandidate[] }>(`${endpointPrefix}/${encodeURIComponent(recordId)}/comments/mention-candidates?query=${encodeURIComponent(mentionQuery)}`, { signal: controller.signal })
        if (!controller.signal.aborted) setMentions(result.users ?? [])
      } catch {
        if (!controller.signal.aborted) setMentions([])
      } finally {
        if (!controller.signal.aborted) setMentionLoading(false)
      }
    }, 120)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [endpointPrefix, recordId, mentionQuery, mentionStart])
  return { mentions, setMentions, mentionLoading }
}
