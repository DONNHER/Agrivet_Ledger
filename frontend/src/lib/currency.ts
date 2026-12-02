export const PESO_SIGN = '₱';

const pesoNumber = new Intl.NumberFormat('en-PH', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatPHP(amount: number): string {
  return PESO_SIGN + pesoNumber.format(amount);
}

export function pesoCell(amount: number) {
  return { t: 'n' as const, v: amount, z: '"₱"#,##0.00;-"₱"#,##0.00' };
}
