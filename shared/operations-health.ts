export type OperationsHealthLevel = 'ok' | 'attention' | 'problem'

export type OperationsHealthSummary = {
  level: OperationsHealthLevel
  title: string
  detail: string
}

const STALL_SECONDS = 30 * 60

/** Paused jobs and pending scheduled jobs are not a live backlog, regardless of retry status. */
export const DUE_QUEUE_JOB_SQL = `(available_at <> 'infinity'::timestamptz AND (status <> 'pending' OR available_at <= now()))`

const SQL_ALIAS_RE = /^[a-z_][a-z0-9_]*$/i

/** Pending inbound events with no live job. These are leftovers, not a current stall. */
export function residualInboundEventSql(alias = 'inbound_events') {
  if (!SQL_ALIAS_RE.test(alias)) throw new Error('invalid_sql_alias')
  return `${alias}.status = 'pending'
    AND NOT EXISTS (
      SELECT 1
        FROM jobs j
       WHERE j.status IN ('pending', 'retrying', 'running')
         AND NULLIF(j.payload->>'eventId', '') IS NOT NULL
         AND j.payload->>'eventId' = ${alias}.event_id
         AND (
           NULLIF(j.payload->>'recordId', '') IS NULL
           OR j.payload->>'recordId' = ${alias}.record_id
         )
    )`
}

/** Callers exclude paused jobs in every state, plus pending jobs scheduled in the future. */
export function summarizeOperationsHealth(input: {
  activeJobs: number
  oldestActiveAgeSeconds: number | null
  deadLetter: number
  deadLetterLast24h: number
  inboundLivePending: number
}): OperationsHealthSummary {
  const stalled = (input.oldestActiveAgeSeconds ?? 0) >= STALL_SECONDS
  if (input.deadLetterLast24h > 0 || input.inboundLivePending > 0 || stalled) {
    const parts: string[] = []
    if (input.deadLetterLast24h > 0) parts.push(`近 24 小时新增 ${input.deadLetterLast24h} 条失败`)
    if (input.inboundLivePending > 0) parts.push(`入站同步仍有 ${input.inboundLivePending} 条在排队`)
    if (stalled) parts.push('排队任务已等待超过 30 分钟')
    return { level: 'problem', title: '同步异常', detail: `${parts.join('，')}。` }
  }
  if (input.activeJobs > 0 || input.deadLetter > 0) {
    const parts: string[] = []
    if (input.activeJobs > 0) parts.push(`当前 ${input.activeJobs} 条任务排队或处理中`)
    if (input.deadLetter > 0) parts.push(`${input.deadLetter} 条历史失败待人工处理`)
    return { level: 'attention', title: '需要关注', detail: `${parts.join('，')}。` }
  }
  return { level: 'ok', title: '同步正常', detail: '当前没有排队任务，24 小时内没有新的失败。' }
}
