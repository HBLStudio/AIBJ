export const STONE_SPECIFICATION_DIMENSION_FIELDS = [
  "石头规格长",
  "石头规格宽",
  "石头规格高",
] as const;

export type StoneSpecificationDimensionField = (typeof STONE_SPECIFICATION_DIMENSION_FIELDS)[number];

const DECIMAL_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

export function isStoneSpecificationDimensionField(name: string): name is StoneSpecificationDimensionField {
  return (STONE_SPECIFICATION_DIMENSION_FIELDS as readonly string[]).includes(name);
}

export function stoneSpecificationDimensionIndex(name: string): number | null {
  const index = STONE_SPECIFICATION_DIMENSION_FIELDS.indexOf(name as StoneSpecificationDimensionField);
  return index < 0 ? null : index;
}

export function parseStoneSpecificationDimension(value: unknown): number | null {
  const text = value == null ? "" : String(value).trim();
  if (!DECIMAL_PATTERN.test(text)) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

export function deriveStoneSpecificationDimensions(specification: unknown): Record<StoneSpecificationDimensionField, number | null> {
  const parts = (specification == null ? "" : String(specification)).split("*");
  return {
    石头规格长: parseStoneSpecificationDimension(parts[0]),
    石头规格宽: parseStoneSpecificationDimension(parts[1]),
    石头规格高: parseStoneSpecificationDimension(parts[2]),
  };
}
