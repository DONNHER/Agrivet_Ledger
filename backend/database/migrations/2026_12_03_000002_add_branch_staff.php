<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('inventory_locations', function (Blueprint $table): void {
            $table->text('address')->nullable();
        });
        Schema::table('users', function (Blueprint $table): void {
            $table->text('location_id')->nullable();
            $table->foreign('location_id')->references('id')->on('inventory_locations')->restrictOnDelete();
            $table->index(['location_id', 'role']);
        });
        Schema::table('pos_terminals', function (Blueprint $table): void {
            $table->text('location_id')->default('loc-main');
            $table->foreign('location_id')->references('id')->on('inventory_locations')->restrictOnDelete();
        });
        DB::statement('ALTER TABLE users DROP CONSTRAINT users_role_check');
        DB::statement("ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'manager', 'branch_manager', 'cashier', 'shareholder'))");
        DB::table('roles')->insertOrIgnore([
            'id' => 'role-branch_manager',
            'name' => 'branch_manager',
            'description' => 'Creates cashier accounts for an assigned branch.',
        ]);
    }

    public function down(): void
    {
        if (DB::table('users')->whereNotNull('location_id')->orWhere('role', 'branch_manager')->exists()
            || DB::table('inventory_locations')->whereNotNull('address')->exists()
            || DB::table('pos_terminals')->where('location_id', '!=', 'loc-main')->exists()) {
            throw new LogicException('Branch staff, addresses, or terminals exist. Preserve them before rolling back.');
        }

        DB::table('roles')->where('id', 'role-branch_manager')->delete();
        DB::statement('ALTER TABLE users DROP CONSTRAINT users_role_check');
        DB::statement("ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'manager', 'cashier', 'shareholder'))");
        Schema::table('users', function (Blueprint $table): void {
            $table->dropIndex(['location_id', 'role']);
            $table->dropForeign(['location_id']);
            $table->dropColumn('location_id');
        });
        Schema::table('pos_terminals', function (Blueprint $table): void {
            $table->dropForeign(['location_id']);
            $table->dropColumn('location_id');
        });
        Schema::table('inventory_locations', function (Blueprint $table): void {
            $table->dropColumn('address');
        });
    }
};
