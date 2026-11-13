import { matchingDetailRows, sameChainCatalog, type DetailRowMatchInput } from "./detail-row-match.js";
import { normalizeStoredMaterial } from "./quote-product-options.js";

export const QUOTE_SYNC_BASE_MATERIALS = ["S925", "合金", "铜", "不锈钢"] as const;
export const QUOTE_SYNC_K_GOLD_MATERIALS = ["9K", "10K", "14K", "18K", "24K"] as const;
export const QUOTE_SYNC_GOLD_MATERIALS = [...QUOTE_SYNC_K_GOLD_MATERIALS, "PT950", "PT900"] as const;
export const QUOTE_SYNC_MATERIALS = [...QUOTE_SYNC_BASE_MATERIALS, ...QUOTE_SYNC_GOLD_MATERIALS] as const;

export type QuoteSyncMaterial = (typeof QUOTE_SYNC_MATERIALS)[number];
export type QuoteSyncMaterialGroup = "base" | "k-gold";

const SEMI_FINISHED_GROUPS = new Set(["链条明细", "配件明细"]);
const BASE_MATERIAL_SET = new Set<string>(QUOTE_SYNC_BASE_MATERIALS);
const GOLD_MATERIAL_SET = new Set<string>(QUOTE_SYNC_GOLD_MATERIALS);

export function quoteSyncMaterialGroup(material: string | null | undefined): QuoteSyncMaterialGroup | null {
  const value = normalizeStoredMaterial(material);
  if (BASE_MATERIAL_SET.has(value)) return "base";
  if (GOLD_MATERIAL_SET.has(value)) return "k-gold";
  return null;
}

export function isQuoteSyncMaterial(material: string | null | undefined): boolean {
  return quoteSyncMaterialGroup(material) !== null;
}

export function sameQuoteSyncMaterialGroup(left: string | null | undefined, right: string | null | undefined) {
  const group = quoteSyncMaterialGroup(left);
  return group !== null && group === quoteSyncMaterialGroup(right);
}

export function quoteSyncMaterialsFor(material: string | null | undefined): readonly QuoteSyncMaterial[] {
  const group = quoteSyncMaterialGroup(material);
  if (group === "k-gold") return QUOTE_SYNC_GOLD_MATERIALS;
  if (group === "base") return QUOTE_SYNC_BASE_MATERIALS;
  return [];
}

export function quoteSyncMaterialGroupLabel(material: string | null | undefined) {
  return quoteSyncMaterialGroup(material) === "k-gold" ? "K金及铂金（9K、10K、14K、18K、24K、PT950、PT900）" : "S925、合金、铜或不锈钢";
}

export function quoteSyncCandidatesDescription(material?: string | null, batchTargetCount?: number) {
  const groupLabel = quoteSyncMaterialGroupLabel(material);
  if (batchTargetCount != null) {
    return `仅显示同一款式且材质为 ${groupLabel}的报价；已选的 ${batchTargetCount} 条目标报价不会显示。`;
  }
  return `仅显示同一款式且材质为 ${groupLabel}的报价。同步来源倒模重量、适用的报价明细（含倒模费、半成品工费）、报价员备注和有权查看的私密备注。同步后请点击保存。`;
}

export function quoteSyncCopiesSemiFinishedLabor(sourceMaterial: string | null | undefined, targetMaterial: string | null | undefined) {
  return sameChainCatalog(sourceMaterial, targetMaterial);
}

export function isQuoteSyncKeptGroup(
  groupKey: string | null | undefined,
  sourceMaterial?: string | null,
  targetMaterial?: string | null,
) {
  const group = String(groupKey ?? "").trim();
  if (!SEMI_FINISHED_GROUPS.has(group)) return false;
  return !quoteSyncCopiesSemiFinishedLabor(sourceMaterial, targetMaterial);
}

export function mergeQuoteSyncDetailRows<T extends DetailRowMatchInput>(
  targetRows: T[],
  sourceRows: T[],
  targetMaterial: string,
  targetStyle: string,
  sourceMaterial: string = targetMaterial,
) {
  const kept = targetRows.filter((row) => isQuoteSyncKeptGroup(row.groupKey, sourceMaterial, targetMaterial));
  const incoming = matchingDetailRows(
    sourceRows.filter((row) => !isQuoteSyncKeptGroup(row.groupKey, sourceMaterial, targetMaterial)),
    targetMaterial,
    targetStyle,
  );
  return [...kept, ...incoming];
}
