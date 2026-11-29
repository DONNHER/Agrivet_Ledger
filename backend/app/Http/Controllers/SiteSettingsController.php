<?php

namespace App\Http\Controllers;

use App\Support\Api;
use App\Support\NotificationInbox;
use App\Support\SiteSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response;

final class SiteSettingsController extends Controller
{
    public function publicConfig(): JsonResponse
    {
        return Api::ok('Public site settings retrieved.', SiteSettings::publicConfig());
    }

    public function index(): JsonResponse
    {
        $keys = DB::table('api_keys')
            ->orderByDesc('created_at')
            ->get(['id', 'name', 'key_prefix', 'scopes_json', 'rate_limit_per_min', 'last_used_at', 'revoked_at', 'created_at'])
            ->map(static function (object $row): object {
                $row->scopes = json_decode((string) $row->scopes_json, true) ?: [];
                unset($row->scopes_json);

                return $row;
            });

        return Api::ok('Site settings retrieved.', [
            'settings' => SiteSettings::all(),
            'api_keys' => $keys,
        ]);
    }

    public function updateCategory(Request $request, string $category): JsonResponse
    {
        $validCategories = array_keys(SiteSettings::defaults());
        if (!in_array($category, $validCategories, true)) {
            return Api::fail('Unknown settings category.', 404);
        }

        $rules = match ($category) {
            'branding' => [
                'site_name' => 'required|string|min:2|max:80',
                'tagline' => 'sometimes|nullable|string|max:160',
                'logo_data_url' => 'sometimes|nullable|string|max:500000',
                'favicon_data_url' => 'sometimes|nullable|string|max:200000',
                'primary_color' => ['required', 'regex:/\A#[0-9a-fA-F]{6}\z/'],
                'accent_color' => ['sometimes', 'regex:/\A#[0-9a-fA-F]{6}\z/'],
            ],
            'email' => [
                'smtp_host' => 'sometimes|nullable|string|max:160',
                'smtp_port' => 'sometimes|integer|between:1,65535',
                'smtp_encryption' => 'sometimes|in:tls,ssl,none',
                'smtp_username' => 'sometimes|nullable|string|max:160',
                'smtp_password' => 'sometimes|nullable|string|max:255',
                'from_address' => 'sometimes|email|max:160',
                'from_name' => 'sometimes|string|max:100',
                'enable_email_alerts' => 'sometimes|boolean',
                'templates' => 'sometimes|array',
            ],
            'security' => [
                'min_password_length' => 'required|integer|between:8,32',
                'require_uppercase' => 'required|boolean',
                'require_lowercase' => 'required|boolean',
                'require_numbers' => 'required|boolean',
                'require_symbols' => 'required|boolean',
                'session_timeout_minutes' => 'required|integer|between:5,480',
                'max_failed_attempts' => 'required|integer|between:3,15',
                'captcha_after_failures' => 'required|integer|between:2,10',
                'enforce_2fa_admins' => 'required|boolean',
            ],
            'backup' => [
                'database_schedule' => 'required|string|max:80',
                'uploads_schedule' => 'required|string|max:80',
                'full_schedule' => 'required|string|max:80',
                'retention_days' => 'required|integer|between:7,365',
                'email_recipients' => 'sometimes|nullable|string|max:500',
                'email_on_success' => 'required|boolean',
                'email_on_failure' => 'required|boolean',
                'attach_backup_email' => 'required|boolean',
                'r2_enabled' => 'sometimes|boolean',
                'r2_endpoint' => 'sometimes|nullable|url|max:255',
                'r2_bucket' => 'sometimes|nullable|string|max:80',
                'r2_prefix' => 'sometimes|nullable|string|max:80',
            ],
            'notifications' => [
                'default_system' => 'required|boolean',
                'default_warning' => 'required|boolean',
                'default_critical' => 'required|boolean',
                'default_reminder' => 'required|boolean',
                'low_stock_threshold' => 'required|integer|between:1,10000',
            ],
            'maintenance' => [
                'enabled' => 'required|boolean',
                'message' => 'required|string|min:5|max:500',
            ],
            'api' => [
                'global_rate_limit_per_min' => 'required|integer|between:10,1000',
                'auth_rate_limit_per_min' => 'required|integer|between:5,200',
            ],
            'bir' => [
                'registered_name' => 'required|string|min:2|max:160',
                'tin' => 'required|string|min:9|max:32',
                'rdo_code' => 'required|string|min:2|max:16',
                'registered_address' => 'required|string|min:4|max:300',
                'tax_classification' => 'required|in:coop_vat_exempt,vat_registered,non_vat',
                'vat_rate' => 'sometimes|numeric|between:0,0.3',
                'percentage_tax_rate' => 'sometimes|numeric|between:0,0.2',
                'bir_certificate_no' => 'sometimes|nullable|string|max:80',
                'cas_ac_no' => 'sometimes|nullable|string|max:80',
                'signatory_name' => 'sometimes|nullable|string|max:120',
                'signatory_title' => 'sometimes|nullable|string|max:120',
            ],
        };

        $input = $request->validate($rules);
        $actor = Api::actor($request);
        $before = SiteSettings::category($category);
        $saved = SiteSettings::saveCategory($category, $input, $actor);

        Api::audit($actor, 'site_settings.updated', 'site_settings', $category, Api::diff($before, $saved));

        return Api::ok(ucfirst($category).' settings saved.', $saved);
    }

