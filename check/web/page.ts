/**
 * The page at licenseworker.com/check. Everything happens in this browser
 * tab: the store is read through the check's server (proxy.ts), which only
 * passes reads on, and checked here. The report never leaves the tab unless
 * you download it.
 */
import type { CheckReport } from "../src/ls/check.ts";
import { describeReport } from "../src/ls/check.ts";
import { listStores, runCheck, viaProxy, type Store } from "../src/run.ts";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const proxied = viaProxy(`${location.origin}/check/api/v1`, (i, init) => fetch(i, init));

const keyInput = $<HTMLInputElement>("key");
const testMode = $<HTMLInputElement>("testmode");
const go = $<HTMLButtonElement>("go");
const status = $<HTMLParagraphElement>("status");
const storeBox = $<HTMLDivElement>("storebox");
const storeSelect = $<HTMLSelectElement>("store");
const storeGo = $<HTMLButtonElement>("storego");
const result = $<HTMLDivElement>("result");
const verdict = $<HTMLParagraphElement>("verdict");
const text = $<HTMLPreElement>("text");
const download = $<HTMLButtonElement>("download");

let last: CheckReport | null = null;

function say(msg: string, kind: "" | "error" = ""): void {
  status.textContent = msg;
  status.className = kind;
}

function busy(on: boolean): void {
  go.disabled = on;
  storeGo.disabled = on;
  keyInput.disabled = on;
}

async function check(storeId: number): Promise<void> {
  busy(true);
  result.hidden = true;
  try {
    const report = await runCheck({
      apiKey: keyInput.value.trim(),
      storeId,
      fetch: proxied,
      includeTestMode: testMode.checked,
      onPage: (e, p, lastPage) => say(`Reading ${e}: page ${p}${lastPage ? ` of ${lastPage}` : ""}…`),
    });
    last = report;
    // The key is not needed any more: take it out of the page.
    keyInput.value = "";
    verdict.textContent = report.allCarried
      ? `Everything comes across: ${report.keys.carriedTotal.toLocaleString("en-US")} keys and ${report.activations.carried.toLocaleString("en-US")} activations, with the same ids.`
      : `${report.blocked.length.toLocaleString("en-US")} keys and ${(report.activations.noIdentifier + report.activations.sharedId + report.activations.onBlockedKey).toLocaleString("en-US")} activations do not come across. The rows below say which, and why.`;
    verdict.className = report.allCarried ? "good" : "bad";
    text.textContent = describeReport(report);
    result.hidden = false;
    say("Done. Now delete the API key at Lemon Squeezy: Settings → API.");
  } catch (e) {
    say(e instanceof Error ? e.message : String(e), "error");
  } finally {
    busy(false);
  }
}

go.addEventListener("click", async () => {
  const key = keyInput.value.trim();
  if (key.length < 20) {
    say("Paste the whole API key first.", "error");
    return;
  }
  busy(true);
  storeBox.hidden = true;
  say("Finding your store…");
  let stores: Store[];
  try {
    stores = await listStores(key, proxied);
  } catch (e) {
    say(e instanceof Error ? e.message : String(e), "error");
    busy(false);
    return;
  }
  busy(false);
  if (stores.length === 0) return say("This key sees no store.", "error");
  if (stores.length === 1) return check((stores[0] as Store).id);
  storeSelect.replaceChildren(
    ...stores.map((s) => {
      const o = document.createElement("option");
      o.value = String(s.id);
      o.textContent = `${s.name}${s.domain ? ` (${s.domain})` : ""}`;
      return o;
    }),
  );
  storeBox.hidden = false;
  say("This key sees more than one store. Choose one.");
});

storeGo.addEventListener("click", () => check(Number(storeSelect.value)));

download.addEventListener("click", () => {
  if (!last) return;
  const blob = new Blob([JSON.stringify({ checkedAt: new Date().toISOString(), ...last }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `license-worker-check-${last.storeId}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});
