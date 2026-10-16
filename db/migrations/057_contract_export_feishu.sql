ALTER TABLE contract_export_records
  ADD COLUMN IF NOT EXISTS file_asset_id uuid REFERENCES file_assets(id),
  ADD COLUMN IF NOT EXISTS feishu_record_id text,
  ADD COLUMN IF NOT EXISTS sync_status text NOT NULL DEFAULT 'pending';
