# Architecture

How MediaTab is put together, and the reasoning behind the choices that aren't
obvious from the code.

---

## The shape of the thing

```
                    ┌──────────────────────────────────────┐
   header patch ──► │ index.tsx                            │
   context menus ─► │   plugin definition, entry points    │
   chat button ───► └──────────────┬───────────────────────┘
                                   │ openMediaBrowser(channelId, guildId)
                                   ▼
                    ┌──────────────────────────────────────┐
                    │ MediaBrowser.tsx                     │
                    │   filters state, layouts, actions    │
                    └──────────────┬───────────────────────┘
                                   │ createPaginator(...).next(60)
                                   ▼
                    ┌──────────────────────────────────────┐
                    │ search.ts                            │
                    │   one Stream per `has` bucket,        │
                    │   k-way merged, media extracted      │
                    └──────────────┬───────────────────────┘
                                   │ RestAPI.get(/messages/search?…)
                                   ▼
                            Discord's search API
```

Four modules, each with one job:

| File | Responsibility |
|---|---|
| `index.tsx` | The Vencord plugin object: patch, context menus, chat bar button, settings wiring. Nothing about media lives here. |
| `headerPatch.ts` | Only the patch's `find` / `match` / `replace`. Separate so the test suite can run the identical regex against a real Discord bundle. |
| `MediaBrowser.tsx` | All UI and UI state. Knows nothing about HTTP. |
| `search.ts` | All networking and all message→media conversion. Knows nothing about React. |

That split is what makes the search engine testable in plain Node: `search.ts`
imports only `@webpack/common` and `@utils/Logger`, both of which the test
harness stubs.

---

## Getting a button into the channel header

Vencord has official APIs for adding buttons next to the message box, on message
hover, in the member list and in the server list. It has **no** API for the
channel header, so this needs a patch.

Discord's channel header is webpack module `742589`. Minified, the relevant
function is:

```js
function I(e) {
    let { children: t, className: n, channelId: a, guildId: s, /* … */
          toolbar: c, mobileToolbar: I, /* … */ hideSearch: g } = e;
    return jsx(HeaderBar, {
        className: n,
        toolbar: function () {
            if (null == c) return null;
            let e = null != a && !g;
            return r.Fr
                ? I                                   // mobile layout
                : jsxs(i.Fragment, { children: [      // ← the patch target
                      c,                              // the icon toolbar
                      e && !jq(a) ? jsx(SearchBar, { guildId: s, channelId: a }) : null
                  ] });
        }(),
        /* … */
    });
}
```

That `Fragment` wraps exactly `[icon toolbar, search box]`. Replacing it with our
own component gives us a slot between the two — which is precisely where the
button should sit, after the member-list icon and before the search field.

The patch:

