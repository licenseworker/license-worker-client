import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileStorage } from "../src/node.ts";

const value = { key: "k", instanceId: "i", token: "v1.a.b", highWater: 1 };

test("a file storage keeps the licence for the user alone, and forgets it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "lw-js-"));
  const path = join(dir, "nested", "licence.json");
  const s = fileStorage(path);
  assert.equal(await s.load(), null);
  await s.save(value);
  assert.deepEqual(await s.load(), value);
  if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(join(dir, "nested")), ["licence.json"], "a temporary file was left behind");
  await s.save(null);
  assert.equal(await s.load(), null);
  await s.save(null);
});

test("a damaged file reads as not activated", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "lw-js-")), "licence.json");
  for (const text of ["{", "null", '{"key":"k"}']) {
    writeFileSync(path, text);
    assert.equal(await fileStorage(path).load(), null);
  }
});
