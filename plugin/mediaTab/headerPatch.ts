/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 destination
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/**
 * The channel-header patch, kept in its own module so `tests/patch.test.mjs`
 * can run the exact same regex against a real Discord bundle. If you edit this,
 * the test tells you whether it still matches shipping Discord code.
 *
 * Target: webpack module 742589 in Discord's `web.*.js`, the channel HeaderBar.
 * It composes the icon toolbar and the search box:
 *
 *   function I(e){
 *     let{children:t,className:n,channelId:a,guildId:s,...,toolbar:c,mobileToolbar:I,...}=e;
 *     return jsx(HeaderBar,{...,toolbar:function(){
 *       if(null==c)return null;
 *       let e=null!=a&&!g;
 *       return r.Fr ? I : jsxs(i.Fragment,{children:[c, e&&!jq(a) ? jsx(SearchBar,{...}) : null]})
 *     }(),...})
 *   }
 *
 * Swapping that Fragment for our own component lets us insert an icon between
 * the toolbar and the search box, which is exactly where Discord's own call /
 * pin / member-list icons live.
 */
export const HEADER_PATCH = {
    /** unique across the whole bundle, and inside the module we want */
    find: 'name:"Search",renderLoader:',
    /**
     * Captures the minified names of `channelId` and `guildId` from the props
     * destructuring so they can be forwarded to our component, then rewrites
     * the Fragment that wraps [toolbar, searchBar].
     */
    match: /(channelId:(\i),guildId:(\i),)([\s\S]{0,600}?)(\i\.Fragment,\{children:\[)/,
    replace: (_m: string, head: string, channelId: string, guildId: string, between: string) =>
        `${head}${between}$self.HeaderToolbar,{vcChannelId:${channelId},vcGuildId:${guildId},children:[`
} as const;
