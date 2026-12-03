<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    private const MAIN_LOCATION = 'loc-main';
    private const TABLES = ['inventory_balances', 'inventory_movements', 'stock_receipts', 'inventory_adjustments'];

    public function up(): void
    {
        DB::table('inventory_locations')->insertOrIgnore([
            'id' => self::MAIN_LOCATION,
            'name' => 'Main Cooperative Warehouse',
            'location_type' => 'warehouse',
        ]);

        foreach (self::TABLES as $name) {
            Schema::table($name, function (Blueprint $table): void {
                $table->text('location_id')->default(self::MAIN_LOCATION);
                $table->foreign('location_id')->references('id')->on('inventory_locations')->restrictOnDelete();
            });
        }

        DB::statement('ALTER TABLE inventory_balances DROP CONSTRAINT inventory_balances_product_id_key');
        Schema::table('inventory_balances', function (Blueprint $table): void {
            $table->unique(['location_id', 'product_id']);
        });
        Schema::table('inventory_movements', function (Blueprint $table): void {
            $table->index(['location_id', 'created_at']);
        });
    }

    public function down(): void
    {
        foreach (self::TABLES as $name) {
            if (DB::table($name)->where('location_id', '!=', self::MAIN_LOCATION)->exists()) {
                throw new LogicException('Branch inventory exists. Preserve it with a database backup before rolling back.');
            }
        }

        Schema::table('inventory_balances', function (Blueprint $table): void {
            $table->dropUnique(['location_id', 'product_id']);
            $table->unique('product_id', 'inventory_balances_product_id_key');
        });
        Schema::table('inventory_movements', function (Blueprint $table): void {
            $table->dropIndex(['location_id', 'created_at']);
        });
        foreach (self::TABLES as $name) {
            Schema::table($name, function (Blueprint $table): void {
                $table->dropForeign(['location_id']);
                $table->dropColumn('location_id');
            });
        }
    }
};
