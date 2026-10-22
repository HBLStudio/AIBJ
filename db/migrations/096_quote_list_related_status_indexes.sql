CREATE INDEX production_quotes_related_quote_status_idx
  ON production_quotes ((NULLIF(BTRIM(payload #>> '{fields,关联报价ID}'), '')), updated_at DESC, id DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX production_quotes_production_order_status_idx
  ON production_quotes (production_order_id, updated_at DESC, id DESC)
  WHERE deleted_at IS NULL AND production_order_id IS NOT NULL;

CREATE INDEX production_quotes_production_record_status_idx
  ON production_quotes (production_record_id, updated_at DESC, id DESC)
  WHERE deleted_at IS NULL AND production_record_id IS NOT NULL;
