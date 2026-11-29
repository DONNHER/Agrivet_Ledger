<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('return_approval_requests')) {
            Schema::create('return_approval_requests', function (Blueprint $table): void {
                $table->string('id')->primary();
                $table->string('sale_id')->index();
                $table->string('sale_number', 64);
                $table->string('requested_by')->index();
                $table->string('requested_by_name', 120);
                $table->text('reason');
                $table->text('items_json');
                $table->double('refund_total')->default(0);
                $table->double('total_base_restored')->default(0);
                $table->string('status', 32)->default('pending')->index();
                $table->string('approved_by')->nullable();
                $table->string('approved_by_name', 120)->nullable();
                $table->string('approved_via', 32)->nullable();
                $table->text('rejection_reason')->nullable();
                $table->string('expires_at', 40)->index();
                $table->string('decided_at', 40)->nullable();
                $table->string('consumed_at', 40)->nullable();
                $table->string('created_at', 40)->index();
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('return_approval_requests');
    }
};
