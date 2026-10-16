CREATE TABLE silver_price_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  price numeric(18, 6) NOT NULL CHECK (price >= 0),
  effective_from date NOT NULL,
  effective_to date NOT NULL,
  created_by uuid REFERENCES users(id),
  updated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (effective_to >= effective_from)
);

CREATE INDEX silver_price_periods_effective_idx
  ON silver_price_periods (effective_from, effective_to);

CREATE TRIGGER silver_price_periods_set_updated_at BEFORE UPDATE ON silver_price_periods
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
