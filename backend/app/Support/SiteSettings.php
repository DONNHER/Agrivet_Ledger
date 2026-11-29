<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;
use Throwable;

final class SiteSettings
{
    public static function defaults(): array
    {
        return [
            'branding' => [
                'site_name' => 'Argivit Store',
                'tagline' => 'Agricultural Supply Cooperative Ledger',
                'logo_data_url' => '',
                'favicon_data_url' => '',
                'primary_color' => '#15803D',
                'accent_color' => '#166534',
            ],
            'email' => [
                'smtp_host' => (string) config('mail.mailers.smtp.host', ''),
                'smtp_port' => (int) config('mail.mailers.smtp.port', 587),
                'smtp_encryption' => (string) (config('mail.mailers.smtp.encryption') ?: 'tls'),
                'smtp_username' => (string) config('mail.mailers.smtp.username', ''),
                'smtp_password_set' => !empty(config('mail.mailers.smtp.password')),
                'from_address' => (string) config('mail.from.address', 'noreply@argivitstore.com'),
                'from_name' => (string) config('mail.from.name', 'Argivit Store'),
                'enable_email_alerts' => false,
                'templates' => [
                    'security_alert' => 'Security notice for {{site_name}}: {{message}}',
                    'backup_status' => 'Backup {{status}} on {{site_name}}: {{details}}',
                    'loan_reminder' => 'Reminder from {{site_name}}: An upcoming loan installment is due on {{due_date}}.',
                    'low_stock' => 'Inventory alert on {{site_name}}: {{message}}',
                ],
            ],
            'security' => [
                'min_password_length' => 8,
                'require_uppercase' => true,
                'require_lowercase' => true,
                'require_numbers' => true,
                'require_symbols' => true,
                'session_timeout_minutes' => 30,
                'max_failed_attempts' => 5,
                'captcha_after_failures' => 3,
                'enforce_2fa_admins' => false,
            ],
            'backup' => [
                'database_schedule' => 'Sunday 02:00',
                'uploads_schedule' => 'Sunday 03:00',
                'full_schedule' => 'First day of month 01:00',
                'retention_days' => 30,
                'email_recipients' => '',
                'email_on_success' => true,
                'email_on_failure' => true,
                'attach_backup_email' => false,
                'r2_enabled' => (bool) config('argivit.r2.enabled', false),
                'r2_endpoint' => (string) (config('argivit.r2.endpoint') ?: 'https://d5e14b00669f0cfc1be9d8a230ab32e4.r2.cloudflarestorage.com'),
                'r2_bucket' => (string) (config('argivit.r2.bucket') ?: 'argivit-backups'),
                'r2_prefix' => (string) (config('argivit.r2.prefix') ?: 'backups'),
            ],
            'notifications' => [
                'default_system' => true,
                'default_warning' => true,
                'default_critical' => true,
                'default_reminder' => true,
                'low_stock_threshold' => 50,
            ],
            'maintenance' => [
                'enabled' => false,
                'message' => 'Argivit Store is currently undergoing scheduled maintenance. Please check back shortly.',
            ],
            'api' => [
                'global_rate_limit_per_min' => 100,
                'auth_rate_limit_per_min' => 40,
            ],
            'bir' => [
                'registered_name' => 'Argivit Agricultural Supply Cooperative',
                'tin' => '000-000-000-000',
                'rdo_code' => '023B',
                'registered_address' => 'Cabanatuan City, Nueva Ecija, Philippines',
                'tax_classification' => 'coop_vat_exempt',
                'vat_rate' => 0.12,
                'percentage_tax_rate' => 0.03,
                'bir_certificate_no' => 'CTE-2026-00001',
                'cas_ac_no' => 'AC-CAS-2026-00001',
                'signatory_name' => 'Elena Rostova',
                'signatory_title' => 'Cooperative Administrator / Treasurer',
            ],
        ];
    }

    public static function all(): array
    {
        $settings = self::defaults();
        try {
            $rows = DB::table('site_settings')->get(['key', 'category', 'value_json']);
            foreach ($rows as $row) {
                $decoded = json_decode((string) $row->value_json, true);
                if (is_array($decoded) && isset($settings[$row->category]) && is_array($settings[$row->category])) {
                    $settings[$row->category] = array_replace_recursive($settings[$row->category], $decoded);
                }
            }
        } catch (Throwable) {
            return $settings;
        }

        // Never leak raw SMTP password in API responses
        unset($settings['email']['smtp_password']);

        return $settings;
    }

    public static function category(string $category): array
    {
        $all = self::all();

        return $all[$category] ?? [];
    }

    public static function publicConfig(): array
    {
        $all = self::all();

        return [
            'branding' => $all['branding'],
            'maintenance' => $all['maintenance'],
            'security' => [
                'min_password_length' => (int) ($all['security']['min_password_length'] ?? 8),
                'session_timeout_minutes' => (int) ($all['security']['session_timeout_minutes'] ?? 30),
            ],
        ];
    }

    public static function saveCategory(string $category, array $payload, array $actor): array
    {
        $defaults = self::defaults();
        if (!isset($defaults[$category])) {
            return [];
        }

        $existing = [];
        try {
            $row = DB::table('site_settings')->where('key', $category)->first();
            if ($row) {
                $existing = json_decode((string) $row->value_json, true) ?: [];
            }
        } catch (Throwable) {
            $existing = [];
        }

        if ($category === 'email' && array_key_exists('smtp_password', $payload)) {
            $rawPass = (string) $payload['smtp_password'];
            if ($rawPass !== '') {
                $payload['smtp_password_set'] = true;
            } else {
                unset($payload['smtp_password']);
            }
        }

        $merged = array_replace_recursive($defaults[$category], $existing, $payload);
        DB::table('site_settings')->upsert([
            'key' => $category,
            'category' => $category,
            'value_json' => json_encode($merged, JSON_THROW_ON_ERROR),
            'updated_at' => Api::now(),
            'updated_by' => $actor['id'] ?? null,
        ], ['key'], ['category', 'value_json', 'updated_at', 'updated_by']);

        unset($merged['smtp_password']);

        return $merged;
    }
}
