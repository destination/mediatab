/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 destination
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "@utils/Logger";
import { ChannelStore, RestAPI, SnowflakeUtils, UserStore } from "@webpack/common";

import { MediaFilter, MediaItem, MediaKind, Scope, SearchFilters, SortOrder } from "./types";

export const logger = new Logger("MediaTab");

/** Discord caps search offset; past this we switch to keyset pagination. */
const MAX_OFFSET = 9975;
/** Discord caps search limit at 25. */
const PAGE_LIMIT = 25;

/**
 * Which `has` values each filter needs. Each group is issued as its own
 * request and the streams are merged client-side, because repeated `has`
 * params are not reliably OR-ed by the API.
 */
const HAS_GROUPS: Record<MediaFilter, (string | null)[]> = {
    [MediaFilter.All]: ["image", "video", "file", "sound", "link"],
    [MediaFilter.Images]: ["image"],
    [MediaFilter.Videos]: ["video"],
    // gifs arrive either as image/gif attachments or as gifv embeds
    [MediaFilter.Gifs]: ["image", "embed"],
    [MediaFilter.Audio]: ["sound"],
    [MediaFilter.Files]: ["file"],
    [MediaFilter.Links]: ["link"]
};

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|apng|bmp|tiff?|avif|heic|jfif|svg)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|mkv|avi|m4v|flv|wmv)$/i;
const AUDIO_EXT = /\.(mp3|ogg|wav|flac|m4a|aac|opus|oga)$/i;
const URL_RE = /https?:\/\/[^\s<>"'`]+/g;

interface RawAttachment {
    id: string;
    filename: string;
    size: number;
    url: string;
    proxy_url: string;
    content_type?: string;
    width?: number;
    height?: number;
    spoiler?: boolean;
}

interface RawEmbed {
    type?: string;
    url?: string;
    title?: string;
    description?: string;
    provider?: { name?: string; };
    thumbnail?: { url?: string; proxy_url?: string; width?: number; height?: number; };
    image?: { url?: string; proxy_url?: string; width?: number; height?: number; };
    video?: { url?: string; proxy_url?: string; width?: number; height?: number; };
}

interface RawMessage {
    id: string;
    channel_id: string;
    timestamp: string;
    content: string;
    hit?: boolean;
    pinned?: boolean;
    author: { id: string; username: string; global_name?: string | null; avatar?: string | null; discriminator?: string; };
    attachments?: RawAttachment[];
    embeds?: RawEmbed[];
    sticker_items?: { id: string; name: string; format_type: number; }[];
}

interface RawSearchResponse {
    total_results: number;
    messages: RawMessage[][];
    analytics_id?: string;
    /** false while Discord is still building the index for a large guild */
    documents_indexed?: number;
}

// ─────────────────────────────────────────────────────────────── helpers ────

function avatarUrl(userId: string, avatar?: string | null) {
    if (!avatar) return null;
    const ext = avatar.startsWith("a_") ? "gif" : "png";
    return `https://cdn.discordapp.com/avatars/${userId}/${avatar}.${ext}?size=64`;
}

/** Resize through media.discordapp.net while preserving the signature params. */
export function resized(proxyUrl: string, width: number, height?: number, format = "webp") {
    try {
        const url = new URL(proxyUrl);
        url.searchParams.set("width", String(Math.round(width)));
        if (height) url.searchParams.set("height", String(Math.round(height)));
        url.searchParams.set("format", format);
        return url.toString();
    } catch {
        return proxyUrl;
    }
}

/** Thumbnail for a tile of roughly `box` css pixels, at 2x for retina. */
export function thumbnailFor(item: MediaItem, box: number) {
    if (!item.proxyUrl) return null;
    const target = box * 2;

    if (item.kind === MediaKind.Video) {
        // media.discordapp.net can transcode a video frame to a still
        return resized(item.proxyUrl, target, undefined, "jpeg");
    }
    if (item.width && item.height) {
        const scale = Math.min(1, target / Math.max(item.width, item.height));
        return resized(item.proxyUrl, item.width * scale, item.height * scale);
    }
    return resized(item.proxyUrl, target);
}

function kindFromAttachment(a: RawAttachment): MediaKind {
    const ct = a.content_type ?? "";
    if (ct === "image/gif" || /\.gif$/i.test(a.filename)) return MediaKind.Gif;
    if (ct.startsWith("image/") || IMAGE_EXT.test(a.filename)) return MediaKind.Image;
    if (ct.startsWith("video/") || VIDEO_EXT.test(a.filename)) return MediaKind.Video;
    if (ct.startsWith("audio/") || AUDIO_EXT.test(a.filename)) return MediaKind.Audio;
    return MediaKind.File;
}

function hostnameOf(url: string) {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return null;
    }
}

