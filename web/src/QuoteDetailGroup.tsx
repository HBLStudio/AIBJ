import { PenLine, Plus } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { isKGoldPlainChainEditableGroup } from "../../shared/k-gold-plain-chain";
import { REFERENCE_COMPONENTS } from "../../shared/reference-config";
import { CATEGORIES, GROUPS, groupLabel, STONE_COLUMN_ORDER, type DetailRow, type GroupKey, type PickerState } from "./quote-detail-model";
import { columnsFor, detailColumnWidth, detailGroupTableMinWidth } from "./quote-detail-columns";
import { groupSubtotal } from "./quote-detail-calculations";
import { QuoteDetailGroupTable } from "./QuoteDetailGroupTable";
import { salesColumns } from "./sales-quote-view";

type Props = {
  groupKey: string;
  groupRows: DetailRow[];
  material: string;
  setRows: Dispatch<SetStateAction<DetailRow[]>>;
  setDirty: (dirty: boolean) => void;
  setPicker: Dispatch<SetStateAction<PickerState | null>>;
  canEdit: boolean;
  isSalesView: boolean;
  createCastingRow?: () => DetailRow;
  onDeleteRow?: (row: DetailRow) => void;
  hideTitle?: boolean;
};

function pickerFor(groupKey: string, title: string): PickerState {
  return { groupKey: groupKey as GroupKey, label: title, category: CATEGORIES[groupKey as GroupKey], records: [], page: 1, pageSize: 30, total: 0, columns: [], availableColumns: [], filterFields: [], hiddenColumns: [], columnFilters: [], sortField: "", sortDirection: "asc", refreshKey: 0, search: "", loading: true, error: null };
}

export function QuoteDetailGroup({ groupKey, groupRows, material, setRows, setDirty, setPicker, canEdit, isSalesView, createCastingRow, onDeleteRow, hideTitle = false }: Props) {
  const editable = canEdit && (GROUPS.includes(groupKey as GroupKey) || groupKey === "倒模费" || isKGoldPlainChainEditableGroup(groupKey));
  const hasActions = editable;
  const canAddCustom = editable && !isSalesView && groupKey !== "倒模费";
  const canAddCasting = editable && !isSalesView && groupKey === "倒模费" && groupRows.length === 0;
  const allColumns = Array.from(new Map(groupRows.flatMap((row) => columnsFor(groupKey, material, row)).map((column) => [column.key, column])).values()).sort((a, b) => groupKey === "石头明细" ? STONE_COLUMN_ORDER.indexOf(a.key) - STONE_COLUMN_ORDER.indexOf(b.key) : 0);
  const columns = isSalesView ? salesColumns(groupKey, allColumns) : allColumns;
  const viewable = Boolean(REFERENCE_COMPONENTS[groupKey]);
  const canReplace = hasActions && viewable;
  const title = groupLabel(groupKey);
  const showAuxiliary = groupKey !== "利润" && !isKGoldPlainChainEditableGroup(groupKey);
  const hasImage = !["链条电镀费", "倒模费", "倒模电镀费", "焊接费", "利润", "其他费", "石位链工费", "版费", "镶工费", "执抛费", "胚底费", "珍珠费", "基础工费", "补口费"].includes(groupKey);
  const auxiliaryClass = "w-[240px] min-w-[240px] max-w-[240px]";
  const imageClass = "w-[128px] min-w-[128px] max-w-[128px]";
  const columnWidths = Object.fromEntries(columns.map((column) => [column.key, detailColumnWidth(column)]));
  const tableWidth = detailGroupTableMinWidth({ showAuxiliary, hasImage, hasActions, canReplace, columns });
  const subtotalIndex = columns.findIndex((column) => column.key === "subtotal");
  const subtotalBefore = subtotalIndex < 0 ? 0 : 1 + (showAuxiliary ? 1 : 0) + (canReplace ? 1 : 0) + (hasImage ? 1 : 0) + subtotalIndex;
  const subtotalAfter = subtotalIndex < 0 ? columns.length : columns.length - subtotalIndex - 1;

  const addReferenceRow = () => {
    if (canAddCasting) {
      setRows((current) => [...current, createCastingRow?.() ?? { id: crypto.randomUUID(), groupKey, sourceType: "custom", auxiliaryInfo: "", unitPrice: "", quantity: "1", subtotal: "", note: "" }]);
      setDirty(true);
      return;
    }
    setPicker(pickerFor(groupKey, title));
  };
  const addCustomRow = () => {
    setRows((current) => [...current, {
      id: crypto.randomUUID(),
      groupKey,
      sourceType: "custom",
      auxiliaryInfo: "",
      unitPrice: "",
      quantity: groupKey === "链条明细" ? "" : "1",
      subtotal: "",
      note: "",
      ...(groupKey === "珍珠费" ? { fieldValues: { unit: "颗", quantity: "1" } } : {}),
    }]);
    setDirty(true);
  };

  return <section id={`quote-detail-group-${encodeURIComponent(groupKey)}`} data-detail-group={groupKey} style={{ scrollMarginTop: "88px" }} className="min-w-0 overflow-hidden border-t border-[#edf1f2] first:border-t-0">
    <div className="flex min-w-0 items-center justify-between gap-3 bg-[#fbfcfc] px-4 py-3">
      <div className="flex min-w-0 items-center gap-2">
        <span className={hideTitle ? "sr-only" : "min-w-0 truncate text-sm font-semibold text-[#40525b]"}>{title}</span>
        {hasActions && <>
          {(viewable || canAddCasting) && <button type="button" aria-label={canAddCasting ? `添加${title}` : `从参考表添加${title}`} title={canAddCasting ? `添加${title}` : "从参考表添加"} onClick={addReferenceRow} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-[#b9d8cf] px-2.5 text-xs font-medium text-[#087f68] hover:bg-[#eef8f5]"><Plus size={16} />{groupKey === "石头明细" ? "选石头" : canAddCasting ? `添加${title}` : "从参考表添加"}</button>}
          {canAddCustom && <button type="button" aria-label={`添加${title}其他项`} title="添加其他明细" onClick={addCustomRow} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-[#dce5e6] px-2.5 text-xs text-[#607078] hover:bg-white"><PenLine size={15} />添加自定义</button>}
        </>}
      </div>
      <span className="shrink-0 text-xs text-[#607078]">{groupRows.length} 项</span>
    </div>
    <QuoteDetailGroupTable groupKey={groupKey} groupRows={groupRows} material={material} columns={columns} title={title} editable={editable} isSalesView={isSalesView} showAuxiliary={showAuxiliary} hasImage={hasImage} hasActions={hasActions} canReplace={canReplace} auxiliaryClass={auxiliaryClass} imageClass={imageClass} columnWidths={columnWidths} tableWidth={tableWidth} subtotalIndex={subtotalIndex} subtotalBefore={subtotalBefore} subtotalAfter={subtotalAfter} total={groupSubtotal(groupRows, material)} setRows={setRows} setDirty={setDirty} setPicker={setPicker} onDeleteRow={onDeleteRow} />
  </section>;
}
