import type { PurchaseClient, PurchaseResult } from "./types";

// The web build. Metro picks purchaseClient.native.ts (the RevenueCat SDK) on iOS and this file on the web,
// so react-native-purchases never reaches the web bundle. Web checkout (RevenueCat Web Billing) is not built
// yet (#93). The paywall shows an iOS-only message; buy and restore are silent no-ops.
export const purchaseClient: PurchaseClient = {
  platform: "web",
  async purchase(_productId: string): Promise<PurchaseResult> {
    return "cancelled";
  },
  async restore(): Promise<void> {
    // no-op on web — purchases are made in the iOS app
  },
  async getPrices(): Promise<Record<string, string>> {
    return {};
  },
};
