export type PurchaseResult = "success" | "cancelled";

export interface PurchaseClient {
  /** "ios" for the native build, "web" for the browser build. */
  readonly platform: "ios" | "web";
  /** Initiates an in-app purchase. Returns 'cancelled' on user dismiss, throws on failure. */
  purchase(packId: string): Promise<PurchaseResult>;
  /** Restores prior purchases (non-consumables) via the store. */
  restore(): Promise<void>;
  /** Returns store priceStrings keyed by product id. Empty if unavailable (web). */
  getPrices(): Promise<Record<string, string>>;
}
