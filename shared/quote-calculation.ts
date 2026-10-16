import { hasCastingFee, hasCastingWeight } from "./casting-rules.js";
import { formatDecimal, roundDecimal } from "./decimal.js";
import { isDetailGroupAllowed } from "./detail-rules.js";
import {
  calculateKGoldPlainChainCost,
  getKGoldPlainChainFineness,
  isKGoldPlainChainCatalogQuote,
  parseKGoldPlainChainSnapshot,
} from "./k-gold-plain-chain.js";
import { pearlLiveAmount } from "./pearl-pricing.js";
import { parseRecognitionResult } from "./recognition.js";

export type QuoteCalculationRow = {
  groupKey: string;
  unitPrice?: string;
  quantity?: string;
  subtotal?: string;
  fieldValues?: Record<string, string | undefined>;
  auxiliaryInfo?: string;
  referenceSnapshot?: { fields?: Record<string, unknown> };
};

export type QuoteCalculationBreakdown = {
  银值: number;
  金值: number;
  倒模费: number;
  石头成本: number;
  执抛费: number;
  链条电镀费: number;
  倒模电镀费: number;
  镶工费: number;
  焊接费: number;
  其他费: number;
  胚底费: number;
  版费: number;
  半成品工费: number;
  链条?: number;
  配件?: number;
  石位链工费?: number;
  利润: number;
  珍珠费: number;
  基础工费?: number;
  补口费?: number;
};

export type QuoteCalculationTotals = {
  工费合计: number;
  电镀费合计: number;
  石头成本合计: number;
};

export type QuoteCalculation = {
  ruleVersion: "detail-totals-v1";
  breakdown: QuoteCalculationBreakdown;
  totals: QuoteCalculationTotals;
  subtotal: number;
  multiplier: number;
  result: number;
  inputs: { material: string; fields: Record<string, unknown>; rows: QuoteCalculationRow[] };
};

type StoredQuoteCalculation = Omit<QuoteCalculation, "ruleVersion" | "totals"> & {
  ruleVersion: "metal-value-v2" | "detail-totals-v1";
  totals?: QuoteCalculationTotals;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function normalizedText(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

export function normalizeQuoteCalculationRows(value: unknown): QuoteCalculationRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!isObject(item)) return [];
    const groupKey = normalizedText(item.groupKey);
    if (!groupKey) return [];
    const row: QuoteCalculationRow = { groupKey };
    for (const key of ["unitPrice", "quantity", "subtotal", "auxiliaryInfo"] as const) {
      const text = normalizedText(item[key]);
      if (text !== undefined) row[key] = text;
    }
    if (isObject(item.fieldValues)) {
      const fieldValues: Record<string, string> = {};
      for (const [key, value] of Object.entries(item.fieldValues)) {
        const text = normalizedText(value);
        if (text !== undefined) fieldValues[key] = text;
      }
      if (Object.keys(fieldValues).length) row.fieldValues = fieldValues;
    }
    if (isObject(item.referenceSnapshot) && isObject(item.referenceSnapshot.fields)) {
      row.referenceSnapshot = { fields: item.referenceSnapshot.fields };
    }
    return [row];
  });
}

export function parseStoredCalculation(value: unknown): QuoteCalculation | null {
  if (!isObject(value) || !isObject(value.breakdown) || !isObject(value.inputs)) return null;
  const fields = isObject(value.inputs.fields) ? value.inputs.fields : {};
  const material = normalizedText(value.inputs.material) ?? "";
  const breakdown = normalizeStoredBreakdown(value.breakdown);
  return {
    ruleVersion: "detail-totals-v1",
    breakdown,
    totals: calculateQuoteCostTotals(breakdown),
    subtotal: number(value.subtotal),
    multiplier: number(value.multiplier),
    result: number(value.result),
    inputs: { material, fields, rows: normalizeQuoteCalculationRows(value.inputs.rows) },
  };
}

