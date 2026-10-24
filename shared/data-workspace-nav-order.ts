import { DATA_WORKSPACE_TABLE_NAMES } from "./reference-config.js";
import { EXCHANGE_RATE_CATEGORY } from './exchange-rate-workspace.js';

export const DATA_WORKSPACE_NAV_ORDER_INVALID = "data_workspace_nav_order_invalid";
const NAV_ORDER_MAX = 50;
export const DATA_WORKSPACE_NAV_GROUPS = ["基础数据组", "其他组"] as const;

export function groupDataWorkspaceTables<T extends { category: string }>(tables: T[]) {
  return DATA_WORKSPACE_NAV_GROUPS.map((name) => ({
    name,
    tables: tables.filter((table) => dataWorkspaceNavGroup(table.category) === name),
  }));
}

export function dataWorkspaceNavGroup(category: string) {
  return category === "供应商花名册" || category === EXCHANGE_RATE_CATEGORY ? "其他组" : "基础数据组";
}

export function mergeDataWorkspaceNavOrder(saved: unknown): string[] {
  const known = DATA_WORKSPACE_TABLE_NAMES as readonly string[];
  const knownSet = new Set(known);
  const seen = new Set<string>();
  const ordered: string[] = [];
  if (Array.isArray(saved)) {
    for (const item of saved) {
      if (typeof item !== "string" || !knownSet.has(item) || seen.has(item)) continue;
      seen.add(item);
      ordered.push(item);
    }
  }
  for (const name of known) {
    if (seen.has(name)) continue;
    ordered.push(name);
  }
  return ordered;
}

export function parseDataWorkspaceNavOrderBody(body: unknown):
  | { ok: true; categories: string[] }
  | { ok: false; error: typeof DATA_WORKSPACE_NAV_ORDER_INVALID } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: DATA_WORKSPACE_NAV_ORDER_INVALID };
  }
  const raw = (body as { categories?: unknown }).categories;
  if (!Array.isArray(raw) || raw.length > NAV_ORDER_MAX) {
    return { ok: false, error: DATA_WORKSPACE_NAV_ORDER_INVALID };
  }
  const known = new Set<string>(DATA_WORKSPACE_TABLE_NAMES);
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string" || !known.has(item) || seen.has(item)) {
      return { ok: false, error: DATA_WORKSPACE_NAV_ORDER_INVALID };
    }
    seen.add(item);
  }
  return { ok: true, categories: mergeDataWorkspaceNavOrder(raw) };
}

export function reorderDataWorkspaceNav(
  categories: string[],
  source: string,
  target: string,
  after: boolean,
): string[] {
  if (source === target) return categories;
  const next = categories.filter((id) => id !== source);
  const targetIndex = next.indexOf(target);
  if (targetIndex < 0) return categories;
  next.splice(targetIndex + (after ? 1 : 0), 0, source);
  return mergeDataWorkspaceNavOrder(next);
}

export function applyDataWorkspaceNavOrder<T extends { category: string }>(
  tables: T[],
  saved: unknown,
): T[] {
  const order = mergeDataWorkspaceNavOrder(saved);
  const byCategory = new Map(tables.map((item) => [item.category, item]));
  const used = new Set<string>();
  const ordered: T[] = [];
  for (const name of order) {
    const item = byCategory.get(name);
    if (!item || used.has(name)) continue;
    used.add(name);
    ordered.push(item);
  }
  for (const item of tables) {
    if (used.has(item.category)) continue;
    used.add(item.category);
    ordered.push(item);
  }
  return ordered;
}
