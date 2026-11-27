-- Round-2 partial indexes for quote category summary (recognizing & legacy import counts)
-- without detoasting quotes.payload across scoped_quotes.
CREATE INDEX IF NOT EXISTS quotes_recognizing_active_idx
  ON quotes (id)
  WHERE deleted_at IS NULL AND (payload #>> '{fields,识别状态}') = '识别中';

CREATE INDEX IF NOT EXISTS quotes_legacy_import_active_idx
  ON quotes (id)
  WHERE deleted_at IS NULL AND NULLIF(BTRIM(payload #>> '{fields,旧系统ID}'), '') IS NOT NULL;