const number = (value: unknown) => {
  const parsed = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

function normalizeStoredBreakdown(value: unknown): QuoteCalculationBreakdown {
  const source = isObject(value) ? value : {};
  const legacyPlatingFee = number(source.电镀费);
  return {
    银值: number(source.银值),
    金值: number(source.金值),
    倒模费: number(source.倒模费),
    石头成本: number(source.石头成本),
    执抛费: number(source.执抛费),
    链条电镀费: number(source.链条电镀费) || legacyPlatingFee,
    倒模电镀费: number(source.倒模电镀费),
    镶工费: number(source.镶工费),
    焊接费: number(source.焊接费),
    其他费: number(source.其他费),
    胚底费: number(source.胚底费),
    版费: number(source.版费),
    半成品工费: number(source.半成品工费),
    链条: number(source.链条),
    配件: number(source.配件),
    石位链工费: number(source.石位链工费),
    利润: number(source.利润),
    珍珠费: number(source.珍珠费),
    基础工费: number(source.基础工费),
    补口费: number(source.补口费),
  };
}

const roundedAmount = (value: number) => roundDecimal(value);

function purchaseMultiplier(subtotal: number) {
  return subtotal <= 0 ? 1 : subtotal < 100 ? 1.04 : subtotal < 200 ? 1.03 : 1;
}

const GOLD_VALUE_RULES = {
  "9K": { fineness: 0.39, loss: 1.11 },
  "10K": { fineness: 0.43, loss: 1.11 },
  "14K": { fineness: 0.59, loss: 1.11 },
  "18K": { fineness: 0.755, loss: 1.11 },
  "24K": { fineness: 1, loss: 1.08 },
  PT950: { fineness: 1, loss: 1.2 },
  PT900: { fineness: 1, loss: 1.2 },
} as const;

const GOLD_COST_ITEMS = new Set<keyof QuoteCalculationBreakdown>([
  "金值", "链条", "配件", "镶工费", "石头成本", "其他费", "胚底费",
]);

const NON_COST_ITEMS = new Set<keyof QuoteCalculationBreakdown>(["版费"]);

const COST_ITEM_GROUPS: Partial<Record<keyof QuoteCalculationBreakdown, readonly string[]>> = {
  石头成本: ["石头明细"],
  执抛费: ["执抛费"],
  链条电镀费: ["链条电镀费"],
  倒模电镀费: ["倒模电镀费"],
  镶工费: ["镶工费"],
  焊接费: ["焊接费"],
  其他费: ["其他费"],
  胚底费: ["胚底费"],
  版费: ["版费"],
  半成品工费: ["链条明细", "配件明细"],
  链条: ["链条明细"],
  配件: ["配件明细"],
  石位链工费: ["石位链工费"],
  利润: ["利润"],
};

export function isSilverMaterial(material: string) {
  return /^(S925|银)$/.test(material.trim());
}

export function isGoldMaterial(material: string) {
  return material.trim() in GOLD_VALUE_RULES;
}

export function isQuoteCostItemVisible(material: string, key: keyof QuoteCalculationBreakdown) {
  return key === "版费" || !isGoldMaterial(material) || GOLD_COST_ITEMS.has(key);
}

export function getGoldValueRule(material: string) {
  return GOLD_VALUE_RULES[material.trim() as keyof typeof GOLD_VALUE_RULES];
}

export function supportsSemiFinishedWeight(material: string, style: string | null | undefined = "") {
  if (!isSilverMaterial(material) && !isGoldMaterial(material)) return false;
  return isDetailGroupAllowed(style, material, "链条明细") || isDetailGroupAllowed(style, material, "配件明细");
}

const UNIT_PRICE_ALIASES = ["单价", "单价(CNY)", "单价（CNY）", "石头单价", "利润", "利润(CNY)", "版费", "版费(CNY)", "胚底费", "胚底费(CNY)", "工费(CNY)", "工费"];

const field = (row: QuoteCalculationRow, key: string, aliases: string[] = []) => {
  const names = [key, ...aliases];
  for (const name of names) {
    const direct = row.fieldValues?.[name] ?? (row as Record<string, unknown>)[name];
    if (direct != null && String(direct).trim()) return direct;
  }
  const snapshot = row.referenceSnapshot?.fields ?? {};
  for (const name of names) {
    if (snapshot[name] != null && String(snapshot[name]).trim()) return snapshot[name];
  }
  return "";
};

function fieldText(value: unknown) {
  if (Array.isArray(value)) return value.map((item) => String(item ?? "").trim()).filter(Boolean).join(" ");
  return String(value ?? "").trim();
}

export function stoneMaterialText(row: QuoteCalculationRow) {
  const fromFields = fieldText(field(row, "material", ["石头材质", "材质"]));
  if (fromFields) return fromFields;
  const match = String(row.auxiliaryInfo ?? "").match(/石头材质\s*[：:]\s*([^；;\n]+)/);
  return match?.[1]?.trim() ?? "";
}

export function isZirconStoneRow(row: QuoteCalculationRow) {
  if (stoneMaterialText(row) === "锆石") return true;
  // Custom stones have no 石头材质 field; treat auxiliary text containing 锆石 as zircon.
  return String(row.auxiliaryInfo ?? "").includes("锆石");
}

function explicitStoneRateText(row: QuoteCalculationRow) {
  const unitPrice = fieldText(field(row, "unitPrice", UNIT_PRICE_ALIASES));
  const unitFee = fieldText(field(row, "unitFee", ["单位工费", "单位工费(CNY)", "一克工费(CNY)", "一米单价", "工费"]));
  return { unitPrice, unitFee, hasExplicit: Boolean(unitPrice || unitFee) };
}

export function quoteCostInputFields(
  fields: Record<string, unknown>,
  material: string,
  style: string,
  overrides: Record<string, unknown> = {},
) {
  return { ...fields, ...overrides, 材质: material, 款式: style };
}

const LENGTH_METERS = { inch: 0.0254, in: 0.0254, 英寸: 0.0254, cm: 0.01, 厘米: 0.01, mm: 0.001, 毫米: 0.001, m: 1, 米: 1 } as const;
const LEGACY_METER_LENGTH_AS_CM = 10;

function parseLengthMeters(value: unknown) {
  const text = normalizedText(value)?.replace(/,/g, "");
  if (!text) return null;
  const match = text.match(/^(-?\d+(?:\.\d+)?)\s*(inch|in|英寸|cm|厘米|mm|毫米|m|米)?$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount)) return null;
  if (!match[2]) return amount * LENGTH_METERS.cm;
  const unit = match[2].toLowerCase() as keyof typeof LENGTH_METERS;
  return amount * LENGTH_METERS[unit];
}

