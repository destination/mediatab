/*
 * Offline tests for MediaTab's search engine.
 *
 * search.ts is bundled with esbuild first (see run.mjs), with @webpack/common
 * and @utils/Logger swapped for the stubs in tests/stubs. That means these
 * tests run the real extraction, query-building and pagination code — not a
 * reimplementation of it.
 */

import assert from "node:assert/strict";
import test from "node:test";

import { __setRequestGap, createPaginator, extractItems, participantsOf, resized, thumbnailFor } from "./.build/search.mjs";
import { __mock } from "./stubs/webpack-common.mjs";

// The plugin paces real requests 350ms apart so it never has more than one
// search in flight. That would make this suite take minutes, so turn the gap
// off here; the pacing behaviour itself is asserted separately below.
__setRequestGap(0);

// enum values, duplicated here so the test doesn't depend on the const enum
const Kind = {
    Image: "image", Video: "video", Gif: "gif", Audio: "audio",
    File: "file", Link: "link", Sticker: "sticker"
};
const Filter = {
    All: "all", Images: "images", Videos: "videos", Gifs: "gifs",
    Audio: "audio", Files: "files", Links: "links"
};
const Sort = { Newest: "newest", Oldest: "oldest", Relevance: "relevance" };
const Scope = { Channel: "channel", Guild: "guild" };

const baseFilters = {
    scope: Scope.Channel,
    filter: Filter.All,
    content: "",
    authorIds: [],
    sort: Sort.Newest,
    after: null,
    before: null,
    extension: "",
    pinnedOnly: false
};

const AUTHOR = { id: "42", username: "minh", global_name: "Minh", avatar: "abc123" };

function msg(overrides = {}) {
    return {
        id: overrides.id ?? "100",
        channel_id: "chan1",
        timestamp: overrides.timestamp ?? "2026-07-01T12:00:00.000Z",
        content: "",
        hit: true,
        author: AUTHOR,
        attachments: [],
        embeds: [],
        ...overrides
    };
}

function attachment(overrides = {}) {
    return {
        id: "a1",
        filename: "photo.png",
        size: 2048,
        url: "https://cdn.discordapp.com/attachments/1/2/photo.png?ex=1&is=2&hm=3",
        proxy_url: "https://media.discordapp.net/attachments/1/2/photo.png?ex=1&is=2&hm=3",
        content_type: "image/png",
        width: 800,
        height: 600,
        ...overrides
    };
}

/** one search response page containing the given messages, each as its own hit group */
function page(messages, total = messages.length) {
    return { total_results: total, messages: messages.map(m => [m]) };
}

// ─────────────────────────────────────────────────── media extraction tests ──

test("extracts an image attachment with all its metadata", () => {
    const [item] = extractItems(msg({ attachments: [attachment()] }), null, false);

    assert.equal(item.kind, Kind.Image);
    assert.equal(item.filename, "photo.png");
    assert.equal(item.size, 2048);
    assert.equal(item.width, 800);
    assert.equal(item.height, 600);
    assert.equal(item.authorName, "Minh");
    assert.equal(item.authorId, "42");
    assert.equal(item.messageId, "100");
    assert.equal(item.timestamp, Date.parse("2026-07-01T12:00:00.000Z"));
    assert.equal(item.fromEmbed, false);
    assert.match(item.authorAvatar, /avatars\/42\/abc123\.png/);
});

test("classifies attachments by content type and by extension", () => {
    const cases = [
        [attachment({ content_type: "image/gif", filename: "a.gif" }), Kind.Gif],
        [attachment({ content_type: undefined, filename: "a.gif" }), Kind.Gif],
        [attachment({ content_type: "video/mp4", filename: "a.mp4" }), Kind.Video],
        [attachment({ content_type: undefined, filename: "clip.webm" }), Kind.Video],
        [attachment({ content_type: "audio/mpeg", filename: "a.mp3" }), Kind.Audio],
        [attachment({ content_type: undefined, filename: "song.flac" }), Kind.Audio],
        [attachment({ content_type: "application/pdf", filename: "a.pdf" }), Kind.File],
        [attachment({ content_type: undefined, filename: "archive.zip" }), Kind.File],
        [attachment({ content_type: undefined, filename: "pic.JPEG" }), Kind.Image]
    ];

    for (const [att, expected] of cases) {
        const [item] = extractItems(msg({ attachments: [att] }), null, false);
        assert.equal(item.kind, expected, `${att.filename} (${att.content_type}) should be ${expected}`);
    }
});

