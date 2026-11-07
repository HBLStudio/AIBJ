import { isPearlLengthUnit } from "../../shared/pearl-pricing";
import type { Column, DetailRow } from "./quote-detail-model";
import { family, isCtSwitchableStone, isStoneCtUnit, stoneType } from "./quote-detail-model";

export const DETAIL_INDEX_COLUMN_WIDTH = 48;
export const DETAIL_AUXILIARY_COLUMN_WIDTH = 240;
export const DETAIL_IMAGE_COLUMN_WIDTH = 128;
export const DETAIL_REPLACE_COLUMN_WIDTH = 88;
export const DETAIL_DELETE_COLUMN_WIDTH = 40;
const DETAIL_MEASURE_COLUMN_WIDTH = 120;

const DETAIL_COLUMN_WIDTHS: Record<string, number> = {
  stock: 84,
  unitWeight: 88,
  unitFee: 96,
  unit: 140,
  length: DETAIL_MEASURE_COLUMN_WIDTH,
  quantity: DETAIL_MEASURE_COLUMN_WIDTH,
  unitPrice: 96,
  stoneWeight: 96,
  loss: 88,
  subtotal: 144,
  note: 144,
};

export function detailColumnWidth(column: Column) {
  return DETAIL_COLUMN_WIDTHS[column.key] ?? 104;
}

export function detailGroupTableMinWidth({
  showAuxiliary,
  hasImage,
  hasActions,
  canReplace,
  columns,
}: {
  showAuxiliary: boolean;
  hasImage: boolean;
  hasActions: boolean;
  canReplace: boolean;
  columns: Column[];
}) {
  return DETAIL_INDEX_COLUMN_WIDTH
    + (showAuxiliary ? DETAIL_AUXILIARY_COLUMN_WIDTH : 0)
    + (canReplace ? DETAIL_REPLACE_COLUMN_WIDTH : 0)
    + (hasImage ? DETAIL_IMAGE_COLUMN_WIDTH : 0)
    + columns.reduce((width, column) => width + detailColumnWidth(column), 0)
    + (hasActions ? DETAIL_DELETE_COLUMN_WIDTH : 0);
}

const feeGroups = new Set([
  "链条电镀费", "倒模电镀费", "焊接费", "其他费", "石位链工费",
  "镶工费", "执抛费", "胚底费",
]);

export function columnsFor(group: string, material: string, row: DetailRow): Column[] {
  if (group === "倒模费" || group === "基础工费" || group === "补口费") return [
    { key: "subtotal", label: "小计", editable: true },
    { key: "note", label: "明细费用备注", editable: true },
  ];
  if (group === "版费") return [
    { key: "subtotal", label: "小计", editable: true },
    { key: "note", label: "明细费用备注", editable: true },
  ];
  if (group === "利润") return [
    { key: "quantity", label: "件数", editable: true },
    { key: "unitPrice", label: "利润", editable: true },
    { key: "note", label: "明细费用备注", editable: true },
  ];
  if (group === "珍珠费") {
    const lengthUnit = isPearlLengthUnit(row.fieldValues?.unit ?? row.fieldValues?.["单位"]);
    return [
      { key: "unitPrice", label: "单价", editable: true },
      { key: "unit", label: "单位", editable: true },
      { key: "quantity", label: "数量", editable: !lengthUnit },
      { key: "length", label: "长度", editable: lengthUnit },
      { key: "subtotal", label: "小计", editable: true },
      { key: "note", label: "明细费用备注", editable: true },
    ];
  }
  if (feeGroups.has(group)) return [
    { key: "unitPrice", label: "单价", editable: true },
    { key: "quantity", label: "数量", editable: true },
    { key: "subtotal", label: "小计", editable: true },
    { key: "note", label: "明细费用备注", editable: true },
  ];
  if (group === "链条明细") {
    return family(material) === "金"
      ? [
          { key: "stock", label: "现货标识", editable: false },
          { key: "unitWeight", label: "单位重量", editable: false },
          { key: "unit", label: "单位", editable: true },
          { key: "length", label: "长度", editable: true },
          { key: "note", label: "明细费用备注", editable: true },
        ]
      : [
          { key: "unitWeight", label: "单位重量", editable: false },
          { key: "unitFee", label: "单位工费", editable: false },
          { key: "unit", label: "单位", editable: true },
          { key: "length", label: "长度", editable: true },
          { key: "subtotal", label: "小计", editable: true },
          { key: "note", label: "明细费用备注", editable: true },
        ];
  }
  if (group === "配件明细") {
    return family(material) === "金"
      ? [
          { key: "stock", label: "现货标识", editable: false },
          { key: "unitWeight", label: "单位重量", editable: false },
          { key: "unit", label: "单位", editable: false },
          { key: "quantity", label: "数量", editable: true },
          { key: "note", label: "明细费用备注", editable: true },
        ]
      : family(material) === "铜"
        ? [
            { key: "unitWeight", label: "单位重量", editable: false },
            { key: "unit", label: "单位", editable: false },
            { key: "unitFee", label: "单位工费", editable: false },
            { key: "quantity", label: "数量", editable: true },
            { key: "subtotal", label: "小计", editable: true },
            { key: "note", label: "明细费用备注", editable: true },
          ]
        : [
            { key: "unitWeight", label: "单位重量", editable: false },
            { key: "unit", label: "单位", editable: false },
            { key: "unitFee", label: "单位工费", editable: false },
            { key: "quantity", label: "数量", editable: true },
            { key: "subtotal", label: "小计", editable: true },
            { key: "note", label: "明细费用备注", editable: true },
          ];
  }
  return stoneType(row) === "锆石"
    ? [
        { key: "unitPrice", label: "单价", editable: true },
        { key: "quantity", label: "数量", editable: true },
        { key: "subtotal", label: "小计", editable: true },
        { key: "note", label: "明细费用备注", editable: true },
      ]
    : stoneType(row) === "莫桑"
      ? [
          { key: "unitPrice", label: "单价", editable: true },
          { key: "stoneWeight", label: "石头重量", editable: false },
          { key: "loss", label: "损耗", editable: true },
          { key: "quantity", label: "数量", editable: true },
          { key: "subtotal", label: "小计", editable: true },
          { key: "note", label: "明细费用备注", editable: true },
        ]
      : isCtSwitchableStone(row)
        ? [
            { key: "unit", label: "单位", editable: true },
            { key: "unitPrice", label: "单价", editable: true },
            { key: "stoneWeight", label: "石头重量", editable: isStoneCtUnit(row) },
            { key: "quantity", label: "数量", editable: true },
            { key: "subtotal", label: "小计", editable: true },
            { key: "note", label: "明细费用备注", editable: true },
          ]
        : [
            { key: "unitPrice", label: "单价", editable: true },
            { key: "stoneWeight", label: "石头重量", editable: false },
            { key: "quantity", label: "数量", editable: true },
            { key: "subtotal", label: "小计", editable: true },
            { key: "note", label: "明细费用备注", editable: true },
          ];
}
