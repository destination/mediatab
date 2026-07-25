/*
 * Downloads Discord's main web bundle so tests/patch.test.mjs can verify the
 * header patch against code Discord actually ships today.
 *
 *   node tests/fetch-discord-bundle.mjs
 *
 * Writes tests/.cache/web.js. Nothing else in the project needs network access.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cacheDir = resolve(here, ".cache");
const out = resolve(cacheDir, "web.js");

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

console.log("fetching https://discord.com/app …");
const html = await fetch("https://discord.com/app", { headers: { "user-agent": UA } }).then(r => r.text());

// the entry bundle is the one literally named web.<hash>.js
const match = html.match(/\/assets\/(web\.[0-9a-f]+\.js)/);
if (!match) {
    console.error("could not find the web bundle in discord.com/app - Discord may have changed its markup");
    process.exit(1);
}

const url = `https://discord.com/assets/${match[1]}`;
console.log(`fetching ${url} …`);
const js = await fetch(url, { headers: { "user-agent": UA } }).then(r => r.text());

mkdirSync(cacheDir, { recursive: true });
writeFileSync(out, js);

console.log(`wrote ${out} (${(js.length / 1e6).toFixed(1)} MB, from ${match[1]})`);
if (!existsSync(out)) process.exit(1);
