CREATE TABLE currency_exchange_rate_managers (
  union_id text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users(id)
);

INSERT INTO currency_exchange_rate_managers (union_id)
SELECT u.feishu_union_id
  FROM users u
 WHERE u.is_active = true
   AND u.name = '黄彬琳'
   AND u.feishu_union_id IS NOT NULL
   AND u.feishu_union_id NOT LIKE 'ou_%'
 ORDER BY u.feishu_union_id
 LIMIT 1
ON CONFLICT (union_id) DO NOTHING;

CREATE TABLE currency_exchange_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  currency text NOT NULL,
  effective_month date NOT NULL,
  rate_to_rmb numeric(18, 8) NOT NULL CHECK (rate_to_rmb > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users(id),
  UNIQUE (currency, effective_month)
);

