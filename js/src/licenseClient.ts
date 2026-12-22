/**
 * A complete License Worker client for Node 22+, Electron, Deno and Bun, in
 * one file plus ../../verify/typescript/verify.ts. Copy both into your app, or
 * use the npm package license-worker-client, which is these two files.
 *
 *   const client = new LicenseClient({ serverUrl, publicKeys, storage, productIds: [900000001], instanceName: os.hostname() });
 *   await client.activate(key);        // from your licence window
 *   const s = await client.check();    // at start-up and now and then (checkOffline() first, for an instant start)
 *   if (s.unlocked) openTheApp();
 *
 * The rules it follows are in docs/integrating.md. The one that matters most:
 * only a SIGNED revocation locks. No answer, a rate limit, a 5xx, an unsigned
 * refusal: the app stays as it was, judged by the licence it already holds.
 */
import { keyHash, verifyLicence, type Result } from "./verify.ts";

/** The server's message when it no longer knows an activation. */
const INSTANCE_NOT_FOUND = "instance_id not found.";

/** What the client keeps between runs. Store it where users cannot edit it casually (Keychain, Credential Manager). */
export interface StoredLicence {
  key: string;
  instanceId: string;
  /** The last signed licence the server returned. */
  token: string;
  /** The latest time this device has seen, in ms: the clock cannot be set back below it. */
  highWater: number;
}

export interface Storage {
  load(): StoredLicence | null | Promise<StoredLicence | null>;
  save(value: StoredLicence | null): void | Promise<void>;
}

export interface ClientOptions {
  /** e.g. "https://license.example.com" */
  serverUrl: string;
  /** Both public keys your server publishes, kid -> base64. */
  publicKeys: Record<string, string>;
  storage: Storage;
  /** Which products this app accepts. Give product or variant ids, or both. */
  productIds?: number[];
  variantIds?: number[];
  /** Shown in the admin page next to the activation: a computer name is a good choice. */
  instanceName: string;
  /** Days a licence keeps opening the app past its expiry date. Default 14. */
  graceDays?: number;
  fetch?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
}

export type Status =
  | { unlocked: true; state: "valid" | "grace"; offline: boolean; expiresAt: Date | null; trial: boolean }
  | { unlocked: false; state: "inactive" | "revoked"; reason?: string };

export type ActivateResult = { ok: true; status: Status } | { ok: false; error: string };

interface Answer {
  status: number;
  body: { activated?: boolean; valid?: boolean; deactivated?: boolean; error?: string | null; instance?: { id?: string } | null; token?: string | null } | null;
}

export class LicenseClient {
  constructor(private readonly o: ClientOptions) {}

  private now(): Date {
    return this.o.now?.() ?? new Date();
  }

