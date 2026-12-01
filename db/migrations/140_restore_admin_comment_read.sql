INSERT INTO permission_policies (workspace, role_code, action_key, effect, is_published)
SELECT workspace, 'super_admin', 'comment.private.read', 'allow', true
FROM (VALUES ('quotation'), ('production'), ('labor'), ('contract')) AS defaults(workspace)
WHERE NOT EXISTS (
  SELECT 1 FROM permission_policies policy
  WHERE policy.workspace = defaults.workspace
    AND policy.role_code = 'super_admin'
    AND policy.action_key = 'comment.private.read'
    AND policy.work_identity IS NULL
    AND policy.record_status IS NULL
    AND policy.field_key IS NULL
);

DROP TRIGGER IF EXISTS notifications_record_comment_trigger ON notifications;
CREATE TRIGGER notifications_record_comment_trigger
AFTER INSERT OR UPDATE OF title, body, entity_type, entity_id, recipient_union_id, source ON notifications
FOR EACH ROW
WHEN (NEW.source IS DISTINCT FROM 'comment_withdrawal_waiting')
EXECUTE FUNCTION sync_notification_record_comment();

CREATE INDEX IF NOT EXISTS notifications_comment_entity_idx ON notifications (entity_type, entity_id, notification_type)
WHERE source = 'comment' AND delivery_channel = 'feishu';
