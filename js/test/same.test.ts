// src/verify.ts and src/licenseClient.ts are License Worker's own client,
// copied with one import path changed. When License Worker is on this
// machine the copy must match it; run `npm run sync` to bring it back in line.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { COPIES, productDir } from "../scripts/product.mjs";

const product = productDir();

test("the client is the same as License Worker's", { skip: product ? false : "License Worker is not on this machine" }, () => {
  for (const c of COPIES) {
    const want = c.change(readFileSync(join(product as string, c.from), "utf8"));
    assert.equal(readFileSync(join(import.meta.dirname, "..", c.to), "utf8"), want, `${c.to} differs from ${c.from}: run npm run sync`);
  }
});
