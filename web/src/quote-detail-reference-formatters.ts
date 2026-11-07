import { formatDecimal, formatDecimalText, formatUnitWeightText } from "../../shared/decimal";
import { normalizePearlUnit, pearlCatalogUnitPrice } from "../../shared/pearl-pricing";
import { formatReferenceFieldValue, isReferenceImageField, isReferenceNumericField, storedSpecificationFilterValue } from "../../shared/reference-field-types";
import type { ReferenceTableRecord } from "./ReferenceTableModal";
import { cleanInfo } from "./quote-detail-info";
import {
  catalogChainRateUnit,
  convertChainRates,
  extra,
  extraUnit,
  family,
  formatNumeric,
  formatSpecification,
  isChainInchUnit,
  numericExtra,
  normalizeGroupKey,
  pieces,
  text,
  wearingChainRateUnit,
  wearingChainUnit,
  type DetailRow,
  type ReferenceColumnFilter,
} from "./quote-detail-model";

export const displayReference = (r: ReferenceTableRecord) =>
  r.fields.map((f) => `${f.label}：${f.value}`).join("；") || r.businessId;

export function referenceFieldValues(record: ReferenceTableRecord) {
  const fields = Object.fromEntries(
    record.fields.map((field) => [field.label, field.value]),
  );
  const aliases: Record<string, string[]> = {
    unitWeight: ["单位重量", "单位重量(g)"],
    unitFee: ["单位工费", "单位工费(CNY)", "一克工费(CNY)", "一米单价"],
    unit: ["单位"],
    stock: ["现货标识"],
    unitPrice: [
      "单价", "单价(CNY)", "单价（CNY）", "石头单价", "利润", "利润(CNY)",
      "版费", "版费(CNY)", "胚底费", "胚底费(CNY)", "工费(CNY)", "工费",
    ],
    quantity: ["数量", "件数"],
    stoneWeight: ["石头重量", "石头重量(ct)", "重量"],
    loss: ["损耗"],
  };
  return Object.fromEntries(
    Object.entries(aliases).flatMap(([key, labels]) => {
      const label = labels.find((name) => fields[name]);
      if (!label) return [];
      const value = text(fields[label]);
      if (key === "unit") {
        const normalized = value.toLowerCase();
        return [["unit", normalized === "米" || normalized === "m" ? "m" : normalized === "厘米" || normalized === "cm" ? "cm" : normalized === "英寸" || normalized === "inch" || normalized === "in" ? "inch" : value]];
      }
      if (key === "quantity" || key === "stock") return [[key, value]];
      if (key === "unitWeight") return [[key, formatUnitWeightText(value) || value]];
      if (key === "stoneWeight") return [[key, formatReferenceFieldValue("石头重量(ct)", value)]];
      return [[key, formatDecimalText(value) || value]];
    }),
  );
}

function snapshotFieldValues(fields: Record<string, unknown> | undefined) {
  return fields
    ? referenceFieldValues({
        businessId: "",
        fields: Object.entries(fields).map(([label, value]) => ({ label, value: text(value) })),
        images: [],
      })
    : {};
}

export function referenceTextFieldValues(value: string) {
  const fields = Object.fromEntries(
    pieces(value).flatMap((piece) => {
      const index = piece.search(/[：:]/);
      return index > 0 ? [[piece.slice(0, index).trim(), piece.slice(index + 1).trim()]] : [];
    }),
  );
  return referenceFieldValues({
    businessId: "",
    fields: Object.entries(fields).map(([label, fieldValue]) => ({ label, value: fieldValue })),
    images: [],
  });
}

