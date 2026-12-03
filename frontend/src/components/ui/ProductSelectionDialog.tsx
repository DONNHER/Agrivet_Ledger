import { useEffect, useId, useRef, useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import { wholeSellingUnits } from '../../lib/domainRules';
import { formatPHP, resolveProductImage } from '../../lib/productAssets';
import type { Product, ProductUnit } from '../../types/domain';
import { QuantityStepper } from './QuantityStepper';

interface ProductSelectionDialogProps {
  product: Product;
  initialUnitId?: string;
  availableStock: number;
  addLabel: string;
  addedLabel?: string;
  keyboardCheckout?: boolean;
  onAdd: (unit: ProductUnit, quantity: number) => void;
  onClose: () => void;
}

export function ProductSelectionDialog({
  product, initialUnitId, availableStock, addLabel, addedLabel, keyboardCheckout = false, onAdd, onClose,
}: ProductSelectionDialogProps) {
  const [unitId, setUnitId] = useState(initialUnitId);
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const defaultUnit = product.units.find((unit) => unit.is_default) ?? product.units[0];
  const activeUnit = product.units.find((unit) => unit.id === unitId)
    ?? (defaultUnit && defaultUnit.conversion_factor <= availableStock
      ? defaultUnit
      : product.units.find((unit) => unit.conversion_factor <= availableStock) ?? defaultUnit);
  const maxQty = activeUnit ? wholeSellingUnits(availableStock, activeUnit.conversion_factor) : 0;

  function addQuantity(nextQuantity: number) {
    if (!activeUnit || !Number.isSafeInteger(nextQuantity) || nextQuantity < 1 || nextQuantity > maxQty) return;
    onAdd(activeUnit, nextQuantity);
    if (addedLabel) {
      setUnitId(activeUnit.id);
      setAdded(true);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onKeyDown={(event) => {
        if (keyboardCheckout && event.key === 'F4' && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey) {
          event.preventDefault();
          const target = event.target;
          addQuantity(target instanceof HTMLInputElement && target.type === 'number' ? Number(target.value) : quantity);
        }
      }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%_-_2rem)] max-w-lg overflow-y-auto rounded-xl border border-[#E2E8E4] bg-white shadow-xl backdrop:bg-slate-900/50"
    >
      <div className="relative">
        <button type="button" aria-label="Close product details" onClick={onClose}
          className="absolute right-3 top-3 z-10 rounded-lg bg-white/90 p-1.5 text-slate-700 shadow-sm hover:bg-white">
          <X className="h-5 w-5" />
        </button>
        <img src={resolveProductImage(product.image_url)} alt={product.name} referrerPolicy="no-referrer"
          className="aspect-[16/10] max-h-[40dvh] w-full bg-[#EEF3F0] object-cover" />

        <div className="space-y-4 p-5 sm:p-6">
          <div>
            <div className="text-xs text-slate-500">
              {product.category_name && <>{product.category_name} · </>}
              <span className="font-mono">{product.sku}</span>
            </div>
            <h2 id={titleId} className="mt-1 font-display text-lg font-bold text-slate-900">{product.name}</h2>
            {product.description && <p className="mt-2 text-sm leading-relaxed text-slate-600">{product.description}</p>}
          </div>

          <div className="space-y-3 border-t border-[#E2E8E4] pt-4">
            <p className="text-xs text-slate-600">Available to add: {availableStock.toLocaleString('en-PH')} {product.base_unit}</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {product.units.map((unit) => (
                <button key={unit.id} type="button" aria-pressed={activeUnit?.id === unit.id}
                  disabled={unit.conversion_factor > availableStock}
                  onClick={() => { setUnitId(unit.id); setQuantity(1); setAdded(false); }}
                  className={'rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors disabled:opacity-50 ' +
                    (activeUnit?.id === unit.id
                      ? 'border-[#15803D] bg-[#F0FDF4] text-[#15803D]'
                      : 'border-[#E2E8E4] bg-white text-slate-600 hover:bg-[#F7F9F8]')}>
                  <span className="block font-semibold">{unit.unit_name}</span>
                  <span className="block">{formatPHP(unit.selling_price)}</span>
                  <span className="block text-slate-600">{wholeSellingUnits(availableStock, unit.conversion_factor).toLocaleString('en-PH')} available</span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                  {activeUnit ? formatPHP(quantity * activeUnit.selling_price) : '—'}
                </div>
                <div className="font-mono text-xs text-slate-500">Line total</div>
              </div>
              <QuantityStepper key={activeUnit?.id} value={quantity} max={maxQty}
                label="Quantity to add" decreaseLabel="Decrease quantity" increaseLabel="Increase quantity"
                onChange={(value) => { setQuantity(value); setAdded(false); }}
                onQuantityEnter={keyboardCheckout ? addQuantity : undefined} />
            </div>
            <button type="button" disabled={!activeUnit || quantity < 1 || quantity > maxQty}
              onClick={() => addQuantity(quantity)}
              aria-keyshortcuts={keyboardCheckout ? 'F4' : undefined}
              title={keyboardCheckout ? addLabel + ' (F4)' : undefined}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#15803D] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#166534] disabled:opacity-40">
              {added && <CheckCircle2 className="h-4 w-4" />}
              {added ? addedLabel : addLabel}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
