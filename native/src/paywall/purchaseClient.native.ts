import Purchases from "react-native-purchases";
import type { PurchaseClient, PurchaseResult } from "./types";

function isCancelled(e: unknown): boolean {
  return typeof e === "object" && e !== null && "userCancelled" in e && (e as { userCancelled?: boolean }).userCancelled === true;
}

export const purchaseClient: PurchaseClient = {
  async purchase(productId: string): Promise<PurchaseResult> {
    const products = await Purchases.getProducts([productId]);
    if (products.length === 0) {
      throw new Error(`"${productId}" is not available. Check App Store Connect configuration.`);
    }
    try {
      await Purchases.purchaseStoreProduct(products[0]);
      return "success";
    } catch (e) {
      if (isCancelled(e)) return "cancelled";
      throw e instanceof Error ? e : new Error("Purchase failed. Please try again.");
    }
  },

  async restore(): Promise<void> {
    await Purchases.restorePurchases();
  },

  async getPrices(): Promise<Record<string, string>> {
    try {
      const offerings = await Purchases.getOfferings();
      const pkgs = offerings.current?.availablePackages ?? [];
      return Object.fromEntries(
        pkgs.map((pkg) => [pkg.storeProduct.productIdentifier, pkg.storeProduct.priceString]),
      );
    } catch {
      return {};
    }
  },
};