function recognitionSpec(fields: Record<string, unknown>) {
  return normalizedText(parseRecognitionResult(fields.识别结果)?.规格);
}

function specChainLengthMeters(fields: Record<string, unknown>) {
  const specText = [normalizedText(fields.规格), recognitionSpec(fields)].filter(Boolean).join("；");
  const match = specText.match(/链长\s*[：:]\s*([-+]?\d+(?:\.\d+)?)\s*(inch|in|英寸|cm|厘米|mm|毫米|m|米)?/i);
  return match ? parseLengthMeters(`${match[1]}${match[2] ?? ""}`) : null;
}

function catalogRatePerMeter(value: number, catalogUnit: string) {
  const unit = catalogUnit.trim().toLowerCase();
  if (unit === "inch" || unit === "英寸" || unit === "in") return value / LENGTH_METERS.inch;
  if (unit === "cm" || unit === "厘米") return value / LENGTH_METERS.cm;
  return value;
}

function wearingMetersFromAmount(length: number, unit: string) {
  const normalized = unit.trim().toLowerCase();
  if (normalized === "inch" || normalized === "英寸" || normalized === "in") return length * LENGTH_METERS.inch;
  if (normalized === "cm" || normalized === "厘米") return length * LENGTH_METERS.cm;
  if (normalized === "mm" || normalized === "毫米") return length * LENGTH_METERS.mm;
  if (length >= LEGACY_METER_LENGTH_AS_CM) return length * LENGTH_METERS.cm;
  return length;
}

export function chainWearingMeters(row: QuoteCalculationRow, fields: Record<string, unknown> = {}) {
  const length = number(field(row, "length", ["长度", "链长"]));
  const unit = String(field(row, "unit", ["单位"]));
  if (length > 0) return wearingMetersFromAmount(length, unit);
  return specChainLengthMeters(fields) ?? 0;
}

