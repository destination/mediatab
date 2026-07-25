/*
 * Test runner for MediaTab.
 *
 * Bundles the real plugin sources with esbuild, aliasing the Vencord/Discord
 * imports to the stubs in tests/stubs, then hands the bundle to node:test.
 * Also verifies the header patch against a real Discord bundle when one has
 * been fetched (see fetch-discord-bundle.mjs).
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const outDir = resolve(here, ".build");

const esbuildPath = resolve(root, "Vencord/node_modules/esbuild/lib/main.js");
if (!existsSync(esbuildPath)) {
    console.error("esbuild not found. Run scripts/setup.sh first (it installs Vencord's deps).");
    process.exit(1);
}
const { build } = await import(esbuildPath);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

await build({
    entryPoints: [
        resolve(root, "plugin/mediaTab/search.ts"),
        resolve(root, "plugin/mediaTab/headerPatch.ts")
    ],
    outdir: outDir,
    outExtension: { ".js": ".mjs" },
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node20",
    logLevel: "warning",
    // Keep these unresolved rather than aliasing them: an alias would inline a
    // second copy of the stubs, and the test file's `__mock` would then be a
    // different object from the one the bundle mutates.
    external: ["@webpack/common", "@utils/Logger"]
});

// esbuild's `alias` rewrites the specifier but `external` keeps it unresolved,
// so rewrite the emitted import paths to the stubs explicitly.
const bundlePath = resolve(outDir, "search.mjs");
let code = readFileSync(bundlePath, "utf8");
code = code
    .replace(/from\s*"@webpack\/common"/g, `from "../stubs/webpack-common.mjs"`)
    .replace(/from\s*"@utils\/Logger"/g, `from "../stubs/logger.mjs"`);
await import("node:fs").then(fs => fs.writeFileSync(bundlePath, code));

console.log("bundled plugin/mediaTab -> tests/.build/\n");

if (!existsSync(resolve(here, ".cache/web.js"))) {
    console.log("note: no cached Discord bundle, so the patch tests will skip.");
    console.log("      run `node tests/fetch-discord-bundle.mjs` to enable them.\n");
}

execFileSync(
    process.execPath,
    ["--test", resolve(here, "search.test.mjs"), resolve(here, "patch.test.mjs")],
    { stdio: "inherit", cwd: here }
);
