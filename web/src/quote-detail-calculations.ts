import { formatDecimal, roundDecimal } from "../../shared/decimal";
import { isPearlLengthUnit, pearlCatalogUnitPrice, pearlMeasureAmount, pearlUnitPrice } from "../../shared/pearl-pricing";
import { chainUnitFeePerMeter, chainWearingMeters, isGoldMaterial } from "../../shared/quote-calculation";
import { convertChainRates, formatNumeric, isChainInchUnit, numeric, stoneType, text, wearingChainRateUnit } from "./quote-detail-model";
import type { DetailRow } from "./quote-detail-model";

const formatAmount = (value: number) => formatDecimal(value);

export function cellValue(row: DetailRow, key: string) {
  const direct = row.fieldValues?.[key] ?? ({ unitPrice: row.unitPrice, quantity: row.quantity, subtotal: row.subtotal, note: row.note } as Record<string, string>)[key];
  if (direct) return direct;
  const aliases: Record<string, string[]> = {
    unitWeight: ["单位重量", "单位重量(g)", "每米重量"],
    unitFee: ["单位工费", "单位工费(CNY)", "一克工费(CNY)", "一米单价"],
    unit: ["单位"],
    stock: ["现货标识"],
    unitPrice: ["单价", "单价(CNY)", "单价（CNY）", "石头单价", "利润", "利润(CNY)", "版费", "版费(CNY)", "胚底费", "胚底费(CNY)", "工费(CNY)", "工费"],
    quantity: ["数量", "件数", "珍珠数量"],
    length: ["长度", "珍珠长度"],
    stoneWeight: ["石头重量", "石头重量(ct)", "重量"],
    loss: ["损耗"],
    stoneCost: ["石头成本"],
  };
  for (const label of aliases[key] ?? []) {
    const fromFields = row.fieldValues?.[label];
    if (fromFields) return fromFields;
  }
  for (const label of aliases[key] ?? []) {
    const value = text(row.referenceSnapshot?.fields?.[label]);
    if (value) return value;
  }
  for (const label of aliases[key] ?? []) {
    const match = row.auxiliaryInfo.match(new RegExp(`${label}\\s*[：:]\\s*([^；;\\n]+)`));
    if (match?.[1]) return match[1].trim();
  }
  return "";
}

function parsedNumber(value: string) {
  if (!value.trim()) return null;
  return numeric(value);
}

function stoneLiveSubtotal(row: DetailRow) {
  const quantity = parsedNumber(cellValue(row, "quantity"));
  if (quantity == null) return "";
  const type = stoneType(row);
  if (type === "莫桑" || type === "天然钻" || type === "培育钻") {
    const rate = parsedNumber(cellValue(row, "unitPrice"));
    if (rate == null) return "";
    const unit = cellValue(row, "unit").toLowerCase() || "ct";
    const loss = parsedNumber(cellValue(row, "loss")) || 1;
    if (unit === "pcs" || unit === "粒") return formatAmount(rate * quantity * (type === "培育钻" ? loss : 1));
    const stoneWeight = parsedNumber(cellValue(row, "stoneWeight"));
    if (stoneWeight == null) return "";
    return formatAmount(rate * stoneWeight * quantity * loss);
  }
  const rate = parsedNumber(cellValue(row, "unitPrice"));
  if (rate == null) return "";
  return formatAmount(rate * quantity);
}

export function automaticSubtotal(row: DetailRow, material: string) {
  if (isGoldMaterial(material) && (row.groupKey === "链条明细" || row.groupKey === "配件明细")) return "";
  if (row.groupKey === "链条明细") {
    const meters = chainWearingMeters(row);
    const rate = chainUnitFeePerMeter(row);
    if (!meters || !rate) return "";
    return formatAmount(rate * meters);
  }
  if (row.groupKey === "石头明细") {
    const live = stoneLiveSubtotal(row);
    if (live) return live;
    if (cellValue(row, "unitPrice").trim() || cellValue(row, "unitFee").trim()) return live;
    const stored = numeric(cellValue(row, "stoneCost"));
    return stored == null ? "" : formatAmount(stored);
  }
  if (row.groupKey === "珍珠费") {
    const measure = pearlMeasureAmount(row);
    const rate = pearlUnitPrice(row);
    if (measure == null || rate == null) return "";
    return formatAmount(rate * measure);
  }
  if (row.groupKey === "利润") {
    const rate = parsedNumber(cellValue(row, "unitPrice"));
    return rate == null ? "" : formatAmount(rate);
  }
  if (row.groupKey === "版费") {
    const rate = parsedNumber(cellValue(row, "unitPrice"));
    if (rate == null) return "";
    const quantity = parsedNumber(cellValue(row, "quantity"));
    return formatAmount(rate * (quantity ?? 1));
  }
  const quantity = numeric(cellValue(row, "quantity"));
  if (quantity == null) return "";
  const rate = numeric(cellValue(row, ["链条电镀费", "倒模费", "倒模电镀费", "焊接费", "其他费", "石位链工费", "镶工费", "执抛费", "胚底费", "基础工费", "补口费"].includes(row.groupKey) ? "unitPrice" : "unitFee"));
  if (rate == null) return "";
  return formatAmount(rate * quantity);
}

