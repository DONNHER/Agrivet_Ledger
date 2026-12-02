const CELL_WIDTH = 12;
const LINE_HEIGHT = 24;

export function rasterizeReceiptLine(text: string, bold: boolean, columns: number): Uint8Array {
  const canvas = document.createElement('canvas');
  canvas.width = columns * CELL_WIDTH;
  canvas.height = LINE_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('The receipt image could not be created.');

  context.font = `${bold ? 'bold ' : ''}18px Consolas, "Courier New", Arial, monospace`;
  context.textAlign = 'center';
  for (let i = 0; i < text.length; i += 1) {
    context.fillText(text[i], (i + 0.5) * CELL_WIDTH, 18, CELL_WIDTH);
  }

  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const stride = canvas.width / 8;
  // GS v 0 sends a monochrome row without relying on the printer's text code page.
  const bytes = new Uint8Array(stride * canvas.height + 8);
  bytes.set([0x1d, 0x76, 0x30, 0, stride & 255, stride >> 8, canvas.height, 0]);
  for (let y = 0; y < canvas.height; y += 1) {
    for (let x = 0; x < canvas.width; x += 1) {
      if (data[(y * canvas.width + x) * 4 + 3] >= 128) {
        bytes[8 + y * stride + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return bytes;
}
