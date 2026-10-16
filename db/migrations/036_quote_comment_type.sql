ALTER TABLE quote_comments
  ADD COLUMN comment_type text NOT NULL DEFAULT 'general';

ALTER TABLE quote_comments
  ADD CONSTRAINT quote_comments_comment_type_check
  CHECK (comment_type IN ('general', 'quoter_note'));
