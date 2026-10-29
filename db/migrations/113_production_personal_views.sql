CREATE TABLE IF NOT EXISTS production_personal_views (
  id uuid PRIMARY KEY,
  owner_union_id text NOT NULL REFERENCES users(feishu_union_id) ON DELETE CASCADE,
  name text NOT NULL,
  name_key text NOT NULL,
  state jsonb NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT production_personal_views_name_check CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
  CONSTRAINT production_personal_views_name_key_check CHECK (char_length(name_key) BETWEEN 1 AND 80),
  CONSTRAINT production_personal_views_state_check CHECK (jsonb_typeof(state) = 'object'),
  CONSTRAINT production_personal_views_sort_order_check CHECK (sort_order >= 0)
);