test("detects spoilers from both the flag and the filename prefix", () => {
    const [byFlag] = extractItems(msg({ attachments: [attachment({ spoiler: true })] }), null, false);
    const [byName] = extractItems(msg({ attachments: [attachment({ filename: "SPOILER_x.png" })] }), null, false);
    const [plain] = extractItems(msg({ attachments: [attachment()] }), null, false);

    assert.equal(byFlag.spoiler, true);
    assert.equal(byName.spoiler, true);
    assert.equal(plain.spoiler, false);
});

test("extracts multiple attachments from one message with unique ids", () => {
    const items = extractItems(msg({
        attachments: [attachment({ filename: "a.png" }), attachment({ filename: "b.png" })]
    }), null, false);

    assert.equal(items.length, 2);
    assert.notEqual(items[0].id, items[1].id);
});

test("treats a gifv embed as a GIF and a video embed as a video", () => {
    const gifv = extractItems(msg({
        embeds: [{
            type: "gifv",
            url: "https://tenor.com/view/abc",
            video: { url: "https://c.tenor.com/x.mp4", proxy_url: "https://media.tenor.co/x.mp4", width: 320, height: 240 }
        }]
    }), null, false);
    assert.equal(gifv[0].kind, Kind.Gif);
    assert.equal(gifv[0].hostname, "tenor.com");
    assert.equal(gifv[0].fromEmbed, true);

    const video = extractItems(msg({
        embeds: [{ type: "video", url: "https://youtube.com/watch?v=1", video: { url: "https://x/v.mp4", proxy_url: "https://x/v.mp4" } }]
    }), null, false);
    assert.equal(video[0].kind, Kind.Video);
    assert.equal(video[0].hostname, "youtube.com");
});

test("returns link items for article embeds only when links are wanted", () => {
    const message = msg({
        content: "check this out https://example.com/post",
        embeds: [{ type: "article", url: "https://example.com/post", title: "A Post" }]
    });

    assert.equal(extractItems(message, null, false).length, 0);

    const [link] = extractItems(message, null, true);
    assert.equal(link.kind, Kind.Link);
    assert.equal(link.url, "https://example.com/post");
    assert.equal(link.hostname, "example.com");
    assert.equal(link.title, "A Post");
});

test("falls back to bare urls in the message body when there is no embed", () => {
    const items = extractItems(msg({ content: "a https://a.example/x and https://b.example/y" }), null, true);

    assert.equal(items.length, 2);
    assert.deepEqual(items.map(i => i.hostname), ["a.example", "b.example"]);
    assert.equal(items[0].kind, Kind.Link);
});

test("does not duplicate a bare url that already produced an embed item", () => {
    const items = extractItems(msg({
        content: "https://example.com/p",
        embeds: [{ type: "article", url: "https://example.com/p", title: "P" }]
    }), null, true);

    assert.equal(items.length, 1);
});

test("extracts png/apng/gif stickers and skips lottie", () => {
    const png = extractItems(msg({ sticker_items: [{ id: "9", name: "wave", format_type: 1 }] }), null, false);
    assert.equal(png[0].kind, Kind.Sticker);
    assert.match(png[0].url, /stickers\/9\.png$/);

    const gif = extractItems(msg({ sticker_items: [{ id: "9", name: "wave", format_type: 4 }] }), null, false);
    assert.match(gif[0].url, /stickers\/9\.gif$/);

    const lottie = extractItems(msg({ sticker_items: [{ id: "9", name: "wave", format_type: 3 }] }), null, false);
    assert.equal(lottie.length, 0);
});

test("carries the nsfw flag through from the channel", () => {
    __mock.reset();
    __mock.channels.set("chan1", { id: "chan1", nsfw: true });
    const [item] = extractItems(msg({ attachments: [attachment()] }), null, false);
    assert.equal(item.nsfw, true);
    __mock.reset();
});

