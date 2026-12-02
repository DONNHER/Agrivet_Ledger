import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, SlidersHorizontal } from 'lucide-react';
import { ConfirmDialog, type ConfirmDetailRow } from '../../components/ui/ConfirmDialog';
import { apiRequest } from '../../lib/api';
import { roundQuantity } from '../../lib/domainRules';
import { formatPHP } from '../../lib/productAssets';
import { toast } from '../../stores/toast-store';
import type { Product, Supplier } from '../../types/domain';

type StockAction = 'receive' | 'adjust' | 'selling-unit';

const fieldClass = 'mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm';
const buttonClass = 'inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-medium text-[#334155] hover:border-[#15803D] hover:text-[#15803D]';

export function ProductStockActions({ product, suppliers }: { product: Product; suppliers: Supplier[] }) {
  const [action, setAction] = useState<StockAction | null>(null);

  return (
    <section className="space-y-3 rounded-xl border border-[#E2E8E4] p-3.5">
      <h4 className="font-semibold text-[#334155]">Selling Units</h4>
      <ul className="space-y-1 text-[#475569]">
        {product.units.map((unit) => (
          <li key={unit.id}>
            {unit.unit_name} · {unit.conversion_factor} {product.base_unit} · {formatPHP(unit.selling_price)}
          </li>
        ))}
      </ul>

      {!product.deleted_at && (
        <>
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={action === 'receive'} onClick={() => setAction('receive')} className={buttonClass}>
              <ArrowDownToLine className="h-3.5 w-3.5" /> Receive Stock
            </button>
            <button type="button" aria-pressed={action === 'adjust' || action === 'selling-unit'} onClick={() => setAction('adjust')} className={buttonClass}>
              <SlidersHorizontal className="h-3.5 w-3.5" /> Adjustment
            </button>
          </div>
          {(action === 'adjust' || action === 'selling-unit') && (
            <label className="block text-[#334155]">
              Adjustment Type
              <select className={fieldClass} value={action} onChange={(e) => setAction(e.target.value as StockAction)}>
                <option value="adjust">Correct stock count</option>
                <option value="selling-unit" disabled={product.status !== 'active'}>Add selling unit</option>
              </select>
            </label>
          )}
          {action && (
            <ProductStockForm key={action} action={action} product={product} suppliers={suppliers} onClose={() => setAction(null)} />
          )}
        </>
      )}
    </section>
  );
}

type PendingChange = {
  endpoint: string;
  body: object;
  title: string;
  details: ConfirmDetailRow[];
};