function filenameFromUrl(url: string) {
    try {
        const p = new URL(url).pathname;
        return decodeURIComponent(p.slice(p.lastIndexOf("/") + 1)) || url;
    } catch {
        return url;
    }
}

// ────────────────────────────────────────────────────── media extraction ────

/** Turn one message into zero or more browsable media items. */
export function extractItems(msg: RawMessage, guildId: string | null, wantLinks: boolean): MediaItem[] {
    const out: MediaItem[] = [];
    const timestamp = Date.parse(msg.timestamp);
    const channel = ChannelStore.getChannel(msg.channel_id);
    const nsfw = Boolean((channel as any)?.nsfw);
    const { author } = msg;

    const base = {
        timestamp,
        messageId: msg.id,
        channelId: msg.channel_id,
        guildId,
        authorId: author.id,
        authorName: author.global_name || author.username,
        authorAvatar: avatarUrl(author.id, author.avatar),
        content: msg.content ?? "",
        nsfw
    };

    msg.attachments?.forEach((a, i) => {
        out.push({
            ...base,
            id: `${msg.id}-a${i}`,
            kind: kindFromAttachment(a),
            url: a.url,
            proxyUrl: a.proxy_url || a.url,
            thumbUrl: null,
            filename: a.filename,
            contentType: a.content_type ?? null,
            size: a.size ?? null,
            width: a.width ?? null,
            height: a.height ?? null,
            spoiler: Boolean(a.spoiler) || a.filename.startsWith("SPOILER_"),
            hostname: null,
            title: null,
            fromEmbed: false
        });
    });

    msg.embeds?.forEach((e, i) => {
        const media = e.video ?? e.image ?? e.thumbnail;
        const isVideoEmbed = e.type === "gifv" || e.type === "video";
        const hasVisual = Boolean(media?.proxy_url ?? media?.url);

        if (hasVisual && (isVideoEmbed || e.type === "image" || e.image || e.thumbnail)) {
            const url = media!.url ?? media!.proxy_url!;
            out.push({
                ...base,
                id: `${msg.id}-e${i}`,
                kind: e.type === "gifv" ? MediaKind.Gif : e.type === "video" ? MediaKind.Video : MediaKind.Image,
                url,
                proxyUrl: media!.proxy_url ?? url,
                thumbUrl: null,
                filename: e.title || filenameFromUrl(url),
                contentType: null,
                size: null,
                width: media!.width ?? null,
                height: media!.height ?? null,
                spoiler: false,
                hostname: hostnameOf(e.url ?? url),
                title: e.title ?? null,
                fromEmbed: true
            });
            return;
        }

        if (wantLinks && e.url) {
            out.push({
                ...base,
                id: `${msg.id}-e${i}`,
                kind: MediaKind.Link,
                url: e.url,
                proxyUrl: "",
                thumbUrl: media?.proxy_url ?? null,
                filename: e.title || e.url,
                contentType: null,
                size: null,
                width: null,
                height: null,
                spoiler: false,
                hostname: hostnameOf(e.url),
                title: e.title ?? e.description ?? null,
                fromEmbed: true
            });
        }
    });

    msg.sticker_items?.forEach((s, i) => {
        // format 1=png 2=apng 3=lottie 4=gif; lottie can't be shown as an image
        if (s.format_type === 3) return;
        const ext = s.format_type === 4 ? "gif" : "png";
        const url = `https://media.discordapp.net/stickers/${s.id}.${ext}`;
        out.push({
            ...base,
            id: `${msg.id}-s${i}`,
            kind: MediaKind.Sticker,
            url,
            proxyUrl: url,
            thumbUrl: null,
            filename: `${s.name}.${ext}`,
            contentType: `image/${ext}`,
            size: null,
            width: 320,
            height: 320,
            spoiler: false,
            hostname: null,
            title: s.name,
            fromEmbed: false
        });
    });

    // bare links in the message body that Discord didn't embed
    if (wantLinks && out.length === 0) {
        const seen = new Set<string>();
        for (const url of msg.content?.match(URL_RE) ?? []) {
            if (seen.has(url)) continue;
            seen.add(url);
            out.push({
                ...base,
                id: `${msg.id}-u${seen.size}`,
                kind: MediaKind.Link,
                url,
                proxyUrl: "",
                thumbUrl: null,
                filename: url,
                contentType: null,
                size: null,
                width: null,
                height: null,
                spoiler: false,
                hostname: hostnameOf(url),
                title: null,
                fromEmbed: false
            });
        }
    }

    return out;
}

