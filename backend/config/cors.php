<?php

$configured = array_filter(array_map(
    static fn (string $origin): string => rtrim(trim($origin), '/'),
    explode(',', (string) env('CORS_ALLOWED_ORIGINS', env('ARGIVET_WEB_URL', '')))
));

$defaults = [
    'https://agrivet-store.agrivet-ledger.workers.dev',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:14783',
    'http://127.0.0.1:14783',
];

return [
    'paths' => ['api/*'],
    'allowed_methods' => ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    'allowed_origins' => array_values(array_unique([...$configured, ...$defaults])),
    'allowed_origins_patterns' => [],
    'allowed_headers' => ['Content-Type', 'Authorization', 'Accept', 'Range', 'X-Requested-With'],
    'exposed_headers' => ['Location', 'Content-Range', 'Accept-Ranges', 'Retry-After', 'X-RateLimit-Limit', 'X-RateLimit-Remaining'],
    'max_age' => 600,
    'supports_credentials' => true,
];
