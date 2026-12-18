/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 destination
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Button } from "@components/Button";
import { copyToClipboard } from "@utils/clipboard";
import { classNameFactory } from "@utils/css";
import { openMediaModal } from "@utils/modal";
import { RenderModalProps } from "@vencord/discord-types";
import {
    ChannelStore, Modal, NavigationRouter, openModal, SearchableSelect, Select,
    showToast, TextInput, Tooltip, useCallback, useEffect, useMemo, useRef, useState
} from "@webpack/common";

import { createPaginator, logger, Paginator, participantsOf, thumbnailFor } from "./search";
import { settings } from "./settings";
import { Column, MediaFilter, MediaItem, MediaKind, Scope, SearchFilters, SortOrder, ViewMode } from "./types";

const cl = classNameFactory("vc-mt-");

const BATCH = 60;

const FILTER_TABS: { value: MediaFilter; label: string; }[] = [
    { value: MediaFilter.All, label: "All" },
    { value: MediaFilter.Images, label: "Images" },
    { value: MediaFilter.Videos, label: "Videos" },
    { value: MediaFilter.Gifs, label: "GIFs" },
    { value: MediaFilter.Audio, label: "Audio" },
    { value: MediaFilter.Files, label: "Files" },
    { value: MediaFilter.Links, label: "Links" }
];

const COLUMN_OPTIONS = [
    { value: 0, label: "Fit to width" },
    { value: 2, label: "2 per row" },
    { value: 3, label: "3 per row" },
    { value: 4, label: "4 per row" },
    { value: 5, label: "5 per row" },
    { value: 6, label: "6 per row" },
    { value: 8, label: "8 per row" },
    { value: 10, label: "10 per row" }
];

const VIEWS: { value: ViewMode; label: string; icon: string; }[] = [
    { value: ViewMode.Grid, label: "Grid", icon: "M3 3h7v7H3V3Zm11 0h7v7h-7V3ZM3 14h7v7H3v-7Zm11 0h7v7h-7v-7Z" },
    { value: ViewMode.List, label: "List", icon: "M3 5h18v3H3V5Zm0 5.5h18v3H3v-3ZM3 16h18v3H3v-3Z" },
    { value: ViewMode.Table, label: "Details", icon: "M3 4h18v4H3V4Zm0 6h6v10H3V10Zm8 0h10v4H11v-4Zm0 6h10v4H11v-4Z" }
];

// ───────────────────────────────────────────────────────────────── helpers ──

function formatBytes(bytes: number | null) {
    if (bytes == null) return "—";
    const units = ["B", "KB", "MB", "GB"];
    let n = bytes;
    let u = 0;
    while (n >= 1024 && u < units.length - 1) {
        n /= 1024;
        u++;
    }
    return `${n < 10 && u > 0 ? n.toFixed(1) : Math.round(n)} ${units[u]}`;
}

