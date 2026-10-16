import { LoadingStatus } from './LoadingStatus'
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { createPortal } from "react-dom";
import { Plus, X } from "lucide-react";
import { allowedDetailGroups, costItemsFromRequiredRecognitionFields, isDetailGroupAllowed, requiredRecognitionFields } from "../../shared/detail-rules";
import { hasCastingFee } from "../../shared/casting-rules";
import { formatMoneyNumber } from "../../shared/decimal";
import { isKGoldPlainChainCatalogQuote, isKGoldPlainChainEditableGroup, K_GOLD_PLAIN_CHAIN_EDITABLE_GROUPS } from "../../shared/k-gold-plain-chain";
import { isGoldMaterial, type QuoteCalculation } from "../../shared/quote-calculation";
import { ReferencePickerModal } from "./ReferencePickerModal";
import { QuoteDetailGroup } from "./QuoteDetailGroup";
import { QuoteCostTotals } from "./QuoteCostTotals";
import { QuoterCostFormula } from "./QuoterCostFormula";
import { applyReferencePickerSelection } from "./quote-detail-reference";
import {
  CASTING_FEE_GROUP,
  CATEGORIES,
  groupLabel,
  type DetailRow,
  type GroupKey,
  type PickerState,
} from "./quote-detail-model";
import { salesDetailGroups } from "./sales-quote-view";
import { UiButton } from './UiButton'

type Props = {
  material: string;
  style: string;
  rows: DetailRow[];
  setRows: Dispatch<SetStateAction<DetailRow[]>>;
  setDirty: Dispatch<SetStateAction<boolean>>;
  loaded: boolean;
  dirty: boolean;
  saving: boolean;
  message: string | null;
  loadError: string | null;
  canEditRows: boolean;
  isSalesView: boolean;
  groupFilter?: readonly GroupKey[];
  showQuoterFormula: boolean;
  showDetailSection: boolean;
  canConfigureReferenceTables: boolean;
  calculation: QuoteCalculation | null;
  onSave: () => Promise<boolean>;
  onRetryLoad: () => void;
  picker: PickerState | null;
  setPicker: Dispatch<SetStateAction<PickerState | null>>;
  createCastingRow: () => DetailRow;
  onCastingFeeDeleted: () => void;
};

