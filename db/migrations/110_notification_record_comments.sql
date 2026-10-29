ALTER TABLE quote_comments ADD COLUMN IF NOT EXISTS visible_to_union_id text;
ALTER TABLE labor_comments ADD COLUMN IF NOT EXISTS visible_to_union_id text;
ALTER TABLE production_order_comments ADD COLUMN IF NOT EXISTS visible_to_union_id text;

ALTER TABLE quote_comments DROP CONSTRAINT IF EXISTS quote_comments_quote_id_source_key_key;
ALTER TABLE labor_comments DROP CONSTRAINT IF EXISTS labor_comments_labor_fee_confirmation_id_source_key_key;

CREATE UNIQUE INDEX IF NOT EXISTS quote_comments_record_source_recipient_idx
  ON quote_comments (quote_id, source_key, visible_to_union_id)
  WHERE source_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS labor_comments_record_source_recipient_idx
  ON labor_comments (labor_fee_confirmation_id, source_key, visible_to_union_id)
  WHERE source_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS production_comments_record_source_recipient_idx
  ON production_order_comments (production_order_id, source_key, visible_to_union_id)
  WHERE source_key IS NOT NULL;

CREATE OR REPLACE FUNCTION sync_notification_record_comment()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.entity_id IS NULL OR NEW.recipient_union_id IS NULL OR NEW.entity_type IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.entity_type = 'quote' AND EXISTS (SELECT 1 FROM quotes WHERE id = NEW.entity_id) THEN
    INSERT INTO quote_comments (quote_id, author_union_id, author_name, body, comment_type, source_key, visible_to_union_id)
    VALUES (NEW.entity_id, 'system', '系统', concat_ws(E'\n', NEW.title, NULLIF(NEW.body, '')), 'private', 'notification:' || NEW.id::text, NEW.recipient_union_id)
    ON CONFLICT (quote_id, source_key, visible_to_union_id) WHERE source_key IS NOT NULL
    DO UPDATE SET body = EXCLUDED.body, author_name = '系统', comment_type = 'private';
  ELSIF NEW.entity_type = 'labor_fee_confirmation' AND EXISTS (SELECT 1 FROM labor_fee_confirmations WHERE id = NEW.entity_id) THEN
    INSERT INTO labor_comments (labor_fee_confirmation_id, author_union_id, author_name, body, comment_type, source_key, visible_to_union_id)
    VALUES (NEW.entity_id, 'system', '系统', concat_ws(E'\n', NEW.title, NULLIF(NEW.body, '')), 'private', 'notification:' || NEW.id::text, NEW.recipient_union_id)
    ON CONFLICT (labor_fee_confirmation_id, source_key, visible_to_union_id) WHERE source_key IS NOT NULL
    DO UPDATE SET body = EXCLUDED.body, author_name = '系统', comment_type = 'private';
  ELSIF NEW.entity_type = 'production_order' AND EXISTS (SELECT 1 FROM production_orders WHERE id = NEW.entity_id) THEN
    INSERT INTO production_order_comments (production_order_id, author_union_id, author_name, body, comment_type, source_key, visible_to_union_id)
    VALUES (NEW.entity_id, 'system', '系统', concat_ws(E'\n', NEW.title, NULLIF(NEW.body, '')), 'private', 'notification:' || NEW.id::text, NEW.recipient_union_id)
    ON CONFLICT (production_order_id, source_key, visible_to_union_id) WHERE source_key IS NOT NULL
    DO UPDATE SET body = EXCLUDED.body, author_name = '系统', comment_type = 'private';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS notifications_record_comment_trigger ON notifications;
CREATE TRIGGER notifications_record_comment_trigger
AFTER INSERT OR UPDATE OF title, body, entity_type, entity_id, recipient_union_id ON notifications
FOR EACH ROW EXECUTE FUNCTION sync_notification_record_comment();

INSERT INTO quote_comments (quote_id, author_union_id, author_name, body, comment_type, source_key, visible_to_union_id)
SELECT n.entity_id, 'system', '系统', concat_ws(E'\n', n.title, NULLIF(n.body, '')), 'private', 'notification:' || n.id::text, n.recipient_union_id
FROM notifications n
JOIN quotes q ON q.id = n.entity_id
WHERE n.entity_type = 'quote' AND n.entity_id IS NOT NULL
ON CONFLICT (quote_id, source_key, visible_to_union_id) WHERE source_key IS NOT NULL DO NOTHING;

INSERT INTO labor_comments (labor_fee_confirmation_id, author_union_id, author_name, body, comment_type, source_key, visible_to_union_id)
SELECT n.entity_id, 'system', '系统', concat_ws(E'\n', n.title, NULLIF(n.body, '')), 'private', 'notification:' || n.id::text, n.recipient_union_id
FROM notifications n
JOIN labor_fee_confirmations l ON l.id = n.entity_id
WHERE n.entity_type = 'labor_fee_confirmation' AND n.entity_id IS NOT NULL
ON CONFLICT (labor_fee_confirmation_id, source_key, visible_to_union_id) WHERE source_key IS NOT NULL DO NOTHING;

INSERT INTO production_order_comments (production_order_id, author_union_id, author_name, body, comment_type, source_key, visible_to_union_id)
SELECT n.entity_id, 'system', '系统', concat_ws(E'\n', n.title, NULLIF(n.body, '')), 'private', 'notification:' || n.id::text, n.recipient_union_id
FROM notifications n
JOIN production_orders p ON p.id = n.entity_id
WHERE n.entity_type = 'production_order' AND n.entity_id IS NOT NULL
ON CONFLICT (production_order_id, source_key, visible_to_union_id) WHERE source_key IS NOT NULL DO NOTHING;