// ───────────────────────────────────────────────────────── thumbnail tests ──

test("resizing preserves the cdn signature query params", () => {
    const out = resized("https://media.discordapp.net/x.png?ex=1&is=2&hm=3", 280, 210);
    const url = new URL(out);

    assert.equal(url.searchParams.get("ex"), "1");
    assert.equal(url.searchParams.get("is"), "2");
    assert.equal(url.searchParams.get("hm"), "3");
    assert.equal(url.searchParams.get("width"), "280");
    assert.equal(url.searchParams.get("height"), "210");
    assert.equal(url.searchParams.get("format"), "webp");
});

test("thumbnails keep aspect ratio and ask for a still frame for videos", () => {
    const image = {
        kind: Kind.Image, proxyUrl: "https://media.discordapp.net/x.png", width: 1000, height: 500
    };
    const url = new URL(thumbnailFor(image, 140));
    // 280px target on the long edge -> 280x140
    assert.equal(url.searchParams.get("width"), "280");
    assert.equal(url.searchParams.get("height"), "140");

    const video = { kind: Kind.Video, proxyUrl: "https://media.discordapp.net/v.mp4", width: null, height: null };
    assert.equal(new URL(thumbnailFor(video, 140)).searchParams.get("format"), "jpeg");
});

test("never upscales a small image past its native size", () => {
    const tiny = { kind: Kind.Image, proxyUrl: "https://media.discordapp.net/x.png", width: 64, height: 64 };
    assert.equal(new URL(thumbnailFor(tiny, 200)).searchParams.get("width"), "64");
});

// ────────────────────────────────────────────────────── query building tests ──

async function firstRequest(filters, { channelId = "chan1", guildId = null, pages = [page([msg({ attachments: [attachment()] })])] } = {}) {
    __mock.reset();
    __mock.responses = pages;
    const pager = createPaginator(channelId, guildId, filters);
    await pager.next(1);
    return __mock.requests[0];
}

test("a DM search hits the channel endpoint", async () => {
    const url = await firstRequest({ ...baseFilters, filter: Filter.Images });
    assert.match(url, /^\/channels\/chan1\/messages\/search\?/);
});

test("a guild search hits the guild endpoint and scopes to the channel", async () => {
    const url = await firstRequest({ ...baseFilters, filter: Filter.Images }, { guildId: "guild9" });
    assert.match(url, /^\/guilds\/guild9\/messages\/search\?/);
    assert.match(url, /channel_id=chan1/);
});

test("whole-server scope drops the channel_id restriction", async () => {
    const url = await firstRequest({ ...baseFilters, filter: Filter.Images, scope: Scope.Guild }, { guildId: "guild9" });
    assert.match(url, /^\/guilds\/guild9\/messages\/search\?/);
    assert.ok(!url.includes("channel_id="), url);
});

test("sends the documented parameters, within Discord's limits", async () => {
    const url = await firstRequest({ ...baseFilters, filter: Filter.Images });
    const q = new URLSearchParams(url.split("?")[1]);

    assert.equal(q.get("limit"), "25", "Discord caps search limit at 25");
    assert.equal(q.get("sort_by"), "timestamp");
    assert.equal(q.get("sort_order"), "desc");
    assert.equal(q.get("has"), "image");
    assert.equal(q.get("offset"), "0");
    assert.equal(q.get("include_nsfw"), "true");
});

test("maps each filter tab to the right has buckets", async () => {
    const buckets = async filter => {
        __mock.reset();
        __mock.responses = [];
        const pager = createPaginator("chan1", null, { ...baseFilters, filter });
        await pager.next(1);
        return __mock.requests.map(u => new URLSearchParams(u.split("?")[1]).get("has")).sort();
    };

    assert.deepEqual(await buckets(Filter.Images), ["image"]);
    assert.deepEqual(await buckets(Filter.Videos), ["video"]);
    assert.deepEqual(await buckets(Filter.Audio), ["sound"]);
    assert.deepEqual(await buckets(Filter.Files), ["file"]);
    assert.deepEqual(await buckets(Filter.Links), ["link"]);
    assert.deepEqual(await buckets(Filter.Gifs), ["embed", "image"]);
    assert.deepEqual(await buckets(Filter.All), ["file", "image", "link", "sound", "video"]);
});

