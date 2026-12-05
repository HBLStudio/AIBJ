import { EXCHANGE_RATE_CATEGORY, EXCHANGE_RATE_COLUMNS, EXCHANGE_RATE_MONTH_FIELD } from './exchange-rate-workspace.js'
import { normalizeStoredMaterial } from './quote-product-options.js'

export type ReferenceDisplayField = {
  label: string;
  keys: readonly string[];
};

export type ReferenceComponentConfig = {
  category: string;
  idField: string;
  displayFields?: readonly ReferenceDisplayField[];
};

const stoneDisplayFields: readonly ReferenceDisplayField[] = [
  { label: "石头材质", keys: ["石头材质"] },
  { label: "石头形状", keys: ["石头形状"] },
  { label: "石头规格", keys: ["规格", "石头规格"] },
  { label: "石头等级", keys: ["石头等级", "等级"] },
  { label: "石头颜色", keys: ["颜色", "石头颜色"] },
  { label: "单价(CNY)", keys: ["单价(CNY)", "单价"] },
  { label: "石头重量(ct)", keys: ["石头重量(ct)", "石头重量", "重量"] },
  { label: "损耗", keys: ["损耗"] },
];

const pearlDisplayFields: readonly ReferenceDisplayField[] = [
  { label: "新库存SKU", keys: ["新库存SKU", "库存SKU"] },
  { label: "商品名", keys: ["商品名", "珍珠商品名"] },
  { label: "整条粒数", keys: ["整条粒数"] },
  { label: "整条长度/CM", keys: ["整条长度/CM"] },
  { label: "每颗单价", keys: ["每颗单价"] },
  { label: "每厘米单价", keys: ["每厘米单价"] },
  { label: "整条单价", keys: ["单价", "单价(CNY)", "整条单价"] },
];

const referenceNoteDisplayField: ReferenceDisplayField = { label: "参考数据备注", keys: ["备注"] };

const chainDisplayFieldsByMaterial: Record<
  "银" | "铜" | "金",
  readonly ReferenceDisplayField[]
> = {
  银: [
    { label: "单位", keys: ["单位"] },
    { label: "金属材质", keys: ["金属材质"] },
    { label: "链条名称", keys: ["链条名称"] },
    { label: "单位重量(g)", keys: ["单位重量(g)", "单位重量"] },
    { label: "链条规格(mm)", keys: ["链条规格(mm)", "链条规格"] },
    { label: "一克工费(CNY)", keys: ["一克工费(CNY)"] },
    { label: "单位工费(CNY)", keys: ["单位工费(CNY)"] },
  ],
  铜: [
    { label: "不足米长度(cm)", keys: ["不足米长度(cm)", "不足米长度"] },
    { label: "单位", keys: ["单位"] },
    { label: "金属材质", keys: ["金属材质"] },
    { label: "链条名称", keys: ["链条名称"] },
    { label: "链条规格(mm)", keys: ["链条规格(mm)", "链条规格"] },
    { label: "单位重量(g)", keys: ["单位重量(g)", "单位重量"] },
    { label: "一米单价", keys: ["一米单价"] },
    { label: "单位工费(CNY)", keys: ["单位工费(CNY)"] },
  ],
  金: [
    { label: "现货标识", keys: ["现货标识"] },
    { label: "颜色", keys: ["颜色"] },
    { label: "单位", keys: ["单位"] },
    { label: "金属材质", keys: ["金属材质"] },
    { label: "链条名称", keys: ["链条名称"] },
    { label: "链条规格(mm)", keys: ["链条规格(mm)", "链条规格"] },
    { label: "单位重量(g)", keys: ["单位重量(g)", "单位重量"] },
  ],
};

const chainColumnOrderByMaterial: Record<
  "银" | "铜" | "金",
  readonly string[]
> = {
  银: [
    "单位",
    "金属材质",
    "链条名称",
    "单位重量(g)",
    "链条规格(mm)",
    "一克工费(CNY)",
    "单位工费(CNY)",
    "实物图片",
  ],
  铜: [
    "不足米长度(cm)",
    "单位",
    "金属材质",
    "链条名称",
    "单位重量(g)",
    "链条规格(mm)",
    "一米单价",
    "单位工费(CNY)",
    "实物图片",
  ],
  金: [
    "现货标识",
    "颜色",
    "单位",
    "金属材质",
    "链条名称",
    "单位重量(g)",
    "链条规格(mm)",
    "实物图片",
  ],
};