function formatDate(ts: number) {
    return new Date(ts).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function formatDateTime(ts: number) {
    return new Date(ts).toLocaleString(undefined, {
        year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit"
    });
}

function channelLabel(channelId: string) {
    const channel: any = ChannelStore.getChannel(channelId);
    if (!channel) return "Unknown";
    if (channel.name) return `#${channel.name}`;
    const recipients: string[] = channel.recipients ?? [];
    if (recipients.length === 1) return "DM";
    return "Group DM";
}

function isViewable(item: MediaItem) {
    return item.kind === MediaKind.Image || item.kind === MediaKind.Gif
        || item.kind === MediaKind.Video || item.kind === MediaKind.Sticker;
}

function jumpTo(item: MediaItem, close: () => void) {
    close();
    NavigationRouter.transitionTo(`/channels/${item.guildId ?? "@me"}/${item.channelId}/${item.messageId}`);
}

async function downloadItem(item: MediaItem) {
    try {
        const res = await fetch(item.url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const href = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = href;
        a.download = item.filename || "download";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(href), 30_000);
    } catch (err) {
        logger.error("download failed", err);
        showToast({ text: `Could not download ${item.filename}`, variant: "critical" });
    }
}

async function downloadAll(items: MediaItem[]) {
    showToast({ text: `Downloading ${items.length} file${items.length === 1 ? "" : "s"}…` });
    for (const item of items) {
        await downloadItem(item);
        await new Promise(r => setTimeout(r, 250));
    }
    showToast({ text: "Downloads finished", variant: "success" });
}

function openLightbox(items: MediaItem[], clicked: MediaItem) {
    const viewable = items.filter(isViewable);
    const index = Math.max(0, viewable.findIndex(i => i.id === clicked.id));

    openMediaModal({
        items: viewable.map(item => ({
            url: item.proxyUrl || item.url,
            original: item.url,
            type: item.kind === MediaKind.Video ? "VIDEO" : "IMAGE",
            alt: item.filename,
            width: item.width ?? 1920,
            height: item.height ?? 1080,
            animated: item.kind === MediaKind.Gif
        })),
        startingIndex: index
    });
}

function kindLabel(kind: MediaKind) {
    switch (kind) {
        case MediaKind.Image: return "Image";
        case MediaKind.Gif: return "GIF";
        case MediaKind.Video: return "Video";
        case MediaKind.Audio: return "Audio";
        case MediaKind.File: return "File";
        case MediaKind.Link: return "Link";
        case MediaKind.Sticker: return "Sticker";
    }
}

function dateToTs(value: string, endOfDay = false) {
    if (!value) return null;
    const ts = Date.parse(endOfDay ? `${value}T23:59:59` : `${value}T00:00:00`);
    return Number.isNaN(ts) ? null : ts;
}

// ─────────────────────────────────────────────────────────────────── tiles ──

function Thumb({ item, box }: { item: MediaItem; box: number; }) {
    const [failed, setFailed] = useState(false);
    const src = useMemo(() => item.thumbUrl ?? thumbnailFor(item, box), [item, box]);
    const blur = item.spoiler && settings.store.blurSpoilers;

    if (item.kind === MediaKind.Link) {
        return (
            <div className={cl("thumb", "thumb-link")}>
                {item.thumbUrl && !failed
                    ? <img src={item.thumbUrl} alt="" loading="lazy" onError={() => setFailed(true)} />
                    : <div className={cl("host")}>{item.hostname ?? "link"}</div>}
            </div>
        );
    }

    if (item.kind === MediaKind.File || item.kind === MediaKind.Audio || !src || failed) {
        const ext = item.filename.includes(".") ? item.filename.split(".").pop()!.toUpperCase() : "FILE";
        return (
            <div className={cl("thumb", "thumb-file")}>
                <span className={cl("ext")}>{ext.slice(0, 5)}</span>
            </div>
        );
    }

    return (
        <div className={cl("thumb")}>
            <img
                src={src}
                alt={item.filename}
                loading="lazy"
                decoding="async"
                className={blur ? cl("blurred") : undefined}
                onError={() => setFailed(true)}
            />
            {item.kind === MediaKind.Video && <div className={cl("badge-play")}>▶</div>}
            {item.kind === MediaKind.Gif && <div className={cl("badge-gif")}>GIF</div>}
        </div>
    );
}

interface ItemActionsProps {
    item: MediaItem;
    close: () => void;
}

function ItemActions({ item, close }: ItemActionsProps) {
    const actions: { label: string; run: () => void; }[] = [
        { label: "Jump", run: () => jumpTo(item, close) },
        { label: "Copy link", run: () => { copyToClipboard(item.url); showToast({ text: "Link copied", variant: "success" }); } },
        { label: "Download", run: () => void downloadItem(item) }
    ];

    return (
        <div className={cl("actions")} onClick={e => e.stopPropagation()}>
            {actions.map(a => (
                <Tooltip text={a.label} key={a.label}>
                    {tooltipProps => (
                        <button {...tooltipProps} className={cl("action")} onClick={a.run}>
                            {a.label === "Jump" ? "↗" : a.label === "Copy link" ? "🔗" : "⤓"}
                        </button>
                    )}
                </Tooltip>
            ))}
        </div>
    );
}

interface TileProps {
    item: MediaItem;
    box: number;
    selected: boolean;
    selecting: boolean;
    onToggle: () => void;
    onOpen: () => void;
    close: () => void;
}

function Tile({ item, box, selected, selecting, onToggle, onOpen, close }: TileProps) {
    return (
        <div
            className={cl("tile", selected && "tile-selected")}
            onClick={() => (selecting ? onToggle() : onOpen())}
            title={`${item.filename}\n${item.authorName} · ${formatDateTime(item.timestamp)}`}
        >
            <Thumb item={item} box={box} />
            <div className={cl("tile-overlay")}>
                <div className={cl("tile-meta")}>
                    <span className={cl("tile-name")}>{item.filename}</span>
                    <span className={cl("tile-sub")}>{item.authorName} · {formatDate(item.timestamp)}</span>
                </div>
                <ItemActions item={item} close={close} />
            </div>
            <button
                className={cl("check", selected && "check-on")}
                onClick={e => { e.stopPropagation(); onToggle(); }}
                aria-label="Select"
            >
                {selected ? "✓" : ""}
            </button>
        </div>
    );
}

function Row({ item, selected, onToggle, onOpen, close }: Omit<TileProps, "box" | "selecting">) {
    return (
        <div className={cl("row", selected && "row-selected")} onClick={onOpen}>
            <button
                className={cl("check", "check-row", selected && "check-on")}
                onClick={e => { e.stopPropagation(); onToggle(); }}
                aria-label="Select"
            >
                {selected ? "✓" : ""}
            </button>
            <div className={cl("row-thumb")}><Thumb item={item} box={48} /></div>
            <div className={cl("row-main")}>
                <span className={cl("row-name")}>{item.filename}</span>
                <span className={cl("row-sub")}>
                    {item.authorName} · {channelLabel(item.channelId)} · {formatDateTime(item.timestamp)}
                </span>
            </div>
            <span className={cl("row-type")}>{kindLabel(item.kind)}</span>
            <span className={cl("row-size")}>{formatBytes(item.size)}</span>
            <ItemActions item={item} close={close} />
        </div>
    );
}

// ───────────────────────────────────────────────────────────────── the view ──

interface Props {
    channelId: string;
    guildId: string | null;
    modalProps: RenderModalProps;
}

export function MediaBrowser({ channelId, guildId, modalProps }: Props) {
    const [filters, setFilters] = useState<SearchFilters>({
        scope: Scope.Channel,
        filter: settings.store.defaultFilter as MediaFilter,
        content: "",
        authorIds: [],
        sort: SortOrder.Newest,
        after: null,
        before: null,
        extension: "",
        pinnedOnly: false
    });

    const [contentDraft, setContentDraft] = useState("");
    const [afterDraft, setAfterDraft] = useState("");
    const [beforeDraft, setBeforeDraft] = useState("");
    const [extDraft, setExtDraft] = useState("");
    const [showAdvanced, setShowAdvanced] = useState(false);

    const [items, setItems] = useState<MediaItem[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [exhausted, setExhausted] = useState(false);
    const [total, setTotal] = useState(0);

    const [view, setView] = useState<ViewMode>(settings.store.defaultView as ViewMode);
    const [box, setBox] = useState(settings.store.tileSize);
    const [columns, setColumns] = useState<number>(settings.store.columns ?? 4);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [sortColumn, setSortColumn] = useState<Column | null>(null);
    const [sortAsc, setSortAsc] = useState(false);

    const paginator = useRef<Paginator | null>(null);
    const scroller = useRef<HTMLDivElement | null>(null);
    const loadingRef = useRef(false);

    // Debounce the free-text / date / extension inputs into the real filters.
    // Returning the same object when nothing actually changed matters: a new
    // object identity would restart the search, and this effect also runs once
    // on mount, which would otherwise fetch the first page twice.
    useEffect(() => {
        const timer = setTimeout(() => {
            setFilters(f => {
                const after = dateToTs(afterDraft);
                const before = dateToTs(beforeDraft, true);
                const unchanged = f.content === contentDraft && f.after === after
                    && f.before === before && f.extension === extDraft;

                return unchanged ? f : { ...f, content: contentDraft, after, before, extension: extDraft };
            });
        }, 450);
        return () => clearTimeout(timer);
    }, [contentDraft, afterDraft, beforeDraft, extDraft]);

    const loadMore = useCallback(async () => {
        const pager = paginator.current;
        if (!pager || loadingRef.current || pager.exhausted) return;

        loadingRef.current = true;
        setLoading(true);
        setError(null);
        try {
            const batch = await pager.next(BATCH);
            if (paginator.current !== pager) return; // filters changed mid-flight
            setItems(prev => [...prev, ...batch]);
            setTotal(pager.total);
            setExhausted(pager.exhausted || batch.length === 0);
        } catch (err: any) {
            logger.error("search failed", err);
            const status = err?.status;
            setError(
                status === 403 ? "You don't have permission to search here."
                    : status === 429 ? "Discord is rate limiting the search. Try again in a moment."
                        : err?.body?.message ?? "Search failed. Check the console for details."
            );
            // stop here rather than letting scrolling retry a failing request
            // in a loop; changing any filter starts a fresh paginator anyway
            if (paginator.current === pager) setExhausted(true);
        } finally {
            if (paginator.current === pager) {
                setLoading(false);
                loadingRef.current = false;
            } else {
                loadingRef.current = false;
            }
        }
    }, []);

    // (re)start the search whenever the filters change
    useEffect(() => {
        paginator.current?.abort();
        const pager = createPaginator(channelId, guildId, filters);
        paginator.current = pager;
        loadingRef.current = false;
        setItems([]);
        setSelected(new Set());
        setExhausted(false);
        setTotal(0);
        if (scroller.current) scroller.current.scrollTop = 0;
        void loadMore();

        return () => pager.abort();
    }, [channelId, guildId, filters, loadMore]);

    const onScroll = useCallback(() => {
        const el = scroller.current;
        if (!el) return;
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 600) void loadMore();
    }, [loadMore]);

    const participants = useMemo(() => participantsOf(channelId, items), [channelId, items]);

    const visible = useMemo(() => {
        if (!sortColumn) return items;
        const dir = sortAsc ? 1 : -1;
        const key = (i: MediaItem) => {
            switch (sortColumn) {
                case Column.Date: return i.timestamp;
                case Column.Author: return i.authorName.toLowerCase();
                case Column.Name: return i.filename.toLowerCase();
                case Column.Type: return i.kind;
                case Column.Size: return i.size ?? -1;
                case Column.Channel: return channelLabel(i.channelId);
            }
        };
        return [...items].sort((a, b) => {
            const ka = key(a);
            const kb = key(b);
            return ka === kb ? 0 : (ka! < kb! ? -1 : 1) * dir;
        });
    }, [items, sortColumn, sortAsc]);

    // a fixed column count sizes tiles by fraction; "fit" sizes them by pixels
    const gridColumns = columns > 0
        ? `repeat(${columns}, minmax(0, 1fr))`
        : `repeat(auto-fill, minmax(${box}px, 1fr))`;
    // roughly how wide a tile ends up, so thumbnails are requested at a sane size
    const thumbBox = columns > 0 ? Math.max(80, Math.round(1180 / columns)) : box;

    const selectedItems = useMemo(() => visible.filter(i => selected.has(i.id)), [visible, selected]);
    const selecting = selected.size > 0;

    const toggle = (id: string) => setSelected(prev => {
        const next = new Set(prev);
        next.has(id) ? next.delete(id) : next.add(id);
        return next;
    });

    const patch = (partial: Partial<SearchFilters>) => setFilters(f => ({ ...f, ...partial }));

    const sortBy = (column: Column) => {
        if (sortColumn === column) setSortAsc(a => !a);
        else {
            setSortColumn(column);
            setSortAsc(column !== Column.Date && column !== Column.Size);
        }
    };

    const toolbar = (
        <div className={cl("toolbar")}>
            <div className={cl("tabs")}>
                {FILTER_TABS.map(tab => (
                    <button
                        key={tab.value}
                        className={cl("tab", filters.filter === tab.value && "tab-active")}
                        onClick={() => patch({ filter: tab.value })}
                    >
                        {tab.label}
                    </button>
                ))}
            </div>

            <div className={cl("controls")}>
                <div className={cl("search")}>
                    <TextInput
                        value={contentDraft}
                        onChange={setContentDraft}
                        placeholder="Search message text…"
                    />
                </div>

                <div className={cl("select")}>
                    <SearchableSelect
                        multi
                        clearable
                        placeholder="Everyone"
                        options={participants.map(p => ({ value: p.id, label: p.name }))}
                        value={filters.authorIds}
                        onChange={(v: any) => patch({ authorIds: Array.isArray(v) ? v : v ? [v] : [] })}
                        maxVisibleItems={8}
                        closeOnSelect={false}
                    />
                </div>

                <div className={cl("select", "select-sm")}>
                    <Select
                        options={[
                            { value: SortOrder.Newest, label: "Newest first" },
                            { value: SortOrder.Oldest, label: "Oldest first" },
                            { value: SortOrder.Relevance, label: "Most relevant" }
                        ]}
                        isSelected={v => v === filters.sort}
                        select={v => patch({ sort: v })}
                        serialize={String}
                    />
                </div>

                {guildId && (
                    <div className={cl("select", "select-sm")}>
                        <Select
                            options={[
                                { value: Scope.Channel, label: "This channel" },
                                { value: Scope.Guild, label: "Whole server" }
                            ]}
                            isSelected={v => v === filters.scope}
                            select={v => patch({ scope: v })}
                            serialize={String}
                        />
                    </div>
                )}

                {view === ViewMode.Grid && (
                    <div className={cl("select", "select-sm")}>
                        <Select
                            options={COLUMN_OPTIONS}
                            isSelected={v => v === columns}
                            select={v => setColumns(v)}
                            serialize={String}
                        />
                    </div>
                )}

                <div className={cl("views")}>
                    {VIEWS.map(v => (
                        <Tooltip text={v.label} key={v.value}>
                            {tooltipProps => (
                                <button
                                    {...tooltipProps}
                                    className={cl("view", view === v.value && "view-active")}
                                    onClick={() => setView(v.value)}
                                    aria-label={v.label}
                                >
                                    <svg width="16" height="16" viewBox="0 0 24 24"><path fill="currentColor" d={v.icon} /></svg>
                                </button>
                            )}
                        </Tooltip>
                    ))}
                </div>

                <button className={cl("more")} onClick={() => setShowAdvanced(s => !s)}>
                    {showAdvanced ? "Less ▲" : "More ▼"}
                </button>
            </div>

            {showAdvanced && (
                <div className={cl("advanced")}>
                    <label>From<input type="date" value={afterDraft} onChange={e => setAfterDraft(e.target.value)} /></label>
                    <label>To<input type="date" value={beforeDraft} onChange={e => setBeforeDraft(e.target.value)} /></label>
                    <label>Extension<input type="text" placeholder="png" value={extDraft} onChange={e => setExtDraft(e.target.value)} /></label>
                    <label className={cl("checkbox")}>
                        <input type="checkbox" checked={filters.pinnedOnly} onChange={e => patch({ pinnedOnly: e.target.checked })} />
                        Pinned only
                    </label>
                    {view === ViewMode.Grid && columns === 0 && (
                        <label>Tile size
                            <input
                                type="range" min={80} max={260} step={10} value={box}
                                onChange={e => setBox(Number(e.target.value))}
                            />
                        </label>
                    )}
                    <button
                        className={cl("reset")}
                        onClick={() => {
                            setContentDraft("");
                            setAfterDraft("");
                            setBeforeDraft("");
                            setExtDraft("");
                            setFilters(f => ({
                                ...f, content: "", authorIds: [], after: null, before: null,
                                extension: "", pinnedOnly: false
                            }));
                        }}
                    >
                        Reset filters
                    </button>
                </div>
            )}
        </div>
    );

    const empty = !loading && items.length === 0;

    return (
        <Modal
            {...modalProps}
            size="xxl"
            title="Media"
            subtitle={
                items.length === 0
                    ? channelLabel(channelId)
                    : `${items.length} shown${total > items.length ? ` · ~${total} matches` : ""} · ${filters.scope === Scope.Guild ? "whole server" : channelLabel(channelId)}`
            }
            input={toolbar}
            scrollerRef={scroller as any}
            onScroll={onScroll}
            actions={
                selecting
                    ? [
                        {
                            text: `Download ${selectedItems.length}`,
                            variant: "primary",
                            onClick: () => void downloadAll(selectedItems)
                        },
                        {
                            text: "Copy links",
                            variant: "secondary",
                            onClick: () => {
                                copyToClipboard(selectedItems.map(i => i.url).join("\n"));
                                showToast({ text: `Copied ${selectedItems.length} links`, variant: "success" });
                            }
                        },
                        { text: "Clear selection", variant: "secondary", onClick: () => setSelected(new Set()) }
                    ]
                    : undefined
            }
        >
            {error && <div className={cl("error")}>{error}</div>}

            {empty && !error && (
                <div className={cl("empty")}>
                    <div className={cl("empty-icon")}>🖼️</div>
                    <div>No media found here.</div>
                    <div className={cl("empty-hint")}>Try a different filter, or widen the scope.</div>
                </div>
            )}

            {view === ViewMode.Grid && (
                <div className={cl("grid")} style={{ gridTemplateColumns: gridColumns }}>
                    {visible.map(item => (
                        <Tile
                            key={item.id}
                            item={item}
                            box={thumbBox}
                            selected={selected.has(item.id)}
                            selecting={selecting}
                            onToggle={() => toggle(item.id)}
                            onOpen={() => (isViewable(item) ? openLightbox(visible, item) : window.open(item.url, "_blank"))}
                            close={modalProps.onClose}
                        />
                    ))}
                </div>
            )}

            {view === ViewMode.List && (
                <div className={cl("list")}>
                    {visible.map(item => (
                        <Row
                            key={item.id}
                            item={item}
                            selected={selected.has(item.id)}
                            onToggle={() => toggle(item.id)}
                            onOpen={() => (isViewable(item) ? openLightbox(visible, item) : window.open(item.url, "_blank"))}
                            close={modalProps.onClose}
                        />
                    ))}
                </div>
            )}

            {view === ViewMode.Table && (
                <div className={cl("table")}>
                    <div className={cl("thead")}>
                        <span />
                        {([
                            [Column.Name, "Name"],
                            [Column.Author, "From"],
                            [Column.Type, "Type"],
                            [Column.Size, "Size"],
                            [Column.Channel, "Channel"],
                            [Column.Date, "Date"]
                        ] as [Column, string][]).map(([col, label]) => (
                            <button key={col} className={cl("th", sortColumn === col && "th-active")} onClick={() => sortBy(col)}>
                                {label}{sortColumn === col ? (sortAsc ? " ▲" : " ▼") : ""}
                            </button>
                        ))}
                        <span />
                    </div>
                    {visible.map(item => (
                        <div
                            key={item.id}
                            className={cl("tr", selected.has(item.id) && "row-selected")}
                            onClick={() => (isViewable(item) ? openLightbox(visible, item) : window.open(item.url, "_blank"))}
                        >
                            <div className={cl("td-thumb")}><Thumb item={item} box={32} /></div>
                            <span className={cl("td", "td-name")} title={item.filename}>{item.filename}</span>
                            <span className={cl("td")}>{item.authorName}</span>
                            <span className={cl("td")}>{kindLabel(item.kind)}</span>
                            <span className={cl("td")}>{formatBytes(item.size)}</span>
                            <span className={cl("td")}>{channelLabel(item.channelId)}</span>
                            <span className={cl("td")}>{formatDateTime(item.timestamp)}</span>
                            <ItemActions item={item} close={modalProps.onClose} />
                        </div>
                    ))}
                </div>
            )}

            <div className={cl("footer")}>
                {loading && <div className={cl("spinner")}>Loading…</div>}
                {!loading && !exhausted && items.length > 0 && (
                    <Button variant="secondary" size="small" onClick={() => void loadMore()}>
                        Load more
                    </Button>
                )}
                {!loading && exhausted && items.length > 0 && <div className={cl("end")}>End of results</div>}
            </div>
        </Modal>
    );
}

export function openMediaBrowser(channelId: string, guildId: string | null) {
    openModal(
        props => <MediaBrowser channelId={channelId} guildId={guildId} modalProps={props} />,
        { modalKey: "vc-media-tab" }
    );
}
