<?php

use App\Http\Controllers\MarketplaceController;
use Illuminate\Support\Facades\Route;

Route::prefix('marketplace')->middleware('argivit.auth')->controller(MarketplaceController::class)->group(function (): void {
    Route::get('/listings', 'listings');

    Route::middleware('argivit.role:shareholder')->group(function (): void {
        Route::get('/store', 'myStore');
        Route::post('/store', 'createStore');
        Route::patch('/store', 'updateStore');
        Route::post('/listings', 'createListing');
        Route::patch('/listings/{id}', 'updateListing');
        Route::get('/orders', 'myOrders');
        Route::post('/orders', 'createOrder');
        Route::patch('/orders/{id}', 'updateOrder');
    });
});
