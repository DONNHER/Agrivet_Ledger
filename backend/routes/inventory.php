<?php

use App\Http\Controllers\BirAccountingController;
use App\Http\Controllers\InventoryController;
use App\Http\Controllers\ReportsController;
use Illuminate\Support\Facades\Route;

Route::middleware('argivit.auth')->group(function (): void {
    Route::get('/products/search', [InventoryController::class, 'search']);
    Route::get('/products', [InventoryController::class, 'index']);
    Route::get('/products/import-logs', [InventoryController::class, 'importLogs'])->middleware('argivit.role:admin,manager');
    Route::get('/products/{id}', [InventoryController::class, 'show']);
    Route::get('/inventory/meta', [InventoryController::class, 'metadata']);
    Route::get('/inventory/balances', [InventoryController::class, 'balances'])->middleware('argivit.role:admin,cashier');
    Route::get('/inventory/movements', [InventoryController::class, 'movements'])->middleware('argivit.role:admin,manager');
    Route::post('/products', [InventoryController::class, 'create'])->middleware('argivit.role:admin,manager,cashier');

    Route::middleware('argivit.role:admin,manager')->group(function (): void {
        Route::patch('/products/{id}', [InventoryController::class, 'update']);
        Route::post('/products/{id}/units', [InventoryController::class, 'addSellingUnit']);
        Route::get('/products/{id}/history', [InventoryController::class, 'history']);
        Route::get('/products/{id}/cascade', [InventoryController::class, 'cascadeInfo']);
        Route::delete('/products/{id}', [InventoryController::class, 'destroy']);
        Route::post('/products/bulk', [InventoryController::class, 'bulkAction']);
        Route::post('/products/import', [InventoryController::class, 'import']);
        Route::post('/inventory/receipts', [InventoryController::class, 'receive']);
        Route::post('/inventory/adjustments', [InventoryController::class, 'adjust']);

        Route::get('/reports/overview', [ReportsController::class, 'overview']);
        Route::get('/reports/bir-accounting', [BirAccountingController::class, 'summary']);
        Route::get('/reports/user-activity', [ReportsController::class, 'userActivity']);
        Route::post('/reports/custom', [ReportsController::class, 'customReport']);
        Route::post('/reports/email', [ReportsController::class, 'emailReport']);
        Route::get('/reports/export-logs', [ReportsController::class, 'exportLogs']);
        Route::post('/reports/export-logs', [ReportsController::class, 'logExport']);
    });

    Route::middleware('argivit.role:admin')->group(function (): void {
        Route::post('/inventory/branches', [InventoryController::class, 'createBranch']);
        Route::patch('/inventory/branches/{id}', [InventoryController::class, 'updateBranch']);
        Route::post('/products/{id}/restore', [InventoryController::class, 'restore']);
        Route::get('/reports/system-usage', [ReportsController::class, 'systemUsage']);
        Route::get('/reports/schedules', [ReportsController::class, 'schedules']);
        Route::post('/reports/schedules', [ReportsController::class, 'createSchedule']);
        Route::delete('/reports/schedules/{id}', [ReportsController::class, 'deleteSchedule']);
    });
});
