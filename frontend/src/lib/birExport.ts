import { formatInterestRate } from './productAssets';
import * as XLSX from 'xlsx';
import { createPesoPdf, PDF_FONT, pesoTable } from './pesoPdf';
import { formatPHP, pesoCell } from './currency';

export interface BirAccountingData {
  taxpayer: {
    registered_name: string;
    tin: string;
    rdo_code: string;
    registered_address: string;
    tax_classification: 'coop_vat_exempt' | 'vat_registered' | 'non_vat';
    vat_rate: number;
    percentage_tax_rate: number;
    bir_certificate_no: string;
    cas_ac_no: string;
    signatory_name: string;
    signatory_title: string;
  };
  period: {
    start: string;
    end: string;
    generated_at: string;
  };
  pos_z_reading: {
    beginning_invoice: string;
    ending_invoice: string;
    total_transactions: number;
    completed_transactions: number;
    returned_transactions: number;
    gross_sales: number;
    sales_returns: number;
    net_sales: number;
    vat_exempt_sales: number;
    vatable_sales: number;
    output_vat: number;
    percentage_tax: number;
    accumulated_grand_total: number;
    by_payment_method: Array<{ payment_method: string; count: number; total: number }>;
  };
  sales_journal: Array<{
    id: string;
    date: string;
    invoice_number: string;
    customer_name: string;
    member_type: string;
    membership_number: string;
    cashier_name: string;
    payment_method: string;
    status: string;
    gross_sales: number;
    sales_returns: number;
    net_sales: number;
    vat_exempt_sales: number;
    vatable_sales: number;
    output_vat: number;
    percentage_tax: number;
    cogs: number;
  }>;
  inventory_annex_a: {
    total_skus: number;
    total_quantity_base: number;
    total_valuation: number;
    rows: Array<{
      id: string;
      sku: string;
      description: string;
      classification: string;
      location: string;
      unit_of_measure: string;
      quantity_on_hand: number;
      unit_cost: number;
      total_cost: number;
    }>;
  };
  purchase_journal: {
    total_receipts: number;
    total_cost: number;
    rows: Array<{
      id: string;
      date: string;
      receipt_number: string;
      supplier_name: string;
      sku: string;
      product_name: string;
      unit_name: string;
      quantity: number;
      quantity_base: number;
      unit_cost: number;
      total_cost: number;
    }>;
  };
  cash_receipts_journal: {
    total_sales: number;
    total_share_capital: number;
    total_loan_principal: number;
    total_loan_interest: number;
    total_cash_in: number;
    rows: Array<{
      id: string;
      date: string;
      reference: string;
      source_book: string;
      payor: string;
      payment_method: string;
      sales_amount: number;
      share_capital_amount: number;
      loan_principal_amount: number;
      loan_interest_amount: number;
      total_cash_in: number;
    }>;
  };
  cash_disbursements_journal: {
    total_loans_disbursed: number;
    total_inventory_purchases: number;
    total_cash_out: number;
    rows: Array<{
      id: string;
      date: string;
      reference: string;
      source_book: string;
      payee: string;
      loan_principal_out: number;
      inventory_purchase_out: number;
      total_cash_out: number;
    }>;
  };
  loans_subsidiary_ledger: {
    total_accounts: number;
    total_outstanding_receivable: number;
    total_portfolio_interest: number;
    rows: Array<{
      id: string;
      loan_number: string;
      member_name: string;
      membership_number: string;
      disbursed_date: string;
      term_months: number;
      principal: number;
      interest_rate: number;
      interest_amount: number;
      total_payable: number;
      total_collected: number;
      outstanding_balance: number;
      status: string;
      tax_treatment: string;
    }>;
  };
  financial_statements: {
    income_statement: {
      gross_sales: number;
      sales_returns: number;
      net_sales: number;
      cost_of_goods_sold: number;
      gross_profit: number;
      loan_interest_income: number;
      output_vat: number;
      percentage_tax: number;
      net_surplus: number;
    };
    balance_sheet: {
      cash_and_equivalents: number;
      merchandise_inventory: number;
      loans_receivable: number;
      total_assets: number;
      tax_payable: number;
      verified_share_capital: number;
      accumulated_surplus: number;
      total_liabilities_and_equity: number;
    };
    trial_balance: {
      rows: Array<{ code: string; account: string; category: string; debit: number; credit: number }>;
      total_debits: number;
      total_credits: number;
      is_balanced: boolean;
    };
  };
}

