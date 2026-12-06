#!/usr/bin/env node
// Idempotently creates Neville's RevenueCat products, entitlements, and offering.
// Run after creating the Neville project in the RC dashboard.
//
// Required env vars:
//   REVENUECAT_API_KEY     — secret key (sk_...) for the Neville project
//   REVENUECAT_PROJECT_ID  — project id (e.g. proj1234abcd) from the RC dashboard
//
// Optional:
//   REVENUECAT_APP_STORE_APP_ID   — App Store app id in RC (e.g. appa3c231f9f4); skips App Store product creation if absent
//   REVENUECAT_TEST_STORE_APP_ID  — Test Store app id in RC (e.g. app4a3e1a9c34); skips test pricing if absent
//
// Usage:
//   NODE_USE_ENV_PROXY=1 node scripts/rc-sync.mjs

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const credits = JSON.parse(readFileSync(join(__dirname, "../config/credits.json"), "utf8"));

const SK = process.env.REVENUECAT_API_KEY;
const PROJECT_ID = process.env.REVENUECAT_PROJECT_ID;

if (!SK || !SK.startsWith("sk_")) {
  console.error("REVENUECAT_API_KEY must be set to the project secret key (sk_...)");
  process.exit(1);
}
if (!PROJECT_ID) {
  console.error("REVENUECAT_PROJECT_ID must be set. Find it in the RC dashboard URL: app.revenuecat.com/projects/<id>/...");
  process.exit(1);
}
if (!/^[a-zA-Z0-9_-]+$/.test(PROJECT_ID)) {
  console.error("REVENUECAT_PROJECT_ID must contain only alphanumeric characters, hyphens, and underscores.");
  process.exit(1);
}

const APP_STORE_APP_ID = process.env.REVENUECAT_APP_STORE_APP_ID;
const TEST_STORE_APP_ID = process.env.REVENUECAT_TEST_STORE_APP_ID;

const BASE = "https://api.revenuecat.com/v2";
const HEADERS = { Authorization: `Bearer ${SK}`, "Content-Type": "application/json" };

const sanitizeLog = (v) => String(v).replace(/[\r\n]/g, " ");

