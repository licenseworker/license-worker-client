// License Worker's TypeScript client is written and tested in License Worker
// (docs/clients/typescript, docs/verify/typescript). This package carries a
// copy; these are the files and the one change the copy makes.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

/** Where License Worker's source is, when it is on this machine: LICENSE_WORKER, or a sibling folder named license-worker. Null when it is not. */
export function productDir() {
  const candidates = [process.env.LICENSE_WORKER, resolve(import.meta.dirname, "../../../license-worker")].filter(Boolean);
  return candidates.find((d) => existsSync(join(d, "docs", "clients", "typescript", "licenseClient.ts"))) ?? null;
}

/** Each copied file: where it comes from in License Worker, where it goes here, and how its text changes. */
export const COPIES = [
  { from: "docs/verify/typescript/verify.ts", to: "src/verify.ts", change: (s) => s },
  {
    from: "docs/clients/typescript/licenseClient.ts",
    to: "src/licenseClient.ts",
    change: (s) => s.replace('from "../../verify/typescript/verify.ts"', 'from "./verify.ts"'),
  },
];
