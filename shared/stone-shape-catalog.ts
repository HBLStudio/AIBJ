import { STONE_SHAPE_CATALOG_TABLE, STONE_TABLE } from "./reference-config.js";
import { scalarReferenceValue } from "./reference-data-fields.js";

export { STONE_SHAPE_CATALOG_TABLE, STONE_TABLE };

export function stoneShapePair(fields: Record<string, unknown>) {
  return {
    material: scalarReferenceValue(fields["石头材质"]),
    shape: scalarReferenceValue(fields["石头形状"]),
  };
}

export function stoneShapePairKey(fields: Record<string, unknown>) {
  const pair = stoneShapePair(fields);
  if (!pair.material || !pair.shape) return "";
  return `${pair.material}\u0000${pair.shape}`;
}

export function hasCustomStoneImages(fields: Record<string, unknown>, column = "图片") {
  const value = fields[column];
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value && typeof value === "object");
}

export function overlayStoneCatalogImages(
  stoneFields: Record<string, unknown>,
  catalogFields: Record<string, unknown> | null | undefined,
  column = "图片",
) {
  if (hasCustomStoneImages(stoneFields, column)) return stoneFields[column];
  return catalogFields?.[column] ?? [];
}
