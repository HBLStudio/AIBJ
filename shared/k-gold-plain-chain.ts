import { formatDecimal, roundDecimal } from "./decimal.js";
import { normalizeStoredMaterial } from "./quote-product-options.js";

export const K_GOLD_PLAIN_CHAIN_FIELD = "上架款K金素链";
export const SKIP_LABOR_CONFIRMATION_FIELD = "跳过确认工费";
export const K_GOLD_PLAIN_CHAIN_EDITABLE_GROUPS = ["基础工费", "补口费"] as const;

export function isKGoldPlainChainEditableGroup(group: string): group is typeof K_GOLD_PLAIN_CHAIN_EDITABLE_GROUPS[number] {
  return group === "基础工费" || group === "补口费";
}

const PLAIN_CHAIN_STYLES = new Set(["素链-项链", "素链-手链"]);

/** Catalog SKU matches only. Regular AI quotes keep GOLD_VALUE_RULES. */
const K_GOLD_PLAIN_CHAIN_FINENESS = {
  "9K": 0.39,
  "10K": 0.43,
  "14K": 0.59,
  "18K": 0.755,
} as const;

export function getKGoldPlainChainFineness(material: string) {
  const key = normalizeStoredMaterial(material) as keyof typeof K_GOLD_PLAIN_CHAIN_FINENESS;
  return Object.hasOwn(K_GOLD_PLAIN_CHAIN_FINENESS, key) ? K_GOLD_PLAIN_CHAIN_FINENESS[key] : null;
}

export type KGoldPlainChainSnapshot = {
  businessId: string;
  sku: string;
  确认工费: number;
  电镀费: number;
  预估金重: number;
  损耗: number;
  补口费每克: number;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function trimmedText(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "string") return value.trim();
  return "";
}

function numericField(value: unknown, fallback: number) {
  const text = trimmedText(value);
  if (!text) return fallback;
  const parsed = Number(text.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : fallback;
}

function truthyFlag(value: unknown) {
  return value === true || value === "true";
}

export function isPlainChainStyle(style: unknown) {
  return PLAIN_CHAIN_STYLES.has(trimmedText(style));
}

export function normalizeKGoldPlainChainSku(value: unknown) {
  return trimmedText(value).toLowerCase();
}

export function parseKGoldPlainChainSnapshot(value: unknown): KGoldPlainChainSnapshot | null {
  if (!isObject(value)) return null;
  const businessId = trimmedText(value.businessId ?? value.素链ID);
  const sku = trimmedText(value.sku ?? value.SKU);
  if (!businessId || !sku) return null;
  return {
    businessId,
    sku,
    确认工费: numericField(value.确认工费, 0),
    电镀费: numericField(value.电镀费, 0),
    预估金重: numericField(value.预估金重, 0),
    损耗: numericField(value.损耗, 1),
    补口费每克: numericField(value["补口费/克"] ?? value.补口费每克, 0),
  };
}

export function isKGoldPlainChainCatalogQuote(fields: Record<string, unknown> | null | undefined) {
  if (!fields) return false;
  if (!truthyFlag(fields[SKIP_LABOR_CONFIRMATION_FIELD])) return false;
  return parseKGoldPlainChainSnapshot(fields[K_GOLD_PLAIN_CHAIN_FIELD]) != null;
}

export function snapshotKGoldPlainChainMatch(row: {
  business_id?: unknown;
  payload?: unknown;
}): KGoldPlainChainSnapshot | null {
  const payload = row.payload;
  const parsedPayload = typeof payload === "string"
    ? (() => {
      try { return JSON.parse(payload) as unknown; } catch { return null; }
    })()
    : payload;
  const fields = isObject(parsedPayload)
    ? (isObject(parsedPayload.fields) ? parsedPayload.fields : parsedPayload)
    : null;
  if (!fields) return null;
  return parseKGoldPlainChainSnapshot({
    businessId: row.business_id,
    sku: fields.SKU,
    确认工费: fields.确认工费,
    电镀费: fields.电镀费,
    预估金重: fields.预估金重,
    损耗: fields.损耗,
    "补口费/克": fields["补口费/克"],
  });
}

export function kGoldPlainChainQuoteFields(match: KGoldPlainChainSnapshot) {
  const castingWeight = formatDecimal(match.预估金重);
  return {
    触发识别: false,
    [SKIP_LABOR_CONFIRMATION_FIELD]: true,
    [K_GOLD_PLAIN_CHAIN_FIELD]: {
      businessId: match.businessId,
      sku: match.sku,
      确认工费: match.确认工费,
      电镀费: match.电镀费,
      预估金重: match.预估金重,
      损耗: match.损耗,
      "补口费/克": match.补口费每克,
    },
    倒模重量: castingWeight,
    半成品重量: "",
    识别结果: JSON.stringify({ 倒模重量: castingWeight, 品质要求: '高品质' }),
  };
}

export function calculateKGoldPlainChainLabor(snapshot: KGoldPlainChainSnapshot, fineness: number) {
  const weight = snapshot.预估金重 + 0.1;
  const 基础工费 = roundDecimal((snapshot.确认工费 + snapshot.电镀费) * weight + 1);
  const 补口费 = roundDecimal((1 - fineness) * weight * snapshot.损耗 * snapshot.补口费每克);
  return {
    基础工费,
    补口费,
    工费合计: roundDecimal(基础工费 + 补口费),
  };
}

export function calculateKGoldPlainChainCost(input: {
  castingWeight: number;
  goldPrice: number;
  fineness: number;
  snapshot: KGoldPlainChainSnapshot;
}) {
  const 金值 = roundDecimal(input.castingWeight * input.goldPrice * input.snapshot.损耗 * input.fineness);
  const labor = calculateKGoldPlainChainLabor(input.snapshot, input.fineness);
  return {
    金值,
    基础工费: labor.基础工费,
    补口费: labor.补口费,
    工费合计: labor.工费合计,
    subtotal: roundDecimal(金值 + labor.工费合计),
  };
}

function emptyText(value: unknown) {
  if (value == null) return true;
  if (typeof value === "string" && !value.trim()) return true;
  return false;
}

export function keepLocalKGoldPlainChainFields(
  incoming: Record<string, unknown>,
  previous: Record<string, unknown>,
) {
  const catalog = isKGoldPlainChainCatalogQuote(previous) || isKGoldPlainChainCatalogQuote(incoming);
  if (!catalog) return;
  if (previous[K_GOLD_PLAIN_CHAIN_FIELD] != null && incoming[K_GOLD_PLAIN_CHAIN_FIELD] == null) {
    incoming[K_GOLD_PLAIN_CHAIN_FIELD] = previous[K_GOLD_PLAIN_CHAIN_FIELD];
  }
  if (previous[SKIP_LABOR_CONFIRMATION_FIELD] != null && emptyText(incoming[SKIP_LABOR_CONFIRMATION_FIELD])) {
    incoming[SKIP_LABOR_CONFIRMATION_FIELD] = previous[SKIP_LABOR_CONFIRMATION_FIELD];
  }
  incoming.触发识别 = false;
  incoming.半成品重量 = "";
  if (incoming.识别状态 === "识别中") {
    const previousStatus = trimmedText(previous.识别状态);
    if (previousStatus && previousStatus !== "识别中") incoming.识别状态 = previousStatus;
    else delete incoming.识别状态;
  }
  if (!emptyText(previous.倒模重量) && emptyText(incoming.倒模重量)) {
    incoming.倒模重量 = previous.倒模重量;
  }
}
