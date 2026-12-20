/**
 * Raw snapshot -> the records the importer takes. Joins what the
 * license-key object lacks: its instances, its variant (from the order
 * item), and whether its order was refunded.
 */
import { mapLsStatus, type CatalogEntry, type UpstreamLicense } from "./model.ts";
import type { Resource, Snapshot } from "./api.ts";

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const idStr = (v: unknown): string | null => (typeof v === "number" || typeof v === "string" ? String(v) : null);

export interface BuildResult {
  records: UpstreamLicense[];
  /** Rows that cannot be imported as they are, with the reason. A non-empty list blocks the migration. */
  problems: { licenseKeyId: string; problem: string }[];
  otherStores: number;
}

/** Every variant of the store that issues licence keys, with today's names and its default limit. */
export function buildCatalog(snapshot: Snapshot, storeId: number): CatalogEntry[] {
  const products = new Map<string, Resource>((snapshot.products ?? []).map((r) => [r.id, r]));
  const out: CatalogEntry[] = [];
  for (const v of snapshot.variants ?? []) {
    const productId = num(v.attributes.product_id);
    const variantId = num(Number(v.id));
    const product = productId !== null ? products.get(String(productId)) : undefined;
    if (productId === null || variantId === null || !product) continue;
    if (num(product.attributes.store_id) !== storeId) continue;
    if (v.attributes.has_license_keys !== true) continue;
    out.push({
      lsProductId: productId,
      lsVariantId: variantId,
      name: str(product.attributes.name) ?? `Product ${productId}`,
      variantName: str(v.attributes.name),
      defaultActivationLimit: num(v.attributes.license_activation_limit),
    });
  }
  return out;
}

export function buildRecords(snapshot: Snapshot, storeId: number): BuildResult {
  const orderItems = new Map<string, Resource>(snapshot["order-items"].map((r) => [r.id, r]));
  const orders = new Map<string, Resource>(snapshot.orders.map((r) => [r.id, r]));
  const products = new Map<string, Resource>((snapshot.products ?? []).map((r) => [r.id, r]));
  const variants = new Map<string, Resource>((snapshot.variants ?? []).map((r) => [r.id, r]));
  const instances = new Map<string, Resource[]>();
  for (const inst of snapshot["license-key-instances"]) {
    const owner = idStr(inst.attributes.license_key_id);
    if (owner === null) continue;
    const list = instances.get(owner) ?? [];
    list.push(inst);
    instances.set(owner, list);
  }

  const result: BuildResult = { records: [], problems: [], otherStores: 0 };
  for (const lk of snapshot["license-keys"]) {
    const a = lk.attributes;
    if (num(a.store_id) !== storeId) {
      result.otherStores++;
      continue;
    }
    const key = str(a.key);
    const productId = num(a.product_id);
    if (!key || productId === null) {
      result.problems.push({ licenseKeyId: lk.id, problem: "no key or product_id" });
      continue;
    }
    const orderItemId = idStr(a.order_item_id);
    const item = orderItemId !== null ? orderItems.get(orderItemId) : undefined;
    const variantId = item ? num(item.attributes.variant_id) : null;
    if (variantId === null) {
      result.problems.push({ licenseKeyId: lk.id, problem: "no order item, so no variant_id" });
    }
    const orderId = idStr(a.order_id);
    const order = orderId !== null ? orders.get(orderId) : undefined;
    const refunded = order ? order.attributes.refunded === true || order.attributes.status === "refunded" : false;

    result.records.push({
      key,
      lsLicenseKeyId: num(Number(lk.id)),
      status: refunded ? "refunded" : mapLsStatus(a.status, a.disabled),
      activationLimit: num(a.activation_limit),
      expiresAt: str(a.expires_at),
      email: str(a.user_email),
      name: str(a.user_name),
      lsProductId: productId,
      lsVariantId: variantId,
      // Today's name where the snapshot has it; the name at purchase time otherwise.
      productName: str(products.get(String(productId))?.attributes.name) ?? (item ? str(item.attributes.product_name) : null),
      variantName:
        (variantId !== null ? str(variants.get(String(variantId))?.attributes.name) : null) ??
        (item ? str(item.attributes.variant_name) : null),
      orderId,
      orderItemId,
      customerId: idStr(a.customer_id),
      createdAt: str(a.created_at),
      testMode: a.test_mode === true,
      instances: (instances.get(lk.id) ?? []).flatMap((i) => {
        const id = str(i.attributes.identifier);
        return id ? [{ id, name: str(i.attributes.name) ?? "Mac", createdAt: str(i.attributes.created_at) }] : [];
      }),
    });
  }
  return result;
}
