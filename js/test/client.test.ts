// The client against a server in memory: what PROTOCOL.md promises, step by step.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { LicenseClient } from "../src/index.ts";
import { memoryStorage } from "../src/node.ts";
import { FakeServer } from "./server.ts";

const DAY = 86_400_000;
const KEY = "38b1460a-5104-4067-a91d-77b872934d51";
let server: FakeServer;
let storage: ReturnType<typeof memoryStorage>;
let clock: number;
const client = (o: { productIds?: number[]; publicKeys?: Record<string, string> } = {}) =>
  new LicenseClient({
    serverUrl: "https://license.test/",
    publicKeys: o.publicKeys ?? { [server.keys.kid]: server.keys.publicKey },
    productIds: o.productIds ?? [7],
    instanceName: "test machine",
    storage,
    fetch: server.fetch as typeof fetch,
    now: () => new Date(clock),
  });

beforeEach(() => {
  server = new FakeServer();
  server.licences.set(KEY, { product: 7, status: "active", exp: null });
  storage = memoryStorage();
  clock = Date.parse("2026-12-01T12:00:00Z");
  server.now = () => Math.floor(clock / 1000);
});

test("activates, keeps the licence, and opens", async () => {
  const r = await client().activate(`  ${KEY}\n`);
  assert.deepEqual(r, { ok: true, status: { unlocked: true, state: "valid", offline: false, expiresAt: null, trial: false } });
  assert.equal(storage.value?.key, KEY);
  assert.equal(storage.value?.instanceId, "inst-1");
  assert.deepEqual(await client().check(), { unlocked: true, state: "valid", offline: false, expiresAt: null, trial: false });
});

test("an unknown key gets the server's message, and nothing is stored", async () => {
  assert.deepEqual(await client().activate("00000000-0000-0000-0000-000000000000"), { ok: false, error: "license_key not found." });
  assert.equal(storage.value, null);
});

test("a key for another product is refused, and its seat given back", async () => {
  const r = await client({ productIds: [8] }).activate(KEY);
  assert.deepEqual(r, { ok: false, error: "This key is not for this app." });
  assert.equal(server.instances.size, 0);
  assert.equal(storage.value, null);
});

test("a server signing with a key the app does not embed is refused", async () => {
  const r = await client({ publicKeys: { k1: Buffer.alloc(32, 1).toString("base64") } }).activate(KEY);
  assert.equal(r.ok, false);
  assert.equal(server.instances.size, 0);
});

test("offline, a 5xx or an unsigned refusal: still open, from the licence it holds", async () => {
  await client().activate(KEY);
  server.online = false;
  assert.deepEqual(await client().check(), { unlocked: true, state: "valid", offline: true, expiresAt: null, trial: false });
  server.online = true;
  const broken = (async () => new Response("oops", { status: 503 })) as typeof fetch;
  const c = new LicenseClient({ serverUrl: "https://license.test", publicKeys: { k1: server.keys.publicKey }, productIds: [7], instanceName: "x", storage, fetch: broken, now: () => new Date(clock) });
  assert.equal((await c.check()).unlocked, true);
  const unsigned = (async () => new Response(JSON.stringify({ valid: false, error: "nope" }), { status: 400 })) as typeof fetch;
  const c2 = new LicenseClient({ serverUrl: "https://license.test", publicKeys: { k1: server.keys.publicKey }, productIds: [7], instanceName: "x", storage, fetch: unsigned, now: () => new Date(clock) });
  assert.equal((await c2.check()).unlocked, true);
  assert.notEqual(storage.value, null);
});

test("a signed revocation locks, and the licence is forgotten", async () => {
  await client().activate(KEY);
  server.licences.get(KEY)!.status = "disabled";
  server.online = false;
  assert.equal((await client().check()).unlocked, true, "offline, nothing signed said otherwise");
  server.online = true;
  assert.deepEqual(await client().check(), { unlocked: false, state: "revoked", reason: "disabled" });
  assert.equal(storage.value, null);
});

test("its activation released on the server: re-activated quietly, still open", async () => {
  await client().activate(KEY);
  server.instances.clear();
  assert.deepEqual(await client().check(), { unlocked: true, state: "valid", offline: false, expiresAt: null, trial: false });
  assert.equal(storage.value?.instanceId, "inst-2");
});

test("re-activated, but the new seat comes without a licence: the seat is given back, the old licence still opens", async () => {
  await client().activate(KEY);
  const held = storage.value!.token;
  server.instances.clear();
  server.activateWithoutToken = true;
  assert.deepEqual(await client().check(), { unlocked: true, state: "valid", offline: true, expiresAt: null, trial: false });
  assert.equal(storage.value?.instanceId, "inst-1");
  assert.equal(storage.value?.token, held);
  assert.equal(server.instances.size, 0, "the new seat was not given back");
  assert.deepEqual(server.calls.slice(-3), ["validate", "activate", "deactivate"]);
});

