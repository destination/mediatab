/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 destination
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import "./styles.css";

import { ChatBarButton, ChatBarButtonFactory } from "@api/ChatButtons";
import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import ErrorBoundary from "@components/ErrorBoundary";
import { classNameFactory } from "@utils/css";
import definePlugin from "@utils/types";
import { Channel, User } from "@vencord/discord-types";
import { ChannelStore, Menu, Tooltip } from "@webpack/common";
import type { PropsWithChildren, ReactNode } from "react";

import { HEADER_PATCH } from "./headerPatch";
import { openMediaBrowser } from "./MediaBrowser";
import { settings } from "./settings";

const cl = classNameFactory("vc-mt-");

/** Stacked-photos glyph, sized to match Discord's own 24px header icons. */
function MediaIcon(props: { className?: string; }) {
    return (
        <svg
            {...props}
            width="24"
            height="24"
            viewBox="0 0 24 24"
            aria-hidden
        >
            <path
                fill="currentColor"
                d="M8 3a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2H8Zm11 11.4-3.3-3.9a1 1 0 0 0-1.5 0l-2.4 2.8-1.6-1.7a1 1 0 0 0-1.5 0L8 13V5h11v9.4ZM16 7.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z"
            />
            <path
                fill="currentColor"
                d="M4 7a1 1 0 0 1 1 1v10a1 1 0 0 0 1 1h11a1 1 0 1 1 0 2H6a3 3 0 0 1-3-3V8a1 1 0 0 1 1-1Z"
            />
        </svg>
    );
}

function open(channel: Channel | null | undefined) {
    if (!channel) return;
    openMediaBrowser(channel.id, (channel as any).guild_id ?? null);
}

// ─────────────────────────────────────────────────── channel header button ──

function HeaderButton({ channelId, guildId }: { channelId: string; guildId: string | null; }) {
    return (
        <Tooltip text="Media">
            {tooltipProps => (
                <button
                    {...tooltipProps}
                    className={cl("header-btn")}
                    aria-label="Media"
                    onClick={() => openMediaBrowser(channelId, guildId)}
                >
                    <MediaIcon />
                </button>
            )}
        </Tooltip>
    );
}

// ──────────────────────────────────────────────────────────── context menus ──

const makeItem = (channel: Channel | undefined) => (
    <Menu.MenuItem
        id="vc-media-tab"
        label="View Media"
        action={() => open(channel)}
    />
);

const channelContext: NavContextMenuPatchCallback = (children, props: { channel?: Channel; }) => {
    if (!props?.channel) return;
    children.push(makeItem(props.channel));
};

const userContext: NavContextMenuPatchCallback = (children, props: { user?: User; channel?: Channel; }) => {
    // only useful when we're already looking at a channel shared with them
    if (!props?.channel) return;
    children.push(makeItem(props.channel));
};

// ────────────────────────────────────────────────────────── the plugin body ──

export default definePlugin({
    name: "MediaTab",
    description:
        "Adds a Media button to the channel header that opens a searchable, filterable browser for every image, video, GIF, file and link in the channel or server.",
    authors: [{ name: "destination", id: 0n }],
    tags: ["Utility", "Chat"],

    settings,

    patches: [
        {
            // The channel HeaderBar. See headerPatch.ts for the shape of the
            // code being rewritten; tests/patch.test.mjs checks this regex
            // against a real Discord bundle.
            find: HEADER_PATCH.find,
            predicate: () => settings.store.headerButton,
            replacement: {
                match: HEADER_PATCH.match,
                replace: HEADER_PATCH.replace
            }
        }
    ],

    /** Replaces the header toolbar's Fragment so we can slot our icon in. */
    HeaderToolbar({ vcChannelId, vcGuildId, children }: PropsWithChildren<{ vcChannelId?: string; vcGuildId?: string; }>) {
        const list = Array.isArray(children) ? children : [children];

        return (
            <>
                {list[0]}
                {vcChannelId && (
                    <ErrorBoundary key="vc-media-tab" noop>
                        <HeaderButton channelId={vcChannelId} guildId={vcGuildId ?? null} />
                    </ErrorBoundary>
                )}
                {list.slice(1) as ReactNode[]}
            </>
        );
    },

    chatBarButton: {
        icon: MediaIcon,
        render: (({ channel, isMainChat }) => {
            if (!isMainChat || !settings.store.chatBarButton) return null;
            return (
                <ChatBarButton tooltip="Media" onClick={() => open(channel)}>
                    <MediaIcon />
                </ChatBarButton>
            );
        }) as ChatBarButtonFactory
    },

    contextMenus: {
        "channel-context": channelContext,
        "gdm-context": channelContext,
        "thread-context": channelContext,
        "user-context": userContext
    },

    /** Exposed so it can be called from the console or other plugins. */
    openMediaBrowser,

    openForCurrentChannel(channelId: string) {
        const channel = ChannelStore.getChannel(channelId);
        open(channel);
    }
});