test("never has more than one search in flight, and spaces requests out", async () => {
    __setRequestGap(60);
    try {
        __mock.reset();
        let inFlight = 0;
        let maxInFlight = 0;
        const starts = [];

        // wrap the stub so we can observe concurrency
        const { RestAPI } = await import("./stubs/webpack-common.mjs");
        const original = RestAPI.get;
        RestAPI.get = async args => {
            starts.push(Date.now());
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            try {
                await new Promise(r => setTimeout(r, 5));
                return await original(args);
            } finally {
                inFlight--;
            }
        };

        try {
            __mock.responses = [
                page([msg({ attachments: [attachment()] })]),
                page([msg({ id: "2", attachments: [attachment({ filename: "v.mp4", content_type: "video/mp4" })] })]),
                page([]), page([]), page([])
            ];
            const pager = createPaginator("chan1", null, { ...baseFilters, filter: Filter.All });
            await pager.next(10);
        } finally {
            RestAPI.get = original;
        }

        // This is the assertion that matters and it's fully deterministic:
        // the paced queue must serialise everything.
        assert.equal(maxInFlight, 1, "the plugin must never run two searches at once");
        assert.ok(starts.length >= 2, "expected several requests");

        // Wall-clock spacing gets a loose threshold on purpose. The queue is
        // module-level state shared with every other test in this file, and
        // timer granularity under load isn't exact, so demanding the full gap
        // makes this flaky. Half the gap still fails loudly if pacing is
        // removed, since unpaced requests land ~0ms apart.
        const floor = 60 / 2;
        for (let i = 1; i < starts.length; i++) {
            const gap = starts[i] - starts[i - 1];
            assert.ok(gap >= floor, `requests ${i - 1}→${i} were only ${gap}ms apart, expected >= ${floor}ms`);
        }
    } finally {
        __setRequestGap(0);
    }
});

test("each has bucket is a separate request, never one request with repeated has", async () => {
    __mock.reset();
    __mock.responses = [];
    const pager = createPaginator("chan1", null, { ...baseFilters, filter: Filter.All });
    await pager.next(1);

    assert.equal(__mock.requests.length, 5, "one request per bucket");
    for (const url of __mock.requests) {
        const hasValues = new URLSearchParams(url.split("?")[1]).getAll("has");
        assert.equal(hasValues.length, 1, `expected a single has param, got ${hasValues}`);
    }
});

test("passes through text, authors, extension, pinned and sort order", async () => {
    const url = await firstRequest({
        ...baseFilters,
        filter: Filter.Images,
        content: "  hello  ",
        authorIds: ["1", "2"],
        extension: ".PNG",
        pinnedOnly: true,
        sort: Sort.Oldest
    });
    const q = new URLSearchParams(url.split("?")[1]);

    assert.equal(q.get("content"), "hello", "content is trimmed");
    assert.deepEqual(q.getAll("author_id"), ["1", "2"]);
    assert.equal(q.get("attachment_extension"), "PNG", "leading dot is stripped");
    assert.equal(q.get("pinned"), "true");
    assert.equal(q.get("sort_order"), "asc");
});

test("relevance sort switches sort_by", async () => {
    const url = await firstRequest({ ...baseFilters, filter: Filter.Images, sort: Sort.Relevance });
    assert.equal(new URLSearchParams(url.split("?")[1]).get("sort_by"), "relevance");
});

test("date filters become min_id / max_id snowflakes", async () => {
    const after = Date.parse("2026-01-01T00:00:00Z");
    const before = Date.parse("2026-06-30T23:59:59Z");
    const url = await firstRequest({ ...baseFilters, filter: Filter.Images, after, before });
    const q = new URLSearchParams(url.split("?")[1]);

    const DISCORD_EPOCH = 1420070400000n;
    const tsOf = id => Number((BigInt(id) >> 22n) + DISCORD_EPOCH);

    assert.equal(tsOf(q.get("min_id")), after);
    assert.equal(tsOf(q.get("max_id")), before);
});

