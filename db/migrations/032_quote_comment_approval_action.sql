ALTER TABLE quote_comments
  ADD COLUMN approval_action text;

ALTER TABLE quote_comments
  ADD CONSTRAINT quote_comments_approval_action_check
  CHECK (approval_action IS NULL OR approval_action IN ('submit_review', 'approve', 'return', 'transfer'));
