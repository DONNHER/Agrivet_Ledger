<?php

use App\Http\Controllers\AccountSecurityController;
use App\Http\Controllers\AdminAiController;
use App\Http\Controllers\GovernanceController;
use App\Http\Controllers\IdentityController;
use App\Http\Controllers\BranchStaffController;
use App\Http\Controllers\ObservabilityController;
use App\Http\Controllers\SecuritySettingsController;
use App\Http\Controllers\SiteSettingsController;
use App\Http\Controllers\UserManagementController;
use Illuminate\Support\Facades\Route;

Route::get('/auth/captcha', [ObservabilityController::class, 'captcha']);
Route::get('/settings/public', [SiteSettingsController::class, 'publicConfig']);

Route::controller(IdentityController::class)->group(function (): void {
    Route::get('/auth/config', 'configuration');
    Route::post('/auth/login', 'login');
    Route::post('/auth/mfa/verify', 'verifyEmailMfa');
    Route::post('/auth/register', 'register');
    Route::post('/auth/synchronize', 'synchronize');

    Route::middleware('argivit.auth')->group(function (): void {
        Route::get('/auth/me', 'me');
        Route::post('/auth/logout', 'logout');
        Route::delete('/admin/impersonation', 'endImpersonation');
        Route::get('/admin/settings', 'settings');

        Route::middleware('argivit.role:admin,manager')->group(function (): void {
            Route::patch('/admin/settings', 'updateSettings');
        });

        Route::middleware('argivit.role:admin')->group(function (): void {
            Route::patch('/users/{id}/status', 'updateStatus');
            Route::patch('/users/{id}/role', 'updateRole');
            Route::get('/admin/audit-logs', 'auditLog');
            Route::post('/admin/impersonation', 'startImpersonation');
        });
    });
});

Route::middleware(['argivit.auth', 'argivit.role:branch_manager'])->controller(BranchStaffController::class)->group(function (): void {
    Route::get('/branch/cashiers', 'index');
    Route::post('/branch/cashiers', 'store');
});

Route::middleware(['argivit.auth', 'argivit.role:admin'])->controller(UserManagementController::class)->group(function (): void {
    Route::get('/users', 'index');
    Route::post('/admin/users', 'store');
    Route::patch('/admin/users/{id}', 'update');
    Route::get('/admin/users/{id}/cascade', 'cascadeInfo');
    Route::delete('/admin/users/{id}', 'destroy');
    Route::post('/admin/users/{id}/restore', 'restore');
    Route::post('/admin/users/bulk', 'bulkAction');
    Route::post('/admin/users/import', 'bulkImport');
    Route::get('/admin/users/{id}/analytics', 'analytics');
});

Route::middleware(['argivit.auth', 'argivit.role:admin'])->controller(SiteSettingsController::class)->group(function (): void {
    Route::get('/admin/site-settings', 'index');
    Route::patch('/admin/site-settings/{category}', 'updateCategory');
    Route::post('/admin/site-settings/test-email', 'sendTestEmail');
    Route::post('/admin/api-keys', 'createApiKey');
    Route::delete('/admin/api-keys/{id}', 'revokeApiKey');
});


Route::controller(AccountSecurityController::class)->group(function (): void {
    Route::post('/auth/password/forgot', 'requestReset');
    Route::post('/auth/password/reset', 'reset');

    Route::middleware('argivit.auth')->group(function (): void {
        Route::post('/auth/session/activity', 'activity');
        Route::get('/auth/sessions', 'sessions');
        Route::delete('/auth/sessions/{session}', 'revokeSession');
    });

    Route::middleware(['argivit.auth', 'argivit.role:admin'])->group(function (): void {
        Route::post('/admin/users/{id}/password-reset', 'adminReset');
        Route::post('/admin/users/{id}/force-logout', 'forceLogout');
        Route::get('/admin/users/{id}/sessions', 'userSessions');
    });
});

Route::middleware('argivit.auth')->group(function (): void {
    Route::post('/telemetry/page-visit', [ObservabilityController::class, 'recordPageVisit']);
    Route::post('/telemetry/client-error', [ObservabilityController::class, 'recordClientError']);
    Route::get('/dashboard/analytics', [ObservabilityController::class, 'dashboardAnalytics'])->middleware('argivit.role:admin,manager');
});

Route::middleware(['argivit.auth', 'argivit.role:admin'])->group(function (): void {
    Route::get('/admin/governance', [GovernanceController::class, 'overview']);
    Route::post('/admin/backups/trigger', [GovernanceController::class, 'backup']);
    Route::post('/admin/backups/test-r2', [GovernanceController::class, 'testR2']);
    Route::get('/admin/error-logs', [ObservabilityController::class, 'errorLogs']);
    Route::get('/admin/access-logs', [ObservabilityController::class, 'accessLogs']);
    Route::get('/admin/ai/context', [AdminAiController::class, 'context']);
    Route::post('/admin/ai/chat', [AdminAiController::class, 'chat'])->middleware('throttle:20,1');
});
Route::middleware(['argivit.auth', 'argivit.role:admin'])->controller(SecuritySettingsController::class)->group(function (): void {
    Route::get('/admin/security/email-mfa', 'show');
    Route::post('/admin/security/email-mfa/challenge', 'challenge');
    Route::patch('/admin/security/email-mfa', 'update');
});
