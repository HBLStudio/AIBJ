export function quoteListOrdinaryGroupSql(alias = 'q') {
  return `(${alias}.status <> 'quote_review' OR ${alias}.urgent_at IS NULL)`
}

// Match the list's displayed submission time: saved value, latest submission, imported value.
export function quoteReviewSubmittedAtSql(alias = 'q') {
  const imported = `${alias}.payload #>> '{fields,业务提交时间}'`
  return `COALESCE(${alias}.review_submitted_at,
    (SELECT MAX(submission.created_at) FROM audit_logs submission
     WHERE submission.entity_type = 'quote' AND submission.entity_id = ${alias}.id AND submission.action = 'quote.submit_review'),
    CASE WHEN jsonb_typeof(${alias}.payload #> '{fields,业务提交时间}') = 'number' THEN
           CASE WHEN (${imported})::numeric BETWEEN -8640000000000000 AND 8640000000000000
                THEN to_timestamp((${imported})::double precision / 1000) END
         WHEN (${imported}) ~ '^[0-9]{13}$' THEN to_timestamp((${imported})::double precision / 1000)
         WHEN (${imported}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
           AND pg_input_is_valid(${imported}, 'timestamp with time zone') THEN (${imported})::timestamptz END)`
}

export function quoteListPinsUrgent(input: { hasQuoterRole: boolean; hasExplicitSort: boolean; status?: string }) {
  if (input.hasExplicitSort) return false
  if (input.hasQuoterRole) return true
  const status = input.status?.trim() || 'all'
  return status === 'all' || status === '报价审核'
}
