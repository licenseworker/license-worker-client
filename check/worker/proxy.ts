/**
 * The compatibility check's server: it serves the page, and passes the page's
 * reads on to Lemon Squeezy's API, which answers no browser itself.
 *
 * What it passes on, and nothing else:
 *   - GET only;
 *   - to seven read endpoints: stores, license-keys, license-key-instances,
 *     order-items, orders, products, variants (never customers);
 *   - with three query parameters: page[size], page[number], filter[store_id];
 *   - with two headers: Authorization and Accept.
 * Anything else is refused here, whatever the key would allow at Lemon
 * Squeezy, so not even a fault in the page can change a store.
 *
 * It keeps nothing: no log, no storage, and the key lives only for the length
 * of the request it came with.
 */

export const UPSTREAM = "https://api.lemonsqueezy.com/v1";
export const BASE = "/check";
export const READ_ENDPOINTS = ["stores", "license-keys", "license-key-instances", "order-items", "orders", "products", "variants"] as const;
const QUERY = new Set(["page[size]", "page[number]", "filter[store_id]"]);

export interface ProxyDeps {
  /** The page, as one HTML document. */
  page: string;
  /** fetch for the upstream call; the global one in a Worker. */
  fetch: typeof fetch;
  /** Optional rate limit per client: true = allowed. */
  allow?: (client: string) => Promise<boolean>;
  /**
   * Where every other path of the domain goes, for now: the check page. Until
   * the product's own site takes licenseworker.com, the domain has nothing
   * else to show. A 302, so nothing caches it.
   */
  elsewhere?: string;
}

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  // The page loads nothing from anywhere else and talks only to this server.
  "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

function refuse(status: number, error: string): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...SECURITY_HEADERS },
  });
}

export async function handle(request: Request, deps: ProxyDeps): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");

  if (path === BASE || path === `${BASE}/index.html`) {
    if (request.method !== "GET" && request.method !== "HEAD") return refuse(405, "method not allowed");
    return new Response(request.method === "HEAD" ? null : deps.page, {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", ...SECURITY_HEADERS },
    });
  }

  const prefix = `${BASE}/api/v1/`;
  if (deps.elsewhere && path !== BASE && !path.startsWith(`${BASE}/`)) {
    return new Response(null, { status: 302, headers: { Location: deps.elsewhere, "Cache-Control": "no-store" } });
  }
  if (!path.startsWith(prefix)) return refuse(404, "not found");
  if (request.method !== "GET") return refuse(405, "only reads are passed on");

  const endpoint = path.slice(prefix.length);
  if (!(READ_ENDPOINTS as readonly string[]).includes(endpoint)) return refuse(403, "this endpoint is not passed on");
  for (const name of url.searchParams.keys()) {
    if (!QUERY.has(name)) return refuse(400, `query parameter not passed on: ${name}`);
  }
  const auth = request.headers.get("Authorization") ?? "";
  if (!/^Bearer [A-Za-z0-9._~+/=-]{20,4096}$/.test(auth)) return refuse(401, "no API key");

  if (deps.allow) {
    const client = request.headers.get("CF-Connecting-IP") ?? "unknown";
    if (!(await deps.allow(client))) return refuse(429, "too many requests: wait a minute and try again");
  }

  let upstream: Response;
  try {
    upstream = await deps.fetch(`${UPSTREAM}/${endpoint}${url.search}`, {
      method: "GET",
      headers: { Authorization: auth, Accept: "application/vnd.api+json" },
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return refuse(502, "Lemon Squeezy did not answer");
  }
  const headers: Record<string, string> = {
    "Content-Type": upstream.headers.get("Content-Type") ?? "application/vnd.api+json",
    "Cache-Control": "no-store",
    ...SECURITY_HEADERS,
  };
  const retry = upstream.headers.get("Retry-After");
  if (retry) headers["Retry-After"] = retry;
  return new Response(upstream.body, { status: upstream.status, headers });
}
