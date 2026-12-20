/**
 * Raw export from the Lemon Squeezy API (JSON:API). Step 1 of the migration:
 * every response is kept exactly as received, and that snapshot is also the
 * backup once Lemon Squeezy is gone.
 *
 * Pure: takes a fetch, touches no disk. The CLI does the writing.
 */
export const LS_API = "https://api.lemonsqueezy.com/v1";

/** One page that takes longer than this is given up; the export fails and says which page. */
const REQUEST_TIMEOUT_MS = 30_000;
/** How many times one page is asked again after "429 Too Many Requests". */
const RATE_LIMIT_RETRIES = 4;
/** The pause between pages that keeps a large store under the API's 300 requests a minute. */
export const PAGE_DELAY_MS = 250;

/** endpoint -> does it accept filter[store_id] */
export const ENDPOINTS = {
  "license-keys": true,
  "license-key-instances": false,
  "order-items": false,
  orders: true,
  customers: true,
  // The CURRENT product and variant names. The License API answers with
  // these, not with the name the product had when the order was placed.
  products: true,
  variants: false,
} as const;
export type Endpoint = keyof typeof ENDPOINTS;

export interface Resource {
  type: string;
  id: string;
  attributes: Record<string, unknown>;
}

interface Page {
  data?: Resource[];
  meta?: { page?: { currentPage?: number; lastPage?: number; total?: number } };
  links?: { next?: string | null };
}

export type Snapshot = Record<Exclude<Endpoint, "products" | "variants">, Resource[]> &
  Partial<Record<"products" | "variants", Resource[]>>;

export interface ExportOptions {
  apiKey: string;
  storeId: number;
  fetch: typeof fetch;
  pageSize?: number;
  /** Pause between requests, to stay under the API's rate limit. */
  sleep?: (ms: number) => Promise<void>;
  delayMs?: number;
  onPage?: (endpoint: Endpoint, page: number, lastPage: number | null) => void;
}

/**
 * Reads every page of one endpoint. Stops only when the API says there is no
 * next page, then checks the number of rows against the total the API
 * reported: a short read is an error, not a smaller snapshot.
 */
export async function fetchAll(endpoint: Endpoint, opts: ExportOptions): Promise<Resource[]> {
  const size = opts.pageSize ?? 100;
  const params = new URLSearchParams({ "page[size]": String(size), "page[number]": "1" });
  if (ENDPOINTS[endpoint]) params.set("filter[store_id]", String(opts.storeId));
  let url: string | null = `${LS_API}/${endpoint}?${params}`;
  const out: Resource[] = [];
  let total: number | null = null;
  let pageNo = 0;
  while (url !== null) {
    if (!url.startsWith(`${LS_API}/`)) throw new Error(`refusing to follow a link outside the API: ${endpoint}`);
    pageNo++;
    if (pageNo > 10_000) throw new Error(`pagination did not end: ${endpoint}`);
    let res: Response;
    for (let attempt = 1; ; attempt++) {
      res = await opts.fetch(url, {
        headers: { Accept: "application/vnd.api+json", Authorization: `Bearer ${opts.apiKey}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      // Too many requests: wait as long as the API asks (within reason) and ask again, a few times.
      if (res.status !== 429 || !opts.sleep || attempt > RATE_LIMIT_RETRIES) break;
      const asked = Number(res.headers.get("Retry-After"));
      await opts.sleep(Math.min(60, Number.isFinite(asked) && asked > 0 ? asked : 5) * 1000);
    }
    if (!res.ok) throw new Error(`${endpoint} page ${pageNo}: HTTP ${res.status}`);
    const page = (await res.json()) as Page;
    if (!Array.isArray(page.data)) throw new Error(`${endpoint} page ${pageNo}: no data array`);
    out.push(...page.data);
    if (typeof page.meta?.page?.total === "number") total = page.meta.page.total;
    opts.onPage?.(endpoint, pageNo, page.meta?.page?.lastPage ?? null);
    url = page.links?.next ?? null;
    if (url !== null && opts.sleep && opts.delayMs) await opts.sleep(opts.delayMs);
  }
  if (total !== null && total !== out.length) {
    throw new Error(`${endpoint}: API reports ${total} rows, read ${out.length}`);
  }
  const ids = new Set(out.map((r) => r.id));
  if (ids.size !== out.length) throw new Error(`${endpoint}: duplicate rows across pages`);
  return out;
}

/**
 * Reads the store. `only` limits it to some endpoints; the others are left
 * empty (the compatibility check reads no customers, which it does not need).
 */
export async function exportSnapshot(opts: ExportOptions, only?: readonly Endpoint[]): Promise<Snapshot> {
  const snap = {} as Record<Endpoint, Resource[]>;
  for (const endpoint of Object.keys(ENDPOINTS) as Endpoint[]) {
    snap[endpoint] = only && !only.includes(endpoint) ? [] : await fetchAll(endpoint, opts);
  }
  return snap;
}