async function rc(method, path, body) {
  const url = `${BASE}${path}`;
  const res = await fetch(url, { method, headers: HEADERS, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json();
  if (!res.ok && !(res.status === 409)) {
    throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(data)}`);
  }
  return { status: res.status, data };
}

async function listAll(path) {
  let items = [], cursor = "";
  do {
    const url = `${BASE}${path}${cursor ? `?starting_after=${encodeURIComponent(cursor)}` : "?limit=100"}`;
    const res = await fetch(url, { headers: HEADERS });
    const d = await res.json();
    items = items.concat(d.items ?? []);
    cursor = d.next_page ? d.items[d.items.length - 1]?.id : "";
  } while (cursor);
  return items;
}

// --- products ---

const PRODUCT_DEFS = [
  {
    store_identifier: "first_recording",
    display_name: "First Recording",
    title: "First Recording",
    type: "non_consumable",
    price_micros: 2_990_000, // $2.99
  },
  {
    store_identifier: "pack5",
    display_name: "Pack of 5",
    title: "Pack of 5",
    type: "consumable",
    price_micros: 9_990_000, // $9.99
  },
];

async function ensureProduct(def, appId) {
  const { status, data } = await rc("POST", `/projects/${PROJECT_ID}/products`, {
    store_identifier: def.store_identifier,
    app_id: appId,
    type: def.type,
    display_name: def.display_name,
    title: def.title,
  });
  if (status === 409) {
    // Already exists — look it up
    const products = await listAll(`/projects/${PROJECT_ID}/products`);
    const existing = products.find((p) => p.store_identifier === def.store_identifier && p.app_id === appId);
    if (!existing) throw new Error(`Product ${def.store_identifier} reported conflict but not found`);
    console.log(`  product exists: ${def.store_identifier} → ${sanitizeLog(existing.id)}`);
    return existing;
  }
  console.log(`  created product: ${def.store_identifier} → ${sanitizeLog(data.id)}`);
  return data;
}

async function ensureTestPrice(productId, amountMicros) {
  const { status } = await rc("POST", `/projects/${PROJECT_ID}/products/${productId}/test_store_prices`, {
    prices: [{ currency: "USD", amount_micros: amountMicros }],
  });
  if (status === 409) {
    console.log(`  test price already set for ${productId}`);
  } else {
    console.log(`  set test price $${amountMicros / 1_000_000} for ${productId}`);
  }
}

// --- entitlements ---

const ENTITLEMENT_DEFS = [
  { lookup_key: "has_first_recording", display_name: "Has First Recording" },
  { lookup_key: "has_credits", display_name: "Has Credits" },
];

async function ensureEntitlement(def) {
  const { status, data } = await rc("POST", `/projects/${PROJECT_ID}/entitlements`, {
    lookup_key: def.lookup_key,
    display_name: def.display_name,
  });
  if (status === 409) {
    const entitlements = await listAll(`/projects/${PROJECT_ID}/entitlements`);
    const existing = entitlements.find((e) => e.lookup_key === def.lookup_key);
    if (!existing) throw new Error(`Entitlement ${def.lookup_key} conflict but not found`);
    console.log(`  entitlement exists: ${def.lookup_key} → ${sanitizeLog(existing.id)}`);
    return existing;
  }
  console.log(`  created entitlement: ${def.lookup_key} → ${sanitizeLog(data.id)}`);
  return data;
}

async function attachProductsToEntitlement(entitlementId, productIds) {
  await rc("POST", `/projects/${PROJECT_ID}/entitlements/${entitlementId}/actions/attach_products`, {
    product_ids: productIds,
  });
  console.log(`  attached ${productIds.length} product(s) to entitlement ${sanitizeLog(entitlementId)}`);
}

// --- offering ---

async function ensureOffering() {
  const { status, data } = await rc("POST", `/projects/${PROJECT_ID}/offerings`, {
    lookup_key: "default",
    display_name: "Default",
  });
  if (status === 409) {
    const offerings = await listAll(`/projects/${PROJECT_ID}/offerings`);
    const existing = offerings.find((o) => o.lookup_key === "default");
    if (!existing) throw new Error("Default offering conflict but not found");
    console.log(`  offering exists: default → ${sanitizeLog(existing.id)}`);
    return existing;
  }
  console.log(`  created offering: default → ${sanitizeLog(data.id)}`);
  return data;
}

async function setOfferingCurrent(offeringId) {
  await rc("POST", `/projects/${PROJECT_ID}/offerings/${offeringId}`, { is_current: true });
  console.log(`  set offering ${sanitizeLog(offeringId)} as current`);
}

async function ensurePackage(offeringId, def) {
  const { status, data } = await rc("POST", `/projects/${PROJECT_ID}/offerings/${offeringId}/packages`, {
    lookup_key: def.lookup_key,
    display_name: def.display_name,
  });
  if (status === 409) {
    const pkgs = await listAll(`/projects/${PROJECT_ID}/offerings/${offeringId}/packages`);
    const existing = pkgs.find((p) => p.lookup_key === def.lookup_key);
    if (!existing) throw new Error(`Package ${def.lookup_key} conflict but not found`);
    console.log(`  package exists: ${def.lookup_key} → ${sanitizeLog(existing.id)}`);
    return existing;
  }
  console.log(`  created package: ${def.lookup_key} → ${sanitizeLog(data.id)}`);
  return data;
}

async function attachProductToPackage(packageId, productId) {
  await rc("POST", `/projects/${PROJECT_ID}/packages/${packageId}/actions/attach_products`, {
    products: [{ product_id: productId, eligibility_criteria: "all" }],
  });
  console.log(`  attached product ${sanitizeLog(productId)} to package ${sanitizeLog(packageId)}`);
}

// --- main ---

async function main() {
  console.log(`\nRC sync → project ${PROJECT_ID}`);
  if (!APP_STORE_APP_ID && !TEST_STORE_APP_ID) {
    console.warn("Neither REVENUECAT_APP_STORE_APP_ID nor REVENUECAT_TEST_STORE_APP_ID is set — no products will be created.");
    console.warn("Find app IDs with: GET https://api.revenuecat.com/v2/projects/<id>/apps");
    process.exit(1);
  }

  const productsById = {}; // store_identifier → { testStore?: product, appStore?: product }

  // --- App Store products ---
  if (APP_STORE_APP_ID) {
    console.log("\n[App Store products]");
    for (const def of PRODUCT_DEFS) {
      const product = await ensureProduct(def, APP_STORE_APP_ID);
      productsById[def.store_identifier] = { ...(productsById[def.store_identifier] ?? {}), appStore: product };
    }
  }

  // --- Test Store products + prices ---
  if (TEST_STORE_APP_ID) {
    console.log("\n[Test Store products]");
    for (const def of PRODUCT_DEFS) {
      const product = await ensureProduct(def, TEST_STORE_APP_ID);
      await ensureTestPrice(product.id, def.price_micros);
      productsById[def.store_identifier] = { ...(productsById[def.store_identifier] ?? {}), testStore: product };
    }
  }

  // --- Entitlements ---
  console.log("\n[Entitlements]");
  const firstRecordingEnt = await ensureEntitlement(ENTITLEMENT_DEFS[0]);
  const creditsEnt = await ensureEntitlement(ENTITLEMENT_DEFS[1]);

  // first_recording entitlement ← first_recording product
  const frProducts = Object.values(productsById["first_recording"] ?? {}).map((p) => p.id).filter(Boolean);
  if (frProducts.length) await attachProductsToEntitlement(firstRecordingEnt.id, frProducts);

  // has_credits entitlement ← both products (any purchase grants credits)
  const allProducts = Object.values(productsById).flatMap((p) => Object.values(p).map((x) => x.id)).filter(Boolean);
  if (allProducts.length) await attachProductsToEntitlement(creditsEnt.id, allProducts);

  // --- Offering ---
  console.log("\n[Offering + packages]");
  const offering = await ensureOffering();
  await setOfferingCurrent(offering.id);

  const PACKAGE_DEFS = [
    { lookup_key: "$rc_lifetime", display_name: "First Recording", storeId: "first_recording" },
    { lookup_key: "pack5", display_name: "Pack of 5", storeId: "pack5" },
  ];

  for (const pkgDef of PACKAGE_DEFS) {
    const pkg = await ensurePackage(offering.id, pkgDef);
    const products = Object.values(productsById[pkgDef.storeId] ?? {}).map((p) => p.id).filter(Boolean);
    for (const productId of products) {
      await attachProductToPackage(pkg.id, productId);
    }
  }

  // --- Verify ---
  console.log("\n[Verify via public key]");
  const publicKey = process.env.EXPO_PUBLIC_RC_IOS_KEY;
  if (publicKey) {
    const res = await fetch(`https://api.revenuecat.com/v1/subscribers/rc_verify_sync/offerings`, {
      headers: { Authorization: `Bearer ${publicKey}`, "X-Platform": "ios" },
    });
    const d = await res.json();
    if (!res.ok) {
      throw new Error(`offerings verify failed: ${res.status}: ${JSON.stringify(d)}`);
    }
    const pkgCount = d.offerings?.current?.packages?.length ?? 0;
    console.log(`  offerings fetch: ${res.status}, packages in default: ${sanitizeLog(pkgCount)}`);
    if (pkgCount < PACKAGE_DEFS.length) {
      throw new Error(`offerings verify: expected ${PACKAGE_DEFS.length} packages, got ${pkgCount}`);
    }
  } else {
    console.log("  EXPO_PUBLIC_RC_IOS_KEY not set — skipping public-key verify");
  }

  console.log("\n✓ RC sync complete\n");
}

main().catch((e) => { console.error(e); process.exit(1); });
