# license-worker-check

See what moving a Lemon Squeezy store to [License Worker](https://github.com/licenseworker)
would carry, before you buy anything: every licence key with its status,
every activation with the same instance id, and each key that would not come
across, with the reason.

```sh
npx license-worker-check
```

It asks for a Lemon Squeezy API key (Settings → API), finds your store, reads
it, and prints the report. The key goes only to Lemon Squeezy. Nothing in your
store changes, and nothing is imported anywhere.

```sh
LEMONSQUEEZY_API_KEY=<key> npx license-worker-check --store <id> --report check.json
```

| Flag | |
|---|---|
| `--store <id>` | the store to check, when the key sees more than one |
| `--report <file>` | the report as JSON, with no key and no email in it |
| `--include-test-mode` | count test-mode keys as coming across |

It exits with 0 when everything comes across, 1 when something does not, and
2 on an error.

Create a key just for this, with tomorrow as its expiration date, and delete
it afterwards. Lemon Squeezy's API keys cannot be limited to reading: the
dialog that creates one asks only for a name and an expiration date.

## What it reads

Licence keys, their activations, order items, orders, products, variants and
the list of stores. Not your customers: the check does not need them.

## Why you can believe it

The reading and the checking are License Worker's own code (`src/ls`, copied
as it is from the product, where its import uses it), and License Worker's
tests import stores and hold the check to the counts that land.

## The page

The same check runs at https://licenseworker.com/check, for those who would
rather not use a terminal. There the key goes through a small server, because
Lemon Squeezy's API answers no browser. That server is `worker/proxy.ts`:
it passes on only reads of the endpoints above (never customers, never a
change), keeps nothing and logs nothing. Everything else happens in the
browser tab.

Until License Worker's own site takes licenseworker.com, the same Worker also
answers the rest of the domain (www included) with a 302 to this page. Once
the site is there, keep only the `licenseworker.com/check*` route in
`wrangler.jsonc`.

## Working on it

```sh
npm install
npm test            # the proxy, a whole check through it, and src/ls against License Worker's
npm run build       # dist/cli.js and dist/index.html
npm run sync        # copy src/ls again from License Worker (LICENSE_WORKER=<its folder>)
npx wrangler deploy # the page and its server, at licenseworker.com/check (after npm run build)
```

`src/ls` is never edited here: change it in License Worker and run
`npm run sync`. `test/same.test.ts` fails while the two differ.

MIT.
