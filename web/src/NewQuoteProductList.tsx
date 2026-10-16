import { ImagePlus } from "lucide-react";
import type { ChangeEvent } from "react";
import { useImagePreview } from "./ImagePreview";
import type { ImportedProduct } from "./quoteImport";
import { NewQuoteProductCard, type FieldErrors } from "./NewQuoteProductCard";
import { useNewQuoteProductSort } from "./useNewQuoteProductSort";
import { NewQuoteProductDragPreview } from "./NewQuoteProductDragPreview";
import type { ProductDropTarget } from "./newQuoteProductOrder";

export function NewQuoteProductList({
  products,
  fieldErrors,
  pasteTargetProductId,
  onChange,
  onRemove,
  onRemoveImage,
  onAddImages,
  onPasteTargetChange,
  preRecognitionFor,
  onPreRecognize,
  onReorder,
  sortingEnabled = true,
}: {
  products: ImportedProduct[];
  fieldErrors: Record<string, FieldErrors>;
  pasteTargetProductId: string | null;
  onChange: (id: string, patch: Partial<ImportedProduct>) => void;
  onRemove: (id: string) => void;
  onRemoveImage: (productId: string, imageId: string) => void;
  onAddImages: (productId: string, event: ChangeEvent<HTMLInputElement>) => void;
  onPasteTargetChange: (productId: string, active: boolean) => void;
  preRecognitionFor: (productId: string) => {
    label: string;
    hint: string;
    failed: boolean;
    disabled: boolean;
    running: boolean;
  };
  onPreRecognize: (product: ImportedProduct) => void;
  onReorder: (sourceId: string, target: ProductDropTarget) => void;
  sortingEnabled?: boolean;
}) {
  const { open } = useImagePreview();
  const sort = useNewQuoteProductSort(products, sortingEnabled, onReorder);
  const draggedIndex = products.findIndex((product) => product.id === sort.drag?.id);
  const draggedProduct = products[draggedIndex];
  const previewProductImage = (productIndex: number, imageIndex: number) => {
    const flat = products.flatMap((product, nextProductIndex) =>
      product.images.map((image, nextImageIndex) => ({ image, productIndex: nextProductIndex, imageIndex: nextImageIndex })),
    );
    const current = flat.findIndex(
      (item) => item.productIndex === productIndex && item.imageIndex === imageIndex,
    );
    if (current < 0) return;
    open(flat.map((item) => item.image), current);
  };
  return (
    <>
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-[#2e4640]">产品清单</h3>
      </div>
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{sort.announcement}</span>
      {products.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#d9e4e1] px-5 py-12 text-center">
          <ImagePlus size={26} className="mx-auto text-[#8aaba0]" />
          <p className="mt-3 text-sm font-medium text-[#52645c]">还没有产品</p>
        </div>
      ) : (
        <div ref={sort.listRef} data-product-sorting={Boolean(sort.drag)} className="grid gap-3">
          {products.map((product, index) => {
            const recognition = preRecognitionFor(product.id)
            return (
            <div key={product.id} data-product-sort-item={product.id} className={`relative ${sort.drag?.id === product.id ? 'opacity-40' : ''}`}>
              {sort.drag?.target?.id === product.id && <span data-product-drop-indicator className={`pointer-events-none absolute left-0 right-0 z-10 h-0.5 rounded bg-brand ${sort.drag.target.after ? '-bottom-2' : '-top-2'}`} />}
            <NewQuoteProductCard
              index={index}
              product={product}
              errors={fieldErrors[product.id] ?? {}}
              onChange={(patch) => onChange(product.id, patch)}
              onRemove={() => onRemove(product.id)}
              onRemoveImage={(imageId) => onRemoveImage(product.id, imageId)}
              onAddImages={(event) => onAddImages(product.id, event)}
              onPreview={(imageIndex) => previewProductImage(index, imageIndex)}
              isPasteTarget={!sort.drag && pasteTargetProductId === product.id}
              onPasteTargetChange={(active) => onPasteTargetChange(product.id, active)}
              preRecognizeLabel={recognition.label}
              preRecognizeHint={recognition.hint}
              preRecognizeFailed={recognition.failed}
              preRecognizeDisabled={recognition.disabled}
              recognizing={recognition.running}
              onPreRecognize={() => onPreRecognize(product)}
              sorting={Boolean(sort.drag)}
              sortHandle={products.length > 1 ? {
                disabled: !sortingEnabled,
                onPointerDown: (event) => sort.start(event, product.id),
                onKeyDown: (event) => sort.keyDown(event, product.id),
              } : undefined}
            />
            </div>
            )
          })}
        </div>
      )}
      {sort.drag && draggedProduct && <NewQuoteProductDragPreview product={draggedProduct} index={draggedIndex} x={sort.drag.x} y={sort.drag.y} />}
    </>
  );
}
