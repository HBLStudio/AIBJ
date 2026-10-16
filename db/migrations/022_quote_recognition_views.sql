CREATE TABLE quote_recognition_views (
  quote_id uuid NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  viewer_union_id text NOT NULL,
  viewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (quote_id, viewer_union_id)
);

CREATE INDEX quote_recognition_views_viewer_idx
  ON quote_recognition_views (viewer_union_id, quote_id);
