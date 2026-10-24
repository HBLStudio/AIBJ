import assert from "node:assert/strict";
import test from "node:test";
import { costItemsFromRequiredRecognitionFields, isDetailGroupAllowed, requiredRecognitionFields } from "../../shared/detail-rules.js";

test("allows polishing fee for non-stainless combinations configured by Base", () => {
  for (const material of ["S925", "铜", "合金"]) {
    assert.equal(isDetailGroupAllowed("套链（链条+吊坠）", material, "执抛费"), true);
    assert.equal(isDetailGroupAllowed("素链-项链", material, "执抛费"), true);
  }
});

test("does not add polishing fee to gold combinations", () => {
  assert.equal(isDetailGroupAllowed("套链（链条+吊坠）", "18K", "执抛费"), false);
  assert.equal(isDetailGroupAllowed("石位链-项链", "18K", "执抛费"), false);
});

test("keeps PT900 detail groups aligned with PT950", () => {
  assert.deepEqual(
    requiredRecognitionFields("套链（链条+吊坠）", "PT900"),
    requiredRecognitionFields("套链（链条+吊坠）", "PT950"),
  );
  assert.equal(isDetailGroupAllowed("套链（链条+吊坠）", "PT900", "执抛费"), false);
  assert.equal(isDetailGroupAllowed("套链（链条+吊坠）", "PT900", "胚底费"), true);
});

test("maps fields required by Base rules to cost formula items", () => {
  const fields = requiredRecognitionFields("套链（链条+吊坠）", "S925");
  assert.equal(isDetailGroupAllowed("套链（链条+吊坠）", "S925", "胚底费"), false);
  const items = costItemsFromRequiredRecognitionFields(fields);
  assert.equal(items.has("半成品工费"), true);
  assert.equal(items.has("石头成本"), true);
  assert.equal(items.has("镶工费"), true);
  assert.equal(items.has("执抛费"), true);
  assert.equal(items.has("珍珠费"), false);
  assert.equal(items.has("胚底费"), false);
  const goldItems = costItemsFromRequiredRecognitionFields(fields, true);
  assert.equal(goldItems.has("链条"), true);
  assert.equal(goldItems.has("配件"), true);
  assert.equal(goldItems.has("半成品工费"), false);
});

test("keeps copper and alloy fields aligned with S925 without metal value items", () => {
  const s925 = requiredRecognitionFields("套链（链条+吊坠）", "S925");
  assert.deepEqual(requiredRecognitionFields("套链（链条+吊坠）", "铜"), s925);
  assert.deepEqual(requiredRecognitionFields("套链（链条+吊坠）", "合金"), s925);
  assert.equal(costItemsFromRequiredRecognitionFields(s925).has("银值"), false);
  assert.equal(costItemsFromRequiredRecognitionFields(s925).has("金值"), false);
});

test("uses only stainless steel recognition-backed cost fields", () => {
  const fields = requiredRecognitionFields("套链（链条+吊坠）", "不锈钢");
  assert.deepEqual(fields, ["链条明细", "配件明细", "石头明细", "其他费", "版费"]);
  const items = costItemsFromRequiredRecognitionFields(fields);
  assert.equal(items.has("石头成本"), true);
  assert.equal(items.has("焊接费"), false);
  assert.equal(items.has("其他费"), true);
  assert.equal(items.has("半成品工费"), true);
  assert.equal(items.has("执抛费"), false);
  assert.equal(items.has("链条电镀费"), false);
  assert.equal(items.has("倒模电镀费"), false);
  assert.equal(items.has("利润"), false);
});

test("stainless accessory style keeps other fees from Base recognition fields", () => {
  assert.deepEqual(requiredRecognitionFields("配件", "不锈钢"), ["链条明细", "配件明细", "石头明细", "其他费"]);
  assert.equal(isDetailGroupAllowed("配件", "不锈钢", "其他费"), true);
  assert.equal(isDetailGroupAllowed("配件", "不锈钢", "珍珠费"), true);
  assert.equal(isDetailGroupAllowed("配件", "不锈钢", "版费"), false);
  assert.equal(isDetailGroupAllowed("配件", "不锈钢", "配件明细"), true);
  const items = costItemsFromRequiredRecognitionFields(requiredRecognitionFields("配件", "不锈钢"));
  assert.equal(items.has("石头成本"), true);
  assert.equal(items.has("其他费"), true);
  assert.equal(items.has("半成品工费"), true);
});

