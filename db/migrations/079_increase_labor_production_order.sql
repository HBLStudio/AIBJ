ALTER TABLE production_quotes
  ADD COLUMN IF NOT EXISTS production_order_id uuid REFERENCES production_orders(id);
