import { LoadingStatus } from './LoadingStatus'
import { useDetailErrorScope } from './DetailErrorNotifications'
import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Plus } from "lucide-react";
import { allowedDetailGroups, costItemsFromRequiredRecognitionFields, isDetailGroupAllowed, requiredRecognitionFields } from "../../shared/detail-rules";
import { hasCastingFee } from "../../shared/casting-rules";
import { formatMoneyNumber } from "../../shared/decimal";
import { isKGoldPlainChainCatalogQuote, isKGoldPlainChainEditableGroup, K_GOLD_PLAIN_CHAIN_EDITABLE_GROUPS } from "../../shared/k-gold-plain-chain";
import { isGoldMaterial, validateQuoteCalculationInputs, type QuoteCalculation } from "../../shared/quote-calculation";
import { ApiError } from "./apiClient";
import { readableApiError } from "./errorMessages";
import { ReferencePickerModal } from "./ReferencePickerModal";
import { QuoteDetailGroup } from "./QuoteDetailGroup";
import { QuoterCostFormula } from "./QuoterCostFormula";
import { applyReferencePickerSelection } from "./quote-detail-reference";
import {
  CASTING_FEE_GROUP,
  detailNumberError,
  CATEGORIES,
  groupLabel,
  type DetailRow,
  type GroupKey,
  type PickerState,
} from "./quote-detail-model";
import { salesDetailGroups } from "./sales-quote-view";
import { QuoteDetailEditorDialog } from './QuoteDetailEditorDialog'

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
  const notificationErrors = useDetailErrorScope();
  const [detailMenuOpen, setDetailMenuOpen] = useState(false);
  const detailMenuButtonRef = useRef<HTMLButtonElement>(null);
  const [activeQuoterGroup, setActiveQuoterGroup] = useState<string | null>(null);
  const [editor, setEditor] = useState<{ group: string; groupKeys: string[]; initialRows: DetailRow[]; rows: DetailRow[] } | null>(null);
  const canEditEditor = canEditRows && !isSalesView;
  const editorChanged = Boolean(editor && JSON.stringify(editor.initialRows) !== JSON.stringify(editor.rows));
  const editorValidationCode = editor ? detailNumberError(editor.rows) ?? validateQuoteCalculationInputs(material, { 材质: material, 款式: style }, editor.rows) : null;
  const editorValidationError = editorValidationCode
    ? readableApiError(new ApiError(editorValidationCode, 400, editorValidationCode, null), "明细校验未通过，请检查后重试。")
    : null;
  const setEditorRows: Dispatch<SetStateAction<DetailRow[]>> = (updater) => setEditor((current) => current ? { ...current, rows: typeof updater === "function" ? updater(current.rows) : updater } : current);
  const closeEditor = () => { setPicker(null); setEditor(null); };
  const openEditor = (group: string) => {
    const groupKeys = group === "半成品工费"
      ? ["链条明细", "配件明细"].filter((key) => isDetailGroupAllowed(style, material, key))
      : [group];
    const initialRows = rows.filter((row) => groupKeys.includes(row.groupKey));
    const draft = [...initialRows];
    if (canEditEditor && isKGoldPlainChainEditableGroup(group) && !draft.length) {
      draft.push({ id: crypto.randomUUID(), groupKey: group, sourceType: "custom", auxiliaryInfo: "", unitPrice: "", quantity: "1", subtotal: formatMoneyNumber(calculation?.breakdown[group] ?? 0), note: "" });
    }
    setEditor({ group, groupKeys, initialRows, rows: draft });
  };
  const applyEditor = () => {
    if (!editor || !editorChanged || !canEditEditor || saving || editorValidationError) return;
    setRows((current) => [...current.filter((row) => !editor.groupKeys.includes(row.groupKey)), ...editor.rows]);
    if (editor.initialRows.some((row) => row.groupKey === CASTING_FEE_GROUP) && !editor.rows.some((row) => row.groupKey === CASTING_FEE_GROUP)) onCastingFeeDeleted();
    setDirty(true);
    closeEditor();
  };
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
  const renderedGroups = isSalesView || !activeQuoterGroup
    ? shown
    : shown.filter((groupKey) => groupKey === activeQuoterGroup);
  const sectionTitle = groupFilter?.length === 1
    ? groupLabel(groupFilter[0]!)
    : "报价明细";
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
      {showQuoterFormula && <QuoterCostFormula calculation={calculation} rows={rows} material={material} editableGroups={formulaEditableGroups} requiredCostItems={formulaCostItems} onEditGroup={loaded && !loadError ? openEditor : undefined} />}
      {loadError && (!showDetailSection || (catalogQuote && !isSalesView)) && <button type="button" onClick={onRetryLoad} className="rounded border border-border bg-white px-3 py-2 text-sm text-brand">重试加载</button>}
      <div className={showDetailSection && (!catalogQuote || isSalesView) ? "min-w-0 overflow-hidden rounded-lg border border-border bg-white" : "hidden"}>
        <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
          <h3 className="text-sm font-semibold text-ink">{sectionTitle}</h3>
          <div className="relative flex items-center gap-3 text-xs text-muted">
            <span className={loadError ? "text-danger" : undefined}>
              {loadError
                ? notificationErrors ? null : loadError
                : loaded
                  ? saving
                    ? "保存中..."
                    : dirty
                      ? "有未保存修改"
                      : (message ?? "已加载")
                  : <LoadingStatus>正在加载明细...</LoadingStatus>}
            </span>
            {loadError && <button type="button" onClick={onRetryLoad} className="h-8 rounded border border-[#e6aa9c] bg-white px-2 text-[11px] font-semibold text-danger hover:bg-danger-surface">重试加载</button>}
            {groupFilter && (
              <button type="button" disabled={!canEditRows || !loaded || !dirty || saving} onClick={() => void onSave()} className="inline-flex h-9 items-center rounded-md border border-border-strong px-3 text-sm font-semibold text-brand disabled:cursor-not-allowed disabled:opacity-50">
                {saving ? "保存中..." : "保存"}
              </button>
            )}
            {!catalogQuote && <button ref={detailMenuButtonRef} type="button" disabled={!canEditRows || !loaded || allowedGroups.every((groupKey) => groups.has(groupKey))} onClick={() => setDetailMenuOpen((open) => !open)} className="inline-flex h-9 items-center gap-2 rounded-md border border-border-strong px-3 text-sm font-semibold text-brand disabled:cursor-not-allowed disabled:opacity-50">
              <Plus size={15} />
              {groupFilter?.length === 1 ? `添加${groupLabel(groupFilter[0]!)}` : "添加明细"}
            </button>}
            {!catalogQuote && detailMenuOpen && (
              <div className="absolute right-0 top-11 z-20 min-w-44 rounded-md border border-border bg-white p-1 shadow-lg">
                {allowedGroups.filter((groupKey) => !groups.has(groupKey)).map((groupKey) => (
                  <button key={groupKey} type="button" onClick={() => isSalesView ? openReferencePicker(groupKey) : addCustomRow(groupKey)} className="block w-full rounded px-3 py-2 text-left text-sm text-text hover:bg-brand-surface">
                    {groupLabel(groupKey)}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {isSalesView && (
          <div className="space-y-3 border-b border-border-subtle px-4 py-3">
            <QuoterCostFormula calculation={calculation} rows={rows} material={material} editableGroups={formulaEditableGroups} requiredCostItems={formulaCostItems} onEditGroup={loaded && !loadError ? openEditor : undefined} embedded />
          </div>
        )}
        {!catalogQuote && !isSalesView && shown.length > 0 && (
          <div className="flex gap-1 overflow-x-auto border-b border-border-subtle bg-surface-muted px-4 py-2" role="tablist" aria-label="报价员明细分组">
            {shown.map((groupKey) => (
              <button key={groupKey} type="button" role="tab" aria-selected={activeQuoterGroup === groupKey} onClick={() => setActiveQuoterGroup(groupKey)} className={`shrink-0 rounded-md px-3 py-2 text-xs font-semibold transition ${activeQuoterGroup === groupKey ? "bg-brand-surface text-brand" : "text-muted hover:bg-white hover:text-text"}`}>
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
            if (editor) setEditorRows((current) => applyReferencePickerSelection(current, records, picker.groupKey, material, picker.rowId));
            else {
              setRows((current) => applyReferencePickerSelection(current, records, picker.groupKey, material, picker.rowId));
              setDirty(true);
            }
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
      {editor && <QuoteDetailEditorDialog title={editor.group === "半成品工费" ? "半成品工费明细" : groupLabel(editor.group)} changed={editorChanged} canApply={canEditEditor} saving={saving} validationError={editorValidationError} onCancel={closeEditor} onApply={applyEditor}>
        {editor.groupKeys.map((groupKey) => <QuoteDetailGroup key={groupKey} groupKey={groupKey} groupRows={editor.rows.filter((row) => row.groupKey === groupKey)} material={material} setRows={setEditorRows} setDirty={() => {}} setPicker={setPicker} canEdit={canEditEditor} isSalesView={isSalesView} createCastingRow={createCastingRow} hideTitle />)}
      </QuoteDetailEditorDialog>}
    </>
  );
}