export function snapshotInfo(row: DetailRow, material: string) {
  const fields = row.referenceSnapshot?.fields;
  if (!fields) return "";
  const labels =
    row.groupKey === "链条明细"
      ? family(material) === "铜"
        ? ["链条名称", "链条规格", "链条规格(mm)", "不足米长度", "不足米长度(cm)"]
        : ["链条名称", "链条规格", "链条规格(mm)"]
      : row.groupKey === "链条电镀费"
        ? ["链条名称", "链条规格", "链条规格(mm)", "电镀要求", "库存SKU", "SKU"]
        : row.groupKey === "倒模电镀费"
          ? ["规格(mm&g)", "规格", "规格(mm)", "倒模规格", "电镀要求"]
          : row.groupKey === "焊接费"
            ? ["焊接类型"]
            : row.groupKey === "利润"
              ? []
              : row.groupKey === "其他费"
                ? ["类型", "其他类型", "费用类型"]
                : row.groupKey === "石位链工费"
                  ? ["石头材质", "石头形状", "石头等级", "等级", "品质要求", "石头尺寸", "石头尺寸(mm)", "石头规格", "规格", "长度", "长度(inch)", "长度inch", "石头粒数", "石头粒数(pcs)", "石头粒数pcs", "粒数", "备注"]
                  : row.groupKey === "镶工费"
                    ? ["石头材质", "石头形状", "石头等级", "等级", "石头规格(mm)", "石头规格", "规格", "石头尺寸", "镶石方式"]
                    : row.groupKey === "胚底费"
                      ? ["规格(g)", "规格", "胚底规格"]
                      : row.groupKey === "珍珠费"
                        ? ["新库存SKU", "库存SKU", "商品名", "珍珠商品名"]
                        : row.groupKey === "版费"
                          ? ["规格(g&pcs)", "规格", "版费规格"]
                          : row.groupKey === "执抛费"
                            ? ["品质要求", "规格(mm&g)", "规格", "规格(mm)", "执抛规格"]
                            : row.groupKey === "配件明细"
                              ? family(material) === "金"
                                ? ["配件SKU", "配件规格", "配件规格(mm)", "颜色"]
                                : ["配件SKU", "配件规格", "配件规格(mm)"]
                              : ["石头材质", "石头形状", "石头规格", "规格", "石头等级", "等级", "石头颜色", "颜色"];
  const parts = labels.flatMap((label) => {
    const value = text(fields[label]);
    const normalized =
      label === "链条规格(mm)" ? "链条规格"
      : label === "配件规格(mm)" ? "配件规格"
      : label === "不足米长度(cm)" ? "不足米长度"
      : ["其他类型", "费用类型"].includes(label) ? "类型"
      : row.groupKey === "倒模电镀费" && ["规格(mm&g)", "规格(mm)", "倒模规格"].includes(label) ? "规格"
      : row.groupKey === "执抛费" && ["规格(mm&g)", "规格(mm)", "执抛规格"].includes(label) ? "规格"
      : row.groupKey === "胚底费" && ["规格(g)", "规格"].includes(label) ? "规格"
      : row.groupKey === "版费" && ["规格(g&pcs)", "版费规格"].includes(label) ? "规格"
      : row.groupKey === "珍珠费" && ["库存SKU", "SKU"].includes(label) ? "新库存SKU"
      : row.groupKey === "珍珠费" && label === "珍珠商品名" ? "商品名"
      : row.groupKey === "镶工费" && ["石头规格(mm)", "规格", "石头尺寸"].includes(label) ? "石头规格"
      : row.groupKey === "石头明细" && ["规格", "石头规格"].includes(label) ? "石头规格"
      : row.groupKey === "石头明细" && ["颜色", "石头颜色"].includes(label) ? "石头颜色"
      : row.groupKey === "石位链工费" && ["石头尺寸(mm)", "石头规格", "规格"].includes(label) ? "石头尺寸"
      : row.groupKey === "石位链工费" && ["长度", "长度(inch)", "长度inch"].includes(label) ? "长度(inch)"
      : ["长度(inch)", "长度inch"].includes(label) ? "长度(inch)"
      : ["石头粒数(pcs)", "石头粒数pcs", "粒数"].includes(label) ? "石头粒数"
      : label;
    const formatted = (row.groupKey === "胚底费" || row.groupKey === "版费" || row.groupKey === "倒模电镀费" || row.groupKey === "执抛费") && normalized === "规格" ? value : formatSpecification(normalized, value);
    return value ? [`${normalized}：${formatted}`] : [];
  });
  return parts.join("；");
}

function referenceAuxiliaryInfo(row: DetailRow, material: string) {
  return cleanInfo(row.groupKey, [row.auxiliaryInfo, snapshotInfo(row, material)].filter(Boolean).join("；"), material);
}

const PICKER_FILTER_SKIP_FIELDS = new Set(["备注", "参考数据备注"]);

export function pickerColumnFiltersForRow(row: DetailRow, material: string): ReferenceColumnFilter[] {
  const info = row.sourceType !== "reference" ? row.auxiliaryInfo : referenceAuxiliaryInfo(row, material);
  return pieces(info).flatMap((piece) => {
    const index = piece.search(/[：:]/);
    if (index <= 0) return [];
    const field = piece.slice(0, index).trim();
    const value = storedSpecificationFilterValue(field, piece.slice(index + 1));
    if (
      !field
      || !value
      || PICKER_FILTER_SKIP_FIELDS.has(field)
      || isReferenceImageField(field)
      || isReferenceNumericField(field)
      || field.length > 100
      || value.length > 240
    ) return [];
    return [{ field, values: [value] }];
  });
}

