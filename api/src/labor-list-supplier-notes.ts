// Read the same active supplier comments as the detail view; never restore legacy payload notes.
export function laborSupplierNotesSql(relatedQuoteIdSql: string) {
  const body = `regexp_replace(supplier_note.body, '^[[:space:]]+|[[:space:]]+$', '', 'g')`
  return `COALESCE((
    SELECT string_agg(${body}, E'\\n'
      ORDER BY supplier_note.created_at, supplier_note.source, supplier_note.id)
      FROM (
        SELECT c.id, c.body, c.created_at, 'labor' AS source
          FROM labor_comments c
         WHERE c.labor_fee_confirmation_id = l.id
           AND c.comment_type = 'supplier_note'
           AND c.withdrawn_at IS NULL
        UNION ALL
        SELECT c.id, c.body, c.created_at, 'quote' AS source
          FROM quote_comments c
          JOIN quotes q ON q.id = c.quote_id AND q.deleted_at IS NULL
         WHERE (q.feishu_record_id = ${relatedQuoteIdSql}
             OR (${relatedQuoteIdSql} IS NULL AND q.id = l.quote_id))
           AND c.comment_type = 'supplier_note'
           AND c.withdrawn_at IS NULL
      ) supplier_note
     WHERE NULLIF(${body}, '') IS NOT NULL
  ), '')`
}
