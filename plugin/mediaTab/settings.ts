/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 destination
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

import { MediaFilter, ViewMode } from "./types";

export const settings = definePluginSettings({
    headerButton: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Show the Media button in the channel header, next to the pin and member-list icons",
        restartNeeded: true
    },
    chatBarButton: {
        type: OptionType.BOOLEAN,
        default: false,
        description: "Also show a Media button next to the message box"
    },
    defaultFilter: {
        type: OptionType.SELECT,
        description: "Which tab the browser opens on",
        options: [
            { label: "All", value: MediaFilter.All },
            { label: "Images", value: MediaFilter.Images, default: true },
            { label: "Videos", value: MediaFilter.Videos },
            { label: "GIFs", value: MediaFilter.Gifs },
            { label: "Files", value: MediaFilter.Files },
            { label: "Links", value: MediaFilter.Links }
        ]
    },
    defaultView: {
        type: OptionType.SELECT,
        description: "Default layout",
        options: [
            { label: "Grid", value: ViewMode.Grid, default: true },
            { label: "List", value: ViewMode.List },
            { label: "Details table", value: ViewMode.Table }
        ]
    },
    columns: {
        type: OptionType.SELECT,
        description: "How many items per row in grid view",
        options: [
            { label: "Fit as many as possible", value: 0 },
            { label: "2 per row", value: 2 },
            { label: "3 per row", value: 3 },
            { label: "4 per row", value: 4, default: true },
            { label: "5 per row", value: 5 },
            { label: "6 per row", value: 6 },
            { label: "8 per row", value: 8 },
            { label: "10 per row", value: 10 }
        ]
    },
    tileSize: {
        type: OptionType.SLIDER,
        description: "Tile size in pixels, used when the grid is set to fit as many as possible",
        default: 140,
        markers: [80, 100, 120, 140, 160, 200, 240],
        stickToMarkers: false
    },
    blurSpoilers: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Blur media that was sent as a spoiler"
    }
});
