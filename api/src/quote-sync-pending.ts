const writeTopics = {
  product: ['feishu.quote.product.update'],
  description: ['feishu.quote.description.update'],
  status: ['quote.status.changed', 'feishu.quote.status.update'],
}

// Only static SQL expressions supplied by these callers are accepted here.
// A linked job is represented by its outbox row; a standalone job is not.
// Dead letters remain unresolved until explicitly completed or archived.
export function quotePendingWriteSql(
  quoteIdSql: string, scope: keyof typeof writeTopics | 'all' = 'all', excludedJobSql = 'NULL::text',
) {
  const topics = scope === 'all' ? Object.values(writeTopics).flat() : writeTopics[scope]
  const topicSql = topics.map(topic => `'${topic}'`).join(',')
  return `(
    EXISTS (SELECT 1 FROM outbox_messages AS quote_outbox
      WHERE quote_outbox.aggregate_type='quote' AND quote_outbox.aggregate_id=${quoteIdSql}
        AND quote_outbox.topic IN (${topicSql})
        AND quote_outbox.status NOT IN ('completed','archived'))
    OR EXISTS (SELECT 1 FROM jobs AS quote_job
      WHERE quote_job.payload->>'quoteId'=(${quoteIdSql})::text
        AND quote_job.job_type IN (${topicSql})
        AND quote_job.id::text IS DISTINCT FROM ${excludedJobSql}
        AND NOT (quote_job.payload ? 'outboxId')
        AND quote_job.status NOT IN ('completed','archived'))
  )`
}
