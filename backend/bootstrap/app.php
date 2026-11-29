<?php

use App\Http\Middleware\AccessLoggerAndMaintenance;
use App\Http\Middleware\ApiRateLimit;
use App\Http\Middleware\ApiSecurityHeaders;
use App\Http\Middleware\AuthenticateSession;
use App\Http\Middleware\Cors;
use App\Http\Middleware\RequireRole;
use App\Http\Middleware\SanitizeInput;
use App\Support\Api;
use App\Support\SystemLogs;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        apiPrefix: 'api/v1'
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->trustProxies(at: '*');
        $middleware->alias(['argivit.auth' => AuthenticateSession::class, 'argivit.role' => RequireRole::class]);
        $middleware->append(ApiSecurityHeaders::class);
        $middleware->api(prepend: [Cors::class, ApiRateLimit::class, SanitizeInput::class, AccessLoggerAndMaintenance::class]);
        // Null and empty strings have different meanings in the existing API.
        $middleware->convertEmptyStringsToNull(except: [fn (Request $request) => $request->is('api/v1/*')]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->shouldRenderJsonWhen(fn (Request $request) => $request->is('api/*') || $request->expectsJson());
        $exceptions->report(function (Throwable $exception): void {
            if ($exception instanceof ValidationException) {
                return;
            }
            $status = $exception instanceof HttpExceptionInterface ? $exception->getStatusCode() : 500;
            if ($status >= 500) {
                SystemLogs::recordError($exception, request(), $status);
            }
        });
        $exceptions->render(function (ValidationException $exception, Request $request) {
            return $request->is('api/*')
                ? Api::fail('The submitted data is invalid.', 422, $exception->errors(), 'VALIDATION_ERROR')
                : null;
        });
        $exceptions->render(function (HttpExceptionInterface $exception, Request $request) {
            if (!$request->is('api/*')) {
                return null;
            }

            return Api::fail($exception->getMessage() ?: 'The request could not be completed.', $exception->getStatusCode());
        });
        $exceptions->render(function (Throwable $exception, Request $request) {
            if (!$request->is('api/*')) {
                return null;
            }
            $msg = config('app.debug') ? $exception->getMessage() : 'An unexpected server error occurred.';

            return Api::fail($msg, 500, null, 'INTERNAL_SERVER_ERROR');
        });
    })->create();
