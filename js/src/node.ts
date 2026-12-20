/**
 * A storage in a file, for Node and Electron's main process:
 *
 *   import { fileStorage } from "license-worker-client/node";
 *   storage: fileStorage(path.join(app.getPath("userData"), "licence.json"))
 *
 * The file is written whole and then renamed into place, readable only by the
 * user (0600). It holds the key and the signed licence: anyone who can read it
 * can copy the licence to another computer, where it fails the instance check
 * once the server is asked. For more, wrap a storage of your own around
 * Electron's safeStorage or the system keychain (see the README).
 */
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Storage, StoredLicence } from "./licenseClient.ts";

export function fileStorage(path: string): Storage {
  return {
    async load() {
      let text: string;
      try {
        text = await readFile(path, "utf8");
      } catch {
        return null;
      }
      try {
        const v = JSON.parse(text) as Partial<StoredLicence>;
        if (typeof v.key === "string" && typeof v.instanceId === "string" && typeof v.token === "string" && typeof v.highWater === "number") return v as StoredLicence;
      } catch {}
      return null; // A damaged file reads as "not activated": the user activates again.
    },
    async save(value) {
      if (value === null) return rm(path, { force: true });
      await mkdir(dirname(path), { recursive: true });
      const tmp = `${path}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
      await rename(tmp, path);
    },
  };
}

/** A storage in memory, for tests and for apps that ask for the key every run. */
export function memoryStorage(initial: StoredLicence | null = null): Storage & { value: StoredLicence | null } {
  const s = {
    value: initial,
    load: () => s.value,
    save: (v: StoredLicence | null) => {
      s.value = v;
    },
  };
  return s;
}