/** Post-filter, because the API's `has` buckets are coarser than our chips. */
function matchesFilter(item: MediaItem, filter: MediaFilter) {
    switch (filter) {
        case MediaFilter.All:
            return true;
        case MediaFilter.Images:
            return item.kind === MediaKind.Image || item.kind === MediaKind.Sticker;
        case MediaFilter.Videos:
            return item.kind === MediaKind.Video;
        case MediaFilter.Gifs:
            return item.kind === MediaKind.Gif;
        case MediaFilter.Audio:
            return item.kind === MediaKind.Audio;
        case MediaFilter.Files:
            return item.kind === MediaKind.File;
        case MediaFilter.Links:
            return item.kind === MediaKind.Link;
    }
}

// ─────────────────────────────────────────────────────────── the request ────

function buildQuery(filters: SearchFilters, has: string | null, cursor: Cursor, channelId: string, inGuild: boolean) {
    const p = new URLSearchParams();
    p.set("limit", String(PAGE_LIMIT));
    p.set("sort_by", filters.sort === SortOrder.Relevance ? "relevance" : "timestamp");
    p.set("sort_order", filters.sort === SortOrder.Oldest ? "asc" : "desc");
    if (has) p.append("has", has);
    if (filters.content.trim()) p.set("content", filters.content.trim());
    for (const id of filters.authorIds) p.append("author_id", id);
    if (filters.extension.trim()) p.set("attachment_extension", filters.extension.trim().replace(/^\./, ""));
    if (filters.pinnedOnly) p.set("pinned", "true");
    p.set("include_nsfw", "true");

    // narrow a guild-wide search to the channel we came from
    if (inGuild && filters.scope === Scope.Channel) p.set("channel_id", channelId);

    let minId = filters.after ? String(SnowflakeUtils.fromTimestamp(filters.after)) : null;
    let maxId = filters.before ? String(SnowflakeUtils.fromTimestamp(filters.before)) : null;

    if (cursor.keyset) {
        // keyset paging: walk the window inward from whichever end we're sorting from
        if (filters.sort === SortOrder.Oldest) minId = cursor.keyset;
        else maxId = cursor.keyset;
    } else {
        p.set("offset", String(cursor.offset));
    }

    if (minId) p.set("min_id", minId);
    if (maxId) p.set("max_id", maxId);

    return p.toString();
}

interface Cursor {
    offset: number;
    /** set once offset paging is exhausted */
    keyset: string | null;
    done: boolean;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Minimum gap between two search requests, across the whole plugin.
 *
 * Discord's own client only ever has one search in flight, triggered by a user
 * action. Firing several at once would be both a good way to get rate limited
 * and the one thing about this plugin's traffic that wouldn't look like the
 * normal client, so every request goes through a single paced queue instead.
 */
let requestGapMs = 350;
let lastRequestAt = 0;
let queue: Promise<unknown> = Promise.resolve();

/** Test-only hook. Production code never calls this. */
export function __setRequestGap(ms: number) {
    requestGapMs = ms;
}

/** Runs `send` after every previously queued request, respecting the gap. */
function paced<T>(send: () => Promise<T>): Promise<T> {
    const result = queue.then(async () => {
        const wait = requestGapMs - (Date.now() - lastRequestAt);
        if (wait > 0) await sleep(wait);
        lastRequestAt = Date.now();
        return send();
    });

    // keep the chain alive even if this request fails
    queue = result.catch(() => undefined);
    return result;
}

async function requestPage(path: string, query: string): Promise<RawSearchResponse> {
    // a loop rather than recursion, so a retry doesn't re-enter `paced` from
    // inside a queued task and deadlock the chain against itself
    for (let attempt = 0; ; attempt++) {
        try {
            const { body } = await paced(() => RestAPI.get({ url: `${path}?${query}` }));
            return body;
        } catch (err: any) {
            const status = err?.status;
            const retryAfter = err?.body?.retry_after;

            if (status === 429 && attempt < 4) {
                const wait = Math.ceil((retryAfter ?? 1) * 1000) + 250;
                logger.warn(`rate limited, retrying in ${wait}ms`);
                await sleep(wait);
                continue;
            }
            // 202 means Discord is still indexing this guild; it tells us how long
            if (status === 202 && attempt < 6) {
                const wait = Math.ceil((retryAfter ?? 2) * 1000);
                logger.info(`guild not indexed yet, waiting ${wait}ms`);
                await sleep(wait);
                continue;
            }
            throw err;
        }
    }
}

/**
 * One `has` bucket's worth of results, as a pull stream. Several of these get
 * merged so that a single "All" view stays correctly ordered by date.
 */
class Stream {
    private buffer: MediaItem[] = [];
    private cursor: Cursor = { offset: 0, keyset: null, done: false };
    total = 0;

    constructor(
        private readonly path: string,
        private readonly filters: SearchFilters,
        private readonly has: string | null,
        private readonly channelId: string,
        private readonly guildId: string | null,
        private readonly inGuild: boolean
    ) { }

    get exhausted() {
        return this.cursor.done && this.buffer.length === 0;
    }

