<?php

namespace Database\Seeders;

use App\Support\Api;
use App\Support\ProductBarcode;
use App\Support\Sql;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;

final class AdditionalSuppliesSeeder extends Seeder
{
    private const WAREHOUSE = 'Main Cooperative Warehouse';

    /**
     * 21 additional realistic Philippine agrivet supplies (3 per core category),
     * expanding the 79-SKU BULFA AGRIVET catalog to 100 active SKUs.
     */
    private const SUPPLIES = [
        // 1. Fertilizers & Soil (cat-fert)
        [
            'category_id' => 'cat-fert',
            'category_name' => 'Fertilizers & Soil',
            'sku' => 'BLF-FERT-013',
            'name' => 'Potash Muriate 0-0-60 (50kg)',
            'description' => 'High-potassium muriate of potash fertilizer for fruiting, grain filling, and root strength.',
            'base_unit' => 'kg',
            'cost_price' => 29.50,
            'image_key' => 'fertilizer',
            'stock_base' => 300.0,
            'units' => [
                ['unit_name' => '50kg Sack', 'conversion_factor' => 50, 'selling_price' => 1680.00, 'is_default' => 1],
                ['unit_name' => '1kg Retail', 'conversion_factor' => 1, 'selling_price' => 36.00, 'is_default' => 0],
            ],
        ],
        [
            'category_id' => 'cat-fert',
            'category_name' => 'Fertilizers & Soil',
            'sku' => 'BLF-FERT-014',
            'name' => 'Calcium Nitrate Fertilizer (25kg)',
            'description' => 'Water-soluble calcium and nitrogen fertilizer for vegetables and blossom-end rot prevention.',
            'base_unit' => 'kg',
            'cost_price' => 46.00,
            'image_key' => 'fertilizer',
            'stock_base' => 200.0,
            'units' => [
                ['unit_name' => '25kg Bag', 'conversion_factor' => 25, 'selling_price' => 1350.00, 'is_default' => 1],
                ['unit_name' => '1kg Retail', 'conversion_factor' => 1, 'selling_price' => 58.00, 'is_default' => 0],
            ],
        ],
        [
            'category_id' => 'cat-fert',
            'category_name' => 'Fertilizers & Soil',
            'sku' => 'BLF-FERT-015',
            'name' => 'Organic Chicken Manure Compost (25kg)',
            'description' => 'Aged organic chicken manure soil conditioner for vegetable beds, fruit trees, and leafy greens.',
            'base_unit' => 'kg',
            'cost_price' => 7.50,
            'image_key' => 'fertilizer',
            'stock_base' => 500.0,
            'units' => [
                ['unit_name' => '25kg Sack', 'conversion_factor' => 25, 'selling_price' => 240.00, 'is_default' => 1],
                ['unit_name' => '1kg Retail', 'conversion_factor' => 1, 'selling_price' => 12.00, 'is_default' => 0],
            ],
        ],

        // 2. Pesticides (cat-pesticides)
        [
            'category_id' => 'cat-pesticides',
            'category_name' => 'Pesticides',
            'sku' => 'BLF-PEST-013',
            'name' => 'Mancozeb Broad-Spectrum Fungicide (1kg)',
            'description' => 'Protective contact fungicide for late blight, downy mildew, and leaf spot on crops.',
            'base_unit' => 'pack',
            'cost_price' => 390.00,
            'image_key' => 'fertilizer',
            'stock_base' => 35.0,
            'units' => [
                ['unit_name' => '1kg Pack', 'conversion_factor' => 1, 'selling_price' => 485.00, 'is_default' => 1],
            ],
        ],
        [
            'category_id' => 'cat-pesticides',
            'category_name' => 'Pesticides',
            'sku' => 'BLF-PEST-014',
            'name' => 'Imidacloprid Systemic Insecticide (500mL)',
            'description' => 'Systemic insecticide for aphids, brown planthoppers, whiteflies, and thrips.',
            'base_unit' => 'bottle',
            'cost_price' => 455.00,
            'image_key' => 'fertilizer',
            'stock_base' => 28.0,
            'units' => [
                ['unit_name' => '500mL Bottle', 'conversion_factor' => 1, 'selling_price' => 560.00, 'is_default' => 1],
            ],
        ],
        [
            'category_id' => 'cat-pesticides',
            'category_name' => 'Pesticides',
            'sku' => 'BLF-PEST-015',
            'name' => 'Glyphosate Non-Selective Herbicide (1L)',
            'description' => 'Post-emergence herbicide for perennial and annual weeds along farm plots and perimeters.',
            'base_unit' => 'bottle',
            'cost_price' => 310.00,
            'image_key' => 'fertilizer',
            'stock_base' => 45.0,
            'units' => [
                ['unit_name' => '1L Bottle', 'conversion_factor' => 1, 'selling_price' => 385.00, 'is_default' => 1],
            ],
        ],

        // 3. Livestock Feed (cat-feed)
        [
            'category_id' => 'cat-feed',
            'category_name' => 'Livestock Feed',
            'sku' => 'BLF-FEED-013',
            'name' => 'Hog Pre-Starter Creep Pellets (25kg)',
            'description' => 'High-digestibility milk-enriched creep pellets formulated for newly weaned piglets.',
            'base_unit' => 'kg',
            'cost_price' => 50.00,
            'image_key' => 'feed',
            'stock_base' => 250.0,
            'units' => [
                ['unit_name' => '25kg Bag', 'conversion_factor' => 25, 'selling_price' => 1420.00, 'is_default' => 1],
                ['unit_name' => '1kg Retail', 'conversion_factor' => 1, 'selling_price' => 60.00, 'is_default' => 0],
            ],
        ],
        [
            'category_id' => 'cat-feed',
            'category_name' => 'Livestock Feed',
            'sku' => 'BLF-FEED-014',
            'name' => 'Duck Layer Mash Feed (50kg)',
            'description' => 'Balanced calcium and protein layer mash for high egg production in laying ducks.',
            'base_unit' => 'kg',
            'cost_price' => 28.50,
            'image_key' => 'feed',
            'stock_base' => 400.0,
            'units' => [
                ['unit_name' => '50kg Sack', 'conversion_factor' => 50, 'selling_price' => 1620.00, 'is_default' => 1],
                ['unit_name' => '1kg Retail', 'conversion_factor' => 1, 'selling_price' => 35.00, 'is_default' => 0],
            ],
        ],
        [
            'category_id' => 'cat-feed',
            'category_name' => 'Livestock Feed',
            'sku' => 'BLF-FEED-015',
            'name' => 'Tilapia Floating Grower Pellets (25kg)',
            'description' => '28% protein floating aquaculture pellets for pond and cage tilapia grow-out.',
            'base_unit' => 'kg',
            'cost_price' => 39.00,
            'image_key' => 'feed',
            'stock_base' => 300.0,
            'units' => [
                ['unit_name' => '25kg Bag', 'conversion_factor' => 25, 'selling_price' => 1125.00, 'is_default' => 1],
                ['unit_name' => '1kg Retail', 'conversion_factor' => 1, 'selling_price' => 48.00, 'is_default' => 0],
            ],
        ],

        // 4. Animal Vitamins & Vet Supplies (cat-animal-care)
        [
            'category_id' => 'cat-animal-care',
            'category_name' => 'Animal Vitamins & Vet Supplies',
            'sku' => 'BLF-VET-008',
            'name' => 'Electrolytes + Vitamin C Soluble Powder (1kg)',
            'description' => 'Anti-heat-stress oral rehydration electrolyte powder for poultry, broilers, and swine.',
            'base_unit' => 'pack',
            'cost_price' => 315.00,
            'image_key' => 'feed',
            'stock_base' => 40.0,
            'units' => [
                ['unit_name' => '1kg Pouch', 'conversion_factor' => 1, 'selling_price' => 395.00, 'is_default' => 1],
            ],
        ],
        [
            'category_id' => 'cat-animal-care',
            'category_name' => 'Animal Vitamins & Vet Supplies',
            'sku' => 'BLF-VET-009',
            'name' => 'Ivermectin 1% Injectable Dewormer (50mL)',
            'description' => 'Broad-spectrum internal and external parasite control for swine, goats, and cattle.',
            'base_unit' => 'bottle',
            'cost_price' => 335.00,
            'image_key' => 'feed',
            'stock_base' => 24.0,
            'units' => [
                ['unit_name' => '50mL Vial', 'conversion_factor' => 1, 'selling_price' => 420.00, 'is_default' => 1],
            ],
        ],
        [
            'category_id' => 'cat-animal-care',
            'category_name' => 'Animal Vitamins & Vet Supplies',
            'sku' => 'BLF-VET-010',
            'name' => 'Multivitamins + Amino Acids Oral Liquid (1L)',
            'description' => 'Concentrated liquid multivitamin booster for livestock growth, recovery, and egg laying.',
            'base_unit' => 'bottle',
            'cost_price' => 395.00,
            'image_key' => 'feed',
            'stock_base' => 30.0,
            'units' => [
                ['unit_name' => '1L Bottle', 'conversion_factor' => 1, 'selling_price' => 490.00, 'is_default' => 1],
            ],
        ],

        // 5. Seeds & Planting (cat-seed)
        [
            'category_id' => 'cat-seed',
            'category_name' => 'Seeds & Planting',
            'sku' => 'BLF-SEED-015',
            'name' => 'Hybrid Tomato F1 Seeds (5g)',
            'description' => 'Heat-tolerant high-yielding indeterminate tomato F1 seeds with firm fruits.',
            'base_unit' => 'pack',
            'cost_price' => 125.00,
            'image_key' => 'seeds',
            'stock_base' => 60.0,
            'units' => [
                ['unit_name' => '5g Sachet', 'conversion_factor' => 1, 'selling_price' => 165.00, 'is_default' => 1],
            ],
        ],
        [
            'category_id' => 'cat-seed',
            'category_name' => 'Seeds & Planting',
            'sku' => 'BLF-SEED-016',
            'name' => 'Hybrid Yellow Corn Seeds (5kg)',
            'description' => 'High-yield yellow flint hybrid corn seeds adapted to Philippine wet and dry seasons.',
            'base_unit' => 'bag',
            'cost_price' => 1380.00,
            'image_key' => 'seeds',
            'stock_base' => 22.0,
            'units' => [
                ['unit_name' => '5kg Bag', 'conversion_factor' => 1, 'selling_price' => 1650.00, 'is_default' => 1],
            ],
        ],
        [
            'category_id' => 'cat-seed',
            'category_name' => 'Seeds & Planting',
            'sku' => 'BLF-SEED-017',
            'name' => 'Ampalaya Hybrid F1 Seeds (10g)',
            'description' => 'Vigorous dark-green ribbed bitter gourd F1 seeds with long harvest duration.',
            'base_unit' => 'pack',
            'cost_price' => 175.00,
            'image_key' => 'seeds',
            'stock_base' => 55.0,
            'units' => [
                ['unit_name' => '10g Sachet', 'conversion_factor' => 1, 'selling_price' => 225.00, 'is_default' => 1],
            ],
        ],

        // 6. Farm Tools & Equipment (cat-farm-equipment)
        [
            'category_id' => 'cat-farm-equipment',
            'category_name' => 'Farm Tools & Equipment',
            'sku' => 'BLF-TOOL-013',
            'name' => 'Heavy-Duty Knapsack Sprayer 16L (Manual)',
            'description' => 'Durable 16-liter agricultural backpack sprayer with brass nozzle lance and pressure pump.',
            'base_unit' => 'piece',
            'cost_price' => 1050.00,
            'image_key' => 'fertilizer',
            'stock_base' => 14.0,
            'units' => [
                ['unit_name' => '1 Unit', 'conversion_factor' => 1, 'selling_price' => 1350.00, 'is_default' => 1],
            ],
        ],
        [
            'category_id' => 'cat-farm-equipment',
            'category_name' => 'Farm Tools & Equipment',
            'sku' => 'BLF-TOOL-014',
            'name' => 'Pruning Shears Bypass Carbon Steel',
            'description' => 'Ergonomic bypass carbon-steel secateurs for orchard, vegetable, and nursery pruning.',
            'base_unit' => 'piece',
            'cost_price' => 215.00,
            'image_key' => 'fertilizer',
            'stock_base' => 32.0,
            'units' => [
                ['unit_name' => '1 Piece', 'conversion_factor' => 1, 'selling_price' => 285.00, 'is_default' => 1],
            ],
        ],
        [
            'category_id' => 'cat-farm-equipment',
            'category_name' => 'Farm Tools & Equipment',
            'sku' => 'BLF-TOOL-015',
            'name' => 'Poultry Nipple Drinker Automatic Line Set',
            'description' => '360-degree stainless steel poultry nipple drinker assembly with drip-catching cup.',
            'base_unit' => 'piece',
            'cost_price' => 135.00,
            'image_key' => 'feed',
            'stock_base' => 50.0,
            'units' => [
                ['unit_name' => '1 Set', 'conversion_factor' => 1, 'selling_price' => 185.00, 'is_default' => 1],
            ],
        ],

        // 7. Supplies & Sundries (cat-farm-supplies)
        [
            'category_id' => 'cat-farm-supplies',
            'category_name' => 'Supplies & Sundries',
            'sku' => 'BLF-SUPP-011',
            'name' => 'UV-Treated Silver-Black Plastic Mulch Film (400m)',
            'description' => '1.2m x 400m agricultural mulch roll for weed suppression and soil moisture retention.',
            'base_unit' => 'roll',
            'cost_price' => 1520.00,
            'image_key' => 'seeds',
            'stock_base' => 12.0,
            'units' => [
                ['unit_name' => '1 Roll (400m)', 'conversion_factor' => 1, 'selling_price' => 1890.00, 'is_default' => 1],
            ],
        ],
        [
            'category_id' => 'cat-farm-supplies',
            'category_name' => 'Supplies & Sundries',
            'sku' => 'BLF-SUPP-012',
            'name' => 'Seedling Nursery Tray 104-Holes',
            'description' => 'Reusable heavy-duty polypropylene propagation tray for starting vegetable seedlings.',
            'base_unit' => 'piece',
            'cost_price' => 52.00,
            'image_key' => 'seeds',
            'stock_base' => 120.0,
            'units' => [
                ['unit_name' => '1 Tray', 'conversion_factor' => 1, 'selling_price' => 75.00, 'is_default' => 1],
            ],
        ],
        [
            'category_id' => 'cat-farm-supplies',
            'category_name' => 'Supplies & Sundries',
            'sku' => 'BLF-SUPP-013',
            'name' => 'Woven Polypropylene Harvest Sacks 50kg (Bundle of 25)',
            'description' => 'Heavy-duty woven polypropylene sacks for palay, corn, and produce transport.',
            'base_unit' => 'bundle',
            'cost_price' => 295.00,
            'image_key' => 'seeds',
            'stock_base' => 40.0,
            'units' => [
                ['unit_name' => 'Bundle of 25 Sacks', 'conversion_factor' => 1, 'selling_price' => 375.00, 'is_default' => 1],
            ],
        ],
    ];

