import { ChangeEvent, useContext, useRef, type ButtonHTMLAttributes } from "react";
import { Eye, GripVertical, Plus, Trash2, X } from "lucide-react";
import { FieldSelect } from "./FieldSelect";
import { bindImageHover, useImagePreview } from "./ImagePreview";
import { MATERIAL_OPTIONS, STYLE_OPTIONS, normalizeMaterial, type ImportedProduct } from "./quoteImport";
import { NewQuoteCadField } from './NewQuoteCadField';
import { QuoteCadUploadPermission } from './quoteCadUploadPermission';

export type FieldName =
  | "images"
  | "productionRequirement"
  | "material"
  | "style"
  | "customer"
  | "sku"
  | "supplierNote";
export type FieldErrors = Partial<Record<FieldName, string>>;

export function NewQuoteProductCard({
  index,
  product,
  errors,
  onChange,
  onRemove,
  onRemoveImage,
  onAddImages,
  onPreview = () => {},
  isPasteTarget = false,
  onPasteTargetChange = () => {},
  preRecognizeLabel = "AI识别",
  preRecognizeHint = "",
  preRecognizeFailed = false,
  preRecognizeDisabled = false,
  recognizing = false,
  onPreRecognize,
  sortHandle,
  sorting = false,
}: {
  index: number;
  product: ImportedProduct;
  errors: FieldErrors;
  onChange: (patch: Partial<ImportedProduct>) => void;
  onRemove: () => void;
  onRemoveImage: (id: string) => void;
  onAddImages: (event: ChangeEvent<HTMLInputElement>) => void;
  onPreview?: (imageIndex: number) => void;
  isPasteTarget?: boolean;
  onPasteTargetChange?: (active: boolean) => void;
  preRecognizeLabel?: string;
  preRecognizeHint?: string;
  preRecognizeFailed?: boolean;
  preRecognizeDisabled?: boolean;
  recognizing?: boolean;
  onPreRecognize?: () => void;
  sortHandle?: Pick<ButtonHTMLAttributes<HTMLButtonElement>, "onPointerDown" | "onKeyDown" | "disabled">;
  sorting?: boolean;
}) {
  const imageInput = useRef<HTMLInputElement>(null);
  const canUploadCad = useContext(QuoteCadUploadPermission);
  const preview = useImagePreview();
  const singleImage = product.images.length === 1;
  const imageGrid = singleImage
    ? "grid-cols-[minmax(0,1fr)_44px] items-end"
    : "grid-cols-2";
  const labelClass = "mb-1.5 block text-xs font-semibold text-[#52645c]";
  const fieldClass = (field: FieldName) =>
    `w-full rounded-md border px-3 text-sm text-[#2e4640] outline-none ${errors[field] ? "border-[#d96953] bg-[#fffaf8] focus:border-[#d96953]" : "border-[#dce5e6] focus:border-[#6fb9aa] focus:ring-2 focus:ring-[#d9f3eb]"}`;
  return (
    <article
      data-product-id={product.id}
      onMouseEnter={() => { if (!sorting) onPasteTargetChange(true) }}
      onMouseLeave={() => onPasteTargetChange(false)}
      className={`relative rounded-lg border p-4 pl-12 shadow-[0_1px_2px_rgba(15,23,42,0.035)] ${isPasteTarget ? "border-[#087f68] bg-[#f7fcfa] shadow-[0_0_0_2px_rgba(8,127,104,0.12)]" : "border-[#dfe8e5] bg-white"}`}
    >
      <span data-product-number className="absolute left-3 top-5 grid size-7 place-items-center rounded-full bg-[#ecfaf4] text-sm font-semibold text-[#087f68]">
        {index + 1}
      </span>
      {sortHandle && (
        <button
          type="button"
          data-product-sort-handle={product.id}
          aria-label={`调整产品 ${index + 1} 顺序`}
          aria-keyshortcuts="ArrowUp ArrowDown"
          title="拖动调整顺序；聚焦后可用上下方向键移动"
          {...sortHandle}
          className="absolute left-2.5 top-[54px] grid size-8 touch-none cursor-grab select-none place-items-center rounded-md text-muted hover:bg-brand-surface hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-50"
        >
          <GripVertical size={18} aria-hidden="true" />
        </button>
      )}
      <button
        type="button"
        aria-label={`删除产品 ${index + 1}`}
        title={recognizing ? "识别完成前不能删除这一行。" : undefined}
        disabled={recognizing}
        onClick={onRemove}
        className="absolute right-3 top-3 grid size-8 place-items-center rounded-md text-[#8a979d] hover:bg-[#fff2ef] hover:text-[#a94a36] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:text-[#8a979d]"
      >
        <Trash2 size={16} />
      </button>
      <div className={`mt-0 grid gap-4 lg:grid-cols-[236px_minmax(0,1fr)] ${singleImage ? "lg:items-stretch" : "lg:items-start"}`}>
        <div className="flex min-h-0 flex-col">
          <span className="mb-1.5 hidden h-4 lg:block" aria-hidden="true" />
          <div className={`grid max-w-[236px] gap-2 ${imageGrid}`}>
            {product.images.map((image, imageIndex) => (
              <div
                key={image.id}
                className="group relative aspect-square overflow-hidden rounded-md border border-[#e0e8e5] bg-[#f5f8f7]"
              >
                <button
                  type="button"
                  aria-label={`放大查看 ${image.name}`}
                  onClick={() => onPreview(imageIndex)}
                  {...bindImageHover(preview, image)}
                  className="absolute inset-0 z-[1] cursor-zoom-in"
                >
                  <img
                    src={image.url}
                    alt={image.name}
                    className="size-full object-cover"
                    onError={(event) => {
                      event.currentTarget.style.display = "none";
                    }}
                  />
                  <span className="absolute inset-0 grid place-items-center bg-[#1f3038]/0 text-white opacity-0 transition group-hover:bg-[#1f3038]/25 group-hover:opacity-100">
                    <Eye size={24} />
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`移除 ${image.name}`}
                  onClick={() => onRemoveImage(image.id)}
                  className="absolute right-1 top-1 z-[2] grid size-6 place-items-center rounded bg-[#1f3038]/75 text-white opacity-0 transition group-hover:opacity-100"
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => imageInput.current?.click()}
              className="grid aspect-square place-items-center rounded-md border border-dashed border-[#9bcfc0] text-[#087f68] hover:bg-[#ecfaf4]"
            >
              <Plus size={18} />
              <span className="sr-only">添加或粘贴图片</span>
            </button>
            <input
              ref={imageInput}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={onAddImages}
            />
          </div>
          {errors.images ? (
            <p className="mt-2 text-xs text-[#a94a36]">{errors.images}</p>
          ) : null}
          {canUploadCad && <div className="mt-3"><NewQuoteCadField images={product.cadImages ?? []} onChange={(cadImages) => onChange({ cadImages })} /></div>}
        </div>
        <div className="grid h-full gap-3 pr-8 md:grid-cols-[minmax(0,1fr)_minmax(11rem,13rem)_minmax(11rem,13rem)] md:items-stretch">
          <div className="flex min-h-0 flex-col">
            <div className="mb-1.5 flex h-4 items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#52645c]">
                补充描述 <em className="not-italic text-[#c15c46]">*</em>
              </span>
              {onPreRecognize ? (
                <button
                  type="button"
                  disabled={preRecognizeDisabled}
                  onClick={onPreRecognize}
                  className="inline-flex h-4 shrink-0 items-center rounded-md bg-brand px-1.5 text-xs leading-4 font-semibold text-white hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {preRecognizeLabel}
                </button>
              ) : null}
            </div>
            <textarea
              aria-label="补充描述"
              aria-invalid={Boolean(errors.productionRequirement)}
              readOnly={recognizing}
              title={recognizing ? "识别完成前不能修改补充描述。" : undefined}
              value={product.productionRequirement}
              onChange={(event) =>
                onChange({ productionRequirement: event.target.value })
              }
              rows={5}
              placeholder="例如：厚银、白金、电镀颜色、石头品质等"
              className={`${fieldClass("productionRequirement")} min-h-[150px] flex-1 resize-none py-2 read-only:cursor-not-allowed read-only:bg-[#f6f8f7] read-only:text-[#52645c]`}
            />
            {preRecognizeHint ? (
              <p className={`mt-1.5 text-xs ${preRecognizeFailed ? "text-[#a94a36]" : "text-[#5f746c]"}`}>{preRecognizeHint}</p>
            ) : null}
            {errors.productionRequirement ? (
              <p className="mt-1.5 text-xs text-[#a94a36]">
                {errors.productionRequirement}
              </p>
            ) : null}
          </div>
          <div className="grid min-h-0 grid-cols-1 gap-3 sm:grid-cols-2 md:col-span-2">
          <div className="grid content-start grid-cols-2 gap-3">
            <label>
              <span className={labelClass}>
                材质 <em className="not-italic text-[#c15c46]">*</em>
              </span>
              <FieldSelect
                ariaLabel="材质"
                value={product.material}
                options={MATERIAL_OPTIONS}
                emptyLabel="请选择"
                searchable
                clipboard
                invalid={Boolean(errors.material)}
                size="sm"
                onChange={(value) => onChange({ material: normalizeMaterial(value) })}
              />
              {errors.material ? (
                <p className="mt-1.5 text-xs text-[#a94a36]">{errors.material}</p>
              ) : null}
            </label>
            <label>
              <span className={labelClass}>
                款式 <em className="not-italic text-[#c15c46]">*</em>
              </span>
              <FieldSelect
                ariaLabel="款式"
                value={product.style}
                options={STYLE_OPTIONS}
                emptyLabel="请选择"
                searchable
                clipboard
                invalid={Boolean(errors.style)}
                size="sm"
                onChange={(value) => onChange({ style: value })}
              />
              {errors.style ? (
                <p className="mt-1.5 text-xs text-[#a94a36]">{errors.style}</p>
              ) : null}
            </label>
          </div>
          <div className="grid content-start grid-cols-2 gap-3">
            <label>
              <span className={labelClass}>
                客户名称 <em className="not-italic text-[#c15c46]">*</em>
              </span>
              <input
                aria-invalid={Boolean(errors.customer)}
                value={product.customer}
                onChange={(event) => onChange({ customer: event.target.value })}
                className={`${fieldClass("customer")} h-9`}
              />
              {errors.customer ? (
                <p className="mt-1.5 text-xs text-[#a94a36]">{errors.customer}</p>
              ) : null}
            </label>
            <label>
              <span className={labelClass}>
                SKU
              </span>
              <input
                aria-invalid={Boolean(errors.sku)}
                value={product.sku ?? ''}
                maxLength={200}
                onChange={(event) => onChange({ sku: event.target.value })}
                className={`${fieldClass("sku")} h-9`}
              />
              {errors.sku ? (
                <p className="mt-1.5 text-xs text-[#a94a36]">{errors.sku}</p>
              ) : null}
            </label>
          </div>
          <label className="flex min-h-0 flex-col sm:col-span-2">
            <span className={labelClass}>供应商备注 <span className="font-normal text-[#84928b]">（选填）</span></span>
            <textarea
              aria-label="供应商备注"
              aria-invalid={Boolean(errors.supplierNote)}
              value={product.supplierNote ?? ''}
              maxLength={2000}
              rows={3}
              placeholder="填写给供应商的补充说明"
              onChange={(event) => onChange({ supplierNote: event.target.value })}
              className={`${fieldClass("supplierNote")} min-h-[90px] flex-1 resize-y py-2`}
            />
            {errors.supplierNote ? <p className="mt-1.5 text-xs text-[#a94a36]">{errors.supplierNote}</p> : null}
          </label>
          </div>
        </div>
      </div>
    </article>
  );
}
