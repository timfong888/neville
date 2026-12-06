import type { PurchaseClient } from "./types";

export const purchaseClient: PurchaseClient = {
  async purchase(_productId: string) {
    return "cancelled" as const;
  },
  async restore(): Promise<void> {},
  async getPrices(): Promise<Record<string, string>> {
    return {};
  },
};
