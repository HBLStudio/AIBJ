ALTER TABLE production_orders
  DROP CONSTRAINT production_orders_create_method_check;

ALTER TABLE production_orders
  ADD CONSTRAINT production_orders_create_method_check
    CHECK (create_method IN ('quote_system', 'manual', 'excel', 'price_increase', 'sample_to_bulk'));
