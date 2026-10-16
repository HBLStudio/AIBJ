CREATE TABLE quote_pre_recognition_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_product_id text NOT NULL,
  salesperson_union_id text NOT NULL,
  description_input text NOT NULL DEFAULT '',
  output_result text,
  feishu_record_id text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'waiting_ai', 'completed', 'failed')),
  last_error text,
  notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CONSTRAINT quote_pre_recognition_jobs_feishu_record_id_uidx UNIQUE (feishu_record_id)
);

CREATE INDEX quote_pre_recognition_jobs_salesperson_created_idx
  ON quote_pre_recognition_jobs (salesperson_union_id, client_product_id, created_at DESC);

CREATE TABLE quote_pre_recognition_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id uuid NOT NULL REFERENCES quote_pre_recognition_jobs(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES file_assets(id),
  sort_order integer NOT NULL CHECK (sort_order >= 0)
);

CREATE INDEX quote_pre_recognition_images_job_idx
  ON quote_pre_recognition_images (job_id, sort_order);
