<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final class SanitizeInput
{
    private const SKIP_KEYS = [
        'password',
        'password_confirmation',
        'confirm_password',
        'current_password',
        'new_password',
        'smtp_password',
        'token',
        'access_token',
        'logo_data_url',
        'favicon_data_url',
        'stack',
        'stack_trace',
    ];

    public function handle(Request $request, Closure $next): Response
    {
        if (in_array($request->method(), ['POST', 'PUT', 'PATCH'], true) && !$request->isMethod('GET')) {
            $input = $request->all();
            if ($input !== []) {
                $request->merge($this->clean($input));
            }
        }

        return $next($request);
    }

    private function clean(array $data): array
    {
        $out = [];
        foreach ($data as $key => $value) {
            if (is_string($key) && in_array(strtolower($key), self::SKIP_KEYS, true)) {
                $out[$key] = $value;
                continue;
            }
            if (is_array($value)) {
                $out[$key] = $this->clean($value);
            } elseif (is_string($value)) {
                // Strip HTML/script tags and null bytes while keeping ordinary punctuation intact.
                $out[$key] = str_replace("\0", '', strip_tags($value));
            } else {
                $out[$key] = $value;
            }
        }

        return $out;
    }
}
