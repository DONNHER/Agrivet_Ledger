<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;

class Membership
{
    public const LAND_DOCUMENT_TYPES = ['original_land_paper', 'notarized_land_paper'];

    public static function canAccessLoans(array $profile, float $paid, float $required): bool
    {
        return $profile['verification_status'] === 'approved' && $required > 0 && $paid >= $required;
    }

    public static function hasApprovedLandPaper(string $shareholderId): bool
    {
        $documents = Sql::all('SELECT file_path FROM shareholder_documents WHERE shareholder_id = ? AND document_type IN (?, ?) AND review_status = ?',
            [$shareholderId, ...self::LAND_DOCUMENT_TYPES, 'approved']);
        foreach ($documents as $document) {
            if (VerificationDocuments::hasFile($document['file_path'])) {
                return true;
            }
        }

        return false;
    }

    public static function forUser(string $userId): ?array
    {
        return Sql::one('SELECT * FROM shareholder_profiles WHERE user_id = ?', [$userId]);
    }

    public static function ensureForShareholder(array $user): array
    {
        $existing = self::forUser($user['id']);
        if ($existing !== null) {
            return $existing;
        }

        return DB::transaction(function () use ($user): array {
            $existing = self::forUser($user['id']);
            if ($existing !== null) {
                return $existing;
            }

            $now = Api::now();
            $displayName = trim((string) ($user['name'] ?? ''));
            $parts = preg_split('/\s+/', $displayName, 2) ?: [];
            $firstName = trim((string) ($parts[0] ?? '')) ?: 'Member';
            $lastName = trim((string) ($parts[1] ?? '')) ?: 'Account';
            $shareholderId = Api::id('sh');
            $membershipNumber = 'ARG-SH-'.strtoupper(bin2hex(random_bytes(4)));
            $required = (float) (DB::table('share_capital_settings')->value('required_initial_capital') ?? 5000);

            DB::table('shareholder_profiles')->insert([
                'id' => $shareholderId,
                'user_id' => $user['id'],
                'membership_number' => $membershipNumber,
                'first_name' => $firstName,
                'last_name' => $lastName,
                'verification_status' => 'incomplete',
                'created_at' => $now,
            ]);
            DB::table('share_capital_accounts')->insert([
                'id' => Api::id('cap-acc'),
                'shareholder_id' => $shareholderId,
                'required_amount' => $required,
                'status' => 'unpaid',
                'created_at' => $now,
            ]);

            return self::forUser($user['id']);
        }, 3);
    }

    public static function isStaff(array $actor): bool
    {
        return in_array($actor['role'], ['admin', 'manager', 'cashier'], true);
    }

    public static function capital(string $shareholderId): ?array
    {
        $account = Sql::one('SELECT * FROM share_capital_accounts WHERE shareholder_id = ?', [$shareholderId]);
        if ($account === null) {
            return null;
        }

        $payments = Sql::all(
            'SELECT * FROM share_capital_payments WHERE capital_account_id = ? ORDER BY created_at DESC',
            [$account['id']],
        );
        $account['required_amount'] = (float) $account['required_amount'];
        $computed = self::capitalStatus($account['required_amount'], $payments);
        $account['paid_amount'] = $computed['paidAmount'];
        $account['status'] = $computed['status'];

        return compact('account', 'payments', 'computed');
    }

    public static function capitalStatus(float $requiredAmount, array $payments): array
    {
        $verified = array_filter($payments, static fn (array $payment) => $payment['status'] === 'verified');
        $paid = round(array_sum(array_column($verified, 'amount')), 2);
        $status = match (true) {
            $requiredAmount > 0 && $paid >= $requiredAmount => 'paid',
            $paid > 0 => 'partial',
            default => 'unpaid',
        };

        return [
            'paidAmount' => $paid,
            'remainingAmount' => round(max(0, $requiredAmount - $paid), 2),
            'status' => $status,
        ];
    }
}
