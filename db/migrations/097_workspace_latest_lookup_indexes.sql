CREATE INDEX quote_calculations_latest_by_quote_idx
  ON quote_calculations (quote_id, version DESC, created_at DESC, id DESC);
