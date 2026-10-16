CREATE TABLE quote_quoter_access (
  quote_id uuid NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  quoter_union_id text NOT NULL,
  is_original boolean NOT NULL DEFAULT false,
  can_write boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (quote_id, quoter_union_id)
);

CREATE UNIQUE INDEX quote_quoter_access_original_idx
  ON quote_quoter_access (quote_id) WHERE is_original;

CREATE INDEX quote_quoter_access_union_idx
  ON quote_quoter_access (quoter_union_id, quote_id);

INSERT INTO quote_quoter_access (quote_id, quoter_union_id, is_original, can_write)
SELECT q.id,
       COALESCE(q.payload #>> '{fields,报价员,0,union_id}', q.payload #>> '{fields,报价员,0,id}'),
       true,
       q.status = 'quote_review'
FROM quotes q
WHERE q.deleted_at IS NULL
  AND COALESCE(q.payload #>> '{fields,报价员,0,union_id}', q.payload #>> '{fields,报价员,0,id}') IS NOT NULL
ON CONFLICT (quote_id, quoter_union_id) DO NOTHING;