export function chainUnitWeightPerMeter(row: QuoteCalculationRow) {
  const snapshot = row.referenceSnapshot?.fields ?? {};
  const catalog = number(snapshot["单位重量(g)"] ?? snapshot["单位重量"] ?? snapshot["每米重量"]);
  if (catalog) return catalogRatePerMeter(catalog, String(snapshot["单位"] ?? ""));
  const unitWeight = number(field(row, "unitWeight", ["单位重量", "单位重量(g)", "每米重量"]));
  const unit = String(field(row, "unit", ["单位"])).trim().toLowerCase();
  if (unit === "inch" || unit === "英寸" || unit === "in") return unitWeight / LENGTH_METERS.inch;
  return unitWeight;
}

export function chainUnitFeePerMeter(row: QuoteCalculationRow) {
  const snapshot = row.referenceSnapshot?.fields ?? {};
  const catalogFee = number(snapshot["单位工费(CNY)"] ?? snapshot["单位工费"] ?? snapshot["一米单价"]);
  if (catalogFee) return catalogRatePerMeter(catalogFee, String(snapshot["单位"] ?? ""));
  const unitPrice = number(field(row, "unitPrice", UNIT_PRICE_ALIASES));
  const unitFee = number(field(row, "unitFee", ["单位工费", "单位工费(CNY)", "一米单价"]));
  const rate = unitPrice || unitFee;
  const unit = String(field(row, "unit", ["单位"])).trim().toLowerCase();
  if (rate) return unit === "inch" || unit === "英寸" || unit === "in" ? rate / LENGTH_METERS.inch : rate;
  const gramFee = number(field(row, "unitFee", ["一克工费(CNY)", "一克工费"]));
  return gramFee ? chainUnitWeightPerMeter(row) * gramFee : 0;
}

export function calculateSemiFinishedWeight(
  material: string,
  rows: QuoteCalculationRow[],
  fields: Record<string, unknown> = {},
) {
  const style = String(fields.款式 ?? "");
  if (!supportsSemiFinishedWeight(material, style)) return 0;
  const includeChain = isDetailGroupAllowed(style, material, "链条明细");
  const includeAccessory = isDetailGroupAllowed(style, material, "配件明细");
  return rows
    .filter((row) => (row.groupKey === "链条明细" && includeChain) || (row.groupKey === "配件明细" && includeAccessory))
    .reduce((total, row) => {
      if (row.groupKey === "配件明细") {
        const unitWeight = number(field(row, "unitWeight", ["单位重量", "单位重量(g)", "每米重量"]));
        const count = number(field(row, "quantity", ["数量", "件数"]));
        return total + unitWeight * count;
      }
      return total + chainUnitWeightPerMeter(row) * chainWearingMeters(row, fields);
    }, 0);
}

export function formatCalculationNumber(value: number) {
  return Number.isFinite(value) ? formatDecimal(value) : "";
}

export function quoteCostFieldsWithDerivedWeight(
  fields: Record<string, unknown>,
  material: string,
  style: string,
  rows: QuoteCalculationRow[],
  overrides: Record<string, unknown> = {},
) {
  const merged = quoteCostInputFields(fields, material, style, overrides);
  return {
    ...merged,
    半成品重量: supportsSemiFinishedWeight(material, style)
      ? formatCalculationNumber(calculateSemiFinishedWeight(material, rows, merged))
      : "",
  };
}

function isGoldChainOrAccessory(material: string, groupKey: string) {
  return isGoldMaterial(material) && (groupKey === "链条明细" || groupKey === "配件明细");
}