    public function run(): void
    {
        $now = Api::now();
        $actorRow = Sql::one("SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1");
        $actorId = $actorRow['id'] ?? null;

        Sql::serialized(Sql::REGISTER_WRITES, function () use ($now, $actorId): void {
            $inserted = 0;

            foreach (self::SUPPLIES as $item) {
                DB::table('categories')->insertOrIgnore([
                    'id' => $item['category_id'],
                    'name' => $item['category_name'],
                ]);

                $existing = Sql::one('SELECT id FROM products WHERE lower(sku) = lower(?)', [$item['sku']]);
                if ($existing !== null) {
                    continue;
                }

                $productId = Api::id('prod');

                Sql::run(<<<'SQL'
                    INSERT INTO products (id, category_id, sku, barcode, name, description, base_unit, cost_price, status, image_key, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)
                    SQL, [
                    $productId,
                    $item['category_id'],
                    $item['sku'],
                    ProductBarcode::generate(),
                    $item['name'],
                    $item['description'],
                    $item['base_unit'],
                    $item['cost_price'],
                    $item['image_key'],
                    $now,
                ]);

                foreach ($item['units'] as $unit) {
                    Sql::run(
                        'INSERT INTO product_units (id, product_id, unit_name, conversion_factor, selling_price, is_default) VALUES (?, ?, ?, ?, ?, ?)',
                        [
                            Api::id('unit'),
                            $productId,
                            $unit['unit_name'],
                            $unit['conversion_factor'],
                            $unit['selling_price'],
                            (int) $unit['is_default'],
                        ]
                    );
                }

                Sql::run(
                    'INSERT INTO inventory_balances (id, product_id, location_name, quantity_base) VALUES (?, ?, ?, ?)',
                    ['bal-'.$productId, $productId, self::WAREHOUSE, $item['stock_base']]
                );

                if ($item['stock_base'] > 0 && $actorId !== null) {
                    Sql::run(<<<'SQL'
                        INSERT INTO inventory_movements (id, product_id, movement_type, quantity_base, reference_type, reference_id, created_by, notes, created_at)
                        VALUES (?, ?, 'receipt', ?, 'product_init', ?, ?, 'Seeded additional agrivet supply opening stock', ?)
                        SQL, [
                        Api::id('mov'),
                        $productId,
                        $item['stock_base'],
                        $productId,
                        $actorId,
                        $now,
                    ]);
                }

                $inserted++;
            }

            // Initialize opening stock ONLY for active products currently at 0 balance
            // so all catalog supplies are available in Online Shop and fed 1-by-1 to AI.
            $zeroStock = Sql::all(<<<'SQL'
                SELECT p.id, p.sku, p.base_unit,
                       COALESCE((
                           SELECT MAX(u.conversion_factor)
                           FROM product_units u
                           WHERE u.product_id = p.id
                       ), 1) AS max_factor
                FROM products p
                LEFT JOIN inventory_balances ib ON ib.product_id = p.id AND ib.location_id = 'loc-main'
                WHERE p.deleted_at IS NULL
                  AND p.status = 'active'
                  AND COALESCE(ib.quantity_base, 0) <= 0
                ORDER BY p.sku ASC
                SQL);

            $restocked = 0;
            foreach ($zeroStock as $idx => $row) {
                $factor = max(1.0, (float) $row['max_factor']);
                // Keep a realistic handful (every 16th item) at low stock for priority restock alerts
                if ($idx % 16 === 0) {
                    $qty = $factor > 1 ? $factor * 2.0 : 8.0;
                } else {
                    $qty = $factor > 1 ? $factor * 8.0 : 35.0;
                }

                $updated = Sql::run(
                    "UPDATE inventory_balances SET quantity_base = ? WHERE product_id = ? AND location_id = 'loc-main'",
                    [$qty, $row['id']]
                );
                if ($updated === 0) {
                    Sql::run(
                        'INSERT INTO inventory_balances (id, product_id, location_name, quantity_base) VALUES (?, ?, ?, ?)',
                        ['bal-'.$row['id'], $row['id'], self::WAREHOUSE, $qty]
                    );
                }

                if ($actorId !== null) {
                    Sql::run(<<<'SQL'
                        INSERT INTO inventory_movements (id, product_id, movement_type, quantity_base, reference_type, reference_id, created_by, notes, created_at)
                        VALUES (?, ?, 'receipt', ?, 'product_init', ?, ?, 'Initialized cooperative opening stock balance', ?)
                        SQL, [
                        Api::id('mov'),
                        $row['id'],
                        $qty,
                        $row['id'],
                        $actorId,
                        $now,
                    ]);
                }

                $restocked++;
            }

            if ($this->command !== null) {
                $total = (int) (Sql::one("SELECT COUNT(*) AS cnt FROM products WHERE deleted_at IS NULL")['cnt'] ?? 0);
                $this->command->info("AdditionalSuppliesSeeder complete: inserted {$inserted} new supplies, initialized opening stock for {$restocked} zero-stock SKUs (total active catalog SKUs: {$total}).");
            }
        });
    }
}
