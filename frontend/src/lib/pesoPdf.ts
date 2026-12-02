import { jsPDF, type jsPDFOptions } from 'jspdf';
import autoTable, { type UserOptions } from 'jspdf-autotable';
import regular from '../assets/fonts/NotoSans-Regular.ttf?inline';
import bold from '../assets/fonts/NotoSans-Bold.ttf?inline';

export const PDF_FONT = 'NotoSans';

export function createPesoPdf(options: jsPDFOptions): jsPDF {
  const doc = new jsPDF({ ...options, putOnlyUsedFonts: true });
  doc.addFileToVFS('NotoSans-Regular.ttf', regular.slice(regular.indexOf(',') + 1));
  doc.addFileToVFS('NotoSans-Bold.ttf', bold.slice(bold.indexOf(',') + 1));
  doc.addFont('NotoSans-Regular.ttf', PDF_FONT, 'normal');
  doc.addFont('NotoSans-Bold.ttf', PDF_FONT, 'bold');
  return doc.setFont(PDF_FONT, 'normal');
}

export function pesoTable(doc: jsPDF, options: UserOptions) {
  return autoTable(doc, { ...options, styles: { font: PDF_FONT, ...options.styles } });
}