    /** timestamp of the next item, or null if we can't produce one right now */
    peek(): MediaItem | null {
        return this.buffer[0] ?? null;
    }

    take(): MediaItem {
        return this.buffer.shift()!;
    }

    async fill(signal: AbortSignal) {
        while (this.buffer.length === 0 && !this.cursor.done) {
            if (signal.aborted) return;

            const query = buildQuery(this.filters, this.has, this.cursor, this.channelId, this.inGuild);
            const body = await requestPage(this.path, query);
            if (signal.aborted) return;

            this.total = body.total_results ?? 0;
            const groups = body.messages ?? [];
            if (groups.length === 0) {
                this.cursor.done = true;
                return;
            }

            const wantLinks = this.filters.filter === MediaFilter.Links || this.filters.filter === MediaFilter.All;
            let lastId: string | null = null;

            for (const group of groups) {
                const hit = group.find(m => m.hit) ?? group[0];
                if (!hit) continue;
                lastId = hit.id;
                for (const item of extractItems(hit, this.guildId, wantLinks)) {
                    if (matchesFilter(item, this.filters.filter)) this.buffer.push(item);
                }
            }

            // advance
            if (groups.length < PAGE_LIMIT) {
                this.cursor.done = true;
            } else if (this.cursor.keyset || this.cursor.offset + PAGE_LIMIT > MAX_OFFSET) {
                if (!lastId) this.cursor.done = true;
                else this.cursor.keyset = lastId;
            } else {
                this.cursor.offset += PAGE_LIMIT;
            }
        }
    }
}

export interface Paginator {
    /** pull at least `count` more items (fewer only when exhausted) */
    next(count: number): Promise<MediaItem[]>;
    readonly exhausted: boolean;
    /** Discord's reported total, summed across buckets — approximate */
    readonly total: number;
    abort(): void;
}

export function createPaginator(channelId: string, guildId: string | null, filters: SearchFilters): Paginator {
    const inGuild = guildId != null;
    const searchGuild = inGuild && filters.scope === Scope.Guild;
    // guild search covers every channel; channel search is used for DMs and
    // for "this channel" inside a guild (via the channel_id param)
    const path = searchGuild || inGuild
        ? `/guilds/${guildId}/messages/search`
        : `/channels/${channelId}/messages/search`;

    const buckets = HAS_GROUPS[filters.filter];
    const controller = new AbortController();
    const streams = buckets.map(has => new Stream(path, filters, has, channelId, guildId, inGuild));
    const seen = new Set<string>();
    const newestFirst = filters.sort !== SortOrder.Oldest;

    return {
        get exhausted() {
            return streams.every(s => s.exhausted);
        },
        get total() {
            // buckets overlap, so the max is a better estimate than the sum
            return Math.max(0, ...streams.map(s => s.total));
        },
        abort() {
            controller.abort();
        },
        async next(count: number) {
            const out: MediaItem[] = [];

            while (out.length < count) {
                if (controller.signal.aborted) break;

                // Top up every stream that has run dry, one at a time. Doing
                // these in parallel would put several searches in flight at
                // once, which the real client never does.
                for (const stream of streams) {
                    if (controller.signal.aborted) break;
                    if (!stream.peek() && !stream.exhausted) await stream.fill(controller.signal);
                }
                if (controller.signal.aborted) break;

                const heads = streams.map(s => s.peek()).filter(Boolean) as MediaItem[];
                if (heads.length === 0) break;

                // pick the stream whose head sorts first
                let bestStream = -1;
                let best: MediaItem | null = null;
                streams.forEach((s, i) => {
                    const head = s.peek();
                    if (!head) return;
                    if (!best || (newestFirst ? head.timestamp > best.timestamp : head.timestamp < best.timestamp)) {
                        best = head;
                        bestStream = i;
                    }
                });

                const item = streams[bestStream].take();
                if (seen.has(item.id)) continue;
                seen.add(item.id);
                out.push(item);
            }

            return out;
        }
    };
}

/** Best-effort list of people to offer in the author filter. */
export function participantsOf(channelId: string, items: MediaItem[]) {
    const map = new Map<string, { id: string; name: string; avatar: string | null; }>();

    const channel: any = ChannelStore.getChannel(channelId);
    for (const id of channel?.recipients ?? []) {
        const user = UserStore.getUser(id);
        if (user) map.set(id, { id, name: (user as any).globalName || user.username, avatar: avatarUrl(id, (user as any).avatar) });
    }
    const me = UserStore.getCurrentUser();
    if (me) map.set(me.id, { id: me.id, name: (me as any).globalName || me.username, avatar: avatarUrl(me.id, (me as any).avatar) });

    for (const item of items) {
        if (!map.has(item.authorId)) map.set(item.authorId, { id: item.authorId, name: item.authorName, avatar: item.authorAvatar });
    }

    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}
