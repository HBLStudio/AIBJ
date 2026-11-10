-- The list reads positions descending: a copy below its source needs the lower
-- position, while normal inserts continue appending at the highest position.
SELECT lock_quote_list_positions();

-- Preserve explicit historical copy relationships when reversing the display.
-- Receipt data is authoritative; use audits only for copies without a receipt.
-- Join UUIDs as text so malformed historical audit values cannot abort migration.
-- A strictly increasing old position makes the relation acyclic. Soft-deleted
-- nodes remain in the tree; normal list visibility continues filtering them.
WITH RECURSIVE receipt_sources AS (
  SELECT copied_quote_id AS copy_id, min(source_quote_id::text) AS source_id
  FROM quote_copy_requests
  WHERE copied_quote_id IS NOT NULL
  GROUP BY copied_quote_id
  HAVING count(DISTINCT source_quote_id) = 1
), audit_sources AS (
  SELECT a.entity_id AS copy_id, min(lower(a.after_value ->> 'sourceQuoteId')) AS source_id
  FROM audit_logs a
  WHERE a.entity_type = 'quote' AND a.action = 'quote.copy'
    AND a.after_value ->> 'sourceQuoteId' IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM quote_copy_requests r WHERE r.copied_quote_id = a.entity_id)
  GROUP BY a.entity_id
  HAVING count(DISTINCT lower(a.after_value ->> 'sourceQuoteId')) = 1
), edges AS MATERIALIZED (
  SELECT child.quote_id AS copy_id, parent.quote_id AS source_id
  FROM (SELECT * FROM receipt_sources UNION ALL SELECT * FROM audit_sources) source
  JOIN quote_list_positions parent ON parent.quote_id::text = source.source_id
  JOIN quote_list_positions child ON child.quote_id = source.copy_id
  WHERE child.position > parent.position
), tree AS (
  SELECT p.quote_id, ARRAY[-p.position] AS path
  FROM quote_list_positions p
  WHERE NOT EXISTS (SELECT 1 FROM edges e WHERE e.copy_id = p.quote_id)
  UNION ALL
  SELECT child.quote_id, parent.path || child.position
  FROM tree parent
  JOIN edges e ON e.source_id = parent.quote_id
  JOIN quote_list_positions child ON child.quote_id = e.copy_id
), ranked AS (
  SELECT quote_id, count(*) OVER () + 1 - row_number() OVER (ORDER BY path) AS position
  FROM tree
)
UPDATE quote_list_positions p SET position = ranked.position
FROM ranked WHERE ranked.quote_id = p.quote_id AND p.position <> ranked.position;

CREATE OR REPLACE FUNCTION place_quote_after(copy_id uuid, source_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  source_position bigint;
  copy_position bigint;
BEGIN
  PERFORM 1 FROM quotes WHERE id = source_id AND deleted_at IS NULL FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'quote_copy_source_unavailable';
  END IF;

  PERFORM lock_quote_list_positions();
  SELECT position INTO source_position FROM quote_list_positions WHERE quote_id = source_id;
  SELECT position INTO copy_position FROM quote_list_positions WHERE quote_id = copy_id;
  IF source_position IS NULL OR copy_position IS NULL OR copy_position <= source_position THEN
    RAISE EXCEPTION 'quote_copy_position_invalid';
  END IF;

  -- Move the source and the intervening rows up one. The new copy occupies the
  -- source's old position. Only ordering metadata changes; quote data is intact.
  UPDATE quote_list_positions
  SET position = CASE WHEN quote_id = copy_id THEN source_position ELSE position + 1 END
  WHERE position >= source_position AND position <= copy_position;
END;
$$;