function ProductStockForm({
  action, product, suppliers, onClose,
}: {
  action: StockAction;
  product: Product;
  suppliers: Supplier[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? '');
  const [unitId, setUnitId] = useState(product.units.find((unit) => unit.is_default)?.id ?? product.units[0]?.id ?? '');
  const [quantity, setQuantity] = useState(action === 'selling-unit' ? '1' : '');
  const [direction, setDirection] = useState<'increase' | 'decrease'>('increase');
  const [notes, setNotes] = useState('');
  const [unitName, setUnitName] = useState(product.base_unit === 'kg' ? '1 kg' : '');
  const [price, setPrice] = useState('');
  const [convertToKg, setConvertToKg] = useState(false);
  const [weight, setWeight] = useState('');
  const [pending, setPending] = useState<PendingChange | null>(null);
  const receiving = action === 'receive';
  const addingUnit = action === 'selling-unit';
  const canConvert = ['pack', 'sack', 'bag'].includes(product.base_unit);
  const receivingUnit = product.units.find((unit) => unit.id === unitId);
  const supplier = suppliers.find((item) => item.id === supplierId);
  const baseUnit = convertToKg ? 'kg' : product.base_unit;
  const stock = roundQuantity(product.stock_base * (convertToKg ? Number(weight) : 1));
  const tooLittleStock = Number(quantity) > stock;
  const mutation = useMutation({
    mutationFn: ({ endpoint, body }: PendingChange) =>
      apiRequest(endpoint, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: async (result) => {
      toast.success(result.message);
      await Promise.all([
        ['product-history', product.id], ['products-catalog-full'], ['inventory-all-products'],
        ['inventory-balances'], ['inventory-movements'], ['reports-overview'],
        ['pos-catalog-cache'], ['pos-product-search'], ['shop-products'],
      ].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      onClose();
    },
    onSettled: () => setPending(null),
  });

  function reviewChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    mutation.reset();
    const details: ConfirmDetailRow[] = [{ label: 'Product', value: product.name }];
    const version = product.version ?? 1;
    if (receiving && receivingUnit && supplier) {
      setPending({
        endpoint: '/inventory/receipts',
        body: { supplier_id: supplier.id, product_id: product.id, unit_id: receivingUnit.id, quantity: Number(quantity), notes: notes.trim() || null },
        title: 'Confirm Stock Receipt',
        details: [...details, { label: 'Supplier', value: supplier.name }, { label: 'Quantity', value: quantity + ' ' + receivingUnit.unit_name }],
      });
    } else if (addingUnit && !tooLittleStock && unitName.trim()) {
      setPending({
        endpoint: '/products/' + encodeURIComponent(product.id) + '/units',
        body: {
          unit_name: unitName.trim(), selling_price: Number(price), conversion_factor: Number(quantity), version,
          ...(convertToKg ? { kg_per_base_unit: Number(weight) } : {}),
        },
        title: 'Confirm Selling Unit',
        details: [
          ...details,
          { label: 'New selling unit', value: unitName.trim() + ' · ' + quantity + ' ' + baseUnit },
          { label: 'Price', value: formatPHP(Number(price)) },
          ...(convertToKg ? [
            { label: 'Confirmed weight', value: weight + ' kg per ' + product.base_unit },
            { label: 'Stock after conversion', value: product.stock_base + ' ' + product.base_unit + ' → ' + stock + ' kg' },
          ] : []),
        ],
      });
    } else if (action === 'adjust' && notes.trim().length >= 3) {
      setPending({
        endpoint: '/inventory/adjustments',
        body: { product_id: product.id, direction, quantity_base: Number(quantity), notes: notes.trim(), version },
        title: 'Confirm Inventory Adjustment',
        details: [...details, { label: 'Stock change', value: (direction === 'increase' ? '+' : '−') + quantity + ' ' + baseUnit }, { label: 'Reason', value: notes.trim() }],
      });
    }
  }

  return (
    <>
      <form onSubmit={reviewChange} className="space-y-3 border-t border-[#E2E8E4] pt-3 text-[#334155]">
        {receiving && (
          <>
            <label className="block">
              Supplier
              <select required value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className={fieldClass}>
                <option value="">Select supplier</option>
                {suppliers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <label className="block">
              Receiving Unit
              <select required value={unitId} onChange={(e) => setUnitId(e.target.value)} className={fieldClass}>
                {product.units.map((unit) => <option key={unit.id} value={unit.id}>{unit.unit_name} ({unit.conversion_factor} {baseUnit})</option>)}
              </select>
            </label>
          </>
        )}
        {action === 'adjust' && (
          <label className="block">
            Direction
            <select value={direction} onChange={(e) => setDirection(e.target.value as 'increase' | 'decrease')} className={fieldClass}>
              <option value="increase">Increase</option>
              <option value="decrease">Decrease</option>
            </select>
          </label>
        )}
        {addingUnit && (
          <>
            {canConvert && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={convertToKg} onChange={(e) => {
                  setConvertToKg(e.target.checked);
                  setUnitName(e.target.checked ? '1 kg' : '');
                }} />
                Convert stock from {product.base_unit} to kilograms
              </label>
            )}
            {convertToKg && (
              <label className="block">
                Kilograms per {product.base_unit}
                <input required type="number" min="0.0001" step="0.0001" value={weight} onChange={(e) => setWeight(e.target.value)} className={fieldClass} />
              </label>
            )}
            <label className="block">
              Selling Unit Name
              <input required maxLength={80} value={unitName} onChange={(e) => setUnitName(e.target.value)} className={fieldClass} />
            </label>
          </>
        )}
        <label className="block">
          {addingUnit ? 'Amount per selling unit (' + baseUnit + ')' : receiving ? 'Quantity' : 'Quantity (' + baseUnit + ')'}
          <input required type="number" min="0.0001" step="0.0001" value={quantity} onChange={(e) => setQuantity(e.target.value)} className={fieldClass} />
        </label>
        {addingUnit ? (
          <>
            <label className="block">
              Selling Price (PHP)
              <input required type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} className={fieldClass} />
            </label>
            <p className={tooLittleStock ? 'text-amber-800' : 'text-[#64748B]'}>
              {stock.toLocaleString()} {baseUnit} available. Stock must cover at least one of the new selling units.
            </p>
          </>
        ) : (
          <label className="block">
            {receiving ? 'Delivery Waybill / Notes' : 'Audit Reason'}
            <input required={!receiving} minLength={receiving ? undefined : 3} value={notes} onChange={(e) => setNotes(e.target.value)} className={fieldClass} />
          </label>
        )}
        {action === 'adjust' && direction === 'decrease' && tooLittleStock && (
          <p className="text-amber-800">Only {stock.toLocaleString()} {baseUnit} is available to deduct.</p>
        )}
        {mutation.error && <p role="alert" className="text-red-700">{mutation.error.message}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={buttonClass}>Cancel</button>
          <button
            type="submit"
            disabled={mutation.isPending || (addingUnit && (!unitName.trim() || tooLittleStock)) ||
              (action === 'adjust' && (notes.trim().length < 3 || (direction === 'decrease' && tooLittleStock))) ||
              (receiving && (!supplier || !receivingUnit))}
            className="rounded-lg bg-[#15803D] px-4 py-2 font-semibold text-white hover:bg-[#166534] disabled:opacity-50"
          >
            Review {receiving ? 'Receipt' : addingUnit ? 'Selling Unit' : 'Adjustment'}
          </button>
        </div>
      </form>
      <ConfirmDialog
        open={pending !== null}
        title={pending?.title ?? ''}
        description="Review the details before saving this change."
        details={pending?.details}
        confirmLabel="Confirm & Save"
        isPending={mutation.isPending}
        onConfirm={() => pending && mutation.mutate(pending)}
        onCancel={() => setPending(null)}
      />
    </>
  );
}
