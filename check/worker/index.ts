/**
 * The Worker at licenseworker.com/check. Everything it does is in proxy.ts;
 * this file only wires it to Cloudflare.
 */
import page from "../dist/index.html";
import { handle } from "./proxy.ts";

interface RateLimit {
  limit(o: { key: string }): Promise<{ success: boolean }>;
}
interface Env {
  /** Optional: a Workers rate limiting binding (wrangler.jsonc, "ratelimits"). */
  LIMITER?: RateLimit;
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const limiter = env.LIMITER;
    return handle(request, {
      page,
      elsewhere: "https://licenseworker.com/check",
      fetch: (input, init) => fetch(input, init),
      allow: limiter ? async (client) => (await limiter.limit({ key: client })).success : undefined,
    });
  },
};
