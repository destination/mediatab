/*
 * Verifies MediaTab's channel-header patch against a real Discord bundle.
 *
 * Run `node tests/fetch-discord-bundle.mjs` first; without the cached bundle
 * these tests skip rather than fail, so the suite still works offline.
 *
 * This is the test that actually matters for the button showing up: a Vencord
 * patch that doesn't match is silently dead code, so we check that the `find`
 * is unique, the regex matches exactly once, and the rewritten module is still
 * valid JavaScript with the children in the order our component expects.
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { HEADER_PATCH } from "./.build/headerPatch.mjs";

const here = dirname(fileURLToPath(import.meta.url));

// esbuild is used purely as a JS parser for the syntax check below. It never
// evaluates the patched code, which is what a `new Function(...)` check would
// risk doing with third-party bundle contents.
const { transformSync } = await import(resolve(here, "../Vencord/node_modules/esbuild/lib/main.js"));

const bundlePath = resolve(here, ".cache/web.js");
const skip = existsSync(bundlePath)
    ? false
    : "no cached Discord bundle - run `node tests/fetch-discord-bundle.mjs`";

const bundle = skip ? "" : readFileSync(bundlePath, "utf8");

/** Vencord expands `\i` in patch regexes to this before matching. */
function canonicalize(regex) {
    return new RegExp(regex.source.replace(/\\i/g, "[A-Za-z_$][\\w$]*"), regex.flags);
}

/** The slice of the bundle Vencord would hand to this patch. */
function targetModule() {
    const idx = bundle.indexOf(HEADER_PATCH.find);
    const start = bundle.lastIndexOf("(e,t,n){", idx);
    return bundle.slice(start, idx + 3000);
}

test("the find string is unique across Discord's bundle", { skip }, () => {
    const hits = bundle.split(HEADER_PATCH.find).length - 1;
    assert.equal(hits, 1, `find matched ${hits} times; it must identify exactly one module`);
});

test("the match regex hits exactly once inside that module", { skip }, () => {
    const re = canonicalize(HEADER_PATCH.match);
    const hits = [...targetModule().matchAll(new RegExp(re.source, "g"))];
    assert.equal(hits.length, 1, `expected 1 match, got ${hits.length}`);
});

test("the match captures the channelId and guildId variable names", { skip }, () => {
    const [, , channelId, guildId] = targetModule().match(canonicalize(HEADER_PATCH.match));

    assert.match(channelId, /^[A-Za-z_$][\w$]*$/);
    assert.match(guildId, /^[A-Za-z_$][\w$]*$/);
    assert.notEqual(channelId, guildId);
});

test("the patched module is still valid JavaScript", { skip }, () => {
    const patched = targetModule().replace(canonicalize(HEADER_PATCH.match), HEADER_PATCH.replace);

    const start = patched.indexOf("function I(e){");
    const end = patched.indexOf("function f(e){", start);
    assert.ok(start >= 0 && end > start, "could not isolate the HeaderBar function");

    const fn = patched.slice(start, end);
    assert.doesNotThrow(
        () => transformSync(fn, { loader: "js" }),
        "patched output is not syntactically valid JavaScript"
    );
});

test("our component replaces the Fragment and keeps [toolbar, searchBar] order", { skip }, () => {
    const patched = targetModule().replace(canonicalize(HEADER_PATCH.match), HEADER_PATCH.replace);
    const idx = patched.indexOf("$self.HeaderToolbar");

    assert.ok(idx > 0, "$self.HeaderToolbar was not injected");

    const injected = patched.slice(idx, idx + 200);
    assert.match(injected, /^\$self\.HeaderToolbar,\{vcChannelId:[A-Za-z_$][\w$]*,vcGuildId:[A-Za-z_$][\w$]*,children:\[/);
    // the first child must still be the original toolbar variable, because
    // HeaderToolbar renders children[0] before our icon
    assert.match(injected, /children:\[[A-Za-z_$][\w$]*,/);
    // and no stray Fragment should be left behind in the same expression
    assert.ok(!injected.slice(0, 60).includes("Fragment"), "the Fragment was not fully replaced");
});
