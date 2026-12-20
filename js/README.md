# license-worker-client for JavaScript

The License Worker client for **Node 18+, Electron, Deno and Bun**: activate a
key, check it at start-up, deactivate. It keeps the app open when the server
or the network fails, judging by a signed Ed25519 licence stored on the
device, and locks only when the server signs a revocation. No dependencies.
MIT.

```sh
npm install license-worker-client
```

It is the same client as the TypeScript one in License Worker's
documentation (`docs/clients/typescript`), packaged: the same code, checked
against the same test vectors and the same end-to-end run against a real
server.

## Quick start

```ts
import os from "node:os";
import { LicenseClient } from "license-worker-client";
import { fileStorage } from "license-worker-client/node";

const client = new LicenseClient({
  serverUrl: "https://license.example.com",
  // Both keys from your server's install/public-keys.json.
  publicKeys: { k1: "<active public key, base64>", k2: "<backup public key, base64>" },
  productIds: [900000001], // the products this app accepts
  instanceName: os.hostname(), // what you see beside the activation in the admin page
  storage: fileStorage("/path/to/licence.json"),
});

// At start-up: open at once from the stored licence, then ask the server.
let status = await client.checkOffline();
status = await client.check();
if (status.unlocked) openTheApp();

// From your licence window:
const r = await client.activate(keyTheUserTyped);
if (!r.ok) showError(r.error); // the server's message, ready to show

// "Deactivate this computer":
await client.deactivate();

// "Start a free trial", for a product with a trial: the server mails a key,
// which the user then enters like any key.
const t = await client.startTrial(emailTheUserTyped);
```

**Give both public keys.** With only the active one, every licence the server
signs after it moves to the backup key fails to verify: nothing locks, but
nothing new verifies either, and an expiring licence runs out.

## What it answers

`check()` and `checkOffline()` return a `Status`:

| `unlocked` | `state` | Means |
|---|---|---|
| `true` | `valid` | a licence for this app and this device, in date |
| `true` | `grace` | past its expiry date by less than `graceDays` (14 unless set) |
| `false` | `inactive` | not activated on this device, or the licence it holds does not verify |
| `false` | `revoked` | the server signed that this key is revoked (refunded, disabled); the stored licence is forgotten |

`offline` is `true` when the answer comes from the stored licence rather than
the server, `expiresAt` is a `Date`, or `null` for a licence that does not
expire, and `trial` is `true` for a trial the customer started from the app
("Trial: 9 days left", from `expiresAt`).

## The rules it follows

- **Only a signed revocation locks.** No answer, a timeout, a rate limit, a
  5xx, a refusal without a signed licence: the app stays as it was, judged by
  the licence it already holds.
- **The clock cannot be set back** past the latest time this device has seen.
- **Released from the admin page, or from the customer page:** the next
  `check()` takes a new activation quietly. The new seat is kept only with a
  licence for it that verifies; otherwise it is given back and the old
  licence still decides.
- **A key for another product** is refused at activation, and the seat it took
  is given back.

The full protocol is in [PROTOCOL.md](../PROTOCOL.md).

## Storage

The client keeps one small object between runs: the key, the activation's id,
the last signed licence and the latest time seen. You give it a `Storage`,
anything with `load()` and `save(value | null)`, either of which may be async.

- `fileStorage(path)` from `license-worker-client/node`: a JSON file, written
  whole and renamed into place, readable only by the user. A damaged file
  reads as "not activated".
- `memoryStorage()`: for tests.
- Your own, for the system keychain. In Electron, `safeStorage` encrypts with
  the operating system's key store:

```ts
import { app, safeStorage } from "electron";
import { readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import type { Storage, StoredLicence } from "license-worker-client";

const file = path.join(app.getPath("userData"), "licence.bin");
const keychainStorage: Storage = {
  async load() {
    try {
      return JSON.parse(safeStorage.decryptString(await readFile(file))) as StoredLicence;
    } catch {
      return null;
    }
  },
  async save(value) {
    if (value === null) return rm(file, { force: true });
    await writeFile(file, safeStorage.encryptString(JSON.stringify(value)));
  },
};
```

Whoever copies the stored licence to another computer gets nothing for long:
it names this device's activation, and fails there as soon as the server is
asked.

## Electron

Run the client in the **main process**, which has the network and the file
system, and give the window the answer over IPC:

```ts
// main.ts
import { app, ipcMain } from "electron";
import os from "node:os";
import { LicenseClient } from "license-worker-client";

const client = new LicenseClient({ serverUrl, publicKeys, productIds, instanceName: os.hostname(), storage: keychainStorage });

ipcMain.handle("licence:check", () => client.check());
ipcMain.handle("licence:activate", (_e, key: string) => client.activate(key));
ipcMain.handle("licence:deactivate", () => client.deactivate());
```

```ts
// preload.ts
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("licence", {
  check: () => ipcRenderer.invoke("licence:check"),
  activate: (key: string) => ipcRenderer.invoke("licence:activate", key),
  deactivate: () => ipcRenderer.invoke("licence:deactivate"),
});
```

The package is an ES module. Electron 28 and later load it in the main
process directly; a main process written in CommonJS loads it with
`await import("license-worker-client")`. `fetch` is built in from Electron 28
(Node 18); with an older one, pass `fetch` in the options.

Signatures are checked with WebCrypto's Ed25519 where the runtime has it, and
with Node's own `crypto` where it does not (older Electron and Node), so it
needs no library either way.

## Tauri

Use the Rust crate on the Rust side: see [the Tauri section](../README.md#tauri)
of this repository's README. It keeps the licence in the system keychain and
does not depend on the webview.

## Only the verifier

`verifyLicence` checks a signed licence with no network and no state, for an
app that does its own HTTP:

```ts
import { keyHash, verifyLicence } from "license-worker-client";

const r = await verifyLicence(token, {
  publicKeys,
  now: new Date(),
  highWaterMark: latestTimeSeen,
  expect: { keyHash: await keyHash(key), productIds: [900000001], instanceId },
});
if (r.ok && r.state !== "revoked") unlock();
else if (r.ok) lockAndForget(); // only a signed revocation locks
// !r.ok: not a reason to lock; keep the previous state
```

## Testing your app

Pass `fetch` to script the server and `now` to set the time; `memoryStorage()`
keeps the licence in memory. This package's own tests do exactly that
(`test/client.test.ts`, with a server in memory that signs real licences in
`test/server.ts`), and check the verifier against License Worker's 16 shared
test vectors, with and without WebCrypto's Ed25519.

```sh
npm test
```

## For maintainers

`src/verify.ts` and `src/licenseClient.ts` are copies of License Worker's
`docs/verify/typescript/verify.ts` and `docs/clients/typescript/licenseClient.ts`,
with one import path changed. Change them there, then run
`LICENSE_WORKER=<path> npm run sync`; `test/same.test.ts` fails while they
differ, and is skipped where License Worker is not on the machine.
