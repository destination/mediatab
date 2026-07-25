# Research notes

How the unknowns in this project were pinned down. Kept because the method is
reusable — most of the useful facts about Discord's client are not documented
anywhere and have to be read out of the shipping bundle.

---

## The questions that needed answering

1. How do you build and load a custom Vencord plugin at all?
2. How do you get a button into the **channel header** specifically, where
   Vencord has no API?
3. How do you enumerate all media in a channel or server?
4. What are the search endpoint's real parameters and limits?
5. Which Vencord components and helpers are actually available in 1.14.16?

Docs answered 1 and partly 5. Everything else came from source.

---

## Reading Discord's bundle

The technique that made the difference. Discord's client is minified but not
obfuscated: string literals, i18n keys, prop names and endpoint tables all
survive. So you can read it.

```bash
# the entry bundle is the one literally named web.<hash>.js
curl -sL -A "Mozilla/5.0 …" https://discord.com/app -o app.html
grep -oE 'src="/assets/[^"]+"' app.html

curl -s --compressed "https://discord.com/assets/web.<hash>.js" -o web.js   # ~11 MB
```

Then grep with context. `node -e` beats `grep` here, because the whole file is
essentially one line and you want a character window, not a line:

```bash
node -e '
const s = require("fs").readFileSync("web.js", "utf8");
const i = s.indexOf("messages/search");
console.log(s.slice(i - 600, i + 400));
'
```

`tests/fetch-discord-bundle.mjs` automates the download; `docs/MAINTENANCE.md`
has ready-made snippets for the specific lookups this project cares about.

### A dead end worth recording

The first attempt tried to download **all** lazy chunks, by extracting the
webpack chunk-hash map from `web.js` and fetching all 4,130 entries. 4,078 of
them came back as 404 HTML pages.

The cause: the map was extracted with a regex over the whole file, which matched
an occurrence inside a **string literal** — an embedded copy of a runtime for a
different build, whose hashes are not live. The real map is the single
`(…)[e]+".js"` occurrence outside of any string.

The lesson is simpler than the fix: **the code that matters is in the eager
bundles.** `web.js` plus the ~200 scripts referenced from `/app` was enough for
every question here. Chasing lazy chunks wasted about ten minutes and 175 MB.

---

## Question 2: the channel header

Vencord's own plugins were the starting point. `grep -rni toolbar src/plugins/`
turned up `showHiddenChannels`, which patches
`find: "Missing channel in Channel.renderHeaderToolbar"`.

That string does **not** exist in the current bundle. Neither does
`controlButtonWrapper`, the `find` used by an open PR that adds a header button.
So both were dead ends — a good reminder that copying a `find` from an existing
plugin is not the same as verifying it.

Searching for `toolbar:` with context found the real thing at offset ~4931724:

```js
function I(e) {
    let { children: t, className: n, channelId: a, guildId: s, /* … */
          toolbar: c, mobileToolbar: I, hideSearch: g } = e;
    return jsx(HeaderBar, {
        toolbar: function () {
            if (null == c) return null;
            let e = null != a && !g;
            return r.Fr ? I : jsxs(i.Fragment, { children: [c, e && !jq(a) ? jsx(SearchBar, …) : null] });
        }(),
        …
    });
}
```

A Fragment wrapping exactly `[icon toolbar, search box]` — the ideal injection
point, and it explains where the button lands visually.

Uniqueness was then checked properly rather than assumed:

```
"name:\"Search\",renderLoader:"   1 hit   ← chosen as the find
"mobileToolbar:"                  1 hit
"hideSearch:"                     1 hit
".HEADER_BAR_BADGE_BOTTOM"        4 hits  ← too common to use as a find
```

and the module containing the chosen `find` was confirmed to hold exactly one
`.Fragment,{children:[`.

### A component filter that has already rotted

`VencordToolbox` finds Discord's header icon with:

```ts
findComponentByCodeLazy(".HEADER_BAR_BADGE_BOTTOM,", 'position:"bottom"')
```

Extracting that component from the bundle and testing the filter strings:

```
".HEADER_BAR_BADGE_BOTTOM,"  present
"tooltipPosition:"           present
"badgePosition:"             present
"position:\"bottom\""        ABSENT
"iconBadge"                  ABSENT
```

