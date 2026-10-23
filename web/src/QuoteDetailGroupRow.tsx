import { useEffect, useState } from "react";
import { AlertTriangle, ArrowLeftRight, MousePointer2, Trash2 } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import {
  CATEGORIES,
  type Column,
  type DetailRow,
  type GroupKey,
  type PickerState,
  displayQuoteUnitLabel,
  isChainInchUnit,
  isCtSwitchableStone,
  numericInputValue,
} from "./quote-detail-model";
import { columnsFor } from "./quote-detail-columns";
import { formatDecimalText, formatUnitWeightText } from "../../shared/decimal";
import { isPearlLengthUnit } from "../../shared/pearl-pricing";
import { cellValue, computedSubtotal, hasManualStoneWeightOverride, hasManualSubtotalOverride, manualStoneWeightOverrideHint, manualSubtotalOverrideHint, toggleChainUnit, togglePearlUnit } from "./quote-detail-calculations";
import { displayAuxiliaryInfo, pickerColumnFiltersForRow } from "./quote-detail-reference";
import { bindImageHover, useImagePreview } from "./ImagePreview";
import { StoneDetailSummary } from './StoneDetailSummary';
import { StoneSubtotalField, stonePriceUnit } from './StoneSubtotalField';
import { salesColumns } from "./sales-quote-view";

type Props = {
  groupKey: string;
  row: DetailRow;
  index: number;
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
  setRows: Dispatch<SetStateAction<DetailRow[]>>;
  setDirty: (dirty: boolean) => void;
  setPicker: Dispatch<SetStateAction<PickerState | null>>;
  onDeleteRow?: (row: DetailRow) => void;
};

function ReferenceThumbnail({ url, alt }: { url: string; alt: string }) {
  const [source, setSource] = useState(url);
  const [retried, setRetried] = useState(false);
  useEffect(() => {
    setSource(url);
    setRetried(false);
  }, [url]);
  return <img src={source} alt={alt} loading="eager" decoding="async" onError={() => {
    if (retried) return;
    setRetried(true);
    setSource(`${url}${url.includes("?") ? "&" : "?"}thumbnail_retry=1`);
  }} className="size-full object-cover" />;
}

function pickerFor(groupKey: string, title: string, row: DetailRow, material: string): PickerState {
  return {
    rowId: row.id,
    groupKey: groupKey as GroupKey,
    label: title,
    category: CATEGORIES[groupKey as GroupKey],
    records: [],
    page: 1,
    pageSize: 30,
    total: 0,
    columns: [],
    availableColumns: [],
    filterFields: [],
    hiddenColumns: [],
    columnFilters: pickerColumnFiltersForRow(row, material),
    sortField: "",
    sortDirection: "asc",
    refreshKey: 0,
    search: "",
    loading: true,
    error: null,
  };
}

function UnitSegmentedControl<T extends string>({
  units,
  isActive,
  onSelect,
  title,
}: {
  units: readonly T[];
  isActive: (unit: T) => boolean;
  onSelect: (unit: T) => void;
  title: string;
}) {
  return <div className="flex h-9 w-full min-w-0 overflow-hidden rounded-md border border-[#b8d9cf] bg-[#f6fbf8] p-0.5 shadow-[0_1px_2px_rgba(15,118,95,0.06)]" title={title}>
    {units.map((unit) => {
      const active = isActive(unit);
      const label = displayQuoteUnitLabel(unit);
      return <button key={unit} type="button" aria-label={`切换为${label}`} aria-pressed={active} disabled={active} onClick={() => onSelect(unit)} className={`inline-flex flex-1 items-center justify-center gap-0.5 rounded-[3px] px-0.5 text-xs font-semibold whitespace-nowrap transition ${active ? "bg-[#087f68] text-white shadow-sm" : "text-[#58716a] hover:bg-white hover:text-[#087f68]"} disabled:cursor-default`}>
        <span className="shrink-0">{label}</span>
        {!active && <ArrowLeftRight size={11} aria-hidden="true" className="shrink-0" />}
      </button>;
    })}
  </div>;
}

const compactNumberInputClass = "h-9 min-w-0 w-full rounded-md border border-[#dce5e6] px-2 text-sm tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

