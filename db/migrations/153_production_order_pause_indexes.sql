-- online-indexes
CREATE INDEX CONCURRENTLY production_orders_pause_status_idx ON production_orders (pause_status, updated_at DESC) WHERE pause_status IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX CONCURRENTLY production_order_state_changes_order_idx ON production_order_state_changes (production_order_id, created_at DESC, id DESC);
CREATE INDEX CONCURRENTLY production_order_state_changes_pending_idx ON production_order_state_changes (production_order_id, change_type) WHERE status = 'pending_confirm';
