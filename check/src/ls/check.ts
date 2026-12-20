/**
 * What a migration would carry, read from a snapshot before anything is
 * imported. It answers the question someone leaving Lemon Squeezy asks
 * first: will every key and every activation come across, with the same ids?
 *
 * It decides as the import decides, from the same code: `buildRecords` and
 * `buildCatalog` make the records, and each rule below is the import's own
 * (src/importer.ts, importChunk), named where it comes from. When the import
 * changes, this file changes with it; test/lsCheck.test.ts imports a store
 * and compares.
 *
 * The report holds counts and Lemon Squeezy's own row ids, never a key or an
 * email, so it can be sent to support as it is.
 */
import { parseKey, type LicenseStatus } from "./model.ts";
import type { Endpoint, Snapshot } from "./api.ts";
import { buildCatalog, buildRecords } from "./records.ts";

/** What the check reads from the store: everything the import reads but the customers. */
export const CHECK_ENDPOINTS: readonly Endpoint[] = ["license-keys", "license-key-instances", "order-items", "orders", "products", "variants"];

/** Why a key does not come across. The first three are the import's own reasons. */
export type Blocker = "invalid_key" | "unknown_variant" | "no_key_or_product" | "duplicate_in_input";

export interface CheckReport {
  storeId: number;
  keys: {
    /** Keys of this store in the snapshot. */
    total: number;
    /** Keys that would be imported, by the status they would have. */
    carried: Record<LicenseStatus, number>;
    carriedTotal: number;
    /** Keys in test mode: left out unless the server accepts test mode (LS_ACCEPT_TEST_MODE). */
    testMode: number;
    /** Keys with no activation limit (Lemon Squeezy's 0 or none). They stay unlimited. */
    unlimited: number;
    /** Keys with an expiry date (subscriptions, fixed terms). The date comes across. */
    withExpiry: number;
  };
  activations: {
    total: number;
    /** Activations that come across with the same instance id, so the apps keep working. */
    carried: number;
    /** On a key that does not come across. */
    onBlockedKey: number;
    /** On a test-mode key that is left out. */
    onTestKey: number;
    /** Without an identifier at Lemon Squeezy: nothing an app could present. */
    noIdentifier: number;
    /** The same instance id on two keys: it stays on the first. */
    sharedId: number;
  };
  products: {
    /** Variants that issue licence keys: each becomes a product on the server. */
    variants: number;
  };
  /** One row per key that does not come across. `id` is Lemon Squeezy's license-key id. */
  blocked: { id: string; reason: Blocker }[];
  /** Keys of other stores the API key can see. Ignored, as the import ignores them. */
  otherStores: number;
  /** true when every key and every activation that can come across does. */
  allCarried: boolean;
}

const STATUSES: LicenseStatus[] = ["active", "disabled", "expired", "refunded"];

export function checkSnapshot(snapshot: Snapshot, storeId: number, opts: { includeTestMode?: boolean } = {}): CheckReport {
  const built = buildRecords(snapshot, storeId);
  const catalog = buildCatalog(snapshot, storeId);
  const includeTest = opts.includeTestMode ?? false;

  const carried = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<LicenseStatus, number>;
  const report: CheckReport = {
    storeId,
    keys: { total: 0, carried, carriedTotal: 0, testMode: 0, unlimited: 0, withExpiry: 0 },
    activations: { total: 0, carried: 0, onBlockedKey: 0, onTestKey: 0, noIdentifier: 0, sharedId: 0 },
    products: { variants: catalog.length },
    blocked: [],
    otherStores: built.otherStores,
    allCarried: true,
  };

  // Instances counted from the snapshot itself, so one without an identifier
  // (which buildRecords drops) is still seen.
  const ownKeys = new Set(
    snapshot["license-keys"].filter((k) => k.attributes.store_id === storeId).map((k) => k.id),
  );
  for (const inst of snapshot["license-key-instances"]) {
    const owner = inst.attributes.license_key_id;
    if (owner === null || owner === undefined || !ownKeys.has(String(owner))) continue;
    report.activations.total++;
    const ident = inst.attributes.identifier;
    if (typeof ident !== "string" || ident === "") report.activations.noIdentifier++;
  }

  // buildRecords reports a key without a key or a product, and leaves it out.
  for (const p of built.problems) {
    if (p.problem === "no key or product_id") report.blocked.push({ id: p.licenseKeyId, reason: "no_key_or_product" });
  }
  report.keys.total = built.records.length + report.blocked.length;

  const seenKeys = new Set<string>();
  const seenInstances = new Set<string>();
  for (const rec of built.records) {
    const id = String(rec.lsLicenseKeyId ?? "?");
    const parsed = parseKey(rec.key);
    // importChunk: invalid_key, then test_mode, then duplicate_in_input, then unknown_variant.
    if (!parsed.ok) {
      block(report, id, "invalid_key", rec.instances.length);
      continue;
    }
    if (rec.testMode && !includeTest) {
      report.keys.testMode++;
      report.activations.onTestKey += rec.instances.length;
      continue;
    }
    if (seenKeys.has(parsed.norm)) {
      block(report, id, "duplicate_in_input", rec.instances.length);
      continue;
    }
    seenKeys.add(parsed.norm);
    // The apps compare variant_id. Without the order item the import takes the
    // product's only variant, and gives up when it has none or several.
    if (rec.lsVariantId === null && catalog.filter((c) => c.lsProductId === rec.lsProductId).length !== 1) {
      block(report, id, "unknown_variant", rec.instances.length);
      continue;
    }

    report.keys.carried[rec.status]++;
    report.keys.carriedTotal++;
    if (rec.activationLimit === null || rec.activationLimit === 0) report.keys.unlimited++;
    if (rec.expiresAt !== null) report.keys.withExpiry++;
    // INSERT OR IGNORE: an instance id already taken stays with the key that took it.
    for (const inst of rec.instances) {
      if (seenInstances.has(inst.id)) report.activations.sharedId++;
      else {
        seenInstances.add(inst.id);
        report.activations.carried++;
      }
    }
  }

  report.allCarried = report.blocked.length === 0 && report.activations.noIdentifier === 0 && report.activations.sharedId === 0;
  return report;
}