function liveRowAmount(row: QuoteCalculationRow, fields: Record<string, unknown> = {}) {
  if (row.groupKey === "链条明细") return chainUnitFeePerMeter(row) * chainWearingMeters(row, fields);
  if (row.groupKey === "珍珠费") return pearlLiveAmount(row);
  const { unitPrice, unitFee } = explicitStoneRateText(row);
  const rate = number(unitPrice) || number(unitFee);
  if (row.groupKey === "利润") return rate;
  const quantityValue = field(row, "quantity", ["数量", "件数"]);
  const quantity = quantityValue === "" ? 1 : number(quantityValue);
  if (!rate) return 0;
  if (row.groupKey === "石头明细") {
    const unit = String(field(row, "unit", ["单位"])).toLowerCase();
    const stone = `${stoneMaterialText(row)} ${row.auxiliaryInfo ?? ""}`;
    const loss = number(field(row, "loss", ["损耗"])) || 1;
    if (/莫桑|天然钻|培育钻/.test(stone)) {
      if (unit === "pcs" || unit === "粒") return rate * quantity * (/培育钻/.test(stone) ? loss : 1);
      return rate * number(field(row, "stoneWeight", ["石头重量", "石头重量(ct)", "重量"])) * quantity * loss;
    }
  }
  return rate * quantity;
}

/** Validate inputs that must be present before a quote calculation is saved. */
export function validateQuoteCalculationInputs(material: string, fields: Record<string, unknown>, rows: QuoteCalculationRow[]) {
  const materialText = String(material ?? "").trim();
  if (getGoldValueRule(materialText) && !isKGoldPlainChainCatalogQuote(fields)) {
    const goldPrice = String(fields.足金金价 ?? "").trim();
    if (!goldPrice || !Number.isFinite(Number(goldPrice))) return "quote_gold_price_required" as const;
  }
  for (const row of rows) {
    if (row.groupKey !== "石头明细") continue;
    const stone = `${stoneMaterialText(row)} ${row.auxiliaryInfo ?? ""}`;
    const unit = String(field(row, "unit", ["单位"])).trim().toLowerCase();
    if (!/莫桑|天然钻|培育钻/.test(stone) || unit === "pcs" || unit === "粒") continue;
    if (!explicitStoneRateText(row).hasExplicit) continue;
    const weight = String(field(row, "stoneWeight", ["石头重量", "石头重量(ct)", "重量"])).trim();
    if (!weight || !Number.isFinite(Number(weight))) return "quote_stone_weight_required" as const;
  }
  return null;
}

export function quoteRowAmount(row: QuoteCalculationRow, material = "", fields: Record<string, unknown> = {}) {
  return rowAmount(row, material, fields);
}

function rowAmount(row: QuoteCalculationRow, material: string, fields: Record<string, unknown> = {}) {
  if (isGoldChainOrAccessory(material, row.groupKey)) return 0;
  const manualSubtotal = String(row.subtotal ?? row.fieldValues?.subtotal ?? "").trim();
  if (manualSubtotal) return number(manualSubtotal);
  const live = liveRowAmount(row, fields);
  if (row.groupKey !== "石头明细") return live;
  if (live) return live;
  if (explicitStoneRateText(row).hasExplicit) return 0;
  return number(field(row, "石头成本", ["石头成本"]));
}

export function calculateQuoteCostTotals(breakdown: QuoteCalculationBreakdown): QuoteCalculationTotals {
  const sum = (...keys: Array<keyof QuoteCalculationBreakdown>) => roundedAmount(keys.reduce((total, key) => total + number(breakdown[key]), 0));
  return {
    工费合计: sum("倒模费", "执抛费", "镶工费", "焊接费", "其他费", "半成品工费", "石位链工费", "利润", "胚底费", "基础工费", "补口费"),
    电镀费合计: sum("链条电镀费", "倒模电镀费"),
    石头成本合计: number(breakdown.石头成本),
  };
}

export function calculateCastingWeight(fields: Record<string, unknown>) {
  const direct = fields.倒模重量;
  if (direct != null && String(direct).trim()) return number(direct);
  const raw = fields.识别结果;
  if (!raw) return 0;
  const recognition = parseRecognitionResult(raw);
  const match = String(recognition?.倒模重量 ?? "").match(/\d+(?:\.\d+)?/);
  return number(match?.[0]);
}

