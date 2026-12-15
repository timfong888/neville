// Tests that purchaseClient.native.ts fetches IAPs as NON_SUBSCRIPTION products.
//
// react-native-purchases defaults getProducts() to PRODUCT_CATEGORY.SUBSCRIPTION.
// first_recording and pack5 are non-subscription IAPs (non-consumable / consumable),
// so the App Store returns an empty array for the subscription query.
// Without the NON_SUBSCRIPTION argument the purchase throws "not available".

import Purchases from "react-native-purchases";
import { purchaseClient } from "../paywall/purchaseClient.native";

const mockProduct = {
  identifier: "pack5",
  price: 9.99,
  priceString: "$9.99",
  productCategory: "NON_SUBSCRIPTION",
};

jest.mock("react-native-purchases", () => ({
  __esModule: true,
  default: {
    getProducts: jest.fn(),
    purchaseStoreProduct: jest.fn(),
    PRODUCT_CATEGORY: { NON_SUBSCRIPTION: "NON_SUBSCRIPTION", SUBSCRIPTION: "SUBSCRIPTION" },
  },
}));

jest.mock("../accountStore", () => ({
  currentView: () => ({ account: { user: { id: "user-123" } } }),
}));

jest.mock("../paywall/revenueCatSetup", () => ({
  revenueCatConfigured: () => true,
  loginRevenueCat: async () => {},
  currentRevenueCatUser: async () => "user-123",
}));

const getProductsMock = Purchases.getProducts as jest.Mock;
const purchaseProductMock = Purchases.purchaseStoreProduct as jest.Mock;

beforeEach(() => {
  getProductsMock.mockReset();
  purchaseProductMock.mockResolvedValue({});
});

describe("purchaseClient — NON_SUBSCRIPTION product category", () => {
  it("calls getProducts with NON_SUBSCRIPTION type for pack5", async () => {
    getProductsMock.mockResolvedValue([mockProduct]);
    await purchaseClient.purchase("pack5");
    expect(getProductsMock).toHaveBeenCalledWith(
      ["pack5"],
      Purchases.PRODUCT_CATEGORY.NON_SUBSCRIPTION,
    );
  });

  it("fails without NON_SUBSCRIPTION: IAPs are invisible to the subscription query", async () => {
    // The App Store only returns a product when NON_SUBSCRIPTION is passed.
    // This test fails if the fix is removed (type defaults to SUBSCRIPTION → [] → throws).
    getProductsMock.mockImplementation(async (_ids: string[], type?: string) =>
      type === "NON_SUBSCRIPTION" ? [mockProduct] : [],
    );
    const result = await purchaseClient.purchase("pack5");
    expect(result).toBe("success");
  });

  it("throws when product is unavailable regardless of category", async () => {
    getProductsMock.mockResolvedValue([]);
    await expect(purchaseClient.purchase("pack5")).rejects.toThrow(/not available/i);
  });
});