test("does not display costs omitted by required recognition fields", () => {
  const items = costItemsFromRequiredRecognitionFields(requiredRecognitionFields("素链-项链", "18K"));
  assert.equal(items.has("半成品工费"), true);
  assert.equal(items.has("胚底费"), true);
  assert.equal(items.has("石头成本"), false);
  assert.equal(items.has("倒模电镀费"), false);
});

test("does not treat the unconfirmed drawing fee as the base fee", () => {
  const items = costItemsFromRequiredRecognitionFields(["画图费"]);
  assert.equal(items.has("版费"), false);
  assert.equal(items.has("画图费"), false);
  assert.equal(isDetailGroupAllowed("套链（链条+吊坠）", "18K", "画图费"), false);
});

test("stone-chain styles keep the same S925 fee groups as a necklace set plus stone-chain labor", () => {
  for (const style of ["石位链-手链", "石位链-项链"]) {
    assert.equal(isDetailGroupAllowed(style, "S925", "倒模电镀费"), true);
    assert.equal(isDetailGroupAllowed(style, "S925", "执抛费"), true);
    assert.equal(isDetailGroupAllowed(style, "S925", "焊接费"), true);
    assert.equal(isDetailGroupAllowed(style, "S925", "链条明细"), true);
    assert.equal(isDetailGroupAllowed(style, "S925", "配件明细"), true);
    assert.equal(isDetailGroupAllowed(style, "S925", "链条电镀费"), true);
    assert.equal(isDetailGroupAllowed(style, "S925", "利润"), true);
    assert.equal(isDetailGroupAllowed(style, "S925", "石位链工费"), true);
    assert.equal(isDetailGroupAllowed(style, "S925", "胚底费"), false);
    const items = costItemsFromRequiredRecognitionFields(requiredRecognitionFields(style, "S925"));
    assert.equal(items.has("半成品工费"), true);
    assert.equal(items.has("执抛费"), true);
    assert.equal(items.has("石位链工费"), true);
    assert.equal(items.has("胚底费"), false);
  }
});

test("all styles and materials allow chain and accessory details", () => {
  for (const style of ["耳圈", "耳钉", "耳夹", "戒指", "定制配件", "发夹"]) {
    assert.equal(isDetailGroupAllowed(style, "S925", "链条明细"), true);
    assert.equal(isDetailGroupAllowed(style, "S925", "配件明细"), true);
    assert.equal(isDetailGroupAllowed(style, "S925", "链条电镀费"), false);
    assert.equal(isDetailGroupAllowed(style, "18K", "链条明细"), true);
    assert.equal(isDetailGroupAllowed(style, "铜", "链条明细"), true);
    assert.equal(isDetailGroupAllowed(style, "不锈钢", "链条明细"), true);
    const items = costItemsFromRequiredRecognitionFields(requiredRecognitionFields(style, "S925"));
    assert.equal(items.has("半成品工费"), true);
    assert.equal(items.has("链条电镀费"), false);
    const goldItems = costItemsFromRequiredRecognitionFields(requiredRecognitionFields(style, "18K"), true);
    assert.equal(goldItems.has("链条"), true);
    assert.equal(goldItems.has("半成品工费"), false);
  }
  assert.equal(isDetailGroupAllowed("戒指", "S925", "链条明细"), true);
  assert.equal(isDetailGroupAllowed("耳夹", "S925", "链条明细"), true);
  assert.equal(isDetailGroupAllowed("耳夹", "S925", "配件明细"), true);
  assert.equal(isDetailGroupAllowed("耳夹", "不锈钢", "链条明细"), true);
  assert.equal(isDetailGroupAllowed("耳夹", "不锈钢", "配件明细"), true);
});