function wearingChainLength(rawLength: string, rawUnit: string) {
  const rawNumericLength = numericExtra(rawLength);
  const lengthNumber = Number(rawNumericLength);
  if (isChainInchUnit(rawUnit)) return rawNumericLength;
  if ((rawUnit === "m" || rawUnit === "米") && Number.isFinite(lengthNumber) && lengthNumber > 0 && lengthNumber < 10) {
    return formatNumeric(lengthNumber * 100);
  }
  return rawNumericLength;
}

function pearlLoadedValues(row: DetailRow, existing: Record<string, string | undefined>) {
  const unit = normalizePearlUnit(existing.unit);
  const quantity = numericExtra(existing.quantity || row.quantity || extra(row.auxiliaryInfo)) || "1";
  const existingPrice = existing.unitPrice || row.unitPrice || "";
  const catalogFields = { ...row.referenceSnapshot?.fields, ...existing };
  const catalog = pearlCatalogUnitPrice(catalogFields, unit);
  const perPiece = pearlCatalogUnitPrice(catalogFields, "颗");
  const perCm = pearlCatalogUnitPrice(catalogFields, "厘米");
  return {
    unit,
    quantity,
    ...(existing.length ? { length: existing.length } : {}),
    ...(perPiece != null ? { 每颗单价: formatDecimal(perPiece) } : {}),
    ...(perCm != null ? { 每厘米单价: formatDecimal(perCm) } : {}),
    unitPrice: existingPrice || (catalog == null ? "" : formatDecimal(catalog)),
  };
}

export function normalizeLoadedRow(row: DetailRow, material: string): DetailRow {
  const normalizedRow = normalizeGroupKey(row.groupKey) === row.groupKey ? row : { ...row, groupKey: normalizeGroupKey(row.groupKey) };
  const existing = normalizedRow.fieldValues ?? {};
  const rawLength = existing.length || extra(normalizedRow.auxiliaryInfo) || "";
  const rawUnit = extraUnit(String(rawLength)) || text(existing.unit).toLowerCase();
  const chainValues = normalizedRow.groupKey === "链条明细"
    ? { length: wearingChainLength(rawLength, rawUnit), unit: wearingChainUnit(rawUnit) }
    : {};
  const pearlValues = normalizedRow.groupKey === "珍珠费" ? pearlLoadedValues(normalizedRow, existing) : null;
  if (normalizedRow.sourceType !== "reference") {
    const extras = { ...chainValues, ...pearlValues };
    return Object.keys(extras).length ? { ...normalizedRow, fieldValues: { ...existing, ...extras } } : normalizedRow;
  }
  const originalInfo = referenceAuxiliaryInfo(normalizedRow, material);
  const snapshotValues = snapshotFieldValues(row.referenceSnapshot?.fields);
  const catalogUnit = catalogChainRateUnit(text(snapshotValues.unit) || "m");
  const inferred = {
    ...snapshotValues,
    ...existing,
    ...(normalizedRow.groupKey === "石头明细" && !existing.unit && /天然钻|培育钻/.test(originalInfo) ? { unit: "ct" } : {}),
    ...(normalizedRow.groupKey === "链条明细"
      ? {
        ...convertChainRates(
          { unitWeight: snapshotValues.unitWeight || existing.unitWeight, unitFee: snapshotValues.unitFee || existing.unitFee },
          catalogUnit,
          wearingChainRateUnit(wearingChainUnit(rawUnit)),
        ),
        ...chainValues,
      }
      : pearlValues
        ? pearlValues
        : { quantity: existing.quantity ? numericExtra(existing.quantity) : extra(row.auxiliaryInfo) || (normalizedRow.groupKey === "镶工费" ? "" : "1") }),
  };
  return {
    ...normalizedRow,
    auxiliaryInfo: originalInfo,
    fieldValues: inferred,
    ...(pearlValues?.unitPrice ? { unitPrice: pearlValues.unitPrice } : {}),
  };
}

export function displayAuxiliaryInfo(row: DetailRow, material: string) {
  const info = row.sourceType !== "reference" ? row.auxiliaryInfo : referenceAuxiliaryInfo(row, material);
  const formatted = row.groupKey === "珍珠费" ? info.replace(/(?=(?:新库存SKU|(?<!新)库存SKU|(?<!库存)SKU|商品名|珍珠商品名)[：:])/g, "\n") : info;
  const lines = formatted.split(/[；;\n]+/).map((item) => item.trim()).filter(Boolean);
  return (row.groupKey === "其他费" ? lines.map((item) => item.replace(/^类型\s*[：:]\s*/, "")) : lines)
    .map((item) => {
      const index = item.search(/[：:]/);
      if (index <= 0) return item;
      const field = item.slice(0, index).trim();
      const value = item.slice(index + 1).trim();
      return field === "石头规格" ? `${field}：${formatSpecification(field, value)}` : item;
    })
    .join("\n");
}
