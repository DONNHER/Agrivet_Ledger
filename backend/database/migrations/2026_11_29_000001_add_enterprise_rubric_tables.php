<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (!Schema::hasTable('error_logs')) {
            Schema::create('error_logs', function (Blueprint $table): void {
                $table->string('id')->primary();
                $table->string('level', 32)->default('error');
                $table->string('source', 32)->default('backend');
                $table->text('message');
                $table->string('exception_class')->nullable();
                $table->text('stack_trace')->nullable();
                $table->string('method', 16)->nullable();
                $table->string('path', 255)->nullable();
                $table->integer('status_code')->nullable();
                $table->string('user_id')->nullable();
                $table->string('user_name')->nullable();
                $table->string('ip', 64)->nullable();
                $table->string('created_at', 40)->index();
            });
        }

        if (!Schema::hasTable('access_logs')) {
            Schema::create('access_logs', function (Blueprint $table): void {
                $table->string('id')->primary();
                $table->string('user_id')->nullable()->index();
                $table->string('user_name')->nullable();
                $table->string('user_role', 32)->nullable();
                $table->string('module', 64)->index();
                $table->string('feature', 120);
                $table->string('method', 16)->nullable();
                $table->string('path', 255);
                $table->integer('status_code')->default(200);
                $table->integer('duration_ms')->default(0);
                $table->string('ip', 64)->nullable();
                $table->string('user_agent', 255)->nullable();
                $table->string('created_at', 40)->index();
            });
        }

        if (!Schema::hasTable('site_settings')) {
            Schema::create('site_settings', function (Blueprint $table): void {
                $table->string('key', 100)->primary();
                $table->string('category', 40)->index();
                $table->text('value_json');
                $table->string('updated_at', 40);
                $table->string('updated_by')->nullable();
            });
        }

        if (!Schema::hasTable('api_keys')) {
            Schema::create('api_keys', function (Blueprint $table): void {
                $table->string('id')->primary();
                $table->string('name', 120);
                $table->string('key_prefix', 24);
                $table->string('key_hash', 128)->unique();
                $table->text('scopes_json');
                $table->integer('rate_limit_per_min')->default(100);
                $table->string('created_by');
                $table->string('last_used_at', 40)->nullable();
                $table->string('revoked_at', 40)->nullable();
                $table->string('created_at', 40);
            });
        }

        if (!Schema::hasTable('scheduled_reports')) {
            Schema::create('scheduled_reports', function (Blueprint $table): void {
                $table->string('id')->primary();
                $table->string('name', 120);
                $table->string('report_type', 40);
                $table->string('frequency', 24)->default('monthly');
                $table->string('format', 16)->default('pdf');
                $table->text('recipients');
                $table->text('filters_json');
                $table->boolean('enabled')->default(true);
                $table->string('last_sent_at', 40)->nullable();
                $table->string('created_by');
                $table->string('created_at', 40);
            });
        }

        if (Schema::hasTable('products')) {
            Schema::table('products', function (Blueprint $table): void {
                if (!Schema::hasColumn('products', 'deleted_at')) {
                    $table->string('deleted_at', 40)->nullable()->index();
                }
                if (!Schema::hasColumn('products', 'version')) {
                    $table->integer('version')->default(1);
                }
                if (!Schema::hasColumn('products', 'updated_at')) {
                    $table->string('updated_at', 40)->nullable();
                }
            });
        }

        if (Schema::hasTable('users')) {
            Schema::table('users', function (Blueprint $table): void {
                if (!Schema::hasColumn('users', 'deleted_at')) {
                    $table->string('deleted_at', 40)->nullable()->index();
                }
                if (!Schema::hasColumn('users', 'version')) {
                    $table->integer('version')->default(1);
                }
                if (!Schema::hasColumn('users', 'phone')) {
                    $table->string('phone', 64)->nullable();
                }
                if (!Schema::hasColumn('users', 'permissions_json')) {
                    $table->text('permissions_json')->nullable();
                }
                if (!Schema::hasColumn('users', 'last_active_at')) {
                    $table->string('last_active_at', 40)->nullable();
                }
                if (!Schema::hasColumn('users', 'updated_at')) {
                    $table->string('updated_at', 40)->nullable();
                }
            });
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('scheduled_reports');
        Schema::dropIfExists('api_keys');
        Schema::dropIfExists('site_settings');
        Schema::dropIfExists('access_logs');
        Schema::dropIfExists('error_logs');
    }
};
