CREATE FUNCTION aibj_workspace_field_text(field_value jsonb)
RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE
AS $$
BEGIN
  RETURN COALESCE(
    NULLIF(field_value #>> '{0,text}', ''),
    NULLIF(field_value #>> '{0}', ''),
    CASE WHEN jsonb_typeof(field_value) IN ('string', 'number') THEN field_value #>> '{}' END
  );
END;
$$;
