#!/usr/bin/env node
/**
 * license-worker-check: what moving a Lemon Squeezy store to License Worker
 * would carry, read on your own computer. The API key goes only to Lemon
 * Squeezy; nothing is sent anywhere else, and nothing in the store changes.
 *
 *   LEMONSQUEEZY_API_KEY=<key> npx license-worker-check [--store <id>] [--report <file>] [--include-test-mode]
 *
 * Without LEMONSQUEEZY_API_KEY it asks for the key (typed, not shown).
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { describeReport } from "./ls/check.ts";
import { listStores, runCheck } from "./run.ts";

function flag(name: string): string | true | undefined {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return undefined;
  const v = process.argv[i + 1];
  return v === undefined || v.startsWith("--") ? true : v;
}

function askHidden(question: string): Promise<string> {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    out._writeToOutput = (s: string) => {
      if (s.includes(question)) out.output.write(s);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      done(answer.trim());
    });
  });
}

function ask(question: string): Promise<string> {
  return new Promise((done) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    rl.question(question, (a) => {
      rl.close();
      done(a.trim());
    });
  });
}

async function main(): Promise<void> {
  if (flag("help") || flag("h")) {
    console.log("usage: license-worker-check [--store <id>] [--report <file>] [--include-test-mode]\nThe API key comes from LEMONSQUEEZY_API_KEY, or is asked for.");
    return;
  }
  const apiKey = process.env.LEMONSQUEEZY_API_KEY?.trim() || (await askHidden("Lemon Squeezy API key (Settings → API): "));
  if (!apiKey) throw new Error("no API key");

  let storeId: number;
  const given = flag("store");
  if (typeof given === "string") storeId = Number(given);
  else {
    const stores = await listStores(apiKey, fetch);
    if (stores.length === 0) throw new Error("this key sees no store");
    if (stores.length === 1) storeId = (stores[0] as { id: number }).id;
    else {
      stores.forEach((s, i) => console.log(`  ${i + 1}. ${s.name}${s.domain ? ` (${s.domain})` : ""}  id ${s.id}`));
      const pick = Number(await ask("Which store? "));
      const chosen = stores[pick - 1];
      if (!chosen) throw new Error("no such store in the list");
      storeId = chosen.id;
    }
  }
  if (!Number.isInteger(storeId) || storeId <= 0) throw new Error("not a store id");

  console.error(`Reading store ${storeId}…`);
  const report = await runCheck({
    apiKey,
    storeId,
    fetch,
    includeTestMode: flag("include-test-mode") === true,
    onPage: (e, p, last) => console.error(`  ${e}: page ${p}${last ? ` of ${last}` : ""}`),
  });
  console.log("");
  console.log(describeReport(report));
  const file = flag("report");
  if (typeof file === "string") {
    writeFileSync(resolve(file), JSON.stringify({ checkedAt: new Date().toISOString(), ...report }, null, 2));
    console.log(`\nreport written: ${resolve(file)} (no key and no email in it)`);
  }
  if (!report.allCarried) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 2;
});
