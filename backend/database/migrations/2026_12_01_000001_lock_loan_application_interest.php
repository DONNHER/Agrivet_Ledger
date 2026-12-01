<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('loan_applications', function (Blueprint $table): void {
            $table->double('interest_rate')->nullable();
        });

        DB::statement('
            UPDATE loan_applications
            SET interest_rate = COALESCE(
                (SELECT loans.interest_rate FROM loans WHERE loans.application_id = loan_applications.id),
                (SELECT interest_rate FROM loan_settings LIMIT 1),
                0.06
            )
        ');
    }

    public function down(): void
    {
        Schema::table('loan_applications', function (Blueprint $table): void {
            $table->dropColumn('interest_rate');
        });
    }
};
