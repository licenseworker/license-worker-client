// The whole check, as the page runs it: through the proxy, against a fake
// Lemon Squeezy that serves a small store page by page.
import assert from "node:assert/strict";
import { test } from "node:test";
import { listStores, runCheck, viaProxy } from "../src/run.ts";
import { handle } from "../worker/proxy.ts";

const STORE = 42;
const KEY = "k".repeat(40);
const uuid = (n: number) => `${String(n).padStart(8, "0")}-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;

function store() {
  const keys = [];
  const instances = [];
  const items = [];
  const orders = [];
  for (let i = 1; i <= 7; i++) {
    keys.push({ type: "license-keys", id: String(i), attributes: { store_id: STORE, key: i === 7 ? "bad" : uuid(i), product_id: 10, order_id: 100 + i, order_item_id: 200 + i, status: "active", disabled: false, activation_limit: 3, test_mode: i === 6, user_email: `c${i}@example.com`, created_at: "2025-01-01T00:00:00Z" } });
    items.push({ type: "order-items", id: String(200 + i), attributes: { order_id: 100 + i, product_id: 10, variant_id: 20 } });
    orders.push({ type: "orders", id: String(100 + i), attributes: { store_id: STORE, status: i === 3 ? "refunded" : "paid", refunded: i === 3 } });
    instances.push({ type: "license-key-instances", id: String(i), attributes: { license_key_id: i, identifier: uuid(1000 + i), name: "Mac" } });
  }
  return {
    stores: [{ type: "stores", id: String(STORE), attributes: { name: "Test store", domain: "test.example.com" } }],
    "license-keys": keys,
    "license-key-instances": instances,
    "order-items": items,
    orders,
    products: [{ type: "products", id: "10", attributes: { store_id: STORE, name: "App" } }],
    variants: [{ type: "variants", id: "20", attributes: { product_id: 10, name: "Default", has_license_keys: true, license_activation_limit: 3 } }],
  } as Record<string, unknown[]>;
}

const called: string[] = [];
function fakeLemonSqueezy(data: Record<string, unknown[]>): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    called.push(url.pathname);
    if ((init?.headers as Record<string, string>).Authorization !== `Bearer ${KEY}`) return new Response("{}", { status: 401 });
    const endpoint = url.pathname.replace("/v1/", "");
    const rows = data[endpoint] ?? [];
    const size = 3;
    const page = Number(url.searchParams.get("page[number]") ?? 1);
    const slice = rows.slice((page - 1) * size, page * size);
    const last = Math.max(1, Math.ceil(rows.length / size));
    const next = page < last ? `https://api.lemonsqueezy.com/v1/${endpoint}?page%5Bnumber%5D=${page + 1}&page%5Bsize%5D=${size}` : null;
    return new Response(JSON.stringify({ data: slice, meta: { page: { currentPage: page, lastPage: last, total: rows.length } }, links: { next } }), { status: 200 });
  };
}

function throughProxy(upstream: typeof fetch): typeof fetch {
  const server: typeof fetch = (input, init) => handle(new Request(String(input), init), { page: "", fetch: upstream });
  return viaProxy("https://licenseworker.com/check/api/v1", server);
}

test("finds the store and checks it through the proxy, without reading customers", async () => {
  called.length = 0;
  const f = throughProxy(fakeLemonSqueezy(store()));
  const stores = await listStores(KEY, f);
  assert.deepEqual(stores, [{ id: STORE, name: "Test store", domain: "test.example.com" }]);
  const report = await runCheck({ apiKey: KEY, storeId: STORE, fetch: f });
  assert.equal(report.keys.total, 7);
  assert.equal(report.keys.testMode, 1);
  assert.equal(report.keys.carriedTotal, 5);
  assert.equal(report.keys.carried.refunded, 1);
  assert.deepEqual(report.blocked, [{ id: "7", reason: "invalid_key" }]);
  assert.equal(report.activations.carried, 5);
  assert.equal(report.allCarried, false);
  assert.ok(!called.some((p) => p.includes("customers")), "customers were read");
});

test("a refused key says so in words", async () => {
  const f = throughProxy(fakeLemonSqueezy(store()));
  await assert.rejects(listStores("x".repeat(40), f), /refused the API key/);
  await assert.rejects(runCheck({ apiKey: "x".repeat(40), storeId: STORE, fetch: f }), /refused the API key/);
});