function ManualOverrideHint({ hint }: { hint: string }) {
  return <span title={hint} aria-label={hint} className="shrink-0 text-[#d69e00]"><AlertTriangle size={16} aria-hidden="true" /></span>;
}

function overrideHint(columnKey: string, row: DetailRow, material: string) {
  if (columnKey === "subtotal" && hasManualSubtotalOverride(row, material)) return manualSubtotalOverrideHint(row, material);
  if (columnKey === "stoneWeight" && hasManualStoneWeightOverride(row)) return manualStoneWeightOverrideHint(row);
  return "";
}

export function QuoteDetailGroupRow({ groupKey, row, index, material, columns, title, editable, isSalesView, showAuxiliary, hasImage, hasActions, canReplace, auxiliaryClass, imageClass, setRows, setDirty, setPicker, onDeleteRow }: Props) {
  const preview = useImagePreview();
  const rowColumns = isSalesView ? salesColumns(groupKey, columnsFor(groupKey, material, row)) : columnsFor(groupKey, material, row);
  const rowColumnKeys = new Set(rowColumns.map((column) => column.key));
  const editableCell = (key: string) => editable && rowColumns.find((column) => column.key === key)?.editable;
  const numeric = (key: string) => ["length", "quantity", "unitPrice", "stoneWeight", "loss", "subtotal"].includes(key);
  const hint = (key: string) => overrideHint(key, row, material);
  const displayedValue = (key: string) => {
    if (groupKey === "珍珠费" && (key === "quantity" || key === "length")) {
      const lengthUnit = isPearlLengthUnit(cellValue(row, "unit"));
      if (key === "quantity" && lengthUnit) return "";
      if (key === "length" && !lengthUnit) return "";
    }
    if (key === "unitWeight") {
      return formatUnitWeightText(cellValue(row, key)) || cellValue(row, key);
    }
    if (groupKey === "链条明细" && key === "unitFee") {
      return formatDecimalText(cellValue(row, key)) || cellValue(row, key);
    }
    if (key === "unit") return displayQuoteUnitLabel(cellValue(row, key)) || cellValue(row, key);
    return key === "subtotal" ? cellValue(row, key) || computedSubtotal(row, material) : cellValue(row, key);
  };
  const updateCell = (key: string, value: string) => {
    setRows((current) => current.map((item) => item.id === row.id ? {
      ...item,
      fieldValues: { ...item.fieldValues, [key]: value },
      ...(key in item ? { [key]: value } : {}),
    } : item));
    setDirty(true);
  };
  return <tr className="border-t border-[#edf1f2] text-[#40525b]">
    <td className="px-4 py-3 align-top text-[#607078]">{index + 1}</td>
    {showAuxiliary && <td className={`${auxiliaryClass} px-4 py-3 align-top break-words`}>
      {editable && !isSalesView && row.sourceType === "custom" ? <textarea value={row.auxiliaryInfo} onChange={(event) => {
        setRows((current) => current.map((item) => item.id === row.id ? { ...item, auxiliaryInfo: event.target.value } : item));
        setDirty(true);
      }} placeholder="输入自定义明细" className="min-h-20 w-full resize-y rounded-md border border-[#dce5e6] px-2 py-1.5 text-sm" /> : groupKey === "倒模费" ? <span className="whitespace-pre-line leading-5">{row.quantity ? `${row.quantity} g` : "—"}</span> : groupKey === "石头明细" ? <StoneDetailSummary row={row} material={material} /> : <span className="whitespace-pre-line leading-5">{displayAuxiliaryInfo(row, material) || "—"}</span>}
    </td>}
    {canReplace && <td className="px-1 py-3 align-top"><button type="button" aria-label={`修改第${index + 1}行明细`} title="重新选择明细" onClick={() => setPicker(pickerFor(groupKey, title, row, material))} className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded px-1 text-xs text-[#087f68] hover:bg-[#eef8f5]"><MousePointer2 size={13} /><span>重新选择</span></button></td>}
    {hasImage && <td className={`${imageClass} px-4 py-3 align-top`}>
      {row.imageUrl ? <button type="button" aria-label={`放大查看${title}图片`} onClick={() => preview.open({ url: row.imageUrl!, name: `${title}图片` })} {...bindImageHover(preview, { url: row.imageUrl, name: `${title}图片` })} className="grid size-12 cursor-zoom-in overflow-hidden rounded-md border border-[#dce5e6]"><ReferenceThumbnail url={row.imageUrl} alt={`${title}图片`} /></button> : <span className="text-[#b0babe]">—</span>}
    </td>}
    {columns.map((column) => <td key={column.key} className={`${["unit", "length", "quantity"].includes(column.key) ? "px-2.5" : "px-4"} py-3 align-top`}>
      {rowColumnKeys.has(column.key) ? editableCell(column.key) ? <>
        {column.key === "subtotal" && groupKey === "石头明细" ? <StoneSubtotalField row={row} material={material} index={index} value={displayedValue(column.key)} inputClass={compactNumberInputClass} onChange={(value) => updateCell("subtotal", numericInputValue(value))} /> : column.key === "unit" && groupKey === "珍珠费" ? <UnitSegmentedControl units={["颗", "厘米"] as const} title="选择珍珠计价单位。PCS 按数量计价，CM 按长度计价；切换时保留已填数量和长度" isActive={(unit) => (isPearlLengthUnit(cellValue(row, column.key)) ? "厘米" : "颗") === unit} onSelect={() => { setRows((currentRows) => currentRows.map((item) => item.id === row.id ? togglePearlUnit(item) : item)); setDirty(true); }} /> : column.key === "unit" && groupKey === "石头明细" && isCtSwitchableStone(row) ? <UnitSegmentedControl units={["ct", "pcs"] as const} title="切换石头计价单位" isActive={(unit) => (cellValue(row, "unit").toLowerCase() || "ct") === unit} onSelect={(unit) => { setRows((current) => current.map((item) => item.id === row.id ? { ...item, fieldValues: { ...item.fieldValues, unit } } : item)); setDirty(true); }} /> : column.key === "unit" && groupKey === "链条明细" ? <UnitSegmentedControl units={["cm", "inch"] as const} title="选择佩戴长度单位，长度、单位重量和单位工费自动换算" isActive={(unit) => unit === "inch" ? isChainInchUnit(cellValue(row, column.key)) : !isChainInchUnit(cellValue(row, column.key))} onSelect={() => { setRows((currentRows) => currentRows.map((item) => item.id === row.id ? toggleChainUnit(item) : item)); setDirty(true); }} /> : <div className="flex min-w-0 items-center gap-1"><input aria-label={`第${index + 1}行${column.label}`} type={numeric(column.key) ? "number" : "text"} inputMode={numeric(column.key) ? "decimal" : undefined} min={numeric(column.key) ? "0" : undefined} step={numeric(column.key) ? "any" : undefined} value={displayedValue(column.key)} onChange={(event) => updateCell(column.key, numeric(column.key) ? numericInputValue(event.target.value) : event.target.value)} className={numeric(column.key) ? compactNumberInputClass : "h-9 min-w-0 flex-1 rounded-md border border-[#dce5e6] px-2 text-sm"} />{hint(column.key) ? <ManualOverrideHint hint={hint(column.key)} /> : null}</div>}
        {groupKey === "石头明细" && column.key === "unitPrice" && <div className="mt-1.5 text-[11px] text-[#607078]">{stonePriceUnit(row)}</div>}
      </> : <span className="inline-flex min-w-0 items-center gap-1 text-[#8a979d]">{displayedValue(column.key) || "—"}{hint(column.key) ? <ManualOverrideHint hint={hint(column.key)} /> : null}</span> : null}
    </td>)}
    {hasActions && <td className="px-1 py-3 align-top"><button type="button" aria-label={`删除第${index + 1}行`} title="删除明细" onClick={() => { setRows((current) => current.filter((item) => item.id !== row.id)); onDeleteRow?.(row); setDirty(true); }} className="grid size-8 place-items-center text-[#a94a36]"><Trash2 size={16} /></button></td>}
    <td aria-hidden="true" />
  </tr>;
}