// ─────────────────────────────────────────────────────────── pagination tests ──

/** 25 messages, newest first, spaced a minute apart, starting at `startId` */
function fullPage(startId, startTs, step = -60_000) {
    const messages = [];
    for (let i = 0; i < 25; i++) {
        messages.push(msg({
            id: String(startId + i),
            timestamp: new Date(startTs + i * step).toISOString(),
            attachments: [attachment({ filename: `f${startId + i}.png` })]
        }));
    }
    return page(messages, 500);
}

test("advances the offset until Discord's cap, then switches to keyset paging", async () => {
    __mock.reset();
    const ts = Date.parse("2026-07-01T00:00:00Z");
    // 9975 is the last legal offset, so 400 pages exhausts offset paging;
    // ask for more than that so the switch to keyset paging actually happens
    for (let p = 0; p < 410; p++) __mock.responses.push(fullPage(1000 + p * 25, ts - p * 25 * 60_000));

    const pager = createPaginator("chan1", null, { ...baseFilters, filter: Filter.Images });
    await pager.next(10_150);

    const offsets = __mock.requests
        .map(u => new URLSearchParams(u.split("?")[1]).get("offset"))
        .filter(o => o !== null)
        .map(Number);

    assert.equal(offsets[0], 0);
    assert.equal(offsets[1], 25);
    assert.ok(Math.max(...offsets) <= 9975, `offset must never exceed 9975, saw ${Math.max(...offsets)}`);

    const keysetRequests = __mock.requests.filter(u => !u.includes("offset=") && u.includes("max_id="));
    assert.ok(keysetRequests.length > 0, "expected keyset requests once the offset cap was reached");
});

test("stops when a page comes back short", async () => {
    __mock.reset();
    __mock.responses = [
        fullPage(2000, Date.parse("2026-07-01T00:00:00Z")),
        page([msg({ id: "3000", attachments: [attachment()] })], 26)
    ];

    const pager = createPaginator("chan1", null, { ...baseFilters, filter: Filter.Images });
    const all = [];
    while (!pager.exhausted) all.push(...await pager.next(50));

    assert.equal(all.length, 26);
    assert.equal(pager.exhausted, true);
    assert.equal(__mock.requests.length, 2, "no request after the short page");
});

test("merges several has buckets into one date-ordered stream", async () => {
    __mock.reset();
    // bucket order is image, video, file, sound, link
    __mock.responses = [
        page([msg({ id: "1", timestamp: "2026-07-03T00:00:00Z", attachments: [attachment({ filename: "img.png" })] })]),
        page([msg({ id: "2", timestamp: "2026-07-05T00:00:00Z", attachments: [attachment({ filename: "vid.mp4", content_type: "video/mp4" })] })]),
        page([msg({ id: "3", timestamp: "2026-07-04T00:00:00Z", attachments: [attachment({ filename: "doc.pdf", content_type: "application/pdf" })] })]),
        page([]),
        page([])
    ];

    const pager = createPaginator("chan1", null, { ...baseFilters, filter: Filter.All });
    const items = await pager.next(10);

    assert.deepEqual(items.map(i => i.filename), ["vid.mp4", "doc.pdf", "img.png"], "newest first across buckets");
});

test("oldest-first sorting reverses the merge order", async () => {
    __mock.reset();
    __mock.responses = [
        page([msg({ id: "1", timestamp: "2026-07-03T00:00:00Z", attachments: [attachment({ filename: "img.png" })] })]),
        page([msg({ id: "2", timestamp: "2026-07-05T00:00:00Z", attachments: [attachment({ filename: "vid.mp4", content_type: "video/mp4" })] })]),
        page([]), page([]), page([])
    ];

    const pager = createPaginator("chan1", null, { ...baseFilters, filter: Filter.All, sort: Sort.Oldest });
    const items = await pager.next(10);

    assert.deepEqual(items.map(i => i.filename), ["img.png", "vid.mp4"]);
});

