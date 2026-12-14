<?php

use App\Support\Api;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;

Route::get('/api/health', fn () => response()->json([
    'success' => true,
    'status' => 'ok',
    'application' => 'Argivit Store API',
    'version' => config('argivit.version'),
    'timestamp' => Api::now(),
]));

Route::get('/api/ready', function () {
    try {
        if (!DB::table('public.argivit_migrations')->exists()) {
            return Api::fail('Database is not ready.', 503);
        }
        DB::table('users')->exists();
    } catch (\Throwable) {
        return Api::fail('Database is not ready.', 503);
    }

    return response()->json(['status' => 'ready'])->header('Cache-Control', 'no-store');
});

Route::get('/api/docs/openapi.yaml', function () {
    $candidates = [
        base_path('docs/api/openapi.yaml'),
        base_path('../docs/api/openapi.yaml'),
    ];
    foreach ($candidates as $path) {
        if (is_file($path)) {
            return response(file_get_contents($path), 200, [
                'Content-Type' => 'application/yaml; charset=utf-8',
                'Cache-Control' => 'public, max-age=300',
            ]);
        }
    }

    return Api::fail('OpenAPI specification not found.', 404);
});

Route::get('/api/docs', function () {
    $html = <<<'HTML'
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Argivit Store API Documentation (OpenAPI 3.1)</title>
    <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui.css" />
    <style>
      body { margin: 0; background: #f7f9f8; font-family: system-ui, -apple-system, sans-serif; }
      .topbar { background: #14532d !important; }
    </style>
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="https://cdn.jsdelivr.net/npm/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
    <script>
      window.addEventListener('load', () => {
        window.SwaggerUIBundle({
          url: '/api/docs/openapi.yaml',
          dom_id: '#swagger-ui',
          deepLinking: true,
          persistAuthorization: true,
        });
      });
    </script>
  </body>
</html>
HTML;

    return response($html, 200, [
        'Content-Type' => 'text/html; charset=utf-8',
        'X-Content-Type-Options' => 'nosniff',
        'X-Frame-Options' => 'DENY',
        'Referrer-Policy' => 'no-referrer',
    ]);
});