test("an expiring licence: grace for 14 days, then locked; setting the clock back does not help", async () => {
  server.licences.get(KEY)!.exp = Math.floor(clock / 1000) + 86400;
  await client().activate(KEY);
  server.online = false;
  clock += 3 * DAY;
  assert.equal((await client().check()).state, "grace");
  clock += 13 * DAY;
  assert.equal((await client().check()).unlocked, false);
  clock -= 16 * DAY;
  assert.equal((await client().check()).unlocked, false, "the clock went back");
});

test("checkOffline judges the stored licence without asking the server", async () => {
  await client().activate(KEY);
  const before = server.calls.length;
  assert.deepEqual(await client().checkOffline(), { unlocked: true, state: "valid", offline: true, expiresAt: null, trial: false });
  assert.equal(server.calls.length, before);
  storage.value = null;
  assert.deepEqual(await client().checkOffline(), { unlocked: false, state: "inactive" });
});

test("deactivate frees the seat and forgets; offline it keeps the licence", async () => {
  await client().activate(KEY);
  server.online = false;
  assert.equal((await client().deactivate()).ok, false);
  assert.notEqual(storage.value, null);
  server.online = true;
  assert.deepEqual(await client().deactivate(), { ok: true });
  assert.equal(server.instances.size, 0);
  assert.equal(storage.value, null);
  assert.deepEqual(await client().check(), { unlocked: false, state: "inactive" });
});

test("a trial: the signed licence says so, and startTrial asks the server to mail a key", async () => {
  server.licences.get(KEY)!.trial = true;
  const r = await client().activate(KEY);
  assert.equal(r.ok && r.status.unlocked && r.status.trial, true);
  assert.deepEqual(await client().startTrial(" ann@example.com "), { ok: true, message: "Check your email: the trial key is on its way." });
  assert.deepEqual(server.trials, [{ email: "ann@example.com", product_id: "7" }]);
  assert.deepEqual(await client().startTrial("ann@example.com", 99), { ok: false, error: "This product has no trial." });
  server.online = false;
  assert.equal((await client().startTrial("ann@example.com")).ok, false);
});

// A new activation replaces the licence this device holds: the old seat is given back, after the new one is kept.
const deactivations = () => server.requests.filter((r) => r.action === "deactivate").map((r) => [r.fields.license_key, r.fields.instance_id]);

test("re-activating the same key gives the old seat back", async () => {
  await client().activate(KEY);
  server.requests = [];
  assert.equal((await client().activate(KEY)).ok, true);
  assert.deepEqual(server.requests.map((r) => r.action), ["activate", "deactivate"]);
  assert.deepEqual(deactivations(), [[KEY, "inst-1"]]);
  assert.equal(storage.value?.instanceId, "inst-2");
  assert.deepEqual([...server.instances.keys()], ["inst-2"]);
});

test("activating another key gives the old key's seat back", async () => {
  const OTHER = "11111111-2222-4333-8444-555555555555";
  server.licences.set(OTHER, { product: 7, status: "active", exp: null });
  await client().activate(OTHER);
  server.requests = [];
  assert.equal((await client().activate(KEY)).ok, true);
  assert.deepEqual(deactivations(), [[OTHER, "inst-1"]]);
  assert.equal(storage.value?.key, KEY);
  assert.deepEqual([...server.instances.keys()], ["inst-2"]);
});

test("the same instance returned is not deactivated", async () => {
  await client().activate(KEY);
  server.reuseInstance = "inst-1";
  server.requests = [];
  assert.equal((await client().activate(KEY)).ok, true);
  assert.deepEqual(server.requests.map((r) => r.action), ["activate"]);
  assert.equal(storage.value?.instanceId, "inst-1");
});

test("a failed release of the old seat does not fail the activation", async () => {
  await client().activate(KEY);
  server.failDeactivate = true;
  server.requests = [];
  assert.equal((await client().activate(KEY)).ok, true);
  assert.deepEqual(server.requests.map((r) => r.action), ["activate", "deactivate"]);
  assert.equal(storage.value?.instanceId, "inst-2");
});

test("a refused re-activation keeps the old licence and its seat", async () => {
  await client().activate(KEY);
  const before = structuredClone(storage.value);
  server.licences.get(KEY)!.status = "disabled";
  server.requests = [];
  assert.equal((await client().activate(KEY)).ok, false);
  assert.deepEqual(server.requests.map((r) => r.action), ["activate"]);
  assert.deepEqual(storage.value, before);
  assert.ok(server.instances.has("inst-1"));
});
