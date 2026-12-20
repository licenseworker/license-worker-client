/**
 * License Worker's client for Node 18+, Electron, Deno and Bun.
 *
 *   import { LicenseClient } from "license-worker-client";
 *   import { fileStorage } from "license-worker-client/node";
 *
 * The rules it follows are in PROTOCOL.md: only a SIGNED revocation locks.
 */
export { LicenseClient, type ActivateResult, type ClientOptions, type Status, type Storage, type StoredLicence } from "./licenseClient.ts";
export { keyHash, verifyLicence, type Failure, type Options as VerifyOptions, type Payload, type Result } from "./verify.ts";
