import { parseRecognitionResult } from "./recognition.js";

const STORED_NUMERIC = /^\d+(?:\.\d+)?$/;
const RECOGNIZED_INTEGER = /^(\d{1,12})(?:\s*(?:pcs|PCS|对|套|件|个|只|条))?$/i;

function recognizedInteger(value: unknown): string {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && Number.isSafeInteger(value)) {
    return String(value);
  }
  const text = String(value ?? "").trim();
  const match = text.match(RECOGNIZED_INTEGER);
  return match?.[1] ?? "";
}

export function recognizedQuoteQuantity(recognition: unknown): string {
  const data = recognition && typeof recognition === "object" && !Array.isArray(recognition)
    ? recognition as Record<string, unknown>
    : parseRecognitionResult(recognition);
  if (!data) return "";
  return recognizedInteger(data.报价数量);
}

export function quoteQuantityFromSources(input: {
  stored?: unknown;
  recognition?: unknown;
}): string {
  const stored = String(input.stored ?? "").trim();
  if (STORED_NUMERIC.test(stored)) return stored;
  return recognizedQuoteQuantity(input.recognition);
}

export function applyRecognizedQuoteQuantity(fields: Record<string, unknown>): boolean {
  if (String(fields.报价数量 ?? "").trim()) return false;
  const filled = recognizedQuoteQuantity(fields.识别结果);
  if (!filled) return false;
  fields.报价数量 = filled;
  return true;
}