export const REFERENCE_COMPONENTS: Record<string, ReferenceComponentConfig> = {
  石头明细: {
    category: "石头表",
    idField: "石头ID",
    displayFields: stoneDisplayFields,
  },
  主石费: {
    category: "石头表",
    idField: "石头ID",
    displayFields: stoneDisplayFields,
  },
  辅石费: {
    category: "石头表",
    idField: "石头ID",
    displayFields: stoneDisplayFields,
  },
  链条明细: { category: "链条表", idField: "链条ID" },
  链条费: { category: "链条表", idField: "链条ID" },
  配件明细: { category: "配件表", idField: "配件ID" },
  配件费: { category: "配件表", idField: "配件ID" },
  链条电镀费: { category: "链条电镀费表", idField: "链条电镀费ID" },
  链条电镀费明细: { category: "链条电镀费表", idField: "链条电镀费ID" },
  倒模电镀费: { category: "倒模电镀费表", idField: "倒模电镀费ID" },
  倒模电镀费明细: { category: "倒模电镀费表", idField: "倒模电镀费ID" },
  焊接费: { category: "焊接费表", idField: "焊接费ID" },
  焊接费明细: { category: "焊接费表", idField: "焊接费ID" },
  利润: { category: "利润表", idField: "利润ID" },
  利润明细: { category: "利润表", idField: "利润ID" },
  其他费: { category: "其他费表", idField: "其他费ID" },
  其他费明细: { category: "其他费表", idField: "其他费ID" },
  石位链工费: { category: "石位链工费表", idField: "石位链工费ID" },
  石位链工费明细: { category: "石位链工费表", idField: "石位链工费ID" },
  镶工费: { category: "镶工费表", idField: "镶工费ID" },
  镶工费明细: { category: "镶工费表", idField: "镶工费ID" },
  版费: { category: "版费表", idField: "版费ID" },
  版费明细: { category: "版费表", idField: "版费ID" },
  执抛费: { category: "执抛费表", idField: "执抛费ID" },
  执抛费明细: { category: "执抛费表", idField: "执抛费ID" },
  胚底费: { category: "胚底费表", idField: "胚底费ID" },
  胚底费明细: { category: "胚底费表", idField: "胚底费ID" },
  珍珠费: { category: "珍珠费表", idField: "珍珠费ID", displayFields: pearlDisplayFields },
  珍珠费明细: { category: "珍珠费表", idField: "珍珠费ID", displayFields: pearlDisplayFields },
};


export const REFERENCE_TABLE_NAMES = [
  ...new Set(Object.values(REFERENCE_COMPONENTS).map((item) => item.category)),
];

export const STONE_TABLE = "石头表";
export const STONE_SHAPE_CATALOG_TABLE = "石头材质形状表";
export const STONE_SHAPE_CATALOG_ID_FIELD = "材质形状ID";
export const K_GOLD_PLAIN_CHAIN_TABLE = "上架款K金素链";
export const K_GOLD_PLAIN_CHAIN_ID_FIELD = "素链ID";
export const SUPPLIER_ROSTER_TABLE = "供应商花名册";
export const SUPPLIER_ROSTER_ID_FIELD = "序号";
export const SUPPLIER_ROSTER_CODE_FIELD = "供应商唯一编号";
export const SUPPLIER_ROSTER_NAME_FIELD = "供应商名称";
export const SUPPLIER_ROSTER_PURCHASER_FIELD = "采购员";
export const SUPPLIER_ROSTER_LEAD_TIME_FIELD = "货期";
export const PEARL_TABLE = "珍珠费表";
export const PEARL_UNIT_PRICE_STORAGE_KEY = "单价";
export const PEARL_UNIT_PRICE_DISPLAY_KEY = "整条单价";

export function isPearlUnitPriceField(name: string) {
  return name === PEARL_UNIT_PRICE_STORAGE_KEY || name === PEARL_UNIT_PRICE_DISPLAY_KEY;
}

export function isPearlUnitPriceReadOnly(category: string, name: string) {
  return category === PEARL_TABLE && isPearlUnitPriceField(name);
}
export const LOCAL_ONLY_REFERENCE_TABLES = [STONE_SHAPE_CATALOG_TABLE, K_GOLD_PLAIN_CHAIN_TABLE, EXCHANGE_RATE_CATEGORY, SUPPLIER_ROSTER_TABLE] as const;
export const NO_FEISHU_WRITEBACK_REFERENCE_TABLES = [PEARL_TABLE] as const;

