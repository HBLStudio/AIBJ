import { normalizeStoredMaterial } from './quote-product-options.js';

export const DETAIL_GROUPS = [
  "链条明细",
  "配件明细",
  "石头明细",
  "链条电镀费",
  "倒模电镀费",
  "焊接费",
  "利润",
  "其他费",
  "石位链工费",
  "镶工费",
  "版费",
  "执抛费",
  "胚底费",
  "珍珠费",
] as const;

export type DetailGroupKey = (typeof DETAIL_GROUPS)[number];
const UNIVERSAL_STYLE_GROUPS = DETAIL_GROUPS.filter((group) => group !== "石位链工费");
const UNRESTRICTED_DETAIL_GROUPS = new Set<DetailGroupKey>(["链条明细", "配件明细"]);

const STYLE_GROUPS: Record<string, readonly DetailGroupKey[]> = {
  "套链（链条+吊坠）": UNIVERSAL_STYLE_GROUPS,
  "素链-项链": ["链条明细", "配件明细", "焊接费", "执抛费", "胚底费", "链条电镀费", "其他费", "珍珠费"],
  "素链-手链": ["链条明细", "配件明细", "焊接费", "执抛费", "胚底费", "链条电镀费", "其他费", "珍珠费"],
  戒指: ["石头明细", "焊接费", "镶工费", "执抛费", "胚底费", "倒模电镀费", "版费", "利润", "其他费", "珍珠费"],
  耳圈: ["链条明细", "配件明细", "石头明细", "焊接费", "镶工费", "执抛费", "胚底费", "倒模电镀费", "版费", "利润", "其他费", "珍珠费"],
  耳钉: ["链条明细", "配件明细", "石头明细", "焊接费", "镶工费", "执抛费", "胚底费", "倒模电镀费", "版费", "利润", "其他费", "珍珠费"],
  手镯: ["配件明细", "石头明细", "焊接费", "镶工费", "执抛费", "胚底费", "倒模电镀费", "版费", "利润", "其他费", "珍珠费"],
  "手链（链条+吊坠）": UNIVERSAL_STYLE_GROUPS,
  吊坠: ["配件明细", "石头明细", "焊接费", "镶工费", "执抛费", "胚底费", "倒模电镀费", "版费", "利润", "其他费", "珍珠费"],
  定制配件: ["石头明细", "焊接费", "镶工费", "执抛费", "胚底费", "倒模电镀费", "版费", "利润", "其他费", "珍珠费"],
  配件: ["配件明细", "石头明细", "镶工费", "执抛费", "链条电镀费", "利润", "其他费", "珍珠费"],
  "石位链-手链": DETAIL_GROUPS,
  "石位链-项链": DETAIL_GROUPS,
  耳夹: ["链条明细", "配件明细", "石头明细", "焊接费", "镶工费", "执抛费", "胚底费", "倒模电镀费", "版费", "利润", "其他费", "珍珠费"],
  项圈: UNIVERSAL_STYLE_GROUPS,
  发夹: ["配件明细", "石头明细", "焊接费", "镶工费", "执抛费", "胚底费", "倒模电镀费", "版费", "利润", "其他费", "珍珠费"],
};

const MATERIAL_GROUPS: Record<string, readonly DetailGroupKey[]> = {
  S925: ["链条明细", "配件明细", "石头明细", "焊接费", "镶工费", "执抛费", "链条电镀费", "倒模电镀费", "版费", "利润", "其他费", "石位链工费", "珍珠费"],
  "9K": ["链条明细", "配件明细", "石头明细", "镶工费", "胚底费", "链条电镀费", "倒模电镀费", "版费", "其他费", "珍珠费"],
  "10K": ["链条明细", "配件明细", "石头明细", "镶工费", "胚底费", "链条电镀费", "倒模电镀费", "版费", "其他费", "珍珠费"],
  "14K": ["链条明细", "配件明细", "石头明细", "镶工费", "胚底费", "链条电镀费", "倒模电镀费", "版费", "其他费", "珍珠费"],
  "18K": ["链条明细", "配件明细", "石头明细", "镶工费", "胚底费", "链条电镀费", "倒模电镀费", "版费", "其他费", "珍珠费"],
  "24K": ["链条明细", "配件明细", "石头明细", "镶工费", "胚底费", "链条电镀费", "倒模电镀费", "版费", "其他费", "珍珠费"],
  PT950: ["链条明细", "配件明细", "石头明细", "镶工费", "胚底费", "链条电镀费", "倒模电镀费", "版费", "其他费", "珍珠费"],
  PT900: ["链条明细", "配件明细", "石头明细", "镶工费", "胚底费", "链条电镀费", "倒模电镀费", "版费", "其他费", "珍珠费"],
  铜: ["链条明细", "配件明细", "石头明细", "焊接费", "镶工费", "执抛费", "链条电镀费", "倒模电镀费", "版费", "利润", "其他费", "石位链工费", "珍珠费"],
  不锈钢: ["石头明细", "版费", "其他费", "珍珠费"],
  合金: ["链条明细", "配件明细", "石头明细", "焊接费", "镶工费", "执抛费", "链条电镀费", "倒模电镀费", "版费", "利润", "其他费", "石位链工费", "珍珠费"],
};

function normalizedMaterial(material: string | null | undefined) {
  const value = normalizeStoredMaterial(material);
  return value === "银" ? "S925" : value === "金" ? "18K" : value;
}

export function allowedDetailGroups(style: string | null | undefined, material: string | null | undefined): DetailGroupKey[] {
  const styleValue = style?.trim() ?? "";
  const styleGroups = STYLE_GROUPS[styleValue] ?? DETAIL_GROUPS;
  const materialGroups = MATERIAL_GROUPS[normalizedMaterial(material)] ?? DETAIL_GROUPS;
  const materialSet = new Set(materialGroups);
  return DETAIL_GROUPS.filter(
    (group) =>
      (UNRESTRICTED_DETAIL_GROUPS.has(group) || (styleGroups.includes(group) && materialSet.has(group))) &&
      (group !== "石位链工费" || styleValue === "石位链-手链" || styleValue === "石位链-项链"),
  );
}

export function isDetailGroupAllowed(style: string | null | undefined, material: string | null | undefined, group: string) {
  return allowedDetailGroups(style, material).includes(group as DetailGroupKey);
}

const COST_ITEM_BY_REQUIRED_FIELD: Record<string, readonly string[]> = {
  石头明细: ["石头成本"],
  石位链工费: ["石位链工费"],
  焊接费: ["焊接费"],
  镶工费: ["镶工费"],
  执抛费: ["执抛费"],
  胚底费: ["胚底费"],
  链条电镀费: ["链条电镀费"],
  倒模电镀费: ["倒模电镀费"],
  版费: ["版费"],
  利润: ["利润"],
  其他费: ["其他费"],
};

export function requiredRecognitionFields(style: string | null | undefined, material: string | null | undefined) {
  return allowedDetailGroups(style, material).filter((group) => group !== "珍珠费");
}

export function costItemsFromRequiredRecognitionFields(fields: readonly string[], splitChainAccessory = false) {
  return new Set(fields.flatMap((field) => {
    if (splitChainAccessory && field === "链条明细") return ["链条"];
    if (splitChainAccessory && field === "配件明细") return ["配件"];
    if (!splitChainAccessory && (field === "链条明细" || field === "配件明细")) return ["半成品工费"];
    return COST_ITEM_BY_REQUIRED_FIELD[field] ?? [];
  }));
}