export function QuoteDetailContent({
  material,
  style,
  rows,
  setRows,
  setDirty,
  loaded,
  dirty,
  saving,
  message,
  loadError,
  canEditRows,
  isSalesView,
  groupFilter,
  showQuoterFormula,
  showDetailSection,
  canConfigureReferenceTables,
  calculation,
  onSave,
  onRetryLoad,
  picker,
  setPicker,
  createCastingRow,
  onCastingFeeDeleted,
}: Props) {
  const [detailMenuOpen, setDetailMenuOpen] = useState(false);
  const detailMenuButtonRef = useRef<HTMLButtonElement>(null);
  const [activeQuoterGroup, setActiveQuoterGroup] = useState<string | null>(null);
  const [formulaEditorGroup, setFormulaEditorGroup] = useState<string | null>(null);
  const formulaDialogRef = useRef<HTMLElement>(null);
  const formulaCloseButtonRef = useRef<HTMLButtonElement>(null);
  const formulaTriggerRef = useRef<HTMLElement | null>(null);
  const savingRef = useRef(saving);
  const calculationRef = useRef(calculation);
  const seededCatalogGroupRef = useRef<string | null>(null);
  calculationRef.current = calculation;
  const groups = useMemo(() => {
    const map = new Map<string, DetailRow[]>();
    for (const row of rows)
      (map.get(row.groupKey) ?? map.set(row.groupKey, []).get(row.groupKey)!).push(row);
    return map;
  }, [rows]);
  const allowedGroups = useMemo(() => {
    const groups = allowedDetailGroups(style, material);
    const visibleGroups = isSalesView ? salesDetailGroups(groups) : groups;
    return groupFilter ? visibleGroups.filter((groupKey) => groupFilter.includes(groupKey)) : visibleGroups;
  }, [groupFilter, isSalesView, style, material]);
  const shown = useMemo(
    () => [
      ...allowedGroups.filter((groupKey) => (groups.get(groupKey)?.length ?? 0) > 0),
      ...(!isSalesView && !groupFilter && hasCastingFee(material, style) ? [CASTING_FEE_GROUP] : []),
    ],
    [allowedGroups, groupFilter, groups, isSalesView, material, style],
  );
  useEffect(() => {
    if (isSalesView) return;
    setActiveQuoterGroup((current) => current && shown.includes(current) ? current : shown[0] ?? null);
  }, [isSalesView, shown]);
  useEffect(() => { savingRef.current = saving; }, [saving]);
  useEffect(() => {
    if (!formulaEditorGroup) return;
    formulaCloseButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('[data-reference-picker-dialog], [role="dialog"][aria-label="图片预览"]')) return;
      if (event.key === "Escape") {
        if (!savingRef.current) {
          event.preventDefault();
          setFormulaEditorGroup(null);
        }
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(formulaDialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? []);
      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      const trigger = formulaTriggerRef.current;
      if (trigger?.isConnected) trigger.focus();
      formulaTriggerRef.current = null;
    };
  }, [formulaEditorGroup]);
  const renderedGroups = isSalesView || !activeQuoterGroup
    ? shown
    : shown.filter((groupKey) => groupKey === activeQuoterGroup);
  const sectionTitle = groupFilter?.length === 1
    ? groupLabel(groupFilter[0]!)
    : "报价明细";
  const formulaEditorGroups = formulaEditorGroup === "半成品工费"
    ? ["链条明细", "配件明细"].filter((groupKey) => isDetailGroupAllowed(style, material, groupKey))
    : formulaEditorGroup
      ? [formulaEditorGroup]
      : [];
  const formulaCostItems = useMemo(
    () => [...costItemsFromRequiredRecognitionFields(requiredRecognitionFields(style, material), isGoldMaterial(material))],
    [material, style],
  );
  const catalogQuote = isKGoldPlainChainCatalogQuote(calculation?.inputs.fields);
  const formulaEditableGroups = useMemo(
    () => catalogQuote
      ? [
          ...(isDetailGroupAllowed(style, material, "其他费") ? ["其他费"] : []),
          ...K_GOLD_PLAIN_CHAIN_EDITABLE_GROUPS,
        ]
      : [...allowedDetailGroups(style, material), ...(hasCastingFee(material, style) ? [CASTING_FEE_GROUP] : [])],
    [catalogQuote, material, style],
  );
  useEffect(() => {
    if (!formulaEditorGroup || !isKGoldPlainChainEditableGroup(formulaEditorGroup)) {
      seededCatalogGroupRef.current = null;
      return;
    }
    if (seededCatalogGroupRef.current === formulaEditorGroup) return;
    seededCatalogGroupRef.current = formulaEditorGroup;
    setRows((current) => {
      if (current.some((row) => row.groupKey === formulaEditorGroup)) return current;
      const amount = calculationRef.current?.breakdown[formulaEditorGroup] ?? 0;
      return [...current, {
        id: crypto.randomUUID(),
        groupKey: formulaEditorGroup,
        sourceType: "custom",
        auxiliaryInfo: "",
        unitPrice: "",
        quantity: "1",
        subtotal: formatMoneyNumber(amount),
        note: "",
      }];
    });
  }, [formulaEditorGroup, setRows]);
  const addCustomRow = (groupKey: GroupKey) => {
    setRows((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        groupKey,
        sourceType: "custom",
        auxiliaryInfo: "",
        unitPrice: "",
        quantity: groupKey === "链条明细" ? "" : "1",
        subtotal: "",
        note: "",
        ...(groupKey === "珍珠费" ? { fieldValues: { unit: "颗", quantity: "1" } } : {}),
      },
    ]);
    setDirty(true);
    setDetailMenuOpen(false);
  };
  const openReferencePicker = (groupKey: GroupKey) => {
    detailMenuButtonRef.current?.focus();
    setPicker({
      groupKey,
      label: groupLabel(groupKey),
      category: CATEGORIES[groupKey],
      records: [],
      page: 1,
      pageSize: 30,
      total: 0,
      columns: [],
      availableColumns: [],
      filterFields: [],
      hiddenColumns: [],
      columnFilters: [],
      sortField: "",
      sortDirection: "asc",
      refreshKey: 0,
      search: "",
      loading: true,
      error: null,
    });
    setDetailMenuOpen(false);
  };
  const renderGroup = (groupKey: string, groupRows: DetailRow[]) => (
    <QuoteDetailGroup
      key={groupKey}
      groupKey={groupKey}
      groupRows={groupRows}
      material={material}
      setRows={setRows}
      setDirty={setDirty}
      setPicker={setPicker}
      canEdit={canEditRows}
      isSalesView={isSalesView}
      createCastingRow={createCastingRow}
      onDeleteRow={(row) => { if (row.groupKey === CASTING_FEE_GROUP) onCastingFeeDeleted(); }}
    />
  );
  return (
    <>
      {showQuoterFormula && <QuoterCostFormula calculation={calculation} rows={rows} material={material} canEdit={canEditRows} editableGroups={formulaEditableGroups} requiredCostItems={formulaCostItems} onEditGroup={(group, trigger) => { formulaTriggerRef.current = trigger; setFormulaEditorGroup(group); }} />}
      <div className={showDetailSection && (!catalogQuote || isSalesView) ? "min-w-0 overflow-hidden rounded-lg border border-[#dce5e6] bg-white" : "hidden"}>
        <div className="flex items-center justify-between border-b border-[#edf1f2] px-4 py-3">
          <h3 className="text-sm font-semibold text-[#2a3c45]">{sectionTitle}</h3>
          <div className="relative flex items-center gap-3 text-xs text-[#607078]">
            <span className={loadError ? "text-[#a94a36]" : undefined}>
              {loadError
                ? loadError
                : loaded
                  ? saving
                    ? "保存中..."
                    : dirty
                      ? "有未保存修改"
                      : (message ?? "已加载")
                  : <LoadingStatus>正在加载明细...</LoadingStatus>}
            </span>
            {loadError && <button type="button" onClick={onRetryLoad} className="h-8 rounded border border-[#e6aa9c] bg-white px-2 text-[11px] font-semibold text-[#a94a36] hover:bg-[#fff7f5]">重试加载</button>}
            {groupFilter && (
              <button type="button" disabled={!canEditRows || !loaded || !dirty || saving} onClick={() => void onSave()} className="inline-flex h-9 items-center rounded-md border border-[#b9d8cf] px-3 text-sm font-semibold text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50">
                {saving ? "保存中..." : "保存"}
              </button>
            )}
            {!catalogQuote && <button ref={detailMenuButtonRef} type="button" disabled={!canEditRows || !loaded || allowedGroups.every((groupKey) => groups.has(groupKey))} onClick={() => setDetailMenuOpen((open) => !open)} className="inline-flex h-9 items-center gap-2 rounded-md border border-[#b9d8cf] px-3 text-sm font-semibold text-[#087f68] disabled:cursor-not-allowed disabled:opacity-50">
              <Plus size={15} />
              {groupFilter?.length === 1 ? `添加${groupLabel(groupFilter[0]!)}` : "添加明细"}
            </button>}
            {!catalogQuote && detailMenuOpen && (
              <div className="absolute right-0 top-11 z-20 min-w-44 rounded-md border border-[#dce5e6] bg-white p-1 shadow-lg">
                {allowedGroups.filter((groupKey) => !groups.has(groupKey)).map((groupKey) => (
                  <button key={groupKey} type="button" onClick={() => isSalesView ? openReferencePicker(groupKey) : addCustomRow(groupKey)} className="block w-full rounded px-3 py-2 text-left text-sm text-[#40525b] hover:bg-[#eef8f5]">
                    {groupLabel(groupKey)}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {isSalesView && (
          <div className="space-y-3 border-b border-[#edf1f2] px-4 py-3">
            <QuoterCostFormula calculation={calculation} rows={rows} material={material} canEdit={false} editableGroups={formulaEditableGroups} requiredCostItems={formulaCostItems} embedded />
            <QuoteCostTotals calculation={calculation} />
          </div>
        )}
        {!catalogQuote && !isSalesView && shown.length > 0 && (
          <div className="flex gap-1 overflow-x-auto border-b border-[#edf1f2] bg-[#fbfcfc] px-4 py-2" role="tablist" aria-label="报价员明细分组">
            {shown.map((groupKey) => (
              <button key={groupKey} type="button" role="tab" aria-selected={activeQuoterGroup === groupKey} onClick={() => setActiveQuoterGroup(groupKey)} className={`shrink-0 rounded-md px-3 py-2 text-xs font-semibold transition ${activeQuoterGroup === groupKey ? "bg-[#eaf8f3] text-[#087f68]" : "text-[#607078] hover:bg-white hover:text-[#40525b]"}`}>
                {groupLabel(groupKey)}
              </button>
            ))}
          </div>
        )}
        {!catalogQuote && renderedGroups.map((groupKey) => renderGroup(groupKey, groups.get(groupKey) ?? []))}
      </div>
      {picker && (
        <ReferencePickerModal
          label={picker.label}
          category={picker.category}
          replace={Boolean(picker.rowId)}
          records={picker.records}
          page={picker.page}
          pageSize={picker.pageSize}
          total={picker.total}
          columns={picker.columns}
          availableColumns={picker.availableColumns}
          filterFields={picker.filterFields}
          hiddenColumns={picker.hiddenColumns}
          canConfigure={canConfigureReferenceTables}
          columnFilters={picker.columnFilters}
          sortField={picker.sortField}
          sortDirection={picker.sortDirection}
          cascadeFilters={picker.cascadeFilters}
          showCascade={showQuoterFormula}
          hideFilters={showQuoterFormula}
          search={picker.search}
          loading={picker.loading}
          error={picker.error}
          onSearchChange={(search) => setPicker((p) => (p ? { ...p, search, page: 1 } : p))}
          onPageChange={(page) => setPicker((p) => (p ? { ...p, page } : p))}
          onColumnFiltersChange={(columnFilters) => setPicker((current) => current ? { ...current, columnFilters, page: 1 } : current)}
          onSortChange={(sortField, sortDirection) => setPicker((current) => current ? { ...current, sortField, sortDirection, page: 1 } : current)}
          onReload={() => setPicker((current) => current ? { ...current, refreshKey: current.refreshKey + 1, loading: true, error: null } : current)}
          onCascadeFiltersChange={(cascadeFilters) => setPicker((current) => current ? { ...current, cascadeFilters, page: 1 } : current)}
          onSelect={(records) => {
            setRows((current) => applyReferencePickerSelection(current, records, picker.groupKey, material, picker.rowId));
            setDirty(true);
            setPicker(null);
          }}
          onViewSaved={(view) => setPicker((current) => current ? {
            ...current,
            availableColumns: view.columnOrder,
            hiddenColumns: view.hiddenColumns,
            columns: view.columnOrder.filter((column) => !view.hiddenColumns.includes(column)),
          } : current)}
          onClose={() => setPicker(null)}
        />
      )}
      {formulaEditorGroup && createPortal(<div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setFormulaEditorGroup(null) }}>
        <section ref={formulaDialogRef} role="dialog" aria-modal="true" aria-labelledby="quoter-formula-editor-title" className="ui-dialog flex max-h-[min(820px,calc(100vh-32px))] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl">
          <header className="flex items-center justify-between border-b border-[#e5ebec] px-5 py-4"><h2 id="quoter-formula-editor-title" className="text-base font-semibold text-[#1f3038]">{formulaEditorGroup === "半成品工费" ? "半成品工费明细" : groupLabel(formulaEditorGroup)}</h2><button ref={formulaCloseButtonRef} type="button" aria-label="关闭费用明细编辑" onClick={() => setFormulaEditorGroup(null)} disabled={saving} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5]"><X size={17} /></button></header>
          <div className="min-h-0 flex-1 overflow-auto">{formulaEditorGroups.map((groupKey) => <QuoteDetailGroup key={groupKey} groupKey={groupKey} groupRows={groups.get(groupKey) ?? []} material={material} setRows={setRows} setDirty={setDirty} setPicker={setPicker} canEdit={canEditRows} isSalesView={false} createCastingRow={createCastingRow} onDeleteRow={(row) => { if (row.groupKey === CASTING_FEE_GROUP) onCastingFeeDeleted(); }} hideTitle />)}</div>
          <footer className="flex justify-end gap-2 border-t border-[#e5ebec] bg-[#fbfdfc] px-5 py-3"><button type="button" onClick={() => setFormulaEditorGroup(null)} disabled={saving} className="h-9 rounded-md border border-[#dce5e6] bg-white px-4 text-sm font-semibold text-[#607078] hover:bg-[#f4f7f6]">关闭</button><UiButton type="button" disabled={!canEditRows || !dirty || saving} onClick={() => setFormulaEditorGroup(null)} className="px-4" variant="primary" size="md">确认</UiButton></footer>
        </section>
      </div>, document.body)}
    </>
  );
}
