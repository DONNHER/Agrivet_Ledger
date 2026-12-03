import { useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, SlidersHorizontal } from 'lucide-react';
import { ConfirmDialog, type ConfirmDetailRow } from '../../components/ui/ConfirmDialog';
import { apiRequest } from '../../lib/api';
import { convertToBaseUnit, roundCurrency, roundQuantity } from '../../lib/domainRules';
import { formatPHP } from '../../lib/productAssets';
import { toast } from '../../stores/toast-store';
import type { Product, Supplier } from '../../types/domain';

type StockAction = 'receive' | 'adjust' | 'selling-unit' | 'damaged' | 'expired';

const fieldClass = 'mt-1 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm';
const buttonClass = 'inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs font-medium text-[#334155] hover:border-[#15803D] hover:text-[#15803D]';

export function ProductStockActions({
  product, suppliers, location,
}: {
  product: Product;
  suppliers: Supplier[];
  location: { id: string; name: string };
}) {
  const [action, setAction] = useState<StockAction | null>(null);

  return (
    <section className="space-y-3 rounded-xl border border-[#E2E8E4] p-3.5">
      <h4 className="font-semibold text-[#334155]">Selling Units</h4>
      <ul className="divide-y divide-[#E2E8E4] text-[#475569]">
        {product.units.map((unit) => {
          const cost = product.cost_price * unit.conversion_factor;
          const margin = unit.selling_price - cost;
          const marginRate = unit.selling_price > 0 ? margin / unit.selling_price : null;
          return (
            <li key={unit.id} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-2">
              <span>{unit.unit_name} · {unit.conversion_factor} {product.base_unit} · {formatPHP(unit.selling_price)}</span>
              <span className={cost > 0 && margin < 0 ? 'text-red-700' : 'text-slate-600'}>
                {cost > 0 ? 'Est. gross margin ' + formatPHP(roundCurrency(margin)) +
                  (marginRate === null ? '' : ' (' + marginRate.toLocaleString('en-PH', { style: 'percent', maximumFractionDigits: 1 }) + ')')
                  : 'Margin unavailable without unit cost'}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-slate-600">Margins use current catalog cost per {product.base_unit}.</p>

      {!product.deleted_at && (
        <>
          <div className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={action === 'receive'} onClick={() => setAction('receive')} className={buttonClass}>
              <ArrowDownToLine className="h-3.5 w-3.5" /> Receive Stock
            </button>
            <button type="button" aria-pressed={action !== null && action !== 'receive'} onClick={() => setAction('adjust')} className={buttonClass}>
              <SlidersHorizontal className="h-3.5 w-3.5" /> Adjustment
            </button>
          </div>
          {action !== null && action !== 'receive' && (
            <label className="block text-[#334155]">
              Adjustment Type
              <select className={fieldClass} value={action} onChange={(e) => setAction(e.target.value as StockAction)}>
                <option value="adjust">Correct stock count</option>
                <option value="damaged">Mark damaged stock</option>
                <option value="expired">Mark expired stock</option>
                <option value="selling-unit" disabled={product.status !== 'active'}>Add selling unit</option>
              </select>
            </label>
          )}
          {action && (
            <ProductStockForm key={action} action={action} product={product} suppliers={suppliers} location={location} onClose={() => setAction(null)} />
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
  action, product, suppliers, location, onClose,
}: {
  action: StockAction;
  product: Product;
  suppliers: Supplier[];
  location: { id: string; name: string };
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? '');
  const [unitId, setUnitId] = useState(product.units.find((unit) => unit.is_default)?.id ?? product.units[0]?.id ?? '');
  const [quantity, setQuantity] = useState(action === 'selling-unit' ? '1' : '');
  const [direction, setDirection] = useState<'increase' | 'decrease'>('increase');
  const [notes, setNotes] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [deliveryCost, setDeliveryCost] = useState('');
  const [unitName, setUnitName] = useState(product.base_unit === 'kg' ? '1 kg' : '');
  const [price, setPrice] = useState('');
  const [convertToKg, setConvertToKg] = useState(false);
  const [weight, setWeight] = useState('');
  const [pending, setPending] = useState<PendingChange | null>(null);
  const receiving = action === 'receive';
  const addingUnit = action === 'selling-unit';
  const condition = action === 'damaged' || action === 'expired' ? action : null;
  const subtracting = condition !== null || direction === 'decrease';
  const canConvert = ['pack', 'sack', 'bag'].includes(product.base_unit);
  const receivingUnit = product.units.find((unit) => unit.id === unitId);
  const supplier = suppliers.find((item) => item.id === supplierId);
  const baseUnit = convertToKg ? 'kg' : product.base_unit;
  const quantityStep = ['piece', 'vial', 'tablet'].includes(baseUnit) ? '1' : '0.0001';
  const stock = roundQuantity(product.stock_base * (convertToKg ? Number(weight) : 1));
  const tooLittleStock = Number(quantity) > stock;
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const expiredDelivery = receiving && Boolean(expiryDate && expiryDate < today);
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
    const details: ConfirmDetailRow[] = [
      { label: 'Product', value: product.name },
      { label: 'Branch', value: location.name },
    ];
    const version = product.version ?? 1;
    if (receiving && receivingUnit && supplier && !expiredDelivery) {
      const receiptDetails: ConfirmDetailRow[] = [
        ...(batchNumber.trim() ? [{ label: 'Batch / lot', value: batchNumber.trim() }] : []),
        ...(expiryDate ? [{ label: 'Expiry', value: expiryDate }] : []),
        ...(deliveryCost !== '' ? [{ label: 'Supplier line cost', value: formatPHP(Number(deliveryCost)) }] : []),
        ...(notes.trim() ? [{ label: 'Delivery reference / notes', value: notes.trim() }] : []),
      ];
      const receiptNotes = [
        ...receiptDetails.map(({ label, value }) => label + ': ' + value),
        'Supplier: ' + supplier.name,
      ].join(' · ');
      setPending({
        endpoint: '/inventory/receipts',
        body: { location_id: location.id, supplier_id: supplier.id, product_id: product.id, unit_id: receivingUnit.id, quantity: Number(quantity), notes: receiptNotes },
        title: 'Confirm Stock Receipt',
        details: [
          ...details,
          { label: 'Supplier', value: supplier.name },
          { label: 'Quantity', value: quantity + ' × ' + receivingUnit.unit_name },
          { label: 'Stock added', value: convertToBaseUnit(Number(quantity), receivingUnit.conversion_factor) + ' ' + baseUnit },
          ...receiptDetails,
        ],
      });
    } else if (addingUnit && !tooLittleStock && unitName.trim()) {
      setPending({
        endpoint: '/products/' + encodeURIComponent(product.id) + '/units',
        body: {
          location_id: location.id, unit_name: unitName.trim(), selling_price: Number(price), conversion_factor: Number(quantity), version,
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
    } else if (!receiving && !addingUnit && notes.trim().length >= 3 && (!subtracting || !tooLittleStock)) {
      setPending({
        endpoint: '/inventory/adjustments',
        body: {
          location_id: location.id,
          product_id: product.id,
          direction: subtracting ? 'decrease' : 'increase',
          quantity_base: Number(quantity),
          notes: notes.trim(),
          version,
          ...(condition ? { condition } : {}),
        },
        title: condition ? 'Remove ' + condition + ' stock from sale' : 'Confirm Inventory Adjustment',
        details: [...details, { label: 'Stock change', value: (subtracting ? '−' : '+') + quantity + ' ' + baseUnit }, { label: 'Reason', value: notes.trim() }],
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
            <div className="grid gap-3 sm:grid-cols-3">
              <label>Batch / lot number
                <input className={fieldClass} maxLength={80} value={batchNumber} onChange={(event) => setBatchNumber(event.target.value)} />
              </label>
              <label>Expiry date
                <input className={fieldClass} type="date" min={today} value={expiryDate} onChange={(event) => setExpiryDate(event.target.value)} />
              </label>
              <label>Supplier line cost (₱)
                <input className={fieldClass} type="number" min="0" step="0.01" value={deliveryCost} onChange={(event) => setDeliveryCost(event.target.value)} />
              </label>
            </div>
            <p className="text-xs text-slate-600">Optional details are saved in the stock movement notes. Check expiry labels before putting stock on sale.</p>
            {expiredDelivery && <p role="alert" className="text-red-700">Choose a batch that is still within its expiry date.</p>}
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
          <input required type="number" min={quantityStep} step={quantityStep} value={quantity} onChange={(e) => setQuantity(e.target.value)} className={fieldClass} />
        </label>
        {addingUnit ? (
          <>
            <label className="block">
              Selling Price (₱)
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
        {!receiving && !addingUnit && subtracting && tooLittleStock && (
          <p className="text-amber-800">Only {stock.toLocaleString()} {baseUnit} is available to deduct.</p>
        )}
        {mutation.error && <p role="alert" className="text-red-700">{mutation.error.message}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={buttonClass}>Cancel</button>
          <button
            type="submit"
            disabled={mutation.isPending || (addingUnit && (!unitName.trim() || tooLittleStock)) ||
              (!receiving && !addingUnit && (notes.trim().length < 3 || (subtracting && tooLittleStock))) ||
              (receiving && (!supplier || !receivingUnit || expiredDelivery))}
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
