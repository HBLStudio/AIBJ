-- Round-3 partial indexes for production-workspace, labor-fee-confirmations,
-- and supplier-contracts list sorting, push-time lookup, and audit status checks.
CREATE INDEX IF NOT EXISTS production_orders_created_active_idx
  ON production_orders (created_at DESC, id DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS audit_logs_production_push_idx
  ON audit_logs (entity_id, created_at)
  WHERE entity_type = 'production_order'
    AND action IN (
      'production_order.confirm_order',
      'production_order.create',
      'production_order.create_manual',
      'production_order.manual_create',
      'production_order.resubmit',
      'production_order.save_handler',
      'production_order.assignment_time_backfill'
    );

CREATE INDEX IF NOT EXISTS audit_logs_labor_submit_review_idx
  ON audit_logs (entity_id)
  WHERE entity_type = 'labor_fee_confirmation'
    AND action = 'labor.submit_review';

CREATE INDEX IF NOT EXISTS audit_logs_labor_approve_idx
  ON audit_logs (entity_id, created_at DESC)
  WHERE entity_type = 'labor_fee_confirmation'
    AND action = 'labor.approve';

CREATE INDEX IF NOT EXISTS audit_logs_contract_entry_order_idx
  ON audit_logs (entity_id, created_at DESC)
  WHERE entity_type = 'production_order'
    AND action IN ('production_order.confirm_supplier', 'production_order.return_to_step');

CREATE INDEX IF NOT EXISTS audit_logs_contract_export_idx
  ON audit_logs (entity_id)
  WHERE entity_type = 'supplier_contract'
    AND action = 'contract.export';
