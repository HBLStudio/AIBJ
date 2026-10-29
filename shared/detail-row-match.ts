import { hasCastingFee } from "./casting-rules.js";
import { isDetailGroupAllowed } from "./detail-rules.js";
import { isKGoldPlainChainEditableGroup } from "./k-gold-plain-chain.js";
import { normalizeStoredMaterial } from "./quote-product-options.js";

const GROUP_ALIASES: Record<string, string> = {
  链条电镀费明细: "链条电镀费",
  倒模电镀费明细: "倒模电镀费",
  焊接费明细: "焊接费",
  利润明细: "利润",
  其他费明细: "其他费",
  石位链工费明细: "石位链工费",
  镶工费明细: "镶工费",
  版费明细: "版费",
  执抛费明细: "执抛费",
  胚底费明细: "胚底费",
  珍珠费明细: "珍珠费",
};

const CATEGORY_BY_GROUP: Record<string, string> = {
  链条明细: "链条表",
  配件明细: "配件表",
  石头明细: "石头表",
  链条电镀费: "链条电镀费表",
  倒模电镀费: "倒模电镀费表",
  焊接费: "焊接费表",
  利润: "利润表",
  其他费: "其他费表",
  石位链工费: "石位链工费表",
  镶工费: "镶工费表",
  版费: "版费表",
  执抛费: "执抛费表",
  胚底费: "胚底费表",
  珍珠费: "珍珠费表",
};

const GOLD_CHAIN_MATERIALS = ["18K", "14K", "10K", "9K", "24K", "PT950", "PT900"] as const;

export type DetailRowMatchInput = {
  groupKey: string;
  referenceCategory?: string;
  referenceSnapshot?: { fields?: Record<string, unknown> } | null;
};

export function detailFieldText(value: unknown): string {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value).trim();
  if (Array.isArray(value)) return detailFieldText(value[0]);
  if (value && typeof value === "object") {
    const item = value as Record<string, unknown>;
    return detailFieldText(item.text ?? item.name ?? item.value);
  }
  return "";
}

function canonicalGroup(groupKey: string) {
  return GROUP_ALIASES[groupKey] ?? groupKey;
}

function snapshotFields(row: DetailRowMatchInput) {
  const fields = row.referenceSnapshot?.fields;
  return fields && typeof fields === "object" && !Array.isArray(fields) ? fields : null;
}

export function chainMaterialsForQuote(material: string | null | undefined): string[] | null {
  const value = normalizeStoredMaterial(material);
  if (!value) return null;
  if (value === "S925" || value === "银" || value === "不锈钢" || value === "合金") return ["S925"];
  if (value === "铜") return ["铜"];
  if (value === "金" || (GOLD_CHAIN_MATERIALS as readonly string[]).includes(value)) return [...GOLD_CHAIN_MATERIALS];
  return [value];
}

export function sameChainCatalog(left: string | null | undefined, right: string | null | undefined) {
  const source = chainMaterialsForQuote(left);
  const target = chainMaterialsForQuote(right);
  if (!source || !target) return false;
  return source.length === target.length && source.every((item) => target.includes(item));
}

function materialCategoryForQuote(material: string | null | undefined): string[] | null {
  const value = normalizeStoredMaterial(material);
  if (!value) return null;
  return (GOLD_CHAIN_MATERIALS as readonly string[]).includes(value) || value === "金" ? ["金"] : ["非金"];
}

function metalMatchesQuote(quoteMaterial: string | null | undefined, rowMetal: string, category: string) {
  const quote = normalizeStoredMaterial(quoteMaterial);
  const metal = normalizeStoredMaterial(rowMetal);
  if (!quote || !metal) return true;
  if (category === "镶工费表" || category === "其他费表" || metal === "金" || metal === "非金") {
    const categories = materialCategoryForQuote(quote);
    return categories ? categories.includes(metal) : true;
  }
  if (category === "胚底费表") return metal === quote;
  const allowed = chainMaterialsForQuote(quote);
  return allowed ? allowed.includes(metal) : metal === quote;
}

export function detailRowMatchesMaterialStyle(
  row: DetailRowMatchInput,
  material: string | null | undefined,
  style: string | null | undefined,
) {
  const group = canonicalGroup(row.groupKey);
  if (group === "倒模费") return hasCastingFee(material, style);
  if (isKGoldPlainChainEditableGroup(group)) return true;
  if (!isDetailGroupAllowed(style, material, group)) return false;
  if (group === "链条明细" || group === "配件明细") return true;
  const fields = snapshotFields(row);
  if (!fields) return true;
  const rowStyle = detailFieldText(fields.款式);
  if (rowStyle && rowStyle !== (style?.trim() ?? "")) return false;
  const rowMetal = detailFieldText(fields.金属材质);
  if (!rowMetal) return true;
  const category = row.referenceCategory?.trim() || CATEGORY_BY_GROUP[group] || "";
  return metalMatchesQuote(material, rowMetal, category);
}

export function matchingDetailRows<T extends DetailRowMatchInput>(
  rows: T[],
  material: string | null | undefined,
  style: string | null | undefined,
) {
  return rows.filter((row) => detailRowMatchesMaterialStyle(row, material, style));
}
