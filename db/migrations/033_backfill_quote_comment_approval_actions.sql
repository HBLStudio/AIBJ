UPDATE quote_comments comment
SET approval_action = substring(audit.action FROM 7)
FROM audit_logs audit
JOIN users actor ON actor.id = audit.actor_id
WHERE comment.approval_action IS NULL
  AND comment.quote_id = audit.entity_id
  AND comment.author_union_id = actor.feishu_union_id
  AND comment.created_at = audit.created_at
  AND comment.body = audit.after_value ->> 'reason'
  AND audit.entity_type = 'quote'
  AND audit.action IN ('quote.submit_review', 'quote.approve', 'quote.return', 'quote.transfer');