    public function sendTestEmail(Request $request): JsonResponse
    {
        $input = $request->validate(['to' => 'required|email|max:254']);
        $sent = NotificationInbox::emailUser(
            $input['to'],
            'Test Email Configuration',
            'This is a test notification from Argivit Store Site Settings. Your SMTP email pipeline is reachable.'
        );
        if (!$sent) {
            return Api::fail('Test email could not be delivered. Verify MAIL_* / SMTP credentials on the server.', 503);
        }

        return Api::ok('Test email sent to '.$input['to'].'.');
    }

    public function createApiKey(Request $request): JsonResponse
    {
        $input = $request->validate([
            'name' => 'required|string|min:2|max:120',
            'scopes' => 'sometimes|array',
            'scopes.*' => 'string|max:64',
            'rate_limit_per_min' => 'sometimes|integer|between:10,1000',
        ]);
        $actor = Api::actor($request);
        $id = Api::id('key');
        $rawKey = 'agv_live_'.bin2hex(random_bytes(24));
        $prefix = substr($rawKey, 0, 16);
        $now = Api::now();
        $scopes = array_values(array_unique($input['scopes'] ?? ['products:read', 'reports:read']));
        $limit = (int) ($input['rate_limit_per_min'] ?? 100);

        DB::table('api_keys')->insert([
            'id' => $id,
            'name' => trim($input['name']),
            'key_prefix' => $prefix,
            'key_hash' => hash('sha256', $rawKey),
            'scopes_json' => json_encode($scopes, JSON_THROW_ON_ERROR),
            'rate_limit_per_min' => $limit,
            'created_by' => $actor['id'],
            'created_at' => $now,
        ]);
        Api::audit($actor, 'api_key.created', 'api_key', $id, ['name' => trim($input['name']), 'prefix' => $prefix]);

        return Api::ok('API key generated. Copy it now — it will not be shown again.', [
            'id' => $id,
            'name' => trim($input['name']),
            'key_prefix' => $prefix,
            'plaintext_key' => $rawKey,
            'scopes' => $scopes,
            'rate_limit_per_min' => $limit,
            'created_at' => $now,
        ], null, 201);
    }

    public function revokeApiKey(Request $request, string $id): Response
    {
        $actor = Api::actor($request);
        $updated = DB::table('api_keys')->where('id', $id)->whereNull('revoked_at')->update(['revoked_at' => Api::now()]);
        if ($updated === 0) {
            return Api::fail('Active API key not found.', 404);
        }
        Api::audit($actor, 'api_key.revoked', 'api_key', $id);

        return response()->noContent();
    }
}
