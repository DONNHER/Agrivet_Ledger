import { useMemo } from 'react';
import { receiptBarcode } from '../../lib/saleReceipt';

export function isCode128LabelValue(value: string): boolean {
  return value === value.trim() && /^[\x20-\x7E]{3,32}$/.test(value);
}

interface Code128BarcodeSvgProps {
  value: string;
  height?: number;
  className?: string;
}

export function Code128BarcodeSvg({
  value,
  height = 38,
  className = 'mx-auto h-10 w-full max-w-[230px]',
}: Code128BarcodeSvgProps) {
  const barcode = useMemo(() => isCode128LabelValue(value) ? receiptBarcode(value) : null, [value]);
  if (!barcode) return null;

  return (
    <svg
      viewBox={[0, 0, barcode.width, height].join(' ')}
      className={className}
      shapeRendering="crispEdges"
      role="img"
      aria-label={'Code 128 barcode ' + value}
    >
      <rect width={barcode.width} height={height} fill="#fff" />
      {barcode.bars.map((bar) => (
        <rect key={bar.x} x={bar.x} width={bar.width} height={height} fill="#000" />
      ))}
    </svg>
  );
}
