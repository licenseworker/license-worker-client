import assert from "node:assert/strict";
import { test } from "node:test";
import { handle, READ_ENDPOINTS, UPSTREAM, type ProxyDeps } from "../worker/proxy.ts";

const KEY = "Bearer " + "a".repeat(40);
const sent: { url: string; init: RequestInit }[] = [];
const deps = (over: Partial<ProxyDeps> = {}): ProxyDeps => ({
  page: "<!doctype html><p>page</p>",
  fetch: async (url, init) => {
    sent.push({ url: String(url), init: init ?? {} });
    return new Response('{"data":[]}', { status: 200, headers: { "Content-Type": "application/vnd.api+json" } });
  },
  ...over,
});
const req = (path: string, init: RequestInit = {}) => new Request(`https://licenseworker.com${path}`, init);

test("serves the page at /check, with a strict content policy", async () => {
  const res = await handle(req("/check"), deps());
  assert.equal(res.status, 200);
  assert.match(res.headers.get("Content-Type") ?? "", /text\/html/);
  assert.match(res.headers.get("Content-Security-Policy") ?? "", /connect-src 'self'/);
  assert.equal(await res.text(), "<!doctype html><p>page</p>");
});

test("passes a read on, with only the key and Accept", async () => {
  sent.length = 0;
  const res = await handle(
    req("/check/api/v1/license-keys?page%5Bsize%5D=100&page%5Bnumber%5D=2&filter%5Bstore_id%5D=7", {
      headers: { Authorization: KEY, Cookie: "session=1", "X-Other": "x" },
    }),
    deps(),
  );
  assert.equal(res.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.url, `${UPSTREAM}/license-keys?page%5Bsize%5D=100&page%5Bnumber%5D=2&filter%5Bstore_id%5D=7`);
  assert.equal(sent[0]?.init.method, "GET");
  assert.deepEqual(sent[0]?.init.headers, { Authorization: KEY, Accept: "application/vnd.api+json" });
  assert.equal(res.headers.get("Cache-Control"), "no-store");
});

test("passes on every read endpoint the check needs", async () => {
  for (const e of READ_ENDPOINTS) {
    const res = await handle(req(`/check/api/v1/${e}`, { headers: { Authorization: KEY } }), deps());
    assert.equal(res.status, 200, e);
  }
});

test("refuses everything else, and never calls Lemon Squeezy for it", async () => {
  sent.length = 0;
  const cases: [string, RequestInit, number][] = [
    ["/check/api/v1/customers", { headers: { Authorization: KEY } }, 403],
    ["/check/api/v1/orders/1/refund", { headers: { Authorization: KEY } }, 403],
    ["/check/api/v1/discounts", { headers: { Authorization: KEY } }, 403],
    ["/check/api/v1/license-keys", { method: "POST", headers: { Authorization: KEY } }, 405],
    ["/check/api/v1/license-keys", { method: "PATCH", headers: { Authorization: KEY } }, 405],
    ["/check/api/v1/license-keys", { method: "DELETE", headers: { Authorization: KEY } }, 405],
    ["/check/api/v1/license-keys?include=customer", { headers: { Authorization: KEY } }, 400],
    ["/check/api/v1/license-keys", {}, 401],
    ["/check/api/v1/license-keys", { headers: { Authorization: "Bearer short" } }, 401],
    ["/check/api/v1/../v1/customers", { headers: { Authorization: KEY } }, 403],
    ["/check/api/v1/license-keys%2F..%2Fcustomers", { headers: { Authorization: KEY } }, 403],
    ["/elsewhere", {}, 404],
    ["/check", { method: "POST" }, 405],
  ];
  for (const [path, init, status] of cases) {
    const res = await handle(req(path, init), deps());
    assert.equal(res.status, status, `${init.method ?? "GET"} ${path}`);
  }
  assert.equal(sent.length, 0);
});

test("every other path of the domain goes to the check page, when told to", async () => {
  const to = "https://licenseworker.com/check";
  for (const path of ["/", "/pricing", "/checkout", "/check-me"]) {
    const res = await handle(req(path), deps({ elsewhere: to }));
    assert.equal(res.status, 302, path);
    assert.equal(res.headers.get("Location"), to);
  }
  const www = await handle(new Request("https://www.licenseworker.com/"), deps({ elsewhere: to }));
  assert.equal(www.headers.get("Location"), to);
  // The page, its API and an unknown path under /check are not redirected.
  assert.equal((await handle(req("/check"), deps({ elsewhere: to }))).status, 200);
  assert.equal((await handle(req("/check/nothing"), deps({ elsewhere: to }))).status, 404);
  assert.equal((await handle(req("/check/api/v1/stores", { headers: { Authorization: KEY } }), deps({ elsewhere: to }))).status, 200);
});

test("a rate limit answers 429 before Lemon Squeezy is called", async () => {
  sent.length = 0;
  const res = await handle(req("/check/api/v1/stores", { headers: { Authorization: KEY } }), deps({ allow: async () => false }));
  assert.equal(res.status, 429);
  assert.equal(sent.length, 0);
});

test("Lemon Squeezy's status and Retry-After come back", async () => {
  const res = await handle(
    req("/check/api/v1/orders", { headers: { Authorization: KEY } }),
    deps({ fetch: async () => new Response("{}", { status: 429, headers: { "Retry-After": "7" } }) }),
  );
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("Retry-After"), "7");
});
