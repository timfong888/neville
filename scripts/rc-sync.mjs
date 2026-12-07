#!/usr/bin/env node
// Idempotently creates Neville's RevenueCat products, entitlement, offering and packages.
// Run after creating the Neville project in the RC dashboard.
//
// The products come from config/credits.json (ids, store type, price), the same file the webhook
// credits from (lib/credits.ts productOf), so the store can never sell an id the server ignores.
//
// Required env vars:
//   REVENUECAT_API_KEY     — secret key (sk_...) for the Neville project
//   REVENUECAT_PROJECT_ID  — project id (e.g. proj1234abcd) from the RC dashboard
//
// Optional:
//   REVENUECAT_APP_STORE_APP_ID   — App Store app id in RC (e.g. appa3c231f9f4); skips App Store product creation if absent
//   REVENUECAT_TEST_STORE_APP_ID  — Test Store app id in RC (e.g. app4a3e1a9c34); skips test pricing if absent
//   EXPO_PUBLIC_RC_IOS_KEY        — public iOS key; when set, the offering is fetched back as the app would see it
//
// Usage:
//   NODE_USE_ENV_PROXY=1 node scripts/rc-sync.mjs

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const credits = JSON.parse(readFileSync(join(__dirname, "../config/credits.json"), "utf8"));

const SK = process.env.REVENUECAT_API_KEY;
const REQUESTED_PROJECT_ID = process.env.REVENUECAT_PROJECT_ID;

if (!SK || !SK.startsWith("sk_")) {
  console.error("REVENUECAT_API_KEY must be set to the project secret key (sk_...)");
  process.exit(1);
}
if (!REQUESTED_PROJECT_ID) {
  console.error("REVENUECAT_PROJECT_ID must be set. Find it in the RC dashboard URL: app.revenuecat.com/projects/<id>/...");
  process.exit(1);
}

const APP_STORE_APP_ID = process.env.REVENUECAT_APP_STORE_APP_ID;
const TEST_STORE_APP_ID = process.env.REVENUECAT_TEST_STORE_APP_ID;

const BASE = "https://api.revenuecat.com/v2";
const HEADERS = { Authorization: `Bearer ${SK}`, "Content-Type": "application/json" };

const sanitizeLog = (v) => String(v).replace(/[\r\n]/g, " ");

// Every id that lands in a URL path (from the environment or from an API response) goes through here:
// it must look like a RevenueCat id, and it is percent-encoded so it can only ever be one path segment.
function seg(id) {
  const v = String(id);
  if (!/^[A-Za-z0-9_$-]+$/.test(v)) throw new Error(`unexpected id in API path: ${sanitizeLog(v)}`);
  return encodeURIComponent(v);
}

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
    if (!res.ok) throw new Error(`GET ${path} → ${res.status}: ${JSON.stringify(d)}`);
    items = items.concat(d.items ?? []);
    cursor = d.next_page ? d.items[d.items.length - 1]?.id : "";
  } while (cursor);
  return items;
}

// --- project ---

// The project id used in every URL is the one RevenueCat returns for this key, never the raw env value:
// a typo or a key for another project stops here with the list of projects the key can see.
async function resolveProject(requestedId) {
  const projects = await listAll("/projects");
  const project = projects.find((p) => p.id === requestedId);
  if (!project) {
    const seen = projects.map((p) => `${sanitizeLog(p.id)} (${sanitizeLog(p.name)})`).join(", ") || "none";
    throw new Error(`REVENUECAT_PROJECT_ID "${sanitizeLog(requestedId)}" is not a project this key can see. Visible: ${seen}`);
  }
  return project;
}

// --- products (from config/credits.json) ---

const STORE_TYPES = { "non-consumable": "non_consumable", consumable: "consumable" };
const DISPLAY_NAMES = { first_recording: "First Recording", pack5: "Pack of 5" };

function priceMicros(price) {
  const n = Number.parseFloat(String(price).replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(n) || n <= 0) throw new Error(`config/credits.json: price "${price}" is not a positive amount`);
  return Math.round(n * 1_000_000);
}

const PRODUCT_DEFS = Object.entries(credits.products).map(([id, p]) => {
  const type = STORE_TYPES[p.storeType];
  if (!type) throw new Error(`config/credits.json: product "${id}" has unknown storeType "${p.storeType}"`);
  const name = DISPLAY_NAMES[id] ?? id;
  return {
    store_identifier: id,
    display_name: name,
    title: name,
    type,
    price_micros: priceMicros(p.price),
    oncePerAccount: p.oncePerAccount === true,
  };
});