export const DATA_WORKSPACE_TABLE_NAMES = [
  ...REFERENCE_TABLE_NAMES.filter((name) => name === STONE_TABLE),
  STONE_SHAPE_CATALOG_TABLE,
  K_GOLD_PLAIN_CHAIN_TABLE,
  SUPPLIER_ROSTER_TABLE,
  EXCHANGE_RATE_CATEGORY,
  ...REFERENCE_TABLE_NAMES.filter((name) => name !== STONE_TABLE),
];

export function referenceTableDisplayName(category: string): string {
  const trimmed = category.trim();
  if (!trimmed) return category;
  if (trimmed === SUPPLIER_ROSTER_TABLE) return "供应商名册";
  if (trimmed.endsWith("表") && trimmed.length > 1) return trimmed.slice(0, -1);
  return trimmed;
}

export function isLocalOnlyReferenceTable(category: string): boolean {
  return (LOCAL_ONLY_REFERENCE_TABLES as readonly string[]).includes(category);
}

export function writesReferenceToFeishu(category: string): boolean {
  return !isLocalOnlyReferenceTable(category)
    && !(NO_FEISHU_WRITEBACK_REFERENCE_TABLES as readonly string[]).includes(category);
}

export function isFeishuSyncedReferenceTable(category: string): boolean {
  return REFERENCE_TABLE_NAMES.includes(category);
}

export function referenceWorkspaceImageColumns(category: string): readonly string[] {
  if (category === "链条表") return ["实物图片"];
  if (category === K_GOLD_PLAIN_CHAIN_TABLE) return ["图样", "图片"];
  if (
    category === STONE_TABLE
    || category === STONE_SHAPE_CATALOG_TABLE
    || category === "珍珠费表"
    || category === "配件表"
  ) {
    return ["图片"];
  }
  return [];
}

export function referenceSelectFieldNames(category: string): readonly string[] {
  if (category === STONE_SHAPE_CATALOG_TABLE) return ["石头材质", "石头形状"];
  if (category === K_GOLD_PLAIN_CHAIN_TABLE) return ["材质", "颜色"];
  return [];
}

export function referencePersonFieldNames(category: string): readonly string[] {
  if (category === SUPPLIER_ROSTER_TABLE) return [SUPPLIER_ROSTER_PURCHASER_FIELD];
  return [];
}

export function keepReferenceWorkspaceImageColumn(category: string, name: string): boolean {
  if (name !== "图片") return true;
  return referenceWorkspaceImageColumns(category).includes("图片");
}

export function referenceIdFieldFor(category: string): string {
  if (category === EXCHANGE_RATE_CATEGORY) return EXCHANGE_RATE_MONTH_FIELD;
  if (category === STONE_SHAPE_CATALOG_TABLE) return STONE_SHAPE_CATALOG_ID_FIELD;
  if (category === K_GOLD_PLAIN_CHAIN_TABLE) return K_GOLD_PLAIN_CHAIN_ID_FIELD;
  if (category === SUPPLIER_ROSTER_TABLE) return SUPPLIER_ROSTER_ID_FIELD;
  return Object.values(REFERENCE_COMPONENTS).find((item) => item.category === category)?.idField
    ?? `${category.replace(/表$/, "")}ID`;
}

export function referenceDisplayCanonicalKey(field: ReferenceDisplayField): string {
  return field.keys.includes(field.label) ? field.label : field.keys[0] ?? field.label;
}

export function referenceStorageKey(field: ReferenceDisplayField): string {
  return field.keys[0] ?? field.label;
}

export function referenceStorageColumnFor(category: string, name: string): string | null {
  for (const field of referenceDisplayFieldsForTable(category)) {
    if (field.label === name || field.keys.includes(name)) return referenceStorageKey(field);
  }
  return null;
}

