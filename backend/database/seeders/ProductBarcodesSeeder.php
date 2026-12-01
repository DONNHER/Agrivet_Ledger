<?php

namespace Database\Seeders;

use App\Support\Api;
use App\Support\ProductBarcode;
use App\Support\Sql;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

final class ProductBarcodesSeeder extends Seeder
{
    public function run(): void
    {
        $updated = Sql::serialized(Sql::REGISTER_WRITES, static function (): int {
            $count = 0;
            DB::table('products')->select('id', 'barcode')->chunkById(250, static function ($products) use (&$count): void {
                foreach ($products as $product) {
                    if (ProductBarcode::isScannable($product->barcode)) {
                        continue;
                    }

                    $count += DB::table('products')->where('id', $product->id)->update([
                        'barcode' => ProductBarcode::generate(),
                        'updated_at' => Api::now(),
                        'version' => DB::raw('version + 1'),
                    ]);
                }
            });

            return $count;
        });

        $this->command?->info("Assigned 1D barcodes to {$updated} products.");
    }
}
