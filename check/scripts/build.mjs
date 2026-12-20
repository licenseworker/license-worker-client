// Builds the two things this package ships:
//   dist/cli.js      the command (npx license-worker-check)
//   dist/index.html  the page, with its script inlined, for the Worker
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const dist = join(root, "dist");
mkdirSync(dist, { recursive: true });

await build({
  entryPoints: [join(root, "src/cli.ts")],
  outfile: join(dist, "cli.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  logLevel: "warning",
});

const page = await build({
  entryPoints: [join(root, "web/page.ts")],
  bundle: true,
  write: false,
  platform: "browser",
  format: "iife",
  target: "es2022",
  minify: true,
  logLevel: "warning",
});
const js = page.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const html = readFileSync(join(root, "web/index.html"), "utf8");
if (!html.includes("/*PAGE_JS*/")) throw new Error("web/index.html lost its /*PAGE_JS*/ marker");
writeFileSync(join(dist, "index.html"), html.replace("/*PAGE_JS*/", () => js));
console.log("built dist/cli.js and dist/index.html");