async function ensureProduct(projectId, def, appId) {
  const { status, data } = await rc("POST", `/projects/${seg(projectId)}/products`, {
    store_identifier: def.store_identifier,
    app_id: appId,
    type: def.type,
    display_name: def.display_name,
    title: def.title,
  });
  if (status === 409) {
    // Already exists — look it up
    const products = await listAll(`/projects/${seg(projectId)}/products`);
    const existing = products.find((p) => p.store_identifier === def.store_identifier && p.app_id === appId);
    if (!existing) throw new Error(`Product ${def.store_identifier} reported conflict but not found`);
    console.log(`  product exists: ${def.store_identifier} → ${sanitizeLog(existing.id)}`);
    return existing;
  }
  console.log(`  created product: ${def.store_identifier} → ${sanitizeLog(data.id)}`);
  return data;
}

async function ensureTestPrice(projectId, productId, amountMicros) {
  const { status } = await rc("POST", `/projects/${seg(projectId)}/products/${seg(productId)}/test_store_prices`, {
    prices: [{ currency: "USD", amount_micros: amountMicros }],
  });
  if (status === 409) {
    console.log(`  test price already set for ${sanitizeLog(productId)}`);
  } else {
    console.log(`  set test price $${amountMicros / 1_000_000} for ${sanitizeLog(productId)}`);
  }
}

// --- entitlement ---
// One entitlement, for the once-per-account product only. A non-subscription entitlement never expires in
// RevenueCat, so one named for credits would stay active at a balance of 0; the balance lives in our ledger
// and is read from GET /api/credits, never from an entitlement.

const FIRST_RECORDING_ENTITLEMENT = { lookup_key: "has_first_recording", display_name: "Has First Recording" };

async function ensureEntitlement(projectId, def) {
  const { status, data } = await rc("POST", `/projects/${seg(projectId)}/entitlements`, {
    lookup_key: def.lookup_key,
    display_name: def.display_name,
  });
  if (status === 409) {
    const entitlements = await listAll(`/projects/${seg(projectId)}/entitlements`);
    const existing = entitlements.find((e) => e.lookup_key === def.lookup_key);
    if (!existing) throw new Error(`Entitlement ${def.lookup_key} conflict but not found`);
    console.log(`  entitlement exists: ${def.lookup_key} → ${sanitizeLog(existing.id)}`);
    return existing;
  }
  console.log(`  created entitlement: ${def.lookup_key} → ${sanitizeLog(data.id)}`);
  return data;
}

async function attachProductsToEntitlement(projectId, entitlementId, productIds) {
  await rc("POST", `/projects/${seg(projectId)}/entitlements/${seg(entitlementId)}/actions/attach_products`, {
    product_ids: productIds,
  });
  console.log(`  attached ${productIds.length} product(s) to entitlement ${sanitizeLog(entitlementId)}`);
}

// --- offering ---

async function ensureOffering(projectId) {
  const { status, data } = await rc("POST", `/projects/${seg(projectId)}/offerings`, {
    lookup_key: "default",
    display_name: "Default",
  });
  if (status === 409) {
    const offerings = await listAll(`/projects/${seg(projectId)}/offerings`);
    const existing = offerings.find((o) => o.lookup_key === "default");
    if (!existing) throw new Error("Default offering conflict but not found");
    console.log(`  offering exists: default → ${sanitizeLog(existing.id)}`);
    return existing;
  }
  console.log(`  created offering: default → ${sanitizeLog(data.id)}`);
  return data;
}

async function setOfferingCurrent(projectId, offeringId) {
  await rc("POST", `/projects/${seg(projectId)}/offerings/${seg(offeringId)}`, { is_current: true });
  console.log(`  set offering ${sanitizeLog(offeringId)} as current`);
}

async function ensurePackage(projectId, offeringId, def) {
  const { status, data } = await rc("POST", `/projects/${seg(projectId)}/offerings/${seg(offeringId)}/packages`, {
    lookup_key: def.lookup_key,
    display_name: def.display_name,
  });
  if (status === 409) {
    const pkgs = await listAll(`/projects/${seg(projectId)}/offerings/${seg(offeringId)}/packages`);
    const existing = pkgs.find((p) => p.lookup_key === def.lookup_key);
    if (!existing) throw new Error(`Package ${def.lookup_key} conflict but not found`);
    console.log(`  package exists: ${def.lookup_key} → ${sanitizeLog(existing.id)}`);
    return existing;
  }
  console.log(`  created package: ${def.lookup_key} → ${sanitizeLog(data.id)}`);
  return data;
}