test("deduplicates items that show up in more than one bucket", async () => {
    __mock.reset();
    // the same message is returned by both the image and the embed bucket
    const shared = msg({ id: "7", attachments: [attachment({ filename: "same.gif", content_type: "image/gif" })] });
    __mock.responses = [page([shared]), page([shared])];

    const pager = createPaginator("chan1", null, { ...baseFilters, filter: Filter.Gifs });
    const items = await pager.next(10);

    assert.equal(items.length, 1, "the duplicate must be dropped");
});

test("drops results that don't match the active tab", async () => {
    __mock.reset();
    // the video bucket can return a message whose media is actually an image
    __mock.responses = [page([msg({
        attachments: [attachment({ filename: "a.png" }), attachment({ filename: "b.mp4", content_type: "video/mp4" })]
    })])];

    const pager = createPaginator("chan1", null, { ...baseFilters, filter: Filter.Videos });
    const items = await pager.next(10);

    assert.deepEqual(items.map(i => i.filename), ["b.mp4"]);
});

test("retries a rate limited request using retry_after", async () => {
    __mock.reset();
    const err = Object.assign(new Error("429"), { status: 429, body: { retry_after: 0.01 } });
    __mock.responses = [
        { __throw: err },
        page([msg({ attachments: [attachment()] })])
    ];

    const pager = createPaginator("chan1", null, { ...baseFilters, filter: Filter.Images });
    const items = await pager.next(5);

    assert.equal(items.length, 1, "the retry should succeed");
    assert.equal(__mock.requests.length, 2);
});

test("waits and retries while a guild is still being indexed (202)", async () => {
    __mock.reset();
    const err = Object.assign(new Error("202"), { status: 202, body: { retry_after: 0.01 } });
    __mock.responses = [{ __throw: err }, page([msg({ attachments: [attachment()] })])];

    const pager = createPaginator("chan1", "guild9", { ...baseFilters, filter: Filter.Images });
    assert.equal((await pager.next(5)).length, 1);
});

test("surfaces a permission error instead of retrying forever", async () => {
    __mock.reset();
    const err = Object.assign(new Error("403"), { status: 403, body: { message: "Missing Access" } });
    __mock.responses = [{ __throw: err }];

    const pager = createPaginator("chan1", null, { ...baseFilters, filter: Filter.Images });
    await assert.rejects(() => pager.next(5), /403/);
    assert.equal(__mock.requests.length, 1, "403 must not be retried");
});

test("abort stops further requests", async () => {
    __mock.reset();
    __mock.responses = [fullPage(1, Date.parse("2026-07-01T00:00:00Z"))];

    const pager = createPaginator("chan1", null, { ...baseFilters, filter: Filter.Images });
    pager.abort();
    const items = await pager.next(50);

    assert.equal(items.length, 0);
    assert.equal(__mock.requests.length, 0);
});

test("reports Discord's total as an estimate rather than the sum of buckets", async () => {
    __mock.reset();
    __mock.responses = [
        page([msg({ attachments: [attachment()] })], 120),
        page([msg({ id: "2", attachments: [attachment({ filename: "v.mp4", content_type: "video/mp4" })] })], 80),
        page([]), page([]), page([])
    ];

    const pager = createPaginator("chan1", null, { ...baseFilters, filter: Filter.All });
    await pager.next(10);

    assert.equal(pager.total, 120, "overlapping buckets mean max, not sum");
});

// ────────────────────────────────────────────────────────── participant tests ──

test("offers channel recipients, yourself and any seen authors in the author filter", () => {
    __mock.reset();
    __mock.channels.set("chan1", { id: "chan1", recipients: ["42"] });
    __mock.users.set("42", { id: "42", username: "minh", globalName: "Minh", avatar: null });

    const items = extractItems(msg({
        author: { id: "99", username: "zed", global_name: "Zed", avatar: null },
        attachments: [attachment()]
    }), null, false);

    const people = participantsOf("chan1", items);
    const names = people.map(p => p.name);

    assert.ok(names.includes("Minh"), names);
    assert.ok(names.includes("Me"), names);
    assert.ok(names.includes("Zed"), names);
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)), "sorted by name");
});
