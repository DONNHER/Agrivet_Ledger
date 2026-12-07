<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('marketplace_stores', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->text('owner_id')->unique();
            $table->foreign('owner_id')->references('id')->on('users')->restrictOnDelete();
            $table->string('name', 120);
            $table->text('description')->default('');
            $table->string('address', 500);
            $table->string('contact', 160)->nullable();
            $table->text('created_at');
            $table->text('updated_at');
        });

        Schema::create('marketplace_listings', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained('marketplace_stores')->restrictOnDelete();
            $table->string('name', 150);
            $table->text('description')->default('');
            $table->string('unit_name', 50);
            $table->integer('price_cents');
            $table->bigInteger('stock');
            $table->boolean('active')->default(true);
            $table->text('created_at');
            $table->text('updated_at');
            $table->index(['store_id', 'active', 'created_at']);
        });

        Schema::create('marketplace_orders', function (Blueprint $table): void {
            $table->ulid('id')->primary();
            $table->foreignUlid('store_id')->constrained('marketplace_stores')->restrictOnDelete();
            $table->foreignUlid('listing_id')->constrained('marketplace_listings')->restrictOnDelete();
            $table->text('buyer_id');
            $table->foreign('buyer_id')->references('id')->on('users')->restrictOnDelete();
            $table->string('buyer_name', 255);
            $table->string('product_name', 150);
            $table->string('unit_name', 50);
            $table->integer('unit_price_cents');
            $table->integer('quantity');
            $table->string('status', 16);
            $table->uuid('request_id')->nullable();
            $table->text('created_at');
            $table->text('updated_at');
            $table->index(['store_id', 'created_at']);
            $table->index(['buyer_id', 'created_at']);
            $table->unique(['buyer_id', 'request_id']);
        });

        DB::statement('ALTER TABLE marketplace_listings ADD CHECK (stock >= 0 AND price_cents > 0)');
        DB::statement("ALTER TABLE marketplace_orders ADD CHECK (quantity > 0 AND unit_price_cents > 0 AND status IN ('pending', 'accepted', 'declined', 'completed', 'cancelled'))");
    }

    public function down(): void
    {
        if (DB::table('marketplace_stores')->exists()) {
            throw new LogicException('Marketplace stores exist. Preserve marketplace records before rolling back.');
        }

        Schema::dropIfExists('marketplace_orders');
        Schema::dropIfExists('marketplace_listings');
        Schema::dropIfExists('marketplace_stores');
    }
};