function emptyBreakdown(): QuoteCalculationBreakdown {
  return {
    银值: 0,
    金值: 0,
    倒模费: 0,
    石头成本: 0,
    执抛费: 0,
    链条电镀费: 0,
    倒模电镀费: 0,
    镶工费: 0,
    焊接费: 0,
    其他费: 0,
    胚底费: 0,
    版费: 0,
    半成品工费: 0,
    链条: 0,
    配件: 0,
    石位链工费: 0,
    利润: 0,
    珍珠费: 0,
    基础工费: 0,
    补口费: 0,
  };
}

function catalogQuoteCost(material: string, fields: Record<string, unknown>, rows: QuoteCalculationRow[]): QuoteCalculation | null {
  const materialText = String(material ?? "").trim();
  const goldRule = getGoldValueRule(materialText);
  const snapshot = parseKGoldPlainChainSnapshot(fields.上架款K金素链);
  if (!goldRule || !snapshot || !isKGoldPlainChainCatalogQuote(fields)) return null;
  const catalog = calculateKGoldPlainChainCost({
    castingWeight: calculateCastingWeight(fields),
    goldPrice: number(fields.足金金价),
    fineness: getKGoldPlainChainFineness(materialText) ?? goldRule.fineness,
    snapshot,
  });
  const sumGroup = (groupKey: string) => roundedAmount(rows
    .filter((row) => row.groupKey === groupKey)
    .reduce((total, row) => total + rowAmount(row, materialText, fields), 0));
  const overrideOrFormula = (groupKey: "基础工费" | "补口费", fallback: number) => (
    rows.some((row) => row.groupKey === groupKey) ? sumGroup(groupKey) : fallback
  );
  const 其他费 = sumGroup("其他费");
  const 基础工费 = overrideOrFormula("基础工费", catalog.基础工费);
  const 补口费 = overrideOrFormula("补口费", catalog.补口费);
  const breakdown: QuoteCalculationBreakdown = {
    ...emptyBreakdown(),
    金值: catalog.金值,
    基础工费,
    补口费,
    其他费,
  };
  const subtotal = roundedAmount(catalog.金值 + 基础工费 + 补口费 + 其他费);
  const multiplier = purchaseMultiplier(subtotal);
  return {
    ruleVersion: "detail-totals-v1",
    breakdown,
    totals: calculateQuoteCostTotals(breakdown),
    subtotal,
    multiplier,
    result: roundedAmount(subtotal * multiplier),
    inputs: { material: materialText, fields, rows },
  };
}

export function calculateQuoteCost(material: string, fields: Record<string, unknown>, rows: QuoteCalculationRow[]): QuoteCalculation {
  const catalog = catalogQuoteCost(material, fields, rows);
  if (catalog) return catalog;
  const materialText = String(material ?? "").trim();
  const styleText = String(fields.款式 ?? "").trim();
  const sum = (...groups: string[]) => rows
    .filter((row) => groups.includes(row.groupKey) && (!styleText || row.groupKey === "珍珠费" || row.groupKey === "倒模费" || isDetailGroupAllowed(styleText, materialText, row.groupKey)))
    .reduce((total, row) => total + rowAmount(row, material, fields), 0);
  const totalWeight = number(fields.半成品重量) + (hasCastingWeight(materialText, String(fields.款式 ?? "")) ? calculateCastingWeight(fields) : 0);
  const silverPrice = number(fields.银价);
  const goldPrice = number(fields.足金金价);
  const goldRule = getGoldValueRule(materialText);
  const fee = (key: keyof QuoteCalculationBreakdown, ...groups: string[]) =>
    goldRule && !GOLD_COST_ITEMS.has(key) && !NON_COST_ITEMS.has(key) ? 0 : roundedAmount(sum(...groups));
  const breakdown: QuoteCalculationBreakdown = {
    银值: isSilverMaterial(materialText) ? roundedAmount(silverPrice * totalWeight) : 0,
    金值: goldRule ? roundedAmount(goldPrice * totalWeight * goldRule.fineness * goldRule.loss) : 0,
    倒模费: hasCastingFee(materialText, String(fields.款式 ?? "")) ? fee("倒模费", "倒模费") : 0,
    石头成本: fee("石头成本", "石头明细"),
    执抛费: fee("执抛费", "执抛费"),
    链条电镀费: fee("链条电镀费", "链条电镀费"),
    倒模电镀费: fee("倒模电镀费", "倒模电镀费"),
    镶工费: fee("镶工费", "镶工费"),
    焊接费: fee("焊接费", "焊接费"),
    其他费: fee("其他费", "其他费"),
    胚底费: fee("胚底费", "胚底费"),
    链条: 0,
    配件: 0,
    版费: fee("版费", "版费"),
    半成品工费: goldRule ? 0 : fee("半成品工费", "链条明细", "配件明细"),
    石位链工费: fee("石位链工费", "石位链工费"),
    利润: fee("利润", "利润"),
    珍珠费: fee("珍珠费", "珍珠费"),
    基础工费: 0,
    补口费: 0,
  };
  const subtotal = roundedAmount(Object.entries(breakdown).reduce(
    (total, [key, value]) => total + (NON_COST_ITEMS.has(key as keyof QuoteCalculationBreakdown) ? 0 : value),
    0,
  ));
  const multiplier = purchaseMultiplier(subtotal);
  return {
    ruleVersion: "detail-totals-v1",
    breakdown,
    totals: calculateQuoteCostTotals(breakdown),
    subtotal,
    multiplier,
    result: roundedAmount(subtotal * multiplier),
    inputs: { material: materialText, fields, rows },
  };
}

