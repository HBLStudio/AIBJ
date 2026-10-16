import assert from "node:assert/strict";
import test from "node:test";
import {
  calculateKGoldPlainChainCost,
  getKGoldPlainChainFineness,
  isKGoldPlainChainCatalogQuote,
  isPlainChainStyle,
  kGoldPlainChainQuoteFields,
  keepLocalKGoldPlainChainFields,
  normalizeKGoldPlainChainSku,
  parseKGoldPlainChainSnapshot,
  snapshotKGoldPlainChainMatch,
} from "./k-gold-plain-chain.js";

test("matches only 素链-项链 and 素链-手链", () => {
  assert.equal(isPlainChainStyle("素链-项链"), true);
  assert.equal(isPlainChainStyle("素链-手链"), true);
  assert.equal(isPlainChainStyle(" 素链-项链 "), true);
  assert.equal(isPlainChainStyle("套链（链条+吊坠）"), false);
  assert.equal(isPlainChainStyle("石位链-项链"), false);
});

test("normalizes SKU for case-insensitive matching", () => {
  assert.equal(normalizeKGoldPlainChainSku(" FC01-G-0.7-16 "), "fc01-g-0.7-16");
  assert.equal(normalizeKGoldPlainChainSku(1201), "1201");
  assert.equal(normalizeKGoldPlainChainSku("  "), "");
});

test("parses a frozen catalog snapshot and treats empty 电镀费/损耗 as 0/1", () => {
  const snapshot = parseKGoldPlainChainSnapshot({
    businessId: "KGSL-0001",
    sku: "FC01-G-0.7-16",
    确认工费: "30",
    预估金重: 0.5,
    "补口费/克": "5.4",
  });
  assert.deepEqual(snapshot, {
    businessId: "KGSL-0001",
    sku: "FC01-G-0.7-16",
    确认工费: 30,
    电镀费: 0,
    预估金重: 0.5,
    损耗: 1,
    补口费每克: 5.4,
  });
});

test("snapshots a reference row and ignores later duplicate SKUs by caller order", () => {
  const match = snapshotKGoldPlainChainMatch({
    business_id: "KGSL-0001",
    payload: {
      fields: {
        SKU: "FC01-G-0.7-16",
        确认工费: 30,
        电镀费: "",
        预估金重: 0.5,
        损耗: 1.03,
        "补口费/克": 5.4,
      },
    },
  });
  assert.equal(match?.businessId, "KGSL-0001");
  assert.equal(match?.损耗, 1.03);
  assert.equal(match?.电镀费, 0);
});

test("builds quote fields that skip AI and seed 倒模重量 from 预估金重", () => {
  const fields = kGoldPlainChainQuoteFields({
    businessId: "KGSL-0001",
    sku: "FC01-G-0.7-16",
    确认工费: 30,
    电镀费: 0,
    预估金重: 0.5,
    损耗: 1.03,
    补口费每克: 5.4,
  });
  assert.equal(fields.触发识别, false);
  assert.equal(fields.跳过确认工费, true);
  assert.equal(fields.倒模重量, "0.5");
  assert.equal(fields.半成品重量, "");
  assert.equal(JSON.parse(String(fields.识别结果)).倒模重量, "0.5");
  assert.equal(JSON.parse(String(fields.识别结果)).品质要求, "高品质");
  assert.equal(isKGoldPlainChainCatalogQuote(fields), true);
  assert.equal(isKGoldPlainChainCatalogQuote({ 款式: "素链-项链", SKU: "FC01-G-0.7-16" }), false);
});

test("uses catalog-only 9K/10K fineness and leaves other gold materials to the regular rule", () => {
  assert.equal(getKGoldPlainChainFineness("9K"), 0.39);
  assert.equal(getKGoldPlainChainFineness("10K"), 0.43);
  assert.equal(getKGoldPlainChainFineness("14K"), 0.59);
  assert.equal(getKGoldPlainChainFineness("18K"), 0.755);
  assert.equal(getKGoldPlainChainFineness("24K"), null);
  assert.equal(getKGoldPlainChainFineness("PT950"), null);
});

test("calculates 金值 from current 倒模重量 and labor from snapshot 预估金重", () => {
  const snapshot = {
    businessId: "KGSL-0001",
    sku: "FC01-G-0.7-16",
    确认工费: 30,
    电镀费: 0,
    预估金重: 0.5,
    损耗: 1.03,
    补口费每克: 5.4,
  };
  const result = calculateKGoldPlainChainCost({
    castingWeight: 0.5,
    goldPrice: 800,
    fineness: 0.755,
    snapshot,
  });
  assert.equal(result.金值, 311.06);
  assert.equal(result.基础工费, 19);
  assert.equal(result.补口费, 0.82);
  assert.equal(result.工费合计, 19.82);
  assert.equal(result.subtotal, 330.88);
  const edited = calculateKGoldPlainChainCost({
    castingWeight: 0.8,
    goldPrice: 800,
    fineness: 0.755,
    snapshot,
  });
  assert.equal(edited.金值, 497.7);
  assert.equal(edited.基础工费, 19);
  assert.equal(edited.补口费, 0.82);
});

test("keeps local catalog fields and forces 触发识别 off on inbound", () => {
  const previous = kGoldPlainChainQuoteFields({
    businessId: "KGSL-0001",
    sku: "FC01-G-0.7-16",
    确认工费: 30,
    电镀费: 0,
    预估金重: 0.5,
    损耗: 1.03,
    补口费每克: 5.4,
  });
  const incoming: Record<string, unknown> = {
    材质: "18K",
    款式: "素链-项链",
    触发识别: true,
    识别状态: "识别中",
    半成品重量: "0.67",
  };
  keepLocalKGoldPlainChainFields(incoming, previous);
  assert.equal(incoming.触发识别, false);
  assert.equal(incoming.跳过确认工费, true);
  assert.deepEqual(incoming.上架款K金素链, previous.上架款K金素链);
  assert.equal(incoming.倒模重量, "0.5");
  assert.equal(incoming.半成品重量, "");
  assert.equal(incoming.识别状态, undefined);
});
