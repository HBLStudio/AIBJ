CREATE UNIQUE INDEX IF NOT EXISTS reference_records_stone_shape_catalog_pair_idx
  ON reference_records (
    COALESCE(payload #>> '{fields,石头材质,0}', payload #>> '{fields,石头材质}'),
    COALESCE(payload #>> '{fields,石头形状,0}', payload #>> '{fields,石头形状}')
  )
  WHERE category = '石头材质形状表' AND deleted_at IS NULL;