  /** null = no usable answer (network, timeout, 429, 5xx): never a reason to change anything. */
  private async call(action: "activate" | "validate" | "deactivate", fields: Record<string, string>): Promise<Answer | null> {
    try {
      const res = await (this.o.fetch ?? fetch)(`${this.o.serverUrl.replace(/\/+$/, "")}/v1/licenses/${action}`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(fields).toString(),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 10_000),
      });
      if (res.status === 429 || res.status >= 500) return null;
      return { status: res.status, body: (await res.json()) as Answer["body"] };
    } catch {
      return null;
    }
  }

  private async verify(token: string, s: { key: string; instanceId: string; highWater: number }): Promise<Result> {
    return verifyLicence(token, {
      publicKeys: this.o.publicKeys,
      now: this.now(),
      highWaterMark: new Date(s.highWater),
      graceSeconds: (this.o.graceDays ?? 14) * 86_400,
      expect: { keyHash: await keyHash(s.key), productIds: this.o.productIds, variantIds: this.o.variantIds, instanceId: s.instanceId },
    });
  }

  private status(r: Result, offline: boolean): Status {
    if (!r.ok) return { unlocked: false, state: "inactive", reason: r.reason };
    if (r.state === "revoked") return { unlocked: false, state: "revoked", reason: r.payload.reason };
    return { unlocked: true, state: r.state, offline, expiresAt: r.payload.exp === null ? null : new Date(r.payload.exp * 1000), trial: r.payload.trial === true };
  }

  /** From the licence window. On failure nothing stored changes, and the server's message is returned to show. */
  async activate(rawKey: string): Promise<ActivateResult> {
    const key = rawKey.trim();
    const a = await this.call("activate", { license_key: key, instance_name: this.o.instanceName });
    if (!a) return { ok: false, error: "The licence server could not be reached. Check the connection and try again." };
    const instanceId = a.body?.instance?.id;
    if (a.body?.activated !== true || !instanceId || !a.body.token) return { ok: false, error: a.body?.error ?? "This key could not be activated." };
    // The licence held now, if any: its seat is given back once the new one is kept.
    const old = await this.o.storage.load();
    const stored: StoredLicence = { key, instanceId, token: a.body.token, highWater: Math.max(old?.highWater ?? 0, this.now().getTime()) };
    const r = await this.verify(stored.token, stored);
    // A licence this app cannot use (another product, a key it does not embed): give the seat back and refuse.
    if (!r.ok || r.state === "revoked") {
      await this.call("deactivate", { license_key: key, instance_id: instanceId });
      return { ok: false, error: "This key is not for this app." };
    }
    await this.o.storage.save(stored);
    // The new licence replaced one this device held: give that seat back, or each re-activation would take
    // one more. Only after the new one is saved, and a failure here does not undo the activation.
    if (old && old.instanceId !== instanceId) {
      await this.call("deactivate", { license_key: old.key, instance_id: old.instanceId }); // call() never throws: a failure is null
    }
    return { ok: true, status: this.status(r, false) };
  }

  /** At start-up and from time to time (a few times a day at most). */
  async check(): Promise<Status> {
    const s = await this.o.storage.load();
    if (!s) return { unlocked: false, state: "inactive" };
    s.highWater = Math.max(s.highWater, this.now().getTime());

    let v = await this.call("validate", { license_key: s.key, instance_id: s.instanceId });
    // The server no longer knows this activation (released from the admin page, or moved servers): take a new one, quietly.
    if (v && v.status === 404 && v.body?.error === INSTANCE_NOT_FOUND) {
      const a = await this.call("activate", { license_key: s.key, instance_name: this.o.instanceName });
      if (a?.body?.activated === true) {
        // The new seat is adopted only with a licence for it that verifies. Until
        // then nothing stored changes: the old instance and token stay.
        const newId = a.body.instance?.id;
        if (!newId) return this.judgeHeld(s);
        const candidate: StoredLicence = { ...s, instanceId: newId };
        const r = a.body.token ? await this.verify(a.body.token, candidate) : null;
        if (r?.ok && r.state === "revoked") {
          await this.o.storage.save(null);
          return this.status(r, false);
        }
        if (r?.ok) {
          candidate.token = a.body.token as string;
          await this.o.storage.save(candidate);
          return this.status(r, false);
        }
        // A seat with no licence this app can use: give it back, judge by the old one.
        await this.call("deactivate", { license_key: s.key, instance_id: newId });
        return this.judgeHeld(s);
      }
      v = a; // e.g. the activation limit or a signed revocation: judged below like any other answer
    }

    if (v?.body?.token) {
      const fresh = await this.verify(v.body.token, s);
      if (fresh.ok && fresh.state === "revoked") {
        // The one answer that locks: signed by the server, about this key.
        await this.o.storage.save(null);
        return this.status(fresh, false);
      }
      if (fresh.ok) {
        s.token = v.body.token;
        await this.o.storage.save(s);
        return this.status(fresh, false);
      }
    }
    return this.judgeHeld(s);
  }

  /** No answer, or an answer without a usable signed licence: judge by the one already held (saving the advanced high-water mark). */
  private async judgeHeld(s: StoredLicence): Promise<Status> {
    await this.o.storage.save(s);
    return this.status(await this.verify(s.token, s), true);
  }

  /** Judges the stored licence without the network: for a quick start-up before check() has answered. */
  async checkOffline(): Promise<Status> {
    const s = await this.o.storage.load();
    if (!s) return { unlocked: false, state: "inactive" };
    const now = this.now().getTime();
    if (now > s.highWater) {
      s.highWater = now;
      await this.o.storage.save(s);
    }
    return this.status(await this.verify(s.token, s), true);
  }

  /**
   * "Start a free trial": the server mails a trial key to `email`, which the
   * user then enters like any key (activate). One trial per address and
   * product: asking again mails the same key. Needs productIds (the first is
   * used) or productId.
   */
  async startTrial(email: string, productId = this.o.productIds?.[0]): Promise<{ ok: boolean; message?: string; error?: string }> {
    if (productId === undefined) return { ok: false, error: "No product id to start a trial of." };
    try {
      const res = await (this.o.fetch ?? fetch)(`${this.o.serverUrl.replace(/\/+$/, "")}/v1/trials`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ email: email.trim(), product_id: String(productId) }).toString(),
        signal: AbortSignal.timeout(this.o.timeoutMs ?? 10_000),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; error?: string } | null;
      if (res.ok && body?.ok) return { ok: true, message: body.message };
      return { ok: false, error: body?.error ?? "The trial could not be started. Try again later." };
    } catch {
      return { ok: false, error: "The licence server could not be reached. Check the connection and try again." };
    }
  }

  /** "Deactivate this computer": frees the seat. Forgets the licence only when the server confirmed. */
  async deactivate(): Promise<{ ok: boolean; error?: string }> {
    const s = await this.o.storage.load();
    if (!s) return { ok: true };
    const d = await this.call("deactivate", { license_key: s.key, instance_id: s.instanceId });
    if (!d) return { ok: false, error: "The licence server could not be reached. Try again when online." };
    if (d.body?.deactivated === true || d.body?.error === INSTANCE_NOT_FOUND) {
      await this.o.storage.save(null);
      return { ok: true };
    }
    return { ok: false, error: d.body?.error ?? "This computer could not be deactivated." };
  }
}
