import assert from "node:assert/strict";
import test from "node:test";
import {
  diffReferenceChangeFields,
  isReferenceChangeAction,
  referenceChangeActionLabel,
  referenceChangeActorNote,
  referenceChangeFieldText,
  referenceChangeImageText,
  shouldSkipReferenceChangeField,
} from "./reference-change-log.js";

test("labels reference change actions and simulated roles", () => {
  assert.equal(isReferenceChangeAction("reference.update"), true);
  assert.equal(isReferenceChangeAction("quote.create"), false);
  assert.equal(referenceChangeActionLabel("reference.create"), "新增");
  assert.equal(referenceChangeActionLabel("reference.images.update"), "更新图片");
  assert.equal(referenceChangeActionLabel("other"), "修改");
  assert.equal(referenceChangeActorNote("quoter"), "模拟报价员");
  assert.equal(referenceChangeActorNote("super_admin"), "模拟超级管理员");
  assert.equal(referenceChangeActorNote(null), null);
  assert.equal(referenceChangeActorNote("  "), null);
});

test("skips formula, audit and internal fields in change diffs", () => {
  assert.equal(shouldSkipReferenceChangeField("汇总"), true);
  assert.equal(shouldSkipReferenceChangeField("创建人"), true);
  assert.equal(shouldSkipReferenceChangeField("最后修改时间"), true);
  assert.equal(shouldSkipReferenceChangeField("SourceID"), true);
  assert.equal(shouldSkipReferenceChangeField("重复判断"), true);
  assert.equal(shouldSkipReferenceChangeField("本地版本"), true);
  assert.equal(shouldSkipReferenceChangeField("单价"), false);
  assert.equal(shouldSkipReferenceChangeField("图片"), false);
});

test("summarizes image fields without exposing tokens", () => {
  assert.equal(referenceChangeImageText([{ file_token: "tok-a" }, { asset_id: "asset-b" }]), "2张");
  assert.equal(referenceChangeImageText([]), "");
  assert.equal(referenceChangeFieldText("图片", [{ file_token: "tok-a" }]), "1张");
  assert.equal(referenceChangeFieldText("单位重量(g)", "0.0700"), "0.070");
});

test("diffs create, update, image and delete payloads", () => {
  assert.deepEqual(
    diffReferenceChangeFields("reference.create", {}, {
      fields: { 配件ID: "PJ-1", 单价: "1.2", 汇总: "忽略", 图片: [{ file_token: "tok-1" }] },
    }),
    [
      { field: "配件ID", before: "", after: "PJ-1" },
      { field: "单价", before: "", after: "1.2" },
      { field: "图片", before: "", after: "1张" },
    ],
  );

  assert.deepEqual(
    diffReferenceChangeFields(
      "reference.update",
      { fields: { 单价: "1.2", 颜色: "黄色常备", 图片: [{ file_token: "tok-1" }] } },
      { fields: { 单价: "1.95", 颜色: "黄色常备", 图片: [{ file_token: "tok-1" }] } },
    ),
    [{ field: "单价", before: "1.2", after: "1.95" }],
  );

  assert.deepEqual(
    diffReferenceChangeFields(
      "reference.images.update",
      { fields: { 图片: [{ file_token: "tok-1" }] } },
      { fields: { 图片: [{ file_token: "tok-2" }, { asset_id: "asset-3" }] } },
    ),
    [{ field: "图片", before: "1张", after: "2张" }],
  );

  assert.deepEqual(
    diffReferenceChangeFields("reference.delete", { fields: { 单价: "1.2" } }, { deleted: true }),
    [],
  );
});
