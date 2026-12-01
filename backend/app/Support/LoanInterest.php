<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;

final class LoanInterest
{
    public static function current(): float
    {
        return (float) (DB::table('loan_settings')->value('interest_rate') ?? 0.06);
    }

    // Call while holding the same loan write lock used when submitting applications.
    public static function change(float $rate, array $actor): void
    {
        $previous = self::current();
        if (abs($previous - $rate) < 0.0000001) {
            return;
        }

        DB::table('loan_applications')->whereNull('interest_rate')
            ->whereIn('status', ['submitted', 'under_review'])->update(['interest_rate' => $previous]);
        DB::table('loan_settings')->update(['interest_rate' => $rate]);
        Api::audit($actor, 'loan_interest.changed', 'system_settings', 'global', [
            'previous_rate' => $previous,
            'fixed_rate' => self::current(),
        ]);
    }

    public static function history(): array
    {
        return DB::table('audit_logs')->where('action', 'loan_interest.changed')
            ->orderByDesc('created_at')->orderByDesc('id')->limit(50)->get()
            ->map(static function (object $row): array {
                $rates = json_decode($row->metadata_json, true, flags: JSON_THROW_ON_ERROR);

                return [
                    'id' => $row->id,
                    'changed_by' => $row->actor_name,
                    'effective_at' => $row->created_at,
                    'previous_rate' => $rates['previous_rate'],
                    'fixed_rate' => $rates['fixed_rate'],
                ];
            })->all();
    }
}