```js
find:    'name:"Search",renderLoader:'
match:   /(channelId:(\i),guildId:(\i),)([\s\S]{0,600}?)(\i\.Fragment,\{children:\[)/
replace: (_, head, channelId, guildId, between) =>
            `${head}${between}$self.HeaderToolbar,{vcChannelId:${channelId},vcGuildId:${guildId},children:[`
```

Three deliberate decisions here:

**The `find` string.** `name:"Search",renderLoader:` occurs exactly once in
Discord's entire bundle, and it sits inside the module we want. Vencord `find`
strings should be stable text, not minified identifiers — a lazy-component
declaration with a human-readable `name` is about as stable as it gets. The test
suite asserts the uniqueness rather than trusting it.

**Capturing the variable names.** The wrapper needs the channel id, but a
`Fragment` receives nothing except `children`. Rather than guessing the current
channel from a store — which would be wrong for popouts and sidebar chats — the
regex captures the minified names Discord happened to give `channelId` and
`guildId` in that scope (`a` and `s` today, anything tomorrow) and forwards them
as props. Correct regardless of where the header is rendered.

**No lookbehind.** An earlier version used `(?<=channelId:(\i),…)`. Capturing
and re-emitting `head` instead is equivalent, easier to read, and avoids relying
on variable-length lookbehind support.

The component itself just re-orders children:

```tsx
HeaderToolbar({ vcChannelId, vcGuildId, children }) {
    const list = Array.isArray(children) ? children : [children];
    return <>
        {list[0]}                        {/* Discord's icon toolbar */}
        <ErrorBoundary noop>             {/* our button, isolated */}
            <HeaderButton channelId={vcChannelId} guildId={vcGuildId ?? null} />
        </ErrorBoundary>
        {list.slice(1)}                  {/* the search box */}
    </>;
}
```

`ErrorBoundary noop` matters: if the button ever throws, it renders nothing
instead of taking the whole channel header down with it.

### Why there are three entry points

A patch is the only way to reach the header, and patches are the one part of a
Vencord plugin that a Discord update can silently kill. The context menu item
and the chat bar button use official APIs that don't patch anything, so **if the
patch ever stops matching, the plugin still works** — the user just reaches it a
different way. That's the reason the context menu entry exists at all.

### The button is hand-rolled

Discord's own header icons use a `HeaderBarIcon` component that Vencord finds
with a webpack filter. That filter is currently stale — `VencordToolbox` looks
for `position:"bottom"`, which the shipping component no longer contains — so
depending on it would mean inheriting a broken lookup. The button is instead a
plain `<button>` styled with Discord's CSS variables
(`--interactive-normal` / `--interactive-hover` / `--interactive-active`) plus a
Vencord `Tooltip`. Visually identical, no webpack dependency to rot.

---

## Finding the media

### The endpoints

Discord's own client, verified from its bundle:

```js
SEARCH_GUILD:   guildId   => `/guilds/${guildId}/messages/search`
SEARCH_CHANNEL: channelId => `/channels/${channelId}/messages/search`
```

DMs and group DMs use the channel endpoint. Guild channels use the guild
endpoint with a `channel_id` parameter to narrow it — which is also how "whole
server" works, by simply omitting that parameter.

Full parameter reference: [DISCORD-SEARCH-API.md](DISCORD-SEARCH-API.md).

### Why one request per media type

Discord's own media tab issues `has=image&has=video`. Whether repeated `has`
values are OR-ed or AND-ed is not documented, and getting it wrong the AND way
would silently return almost nothing (few messages contain both an image *and* a
video).

So each `has` value gets its own request, and the results are merged
client-side:

```js
All    → image, video, file, sound, link   (5 requests per page)
Images → image
Videos → video
GIFs   → image, embed                       (gif attachments + gifv embeds)
Audio  → sound
Files  → file
Links  → link
```

Correct under either semantics, at the cost of more requests on the **All** tab.
The default tab is Images precisely because it's a single stream.

### Request pacing

All search requests — across every bucket and every paginator — go through one
queue with a 350ms minimum gap, so the plugin never has more than one search in
flight:

```ts
function paced<T>(send: () => Promise<T>): Promise<T> {
    const result = queue.then(async () => {
        const wait = requestGapMs - (Date.now() - lastRequestAt);
        if (wait > 0) await sleep(wait);
        lastRequestAt = Date.now();
        return send();
    });
    queue = result.catch(() => undefined);
    return result;
}
```

Two reasons. It's the best defence against rate limiting, and Discord's own
client only ever has one search running, because a human triggered it — five
simultaneous searches is a traffic pattern no human produces. See
[RULES-AND-RISK.md](RULES-AND-RISK.md).

The retry logic is a loop rather than recursion for a specific reason: a
recursive retry would call `paced()` from *inside* a task already queued on the
chain, and wait forever for itself. The loop keeps each attempt as its own
queue entry.

The cost is the All tab taking ~2.5s for its first page instead of ~0.5s.
Single-type tabs are one request per page and unaffected — which is why the
default tab is Images.

### The merge

Each bucket is a `Stream` with its own buffer and cursor. `Paginator.next(n)`
repeatedly:

1. refills any stream whose buffer is empty but which isn't finished,
   **sequentially**, never in parallel,
2. compares the head item of every stream,
3. takes whichever sorts first for the current sort order,
4. skips it if its id has already been emitted.

A k-way merge, so **All** stays correctly ordered by date across buckets rather
than showing all images then all videos. Deduplication matters because buckets
overlap — a GIF attachment satisfies both `has=image` and `has=embed`.

### Pagination past Discord's ceiling

`offset` is capped at 9975 with `limit` 25, i.e. 10,000 results. Beyond that,
offsets stop working. Each stream therefore switches strategies:

```
offset 0, 25, 50, … 9975   then   max_id = <last seen id>, no offset
```

`max_id` / `min_id` keyset paging has no ceiling. `min_id` is used instead when
sorting oldest-first. The same two parameters also implement the date-range
filter, converted from dates with `SnowflakeUtils.fromTimestamp`. The switchover
is covered by a test that walks a mocked 10,000+ result set.

### Extracting media from a message

Search returns groups of messages for context; the one with `hit: true` is the
actual result. From it:

- **Attachments** → classified by `content_type` first, then by file extension
  as a fallback, into image / gif / video / audio / file. Spoilers are detected
  from both the `spoiler` flag and the `SPOILER_` filename prefix.
- **Embeds** → `gifv` becomes a GIF, `video` a video, anything with an
  `image`/`thumbnail` an image. Article and link embeds become link items, but
  only when the active tab wants links.
- **Stickers** → built into `media.discordapp.net/stickers/<id>.<ext>` URLs.
  Lottie stickers are skipped since they can't render as an image.
- **Bare URLs** in the message body → link items, but only if the message
  produced nothing else, so an embedded link isn't listed twice.

Because the API's buckets are coarser than the UI's tabs, everything is then
re-filtered client-side: the `has=video` bucket can return a message whose media
includes an image, and that image shouldn't appear under **Videos**.

### Thumbnails

`proxy_url` points at `media.discordapp.net`, which resizes on demand. The
plugin sets `width`, `height` and `format=webp` while **preserving the existing
`ex` / `is` / `hm` signature parameters** — dropping those yields a 403. Sizing
targets 2× the tile for retina, never upscales past the original, and asks for
`format=jpeg` on videos to get a still frame.

This is the difference between a 200-tile grid downloading a few megabytes
versus a few hundred.

---

## The browser UI

State lives in `MediaBrowser`, with `filters` as the single object that drives
everything. A `useEffect` on `filters` aborts the in-flight paginator, creates a
fresh one, clears the list and loads the first batch — so any filter change is a
clean restart with no interleaved results.

Details worth knowing:

- **Text, date and extension inputs are debounced 450ms** into `filters`, so
  typing doesn't fire a request per keystroke. The dropdowns and tabs apply
  immediately.
- **Race protection**: `loadMore` captures the paginator it started with and
  discards the response if `paginator.current` has since changed.
- **Infinite scroll** hooks `Modal`'s own `onScroll` and `scrollerRef`, loading
  more within 600px of the bottom, with a **Load more** button as a fallback.
- **Table sorting is client-side** over what's loaded, not a re-query. Sorting
  by size server-side isn't possible anyway — Discord only sorts by timestamp or
  relevance. The server-side sort defaults to newest first.
- **Grid columns**: a fixed count uses `repeat(N, minmax(0, 1fr))`, while
  "Fit to width" uses `repeat(auto-fill, minmax(<tileSize>px, 1fr))`. Tiles get
  `aspect-ratio: 1` so both modes stay square. Thumbnail requests are sized from
  the resulting approximate tile width, so a 10-per-row grid doesn't fetch
  400px-wide images.
- **The lightbox** is Discord's own `openMediaModal`, handed every viewable item
  in the current result set plus the clicked index, so arrow keys walk the whole
  gallery. Width and height are always supplied (falling back to 1920×1080) so
  the plugin doesn't need Vencord's `DynamicImageModalAPI` enabled.

All styling uses Discord's CSS custom properties, so themes and light mode work
without special cases.

---

## Error handling

| Situation | Behaviour |
|---|---|
| 429 rate limited | Waits `retry_after` + 250ms, retries up to 4 times |
| 202 guild still indexing | Waits `retry_after`, retries up to 6 times |
| 403 no permission | Fails immediately, shows "You don't have permission to search here." |
| Any other error | Logged via Vencord's `Logger`, generic message in the modal |
| Broken thumbnail | Falls back to a file tile showing the extension |
| Button throws | `ErrorBoundary noop` renders nothing, header survives |
| Download fails | Toast naming the file, error logged |

Retries are covered by tests, including that a 403 is *not* retried.
