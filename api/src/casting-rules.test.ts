import assert from "node:assert/strict";
import test from "node:test";
import { hasCastingFee, hasCastingWeight } from "../../shared/casting-rules.js";

test("requires casting weight for gold and eligible non-gold materials", () => {
  for (const material of ["9K", "10K", "14K", "18K", "24K", "PT950", "PT900", "金"])
    assert.equal(hasCastingWeight(material, "戒指"), true, material);
  assert.equal(hasCastingWeight("10K", "素链-项链"), true);
  assert.equal(hasCastingWeight("不锈钢", "戒指"), false);
  for (const style of ["素链-手链", "素链-项链"])
    assert.equal(hasCastingWeight("S925", style), false, style);
  assert.equal(hasCastingWeight("S925", "戒指"), true);
  assert.equal(hasCastingWeight("铜", "套链（链条+吊坠）"), true);
});

test("excludes gold from casting fees while retaining its casting weight", () => {
  assert.equal(hasCastingFee("10K", "套链（链条+吊坠）"), false);
  assert.equal(hasCastingFee("S925", "戒指"), true);
  assert.equal(hasCastingFee("不锈钢", "戒指"), false);
  assert.equal(hasCastingFee("S925", "素链-项链"), false);
  assert.equal(hasCastingFee("S925", "石位链-手链"), true);
  assert.equal(hasCastingFee("S925", "石位链-项链"), true);
  assert.equal(hasCastingFee("18K", "石位链-项链"), false);
});
