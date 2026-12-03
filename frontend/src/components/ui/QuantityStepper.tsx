import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';

interface QuantityStepperProps {
  value: number;
  onChange: (value: number) => void;
  label: string;
  decreaseLabel: string;
  increaseLabel: string;
  max?: number;
  removeAtZero?: boolean;
  onQuantityEnter?: (quantity: number) => void;
}

export function QuantityStepper({
  value, onChange, label, decreaseLabel, increaseLabel, max, removeAtZero = false, onQuantityEnter,
}: QuantityStepperProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const limit = max ?? Number.MAX_SAFE_INTEGER;
  const valid = (quantity: number) => Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= limit;

  function step(quantity: number) {
    setDraft(null);
    onChange(quantity);
  }

  return (
    <div className="inline-flex shrink-0 items-center rounded-lg border border-[#CBD5E1]">
      <button
        type="button"
        aria-label={decreaseLabel}
        disabled={!removeAtZero && value <= 1}
        onClick={() => step(value - 1)}
        className="px-2.5 py-1.5 text-[#334155] hover:bg-[#F7F9F8] disabled:opacity-40"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={max}
        step={1}
        aria-label={label}
        aria-invalid={draft !== null && draft !== '' && !valid(Number(draft))}
        disabled={limit < 1}
        value={draft ?? value}
        onChange={(event) => {
          const text = event.target.value;
          const quantity = Number(text);
          setDraft(text);
          if (valid(quantity)) onChange(quantity);
        }}
        onBlur={() => setDraft(null)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            const quantity = Number(event.currentTarget.value);
            if (onQuantityEnter && valid(quantity)) onQuantityEnter(quantity);
            else event.currentTarget.blur();
          }
        }}
        className="w-14 [appearance:textfield] border-x border-[#E2E8E4] bg-transparent py-1 text-center font-mono text-xs font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-600/30 aria-invalid:text-red-700 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <button
        type="button"
        aria-label={increaseLabel}
        disabled={value >= limit}
        onClick={() => step(value + 1)}
        className="px-2.5 py-1.5 text-[#334155] hover:bg-[#F7F9F8] disabled:opacity-40"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
