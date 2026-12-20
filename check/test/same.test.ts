// src/ls is License Worker's own code, copied as it is. When License Worker
// is on this machine, the copy must match it byte for byte; run `npm run sync`
// to bring it back in line. Skipped where License Worker is not present.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { productDir } from "../scripts/product.mjs";

const product = productDir();

test("src/ls is the same as License Worker's", { skip: product ? false : "License Worker is not on this machine" }, () => {
  const ours = join(import.meta.dirname, "..", "src", "ls");
  const theirs = join(product as string, "src", "ls");
  const list = (d: string) => readdirSync(d).filter((f) => f.endsWith(".ts")).sort();
  assert.deepEqual(list(ours), list(theirs), "the files differ: run npm run sync");
  for (const f of list(theirs)) {
    assert.equal(readFileSync(join(ours, f), "utf8"), readFileSync(join(theirs, f), "utf8"), `src/ls/${f} differs: run npm run sync`);
  }
});
