/**
 * A complete verifier for License Worker's signed licence, in TypeScript,
 * with no dependency: WebCrypto's Ed25519 (Node 22+, Deno, Bun, Electron,
 * current browsers), and Node's own crypto where WebCrypto has no Ed25519.
 * Copy this file into your app, or use the npm package license-worker-client.
 *
 *   const r = await verifyLicence(token, { publicKeys, now: new Date(), expect: { keyHash, variantIds: [5100105], instanceId } });
 *   if (r.ok && r.state !== "revoked") unlock();
 *
 * The rules are in docs/signed-licence.md. Only a token that verifies with
 * state "revoked" should ever lock an app; any failure leaves it as it was.
 */
export interface Payload {
  v: number;
  kid: string;
  typ: "license" | "revoked";
  key_hash: string;
  store_id: number;
  product_id: number;
  variant_id: number;
  instance_id: string | null;
  iat: number;
  exp: number | null;
  reason?: string;
  /** true on a trial the customer started from the app. */
  trial?: boolean;
}

export type Failure = "malformed" | "unsupported_version" | "unknown_kid" | "bad_signature" | "wrong_key" | "wrong_product" | "wrong_instance" | "expired";
export type Result = { ok: true; state: "valid" | "grace" | "revoked"; payload: Payload } | { ok: false; reason: Failure };

export interface Options {
  /** kid -> raw 32-byte Ed25519 public key, base64. Embed both keys of your server. */
  publicKeys: Record<string, string>;
  now: Date;
  expect?: { keyHash?: string; productIds?: number[]; variantIds?: number[]; instanceId?: string };
  /** How long past `exp` the licence still opens the app. Default 14 days. */
  graceSeconds?: number;
  /** The latest time this device has ever seen; setting the clock back cannot go below it. */
  highWaterMark?: Date;
}

const b64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (s: string): Uint8Array<ArrayBuffer> => {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("not base64url");
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  return b64(t + "=".repeat((4 - (t.length % 4)) % 4));
};

/** sha256 hex of the key with all whitespace removed, lowercased: what `key_hash` must equal. */
export async function keyHash(licenceKey: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(licenceKey.replace(/\s+/g, "").toLowerCase()));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function isPayload(x: unknown): x is Payload {
  const p = x as Record<string, unknown>;
  return (
    !!p && typeof p === "object" && typeof p.v === "number" && typeof p.kid === "string" && (p.typ === "license" || p.typ === "revoked") &&
    typeof p.key_hash === "string" && typeof p.store_id === "number" && typeof p.product_id === "number" && typeof p.variant_id === "number" &&
    (p.instance_id === null || typeof p.instance_id === "string") && typeof p.iat === "number" && (p.exp === null || typeof p.exp === "number")
  );
}

/**
 * Ed25519 with WebCrypto; where it has no Ed25519 (an older Electron or
 * Node), with Node's own crypto. A signature that does not verify is false
 * either way: the second way is tried only when the first cannot run.
 */
async function ed25519Verify(publicKey: Uint8Array<ArrayBuffer>, sig: Uint8Array<ArrayBuffer>, message: Uint8Array): Promise<boolean> {
  const data = new Uint8Array(message);
  let key: CryptoKey | null = null;
  try {
    key = await crypto.subtle.importKey("raw", publicKey, { name: "Ed25519" }, false, ["verify"]);
  } catch {
    key = null;
  }
  if (key) return crypto.subtle.verify({ name: "Ed25519" }, key, sig, data);
  if (publicKey.length !== 32) return false;
  // Named through a variable, so a bundler for the browser does not try to include it.
  const nodeCrypto = "node:crypto";
  const nc = (await import(/* @vite-ignore */ /* webpackIgnore: true */ nodeCrypto)) as typeof import("node:crypto");
  const x = btoa(String.fromCharCode(...publicKey)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return nc.verify(null, data, nc.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" }), sig);
}

export async function verifyLicence(token: string, o: Options): Promise<Result> {
  const parts = token.split(".");
  if (parts.length !== 3) return { ok: false, reason: "malformed" };
  const [prefix, body, sigPart] = parts as [string, string, string];
  if (prefix !== "v1") return { ok: false, reason: "unsupported_version" };
  let payload: Payload;
  let sig: Uint8Array<ArrayBuffer>;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(b64url(body)));
    if (!isPayload(parsed)) return { ok: false, reason: "malformed" };
    payload = parsed;
    sig = b64url(sigPart);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (payload.v !== 1) return { ok: false, reason: "unsupported_version" };
  if (sig.length !== 64) return { ok: false, reason: "bad_signature" };
  // `kid` only chooses which embedded key to try; nothing else is trusted yet.
  if (!Object.hasOwn(o.publicKeys, payload.kid)) return { ok: false, reason: "unknown_kid" };
  let good = false;
  try {
    good = await ed25519Verify(b64(o.publicKeys[payload.kid] as string), sig, new TextEncoder().encode(`${prefix}.${body}`));
  } catch {
    good = false;
  }
  if (!good) return { ok: false, reason: "bad_signature" };

  const e = o.expect ?? {};
  if (e.keyHash !== undefined && e.keyHash !== payload.key_hash) return { ok: false, reason: "wrong_key" };
  if (e.productIds && !e.productIds.includes(payload.product_id)) return { ok: false, reason: "wrong_product" };
  if (e.variantIds && !e.variantIds.includes(payload.variant_id)) return { ok: false, reason: "wrong_product" };
  if (payload.typ === "revoked") return { ok: true, state: "revoked", payload };
  if (e.instanceId !== undefined && e.instanceId !== payload.instance_id) return { ok: false, reason: "wrong_instance" };
  if (payload.exp === null) return { ok: true, state: "valid", payload };
  let now = Math.floor(o.now.getTime() / 1000);
  if (o.highWaterMark) now = Math.max(now, Math.floor(o.highWaterMark.getTime() / 1000));
  if (now <= payload.exp) return { ok: true, state: "valid", payload };
  if (now <= payload.exp + (o.graceSeconds ?? 14 * 24 * 3600)) return { ok: true, state: "grace", payload };
  return { ok: false, reason: "expired" };
}
