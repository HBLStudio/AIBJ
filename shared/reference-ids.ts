import { referenceIdFieldFor, SUPPLIER_ROSTER_TABLE } from "./reference-config.js";
import { EXCHANGE_RATE_CATEGORY, EXCHANGE_RATE_MONTH_FIELD } from './exchange-rate-workspace.js';
import { businessIdFromReferenceFields, scalarReferenceValue } from "./reference-data-fields.js";

type IdRule = { prefix: string; width: number; withMaterial?: boolean; requiredFields?: readonly string[] };

const REFERENCE_ID_RULES: Record<string, IdRule> = {
  石头表: { prefix: "ST", width: 5 },
  石头材质形状表: { prefix: "XZ", width: 4, requiredFields: ["石头材质", "石头形状"] },
  上架款K金素链: { prefix: "KGSL", width: 4 },
  供应商花名册: { prefix: "", width: 3, requiredFields: ["供应商名称", "采购员"] },
  链条表: { prefix: "LT", width: 4, withMaterial: true },
  配件表: { prefix: "PJ", width: 4, withMaterial: true },
  链条电镀费表: { prefix: "LTDDF", width: 4 },
  倒模电镀费表: { prefix: "DMDDF", width: 4 },
  焊接费表: { prefix: "HJF", width: 4 },
  利润表: { prefix: "LR", width: 4 },
  其他费表: { prefix: "QTF", width: 4 },
  石位链工费表: { prefix: "SWLGF", width: 4 },
  镶工费表: { prefix: "XGF", width: 4 },
  版费表: { prefix: "BF", width: 4 },
  执抛费表: { prefix: "ZPF", width: 4 },
  胚底费表: { prefix: "PDF", width: 4 },
  珍珠费表: { prefix: "ZZF", width: 4 },
};

export function padReferenceAutoNumber(value: number, width: number) {
  return String(Math.max(0, Math.floor(value))).padStart(width, "0");
}

export function referenceIdRuleFor(category: string): IdRule {
  return REFERENCE_ID_RULES[category] ?? { prefix: category.replace(/表$/, ""), width: 4 };
}

export function referenceCreateRequiredFields(category: string): readonly string[] {
  if (category === EXCHANGE_RATE_CATEGORY) return [EXCHANGE_RATE_MONTH_FIELD];
  const rule = referenceIdRuleFor(category);
  if (rule.withMaterial) return ["金属材质"];
  return rule.requiredFields ?? [];
}

export function formatReferenceBusinessId(
  category: string,
  autoNumber: number,
  fields: Record<string, unknown> = {},
) {
  const rule = referenceIdRuleFor(category);
  if (category === SUPPLIER_ROSTER_TABLE) return String(Math.max(1, Math.floor(autoNumber)));
  const serial = padReferenceAutoNumber(autoNumber, rule.width);
  if (rule.withMaterial) {
    const material = scalarReferenceValue(fields["金属材质"]);
    return `${rule.prefix}-${material}-${serial}`;
  }
  return `${rule.prefix}-${serial}`;
}

export function serialFromReferenceValue(value: unknown) {
  const text = scalarReferenceValue(value);
  if (!text) return 0;
  if (/^\d+$/.test(text)) {
    const parsed = Number.parseInt(text, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const match = text.match(/(\d+)$/);
  if (!match) return 0;
  const parsed = Number.parseInt(match[1]!, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function nextReferenceAutoNumber(values: Iterable<unknown>) {
  let max = 0;
  for (const value of values) {
    const parsed = serialFromReferenceValue(value);
    if (parsed > max) max = parsed;
  }
  return max + 1;
}

export function assignSystemBusinessId(category: string, fields: Record<string, unknown>) {
  const existing = businessIdFromReferenceFields(category, fields);
  if (existing) return { businessId: existing, fields, assigned: false as const };
  const autoNumber = serialFromReferenceValue(fields["自动编号"]);
  if (!autoNumber) return { businessId: "", fields, assigned: false as const };
  if (referenceIdRuleFor(category).withMaterial && !scalarReferenceValue(fields["金属材质"])) {
    return { businessId: "", fields, assigned: false as const };
  }
  const businessId = formatReferenceBusinessId(category, autoNumber, fields);
  return {
    businessId,
    fields: { ...fields, [referenceIdFieldFor(category)]: businessId },
    assigned: true as const,
  };
}
