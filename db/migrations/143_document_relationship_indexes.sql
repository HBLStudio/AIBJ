-- online-indexes
CREATE INDEX CONCURRENTLY quote_copy_relationship_source_idx ON audit_logs ((after_value->>'sourceQuoteId'))
  WHERE action = 'quote.copy' AND entity_type = 'quote';

CREATE INDEX CONCURRENTLY quote_sync_applied_relationship_quote_idx ON quote_sync_drafts (source_quote_id)
  WHERE applied_at IS NOT NULL AND source_quote_id IS NOT NULL;

CREATE INDEX CONCURRENTLY quote_sync_applied_relationship_labor_idx ON quote_sync_drafts (source_labor_id)
  WHERE applied_at IS NOT NULL AND source_labor_id IS NOT NULL;

CREATE INDEX CONCURRENTLY quote_sync_applied_relationship_target_idx ON quote_sync_drafts (target_quote_id)
  WHERE applied_at IS NOT NULL;

CREATE INDEX CONCURRENTLY labor_sync_relationship_source_idx ON labor_save_records ((after_value->>'syncSourceId'))
  WHERE action = 'labor.detail.save' AND after_value ? 'syncSourceId';

CREATE INDEX CONCURRENTLY production_relationship_source_order_idx ON production_orders (source_production_order_id)
  WHERE source_production_order_id IS NOT NULL;

CREATE INDEX CONCURRENTLY production_relationship_source_labor_idx ON production_orders (source_production_quote_id)
  WHERE create_method = 'price_increase' AND source_production_quote_id IS NOT NULL;
