<?php

namespace App\Support;

use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use RuntimeException;

final class PasswordSignIn
{
    private const DEFAULT_MAX_FAILURES = 5;
    private const DEFAULT_CAPTCHA_THRESHOLD = 3;
    private const WINDOW_SECONDS = 900;
    private const DUMMY_HASH = '$2y$12$FAGlobMndXie1pI45wmq4.u239TtnXlJT4zAunHcxqjfHMw/FN9Dm';

    public static function verify(
        Request $request,
        string $email,
        string $password,
        ?string $captchaToken = null,
        mixed $captchaAnswer = null,
    ): array|JsonResponse {
        $key = config('argivit.jwt_secret') ?: config('app.key');
        if (!is_string($key) || strlen($key) < 32) {
            throw new RuntimeException('Set an application key or JWT_SECRET before using the API.');
        }

        $sec = SiteSettings::category('security');
        $maxFailures = max(3, min(15, (int) ($sec['max_failed_attempts'] ?? self::DEFAULT_MAX_FAILURES)));
        $captchaThreshold = max(2, min($maxFailures - 1, (int) ($sec['captcha_after_failures'] ?? self::DEFAULT_CAPTCHA_THRESHOLD)));

        $digest = hash_hmac('sha256', 'sign-in:'.mb_strtolower($email), $key);
        $record = DB::table('sign_in_attempts')->where('account_digest', $digest)->first();
        $now = now()->getTimestamp();
        if ($record && $record->failures >= $maxFailures && $record->expires_at > $now) {
            return self::locked($record->expires_at - $now);
        }

        if ($record && $record->failures >= $captchaThreshold && $record->expires_at > $now) {
            if (!Captcha::verify($captchaToken, $captchaAnswer)) {
                return response()->json([
                    'success' => false,
                    'message' => 'Complete the security CAPTCHA check before trying again.',
                    'data' => [
                        'captcha_required' => true,
                        'failures' => (int) $record->failures,
                        'captcha' => Captcha::issue(),
                    ],
                    'meta' => null,
                    'errors' => ['captcha' => ['Please solve the security challenge to continue.']],
                ], 422);
            }
        }

        $user = Sql::one(
            'SELECT id, name, email, role, password_hash, account_status FROM users WHERE lower(email) = lower(?) AND (deleted_at IS NULL)',
            [$email]
        );
        $valid = LegacyPassword::verify($password, $user['password_hash'] ?? self::DUMMY_HASH);

        return DB::transaction(function () use ($request, $user, $valid, $digest, $email, $maxFailures, $captchaThreshold): array|JsonResponse {
            $now = now()->getTimestamp();
            $attempts = DB::table('sign_in_attempts');
            $attempts->upsert(['account_digest' => $digest, 'expires_at' => $now + self::WINDOW_SECONDS], ['account_digest'], ['account_digest']);
            $accountAttempts = $attempts->where('account_digest', $digest);
            $record = $accountAttempts->first();
            $failures = $record->expires_at > $now ? (int) $record->failures : 0;
            if ($failures >= $maxFailures) {
                return self::locked($record->expires_at - $now);
            }

            if (!$user || !$valid) {
                $failures++;
                $expires = in_array($failures, [1, $maxFailures], true) ? $now + self::WINDOW_SECONDS : $record->expires_at;
                $accountAttempts->update(['failures' => $failures, 'expires_at' => $expires]);
                self::audit($request, 'auth.password_failed', $user, ['failures' => $failures, 'email' => $email]);
                if ($failures === $captchaThreshold) {
                    self::audit($request, 'auth.suspicious_activity', $user, [
                        'failures' => $failures,
                        'email' => $email,
                        'captcha_triggered' => true,
                    ]);
                    NotificationInbox::emailAdmins(
                        'Security Alert: Repeated Failed Sign-in Attempts',
                        "Account {$email} reached {$failures} failed sign-in attempts from IP {$request->ip()}. CAPTCHA verification has been activated."
                    );
                }

                if ($failures >= $maxFailures) {
                    return self::locked(self::WINDOW_SECONDS);
                }

                if ($failures >= $captchaThreshold) {
                    return response()->json([
                        'success' => false,
                        'message' => 'Invalid email or password. Security verification is now required.',
                        'data' => [
                            'captcha_required' => true,
                            'failures' => $failures,
                            'captcha' => Captcha::issue(),
                        ],
                        'meta' => null,
                    ], 401);
                }

                return Api::fail('Invalid email or password.', 401);
            }

            $accountAttempts->delete();

            return $user;
        }, 3);
    }

    public static function audit(Request $request, string $action, ?array $actor, array $metadata = []): void
    {
        $actor ??= ['id' => 'anonymous', 'name' => 'Anonymous'];
        Api::audit($actor, $action, 'user', $actor['id'], $metadata + [
            'ip' => $request->ip(),
            'user_agent' => mb_substr(mb_convert_encoding((string) $request->userAgent(), 'UTF-8', 'UTF-8'), 0, 255),
        ]);
    }

    private static function locked(int $seconds): JsonResponse
    {
        return Api::fail('Too many sign-in attempts. Account temporarily locked. Try again in a few minutes.', 429)
            ->header('Retry-After', (string) $seconds);
    }
}
