/**
 * What the page and the command share: find the store, read it, check it.
 * The reading and the checking are License Worker's own (src/ls, copied as
 * it is); this file only puts them together.
 */
import { exportSnapshot, LS_API } from "./ls/api.ts";
import { CHECK_ENDPOINTS, checkSnapshot, type CheckReport } from "./ls/check.ts";

export interface Store {
  id: number;
  name: string;
  domain: string | null;
}

/** A fetch that sends Lemon Squeezy's API calls to `base` instead (the check's server). */
export function viaProxy(base: string, f: typeof fetch): typeof fetch {
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith(`${LS_API}/`)) throw new Error(`not a Lemon Squeezy API call: ${url}`);
    return f(`${base}/${url.slice(LS_API.length + 1)}`, init);
  };
}

function explain(status: number, what: string): Error {
  if (status === 401 || status === 403) return new Error("Lemon Squeezy refused the API key. Check that you copied all of it, and that it is a live key, not a test-mode one.");
  if (status === 429) return new Error("Lemon Squeezy is asking us to slow down. Wait a minute and try again.");
  return new Error(`${what}: HTTP ${status}`);
}

/** Every store the key can see. */
export async function listStores(apiKey: string, f: typeof fetch): Promise<Store[]> {
  const res = await f(`${LS_API}/stores?page%5Bsize%5D=100`, {
    headers: { Accept: "application/vnd.api+json", Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw explain(res.status, "reading the stores");
  const body = (await res.json()) as { data?: { id: string; attributes: Record<string, unknown> }[] };
  return (body.data ?? []).map((s) => ({
    id: Number(s.id),
    name: typeof s.attributes.name === "string" ? s.attributes.name : `Store ${s.id}`,
    domain: typeof s.attributes.domain === "string" ? s.attributes.domain : null,
  }));
}

export interface RunOptions {
  apiKey: string;
  storeId: number;
  fetch: typeof fetch;
  includeTestMode?: boolean;
  onPage?: (endpoint: string, page: number, lastPage: number | null) => void;
}

/** Reads the store (no customers: the check does not need them) and checks it. Imports nothing. */
export async function runCheck(o: RunOptions): Promise<CheckReport> {
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  let snapshot;
  try {
    snapshot = await exportSnapshot({ apiKey: o.apiKey, storeId: o.storeId, fetch: o.fetch, sleep, delayMs: 250, onPage: o.onPage }, CHECK_ENDPOINTS);
  } catch (e) {
    const m = e instanceof Error ? /HTTP (\d+)/.exec(e.message) : null;
    throw m ? explain(Number(m[1]), (e as Error).message) : e;
  }
  return checkSnapshot(snapshot, o.storeId, { includeTestMode: o.includeTestMode });
}
