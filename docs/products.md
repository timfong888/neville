# Products

[`store/ios/iap-products.json`](../store/ios/iap-products.json) is Neville's product-definition file for App Store Connect. It records the App Store product identifiers, types, USD prices, and customer-facing metadata.

The Would You Rather Apple tool reads this file at a pinned Neville commit as data only. `scripts/rc-sync.mjs` uses `config/credits.json` to synchronize the corresponding RevenueCat catalog.

To change a product, update both `config/credits.json` and `store/ios/iap-products.json` in the same pull request. The unit test verifies that every product id, type, and price matches between the two files.
