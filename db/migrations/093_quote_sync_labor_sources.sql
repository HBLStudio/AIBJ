-- Keep existing quote sources; a draft/request identifies exactly one source domain.
ALTER TABLE quote_sync_drafts ALTER COLUMN source_quote_id DROP NOT NULL;
ALTER TABLE quote_sync_drafts ADD COLUMN source_labor_id uuid REFERENCES labor_fee_confirmations(id) ON DELETE CASCADE;
ALTER TABLE quote_sync_drafts ADD CONSTRAINT quote_sync_drafts_one_source CHECK (num_nonnulls(source_quote_id, source_labor_id) = 1);
ALTER TABLE quote_sync_draft_requests ALTER COLUMN source_quote_id DROP NOT NULL;
ALTER TABLE quote_sync_draft_requests ADD COLUMN source_labor_id uuid REFERENCES labor_fee_confirmations(id) ON DELETE CASCADE;
ALTER TABLE quote_sync_draft_requests ADD CONSTRAINT quote_sync_requests_one_source CHECK (num_nonnulls(source_quote_id, source_labor_id) = 1);
