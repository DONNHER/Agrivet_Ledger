<?php

use App\Http\Controllers\CommerceController;
use App\Http\Controllers\InventoryController;
use App\Http\Controllers\ShopAssistanceController;
use App\Http\Controllers\SyncController;
use Illuminate\Support\Facades\Route;

Route::middleware('argivit.auth')->group(function (): void {
    Route::post('/pos/enroll', [SyncController::class, 'enrollCashier'])->middleware('argivit.role:cashier');
    Route::get('/pos/sync/catalog', [InventoryController::class, 'index'])->middleware('argivit.role:cashier');
    Route::get('/pos/sync/receipts', [SyncController::class, 'recentReceipts'])->middleware('argivit.role:cashier');
    Route::get('/shop/products', [CommerceController::class, 'catalog']);
    Route::post('/shop/assistance', ShopAssistanceController::class)->middleware(['argivit.role:admin,shareholder', 'throttle:15,1']);
    Route::post('/orders', [CommerceController::class, 'createOrder']);
    Route::get('/orders/me', [CommerceController::class, 'myOrders']);
    Route::get('/orders/{id}', [CommerceController::class, 'showOrder']);
    Route::patch('/orders/{id}', [CommerceController::class, 'patchOrderStatus']);
    Route::post('/orders/{id}/confirm', [CommerceController::class, 'confirmOrder']);
    Route::post('/orders/{id}/cancel', [CommerceController::class, 'cancelOrder']);

    Route::middleware('argivit.role:admin,cashier')->group(function (): void {
        Route::get('/orders', [CommerceController::class, 'orders']);
        Route::get('/pos/orders/scan/{token}', [CommerceController::class, 'scanOrder']);
        Route::post('/pos/orders/{id}/fulfill', [CommerceController::class, 'fulfillOrder']);
        Route::post('/pos/checkout', [CommerceController::class, 'checkout']);
        Route::get('/pos/sales', [CommerceController::class, 'sales']);
        Route::get('/pos/returns', [CommerceController::class, 'returns']);
        Route::post('/pos/returns', [CommerceController::class, 'returnSale']);
        Route::post('/pos/returns/approvals', [CommerceController::class, 'createReturnApproval']);
        Route::get('/pos/returns/approvals/pending', [CommerceController::class, 'pendingReturnApprovals'])
            ->middleware('argivit.role:admin');
        Route::get('/pos/returns/approvals/{id}', [CommerceController::class, 'showReturnApproval']);
        Route::post('/pos/returns/approvals/{id}/verify', [CommerceController::class, 'verifyReturnApproval']);
        Route::post('/pos/returns/approvals/{id}/reject', [CommerceController::class, 'rejectReturnApproval'])
            ->middleware('argivit.role:admin');
        Route::post('/pos/returns/approvals/{id}/cancel', [CommerceController::class, 'cancelReturnApproval']);

        Route::post('/sync/batches', [SyncController::class, 'createBatch']);
        Route::get('/sync/batches/{id}', [SyncController::class, 'showBatch']);
        Route::post('/sync/events', [SyncController::class, 'createEvent']);
        Route::get('/sync/changes', [SyncController::class, 'changes']);
        Route::get('/sync/conflicts', [SyncController::class, 'conflicts']);
    });

    Route::post('/sync/conflicts/{id}/resolve', [SyncController::class, 'resolveConflict'])
        ->middleware('argivit.role:admin,manager');
});