function block(report: CheckReport, id: string, reason: Blocker, instances: number): void {
  report.blocked.push({ id, reason });
  report.activations.onBlockedKey += instances;
}

const REASON_TEXT: Record<Blocker, string> = {
  invalid_key: "the key is not in Lemon Squeezy's format (a UUID)",
  unknown_variant: "no order item names its variant, and its product has more than one variant",
  no_key_or_product: "Lemon Squeezy returned it without a key or a product",
  duplicate_in_input: "the same key appears twice in the store",
};

/** The report as text, for a terminal. */
export function describeReport(r: CheckReport): string {
  const n = (v: number) => v.toLocaleString("en-US");
  const lines: string[] = [];
  lines.push(`Lemon Squeezy store ${r.storeId}`);
  lines.push("");
  lines.push(`Licence keys: ${n(r.keys.total)}`);
  lines.push(`  come across      ${n(r.keys.carriedTotal)}`);
  for (const s of STATUSES) if (r.keys.carried[s] > 0) lines.push(`    ${s.padEnd(14)} ${n(r.keys.carried[s])}`);
  if (r.keys.unlimited > 0) lines.push(`    of which unlimited: ${n(r.keys.unlimited)} (they stay unlimited)`);
  if (r.keys.withExpiry > 0) lines.push(`    of which with an expiry date: ${n(r.keys.withExpiry)} (the date comes across)`);
  if (r.keys.testMode > 0) lines.push(`  test mode        ${n(r.keys.testMode)} (left out; set LS_ACCEPT_TEST_MODE to bring them)`);
  if (r.blocked.length > 0) lines.push(`  do not come across  ${n(r.blocked.length)}`);
  lines.push("");
  lines.push(`Activations: ${n(r.activations.total)}`);
  lines.push(`  come across, same instance id   ${n(r.activations.carried)}`);
  if (r.activations.onTestKey > 0) lines.push(`  on test-mode keys               ${n(r.activations.onTestKey)}`);
  if (r.activations.onBlockedKey > 0) lines.push(`  on keys that do not come across ${n(r.activations.onBlockedKey)}`);
  if (r.activations.noIdentifier > 0) lines.push(`  without an identifier           ${n(r.activations.noIdentifier)}`);
  if (r.activations.sharedId > 0) lines.push(`  instance id shared by two keys  ${n(r.activations.sharedId)} (kept on the first key)`);
  lines.push("");
  lines.push(`Products: ${n(r.products.variants)} variants that issue licence keys`);
  if (r.otherStores > 0) lines.push(`Keys of other stores, ignored: ${n(r.otherStores)}`);
  if (r.blocked.length > 0) {
    lines.push("");
    lines.push("Keys that do not come across (Lemon Squeezy license-key id):");
    for (const b of r.blocked.slice(0, 50)) lines.push(`  ${b.id}  ${REASON_TEXT[b.reason]}`);
    if (r.blocked.length > 50) lines.push(`  … and ${n(r.blocked.length - 50)} more, in the report file`);
  }
  lines.push("");
  lines.push(
    r.allCarried
      ? "Everything comes across: every key with its status, limit and expiry, every activation with its instance id."
      : "Not everything comes across: see the rows above.",
  );
  return lines.join("\n");
}
