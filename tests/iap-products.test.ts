import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

type CreditsProduct = {
  storeType: "consumable" | "non-consumable";
  price: string;
};

type IapProduct = {
  productId: string;
  type: "CONSUMABLE" | "NON_CONSUMABLE";
  priceUsd: string;
};

const readJson = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;
const credits = readJson<{ products: Record<string, CreditsProduct> }>(resolve("config/credits.json"));
const iapProducts = readJson<{ products: IapProduct[] }>(resolve("store/ios/iap-products.json"));

const ascType = (storeType: CreditsProduct["storeType"]) =>
  storeType === "consumable" ? "CONSUMABLE" : "NON_CONSUMABLE";

describe("iOS IAP product definitions", () => {
  it("matches every product id, type, and price in config/credits.json", () => {
    const definitionsById = new Map(iapProducts.products.map((product) => [product.productId, product]));

    expect(definitionsById.size).toBe(iapProducts.products.length);
    expect([...definitionsById.keys()].sort()).toEqual(Object.keys(credits.products).sort());

    for (const [id, creditProduct] of Object.entries(credits.products)) {
      expect(definitionsById.get(id)).toMatchObject({
        type: ascType(creditProduct.storeType),
        priceUsd: creditProduct.price.replace(/^\$/, ""),
      });
    }
  });
});
