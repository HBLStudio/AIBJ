import type { Dispatch, SetStateAction } from "react";
import { QuoteDetailGroupRow } from "./QuoteDetailGroupRow";
import {
  DETAIL_AUXILIARY_COLUMN_WIDTH,
  DETAIL_DELETE_COLUMN_WIDTH,
  DETAIL_IMAGE_COLUMN_WIDTH,
  DETAIL_INDEX_COLUMN_WIDTH,
  DETAIL_REPLACE_COLUMN_WIDTH,
} from "./quote-detail-columns";
import type { Column, DetailRow, PickerState } from "./quote-detail-model";

type Props = {
  groupKey: string;
  groupRows: DetailRow[];
  material: string;
  columns: Column[];
  title: string;
  editable: boolean;
  isSalesView: boolean;
  showAuxiliary: boolean;
  hasImage: boolean;
  hasActions: boolean;
  canReplace: boolean;
  auxiliaryClass: string;
  imageClass: string;
  columnWidths: Record<string, number>;
  tableWidth: number;
  subtotalIndex: number;
  subtotalBefore: number;
  subtotalAfter: number;
  total: string;
  setRows: Dispatch<SetStateAction<DetailRow[]>>;
  setDirty: (dirty: boolean) => void;
  setPicker: Dispatch<SetStateAction<PickerState | null>>;
  onDeleteRow?: (row: DetailRow) => void;
};

export function QuoteDetailGroupTable({ groupKey, groupRows, material, columns, title, editable, isSalesView, showAuxiliary, hasImage, hasActions, canReplace, auxiliaryClass, imageClass, columnWidths, tableWidth, subtotalIndex, subtotalBefore, subtotalAfter, total, setRows, setDirty, setPicker, onDeleteRow }: Props) {
  const auxiliaryHeader = groupKey === "石头明细" ? "石头规格" : groupKey === "倒模费" ? "倒模重量" : groupKey === "焊接费" ? "焊接类型" : groupKey === "其他费" ? "类型" : groupKey === "版费" ? "规格" : "辅助信息";
  return <div className="overflow-x-auto"><table className="w-full min-w-full table-fixed text-left text-[13px]" style={{ minWidth: `${tableWidth}px` }}>
    <colgroup>
      <col style={{ width: DETAIL_INDEX_COLUMN_WIDTH }} />
      {showAuxiliary && <col style={{ width: DETAIL_AUXILIARY_COLUMN_WIDTH }} />}
      {canReplace && <col style={{ width: DETAIL_REPLACE_COLUMN_WIDTH }} />}
      {hasImage && <col style={{ width: DETAIL_IMAGE_COLUMN_WIDTH }} />}
      {columns.map((column) => <col key={column.key} style={{ width: columnWidths[column.key] ?? 104 }} />)}
      {hasActions && <col style={{ width: DETAIL_DELETE_COLUMN_WIDTH }} />}
      <col />
    </colgroup>
    <thead className="bg-[#f8fafb] text-xs font-semibold text-[#607078]"><tr>
      <th className="px-4 py-3">#</th>
      {showAuxiliary && <th className={`${auxiliaryClass} whitespace-nowrap px-4 py-3`}>{auxiliaryHeader}</th>}
      {canReplace && <th className="px-1 py-3" aria-label="修改明细" />}
      {hasImage && <th className={`${imageClass} whitespace-nowrap px-4 py-3`}>图片</th>}
      {columns.map((column) => <th key={column.key} className={`whitespace-nowrap py-3 ${["unit", "length", "quantity"].includes(column.key) ? "px-2.5" : "px-4"}`}>{groupKey === "石头明细" && column.key === "quantity" ? "数量（PCS）" : groupKey === "石头明细" && column.key === "stoneWeight" ? "单颗重量（CT）" : groupKey === "石头明细" && ["subtotal", "unitPrice"].includes(column.key) ? `${column.label}（元）` : column.label}</th>)}
      {hasActions && <th className="px-1 py-3" aria-label="删除明细" />}
      <th aria-hidden="true" />
    </tr></thead>
    <tbody>
      {groupRows.map((row, index) => <QuoteDetailGroupRow key={row.id} groupKey={groupKey} row={row} index={index} material={material} columns={columns} title={title} editable={editable} isSalesView={isSalesView} showAuxiliary={showAuxiliary} hasImage={hasImage} hasActions={hasActions} canReplace={canReplace} auxiliaryClass={auxiliaryClass} imageClass={imageClass} setRows={setRows} setDirty={setDirty} setPicker={setPicker} onDeleteRow={onDeleteRow} />)}
      {groupRows.length > 0 && subtotalIndex >= 0 && <tr className="border-t border-[#dce5e6] bg-[#fbfcfc] text-[#40525b]"><td colSpan={subtotalBefore} className="px-4 py-3 text-right font-semibold">合计</td><td className="px-4 py-3 font-semibold">{total || "—"}</td>{subtotalAfter > 0 && <td colSpan={subtotalAfter} />}{hasActions && <td />}<td aria-hidden="true" /></tr>}
    </tbody>
  </table></div>;
}
