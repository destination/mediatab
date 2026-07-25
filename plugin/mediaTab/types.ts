/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 destination
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/** What kind of thing a row in the browser is. */
export const enum MediaKind {
    Image = "image",
    Video = "video",
    Gif = "gif",
    Audio = "audio",
    File = "file",
    Link = "link",
    Sticker = "sticker"
}

/** The filter chips shown in the browser toolbar. */
export const enum MediaFilter {
    All = "all",
    Images = "images",
    Videos = "videos",
    Gifs = "gifs",
    Audio = "audio",
    Files = "files",
    Links = "links"
}

export const enum SortOrder {
    Newest = "newest",
    Oldest = "oldest",
    Relevance = "relevance"
}

export const enum ViewMode {
    Grid = "grid",
    List = "list",
    Table = "table"
}

export const enum Scope {
    Channel = "channel",
    Guild = "guild"
}

/** Sortable columns in table/list view. Client-side sort over what's loaded. */
export const enum Column {
    Date = "date",
    Author = "author",
    Name = "name",
    Type = "type",
    Size = "size",
    Channel = "channel"
}

export interface MediaItem {
    /** stable key: message id + source index */
    id: string;
    kind: MediaKind;
    /** full-size / original url */
    url: string;
    /** proxied url, safe to resize via query params */
    proxyUrl: string;
    /** thumbnail url (already sized) */
    thumbUrl: string | null;
    filename: string;
    /** mime, when known */
    contentType: string | null;
    size: number | null;
    width: number | null;
    height: number | null;
    /** ms since epoch */
    timestamp: number;
    messageId: string;
    channelId: string;
    guildId: string | null;
    authorId: string;
    authorName: string;
    authorAvatar: string | null;
    /** message content, used for link items and the tooltip */
    content: string;
    spoiler: boolean;
    nsfw: boolean;
    /** for link items: the hostname */
    hostname: string | null;
    /** description/title from an embed */
    title: string | null;
    /** true when this came from an embed rather than an attachment */
    fromEmbed: boolean;
}

export interface SearchFilters {
    scope: Scope;
    filter: MediaFilter;
    /** free text search over message content */
    content: string;
    /** user ids; empty = everyone */
    authorIds: string[];
    sort: SortOrder;
    /** ms since epoch, inclusive lower bound */
    after: number | null;
    /** ms since epoch, inclusive upper bound */
    before: number | null;
    /** file extension filter, e.g. "png" */
    extension: string;
    pinnedOnly: boolean;
}

export interface SearchPage {
    items: MediaItem[];
    /** total_results reported by Discord (approximate) */
    total: number;
    /** cursor for the next call, null when exhausted */
    next: PageCursor | null;
    /** raw number of messages the API returned, before media extraction */
    rawCount: number;
}

export interface PageCursor {
    offset: number;
    /** keyset pagination, used once offset would exceed Discord's cap */
    maxId?: string;
    minId?: string;
}
