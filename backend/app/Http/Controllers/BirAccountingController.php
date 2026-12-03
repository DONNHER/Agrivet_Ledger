<?php

namespace App\Http\Controllers;

use App\Support\Api;
use App\Support\SiteSettings;
use App\Support\Sql;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class BirAccountingController extends Controller
{
    public function summary(Request $request): JsonResponse
    {
        $input = $request->validate([
            'start' => 'sometimes|nullable|date_format:Y-m-d',
            'end' => 'sometimes|nullable|date_format:Y-m-d',
        ]);

        $now = CarbonImmutable::now('Asia/Manila');
        $startDate = $input['start'] ?? $now->startOfYear()->toDateString();
        $endDate = $input['end'] ?? $now->toDateString();
        $startIso = $startDate.'T00:00:00.000Z';
        $endIso = $endDate.'T23:59:59.999Z';
        $dates = [$startIso, $endIso];

        $bir = SiteSettings::category('bir');
        $taxClass = (string) ($bir['tax_classification'] ?? 'coop_vat_exempt');
        $vatRate = (float) ($bir['vat_rate'] ?? 0.12);
        $pctRate = (float) ($bir['percentage_tax_rate'] ?? 0.03);

        // 1. SALES JOURNAL & POS Z-READING (EOPT RA 11976)
        $rawSales = Sql::all(<<<'SQL'
            SELECT s.id, s.sale_number, s.created_at, s.total, s.payment_method, s.source, s.status,
                   s.shareholder_id,
                   COALESCE(sp.first_name || ' ' || sp.last_name, 'Walk-in Customer') AS customer_name,
                   COALESCE(sp.membership_number, '') AS membership_number,
                   COALESCE(u.name, 'Cashier') AS cashier_name,
                   COALESCE((
                       SELECT SUM(si.quantity_base * p.cost_price)
                       FROM sale_items si
                       JOIN products p ON p.id = si.product_id
                       WHERE si.sale_id = s.id
                   ), 0) AS cogs
            FROM sales s
            LEFT JOIN shareholder_profiles sp ON sp.id = s.shareholder_id
            LEFT JOIN users u ON u.id = s.cashier_id
            WHERE s.created_at >= ? AND s.created_at <= ?
            ORDER BY s.created_at ASC, s.sale_number ASC
            SQL, $dates);

        $salesJournal = [];
        $grossSales = 0.0;
        $salesReturns = 0.0;
        $totalVatExempt = 0.0;
        $totalVatable = 0.0;
        $totalOutputVat = 0.0;
        $totalPctTax = 0.0;
        $totalCogs = 0.0;
        $returnedCount = 0;
        $paymentBreakdown = [];

        foreach ($rawSales as $sale) {
            $amount = round((float) $sale['total'], 2);
            $isReturned = $sale['status'] === 'returned';
            $isMember = !empty($sale['shareholder_id']);
            $gross = $amount;
            $returns = $isReturned ? $amount : 0.0;
            $net = round($gross - $returns, 2);

            $vatExempt = 0.0;
            $vatable = 0.0;
            $outputVat = 0.0;
            $pctTax = 0.0;

            if ($net > 0) {
                if ($taxClass === 'vat_registered') {
                    $vatable = round($net / (1 + $vatRate), 2);
                    $outputVat = round($net - $vatable, 2);
                } elseif ($taxClass === 'non_vat') {
                    $vatExempt = $net;
                    $pctTax = round($net * $pctRate, 2);
                } else {
                    // coop_vat_exempt: RA 9520 / NIRC Sec. 109 VAT-Exempt Agricultural Cooperative
                    $vatExempt = $net;
                }
            }

            $cogs = $isReturned ? 0.0 : round((float) $sale['cogs'], 2);
            $grossSales += $gross;
            $salesReturns += $returns;
            $totalVatExempt += $vatExempt;
            $totalVatable += $vatable;
            $totalOutputVat += $outputVat;
            $totalPctTax += $pctTax;
            $totalCogs += $cogs;
            if ($isReturned) {
                $returnedCount++;
            } else {
                $pm = (string) ($sale['payment_method'] ?: 'cash');
                $paymentBreakdown[$pm] ??= ['payment_method' => $pm, 'count' => 0, 'total' => 0.0];
                $paymentBreakdown[$pm]['count']++;
                $paymentBreakdown[$pm]['total'] = round($paymentBreakdown[$pm]['total'] + $net, 2);
            }

            $salesJournal[] = [
                'id' => $sale['id'],
                'date' => substr((string) $sale['created_at'], 0, 10),
                'created_at' => $sale['created_at'],
                'invoice_number' => $sale['sale_number'],
                'customer_name' => $sale['customer_name'],
                'member_type' => $isMember ? 'Member' : 'Non-Member',
                'membership_number' => $sale['membership_number'],
                'cashier_name' => $sale['cashier_name'],
                'payment_method' => $sale['payment_method'] ?: 'cash',
                'status' => $sale['status'],
                'gross_sales' => $gross,
                'sales_returns' => $returns,
                'net_sales' => $net,
                'vat_exempt_sales' => $vatExempt,
                'vatable_sales' => $vatable,
                'output_vat' => $outputVat,
                'percentage_tax' => $pctTax,
                'cogs' => $cogs,
            ];
        }

        $netSalesTotal = round($grossSales - $salesReturns, 2);
        $accumulatedGrand = round((float) (Sql::one("SELECT COALESCE(SUM(total), 0) AS total FROM sales WHERE status <> 'returned'")['total'] ?? 0), 2);
        $firstInvoice = $salesJournal[0]['invoice_number'] ?? '—';
        $lastInvoice = count($salesJournal) > 0 ? $salesJournal[count($salesJournal) - 1]['invoice_number'] : '—';

        $posZReading = [
            'beginning_invoice' => $firstInvoice,
            'ending_invoice' => $lastInvoice,
            'total_transactions' => count($salesJournal),
            'completed_transactions' => count($salesJournal) - $returnedCount,
            'returned_transactions' => $returnedCount,
            'gross_sales' => round($grossSales, 2),
            'sales_returns' => round($salesReturns, 2),
            'net_sales' => $netSalesTotal,
            'vat_exempt_sales' => round($totalVatExempt, 2),
            'vatable_sales' => round($totalVatable, 2),
            'output_vat' => round($totalOutputVat, 2),
            'percentage_tax' => round($totalPctTax, 2),
            'accumulated_grand_total' => $accumulatedGrand,
            'by_payment_method' => array_values($paymentBreakdown),
        ];

        // 2. INVENTORY ANNEX A (RMC 57-2015 / RMC 8-2023) & PURCHASE JOURNAL
        $annexRows = Sql::all(<<<'SQL'
            SELECT CASE WHEN ib.location_id IS NULL OR ib.location_id = 'loc-main' THEN p.id
                        ELSE p.id || ':' || ib.location_id END AS id,
                   p.sku, p.name AS description, c.name AS classification,
                   COALESCE(ib.location_name, 'Main Cooperative Warehouse') AS location,
                   p.base_unit AS unit_of_measure,
                   COALESCE(ib.quantity_base, 0) AS quantity_on_hand,
                   p.cost_price AS unit_cost
            FROM products p
            JOIN categories c ON c.id = p.category_id
            LEFT JOIN inventory_balances ib ON ib.product_id = p.id
            WHERE p.deleted_at IS NULL
            ORDER BY c.name ASC, p.sku ASC, ib.location_name ASC
            SQL);

        $inventoryAnnexA = [];
        $totalInventoryValue = 0.0;
        $totalInventoryQty = 0.0;
        foreach ($annexRows as $item) {
            $qty = round((float) $item['quantity_on_hand'], 4);
            $cost = round((float) $item['unit_cost'], 2);
            $totalVal = round($qty * $cost, 2);
            $totalInventoryValue += $totalVal;
            $totalInventoryQty += $qty;
            $inventoryAnnexA[] = [
                'id' => $item['id'],
                'sku' => $item['sku'],
                'description' => $item['description'],
                'classification' => $item['classification'],
                'location' => $item['location'],
                'unit_of_measure' => $item['unit_of_measure'],
                'quantity_on_hand' => $qty,
                'unit_cost' => $cost,
                'total_cost' => $totalVal,
            ];
        }

        $purchaseRows = Sql::all(<<<'SQL'
            SELECT sr.id, sr.receipt_number, sr.created_at,
                   COALESCE(sup.name, 'Supplier') AS supplier_name,
                   p.sku, p.name AS product_name,
                   COALESCE(pu.unit_name, p.base_unit) AS unit_name,
                   sri.quantity, sri.conversion_factor, p.cost_price
            FROM stock_receipts sr
            JOIN stock_receipt_items sri ON sri.receipt_id = sr.id
            LEFT JOIN suppliers sup ON sup.id = sr.supplier_id
            JOIN products p ON p.id = sri.product_id
            LEFT JOIN product_units pu ON pu.id = sri.unit_id
            WHERE sr.created_at >= ? AND sr.created_at <= ?
            ORDER BY sr.created_at ASC
            SQL, $dates);

        $purchaseJournal = [];
        $totalPurchases = 0.0;
        foreach ($purchaseRows as $pr) {
            $qtyBase = round((float) $pr['quantity'] * (float) $pr['conversion_factor'], 4);
            $unitCost = round((float) $pr['cost_price'], 2);
            $lineCost = round($qtyBase * $unitCost, 2);
            $totalPurchases += $lineCost;
            $purchaseJournal[] = [
                'id' => $pr['id'],
                'date' => substr((string) $pr['created_at'], 0, 10),
                'receipt_number' => $pr['receipt_number'],
                'supplier_name' => $pr['supplier_name'],
                'sku' => $pr['sku'],
                'product_name' => $pr['product_name'],
                'unit_name' => $pr['unit_name'],
                'quantity' => (float) $pr['quantity'],
                'quantity_base' => $qtyBase,
                'unit_cost' => $unitCost,
                'total_cost' => $lineCost,
            ];
        }

        // 3. SHARE CAPITAL & LOAN PAYMENTS -> CASH RECEIPTS JOURNAL (CRJ)
        $capitalPayments = Sql::all(<<<'SQL'
            SELECT scp.id, scp.reference, scp.amount, scp.payment_method, scp.created_at,
                   sp.first_name || ' ' || sp.last_name AS member_name, sp.membership_number
            FROM share_capital_payments scp
            JOIN share_capital_accounts sca ON sca.id = scp.capital_account_id
            JOIN shareholder_profiles sp ON sp.id = sca.shareholder_id
            WHERE scp.status = 'verified' AND scp.created_at >= ? AND scp.created_at <= ?
            ORDER BY scp.created_at ASC
            SQL, $dates);

        $loanPayments = Sql::all(<<<'SQL'
            SELECT lp.id, lp.reference, lp.amount, lp.payment_method, lp.payment_date,
                   l.loan_number, l.principal, l.interest_amount,
                   sp.first_name || ' ' || sp.last_name AS member_name, sp.membership_number
            FROM loan_payments lp
            JOIN loans l ON l.id = lp.loan_id
            JOIN shareholder_profiles sp ON sp.id = l.shareholder_id
            WHERE lp.payment_date >= ? AND lp.payment_date <= ?
            ORDER BY lp.payment_date ASC
            SQL, $dates);

        $crj = [];
        $crjSalesTotal = 0.0;
        $crjCapitalTotal = 0.0;
        $crjLoanPrincipalTotal = 0.0;
        $crjLoanInterestTotal = 0.0;

        foreach ($salesJournal as $sj) {
            if ($sj['net_sales'] <= 0) {
                continue;
            }
            $crjSalesTotal += $sj['net_sales'];
            $crj[] = [
                'id' => 'crj-sale-'.$sj['id'],
                'date' => $sj['date'],
                'reference' => $sj['invoice_number'],
                'source_book' => 'POS / Shop Sales',
                'payor' => $sj['customer_name'],
                'payment_method' => $sj['payment_method'],
                'sales_amount' => $sj['net_sales'],
                'share_capital_amount' => 0.0,
                'loan_principal_amount' => 0.0,
                'loan_interest_amount' => 0.0,
                'total_cash_in' => $sj['net_sales'],
            ];
        }

        foreach ($capitalPayments as $cp) {
            $amt = round((float) $cp['amount'], 2);
            $crjCapitalTotal += $amt;
            $crj[] = [
                'id' => 'crj-cap-'.$cp['id'],
                'date' => substr((string) $cp['created_at'], 0, 10),
                'reference' => $cp['reference'],
                'source_book' => 'Share Capital',
                'payor' => $cp['member_name'].' ('.$cp['membership_number'].')',
                'payment_method' => $cp['payment_method'],
                'sales_amount' => 0.0,
                'share_capital_amount' => $amt,
                'loan_principal_amount' => 0.0,
                'loan_interest_amount' => 0.0,
                'total_cash_in' => $amt,
            ];
        }

        foreach ($loanPayments as $lp) {
            $amt = round((float) $lp['amount'], 2);
            $loanTotal = max(0.01, (float) $lp['principal'] + (float) $lp['interest_amount']);
            $interestShare = round($amt * ((float) $lp['interest_amount'] / $loanTotal), 2);
            $principalShare = round($amt - $interestShare, 2);
            $crjLoanPrincipalTotal += $principalShare;
            $crjLoanInterestTotal += $interestShare;
            $crj[] = [
                'id' => 'crj-loan-'.$lp['id'],
                'date' => substr((string) $lp['payment_date'], 0, 10),
                'reference' => $lp['reference'].' / '.$lp['loan_number'],
                'source_book' => 'Loan Repayment',
                'payor' => $lp['member_name'].' ('.$lp['membership_number'].')',
                'payment_method' => $lp['payment_method'],
                'sales_amount' => 0.0,
                'share_capital_amount' => 0.0,
                'loan_principal_amount' => $principalShare,
                'loan_interest_amount' => $interestShare,
                'total_cash_in' => $amt,
            ];
        }
        usort($crj, static fn (array $a, array $b) => strcmp($a['date'], $b['date']));
        $totalCashIn = round($crjSalesTotal + $crjCapitalTotal + $crjLoanPrincipalTotal + $crjLoanInterestTotal, 2);

        // 4. CASH DISBURSEMENTS JOURNAL (CDJ): Loan Disbursements + Inventory Purchases
        $disbursedLoans = Sql::all(<<<'SQL'
            SELECT l.id, l.loan_number, l.principal, l.disbursement_reference,
                   COALESCE(l.disbursed_at, l.created_at) AS disbursed_date,
                   sp.first_name || ' ' || sp.last_name AS member_name, sp.membership_number
            FROM loans l
            JOIN shareholder_profiles sp ON sp.id = l.shareholder_id
            WHERE l.status IN ('disbursed', 'active', 'overdue', 'fully_paid')
              AND COALESCE(l.disbursed_at, l.created_at) >= ?
              AND COALESCE(l.disbursed_at, l.created_at) <= ?
            ORDER BY COALESCE(l.disbursed_at, l.created_at) ASC
            SQL, $dates);

        $cdj = [];
        $cdjLoansOut = 0.0;
        $cdjPurchasesOut = 0.0;
        foreach ($disbursedLoans as $dl) {
            $amt = round((float) $dl['principal'], 2);
            $cdjLoansOut += $amt;
            $cdj[] = [
                'id' => 'cdj-loan-'.$dl['id'],
                'date' => substr((string) $dl['disbursed_date'], 0, 10),
                'reference' => ($dl['disbursement_reference'] ?: $dl['loan_number']),
                'source_book' => 'Loan Disbursement',
                'payee' => $dl['member_name'].' ('.$dl['membership_number'].')',
                'loan_principal_out' => $amt,
                'inventory_purchase_out' => 0.0,
                'total_cash_out' => $amt,
            ];
        }
        foreach ($purchaseJournal as $pj) {
            $amt = $pj['total_cost'];
            $cdjPurchasesOut += $amt;
            $cdj[] = [
                'id' => 'cdj-po-'.$pj['id'].'-'.$pj['sku'],
                'date' => $pj['date'],
                'reference' => $pj['receipt_number'],
                'source_book' => 'Inventory Purchase',
                'payee' => $pj['supplier_name'].' — '.$pj['product_name'],
                'loan_principal_out' => 0.0,
                'inventory_purchase_out' => $amt,
                'total_cash_out' => $amt,
            ];
        }
        usort($cdj, static fn (array $a, array $b) => strcmp($a['date'], $b['date']));
        $totalCashOut = round($cdjLoansOut + $cdjPurchasesOut, 2);

        // 5. LOANS RECEIVABLE SUBSIDIARY LEDGER (All Active/Period Loans Snapshot)
        $loanLedgerRows = Sql::all(<<<'SQL'
            SELECT l.id, l.loan_number, l.principal, l.interest_rate, l.interest_amount, l.term_months, l.status,
                   COALESCE(l.disbursed_at, l.created_at) AS disbursed_at,
                   sp.first_name || ' ' || sp.last_name AS member_name, sp.membership_number,
                   COALESCE(SUM(i.fees_due), 0) AS total_fees,
                   COALESCE(SUM(i.amount_paid), 0) AS total_paid
            FROM loans l
            JOIN shareholder_profiles sp ON sp.id = l.shareholder_id
            LEFT JOIN loan_installments i ON i.loan_id = l.id
            GROUP BY l.id, sp.first_name, sp.last_name, sp.membership_number
            ORDER BY l.created_at DESC
            SQL);

        $loansSubsidiary = [];
        $totalLoansReceivable = 0.0;
        $totalLoanInterestPortfolio = 0.0;
        foreach ($loanLedgerRows as $lr) {
            $principal = round((float) $lr['principal'], 2);
            $interest = round((float) $lr['interest_amount'], 2);
            $fees = round((float) $lr['total_fees'], 2);
            $payable = round($principal + $interest + $fees, 2);
            $paid = round((float) $lr['total_paid'], 2);
            $balance = round(max(0, $payable - $paid), 2);
            $totalLoansReceivable += $balance;
            $totalLoanInterestPortfolio += $interest;
            $loansSubsidiary[] = [
                'id' => $lr['id'],
                'loan_number' => $lr['loan_number'],
                'member_name' => $lr['member_name'],
                'membership_number' => $lr['membership_number'],
                'disbursed_date' => substr((string) $lr['disbursed_at'], 0, 10),
                'term_months' => (int) $lr['term_months'],
                'principal' => $principal,
                'interest_rate' => (float) $lr['interest_rate'],
                'interest_amount' => $interest,
                'total_payable' => $payable,
                'total_collected' => $paid,
                'outstanding_balance' => $balance,
                'status' => $lr['status'],
                'tax_treatment' => 'VAT-Exempt & DST-Exempt (RA 9520 Member Credit)',
            ];
        }

        // 6. CORE ACCOUNTING FINANCIAL STATEMENTS & TRIAL BALANCE
        $verifiedCapitalAllTime = round((float) (Sql::one("SELECT COALESCE(SUM(amount), 0) AS total FROM share_capital_payments WHERE status = 'verified'")['total'] ?? 0), 2);
        $grossProfit = round($netSalesTotal - $totalCogs, 2);
        $taxExpense = round($totalOutputVat + $totalPctTax, 2);
        $netSurplus = round($grossProfit + $crjLoanInterestTotal - $totalPctTax, 2);

        $netCashPosition = round(max(0, $totalCashIn - $totalCashOut + $verifiedCapitalAllTime - $crjCapitalTotal), 2);
        $totalAssets = round($netCashPosition + $totalInventoryValue + $totalLoansReceivable, 2);
        $taxPayable = round($totalOutputVat + $totalPctTax, 2);
        $retainedAndSurplus = round($totalAssets - $taxPayable - $verifiedCapitalAllTime, 2);

        $trialBalance = [
            ['code' => '1010', 'account' => 'Cash on Hand & in Bank', 'category' => 'Asset', 'debit' => $netCashPosition, 'credit' => 0.0],
            ['code' => '1200', 'account' => 'Merchandise Inventory (Annex A)', 'category' => 'Asset', 'debit' => round($totalInventoryValue, 2), 'credit' => 0.0],
            ['code' => '1300', 'account' => 'Loans Receivable — Members', 'category' => 'Asset', 'debit' => round($totalLoansReceivable, 2), 'credit' => 0.0],
            ['code' => '2100', 'account' => 'Output VAT / Percentage Tax Payable', 'category' => 'Liability', 'debit' => 0.0, 'credit' => $taxPayable],
            ['code' => '3100', 'account' => 'Verified Member Share Capital', 'category' => 'Equity', 'debit' => 0.0, 'credit' => $verifiedCapitalAllTime],
            ['code' => '3200', 'account' => 'Accumulated Surplus / Balancing Equity', 'category' => 'Equity', 'debit' => $retainedAndSurplus < 0 ? abs($retainedAndSurplus) : 0.0, 'credit' => $retainedAndSurplus >= 0 ? $retainedAndSurplus : 0.0],
            ['code' => '4100', 'account' => 'Sales Revenue (Period)', 'category' => 'Revenue', 'debit' => 0.0, 'credit' => $netSalesTotal],
            ['code' => '4200', 'account' => 'Loan Interest Income Collected (Period)', 'category' => 'Revenue', 'debit' => 0.0, 'credit' => round($crjLoanInterestTotal, 2)],
            ['code' => '5100', 'account' => 'Cost of Goods Sold (Period)', 'category' => 'Expense', 'debit' => round($totalCogs, 2), 'credit' => 0.0],
        ];
        // Include closing period offset so Trial Balance is strictly balanced (Debits == Credits)
        $periodNet = round($netSalesTotal + $crjLoanInterestTotal - $totalCogs, 2);
        if ($periodNet !== 0.0) {
            $trialBalance[] = [
                'code' => '3300',
                'account' => 'Current Period Income Summary Offset',
                'category' => 'Equity',
                'debit' => $periodNet > 0 ? $periodNet : 0.0,
                'credit' => $periodNet < 0 ? abs($periodNet) : 0.0,
            ];
        }
        $totalDebits = round(array_sum(array_column($trialBalance, 'debit')), 2);
        $totalCredits = round(array_sum(array_column($trialBalance, 'credit')), 2);

        return Api::ok('BIR accounting report generated.', [
            'taxpayer' => $bir,
            'period' => [
                'start' => $startDate,
                'end' => $endDate,
                'generated_at' => Api::now(),
            ],
            'pos_z_reading' => $posZReading,
            'sales_journal' => $salesJournal,
            'inventory_annex_a' => [
                'total_skus' => count(array_unique(array_column($inventoryAnnexA, 'sku'))),
                'total_quantity_base' => round($totalInventoryQty, 4),
                'total_valuation' => round($totalInventoryValue, 2),
                'rows' => $inventoryAnnexA,
            ],
            'purchase_journal' => [
                'total_receipts' => count($purchaseJournal),
                'total_cost' => round($totalPurchases, 2),
                'rows' => $purchaseJournal,
            ],
            'cash_receipts_journal' => [
                'total_sales' => round($crjSalesTotal, 2),
                'total_share_capital' => round($crjCapitalTotal, 2),
                'total_loan_principal' => round($crjLoanPrincipalTotal, 2),
                'total_loan_interest' => round($crjLoanInterestTotal, 2),
                'total_cash_in' => $totalCashIn,
                'rows' => $crj,
            ],
            'cash_disbursements_journal' => [
                'total_loans_disbursed' => round($cdjLoansOut, 2),
                'total_inventory_purchases' => round($cdjPurchasesOut, 2),
                'total_cash_out' => $totalCashOut,
                'rows' => $cdj,
            ],
            'loans_subsidiary_ledger' => [
                'total_accounts' => count($loansSubsidiary),
                'total_outstanding_receivable' => round($totalLoansReceivable, 2),
                'total_portfolio_interest' => round($totalLoanInterestPortfolio, 2),
                'rows' => $loansSubsidiary,
            ],
            'financial_statements' => [
                'income_statement' => [
                    'gross_sales' => round($grossSales, 2),
                    'sales_returns' => round($salesReturns, 2),
                    'net_sales' => $netSalesTotal,
                    'cost_of_goods_sold' => round($totalCogs, 2),
                    'gross_profit' => $grossProfit,
                    'loan_interest_income' => round($crjLoanInterestTotal, 2),
                    'output_vat' => round($totalOutputVat, 2),
                    'percentage_tax' => round($totalPctTax, 2),
                    'net_surplus' => $netSurplus,
                ],
                'balance_sheet' => [
                    'cash_and_equivalents' => $netCashPosition,
                    'merchandise_inventory' => round($totalInventoryValue, 2),
                    'loans_receivable' => round($totalLoansReceivable, 2),
                    'total_assets' => $totalAssets,
                    'tax_payable' => $taxPayable,
                    'verified_share_capital' => $verifiedCapitalAllTime,
                    'accumulated_surplus' => $retainedAndSurplus,
                    'total_liabilities_and_equity' => $totalAssets,
                ],
                'trial_balance' => [
                    'rows' => $trialBalance,
                    'total_debits' => $totalDebits,
                    'total_credits' => $totalCredits,
                    'is_balanced' => abs($totalDebits - $totalCredits) < 0.02,
                ],
            ],
        ]);
    }
}
