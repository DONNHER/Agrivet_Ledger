<?php

namespace Database\Seeders;

use App\Support\Api;
use App\Support\LoanLedger;
use App\Support\Sql;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use RuntimeException;

final class DemoLoansSeeder extends Seeder
{
    public function run(): void
    {
        $created = Sql::serialized(Sql::LOAN_WRITES, function (): bool {
            if (DB::table('loan_applications')->where('id', 'demo-loan-app-submitted')->exists()) {
                return false;
            }

            $reviewer = DB::table('users')
                ->where('role', 'manager')->where('account_status', 'active')->orderBy('id')->value('id');
            $policy = DB::table('loan_settings')->first();
            if ($reviewer === null || $policy === null) {
                throw new RuntimeException('A loan processor and loan policy are required to seed demo loans.');
            }

            $now = Api::now();
            $rate = (float) $policy->interest_rate;
            $term = (int) $policy->default_term_months;
            $applicant = $this->addBorrower('101', 'Applicant', $now);
            $borrower = $this->addBorrower('102', 'Borrower', $now);

            $this->addApplication('submitted', $applicant, 7500, $rate, $term, 'Purchase rice seed and fertilizer', 'submitted', $now);
            $this->addApplication('under-review', $applicant, 5000, $rate, $term, 'Purchase poultry feed', 'under_review', $now);

            foreach ([
                ['approval', 'DEMO-LN-001', 10000, 'Repair farm irrigation', 'approved'],
                ['active', 'DEMO-LN-002', 12000, 'Buy supplies for the next planting season', 'active'],
            ] as [$key, $number, $principal, $purpose, $status]) {
                $applicationId = $this->addApplication($key, $borrower, $principal, $rate, $term, $purpose, 'approved', $now, $reviewer);
                $loan = [
                    'id' => 'demo-loan-'.$key,
                    'loan_number' => $number,
                    'shareholder_id' => $borrower,
                    'application_id' => $applicationId,
                    'principal' => $principal,
                    'interest_rate' => $rate,
                    'interest_amount' => round($principal * $rate, 2),
                    'term_months' => $term,
                    'status' => $status,
                    'created_at' => $now,
                ];
                if ($status === 'active') {
                    $loan['disbursed_at'] = $now;
                    $loan['disbursement_reference'] = 'DEMO-DISB-002';
                }
                DB::table('loans')->insert($loan);

                if ($status === 'active') {
                    DB::table('loan_disbursements')->insert([
                        'id' => 'demo-loan-disbursement-002',
                        'loan_id' => $loan['id'],
                        'amount' => $principal,
                        'reference' => $loan['disbursement_reference'],
                        'disbursed_by' => $reviewer,
                        'disbursed_at' => $now,
                    ]);
                    DB::table('loan_installments')->insert(LoanLedger::schedule($loan, $now));
                }
            }

            return true;
        });

        $this->command?->info($created
            ? 'Created four demo applications and two demo loans.'
            : 'Demo loans have already been seeded.');
    }

    private function addBorrower(string $number, string $label, string $now): string
    {
        $userId = 'demo-loans-user-'.$number;
        $profileId = 'demo-loans-profile-'.$number;

        DB::table('users')->insert([
            'id' => $userId,
            'auth_user_id' => $userId,
            'name' => 'Demo '.$label,
            'email' => 'demo-loans-'.$number.'@agrivet.example',
            'password_hash' => password_hash(bin2hex(random_bytes(32)), PASSWORD_DEFAULT),
            'role' => 'shareholder',
            'account_status' => 'disabled',
            'created_at' => $now,
        ]);
        DB::table('shareholder_profiles')->insert([
            'id' => $profileId,
            'user_id' => $userId,
            'membership_number' => 'DEMO-SH-'.$number,
            'first_name' => 'Demo',
            'last_name' => $label,
            'created_at' => $now,
        ]);

        return $profileId;
    }

    private function addApplication(
        string $key,
        string $shareholderId,
        int $amount,
        float $rate,
        int $term,
        string $purpose,
        string $status,
        string $now,
        ?string $reviewer = null,
    ): string {
        $id = 'demo-loan-app-'.$key;
        $remarks = $reviewer === null ? null : 'Sample review for demonstration.';
        DB::table('loan_applications')->insert([
            'id' => $id,
            'shareholder_id' => $shareholderId,
            'requested_amount' => $amount,
            'interest_rate' => $rate,
            'term_months' => $term,
            'purpose' => 'Demo: '.$purpose,
            'status' => $status,
            'reviewer_id' => $reviewer,
            'reviewer_remarks' => $remarks,
            'reviewed_at' => $reviewer === null ? null : $now,
            'created_at' => $now,
        ]);
        if ($reviewer !== null) {
            DB::table('loan_reviews')->insert([
                'id' => 'demo-loan-review-'.$key,
                'application_id' => $id,
                'manager_id' => $reviewer,
                'decision' => 'approved',
                'remarks' => $remarks,
                'created_at' => $now,
            ]);
        }

        return $id;
    }
}
