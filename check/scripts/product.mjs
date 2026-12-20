// Where License Worker's source is, when it is on this machine: LICENSE_WORKER,
// or a sibling folder named license-worker. Null when it is not.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

export function productDir() {
  const candidates = [process.env.LICENSE_WORKER, resolve(import.meta.dirname, "../../../license-worker")].filter(Boolean);
  return candidates.find((d) => existsSync(join(d, "src", "ls", "check.ts"))) ?? null;
}