export function computedSubtotal(row: DetailRow, material: string) {
  if (isGoldMaterial(material) && (row.groupKey === "链条明细" || row.groupKey === "配件明细")) return "";
  if (row.subtotal.trim()) return row.subtotal;
  return automaticSubtotal(row, material);
}

export function hasManualSubtotalOverride(row: DetailRow, material: string) {
  const manualValue = cellValue(row, "subtotal").trim();
  const automaticValue = automaticSubtotal(row, material).trim();
  if (!manualValue || !automaticValue || manualValue === automaticValue) return false;
  const manual = numeric(manualValue);
  const automatic = numeric(automaticValue);
  if (manual == null || automatic == null) return false;
  return roundDecimal(manual) !== roundDecimal(automatic);
}

export function manualSubtotalOverrideHint(row: DetailRow, material: string) {
  return `小计已手动修改，不是系统查询结果。自动计算值：${automaticSubtotal(row, material)}`;
}

const STONE_WEIGHT_ALIASES = ["石头重量", "石头重量(ct)", "重量"];

export function catalogStoneWeight(row: DetailRow) {
  for (const label of STONE_WEIGHT_ALIASES) {
    const value = text(row.referenceSnapshot?.fields?.[label]);
    if (value) return value;
  }
  return "";
}

export function hasManualStoneWeightOverride(row: DetailRow) {
  const catalogValue = catalogStoneWeight(row).trim();
  const currentValue = cellValue(row, "stoneWeight").trim();
  if (!currentValue || !catalogValue || currentValue === catalogValue) return false;
  const current = numeric(currentValue);
  const catalog = numeric(catalogValue);
  if (current == null || catalog == null) return currentValue !== catalogValue;
  return current !== catalog;
}

export function manualStoneWeightOverrideHint(row: DetailRow) {
  return `石头重量已手动修改，不是系统查询结果。参考值：${catalogStoneWeight(row)}`;
}

export function subtotalValue(row: DetailRow, material: string) {
  if (isGoldMaterial(material) && (row.groupKey === "链条明细" || row.groupKey === "配件明细")) return null;
  if (row.subtotal.trim()) return numeric(row.subtotal);
  const computed = computedSubtotal(row, material);
  return numeric(computed || cellValue(row, "subtotal"));
}

export function groupSubtotal(rows: DetailRow[], material: string) {
  const values = rows.map((row) => subtotalValue(row, material));
  if (values.some((value) => value != null)) return formatAmount(values.reduce<number>((sum, value) => sum + (value ?? 0), 0));
  return "";
}

export function groupOverviewTotal(rows: DetailRow[], groupKey: string, material: string) {
  const subtotal = groupSubtotal(rows, material);
  if (subtotal) return subtotal;
  if (groupKey !== "版费" && groupKey !== "利润") return "";
  const total = rows.reduce((sum, row) => sum + (numeric(cellValue(row, "unitPrice")) ?? 0), 0);
  return total ? formatAmount(total) : "";
}

export function toggleChainUnit(row: DetailRow): DetailRow {
  const currentUnit = cellValue(row, "unit");
  const next = isChainInchUnit(currentUnit) ? "cm" : "inch";
  const meters = chainWearingMeters(row);
  const length = meters <= 0
    ? cellValue(row, "length")
    : formatNumeric(next === "inch" ? meters / 0.0254 : meters * 100);
  const rates = convertChainRates(
    { unitWeight: cellValue(row, "unitWeight"), unitFee: cellValue(row, "unitFee") },
    wearingChainRateUnit(currentUnit),
    wearingChainRateUnit(next),
  );
  return { ...row, fieldValues: { ...row.fieldValues, unit: next, length, ...rates } };
}

export function togglePearlUnit(row: DetailRow): DetailRow {
  const next = isPearlLengthUnit(cellValue(row, "unit")) ? "颗" : "厘米";
  const catalog = pearlCatalogUnitPrice({ ...row.referenceSnapshot?.fields, ...row.fieldValues }, next);
  const catalogText = catalog == null ? "" : formatDecimal(catalog);
  const unitPrice = row.sourceType === "custom" ? (row.fieldValues?.unitPrice || row.unitPrice || "") : catalogText;
  return {
    ...row,
    unitPrice,
    subtotal: "",
    fieldValues: {
      ...row.fieldValues,
      unit: next,
      unitPrice,
      subtotal: "",
    },
  };
}
