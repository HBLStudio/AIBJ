import { formatDecimal } from "../../shared/decimal";
import { isDetailGroupAllowed } from "../../shared/detail-rules";
import { normalizePearlUnit, pearlCatalogUnitPrice } from "../../shared/pearl-pricing";
import type { ReferenceTableRecord } from "./ReferenceTableModal";
import type { QuoteRow } from "./quoteTypes";
import {
  CATEGORIES,
  extra,
  extraUnit,
  GROUPS,
  normalizeGroupKey,
  numericExtra,
  refId,
  text,
  catalogChainRateUnit,
  convertChainRates,
  wearingChainRateUnit,
  wearingChainUnit,
  CASTING_FEE_GROUP,
  type DetailRow,
  type GroupKey,
} from "./quote-detail-model";
import { hasCastingFee } from "../../shared/casting-rules";
import { parseRecognitionResult } from "../../shared/recognition";
import { cleanInfo } from "./quote-detail-info";
import { cellValue } from "./quote-detail-calculations";
import {
  displayReference,
  referenceFieldValues,
  referenceTextFieldValues,
} from "./quote-detail-reference-formatters";

export {
  displayAuxiliaryInfo,
  displayReference,
  normalizeLoadedRow,
  pickerColumnFiltersForRow,
  referenceFieldValues,
  snapshotInfo,
  referenceTextFieldValues,
} from "./quote-detail-reference-formatters";

export function castingWeight(raw: string | null | undefined): string {
  const value = text(parseRecognitionResult(raw)?.倒模重量);
  return value.match(/\d+(?:\.\d+)?/)?.[0] ?? "";
}

export function castingFeeRow(raw: string | null | undefined, material?: string, style?: string): DetailRow | null {
  return hasCastingFee(material, style) ? castingFeeRowForWeight(castingWeight(raw)) : null;
}

export function castingFeeRowForWeight(weight: string): DetailRow | null {
  if (!weight) return null;
  const subtotal = formatDecimal(Number(weight) * 0.4);
  return { id: "ai:倒模费", groupKey: CASTING_FEE_GROUP, sourceType: "custom", auxiliaryInfo: "倒模重量 × 0.4", unitPrice: "0.4", quantity: weight, subtotal, note: "" };
}

export function syncCastingFeeRowForWeight(rows: DetailRow[], weight: string, addIfMissing = true, material?: string, style?: string): DetailRow[] {
  if (!hasCastingFee(material, style)) return rows.filter((row) => row.groupKey !== CASTING_FEE_GROUP);
  const fee = castingFeeRowForWeight(weight);
  const index = rows.findIndex((row) => row.groupKey === CASTING_FEE_GROUP);
  if (!fee) return rows;
  if (index < 0) return addIfMissing ? [...rows, fee] : rows;
  const current = rows[index]!;
  const automaticSubtotal = formatDecimal(Number(current.unitPrice || "0") * Number(current.quantity || "0"));
  const manualSubtotal = Boolean(current.subtotal.trim()) && formatDecimal(Number(current.subtotal)) !== automaticSubtotal;
  const next = { ...fee, id: current.id, note: current.note, subtotal: manualSubtotal ? current.subtotal : fee.subtotal };
  if (current.unitPrice === next.unitPrice && current.quantity === next.quantity && current.subtotal === next.subtotal && current.auxiliaryInfo === next.auxiliaryInfo) return rows;
  return rows.map((row, rowIndex) => (rowIndex === index ? next : row));
}

export function withCastingFeeRow(rows: DetailRow[], raw: string | null | undefined, generateIfMissing = true, material?: string, style?: string, currentWeight?: string): DetailRow[] {
  const existing = rows.find((row) => row.groupKey === CASTING_FEE_GROUP);
  const withoutCastingFee = rows.filter((row) => row.groupKey !== CASTING_FEE_GROUP);
  if (!hasCastingFee(material, style)) return withoutCastingFee;
  if (existing) return [...withoutCastingFee, existing];
  if (!generateIfMissing) return withoutCastingFee;
  const fee = currentWeight === undefined ? castingFeeRow(raw, material, style) : castingFeeRowForWeight(currentWeight);
  return fee ? [...withoutCastingFee, fee] : withoutCastingFee;
}