async function attachProductToPackage(projectId, packageId, productId) {
  await rc("POST", `/projects/${seg(projectId)}/packages/${seg(packageId)}/actions/attach_products`, {
    products: [{ product_id: productId, eligibility_criteria: "all" }],
  });
  console.log(`  attached product ${sanitizeLog(productId)} to package ${sanitizeLog(packageId)}`);
}

// --- main ---

async function main() {
  if (!APP_STORE_APP_ID && !TEST_STORE_APP_ID) {
    console.warn("Neither REVENUECAT_APP_STORE_APP_ID nor REVENUECAT_TEST_STORE_APP_ID is set — no products will be created.");
    console.warn("Find app IDs with: GET https://api.revenuecat.com/v2/projects/<id>/apps");
    process.exit(1);
  }

  const project = await resolveProject(REQUESTED_PROJECT_ID);
  const projectId = project.id;
  console.log(`\nRC sync → project ${sanitizeLog(projectId)} (${sanitizeLog(project.name)})`);
  console.log(`  products from config/credits.json: ${PRODUCT_DEFS.map((d) => d.store_identifier).join(", ")}`);

  const productsById = {}; // store_identifier → { testStore?: product, appStore?: product }

  // --- App Store products ---
  if (APP_STORE_APP_ID) {
    console.log("\n[App Store products]");
    for (const def of PRODUCT_DEFS) {
      const product = await ensureProduct(projectId, def, APP_STORE_APP_ID);
      productsById[def.store_identifier] = { ...(productsById[def.store_identifier] ?? {}), appStore: product };
    }
  }

  // --- Test Store products + prices ---
  if (TEST_STORE_APP_ID) {
    console.log("\n[Test Store products]");
    for (const def of PRODUCT_DEFS) {
      const product = await ensureProduct(projectId, def, TEST_STORE_APP_ID);
      await ensureTestPrice(projectId, product.id, def.price_micros);
      productsById[def.store_identifier] = { ...(productsById[def.store_identifier] ?? {}), testStore: product };
    }
  }

  // --- Entitlement: the once-per-account product(s) only ---
  console.log("\n[Entitlement]");
  const firstRecordingEnt = await ensureEntitlement(projectId, FIRST_RECORDING_ENTITLEMENT);
  const onceProducts = PRODUCT_DEFS.filter((d) => d.oncePerAccount)
    .flatMap((d) => Object.values(productsById[d.store_identifier] ?? {}).map((p) => p.id))
    .filter(Boolean);
  if (onceProducts.length) await attachProductsToEntitlement(projectId, firstRecordingEnt.id, onceProducts);

  // --- Offering + one package per product ---
  console.log("\n[Offering + packages]");
  const offering = await ensureOffering(projectId);
  await setOfferingCurrent(projectId, offering.id);

  for (const def of PRODUCT_DEFS) {
    const pkg = await ensurePackage(projectId, offering.id, { lookup_key: def.store_identifier, display_name: def.display_name });
    const products = Object.values(productsById[def.store_identifier] ?? {}).map((p) => p.id).filter(Boolean);
    for (const productId of products) {
      await attachProductToPackage(projectId, pkg.id, productId);
    }
  }

  // --- Verify: fetch the offering as the app would ---
  console.log("\n[Verify via public key]");
  const publicKey = process.env.EXPO_PUBLIC_RC_IOS_KEY;
  if (publicKey) {
    const res = await fetch("https://api.revenuecat.com/v1/subscribers/rc_verify_sync/offerings", {
      headers: { Authorization: `Bearer ${publicKey}`, "X-Platform": "ios" },
    });
    const d = await res.json();
    if (!res.ok) {
      throw new Error(`offerings verify failed: ${res.status}: ${JSON.stringify(d)}`);
    }
    const pkgCount = d.offerings?.current?.packages?.length ?? 0;
    console.log(`  offerings fetch: ${res.status}, packages in default: ${sanitizeLog(pkgCount)}`);
    if (pkgCount < PRODUCT_DEFS.length) {
      throw new Error(`offerings verify: expected ${PRODUCT_DEFS.length} packages, got ${pkgCount}`);
    }
  } else {
    console.log("  EXPO_PUBLIC_RC_IOS_KEY not set — skipping public-key verify");
  }

  console.log("\n✓ RC sync complete\n");
}

main().catch((e) => { console.error(e); process.exit(1); });
