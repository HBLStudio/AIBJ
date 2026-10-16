ALTER TABLE quote_comments DROP CONSTRAINT IF EXISTS quote_comments_comment_type_check;
ALTER TABLE quote_comments ADD CONSTRAINT quote_comments_comment_type_check
  CHECK (comment_type IN ('general', 'quoter_note', 'supplier_note', 'private'));

ALTER TABLE labor_comments DROP CONSTRAINT IF EXISTS labor_comments_comment_type_check;
ALTER TABLE labor_comments ADD CONSTRAINT labor_comments_comment_type_check
  CHECK (comment_type IN ('general', 'business_note', 'follower_note', 'quoter_note', 'supplier_note', 'private'));
