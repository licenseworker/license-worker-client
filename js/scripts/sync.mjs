// Copies License Worker's TypeScript client into src/. Run after it changes;
// test/same.test.ts fails until it is run.
//
//   LICENSE_WORKER=<path to license-worker> npm run sync
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COPIES, productDir } from "./product.mjs";

const from = productDir();
if (!from) {
  console.error("License Worker not found: set LICENSE_WORKER to its folder");
  process.exit(1);
}
for (const c of COPIES) {
  writeFileSync(join(import.meta.dirname, "..", c.to), c.change(readFileSync(join(from, c.from), "utf8")));
  console.log(`copied ${c.from} -> ${c.to}`);
}
