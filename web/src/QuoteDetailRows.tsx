import { useDetailErrorNotification } from './DetailErrorNotifications';
import { useOperationNotify } from './OperationCenter';
import { useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { matchingDetailRows } from "../../shared/detail-row-match";
import { calculateCastingWeight, calculateQuoteCost, formatCalculationNumber, quoteCostFieldsWithDerivedWeight, validateQuoteCalculationInputs, type QuoteCalculation } from "../../shared/quote-calculation";
import type { ReferenceTableRecord } from "./ReferenceTableModal";
import { QuoteDetailContent } from "./QuoteDetailContent";
import {
  CASTING_FEE_GROUP,
  detailNumberError,
  groupLabel,
  type DetailRow,
  type PickerState,
  type QuoteDetailProps,
} from "./quote-detail-model";
import {
  castingFeeRowForWeight,
  initialRows,
  normalizeLoadedRow,
  syncCastingFeeRowForWeight,
  withCastingFeeRow,
} from "./quote-detail-reference";
import { ApiError, requestJson } from "./apiClient";
import { readableApiError } from "./errorMessages";
import { runMutationWithReadReconciliation } from "./mutationReconcile";

type Props = QuoteDetailProps;

const LABOR_MATERIAL_ENDPOINTS = new Set(["/api/labor-fee-confirmations", "/api/supplier-contracts"]);

function laborMaterialParams(endpointBase: string, material: string, style: string) {
  if (!LABOR_MATERIAL_ENDPOINTS.has(endpointBase)) return {};
  return {
    ...(material ? { material } : {}),
    ...(style ? { style } : {}),
  };
}

export function QuoteDetailRows({
  quoteId,
  material,
  style,
  recognitionResult,
  recognitionDetails,
  onSaveStateChange,
  canConfigureReferenceTables,
  canEdit,
  isSalesView,
  onCalculationChange,
  calculationFieldOverrides,
  groupFilter,
  showQuoterFormula = false,
  showDetailSection = true,
  syncRows,
  syncMarksDirty = false,
  syncSourceRecordId,
  onSyncSaved,
  endpointBase = '/api/quotes',
}: Props) {
  const [rows, setRows] = useState<DetailRow[]>(() =>
    initialRows(recognitionResult, recognitionDetails, material, style, calculationFieldOverrides?.倒模重量 === undefined ? undefined : String(calculationFieldOverrides.倒模重量 ?? "")),
  );
  const [loaded, setLoaded] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  useDetailErrorNotification(loadError, "明细加载失败");
  const notify = useOperationNotify();
  const [reloadKey, setReloadKey] = useState(0);
  const [picker, setPicker] = useState<PickerState | null>(null);
  const [calculation, setCalculation] = useState<QuoteCalculation | null>(null);
  const castingFeeDeletedRef = useRef(false);
  const loadedCastingWeightRef = useRef<string | null>(null);
  const detailRequestRef = useRef(0);
  const requestRef = useRef(0);
  const rowsRef = useRef(rows);
  const initialRecognitionRef = useRef({ recognitionResult, recognitionDetails, currentWeight: calculationFieldOverrides?.倒模重量 });
  const canEditRows = canEdit && loaded && !loadError;
  const matchingRows = useMemo(() => matchingDetailRows(rows, material, style), [material, rows, style]);
  const matchingRowsRef = useRef(matchingRows);
  const changeSeqRef = useRef(0);

  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);
  useEffect(() => {
    matchingRowsRef.current = matchingRows;
  }, [matchingRows]);
  useEffect(() => {
    initialRecognitionRef.current = { recognitionResult, recognitionDetails, currentWeight: calculationFieldOverrides?.倒模重量 };
  }, [calculationFieldOverrides?.倒模重量, recognitionDetails, recognitionResult]);

  const formulaCalculation = useMemo(() => calculation
    ? calculateQuoteCost(material, quoteCostFieldsWithDerivedWeight(calculation.inputs.fields, material, style, matchingRows, calculationFieldOverrides), matchingRows)
    : null,
  [calculation, calculationFieldOverrides, matchingRows, material, style]);
  const createCastingRow = () => {
    const weight = calculateCastingWeight(
      formulaCalculation?.inputs.fields ?? { ...calculationFieldOverrides, 识别结果: recognitionResult },
    );
    return castingFeeRowForWeight(formatCalculationNumber(weight)) ?? {
      id: crypto.randomUUID(),
      groupKey: CASTING_FEE_GROUP,
      sourceType: "custom" as const,
      auxiliaryInfo: "",
      unitPrice: "",
      quantity: "1",
      subtotal: "",
      note: "",
    };
  };
  const currentCastingWeight = useMemo(() => {
    const fields = {
      ...(calculation?.inputs.fields ?? {}),
      ...calculationFieldOverrides,
      识别结果: recognitionResult,
    };
    return formatCalculationNumber(calculateCastingWeight(fields));
  }, [calculation?.inputs.fields, calculationFieldOverrides, recognitionResult]);

  useEffect(() => {
    if (!loaded) return;
    if (loadedCastingWeightRef.current === null) {
      loadedCastingWeightRef.current = currentCastingWeight;
      return;
    }
    if (loadedCastingWeightRef.current === currentCastingWeight) return;
    loadedCastingWeightRef.current = currentCastingWeight;
    castingFeeDeletedRef.current = false;
    if (!currentCastingWeight) return;
    if (!castingFeeDeletedRef.current)
      setRows((current) => syncCastingFeeRowForWeight(current, currentCastingWeight, true, material, style));
    setDirty(true);
  }, [currentCastingWeight, loaded, material, style]);
  useEffect(() => {
    if (formulaCalculation) onCalculationChange?.(formulaCalculation);
  }, [formulaCalculation, onCalculationChange]);
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const requestId = ++detailRequestRef.current;
    setLoadError(null);
    loadedCastingWeightRef.current = null;
    const detailParams = new URLSearchParams({
      ...laborMaterialParams(endpointBase, material, style),
      ...(reloadKey ? { reload: String(reloadKey) } : {}),
    });
    requestJson<{
      initialized?: boolean;
      rows?: DetailRow[];
      castingFeeSuppressed?: boolean;
      castingFeeRepaired?: boolean;
      calculation?: QuoteCalculation;
    }>(`${endpointBase}/${encodeURIComponent(quoteId)}/detail-rows${detailParams.toString() ? `?${detailParams}` : ''}`, { signal: controller.signal })
      .then((body) => {
        if (cancelled || requestId !== detailRequestRef.current) return;
        const preserveQuoteRows = endpointBase === "/api/quotes"
          && Boolean(body.initialized || body.rows !== undefined || body.calculation);
        const loadedRows = preserveQuoteRows || body.initialized || (body.rows?.length ?? 0) > 0
          ? (body.rows ?? []).map((row) => normalizeLoadedRow(row, material))
          : initialRows(initialRecognitionRef.current.recognitionResult, initialRecognitionRef.current.recognitionDetails, material, style, initialRecognitionRef.current.currentWeight === undefined ? undefined : String(initialRecognitionRef.current.currentWeight ?? ""));
        castingFeeDeletedRef.current = Boolean(body.castingFeeSuppressed);
        const nextRows = withCastingFeeRow(
          loadedRows,
          initialRecognitionRef.current.recognitionResult,
          !preserveQuoteRows && !body.castingFeeSuppressed,
          material,
          style,
          initialRecognitionRef.current.currentWeight === undefined ? undefined : String(initialRecognitionRef.current.currentWeight ?? ""),
        );
        setRows(nextRows);
        // Quote reads own saved rows; labor and contract initialization stays unchanged.
        setDirty(false);
        const visibleRows = matchingDetailRows(nextRows, material, style);
        if (body.calculation) {
          loadedCastingWeightRef.current = formatCalculationNumber(calculateCastingWeight({
            ...body.calculation.inputs.fields,
            识别结果: body.calculation.inputs.fields.识别结果 ?? initialRecognitionRef.current.recognitionResult,
          }));
          const nextCalculation = calculateQuoteCost(
            material,
            quoteCostFieldsWithDerivedWeight(body.calculation.inputs.fields, material, style, visibleRows),
            visibleRows,
          );
          setCalculation(nextCalculation);
          onCalculationChange?.(nextCalculation);
        }
      })
      .catch((error) => {
        if (!cancelled && requestId === detailRequestRef.current && !(error instanceof DOMException && error.name === "AbortError"))
          setLoadError(readableApiError(error, "加载明细失败，请稍后重试。"));
      })
      .finally(() => {
        if (!cancelled && requestId === detailRequestRef.current) setLoaded(true);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  // Overlay material/style must not refetch stored rows or drop unmatched drafts before save.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- material/style are unsaved overlays
  }, [quoteId, endpointBase, onCalculationChange, reloadKey]);
  useEffect(() => {
    if (!loaded || !syncRows) return;
    const nextRows = withCastingFeeRow(
      matchingDetailRows(syncRows, material, style),
      recognitionResult,
      false,
      material,
      style,
    );
    setRows(nextRows);
    // Jewelry sync apply persists server-side; labor preview must stay dirty until the user saves.
    setDirty(syncMarksDirty);
  }, [loaded, material, style, recognitionResult, syncMarksDirty, syncRows]);

  const pickerGroupKey = picker?.groupKey;
  const pickerPage = picker?.page ?? 1;
  const pickerSearch = picker?.search ?? "";
  const pickerCascadeFilters = picker?.cascadeFilters;
  const pickerColumnFilters = picker?.columnFilters;
  const pickerSortField = picker?.sortField ?? "";
  const pickerSortDirection = picker?.sortDirection ?? "asc";
  const pickerRefreshKey = picker?.refreshKey ?? 0;
  useEffect(() => {
    if (!pickerGroupKey) return;
    const requestId = ++requestRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const params = new URLSearchParams({
        page: String(pickerPage),
        pageSize: "30",
        previewMaterial: material,
        previewStyle: style,
        ...(pickerSearch.trim() ? { search: pickerSearch.trim() } : {}),
        ...(pickerCascadeFilters?.length ? { filters: JSON.stringify(pickerCascadeFilters) } : {}),
        ...(pickerColumnFilters?.length ? { columnFilters: JSON.stringify(pickerColumnFilters) } : {}),
        ...(pickerSortField ? { sortField: pickerSortField, sortDirection: pickerSortDirection } : {}),
      });
      requestJson<{
        category?: string;
        records?: ReferenceTableRecord[];
        page?: number;
        pageSize?: number;
        total?: number;
        columns?: string[];
        availableColumns?: string[];
        filterFields?: Array<{ label: string; type: "text" | "select" | "number" | "image" | "date"; options: string[] }>;
        hiddenColumns?: string[];
      }>(`${endpointBase}/${encodeURIComponent(quoteId)}/references/${encodeURIComponent(pickerGroupKey)}?${params}`, { signal: controller.signal })
        .then((body) => {
          if (requestId !== requestRef.current) return;
          setPicker((current) => current ? {
            ...current,
            category: body.category ?? current.category,
            records: body.records ?? [],
            page: body.page ?? current.page,
            pageSize: body.pageSize ?? current.pageSize,
            total: body.total ?? 0,
            columns: body.columns?.length ? body.columns : current.columns,
            availableColumns: body.availableColumns?.length ? body.availableColumns : current.availableColumns,
            filterFields: body.filterFields?.length ? body.filterFields : current.filterFields,
            hiddenColumns: body.hiddenColumns ?? [],
            loading: false,
            error: null,
          } : current);
        })
        .catch((error) => {
          if (error instanceof DOMException && error.name === "AbortError") return;
          if (requestId === requestRef.current)
            setPicker((current) => current ? {
              ...current,
              loading: false,
              error: readableApiError(error, "加载参考表失败，请稍后重试。"),
            } : current);
        });
    }, 220);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [endpointBase, material, pickerCascadeFilters, pickerColumnFilters, pickerGroupKey, pickerPage, pickerRefreshKey, pickerSearch, pickerSortDirection, pickerSortField, quoteId, style]);

  const setDisplayedRows = (updater: SetStateAction<DetailRow[]>) => {
    setRows((current) => {
      const displayed = matchingDetailRows(current, material, style);
      const nextDisplayed = typeof updater === "function" ? updater(displayed) : updater;
      const displayedIds = new Set(displayed.map((row) => row.id));
      const unmatched = current.filter((row) => !displayedIds.has(row.id));
      return unmatched.length ? [...unmatched, ...nextDisplayed] : nextDisplayed;
    });
  };
  const saveRows = async (nextRows: DetailRow[] = matchingRowsRef.current) => {
    const numberError = detailNumberError(nextRows);
    if (numberError) throw new ApiError(numberError, 400, numberError, null);
    const snapshot = JSON.stringify(nextRows);
    setSaving(true);
    try {
      const mutate = () => requestJson<{ rows?: DetailRow[]; castingFeeSuppressed?: boolean; calculation?: QuoteCalculation }>(
          `${endpointBase}/${encodeURIComponent(quoteId)}/detail-rows`,
          {
            method: "PUT",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              rows: nextRows,
              castingFeeSuppressed: castingFeeDeletedRef.current && !nextRows.some((row) => row.groupKey === CASTING_FEE_GROUP),
              ...laborMaterialParams(endpointBase, material, style),
              ...(syncSourceRecordId ? { syncSourceRecordId } : {}),
            }),
          },
        );
      // Rows alone cannot prove a notes transaction succeeded. A retry is safe.
      const body = syncSourceRecordId ? await mutate() : await runMutationWithReadReconciliation(
        mutate,
        () => {
          const reconcileParams = new URLSearchParams(laborMaterialParams(endpointBase, material, style));
          return requestJson<{ rows?: DetailRow[]; castingFeeSuppressed?: boolean; calculation?: QuoteCalculation }>(
            `${endpointBase}/${encodeURIComponent(quoteId)}/detail-rows${reconcileParams.toString() ? `?${reconcileParams}` : ""}`,
          );
        },
        (current) => JSON.stringify(current.rows ?? []) === snapshot,
      );
      if (JSON.stringify(matchingRowsRef.current) === snapshot) {
        castingFeeDeletedRef.current = Boolean(body.castingFeeSuppressed);
        setRows(withCastingFeeRow(
          matchingDetailRows((body.rows ?? nextRows).map((row) => normalizeLoadedRow(row, material)), material, style),
          recognitionResult,
          endpointBase !== "/api/quotes" && !body.castingFeeSuppressed,
          material,
          style,
          calculationFieldOverrides?.倒模重量 === undefined ? undefined : String(calculationFieldOverrides.倒模重量 ?? ""),
        ));
        setDirty(false);
        if (syncSourceRecordId) onSyncSaved?.();
        if (body.calculation) {
          setCalculation(body.calculation);
          onCalculationChange?.(body.calculation);
        }
        setMessage("已保存并留档");
      }
      return true;
    } finally {
      setSaving(false);
    }
  };
  const saveRowsRef = useRef(saveRows);
  saveRowsRef.current = saveRows;
  const validateRowsRef = useRef<() => string | null>(() => null);
  validateRowsRef.current = () => detailNumberError(matchingRowsRef.current) ?? validateQuoteCalculationInputs(
    material,
    formulaCalculation?.inputs.fields ?? {
      ...(calculation?.inputs.fields ?? {}),
      ...calculationFieldOverrides,
      材质: material,
      款式: style,
      识别结果: recognitionResult,
    },
    matchingRowsRef.current,
  );
  useEffect(() => {
    if (!loaded || !dirty) return;
    changeSeqRef.current += 1;
  }, [dirty, loaded, rows]);
  useEffect(() => {
    const canSave = canEditRows && loaded && (dirty || matchingRows.length !== rows.length || Boolean(syncSourceRecordId))
    onSaveStateChange?.({
      canSave,
      saving,
      save: () => saveRowsRef.current(),
      validate: () => validateRowsRef.current(),
      loadError,
      changeSeq: changeSeqRef.current,
      dirtyLabels: canSave ? [...new Set(matchingRows.map((row) => groupLabel(row.groupKey)))].sort((a, b) => a.localeCompare(b, 'zh-CN')) : [],
    });
  }, [canEditRows, dirty, loadError, loaded, matchingRows, onSaveStateChange, rows, saving, syncSourceRecordId]);

  return (
    <QuoteDetailContent
      material={material}
      style={style}
      rows={matchingRows}
      setRows={setDisplayedRows}
      setDirty={setDirty}
      loaded={loaded}
      dirty={dirty}
      saving={saving}
      message={message}
      loadError={loadError}
      canEditRows={canEditRows}
      isSalesView={isSalesView}
      groupFilter={groupFilter}
      showQuoterFormula={showQuoterFormula}
      showDetailSection={showDetailSection}
      canConfigureReferenceTables={canConfigureReferenceTables}
      calculation={formulaCalculation}
      onSave={() => saveRowsRef.current().catch((reason) => { notify("failure", "保存明细失败", readableApiError(reason, "请稍后重试。")); return false; })}
      onRetryLoad={() => { setLoaded(false); setReloadKey((key) => key + 1); }}
      picker={picker}
      setPicker={setPicker}
      createCastingRow={createCastingRow}
      onCastingFeeDeleted={() => { castingFeeDeletedRef.current = true; }}
    />
  );
}
