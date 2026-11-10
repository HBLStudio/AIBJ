-- Prevent a concurrent insert from falling between the backfill and trigger installation.
LOCK TABLE quotes IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE quote_list_positions (
  quote_id uuid PRIMARY KEY REFERENCES quotes(id) ON DELETE CASCADE,
  position bigint NOT NULL CHECK (position > 0),
  CONSTRAINT quote_list_positions_position_key UNIQUE (position) DEFERRABLE INITIALLY IMMEDIATE
);

INSERT INTO quote_list_positions (quote_id, position)
SELECT id, row_number() OVER (ORDER BY created_at, upload_batch_id ASC NULLS FIRST, upload_seq, id)
FROM quotes;

CREATE FUNCTION lock_quote_list_positions() RETURNS void LANGUAGE sql SET search_path FROM CURRENT AS $$
  SELECT pg_advisory_xact_lock(hashtextextended('aibj.quote_list_positions:' || 'quote_list_positions'::regclass::oid::text, 0));
$$;

CREATE FUNCTION append_quote_list_position() RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  PERFORM lock_quote_list_positions();
  INSERT INTO quote_list_positions (quote_id, position)
  SELECT NEW.id, COALESCE(max(position), 0) + 1 FROM quote_list_positions;
  RETURN NEW;
END;
$$;

-- AFTER INSERT excludes conflict updates. PostgreSQL executes these triggers by name:
-- acquire the global position lock before quotes_assign_business_id locks a date counter.
CREATE TRIGGER quotes_append_list_position AFTER INSERT ON quotes
  FOR EACH ROW EXECUTE FUNCTION append_quote_list_position();

CREATE FUNCTION place_quote_after(copy_id uuid, source_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  source_position bigint;
  copy_position bigint;
BEGIN
  -- The copy route already holds this row lock before inserting the copy. This
  -- recheck also rejects a missing/deleted source for direct SQL callers.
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
  IF copy_position = source_position + 1 THEN
    RETURN;
  END IF;

  -- Update only the position table. The deferrable unique constraint checks the
  -- statement's final values, so the shift need not depend on physical row order.
  UPDATE quote_list_positions
  SET position = CASE WHEN quote_id = copy_id THEN source_position + 1 ELSE position + 1 END
  WHERE position > source_position AND position <= copy_position;
END;
$$;
