import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, BookOpen, Download, FileSpreadsheet, Landmark, ReceiptText, Scale } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import {
  exportBirExcelWorkbook,
  exportBirOfficialPdf,
  taxClassLabel,
  type BirAccountingData,
} from '../../lib/birExport';
import { formatInterestRate, formatPHP } from '../../lib/productAssets';
import { canAccessWorkspace, useAppStore } from '../../stores/app-store';
import { toast } from '../../stores/toast-store';
import { AdvancedDataTable, type TableColumn } from '../../components/ui/AdvancedDataTable';
import { RecordDetailDialog, type RecordDetailSpec } from '../../components/ui/RecordDetailDialog';
import { ErrorState, LoadingSkeleton, StatusLabel } from '../../components/ui/StateViews';

type BirBookTab = 'z_sales' | 'inventory_purchases' | 'cash_books' | 'loans_ledger' | 'statements';

export function BirAccountingReportPanel() {
  const role = useAppStore((s) => s.session?.user.role);
  const navigateToWorkspace = useAppStore((s) => s.navigateToWorkspace);
  const canOpen = (workspace: 'pos' | 'inventory' | 'loans' | 'shareholders') =>
    Boolean(role && canAccessWorkspace(role, workspace));
  const today = new Date().toISOString().slice(0, 10);
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const [start, setStart] = useState(yearStart);
  const [end, setEnd] = useState(today);
  const [bookTab, setBookTab] = useState<BirBookTab>('z_sales');
  const [selectedDetail, setSelectedDetail] = useState<RecordDetailSpec | null>(null);

  const query = useQuery({
    queryKey: ['bir-accounting', start, end],
    queryFn: async () =>
      (await apiRequest<BirAccountingData>(`/reports/bir-accounting?start=${start}&end=${end}`)).data,
  });

  function applyPreset(preset: 'month' | 'quarter' | 'ytd') {
    const now = new Date();
    const endStr = now.toISOString().slice(0, 10);
    if (preset === 'month') {
      setStart(`${endStr.slice(0, 7)}-01`);
    } else if (preset === 'quarter') {
      const qStartMonth = Math.floor(now.getUTCMonth() / 3) * 3;
      const d = new Date(Date.UTC(now.getUTCFullYear(), qStartMonth, 1));
      setStart(d.toISOString().slice(0, 10));
    } else {
      setStart(`${now.getUTCFullYear()}-01-01`);
    }
    setEnd(endStr);
  }

  if (query.isLoading) return <LoadingSkeleton rows={6} />;
  if (query.isError) {
    return <ErrorState message={(query.error as Error).message} onRetry={() => query.refetch()} />;
  }

  const data = query.data!;
  const z = data.pos_z_reading;
  const is = data.financial_statements.income_statement;
  const bs = data.financial_statements.balance_sheet;
  const tb = data.financial_statements.trial_balance;

  const salesColumns: TableColumn<BirAccountingData['sales_journal'][number]>[] = [
    { key: 'date', label: 'Date', render: (r) => <span className="font-mono">{r.date}</span> },
    {
      key: 'invoice_number',
      label: 'Sales Invoice #',
      exportValue: (r) => r.invoice_number,
      render: (r) =>
        canOpen('pos') ? (
          <button
            type="button"
            onClick={() => navigateToWorkspace('pos', 'sales', { query: r.invoice_number })}
            title={`Open ${r.invoice_number} in POS Sales & Returns`}
            className="inline-flex items-center gap-1 font-mono font-semibold text-[#15803D] hover:underline"
          >
            <span>{r.invoice_number}</span>
            <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
          </button>
        ) : (
          <span className="font-mono font-semibold text-[#0F172A]">{r.invoice_number}</span>
        ),
    },
    {
      key: 'customer_name',
      label: 'Customer / Member',
      exportValue: (r) => `${r.customer_name} (${r.member_type})`,
      render: (r) => (
        <div>
          <div className="font-medium text-[#0F172A]">{r.customer_name}</div>
          <div className="text-[11px] text-[#64748B]">{r.member_type}</div>
        </div>
      ),
    },
    { key: 'payment_method', label: 'Method', render: (r) => <span className="uppercase">{r.payment_method}</span> },
    { key: 'gross_sales', label: 'Gross', align: 'right', render: (r) => <span className="font-mono">{formatPHP(r.gross_sales)}</span> },
    { key: 'vat_exempt_sales', label: 'VAT-Exempt', align: 'right', render: (r) => <span className="font-mono">{formatPHP(r.vat_exempt_sales)}</span> },
    { key: 'vatable_sales', label: 'VATable', align: 'right', render: (r) => <span className="font-mono">{formatPHP(r.vatable_sales)}</span> },
    { key: 'output_vat', label: 'Output VAT', align: 'right', render: (r) => <span className="font-mono">{formatPHP(r.output_vat)}</span> },
    { key: 'net_sales', label: 'Net Sales', align: 'right', render: (r) => <span className="font-mono font-semibold text-[#15803D]">{formatPHP(r.net_sales)}</span> },
  ];

  const annexColumns: TableColumn<BirAccountingData['inventory_annex_a']['rows'][number]>[] = [
    {
      key: 'sku',
      label: 'SKU Code',
      exportValue: (r) => r.sku,
      render: (r) =>
        canOpen('inventory') ? (
          <button
            type="button"
            onClick={() => navigateToWorkspace('inventory', 'balances', { query: r.sku })}
            title={`Open ${r.sku} in Products & Inventory`}
            className="inline-flex items-center gap-1 font-mono font-semibold text-[#15803D] hover:underline"
          >
            <span>{r.sku}</span>
            <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
          </button>
        ) : (
          <span className="font-mono font-semibold">{r.sku}</span>
        ),
    },
    { key: 'description', label: 'Item Description', render: (r) => <span className="font-medium text-[#0F172A]">{r.description}</span> },
    { key: 'classification', label: 'Category', render: (r) => r.classification },
    { key: 'location', label: 'Location', render: (r) => r.location },
    { key: 'unit_of_measure', label: 'Unit', render: (r) => r.unit_of_measure },
    { key: 'quantity_on_hand', label: 'Qty on Hand', align: 'right', render: (r) => <span className="font-mono">{r.quantity_on_hand.toLocaleString()}</span> },
    { key: 'unit_cost', label: 'Unit Cost', align: 'right', render: (r) => <span className="font-mono">{formatPHP(r.unit_cost)}</span> },
    { key: 'total_cost', label: 'Total Valuation', align: 'right', render: (r) => <span className="font-mono font-semibold text-[#15803D]">{formatPHP(r.total_cost)}</span> },
  ];

  function openCrjRow(r: BirAccountingData['cash_receipts_journal']['rows'][number]) {
    if (r.sales_amount > 0 && canOpen('pos')) {
      navigateToWorkspace('pos', 'sales', { query: r.reference });
      return;
    }
    if ((r.loan_principal_amount > 0 || r.loan_interest_amount > 0) && canOpen('loans')) {
      navigateToWorkspace('loans', undefined, { query: r.payor });
      return;
    }
    if (r.share_capital_amount > 0 && canOpen('shareholders')) {
      navigateToWorkspace('shareholders', undefined, { memberQuery: r.payor });
    }
  }

  const crjColumns: TableColumn<BirAccountingData['cash_receipts_journal']['rows'][number]>[] = [
    { key: 'date', label: 'Date', render: (r) => <span className="font-mono">{r.date}</span> },
    {
      key: 'reference',
      label: 'Reference / OR #',
      exportValue: (r) => r.reference,
      render: (r) => {
        const linkable =
          (r.sales_amount > 0 && canOpen('pos')) ||
          ((r.loan_principal_amount > 0 || r.loan_interest_amount > 0) && canOpen('loans')) ||
          (r.share_capital_amount > 0 && canOpen('shareholders'));
        return linkable ? (
          <button
            type="button"
            onClick={() => openCrjRow(r)}
            className="inline-flex items-center gap-1 font-mono font-semibold text-[#15803D] hover:underline"
          >
            <span>{r.reference}</span>
            <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
          </button>
        ) : (
          <span className="font-mono">{r.reference}</span>
        );
      },
    },
    { key: 'source_book', label: 'Source', render: (r) => <StatusLabel tone="green" label={r.source_book} /> },
    { key: 'payor', label: 'Payor / Member', render: (r) => r.payor },
    { key: 'sales_amount', label: 'Sales', align: 'right', render: (r) => <span className="font-mono">{formatPHP(r.sales_amount)}</span> },
    { key: 'share_capital_amount', label: 'Share Capital', align: 'right', render: (r) => <span className="font-mono">{formatPHP(r.share_capital_amount)}</span> },
    { key: 'loan_principal_amount', label: 'Loan Principal', align: 'right', render: (r) => <span className="font-mono">{formatPHP(r.loan_principal_amount)}</span> },
    { key: 'loan_interest_amount', label: 'Interest Income', align: 'right', render: (r) => <span className="font-mono">{formatPHP(r.loan_interest_amount)}</span> },
    { key: 'total_cash_in', label: 'Total Cash In', align: 'right', render: (r) => <span className="font-mono font-semibold text-[#15803D]">{formatPHP(r.total_cash_in)}</span> },
  ];

  const cdjColumns: TableColumn<BirAccountingData['cash_disbursements_journal']['rows'][number]>[] = [
    { key: 'date', label: 'Date', render: (r) => <span className="font-mono">{r.date}</span> },
    {
      key: 'reference',
      label: 'Reference #',
      exportValue: (r) => r.reference,
      render: (r) => {
        if (r.loan_principal_out > 0 && canOpen('loans')) {
          return (
            <button
              type="button"
              onClick={() => navigateToWorkspace('loans', undefined, { loanNumber: r.reference })}
              className="inline-flex items-center gap-1 font-mono font-semibold text-[#15803D] hover:underline"
            >
              <span>{r.reference}</span>
              <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
            </button>
          );
        }
        if (r.inventory_purchase_out > 0 && canOpen('inventory')) {
          return (
            <button
              type="button"
              onClick={() => navigateToWorkspace('inventory', 'movements')}
              className="inline-flex items-center gap-1 font-mono font-semibold text-[#15803D] hover:underline"
            >
              <span>{r.reference}</span>
              <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
            </button>
          );
        }
        return <span className="font-mono">{r.reference}</span>;
      },
    },
    { key: 'source_book', label: 'Disbursement Type', render: (r) => <StatusLabel tone="amber" label={r.source_book} /> },
    { key: 'payee', label: 'Payee / Member / Supplier', render: (r) => r.payee },
    { key: 'loan_principal_out', label: 'Loans Disbursed', align: 'right', render: (r) => <span className="font-mono">{formatPHP(r.loan_principal_out)}</span> },
    { key: 'inventory_purchase_out', label: 'Inventory Purchases', align: 'right', render: (r) => <span className="font-mono">{formatPHP(r.inventory_purchase_out)}</span> },
    { key: 'total_cash_out', label: 'Total Cash Out', align: 'right', render: (r) => <span className="font-mono font-semibold text-[#B45309]">{formatPHP(r.total_cash_out)}</span> },
  ];

  const loanColumns: TableColumn<BirAccountingData['loans_subsidiary_ledger']['rows'][number]>[] = [
    {
      key: 'loan_number',
      label: 'Loan #',
      exportValue: (r) => r.loan_number,
      render: (r) =>
        canOpen('loans') ? (
          <button
            type="button"
            onClick={() => navigateToWorkspace('loans', undefined, { loanNumber: r.loan_number })}
            title={`Open ${r.loan_number} in Loans`}
            className="inline-flex items-center gap-1 font-mono font-semibold text-[#15803D] hover:underline"
          >
            <span>{r.loan_number}</span>
            <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
          </button>
        ) : (
          <span className="font-mono font-semibold">{r.loan_number}</span>
        ),
    },
    {
      key: 'member_name',
      label: 'Member',
      exportValue: (r) => `${r.member_name} (${r.membership_number})`,
      render: (r) =>
        canOpen('shareholders') ? (
          <button
            type="button"
            onClick={() =>
              navigateToWorkspace('shareholders', undefined, {
                memberQuery: r.membership_number || r.member_name,
              })
            }
            className="group text-left"
          >
            <div className="inline-flex items-center gap-1 font-medium text-[#0F172A] group-hover:text-[#15803D] group-hover:underline">
              <span>{r.member_name}</span>
              <ArrowUpRight className="h-3 w-3 shrink-0 text-[#15803D]" aria-hidden="true" />
            </div>
            <div className="font-mono text-[11px] text-[#64748B]">{r.membership_number}</div>
          </button>
        ) : (
          <div>
            <div className="font-medium">{r.member_name}</div>
            <div className="font-mono text-[11px] text-[#64748B]">{r.membership_number}</div>
          </div>
        ),
    },
    { key: 'disbursed_date', label: 'Disbursed', render: (r) => <span className="font-mono">{r.disbursed_date}</span> },
    { key: 'principal', label: 'Principal', align: 'right', render: (r) => <span className="font-mono">{formatPHP(r.principal)}</span> },
    { key: 'interest_rate', label: 'Fixed Rate', align: 'right', render: (r) => formatInterestRate(r.interest_rate) },
    { key: 'interest_amount', label: 'Flat Interest', align: 'right', render: (r) => <span className="font-mono">{formatPHP(r.interest_amount)}</span> },
    { key: 'total_collected', label: 'Collected', align: 'right', render: (r) => <span className="font-mono text-[#15803D]">{formatPHP(r.total_collected)}</span> },
    { key: 'outstanding_balance', label: 'Receivable', align: 'right', render: (r) => <span className="font-mono font-semibold">{formatPHP(r.outstanding_balance)}</span> },
    { key: 'status', label: 'Status', render: (r) => <StatusLabel tone={r.status === 'overdue' ? 'red' : r.status === 'fully_paid' ? 'green' : 'amber'} label={r.status} /> },
    { key: 'tax_treatment', label: 'Tax Treatment', defaultVisible: false, render: (r) => <span className="text-[11px]">{r.tax_treatment}</span> },
  ];

  function openSalesJournalDetail(r: BirAccountingData['sales_journal'][number]) {
    setSelectedDetail({
      title: r.invoice_number,
      subtitle: `Sales Journal · ${r.date}`,
      badge: { label: r.payment_method.toUpperCase(), tone: 'green' },
      fields: [
        { label: 'Sales Invoice #', value: r.invoice_number, mono: true },
        { label: 'Date', value: r.date, mono: true },
        { label: 'Customer / Member', value: `${r.customer_name} (${r.member_type})` },
        { label: 'Payment Method', value: r.payment_method.toUpperCase() },
        { label: 'Gross Sales', value: formatPHP(r.gross_sales), mono: true },
        { label: 'VAT-Exempt Sales', value: formatPHP(r.vat_exempt_sales), mono: true },
        { label: 'VATable Sales', value: formatPHP(r.vatable_sales), mono: true },
        { label: 'Output VAT', value: formatPHP(r.output_vat), mono: true },
        { label: 'Net Sales', value: formatPHP(r.net_sales), mono: true, fullWidth: true },
      ],
      actions: canOpen('pos')
        ? [
            {
              label: 'Open in POS Sales & Returns',
              primary: true,
              onClick: () => navigateToWorkspace('pos', 'sales', { query: r.invoice_number }),
            },
          ]
        : [],
    });
  }

  function openAnnexDetail(r: BirAccountingData['inventory_annex_a']['rows'][number]) {
    setSelectedDetail({
      title: r.description,
      subtitle: `Annex A Inventory · SKU ${r.sku}`,
      badge: { label: r.classification, tone: 'green' },
      fields: [
        { label: 'SKU Code', value: r.sku, mono: true },
        { label: 'Category', value: r.classification },
        { label: 'Location', value: r.location },
        { label: 'Unit of Measure', value: r.unit_of_measure },
        { label: 'Quantity on Hand', value: r.quantity_on_hand.toLocaleString(), mono: true },
        { label: 'Unit Cost', value: formatPHP(r.unit_cost), mono: true },
        { label: 'Total Valuation', value: formatPHP(r.total_cost), mono: true, fullWidth: true },
      ],
      actions: canOpen('inventory')
        ? [
            {
              label: 'Open in Products & Inventory',
              primary: true,
              onClick: () => navigateToWorkspace('inventory', 'balances', { query: r.sku }),
            },
          ]
        : [],
    });
  }

  function openCrjDetail(r: BirAccountingData['cash_receipts_journal']['rows'][number]) {
    const actions: NonNullable<RecordDetailSpec['actions']> = [];
    if (r.sales_amount > 0 && canOpen('pos')) {
      actions.push({
        label: 'Open in POS Sales & Returns',
        primary: true,
        onClick: () => navigateToWorkspace('pos', 'sales', { query: r.reference }),
      });
    }
    if ((r.loan_principal_amount > 0 || r.loan_interest_amount > 0) && canOpen('loans')) {
      actions.push({
        label: 'Open in Loans',
        primary: actions.length === 0,
        onClick: () => navigateToWorkspace('loans', undefined, { query: r.payor }),
      });
    }
    if (r.share_capital_amount > 0 && canOpen('shareholders')) {
      actions.push({
        label: 'Open in Shareholders',
        primary: actions.length === 0,
        onClick: () => navigateToWorkspace('shareholders', undefined, { memberQuery: r.payor }),
      });
    }
    setSelectedDetail({
      title: r.reference,
      subtitle: `Cash Receipts Journal · ${r.date}`,
      badge: { label: r.source_book, tone: 'green' },
      fields: [
        { label: 'Reference / OR #', value: r.reference, mono: true },
        { label: 'Date', value: r.date, mono: true },
        { label: 'Source Book', value: r.source_book },
        { label: 'Payor / Member', value: r.payor },
        { label: 'Sales', value: formatPHP(r.sales_amount), mono: true },
        { label: 'Share Capital', value: formatPHP(r.share_capital_amount), mono: true },
        { label: 'Loan Principal', value: formatPHP(r.loan_principal_amount), mono: true },
        { label: 'Interest Income', value: formatPHP(r.loan_interest_amount), mono: true },
        { label: 'Total Cash In', value: formatPHP(r.total_cash_in), mono: true, fullWidth: true },
      ],
      actions,
    });
  }

  function openCdjDetail(r: BirAccountingData['cash_disbursements_journal']['rows'][number]) {
    const actions: NonNullable<RecordDetailSpec['actions']> = [];
    if (r.loan_principal_out > 0 && canOpen('loans')) {
      actions.push({
        label: 'Open Loan Account',
        primary: true,
        onClick: () => navigateToWorkspace('loans', undefined, { loanNumber: r.reference }),
      });
    }
    if (r.inventory_purchase_out > 0 && canOpen('inventory')) {
      actions.push({
        label: 'Open Inventory Ledger Movements',
        primary: actions.length === 0,
        onClick: () => navigateToWorkspace('inventory', 'movements'),
      });
    }
    setSelectedDetail({
      title: r.reference,
      subtitle: `Cash Disbursements Journal · ${r.date}`,
      badge: { label: r.source_book, tone: 'amber' },
      fields: [
        { label: 'Reference #', value: r.reference, mono: true },
        { label: 'Date', value: r.date, mono: true },
        { label: 'Disbursement Type', value: r.source_book },
        { label: 'Payee / Member / Supplier', value: r.payee },
        { label: 'Loans Disbursed', value: formatPHP(r.loan_principal_out), mono: true },
        { label: 'Inventory Purchases', value: formatPHP(r.inventory_purchase_out), mono: true },
        { label: 'Total Cash Out', value: formatPHP(r.total_cash_out), mono: true, fullWidth: true },
      ],
      actions,
    });
  }

  function openLoanLedgerDetail(r: BirAccountingData['loans_subsidiary_ledger']['rows'][number]) {
    const actions: NonNullable<RecordDetailSpec['actions']> = [];
    if (canOpen('loans')) {
      actions.push({
        label: 'Open Loan Account',
        primary: true,
        onClick: () => navigateToWorkspace('loans', undefined, { loanNumber: r.loan_number }),
      });
    }
    if (canOpen('shareholders')) {
      actions.push({
        label: 'Open Member Profile',
        onClick: () =>
          navigateToWorkspace('shareholders', undefined, {
            memberQuery: r.membership_number || r.member_name,
          }),
      });
    }
    setSelectedDetail({
      title: r.loan_number,
      subtitle: `${r.member_name} · ${r.membership_number}`,
      badge: {
        label: r.status.replaceAll('_', ' '),
        tone: r.status === 'overdue' ? 'red' : r.status === 'fully_paid' ? 'green' : 'amber',
      },
      fields: [
        { label: 'Loan #', value: r.loan_number, mono: true },
        { label: 'Disbursed Date', value: r.disbursed_date, mono: true },
        { label: 'Member', value: `${r.member_name} (${r.membership_number})` },
        { label: 'Tax Treatment', value: r.tax_treatment },
        { label: 'Principal', value: formatPHP(r.principal), mono: true },
        { label: 'Fixed Rate', value: formatInterestRate(r.interest_rate), mono: true },
        { label: 'Flat Interest', value: formatPHP(r.interest_amount), mono: true },
        { label: 'Total Collected', value: formatPHP(r.total_collected), mono: true },
        { label: 'Outstanding Receivable', value: formatPHP(r.outstanding_balance), mono: true },
      ],
      actions,
    });
  }

  function openTrialBalanceDetail(r: BirAccountingData['financial_statements']['trial_balance']['rows'][number]) {
    const lower = `${r.account} ${r.category}`.toLowerCase();
    const actions: NonNullable<RecordDetailSpec['actions']> = [];
    if (lower.includes('inventory') && canOpen('inventory')) {
      actions.push({
        label: 'Open Products & Inventory',
        primary: true,
        onClick: () => navigateToWorkspace('inventory', 'balances'),
      });
    } else if ((lower.includes('loan') || lower.includes('interest')) && canOpen('loans')) {
      actions.push({
        label: 'Open Loans',
        primary: true,
        onClick: () => navigateToWorkspace('loans'),
      });
    } else if (lower.includes('share capital') && canOpen('shareholders')) {
      actions.push({
        label: 'Open Shareholders',
        primary: true,
        onClick: () => navigateToWorkspace('shareholders'),
      });
    } else if ((lower.includes('sales') || lower.includes('cost of goods')) && canOpen('pos')) {
      actions.push({
        label: 'Open POS Sales & Returns',
        primary: true,
        onClick: () => navigateToWorkspace('pos', 'sales'),
      });
    } else if (lower.includes('cash')) {
      actions.push({
        label: 'Open Cash Receipts & Disbursements',
        primary: true,
        onClick: () => setBookTab('cash_books'),
      });
    }
    setSelectedDetail({
      title: `${r.code} — ${r.account}`,
      subtitle: 'General Ledger Trial Balance Account',
      badge: { label: r.category, tone: 'green' },
      fields: [
        { label: 'Account Code', value: r.code, mono: true },
        { label: 'Account Title', value: r.account },
        { label: 'Category', value: r.category },
        { label: 'Reporting Window', value: `${start} → ${end}`, mono: true },
        { label: 'Debit Balance', value: r.debit > 0 ? formatPHP(r.debit) : '—', mono: true },
        { label: 'Credit Balance', value: r.credit > 0 ? formatPHP(r.credit) : '—', mono: true },
      ],
      actions,
    });
  }

  return (
    <div className="space-y-5">
      {/* Accounting Header & Export Bar */}
      <div className="rounded-xl border border-[#E2E8E4] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-base font-bold text-[#0F172A]">
                {data.taxpayer.registered_name}
              </h3>
              <StatusLabel tone="green" label={taxClassLabel(data.taxpayer.tax_classification)} />
            </div>
            <div className="font-mono text-xs text-[#475569]">
              TIN: <strong>{data.taxpayer.tin}</strong> · RDO: <strong>{data.taxpayer.rdo_code}</strong> · CTE/COR:{' '}
              {data.taxpayer.bir_certificate_no || '—'} · CAS AC: {data.taxpayer.cas_ac_no || '—'}
            </div>
            <div className="text-xs text-[#64748B]">{data.taxpayer.registered_address}</div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const file = exportBirExcelWorkbook(data);
                toast.success(`Exported 8-sheet Accounting Excel workbook: ${file}`);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] hover:border-[#15803D]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#15803D]" /> Export Accounting Excel (8 Sheets)
            </button>
            <button
              type="button"
              onClick={() => {
                const file = exportBirOfficialPdf(data);
                toast.success(`Exported Accounting PDF report: ${file}`);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#15803D] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#166534]"
            >
              <Download className="h-3.5 w-3.5" /> Export Accounting PDF
            </button>
          </div>
        </div>

        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          Verify taxpayer details, tax treatment, and invoice registration with your accountant before using these reports for filing.
        </p>

        {/* Date Period Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8E4] pt-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button type="button" onClick={() => applyPreset('month')} className="rounded-lg border border-[#CBD5E1] px-2.5 py-1 hover:border-[#15803D]">This Month</button>
            <button type="button" onClick={() => applyPreset('quarter')} className="rounded-lg border border-[#CBD5E1] px-2.5 py-1 hover:border-[#15803D]">This Quarter</button>
            <button type="button" onClick={() => applyPreset('ytd')} className="rounded-lg border border-[#CBD5E1] px-2.5 py-1 hover:border-[#15803D]">Year-to-Date</button>
            <input type="date" value={start} max={end} onChange={(e) => setStart(e.target.value)} className="rounded-lg border border-[#CBD5E1] px-2.5 py-1" aria-label="Accounting start date" />
            <span className="text-[#64748B]">to</span>
            <input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} className="rounded-lg border border-[#CBD5E1] px-2.5 py-1" aria-label="Accounting end date" />
          </div>

          <div className="inline-flex flex-wrap gap-1 rounded-lg border border-[#E2E8E4] bg-[#F7F9F8] p-1">
            {(
              [
                { id: 'z_sales', label: 'Z-Reading & Sales Journal', icon: ReceiptText },
                { id: 'inventory_purchases', label: 'Annex A Inventory & Purchases', icon: BookOpen },
                { id: 'cash_books', label: 'Cash Receipts & Disbursements', icon: Landmark },
                { id: 'loans_ledger', label: 'Loans Sub-Ledger', icon: Landmark },
                { id: 'statements', label: 'Financial Statements & TB', icon: Scale },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setBookTab(t.id)}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium ${
                    bookTab === t.id ? 'bg-[#0F172A] text-white' : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  <Icon className="h-3 w-3" /> {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* TAB 1: POS Z-READING & SALES JOURNAL */}
      {bookTab === 'z_sales' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">Invoice Range (EOPT RA 11976)</div>
              <div className="mt-1 font-mono text-sm font-bold text-[#0F172A]">
                {z.beginning_invoice} → {z.ending_invoice}
              </div>
              <div className="mt-1 text-[11px] text-[#64748B]">
                {z.completed_transactions} completed · {z.returned_transactions} returned
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">Net Sales (Gross − Returns)</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#15803D]">{formatPHP(z.net_sales)}</div>
              <div className="mt-1 text-[11px] text-[#64748B]">
                Gross: {formatPHP(z.gross_sales)} · Returns: {formatPHP(z.sales_returns)}
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">VAT-Exempt / VATable Split</div>
              <div className="mt-1 font-mono text-sm font-bold text-[#0F172A]">
                Exempt: {formatPHP(z.vat_exempt_sales)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-[#64748B]">
                VATable: {formatPHP(z.vatable_sales)} · VAT: {formatPHP(z.output_vat)} · 3% Tax: {formatPHP(z.percentage_tax)}
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">Accumulated Grand Total</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#0F172A]">
                {formatPHP(z.accumulated_grand_total)}
              </div>
              <div className="mt-1 text-[11px] text-[#64748B]">All-time POS & Online Shop ledger</div>
            </div>
          </div>

          <AdvancedDataTable
            tableId="bir_sales_journal"
            title="Sales Journal (SJ)"
            subtitle="Chronological sales invoice register · Click any row to inspect details"
            rows={data.sales_journal}
            columns={salesColumns}
            onRowClick={openSalesJournalDetail}
            exportFilename="accounting-sales-journal"
          />
        </div>
      ) : null}

      {/* TAB 2: ANNEX A INVENTORY & PURCHASES */}
      {bookTab === 'inventory_purchases' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">Annex A SKUs & Quantity</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#0F172A]">
                {data.inventory_annex_a.total_skus} SKUs · {data.inventory_annex_a.total_quantity_base.toLocaleString()} kg
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">Total Inventory Cost Valuation</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#15803D]">
                {formatPHP(data.inventory_annex_a.total_valuation)}
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">Period Stock Purchases (PJ)</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#0F172A]">
                {formatPHP(data.purchase_journal.total_cost)}
              </div>
              <div className="mt-1 text-[11px] text-[#64748B]">{data.purchase_journal.total_receipts} supplier receipt line(s)</div>
            </div>
          </div>

          <AdvancedDataTable
            tableId="bir_annex_a"
            title="Annual Inventory List — Annex A"
            subtitle="Merchandising / Trading inventory schedule · Click any row to inspect details"
            rows={data.inventory_annex_a.rows}
            columns={annexColumns}
            onRowClick={openAnnexDetail}
            exportFilename="accounting-annex-a-inventory"
          />
        </div>
      ) : null}

      {/* TAB 3: CASH RECEIPTS & CASH DISBURSEMENTS */}
      {bookTab === 'cash_books' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">Total Cash Receipts (CRJ)</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#15803D]">
                {formatPHP(data.cash_receipts_journal.total_cash_in)}
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">Share Capital Inflows</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#0F172A]">
                {formatPHP(data.cash_receipts_journal.total_share_capital)}
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">Loan Interest Collected</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#0F766E]">
                {formatPHP(data.cash_receipts_journal.total_loan_interest)}
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">Total Cash Disbursements (CDJ)</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#B45309]">
                {formatPHP(data.cash_disbursements_journal.total_cash_out)}
              </div>
            </div>
          </div>

          <AdvancedDataTable
            tableId="bir_crj"
            title="Cash Receipts Journal (CRJ)"
            subtitle="All cash inflows across POS Sales, Verified Share Capital, and Loan Repayments · Click any row to inspect details"
            rows={data.cash_receipts_journal.rows}
            columns={crjColumns}
            onRowClick={openCrjDetail}
            exportFilename="accounting-cash-receipts-journal"
          />

          <AdvancedDataTable
            tableId="bir_cdj"
            title="Cash Disbursements Journal (CDJ)"
            subtitle="All cash outflows across Member Loan Disbursements and Supplier Inventory Purchases · Click any row to inspect details"
            rows={data.cash_disbursements_journal.rows}
            columns={cdjColumns}
            onRowClick={openCdjDetail}
            exportFilename="accounting-cash-disbursements-journal"
          />
        </div>
      ) : null}

      {/* TAB 4: LOANS SUBSIDIARY LEDGER */}
      {bookTab === 'loans_ledger' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">Member Loan Accounts</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#0F172A]">
                {data.loans_subsidiary_ledger.total_accounts}
              </div>
              <div className="mt-1 text-[11px] text-[#15803D]">VAT-Exempt &amp; DST-Exempt (RA 9520)</div>
            </div>
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">Total Loans Receivable (AR)</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#0F172A]">
                {formatPHP(data.loans_subsidiary_ledger.total_outstanding_receivable)}
              </div>
            </div>
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-4">
              <div className="text-xs text-[#64748B]">Portfolio Contracted Interest</div>
              <div className="mt-1 font-mono text-xl font-bold text-[#15803D]">
                {formatPHP(data.loans_subsidiary_ledger.total_portfolio_interest)}
              </div>
            </div>
          </div>

          <AdvancedDataTable
            tableId="bir_loans_sub_ledger"
            title="Loans Receivable Subsidiary Ledger"
            subtitle="Detailed debtor ledger supporting Loans Receivable · Click any row to inspect details"
            rows={data.loans_subsidiary_ledger.rows}
            columns={loanColumns}
            onRowClick={openLoanLedgerDetail}
            exportFilename="accounting-loans-subsidiary-ledger"
          />
        </div>
      ) : null}

      {/* TAB 5: FINANCIAL STATEMENTS & TRIAL BALANCE */}
      {bookTab === 'statements' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5 space-y-3">
              <h4 className="font-display text-sm font-semibold text-[#0F172A]">
                Statement of Comprehensive Income (Income Statement)
              </h4>
              <div className="divide-y divide-[#E2E8E4] text-xs">
                <div className="flex justify-between py-2"><span>Gross Sales</span><span className="font-mono">{formatPHP(is.gross_sales)}</span></div>
                <div className="flex justify-between py-2 text-[#B45309]"><span>Less: Sales Returns</span><span className="font-mono">({formatPHP(is.sales_returns)})</span></div>
                <div className="flex justify-between py-2 font-semibold"><span>Net Sales</span><span className="font-mono">{formatPHP(is.net_sales)}</span></div>
                <div className="flex justify-between py-2 text-[#B45309]"><span>Less: Estimated cost of goods sold</span><span className="font-mono">({formatPHP(is.cost_of_goods_sold)})</span></div>
                <div className="flex justify-between py-2 font-semibold"><span>Estimated gross profit</span><span className="font-mono">{formatPHP(is.gross_profit)}</span></div>
                {is.net_sales > 0 && <div className="flex justify-between py-2">
                  <span>Estimated gross margin</span>
                  <span className="font-mono">{(is.gross_profit / is.net_sales).toLocaleString('en-PH', { style: 'percent', maximumFractionDigits: 1 })}</span>
                </div>}
                <div className="flex justify-between py-2 text-[#15803D]"><span>Add: Loan Interest Income Collected</span><span className="font-mono">{formatPHP(is.loan_interest_income)}</span></div>
                {is.percentage_tax > 0 ? (
                  <div className="flex justify-between py-2 text-[#B45309]"><span>Less: 3% Percentage Tax</span><span className="font-mono">({formatPHP(is.percentage_tax)})</span></div>
                ) : null}
                <div className="flex justify-between py-2.5 text-sm font-bold text-[#15803D]">
                  <span>Net Surplus / Net Income</span>
                  <span className="font-mono">{formatPHP(is.net_surplus)}</span>
                </div>
              </div>
              <p className="text-xs text-slate-600">Product costs use the current catalog. Changes to catalog costs can change the estimated margins for past sales.</p>
            </div>

            <div className="rounded-xl border border-[#E2E8E4] bg-white p-5 space-y-3">
              <h4 className="font-display text-sm font-semibold text-[#0F172A]">
                Statement of Financial Position (Balance Sheet Snapshot)
              </h4>
              <div className="divide-y divide-[#E2E8E4] text-xs">
                <div className="flex justify-between py-2"><span>Cash &amp; Cash Equivalents</span><span className="font-mono">{formatPHP(bs.cash_and_equivalents)}</span></div>
                <div className="flex justify-between py-2"><span>Merchandise Inventory (Annex A Cost)</span><span className="font-mono">{formatPHP(bs.merchandise_inventory)}</span></div>
                <div className="flex justify-between py-2"><span>Loans Receivable — Members</span><span className="font-mono">{formatPHP(bs.loans_receivable)}</span></div>
                <div className="flex justify-between py-2 font-bold text-[#0F172A]"><span>TOTAL ASSETS</span><span className="font-mono">{formatPHP(bs.total_assets)}</span></div>
                <div className="flex justify-between py-2"><span>Tax Payable (Output VAT / % Tax)</span><span className="font-mono">{formatPHP(bs.tax_payable)}</span></div>
                <div className="flex justify-between py-2"><span>Verified Member Share Capital</span><span className="font-mono">{formatPHP(bs.verified_share_capital)}</span></div>
                <div className="flex justify-between py-2"><span>Accumulated Surplus / Equity</span><span className="font-mono">{formatPHP(bs.accumulated_surplus)}</span></div>
                <div className="flex justify-between py-2.5 text-sm font-bold text-[#15803D]">
                  <span>TOTAL LIABILITIES &amp; EQUITY</span>
                  <span className="font-mono">{formatPHP(bs.total_liabilities_and_equity)}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2E8E4] bg-white">
            <div className="flex items-center justify-between border-b border-[#E2E8E4] px-5 py-4">
              <div>
                <h4 className="font-display text-sm font-semibold text-[#0F172A]">General Ledger Trial Balance Summary</h4>
                <p className="text-xs text-[#64748B]">Double-entry control summary reconciling Assets, Liabilities, Equity, Revenue, and COGS</p>
              </div>
              <StatusLabel tone={tb.is_balanced ? 'green' : 'red'} label={tb.is_balanced ? 'Balanced' : 'Unbalanced'} />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2E8E4] bg-[#F7F9F8] text-[#475569]">
                  <tr>
                    <th className="px-5 py-2.5">Code</th>
                    <th className="px-5 py-2.5">Account Title</th>
                    <th className="px-5 py-2.5">Category</th>
                    <th className="px-5 py-2.5 text-right">Debit (₱)</th>
                    <th className="px-5 py-2.5 text-right">Credit (₱)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8E4]">
                  {tb.rows.map((r) => (
                    <tr
                      key={r.code}
                      onClick={() => openTrialBalanceDetail(r)}
                      className="cursor-pointer transition-colors hover:bg-emerald-50/50"
                    >
                      <td className="px-5 py-2.5 font-mono text-[#64748B]">{r.code}</td>
                      <td className="px-5 py-2.5 font-medium text-[#15803D] hover:underline">{r.account}</td>
                      <td className="px-5 py-2.5 text-[#475569]">{r.category}</td>
                      <td className="px-5 py-2.5 text-right font-mono">{r.debit > 0 ? formatPHP(r.debit) : '—'}</td>
                      <td className="px-5 py-2.5 text-right font-mono">{r.credit > 0 ? formatPHP(r.credit) : '—'}</td>
                    </tr>
                  ))}
                  <tr className="bg-[#F7F9F8] font-bold text-[#0F172A]">
                    <td colSpan={3} className="px-5 py-3">TOTAL DEBITS / CREDITS</td>
                    <td className="px-5 py-3 text-right font-mono">{formatPHP(tb.total_debits)}</td>
                    <td className="px-5 py-3 text-right font-mono">{formatPHP(tb.total_credits)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      <RecordDetailDialog detail={selectedDetail} onClose={() => setSelectedDetail(null)} />
    </div>
  );
}
