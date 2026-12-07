import Purchases from "react-native-purchases";
import { currentView } from "../accountStore";
import { currentRevenueCatUser, loginRevenueCat, revenueCatConfigured } from "./revenueCatSetup";
import type { PurchaseClient, PurchaseResult } from "./types";

function isCancelled(e: unknown): boolean {
  return typeof e === "object" && e !== null && "userCancelled" in e && (e as { userCancelled?: boolean }).userCancelled === true;
}

/**
 * A purchase is credited to the RevenueCat customer id, and the webhook maps that id to an account. So before
 * any store call the customer must be the signed-in account, not anonymous and not the previous user of this
 * device; otherwise the money would land on the wrong ledger (or on none, and the webhook would answer 503).
 */
async function requireSignedInCustomer(): Promise<void> {
  if (!revenueCatConfigured()) throw new Error("Purchases are not set up in this build.");
  const userId = currentView().account?.user?.id;
  if (!userId) throw new Error("Sign in first to buy recordings.");
  await loginRevenueCat(userId);
  if ((await currentRevenueCatUser()) !== userId) {
    throw new Error("Could not link your account to the App Store. Please try again.");
  }
}

export const purchaseClient: PurchaseClient = {
  platform: "ios",
  async purchase(productId: string): Promise<PurchaseResult> {
    await requireSignedInCustomer();
    const products = await Purchases.getProducts([productId], Purchases.PRODUCT_CATEGORY.NON_SUBSCRIPTION);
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
    await requireSignedInCustomer();
    await Purchases.restorePurchases();
  },

  async getPrices(): Promise<Record<string, string>> {
    if (!revenueCatConfigured()) return {};
    try {
      const offerings = await Purchases.getOfferings();
      const pkgs = offerings.current?.availablePackages ?? [];
      return Object.fromEntries(
        pkgs.map((pkg) => [pkg.product.identifier, pkg.product.priceString]),
      );
    } catch {
      return {};
    }
  },
};
