<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('cashier_sync_credentials', function (Blueprint $table): void {
            $table->string('token_digest', 64)->primary();
            $table->string('user_id')->index();
            $table->string('password_version', 64);
            $table->string('terminal_id');
            $table->string('expires_at', 40);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('cashier_sync_credentials');
    }
};