/** Build a reference row; replacement retains its note and entered measures. */
export function referenceRowFromRecord(record: ReferenceTableRecord, groupKey: GroupKey, material: string, existing?: DetailRow): DetailRow {
  const image = record.images[0];
  const fieldValues = referenceFieldValues(record);
  const quantity = existing ? cellValue(existing, "quantity") : groupKey === "链条明细" || groupKey === "镶工费" ? "" : "1";
  const catalogUnit = catalogChainRateUnit(fieldValues.unit || "m");
  const wearingUnit = wearingChainUnit(existing && groupKey === "链条明细" ? cellValue(existing, "unit") : fieldValues.unit || "");
  const snapshotFields = Object.fromEntries(record.fields.map((field) => [field.label, field.value]));
  const pearlPiecePrice = groupKey === "珍珠费" ? pearlCatalogUnitPrice(snapshotFields, "颗") : null;
  const pearlCmPrice = groupKey === "珍珠费" ? pearlCatalogUnitPrice(snapshotFields, "厘米") : null;
  const pearlUnit = normalizePearlUnit(existing ? cellValue(existing, "unit") : "颗");
  const pearlPrice = pearlUnit === "厘米" ? pearlCmPrice : pearlPiecePrice;
  const pearlPriceText = pearlPrice == null ? "" : formatDecimal(pearlPrice);
  return {
    id: existing?.id ?? crypto.randomUUID(),
    groupKey,
    sourceType: "reference",
    referenceBusinessId: record.businessId,
    referenceCategory: CATEGORIES[groupKey],
    auxiliaryInfo: cleanInfo(groupKey, displayReference(record), material),
    fieldValues: {
      ...fieldValues,
      ...(groupKey === "链条明细"
        ? { ...convertChainRates({ unitWeight: fieldValues.unitWeight, unitFee: fieldValues.unitFee }, catalogUnit, wearingChainRateUnit(wearingUnit)), unit: wearingUnit }
        : {}),
      ...(groupKey === "石头明细" && /天然钻|培育钻/.test(displayReference(record)) ? { unit: "ct" } : {}),
      ...(groupKey === "珍珠费" ? {
        unit: pearlUnit,
        quantity,
        unitPrice: pearlPriceText,
        ...(pearlPiecePrice != null ? { 每颗单价: formatDecimal(pearlPiecePrice) } : {}),
        ...(pearlCmPrice != null ? { 每厘米单价: formatDecimal(pearlCmPrice) } : {}),
      } : {}),
      ...(existing ? { quantity } : {}),
      ...(existing && (groupKey === "链条明细" || groupKey === "珍珠费") ? { length: cellValue(existing, "length") } : {}),
    },
    ...(groupKey === "珍珠费" || groupKey === "石头明细" || groupKey === "链条明细" ? { referenceSnapshot: { fields: snapshotFields } } : {}),
    ...(image ? { imageUrl: image.url } : {}),
    unitPrice: groupKey === "珍珠费" ? pearlPriceText : fieldValues.unitPrice || "",
    quantity,
    subtotal: "",
    note: existing?.note || existing?.fieldValues?.note || "",
  };
}

export function applyReferencePickerSelection(
  current: DetailRow[],
  records: readonly ReferenceTableRecord[],
  groupKey: GroupKey,
  material: string,
  existingRowId?: string,
): DetailRow[] {
  if (records.length === 0) return current;
  if (existingRowId) {
    const existing = current.find((row) => row.id === existingRowId);
    const record = records[0];
    if (!existing || !record) return current;
    return current.map((row) => (row.id === existing.id ? referenceRowFromRecord(record, groupKey, material, existing) : row));
  }
  return [...current, ...records.map((record) => referenceRowFromRecord(record, groupKey, material))];
}

export function initialRows(raw: string | null | undefined, details: NonNullable<QuoteRow["recognitionDetails"]>, material: string, style: string, currentWeight?: string): DetailRow[] {
  const data = parseRecognitionResult(raw) ?? {};
  const rows: DetailRow[] = details
    .filter((d) => {
      const groupKey = normalizeGroupKey(d.key);
      if (groupKey === "珍珠费" || !GROUPS.includes(groupKey as GroupKey) || !isDetailGroupAllowed(style, material, groupKey)) return false;
      const value = data[d.key];
      return Array.isArray(value) ? value.some((item) => text(item).trim()) : Boolean(text(value).trim());
    })
    .map((d) => {
      const groupKey = normalizeGroupKey(d.key);
      const values = Array.isArray(data[d.key]) ? (data[d.key] as unknown[]) : [data[d.key]];
      const id = refId(values[d.itemIndex ?? 0]);
      const x = numericExtra(extra(d.value));
      const isChain = groupKey === "链条明细";
      const recognizedUnit = isChain ? extraUnit(d.value) : "";
      const parsedFieldValues = referenceTextFieldValues(d.value);
      const catalogUnit = catalogChainRateUnit(parsedFieldValues.unit || "m");
      const wearingUnit = wearingChainUnit(recognizedUnit);
      const isSwitchableStone = groupKey === "石头明细" && /天然钻|培育钻/.test(d.value);
      return {
        id: `ai:${d.key}:${d.itemIndex ?? 0}`,
        groupKey,
        sourceType: id ? "reference" : "custom",
        ...(id ? { referenceBusinessId: id, referenceCategory: CATEGORIES[groupKey as GroupKey] } : {}),
        auxiliaryInfo: cleanInfo(groupKey, d.value, material),
        fieldValues: {
          ...parsedFieldValues,
          ...(isSwitchableStone ? { unit: "ct" } : {}),
          ...(isChain
            ? {
              ...convertChainRates({ unitWeight: parsedFieldValues.unitWeight, unitFee: parsedFieldValues.unitFee }, catalogUnit, wearingChainRateUnit(wearingUnit)),
              unit: wearingUnit,
              length: x,
            }
            : { quantity: x || (groupKey === "镶工费" ? "" : "1") }),
        },
        ...(d.imageUrl ? { imageUrl: d.imageUrl } : {}),
        unitPrice: parsedFieldValues.unitPrice || "", quantity: "", subtotal: "", note: "",
      };
    });
  const fee = hasCastingFee(material, style)
    ? currentWeight === undefined ? castingFeeRow(raw, material, style) : castingFeeRowForWeight(currentWeight)
    : null;
  return fee ? [...rows, fee] : rows;
}
