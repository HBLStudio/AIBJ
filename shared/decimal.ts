export const DECIMAL_PLACES = 2;
export const UNIT_WEIGHT_DECIMALS = 3;

export function parseDecimal(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value == null) return null;
  const text = String(value).replace(/¥/g, "").replace(/,/g, "").trim();
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : null;
}

export function roundDecimal(value: number, places = DECIMAL_PLACES): number {
  if (!Number.isFinite(value)) return 0;
  const sign = value < 0 ? -1 : 1;
  return sign * Number(`${Math.round(Number(`${Math.abs(value)}e${places}`))}e-${places}`);
}

/** Round to two decimal places and drop trailing zeros (`50`, `3.85`). */
export function formatDecimal(value: number, places = DECIMAL_PLACES): string {
  if (!Number.isFinite(value)) return "";
  return String(roundDecimal(value, places));
}

export function formatDecimalText(value: unknown, places = DECIMAL_PLACES): string {
  const parsed = parseDecimal(value);
  return parsed == null ? "" : formatDecimal(parsed, places);
}

/** Always keep two fraction digits (`0.00`, `105.21`). */
export function formatMoneyNumber(value: number, places = DECIMAL_PLACES): string {
  if (!Number.isFinite(value)) return (0).toFixed(places);
  return roundDecimal(value, places).toFixed(places);
}

/** Always keep three fraction digits (`0.020`, `7.690`). */
export function formatUnitWeight(value: number): string {
  if (!Number.isFinite(value)) return "";
  return roundDecimal(value, UNIT_WEIGHT_DECIMALS).toFixed(UNIT_WEIGHT_DECIMALS);
}

export function formatUnitWeightText(value: unknown): string {
  const parsed = parseDecimal(value);
  return parsed == null ? "" : formatUnitWeight(parsed);
}