export function referenceDisplayFieldsForTable(category: string): readonly ReferenceDisplayField[] {
  if (category === "石位链工费表") return [referenceNoteDisplayField];
  if (category === PEARL_TABLE) return [...pearlDisplayFields, referenceNoteDisplayField];
  if (category === EXCHANGE_RATE_CATEGORY) return EXCHANGE_RATE_COLUMNS.map((label) => ({ label, keys: [label] }));
  if (category === STONE_SHAPE_CATALOG_TABLE) {
    return [
      { label: "石头材质", keys: ["石头材质"] },
      { label: "石头形状", keys: ["石头形状"] },
      { label: "图片", keys: ["图片"] },
    ];
  }
  if (category === SUPPLIER_ROSTER_TABLE) {
    return [
      { label: SUPPLIER_ROSTER_CODE_FIELD, keys: [SUPPLIER_ROSTER_CODE_FIELD] },
      { label: SUPPLIER_ROSTER_NAME_FIELD, keys: [SUPPLIER_ROSTER_NAME_FIELD] },
      { label: SUPPLIER_ROSTER_PURCHASER_FIELD, keys: [SUPPLIER_ROSTER_PURCHASER_FIELD] },
      { label: SUPPLIER_ROSTER_LEAD_TIME_FIELD, keys: [SUPPLIER_ROSTER_LEAD_TIME_FIELD] },
    ];
  }
  if (category === K_GOLD_PLAIN_CHAIN_TABLE) {
    return [
      { label: "SKU", keys: ["SKU"] },
      { label: "款式图", keys: ["图样"] },
      { label: "确认工费", keys: ["确认工费"] },
      { label: "电镀费", keys: ["电镀费"] },
      { label: "预估金重", keys: ["预估金重"] },
      { label: "损耗", keys: ["损耗"] },
      { label: "补口费/克", keys: ["补口费/克"] },
      { label: "计算金重", keys: ["计算金重"] },
      { label: "折足重", keys: ["折足重"] },
      { label: "总工费", keys: ["总工费"] },
      { label: "基础工费", keys: ["基础工费"] },
      { label: "补口费", keys: ["补口费"] },
      { label: "实物图", keys: ["图片"] },
      { label: "材质", keys: ["材质"] },
      { label: "颜色", keys: ["颜色"] },
      { label: "详情", keys: ["详情"] },
    ];
  }
  if (category === "链条表") {
    const seen = new Set<string>();
    const fields: ReferenceDisplayField[] = [];
    for (const group of Object.values(chainDisplayFieldsByMaterial)) {
      for (const field of group) {
        if (seen.has(field.label)) continue;
        seen.add(field.label);
        fields.push(field);
      }
    }
    return fields;
  }
  return Object.values(REFERENCE_COMPONENTS).find((item) => item.category === category)?.displayFields ?? [];
}

export function referenceColumnDisplayLabel(category: string, name: string): string {
  return referenceDisplayFieldsForTable(category)
    .find((field) => field.label === name || field.keys.includes(name))?.label ?? name;
}

export function referenceTableCanonicalColumnKeys(category: string): string[] {
  return [...new Set(referenceDisplayFieldsForTable(category).map(referenceDisplayCanonicalKey))];
}

export function canonicalReferenceColumnFor(category: string, name: string): string | null {
  for (const field of referenceDisplayFieldsForTable(category)) {
    if (field.label === name || field.keys.includes(name)) return referenceDisplayCanonicalKey(field);
  }
  return null;
}

export function isReferenceDisplayAliasKey(category: string, name: string): boolean {
  const canonical = canonicalReferenceColumnFor(category, name);
  return Boolean(canonical && canonical !== name);
}

export function referenceTableColumnKeys(category: string): string[] {
  return [...new Set(referenceDisplayFieldsForTable(category).flatMap((field) => [...field.keys]))];
}

export function isKnownReferenceTable(category: string): boolean {
  return DATA_WORKSPACE_TABLE_NAMES.includes(category);
}

export function referenceDisplayFieldsFor(
  key: string,
  material?: string | null,
): readonly ReferenceDisplayField[] | undefined {
  if (key === K_GOLD_PLAIN_CHAIN_TABLE) return referenceDisplayFieldsForTable(key);
  if (key !== "链条明细" && key !== "链条费")
    return REFERENCE_COMPONENTS[key]?.displayFields;
  const value = normalizeStoredMaterial(material);
  if (!value) return undefined;
  if (value === "铜") return chainDisplayFieldsByMaterial.铜;
  if (value === "金" || /^(9K|10K|14K|18K|24K|PT950|PT900)$/.test(value ?? ""))
    return chainDisplayFieldsByMaterial.金;
  return chainDisplayFieldsByMaterial.银;
}

export function referenceColumnOrderFor(
  key: string,
  material?: string | null,
): readonly string[] | undefined {
  if (key !== "链条明细" && key !== "链条费") return undefined;
  const value = normalizeStoredMaterial(material);
  if (!value) return undefined;
  if (value === "铜") return chainColumnOrderByMaterial.铜;
  if (value === "金" || /^(9K|10K|14K|18K|24K|PT950|PT900)$/.test(value))
    return chainColumnOrderByMaterial.金;
  return chainColumnOrderByMaterial.银;
}