So that lookup no longer matches, and the PR's filter (`.iconBadge,"top"`) is
stale too. Rather than depend on either, MediaTab renders its own `<button>`
styled with Discord's CSS variables. One fewer thing that can rot.

---

## Questions 3 and 4: the search API

Discord's own endpoint table, read straight out of the bundle:

```js
SEARCH_GUILD:   e => `/guilds/${e}/messages/search`
SEARCH_CHANNEL: e => `/channels/${e}/messages/search`
```

Better still, searching for `include_nsfw` landed in Discord's `SearchStore`
module, which contains the **tab → filter mapping its own media tab uses**:

```js
u = { sort_by: "timestamp", sort_order: "desc" };
_ = {
    1: { has: ["image", "video"] },   // MEDIA
    3: { has: ["file"] },             // FILES
    0: {},                            // MESSAGES
    2: { has: ["link"] },             // LINKS
    4: { pinned: true }               // PINS
};
```

That is the reference implementation for the feature being built, taken from the
client itself.

Searching for `attachment_extension` found the module mapping every search filter
to its `queryKey`, giving authoritative parameter names: `content`, `author_id`,
`mentions`, `has`, `link_hostname`, `attachment_extension`,
`attachment_filename`, `pinned`, `min_id`, `max_id`, `include_nsfw`. The same
module shows date filters being converted with `SnowflakeUtils.fromTimestamp`,
which is where MediaTab's date range implementation comes from.

Limits (`limit` ≤ 25, `offset` ≤ 9975) came from community documentation and
drove the keyset-pagination fallback.

### The one thing that could not be verified

Whether repeated `has` parameters are OR-ed or AND-ed. Discord's client sends
`has=image&has=video` for its media tab, which strongly implies OR — AND would
return almost nothing. But "strongly implies" isn't verification, and being wrong
would fail silently.

So the design sidesteps it: one request per `has` value, merged client-side.
Correct either way. There's a test asserting that no request ever carries more
than one `has`, so the decision can't be accidentally undone.

---

## Question 5: Vencord's surface

Straight from the checkout, which is far more reliable than any guide:

```bash
grep -n "export" Vencord/src/webpack/common/components.ts   # components
grep -n "export" Vencord/src/webpack/common/stores.ts       # stores
grep -n "^export" Vencord/src/webpack/common/utils.ts       # RestAPI, routers, …
grep -n "^export function" Vencord/src/utils/discord.tsx    # helpers
sed -n '1,140p' Vencord/packages/discord-types/src/components/Modal.d.ts
```

Reading `src/plugins/serverInfo/GuildInfoModal.tsx` gave the current modal
idiom in one file, which is what `MediaBrowser.tsx` follows.

Two things `pnpm testTsc` caught that the docs would not have:

- `ModalProps` has **no** `className`
- the `Button` from `@webpack/media/common` is a compat shim without
  `Looks.OUTLINED`; the current component is `@components/Button` with
  `variant` / `size` props

---

## Verification, rather than trust

Every load-bearing assumption ended up as a test:

| Assumption | How it's checked |
|---|---|
| The `find` identifies exactly one module | `patch.test.mjs`, against the live bundle |
| The regex matches exactly once | same |
| The rewrite produces valid JS | same, parsed with esbuild |
| Children order stays `[toolbar, search]` | same |
| Endpoints and parameters are right | `search.test.mjs` asserts request URLs |
| `has` is never sent twice in one request | explicit test |
| Offset never exceeds 9975 | pagination test over 10,000+ results |
| Signature params survive resizing | thumbnail test |
| 403 isn't retried, 429 and 202 are | retry tests |

The plugin also builds, typechecks and lints clean against Vencord 1.14.16.

What remains genuinely unverified: behaviour against Discord's live API with a
real token, and the React layer's rendering. Both need a running client.

---

## If you do this again

1. **Download the bundle first.** Half an hour of grepping `web.js` beats a day
   of guessing at regexes.
2. **Don't trust an existing plugin's `find`.** Two of the three found in this
   project's research were already stale. Check every string against the current
   bundle.
3. **Don't trust component filters either.** Verify each string, or avoid the
   dependency.
4. **Look for how Discord does it.** The client contains its own media tab's
   filter definitions. Reading them beat designing from scratch.
5. **Skip the lazy chunks** unless the eager bundles genuinely don't have it.
6. **Put the patch in its own module** so a test can import the exact same regex.
   That single choice is what makes the patch verifiable rather than hopeful.
