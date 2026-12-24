import { ChangeEvent, useCallback, useContext, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  ImportedProduct,
  bulkQuoteCreateConfirmMessage,
  limitDraftImages,
  parseExcelProducts,
  productsFromFiles,
  releaseDraftImage,
  releaseProductImages,
} from "./quoteImport";
import { ConfirmDialog } from "./ConfirmDialog";
import { IMAGE_TOO_SMALL_IGNORED_MESSAGE, IMAGE_TOO_SMALL_MESSAGE, MAX_IMAGE_UPLOAD_BYTES, MAX_IMAGE_UPLOAD_LABEL } from "./uploadLimits";
import {
  clipboardImageFiles,
  IMAGE_FILE_UNREADABLE_IGNORED_MESSAGE,
  IMAGE_FILE_UNREADABLE_MESSAGE,
  inspectAndSnapshotImageFile,
  MAX_QUOTE_PRODUCT_IMAGES,
} from "./quoteProductImages";
import { MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from "../../shared/upload-limits";
import type { FieldErrors, FieldName } from "./NewQuoteProductCard";
import { NewQuoteImportPanel } from "./NewQuoteImportPanel";
import { NewQuoteModalChrome, type ImportTab } from "./NewQuoteModalChrome";
import { NewQuoteModalFooter } from "./NewQuoteModalFooter";
import { NewQuoteProductList } from "./NewQuoteProductList";
import { isPreRecognitionRunning, PRE_RECOGNITION_SUBMIT_BLOCKED, preRecognitionButtonLabel, preRecognitionHint } from "./preRecognition";
import { usePreRecognition } from "./usePreRecognition";
import { reorderProducts } from './newQuoteProductOrder';
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus';
import { useNewQuoteSubmit } from './useNewQuoteSubmit';
import { QuoteCreationFeedback } from './QuoteCreationFeedback';
import type { QuoteCreationSubmit } from './quoteCreationResult';
import { QUOTE_CAD_UPLOAD_FORBIDDEN, QuoteCadUploadPermission } from './quoteCadUploadPermission';

export function NewQuoteModal({
  onClose,
  onSubmit,
}: {
  onClose: () => void;
  onSubmit: QuoteCreationSubmit;
}) {
  const canUploadCad = useContext(QuoteCadUploadPermission);
  const [tab, setTab] = useState<ImportTab>("single");
  const [pasteHover, setPasteHover] = useState(false);
  const [products, setProducts] = useState<ImportedProduct[]>([]);
  const [error, setError] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, FieldErrors>>(
    {},
  );
  const [pasteTargetProductId, setPasteTargetProductId] = useState<
    string | null
  >(null);
  const [parsingExcel, setParsingExcel] = useState(false);
  const productsRef = useRef<ImportedProduct[]>([]);
  const updateProductRef = useRef<(id: string, patch: Partial<ImportedProduct>) => void>(() => undefined);
  const recognition = usePreRecognition((clientProductId, description) => {
    updateProductRef.current(clientProductId, { productionRequirement: description });
  });
  const fileInput = useRef<HTMLInputElement>(null);
  const pasteTargetProductIdRef = useRef<string | null>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const grouping = tab === "multiple" ? "grouped" : "single";
  productsRef.current = products;
  const recognitionRunning = (productId: string) => {
    const row = recognition.rows[productId];
    return isPreRecognitionRunning(row?.status ?? "idle", Boolean(recognition.busyIds[productId]));
  };
  const submitBlockedReason = products.some((product) => recognitionRunning(product.id))
    ? PRE_RECOGNITION_SUBMIT_BLOCKED
    : "";
  const { bulkConfirmOpen, setBulkConfirmOpen, submit, submitting, result } = useNewQuoteSubmit({
    products, recognitionRunning, onSubmit, setProducts, setError, setFieldErrors,
  });
  const busy = parsingExcel || submitting;
  useNewQuoteDialogFocus(dialogRef, busy, onClose);

  useEffect(() => () => releaseProductImages(productsRef.current), []);
  useEffect(() => {
    if (submitBlockedReason) return;
    setError((current) => (current === PRE_RECOGNITION_SUBMIT_BLOCKED ? "" : current));
  }, [submitBlockedReason]);

  const appendFiles = useCallback(
    async (files: File[]) => {
      const imageFiles = files.filter((file) => file.type.startsWith("image/"));
      if (!imageFiles.length) {
        setError("请选择图片文件。");
        return;
      }
      const hasOversized = imageFiles.some(
        (file) => file.size > MAX_IMAGE_UPLOAD_BYTES,
      );
      const withinSize = imageFiles.filter(
        (file) => file.size <= MAX_IMAGE_UPLOAD_BYTES,
      );
      const inspected = await Promise.all(withinSize.map(inspectAndSnapshotImageFile));
      const validImageFiles = inspected
        .filter((item): item is { status: "ok"; file: File } => item.status === "ok")
        .map((item) => item.file);
      const hasTooSmall = inspected.some((item) => item.status === "too_small");
      const hasUnreadable = inspected.some((item) => item.status === "unreadable");
      const { files: filesForProducts, truncated } = limitDraftImages(
        validImageFiles,
        grouping === "grouped" ? MAX_QUOTE_PRODUCT_IMAGES : validImageFiles.length,
      );
      const messages = [
        hasOversized
          ? `图片不能超过${MAX_IMAGE_UPLOAD_LABEL}，已忽略超限文件。`
          : "",
        hasUnreadable
          ? (validImageFiles.length ? IMAGE_FILE_UNREADABLE_IGNORED_MESSAGE : IMAGE_FILE_UNREADABLE_MESSAGE)
          : "",
        hasTooSmall ? IMAGE_TOO_SMALL_IGNORED_MESSAGE : "",
        truncated ? "产品图片数量超出上限，已忽略多余文件。" : "",
      ].filter(Boolean);
      if (!validImageFiles.length) {
        setError(messages[0] || IMAGE_TOO_SMALL_MESSAGE);
        return;
      }
      if (messages.length) setError(messages.join(" "));
      setProducts((current) => [
        ...current,
        ...productsFromFiles(filesForProducts, grouping),
      ]);
      if (!messages.length) setError("");
    },
    [grouping],
  );

  const addFilesToProduct = useCallback(async (productId: string, files: File[]) => {
    const imageFiles = files.filter((file) => file.type.startsWith("image/"));
    if (!imageFiles.length) return;
    const hasOversized = imageFiles.some(
      (file) => file.size > MAX_IMAGE_UPLOAD_BYTES,
    );
    const withinSize = imageFiles.filter(
      (file) => file.size <= MAX_IMAGE_UPLOAD_BYTES,
    );
    const inspected = await Promise.all(withinSize.map(inspectAndSnapshotImageFile));
    const validImageFiles = inspected
      .filter((item): item is { status: "ok"; file: File } => item.status === "ok")
      .map((item) => item.file);
    const hasTooSmall = inspected.some((item) => item.status === "too_small");
    const hasUnreadable = inspected.some((item) => item.status === "unreadable");
    const available = Math.max(
      0,
      MAX_QUOTE_PRODUCT_IMAGES -
        (productsRef.current.find((product) => product.id === productId)?.images
          .length ?? 0),
    );
    const { files: filesToAdd, truncated } = limitDraftImages(
      validImageFiles,
      available,
    );
    const messages = [
      hasOversized
        ? `图片不能超过${MAX_IMAGE_UPLOAD_LABEL}，已忽略超限文件。`
        : "",
      hasUnreadable
        ? (validImageFiles.length ? IMAGE_FILE_UNREADABLE_IGNORED_MESSAGE : IMAGE_FILE_UNREADABLE_MESSAGE)
        : "",
      hasTooSmall ? IMAGE_TOO_SMALL_IGNORED_MESSAGE : "",
      truncated ? "产品图片数量超出上限，已忽略多余文件。" : "",
    ].filter(Boolean);
    if (!validImageFiles.length) {
      setError(messages[0] || IMAGE_TOO_SMALL_MESSAGE);
      return;
    }
    if (messages.length) setError(messages.join(" "));
    setProducts((current) =>
      current.map((product) =>
        product.id !== productId
          ? product
          : {
              ...product,
              images: [
                ...product.images,
                ...filesToAdd.map((file, index) => ({
                  id: `${Date.now()}-${index}-${file.name}`,
                  name: file.name,
                  url: URL.createObjectURL(file),
                  file,
                })),
              ],
            },
      ),
    );
    setFieldErrors((current) => ({
      ...current,
      [productId]: { ...current[productId], images: undefined },
    }));
    if (!messages.length) setError("");
  }, []);

  useEffect(() => {
    if (tab === "excel" || busy) return;
    const listener = (event: globalThis.ClipboardEvent) => {
      if (event.defaultPrevented) return;
      const files = clipboardImageFiles(event.clipboardData);
      if (!files.length) return;
      event.preventDefault();
      const productId = pasteTargetProductIdRef.current;
      if (
        productId &&
        productsRef.current.some((product) => product.id === productId)
      )
        addFilesToProduct(productId, files);
      else appendFiles(files);
    };
    window.addEventListener("paste", listener);
    return () => window.removeEventListener("paste", listener);
  }, [addFilesToProduct, appendFiles, tab, busy]);

  const importExcel = async (file?: File) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".xlsx")) {
      setError("仅支持 .xlsx 文件。请先将旧 .xls 文件另存为 .xlsx。");
      return;
    }
    if (file.size > MAX_EXCEL_IMPORT_BYTES) {
      setError(excelImportFileTooLargeMessage());
      return;
    }
    setParsingExcel(true);
    setError("");
    try {
      const result = await parseExcelProducts(file);
      if (!canUploadCad && result.products.some((product) => product.cadImages?.length)) {
        releaseProductImages(result.products);
        throw new Error(QUOTE_CAD_UPLOAD_FORBIDDEN);
      }
      setProducts((current) => [...current, ...result.products]);
      setWarnings(result.warnings);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Excel 导入失败，请检查模板。",
      );
    } finally {
      setParsingExcel(false);
    }
  };

  const updateProduct = (id: string, patch: Partial<ImportedProduct>) => {
    setProducts((current) =>
      current.map((product) =>
        product.id === id ? { ...product, ...patch } : product,
      ),
    );
    const changed = Object.keys(patch) as FieldName[];
    setFieldErrors((current) => ({
      ...current,
      [id]: {
        ...current[id],
        ...Object.fromEntries(changed.map((field) => [field, undefined])),
      },
    }));
  };
  updateProductRef.current = updateProduct;
  const recognizeProduct = async (product: ImportedProduct) => {
    const message = await recognition.start(product);
    if (product.images.length) return;
    setFieldErrors((current) => ({
      ...current,
      [product.id]: { ...current[product.id], images: message ?? undefined },
    }));
  };
  const removeProduct = (id: string) => {
    if (recognitionRunning(id)) return;
    if (pasteTargetProductIdRef.current === id) {
      pasteTargetProductIdRef.current = null;
      setPasteTargetProductId(null);
    }
    const removed = products.find((product) => product.id === id);
    if (removed) releaseProductImages([removed]);
    setProducts((current) => current.filter((product) => product.id !== id));
    setFieldErrors((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  };
  const removeImage = (productId: string, imageId: string) => {
    const image = products
      .find((product) => product.id === productId)
      ?.images.find((item) => item.id === imageId);
    if (image) releaseDraftImage(image);
    setProducts((current) =>
      current.map((product) =>
        product.id === productId
          ? {
              ...product,
              images: product.images.filter((image) => image.id !== imageId),
            }
          : product,
      ),
    );
  };
  const addImagesToProduct = (
    productId: string,
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    addFilesToProduct(productId, files);
  };
  const setPasteTarget = (productId: string, active: boolean) => {
    if (active) {
      pasteTargetProductIdRef.current = productId;
      setPasteTargetProductId(productId);
    } else if (pasteTargetProductIdRef.current === productId) {
      pasteTargetProductIdRef.current = null;
      setPasteTargetProductId(null);
    }
  };

  return (
    <div className="ui-overlay fixed inset-0 z-30 flex items-center justify-center p-4">
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-quote-title"
        className="ui-dialog flex max-h-[min(900px,calc(100vh-32px))] w-full max-w-[1120px] flex-col overflow-hidden rounded-xl border border-border bg-white shadow-2xl"
      >
        <NewQuoteModalChrome
          tab={tab}
          busy={busy}
          onClose={onClose}
          onTabChange={setTab}
        />
        <div id="new-quote-panel" role="tabpanel" aria-labelledby={`new-quote-tab-${tab}`} data-new-quote-scroll className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <QuoteCreationFeedback result={result} />
          <fieldset disabled={busy} className="min-w-0">
          <NewQuoteImportPanel
            tab={tab}
            busy={busy}
            pasteHover={pasteHover}
            onPasteHoverChange={setPasteHover}
            fileInput={fileInput}
            onImagesSelected={appendFiles}
            onExcelPaste={importExcel}
          />
          {error && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-md border border-danger-border bg-danger-surface px-3 py-2.5 text-sm text-danger"
            >
              <X size={16} className="mt-0.5 shrink-0" />
              {error}
            </div>
          )}
          {warnings.length > 0 && (
            <div className="mb-4 rounded-md border border-[#f0dfad] bg-warning-surface px-3 py-2.5 text-xs leading-5 text-[#846a21]">
              <p className="font-semibold">导入提示</p>
              {warnings.slice(0, 3).map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
              {warnings.length > 3 && (
                <p>另有 {warnings.length - 3} 条提示。</p>
              )}
            </div>
          )}
          <div className="mb-3 flex items-center justify-end">
            {parsingExcel && <span className="text-xs text-brand">正在读取 Excel...</span>}
          </div>
          <NewQuoteProductList
            products={products}
            fieldErrors={fieldErrors}
            pasteTargetProductId={pasteTargetProductId}
            onChange={updateProduct}
            onRemove={removeProduct}
            onRemoveImage={removeImage}
            onAddImages={addImagesToProduct}
            onPasteTargetChange={setPasteTarget}
            sortingEnabled={!busy && !bulkConfirmOpen}
            onReorder={(sourceId, target) => setProducts((current) => reorderProducts(current, sourceId, target))}
            preRecognitionFor={(productId) => {
              const row = recognition.rows[productId];
              const status = row?.status ?? "idle";
              const rowBusy = Boolean(recognition.busyIds[productId]);
              const running = isPreRecognitionRunning(status, rowBusy);
              return {
                label: preRecognitionButtonLabel(status, rowBusy),
                hint: row?.hint || preRecognitionHint(status),
                failed: status === "failed",
                disabled: running,
                running,
              };
            }}
            onPreRecognize={(product) => {
              void recognizeProduct(product);
            }}
          />
          </fieldset>
        </div>
        <NewQuoteModalFooter
          busy={busy}
          submitting={submitting}
          hasProducts={products.length > 0}
          submitBlockedReason={submitBlockedReason}
          onClose={onClose}
          onSubmit={() => submit()}
        />
      </section>
      {bulkConfirmOpen && (
        <ConfirmDialog
          title="确认批量提交"
          message={bulkQuoteCreateConfirmMessage(products.length) ?? ""}
          confirmLabel="继续提交"
          onConfirm={() => submit(true)}
          onCancel={() => setBulkConfirmOpen(false)}
        />
      )}
    </div>
  );
}
