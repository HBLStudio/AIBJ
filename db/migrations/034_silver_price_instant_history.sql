ALTER TABLE silver_price_periods
  ADD COLUMN effective_at timestamptz,
  ADD COLUMN ended_at timestamptz;

UPDATE silver_price_periods
SET
  effective_at = effective_from::timestamp AT TIME ZONE 'Asia/Shanghai',
  ended_at = CASE
    WHEN effective_from <= (now() AT TIME ZONE 'Asia/Shanghai')::date
      AND effective_to >= (now() AT TIME ZONE 'Asia/Shanghai')::date THEN NULL
    ELSE (effective_to + 1)::timestamp AT TIME ZONE 'Asia/Shanghai'
  END;

DROP INDEX silver_price_periods_effective_idx;

ALTER TABLE silver_price_periods
  ALTER COLUMN effective_at SET NOT NULL,
  ALTER COLUMN effective_at SET DEFAULT now(),
  DROP CONSTRAINT silver_price_periods_check,
  DROP COLUMN effective_from,
  DROP COLUMN effective_to,
  ADD CONSTRAINT silver_price_periods_time_range_check
    CHECK (ended_at IS NULL OR ended_at >= effective_at);

CREATE INDEX silver_price_periods_history_idx
  ON silver_price_periods (effective_at DESC);

CREATE UNIQUE INDEX silver_price_periods_one_active_idx
  ON silver_price_periods ((1))
  WHERE ended_at IS NULL;
