-- Request intent may survive failures; only a committed record mutation creates a success receipt.
CREATE TABLE labor_batch_final_requests (
  request_id varchar(128) PRIMARY KEY,
  actor_union_id text NOT NULL CHECK (length(actor_union_id) > 0),
  request_hash varchar(64) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE labor_batch_final_receipts (
  request_id varchar(128) NOT NULL REFERENCES labor_batch_final_requests(request_id),
  labor_id uuid NOT NULL,
  result jsonb NOT NULL CHECK (result->>'ok' = 'true'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, labor_id)
);

-- Keep receipts for the lifetime of their keys. Removing them would allow an old delta to run again.
