<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;

final class ProductBarcode
{
    private const FORMAT = '/\A[\x20-\x7E]{3,32}\z/';

    private const PICKUP_CODE = '/\AARG-ORD-[A-Z0-9-]+\z/i';

    public const RULES = ['nullable', 'string', 'regex:'.self::FORMAT, 'not_regex:'.self::PICKUP_CODE];

    public static function isScannable(?string $value): bool
    {
        return $value !== null
            && $value === trim($value)
            && preg_match(self::FORMAT, $value) === 1
            && preg_match(self::PICKUP_CODE, $value) === 0;
    }

    public static function generate(): string
    {
        do {
            $barcode = 'AGV-'.strtoupper(bin2hex(random_bytes(6)));
        } while (DB::table('products')->where('barcode', $barcode)->exists());

        return $barcode;
    }
}
