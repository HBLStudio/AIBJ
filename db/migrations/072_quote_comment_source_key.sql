ALTER TABLE quote_comments
  ADD COLUMN source_key text;

ALTER TABLE quote_comments
  ADD CONSTRAINT quote_comments_quote_id_source_key_key UNIQUE (quote_id, source_key);
