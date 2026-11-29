<?php

namespace App\Support;

use RuntimeException;

final class Captcha
{
    private const TTL_SECONDS = 600;

    public static function issue(): array
    {
        $a = random_int(4, 19);
        $b = random_int(2, 14);
        $op = random_int(0, 1) === 0 ? '+' : '-';
        if ($op === '-' && $b > $a) {
            [$a, $b] = [$b, $a];
        }
        $answer = $op === '+' ? $a + $b : $a - $b;
        $exp = now()->getTimestamp() + self::TTL_SECONDS;
        $nonce = bin2hex(random_bytes(8));
        $payload = base64_encode(json_encode([
            'a' => $answer,
            'e' => $exp,
            'n' => $nonce,
        ], JSON_THROW_ON_ERROR));
        $sig = hash_hmac('sha256', 'captcha:'.$payload, self::secret());

        return [
            'challenge_token' => $payload.'.'.$sig,
            'prompt' => "Security check: What is {$a} {$op} {$b}?",
            'expires_in' => self::TTL_SECONDS,
        ];
    }

    public static function verify(?string $token, mixed $answer): bool
    {
        if (!is_string($token) || !str_contains($token, '.') || $answer === null || $answer === '') {
            return false;
        }
        [$payload, $sig] = explode('.', $token, 2);
        $expectedSig = hash_hmac('sha256', 'captcha:'.$payload, self::secret());
        if (!hash_equals($expectedSig, $sig)) {
            return false;
        }
        $decoded = json_decode((string) base64_decode($payload, true), true);
        if (!is_array($decoded) || !isset($decoded['a'], $decoded['e'])) {
            return false;
        }
        if ((int) $decoded['e'] < now()->getTimestamp()) {
            return false;
        }

        return is_numeric($answer) && (int) trim((string) $answer) === (int) $decoded['a'];
    }

    private static function secret(): string
    {
        $key = config('argivit.jwt_secret') ?: config('app.key');
        if (!is_string($key) || strlen($key) < 16) {
            throw new RuntimeException('Application key is required for CAPTCHA signing.');
        }

        return $key;
    }
}
