import { roundDecimal } from "./decimal.js";
import { isZirconStoneRow, quoteRowAmount, type QuoteCalculation, type QuoteCalculationRow } from "./quote-calculation.js";

export const LABOR_FEE_TOTAL_ITEM_KEYS = [
  { key: "倒模费", label: "倒模费" },
  { key: "石头成本", label: "石头成本" },
  { key: "执抛费", label: "执抛费" },
  { key: "焊接费", label: "焊接费" },
  { key: "电镀费", label: "电镀费" },
  { key: "其他费", label: "其他费" },
  { key: "胚底费", label: "胚底费" },
  { key: "半成品工费", label: "半成品工费" },
  { key: "镶工费", label: "镶工费" },
  { key: "利润", label: "利润" },
  { key: "石位链工费", label: "石位链工费" },
] as const;

export type LaborFeeTotalItem = {
  key: (typeof LABOR_FEE_TOTAL_ITEM_KEYS)[number]["key"];
  label: string;
  amount: number;
};

function zirconStoneCost(rows: QuoteCalculationRow[]) {
  return roundDecimal(rows
    .filter((row) => row.groupKey === "石头明细" && isZirconStoneRow(row))
    .reduce((total, row) => total + quoteRowAmount(row), 0));
}

function itemAmount(
  key: LaborFeeTotalItem["key"],
  calculation: QuoteCalculation | null,
  zirconCost: number,
) {
  if (!calculation) return 0;
  if (key === "石头成本") return zirconCost;
  if (key === "电镀费") return roundDecimal(calculation.totals.电镀费合计);
  return roundDecimal(Number(calculation.breakdown[key] ?? 0));
}

export function laborFeeTotalItems(calculation: QuoteCalculation | null): LaborFeeTotalItem[] {
  const zirconCost = calculation ? zirconStoneCost(calculation.inputs.rows) : 0;
  return LABOR_FEE_TOTAL_ITEM_KEYS.map((item) => ({
    key: item.key,
    label: item.label,
    amount: itemAmount(item.key, calculation, zirconCost),
  }));
}

export function laborFeeTotalAmount(calculation: QuoteCalculation | null) {
  return roundDecimal(laborFeeTotalItems(calculation).reduce((total, item) => total + item.amount, 0));
}
