import assert from "node:assert/strict";
import test from "node:test";
import {
  applyRecognizedQuoteQuantity,
  quoteQuantityFromSources,
  recognizedQuoteQuantity,
} from "./quote-quantity.js";

test("reads 报价数量 from recognition as an integer, keeping pair units unmultiplied", () => {
  assert.equal(recognizedQuoteQuantity({ 报价数量: 100 }), "100");
  assert.equal(recognizedQuoteQuantity({ 报价数量: "100对" }), "100");
  assert.equal(recognizedQuoteQuantity({ 报价数量: "50pcs" }), "50");
  assert.equal(recognizedQuoteQuantity({ 报价数量: "30 件" }), "30");
  assert.equal(recognizedQuoteQuantity(JSON.stringify({ 报价数量: "200" })), "200");
  assert.equal(recognizedQuoteQuantity({ 报价数量: "100.5" }), "");
  assert.equal(recognizedQuoteQuantity({ 规格: "内径：16.5mm" }), "");
  assert.equal(recognizedQuoteQuantity(null), "");
});

test("does not read 报价数量 from 产品描述", () => {
  assert.equal(quoteQuantityFromSources({
    stored: "",
    recognition: { 规格: "链长：45cm" },
  }), "");
  const fields: Record<string, unknown> = {
    产品描述: "数量：100对\n订量：50",
    识别结果: JSON.stringify({ 规格: "链长：45cm" }),
  };
  assert.equal(applyRecognizedQuoteQuantity(fields), false);
  assert.equal(fields.报价数量, undefined);
});

test("prefers stored 报价数量 over recognition", () => {
  assert.equal(quoteQuantityFromSources({
    stored: "8",
    recognition: { 报价数量: "100对" },
  }), "8");
  assert.equal(quoteQuantityFromSources({
    stored: "",
    recognition: { 报价数量: "100对" },
  }), "100");
});

test("fills empty 报价数量 from recognition and never overwrites", () => {
  const fromRecognition: Record<string, unknown> = {
    识别结果: JSON.stringify({ 报价数量: "100对" }),
    产品描述: "数量：50对",
  };
  assert.equal(applyRecognizedQuoteQuantity(fromRecognition), true);
  assert.equal(fromRecognition.报价数量, "100");

  const kept: Record<string, unknown> = {
    报价数量: "2",
    识别结果: JSON.stringify({ 报价数量: "100" }),
    产品描述: "数量：50对",
  };
  assert.equal(applyRecognizedQuoteQuantity(kept), false);
  assert.equal(kept.报价数量, "2");
});
