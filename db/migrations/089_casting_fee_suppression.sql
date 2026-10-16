ALTER TABLE quote_detail_sets
  ADD COLUMN casting_fee_suppressed boolean NOT NULL DEFAULT false;

-- Older detail saves did not distinguish a missing derived row from an explicit
-- deletion. Recover the latter from the latest detail-save audit when possible;
-- all other rows remain eligible for the automatic casting-fee repair.
WITH latest_detail_save AS (
  SELECT DISTINCT ON (quote_id)
    quote_id,
    before_value,
    after_value
  FROM quote_save_records
  WHERE action = 'quote.detail.save'
  ORDER BY quote_id, created_at DESC, id DESC
)
UPDATE quote_detail_sets AS detail
SET casting_fee_suppressed = true
FROM latest_detail_save AS saved
WHERE saved.quote_id = detail.quote_id
  AND jsonb_typeof(saved.after_value -> 'rows') = 'array'
  AND NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(saved.after_value -> 'rows') AS row
    WHERE row ->> 'groupKey' = '倒模费'
  )
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(CASE WHEN jsonb_typeof(saved.before_value -> 'rows') = 'array' THEN saved.before_value -> 'rows' ELSE '[]'::jsonb END) AS row
    WHERE row ->> 'groupKey' = '倒模费'
  )
  AND jsonb_typeof(detail.rows) = 'array'
  AND NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(detail.rows) AS row
    WHERE row ->> 'groupKey' = '倒模费'
  );
