import assert from "node:assert/strict";
import test from "node:test";
import {
  applyDataWorkspaceDuplicateMarks,
  DATA_WORKSPACE_DUPLICATE_COLUMN,
  DATA_WORKSPACE_DUPLICATE_MARK,
  dataWorkspaceDuplicateEligibleColumns,
  parseDuplicateKeyFields,
  sanitizeDataWorkspaceDuplicateKeyFields,
  withDataWorkspaceDuplicateColumn,
} from "./data-workspace-duplicate.js";

test("eligible duplicate key columns skip images, formulas, internal and the mark column", () => {
  assert.deepEqual(
    dataWorkspaceDuplicateEligibleColumns([
      "石头ID",
      DATA_WORKSPACE_DUPLICATE_COLUMN,
      "石头材质",
      "图片",
      "实物图片",
      "SourceID",
      "汇总",
      "石头规格",
      "创建人",
    ]),
    ["石头ID", "石头材质", "石头规格", "创建人"],
  );
});

test("duplicate column is inserted after the business id", () => {
  assert.deepEqual(
    withDataWorkspaceDuplicateColumn("石头表", ["石头ID", "石头材质", "石头规格"]),
    ["石头ID", DATA_WORKSPACE_DUPLICATE_COLUMN, "石头材质", "石头规格"],
  );
  assert.deepEqual(
    withDataWorkspaceDuplicateColumn("珍珠费表", ["商品名", "整条单价"]),
    [DATA_WORKSPACE_DUPLICATE_COLUMN, "商品名", "整条单价"],
  );
});

test("sanitizes duplicate key fields and keeps selection order", () => {
  assert.deepEqual(
    sanitizeDataWorkspaceDuplicateKeyFields([" 石头材质 ", "石头规格", "石头材质", "图片", DATA_WORKSPACE_DUPLICATE_COLUMN], [
      "石头ID",
      "石头材质",
      "石头规格",
      "图片",
    ]),
    ["石头材质", "石头规格"],
  );
  assert.deepEqual(sanitizeDataWorkspaceDuplicateKeyFields(["石头颜色'; drop"], ["石头颜色"]), []);
  assert.equal(parseDuplicateKeyFields(undefined)?.length, 0);
  assert.deepEqual(parseDuplicateKeyFields('["石头材质","石头规格"]'), ["石头材质", "石头规格"]);
  assert.equal(parseDuplicateKeyFields("{"), null);
  assert.equal(parseDuplicateKeyFields('["石头材质",1]'), null);
});

test("applies duplicate marks onto loaded rows without rewriting unchanged rows", () => {
  const first: { id: string; values: Record<string, string> } = { id: "a", values: { 商品名: "同名" } };
  const second: { id: string; values: Record<string, string> } = { id: "b", values: { 商品名: "同名", [DATA_WORKSPACE_DUPLICATE_COLUMN]: DATA_WORKSPACE_DUPLICATE_MARK } };
  const patched = applyDataWorkspaceDuplicateMarks([first, second], ["a"]);
  assert.equal(patched[0]?.values[DATA_WORKSPACE_DUPLICATE_COLUMN], DATA_WORKSPACE_DUPLICATE_MARK);
  assert.equal(patched[1]?.values[DATA_WORKSPACE_DUPLICATE_COLUMN], "");
  assert.notEqual(patched[0], first);
  assert.notEqual(patched[1], second);
});
