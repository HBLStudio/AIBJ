import { parseDecimal } from "./decimal.js";
import {
  PEARL_TABLE,
  PEARL_UNIT_PRICE_DISPLAY_KEY,
  PEARL_UNIT_PRICE_STORAGE_KEY,
} from "./reference-config.js";
import { applyDerivedReferenceFields, scalarReferenceValue } from "./reference-data-fields.js";

export const PEARL_PRICE_SOURCE_TABLE_NAME = "珍珠采购明细";

export type PearlPriceSourceRow = {
  sourceId: string;
  sku: string;
  price: number;
};

export function pearlSourceMatchKeys(fields: Record<string, unknown>) {
  return {
    sourceId: scalarReferenceValue(fields.SourceID),
    sku: scalarReferenceValue(fields["新库存SKU"]),
  };
}

export function pearlUnitPriceFromFields(fields: Record<string, unknown>) {
  return parseDecimal(fields[PEARL_UNIT_PRICE_STORAGE_KEY] ?? fields[PEARL_UNIT_PRICE_DISPLAY_KEY]);
}

export function applyPearlSourceUnitPrice(fields: Record<string, unknown>, price: number) {
  const next: Record<string, unknown> = { ...fields, [PEARL_UNIT_PRICE_STORAGE_KEY]: price };
  delete next[PEARL_UNIT_PRICE_DISPLAY_KEY];
  return applyDerivedReferenceFields(PEARL_TABLE, next);
}

export function pearlUnitPriceChanged(fields: Record<string, unknown>, price: number) {
  return pearlUnitPriceFromFields(fields) !== price;
}
