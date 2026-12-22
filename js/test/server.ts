// A License Worker in memory, signing real licences with a key made for the test.
import { createHash, generateKeyPairSync, sign } from "node:crypto";

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function signer(kid = "k1") {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const x = publicKey.export({ format: "jwk" }).x as string;
  return {
    kid,
    publicKey: Buffer.from(x, "base64url").toString("base64"),
    token(payload: Record<string, unknown>): string {
      const body = b64url(JSON.stringify({ v: 1, kid, ...payload }));
      return `v1.${body}.${b64url(sign(null, Buffer.from(`v1.${body}`), privateKey))}`;
    },
  };
}

export const keyHash = (k: string) => createHash("sha256").update(k.replace(/\s+/g, "").toLowerCase()).digest("hex");

export class FakeServer {
  readonly keys = signer();
  licences = new Map<string, { product: number; status: "active" | "disabled"; exp: number | null; trial?: boolean }>();
  trials: Record<string, string>[] = [];
  instances = new Map<string, string>(); // id -> key
  online = true;
  /** Answer activate without a licence (as an old or broken server might). */
  activateWithoutToken = false;
  calls: string[] = [];
  /** Every request with its form fields. */
  requests: { action: string; fields: Record<string, string> }[] = [];
  /** Answer activate with this instance id instead of a new one. */
  reuseInstance: string | null = null;
  /** Fail every deactivate as if the network dropped. */
  failDeactivate = false;
  private n = 0;
  now = () => Math.floor(Date.now() / 1000);

  private licence(key: string, instanceId: string | null) {
    const l = this.licences.get(key)!;
    const base = { typ: l.status === "active" ? "license" : "revoked", key_hash: keyHash(key), store_id: 1, product_id: l.product, variant_id: 1, instance_id: instanceId, iat: this.now(), exp: l.exp };
    const marked = l.trial ? { ...base, trial: true } : base;
    return this.keys.token(l.status === "active" ? marked : { ...marked, reason: "disabled" });
  }

  fetch = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const action = String(url).split("/").at(-1)!;
    this.calls.push(action);
    if (!this.online) throw new TypeError("fetch failed");
    const f = Object.fromEntries(new URLSearchParams(String(init?.body)));
    this.requests.push({ action, fields: f });
    if (action === "deactivate" && this.failDeactivate) throw new TypeError("fetch failed");
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (action === "trials") {
      if (f.product_id !== "7") return json(404, { ok: false, error: "This product has no trial." });
      this.trials.push(f);
      return json(200, { ok: true, message: "Check your email: the trial key is on its way." });
    }
    const l = this.licences.get(f.license_key ?? "");
    if (!l) return json(404, { error: "license_key not found." });
    if (action === "activate") {
      if (l.status !== "active") return json(400, { activated: false, error: "This license key is disabled.", token: this.licence(f.license_key!, null) });
      const id = this.reuseInstance ?? `inst-${++this.n}`;
      this.instances.set(id, f.license_key!);
      return json(200, { activated: true, error: null, instance: { id }, token: this.activateWithoutToken ? null : this.licence(f.license_key!, id) });
    }
    if (!this.instances.has(f.instance_id ?? "")) return json(404, { valid: false, error: "instance_id not found." });
    if (action === "validate") return json(200, { valid: l.status === "active", error: null, token: this.licence(f.license_key!, f.instance_id!) });
    this.instances.delete(f.instance_id!);
    return json(200, { deactivated: true, error: null });
  };
}
