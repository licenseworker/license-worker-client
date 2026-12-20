// Copies src/ls from License Worker, where it is written and tested, into
// this package. Run after License Worker's src/ls changes; test/same.test.ts
// fails until it is run.
//
//   LICENSE_WORKER=<path to license-worker> npm run sync
import { copyFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { productDir } from "./product.mjs";

const from = productDir();
if (!from) {
  console.error("License Worker not found: set LICENSE_WORKER to its folder");
  process.exit(1);
}
const src = join(from, "src", "ls");
for (const f of readdirSync(src).filter((f) => f.endsWith(".ts"))) {
  copyFileSync(join(src, f), join(import.meta.dirname, "..", "src", "ls", f));
  console.log(`copied src/ls/${f}`);
}
