// The shared test vectors (tests/vectors, the same file every client of this repository is checked against).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { keyHash, verifyLicence } from "../src/verify.ts";

const v = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "tests", "vectors", "license-token-v1.json"), "utf8"));
const publicKeys = Object.fromEntries(v.trusted_kids.map((kid: string) => [kid, v.keys[kid].public_key_b64]));

async function runAll() {
  assert.equal(await keyHash(v.license_key), v.key_hash);
  for (const c of v.cases) {
    const x = c.verify;
    const r = await verifyLicence(c.token, {
      publicKeys,
      now: new Date(x.now),
      expect: { keyHash: x.expect.key_hash, variantIds: x.expect.variant_ids, instanceId: x.expect.instance_id },
      graceSeconds: x.grace_seconds,
      highWaterMark: x.high_water_mark ? new Date(x.high_water_mark) : undefined,
    });
    const want = c.expected;
    if (r.ok) assert.ok(want.ok && r.state === want.state, `${c.name}: got ${r.state}`);
    else assert.ok(!want.ok && [want.reason, ...(want.also_acceptable ?? [])].includes(r.reason), `${c.name}: got ${r.reason}`);
  }
}

test("every vector, with WebCrypto's Ed25519", runAll);

test("every vector, where WebCrypto has no Ed25519 (an older Electron or Node)", async (t) => {
  const subtle = crypto.subtle as any;
  const orig = subtle.importKey;
  let refused = 0;
  t.mock.method(subtle, "importKey", function (this: unknown, format: any, key: any, alg: any, ...rest: any[]) {
    if (alg?.name === "Ed25519") return (refused++, Promise.reject(new DOMException("Unrecognized name.", "NotSupportedError")));
    return orig.call(this, format, key, alg, ...rest);
  });
  await runAll();
  assert.ok(refused > 0, "the fallback was not reached");
});
