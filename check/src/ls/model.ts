/**
 * The shapes and rules the Lemon Squeezy code shares with the rest of the
 * server. Everything under src/ls imports only from src/ls, so the folder can
 * be copied as it is into the public compatibility check (license-worker-client,
 * check/), which runs before anyone buys. test/lsSelfContained.test.ts holds
 * the folder to that.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type KeyParse =
  | { ok: true; norm: string }
  | { ok: false; reason: "empty" | "too_long" | "invalid" };

/**
 * Licence keys are UUIDs, as Lemon Squeezy issued them. Pasted keys arrive
 * with stray whitespace and in either case; anything else is not a key and is
 * answered without touching the database or Lemon Squeezy.
 */
export function parseKey(raw: string | undefined): KeyParse {
  if (raw === undefined) return { ok: false, reason: "empty" };
  if (raw.length > 128) return { ok: false, reason: "too_long" };
  const norm = raw.replace(/\s+/g, "").toLowerCase();
  if (norm === "") return { ok: false, reason: "empty" };
  if (!UUID_RE.test(norm)) return { ok: false, reason: "invalid" };
  return { ok: true, norm };
}

export type LicenseStatus = "active" | "disabled" | "expired" | "refunded";

export interface UpstreamInstance {
  id: string;
  name: string;
  createdAt: string | null;
}

export interface UpstreamLicense {
  key: string;
  lsLicenseKeyId: number | null;
  status: LicenseStatus;
  /** null = unlimited */
  activationLimit: number | null;
  expiresAt: string | null;
  email: string | null;
  name: string | null;
  lsProductId: number;
  /** null when the source does not say (a license_key webhook). */
  lsVariantId: number | null;
  productName: string | null;
  variantName: string | null;
  orderId: string | null;
  orderItemId: string | null;
  customerId: string | null;
  createdAt: string | null;
  testMode: boolean;
  instances: UpstreamInstance[];
}

export interface CatalogEntry {
  lsProductId: number;
  lsVariantId: number;
  name: string;
  variantName: string | null;
  defaultActivationLimit: number | null;
}

export function mapLsStatus(status: unknown, disabled: unknown): LicenseStatus {
  // Lemon Squeezy documents a boolean and shows 0/1 in its examples.
  if (disabled === true || disabled === 1 || status === "disabled") return "disabled";
  if (status === "expired") return "expired";
  return "active"; // "inactive" at Lemon Squeezy only means "no activations yet"
}