export function taxClassLabel(code: string): string {
  switch (code) {
    case 'vat_registered':
      return 'VAT-Registered (12% Output VAT)';
    case 'non_vat':
      return 'Non-VAT (3% Percentage Tax)';
    default:
      return 'CDA Agricultural Cooperative — VAT-Exempt (RA 9520 / NIRC Sec. 109)';
  }
}

function pdfCurrency(amount: number): string {
  return formatPHP(Number(amount || 0));
}

export function exportBirExcelWorkbook(data: BirAccountingData): string {
  const wb = XLSX.utils.book_new();
  const stamp = `${data.period.start}_to_${data.period.end}`;
  const filename = `BIR-Accounting-Books-${stamp}.xlsx`;

  // Sheet 1: Taxpayer Profile & POS Z-Reading
  const summarySheet = XLSX.utils.aoa_to_sheet([
    ['BUREAU OF INTERNAL REVENUE (BIR) — COMPUTERIZED ACCOUNTING BOOKS SUMMARY'],
    ['Registered Taxpayer Name', data.taxpayer.registered_name],
    ['TIN', data.taxpayer.tin],
    ['RDO Code', data.taxpayer.rdo_code],
    ['Registered Address', data.taxpayer.registered_address],
    ['Tax Classification', taxClassLabel(data.taxpayer.tax_classification)],
    ['BIR Certificate / CTE No.', data.taxpayer.bir_certificate_no],
    ['BIR CAS Acknowledgment No.', data.taxpayer.cas_ac_no],
    ['Reporting Period', `${data.period.start} to ${data.period.end}`],
    ['Generated At (UTC)', data.period.generated_at],
    [],
    ['POS Z-READING / SALES SUMMARY (EOPT ACT — RA 11976)'],
    ['Beginning Sales Invoice #', data.pos_z_reading.beginning_invoice],
    ['Ending Sales Invoice #', data.pos_z_reading.ending_invoice],
    ['Total Transactions', data.pos_z_reading.total_transactions],
    ['Returned / Voided Transactions', data.pos_z_reading.returned_transactions],
    ['Gross Sales (₱)', pesoCell(data.pos_z_reading.gross_sales)],
    ['Less: Sales Returns (₱)', pesoCell(data.pos_z_reading.sales_returns)],
    ['Net Sales (₱)', pesoCell(data.pos_z_reading.net_sales)],
    ['VAT-Exempt Sales (₱)', pesoCell(data.pos_z_reading.vat_exempt_sales)],
    ['VATable Sales (₱)', pesoCell(data.pos_z_reading.vatable_sales)],
    ['12% Output VAT (₱)', pesoCell(data.pos_z_reading.output_vat)],
    ['3% Percentage Tax (₱)', pesoCell(data.pos_z_reading.percentage_tax)],
    ['Accumulated Grand Total Sales (₱)', pesoCell(data.pos_z_reading.accumulated_grand_total)],
  ]);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'BIR Z-Reading');

  // Sheet 2: Sales Journal (SJ)
  const sjRows = data.sales_journal.map((r) => ({
    Date: r.date,
    SalesInvoiceNo: r.invoice_number,
    CustomerName: r.customer_name,
    MemberClass: r.member_type,
    PaymentMethod: r.payment_method,
    Status: r.status,
    'GrossSales (₱)': pesoCell(r.gross_sales),
    'Returns (₱)': pesoCell(r.sales_returns),
    'NetSales (₱)': pesoCell(r.net_sales),
    'VatExempt (₱)': pesoCell(r.vat_exempt_sales),
    'VatableSales (₱)': pesoCell(r.vatable_sales),
    'OutputVat (₱)': pesoCell(r.output_vat),
    'PercentageTax (₱)': pesoCell(r.percentage_tax),
    'COGS (₱)': pesoCell(r.cogs),
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(sjRows.length ? sjRows : [{ Notice: 'No sales recorded in selected period.' }]),
    'Sales Journal'
  );

  // Sheet 3: RMC 57-2015 Annex A Inventory List
  const annexSheet = XLSX.utils.aoa_to_sheet([
    ['ANNEX A — MERCHANDISING / TRADING INVENTORY LIST (RMC NO. 57-2015 / RMC 8-2023)'],
    [`Taxpayer: ${data.taxpayer.registered_name} | TIN: ${data.taxpayer.tin} | As of ${data.period.end}`],
    [],
    ['Inventory Code (SKU)', 'Item Description', 'Classification', 'Warehouse Location', 'Unit', 'Quantity on Hand', 'Unit Cost (₱)', 'Total Cost (₱)'],
    ...data.inventory_annex_a.rows.map((r) => [
      r.sku,
      r.description,
      r.classification,
      r.location,
      r.unit_of_measure,
      r.quantity_on_hand,
      pesoCell(r.unit_cost),
      pesoCell(r.total_cost),
    ]),
    [],
    ['TOTAL', `${data.inventory_annex_a.total_skus} SKUs`, '', '', 'kg', data.inventory_annex_a.total_quantity_base, '', pesoCell(data.inventory_annex_a.total_valuation)],
  ]);
  XLSX.utils.book_append_sheet(wb, annexSheet, 'Annex A Inventory');

  // Sheet 4: Purchase Journal (PJ)
  const pjRows = data.purchase_journal.rows.map((r) => ({
    Date: r.date,
    ReceiptNo: r.receipt_number,
    Supplier: r.supplier_name,
    SKU: r.sku,
    Product: r.product_name,
    Unit: r.unit_name,
    Quantity: r.quantity,
    BaseQtyKg: r.quantity_base,
    'UnitCost (₱)': pesoCell(r.unit_cost),
    'TotalCost (₱)': pesoCell(r.total_cost),
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(pjRows.length ? pjRows : [{ Notice: 'No stock receipts in selected period.' }]),
    'Purchase Journal'
  );

  // Sheet 5: Cash Receipts Journal (CRJ)
  const crjRows = data.cash_receipts_journal.rows.map((r) => ({
    Date: r.date,
    Reference: r.reference,
    SourceBook: r.source_book,
    Payor: r.payor,
    Method: r.payment_method,
    'Sales (₱)': pesoCell(r.sales_amount),
    'ShareCapital (₱)': pesoCell(r.share_capital_amount),
    'LoanPrincipal (₱)': pesoCell(r.loan_principal_amount),
    'LoanInterest (₱)': pesoCell(r.loan_interest_amount),
    'TotalCashIn (₱)': pesoCell(r.total_cash_in),
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(crjRows.length ? crjRows : [{ Notice: 'No cash receipts in selected period.' }]),
    'Cash Receipts'
  );

  // Sheet 6: Cash Disbursements Journal (CDJ)
  const cdjRows = data.cash_disbursements_journal.rows.map((r) => ({
    Date: r.date,
    Reference: r.reference,
    SourceBook: r.source_book,
    Payee: r.payee,
    'LoanDisbursed (₱)': pesoCell(r.loan_principal_out),
    'InventoryPurchases (₱)': pesoCell(r.inventory_purchase_out),
    'TotalCashOut (₱)': pesoCell(r.total_cash_out),
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(cdjRows.length ? cdjRows : [{ Notice: 'No cash disbursements in selected period.' }]),
    'Cash Disbursements'
  );

  // Sheet 7: Loans Receivable Subsidiary Ledger
  const loanRows = data.loans_subsidiary_ledger.rows.map((r) => ({
    LoanNo: r.loan_number,
    MemberName: r.member_name,
    MembershipNo: r.membership_number,
    DisbursedDate: r.disbursed_date,
    TermMonths: r.term_months,
    'Principal (₱)': pesoCell(r.principal),
    FixedRatePercent: Number((r.interest_rate * 100).toFixed(4)),
    'Interest (₱)': pesoCell(r.interest_amount),
    'TotalPayable (₱)': pesoCell(r.total_payable),
    'TotalCollected (₱)': pesoCell(r.total_collected),
    'OutstandingReceivable (₱)': pesoCell(r.outstanding_balance),
    Status: r.status,
    TaxTreatment: r.tax_treatment,
  }));
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(loanRows.length ? loanRows : [{ Notice: 'No loans recorded.' }]),
    'Loans Sub Ledger'
  );

  // Sheet 8: Financial Statements & Trial Balance
  const fs = data.financial_statements;
  const fsSheet = XLSX.utils.aoa_to_sheet([
    ['STATEMENT OF COMPREHENSIVE INCOME (INCOME STATEMENT)'],
    ['Gross Sales', pesoCell(fs.income_statement.gross_sales)],
    ['Less: Sales Returns', pesoCell(fs.income_statement.sales_returns)],
    ['Net Sales', pesoCell(fs.income_statement.net_sales)],
    ['Less: Cost of Goods Sold (COGS)', pesoCell(fs.income_statement.cost_of_goods_sold)],
    ['Gross Profit', pesoCell(fs.income_statement.gross_profit)],
    ['Add: Loan Interest Income Collected', pesoCell(fs.income_statement.loan_interest_income)],
    ['Less: Percentage Tax (if Non-VAT)', pesoCell(fs.income_statement.percentage_tax)],
    ['NET SURPLUS / NET INCOME', pesoCell(fs.income_statement.net_surplus)],
    [],
    ['STATEMENT OF FINANCIAL POSITION (BALANCE SHEET SNAPSHOT)'],
    ['Cash & Cash Equivalents', pesoCell(fs.balance_sheet.cash_and_equivalents)],
    ['Merchandise Inventory (Annex A)', pesoCell(fs.balance_sheet.merchandise_inventory)],
    ['Loans Receivable — Members', pesoCell(fs.balance_sheet.loans_receivable)],
    ['TOTAL ASSETS', pesoCell(fs.balance_sheet.total_assets)],
    ['Tax Payable (Output VAT / % Tax)', pesoCell(fs.balance_sheet.tax_payable)],
    ['Verified Member Share Capital', pesoCell(fs.balance_sheet.verified_share_capital)],
    ['Accumulated Surplus / Equity', pesoCell(fs.balance_sheet.accumulated_surplus)],
    ['TOTAL LIABILITIES & EQUITY', pesoCell(fs.balance_sheet.total_liabilities_and_equity)],
    [],
    ['TRIAL BALANCE SUMMARY'],
    ['Code', 'Account Title', 'Category', 'Debit (₱)', 'Credit (₱)'],
    ...fs.trial_balance.rows.map((r) => [r.code, r.account, r.category, pesoCell(r.debit), pesoCell(r.credit)]),
    ['', 'TOTALS', fs.trial_balance.is_balanced ? 'BALANCED' : 'CHECK', pesoCell(fs.trial_balance.total_debits), pesoCell(fs.trial_balance.total_credits)],
  ]);
  XLSX.utils.book_append_sheet(wb, fsSheet, 'Financial Statements');

  XLSX.writeFile(wb, filename);
  return filename;
}

export function exportBirOfficialPdf(data: BirAccountingData): string {
  const doc = createPesoPdf({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  const filename = `BIR-Accounting-Report-${data.period.start}_to_${data.period.end}.pdf`;
  const margin = { top: 118, bottom: 52, left: 36, right: 36 };
  let y = margin.top;

  // 1. POS Z-Reading & Tax Summary
  pesoTable(doc, {
    margin,
    startY: y,
    head: [['BIR POS Z-Reading & EOPT Sales Summary (RA 11976)', 'Amount / Value']],
    body: [
      ['Beginning → Ending Sales Invoice #', `${data.pos_z_reading.beginning_invoice} → ${data.pos_z_reading.ending_invoice}`],
      ['Completed / Returned Transactions', `${data.pos_z_reading.completed_transactions} completed / ${data.pos_z_reading.returned_transactions} returned`],
      ['Gross Sales', pdfCurrency(data.pos_z_reading.gross_sales)],
      ['Less: Sales Returns & Allowances', pdfCurrency(data.pos_z_reading.sales_returns)],
      ['Net Sales', pdfCurrency(data.pos_z_reading.net_sales)],
      ['VAT-Exempt Sales (RA 9520 / Sec. 109)', pdfCurrency(data.pos_z_reading.vat_exempt_sales)],
      ['VATable Sales', pdfCurrency(data.pos_z_reading.vatable_sales)],
      ['Output VAT (12%) / Percentage Tax (3%)', `${pdfCurrency(data.pos_z_reading.output_vat)} / ${pdfCurrency(data.pos_z_reading.percentage_tax)}`],
      ['Accumulated Grand Total Sales', pdfCurrency(data.pos_z_reading.accumulated_grand_total)],
    ],
    headStyles: { fillColor: [20, 83, 45] },
    styles: { fontSize: 8.5 },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 16;

  // 2. Income Statement & Balance Sheet
  const is = data.financial_statements.income_statement;
  const bs = data.financial_statements.balance_sheet;
  pesoTable(doc, {
    margin,
    startY: y,
    head: [['Statement of Comprehensive Income & Position', 'Amount (₱)']],
    body: [
      ['Net Sales Revenue', pdfCurrency(is.net_sales)],
      ['Less: Cost of Goods Sold (COGS)', pdfCurrency(is.cost_of_goods_sold)],
      ['Gross Profit', pdfCurrency(is.gross_profit)],
      ['Add: Loan Interest Income Collected', pdfCurrency(is.loan_interest_income)],
      ['Net Surplus / Net Income', pdfCurrency(is.net_surplus)],
      ['Assets — Cash & Equivalents', pdfCurrency(bs.cash_and_equivalents)],
      ['Assets — Merchandise Inventory (Annex A)', pdfCurrency(bs.merchandise_inventory)],
      ['Assets — Loans Receivable (Members)', pdfCurrency(bs.loans_receivable)],
      ['Total Assets', pdfCurrency(bs.total_assets)],
      ['Verified Member Share Capital (Equity)', pdfCurrency(bs.verified_share_capital)],
    ],
    headStyles: { fillColor: [22, 101, 52] },
    styles: { fontSize: 8.5 },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 16;

  // 3. RMC 57-2015 Annex A Inventory Schedule
  pesoTable(doc, {
    margin,
    startY: y,
    head: [['SKU', 'Item Description (RMC 57-2015 Annex A)', 'Category', 'Qty (kg)', 'Unit Cost', 'Total Cost']],
    body: data.inventory_annex_a.rows.slice(0, 40).map((r) => [
      r.sku,
      r.description,
      r.classification,
      String(r.quantity_on_hand),
      pdfCurrency(r.unit_cost),
      pdfCurrency(r.total_cost),
    ]),
    headStyles: { fillColor: [20, 83, 45] },
    styles: { fontSize: 7.5 },
  });
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 16;

  // 4. Loans Receivable Subsidiary Ledger
  if (data.loans_subsidiary_ledger.rows.length > 0) {
    pesoTable(doc, {
      margin,
      startY: y,
      head: [['Loan #', 'Member', 'Principal', 'Fixed Rate', 'Interest', 'Collected', 'Receivable', 'Status']],
      body: data.loans_subsidiary_ledger.rows.slice(0, 30).map((l) => [
        l.loan_number,
        l.member_name,
        pdfCurrency(l.principal),
        formatInterestRate(l.interest_rate),
        pdfCurrency(l.interest_amount),
        pdfCurrency(l.total_collected),
        pdfCurrency(l.outstanding_balance),
        l.status,
      ]),
      headStyles: { fillColor: [15, 118, 110] },
      styles: { fontSize: 7.5 },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 16;
  }

  // 5. Sworn Certification Block (RMC 57-2015 / BIR CAS)
  const height = doc.internal.pageSize.getHeight();
  if (y > height - 135) {
    doc.addPage();
    y = margin.top + 10;
  }
  doc.setFont(PDF_FONT, 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('SWORN CERTIFICATION (BIR CAS & RMC NO. 57-2015)', 36, y);
  doc.setFont(PDF_FONT, 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `I hereby certify under penalties of perjury that this computerized accounting report, sales/cash journals, loan subsidiary ledger, and Annex A inventory schedule for ${data.taxpayer.registered_name} (TIN ${data.taxpayer.tin}) are true, correct, and complete based on official system records.`,
    36,
    y + 14,
    { maxWidth: 520 }
  );
  doc.setDrawColor(148, 163, 184);
  doc.line(36, y + 66, 240, y + 66);
  doc.line(300, y + 66, 520, y + 66);
  doc.setFont(PDF_FONT, 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(data.taxpayer.signatory_name || 'Authorized Signatory', 36, y + 78);
  doc.setFont(PDF_FONT, 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(data.taxpayer.signatory_title || 'Treasurer / Administrator', 36, y + 89);
  doc.text('Date & Official Stamp / Notarial Seal', 300, y + 78);

  // Stamp BIR Taxpayer Header + Footer on all pages
  const width = doc.internal.pageSize.getWidth();
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(11);
    doc.setTextColor(20, 83, 45);
    doc.text(data.taxpayer.registered_name, 36, 34);
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text(
      `TIN: ${data.taxpayer.tin}  |  RDO: ${data.taxpayer.rdo_code}  |  ${taxClassLabel(data.taxpayer.tax_classification)}`,
      36,
      48
    );
    doc.text(`Address: ${data.taxpayer.registered_address}`, 36, 60);
    doc.text(
      `BIR CTE/COR: ${data.taxpayer.bir_certificate_no || 'N/A'}  |  CAS AC No.: ${data.taxpayer.cas_ac_no || 'N/A'}  |  Period: ${data.period.start} to ${data.period.end}`,
      36,
      72
    );
    doc.setFont(PDF_FONT, 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('BIR COMPUTERIZED ACCOUNTING BOOKS & RMC 57-2015 INVENTORY REPORT', 36, 92);
    doc.setDrawColor(206, 222, 212);
    doc.line(36, 102, width - 36, 102);
    doc.line(36, height - 38, width - 36, height - 38);
    doc.setFont(PDF_FONT, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(`Generated ${data.period.generated_at.slice(0, 16).replace('T', ' ')} UTC`, 36, height - 22);
    doc.text(`Page ${p} of ${pageCount}`, width - 36, height - 22, { align: 'right' });
  }

  doc.save(filename);
  return filename;
}
