-- Query performance indexes verified on isolated real-data snapshot:
-- 1) Eliminate full-table TOAST JSONB scans on quotes for sales & quoter scopes.
-- 2) Eliminate full-table TOAST scans for private test-record exclusions in notifications.
-- 3) Support reverse lookups from production_quotes into labor_fee_confirmations and supplier_contracts.

CREATE INDEX IF NOT EXISTS quotes_owner_id_active_idx
  ON quotes (owner_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS quotes_salesperson_union_id_active_idx
  ON quotes ((
    CASE
      WHEN COALESCE(
        payload #>> '{fields,业务员,0,union_id}',
        CASE
          WHEN COALESCE(payload #>> '{fields,业务员,0,id_type}', payload #>> '{fields,业务员,0,idType}') IS NULL
            OR COALESCE(payload #>> '{fields,业务员,0,id_type}', payload #>> '{fields,业务员,0,idType}') = 'union_id'
          THEN payload #>> '{fields,业务员,0,id}'
        END
      ) LIKE 'ou_%' THEN NULL
      ELSE NULLIF(BTRIM(COALESCE(
        payload #>> '{fields,业务员,0,union_id}',
        CASE
          WHEN COALESCE(payload #>> '{fields,业务员,0,id_type}', payload #>> '{fields,业务员,0,idType}') IS NULL
            OR COALESCE(payload #>> '{fields,业务员,0,id_type}', payload #>> '{fields,业务员,0,idType}') = 'union_id'
          THEN payload #>> '{fields,业务员,0,id}'
        END
      )), '')
    END
  ))
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS quotes_quoter_union_id_active_idx
  ON quotes ((
    CASE
      WHEN COALESCE(
        payload #>> '{fields,报价员,0,union_id}',
        CASE
          WHEN COALESCE(payload #>> '{fields,报价员,0,id_type}', payload #>> '{fields,报价员,0,idType}') IS NULL
            OR COALESCE(payload #>> '{fields,报价员,0,id_type}', payload #>> '{fields,报价员,0,idType}') = 'union_id'
          THEN payload #>> '{fields,报价员,0,id}'
        END
      ) LIKE 'ou_%' THEN NULL
      ELSE NULLIF(BTRIM(COALESCE(
        payload #>> '{fields,报价员,0,union_id}',
        CASE
          WHEN COALESCE(payload #>> '{fields,报价员,0,id_type}', payload #>> '{fields,报价员,0,idType}') IS NULL
            OR COALESCE(payload #>> '{fields,报价员,0,id_type}', payload #>> '{fields,报价员,0,idType}') = 'union_id'
          THEN payload #>> '{fields,报价员,0,id}'
        END
      )), '')
    END
  ))
  WHERE deleted_at IS NULL AND status = 'quote_review';

CREATE INDEX IF NOT EXISTS quotes_test_record_owner_idx
  ON quotes (id)
  WHERE COALESCE(payload->>'testRecordOwnerUnionId' = 'on_e9362053db85b48d80c567124032c039', false);

CREATE INDEX IF NOT EXISTS production_orders_test_record_owner_idx
  ON production_orders (id)
  WHERE COALESCE(payload->>'testRecordOwnerUnionId' = 'on_e9362053db85b48d80c567124032c039', false);

CREATE INDEX IF NOT EXISTS production_quotes_test_record_owner_idx
  ON production_quotes (id)
  WHERE COALESCE(payload->>'testRecordOwnerUnionId' = 'on_e9362053db85b48d80c567124032c039', false);

CREATE INDEX IF NOT EXISTS labor_fee_confirmations_pq_id_idx
  ON labor_fee_confirmations (production_quote_id);

CREATE INDEX IF NOT EXISTS supplier_contracts_pq_id_idx
  ON supplier_contracts (production_quote_id);

-- Support historical (including soft-deleted) contract-issued lookups in production workspace list
CREATE INDEX IF NOT EXISTS production_quotes_order_id_all_idx
  ON production_quotes (production_order_id)
  WHERE production_order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS production_quotes_record_id_all_idx
  ON production_quotes (production_record_id)
  WHERE production_record_id IS NOT NULL;

-- Support sync-candidate style lookups on quotes
CREATE INDEX IF NOT EXISTS quotes_style_expr_idx
  ON quotes ((payload #>> '{fields,款式}'))
  WHERE deleted_at IS NULL;