/** Reconcile a stored calculation snapshot with the material currently on the quote. */
export function normalizeStoredCalculation(material: string, calculation: StoredQuoteCalculation, fields?: Record<string, unknown>): QuoteCalculation {
  const sourceFields = fields ?? calculation.inputs.fields;
  const catalog = catalogQuoteCost(material, sourceFields ?? {}, calculation.inputs.rows ?? []);
  if (catalog) return catalog;
  const breakdown = normalizeStoredBreakdown(calculation.breakdown);
  const styleText = String(sourceFields?.款式 ?? "").trim();
  const totalWeight = number(sourceFields?.半成品重量) + (hasCastingWeight(material, String(sourceFields?.款式 ?? "")) ? calculateCastingWeight(sourceFields ?? {}) : 0);
  if (!hasCastingFee(material, String(sourceFields?.款式 ?? ""))) breakdown.倒模费 = 0;
  if (styleText) {
    for (const [key, groups] of Object.entries(COST_ITEM_GROUPS) as Array<[keyof QuoteCalculationBreakdown, readonly string[]]>) {
      if (!groups.some((group) => isDetailGroupAllowed(styleText, material, group))) breakdown[key] = 0;
    }
  }
  if (isSilverMaterial(material)) {
    breakdown.银值 = roundedAmount(number(sourceFields?.银价) * totalWeight);
    breakdown.金值 = 0;
    breakdown.链条 = 0;
    breakdown.配件 = 0;
  } else if (isGoldMaterial(material)) {
    const rule = getGoldValueRule(material);
    breakdown.银值 = 0;
    breakdown.金值 = roundedAmount(number(sourceFields?.足金金价) * totalWeight * rule.fineness * rule.loss);
    breakdown.链条 = 0;
    breakdown.配件 = 0;
    breakdown.半成品工费 = 0;
    breakdown.基础工费 = 0;
    breakdown.补口费 = 0;
    for (const key of ["执抛费", "链条电镀费", "倒模电镀费", "焊接费", "半成品工费", "石位链工费", "利润", "珍珠费"] as const) breakdown[key] = 0;
  } else {
    breakdown.银值 = 0;
    breakdown.金值 = 0;
    breakdown.链条 = 0;
    breakdown.配件 = 0;
  }
  const subtotal = roundedAmount(Object.entries(breakdown).reduce(
    (total, [key, value]) => total + (NON_COST_ITEMS.has(key as keyof QuoteCalculationBreakdown) ? 0 : number(value)),
    0,
  ));
  const multiplier = purchaseMultiplier(subtotal);
  return {
    ...calculation,
    ruleVersion: "detail-totals-v1",
    inputs: { ...calculation.inputs, material, fields: sourceFields },
    breakdown,
    totals: calculateQuoteCostTotals(breakdown),
    subtotal,
    multiplier,
    result: roundedAmount(subtotal * multiplier),
  };
}
