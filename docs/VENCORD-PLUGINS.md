# Writing Vencord plugins

A practical reference, written while building MediaTab against Vencord 1.14.16.
Useful if you want to add a second plugin to this checkout, or understand what
`index.tsx` is doing.

---

## Where plugins live

```
Vencord/src/plugins/       official plugins — don't edit these
Vencord/src/userplugins/   yours
```

Two valid layouts:

```
src/userplugins/myPlugin.ts          single file
src/userplugins/myPlugin/index.tsx   folder with an index
```

Invalid: `src/userplugins/myPlugin/myPlugin.ts`, nested folders like
`src/userplugins/group/myPlugin/index.tsx`, empty folders, empty files.

Custom plugins require building Vencord from source. The prebuilt installer
cannot load them.

### A note on symlinking

Symlinking your plugin folder into `src/userplugins/` **does not work**. esbuild
resolves the symlink to its real path, which is outside the Vencord checkout,
and Vencord's tsconfig `paths` aliases (`@utils/…`, `@webpack/common`, …) then
don't apply. TypeScript is happy; the build fails with
`Could not resolve "@webpack/common"`.

Copy instead. That's what `scripts/sync.sh` does.

---

## Minimal plugin

```tsx
import definePlugin from "@utils/types";

export default definePlugin({
    name: "MyPlugin",
    description: "does a thing",
    authors: [{ name: "you", id: 0n }],

    start() { /* on enable */ },
    stop()  { /* on disable */ }
});
```

Special files in a plugin folder:

| File | Runs in | For |
|---|---|---|
| `index.ts(x)` | Renderer (browser context) | Everything normal |
| `native.ts` | Node (main process) | Filesystem, child processes |
| `README.md` | — | Shown on the plugin's page |

---

## Plugin definition fields

The ones that matter, from `src/utils/types.ts`:

```tsx
export default definePlugin({
    name: string,
    description: string,
    authors: PluginAuthor[],
    tags?: PluginTag[],                 // "Utility", "Chat", … for search
    searchTerms?: string[],

    patches?: Patch[],                  // see below
    settings?: DefinedSettings,
    dependencies?: string[],            // other plugins that must be enabled

    start?(): void,
    stop?(): void,
    flux?: { [EVENT_NAME]: handler },   // Flux dispatcher subscriptions
    contextMenus?: Record<string, NavContextMenuPatchCallback>,
    commands?: Command[],               // slash commands

    chatBarButton?: ChatBarButtonData,
    messagePopoverButton?: MessagePopoverButtonData,
    renderMessageAccessory?: MessageAccessoryFactory,
    renderMessageDecoration?: MessageDecorationFactory,
    renderMemberListDecorator?: MemberListDecoratorFactory,
    userProfileBadge?: ProfileBadge,
    toolboxActions?: Record<string, () => void>,

    onMessageClick?, onBeforeMessageSend?, onBeforeMessageEdit?
});
```

**Plugins with patches require a full reload** (`Cmd+R`) to take effect.
`start()` / `stop()` run immediately on toggle, but patches are applied while
webpack modules load, so an existing session keeps the old code.

---

## Patches

Patches are what set Vencord apart: it rewrites Discord's module source **as
strings, before evaluation**, rather than monkey-patching afterwards.

```tsx
patches: [
    {
        find: "some unique string in the target module",
        replacement: {
            match: /pattern/,
            replace: "replacement"
        },
        predicate: () => settings.store.someToggle,   // optional
        all: false,        // apply to every matching module, not just the first
        noWarn: false,     // suppress the console warning if it doesn't match
        group: false       // treat multiple replacements as all-or-nothing
    }
]
```

### `find`

Identifies the module. Pick something stable:

- ✅ i18n keys, `aria-label` text, `data-` attributes, error message strings,
  `name:"Something"` in lazy-component declarations
- ❌ minified identifiers (`e`, `n`, `i.jsx`) — they change every build

Verify uniqueness. A `find` that matches two modules patches the wrong one; a
`find` that matches none makes the whole patch dead code with only a console
warning. MediaTab has a test asserting its `find` hits exactly once in Discord's
real bundle.

### `match` and `replace`

Special syntax inside patches:

| Token | Meaning |
|---|---|
| `\i` | Expands to `[A-Za-z_$][\w$]*` — a minified identifier |
| `$self` | Your plugin object, so `$self.myMethod` calls back into your code |
| `$&` | The whole match (standard JS) |
| `$1`, `$2` | Capture groups (standard JS) |

`replace` can be a string or a function. A function is much easier to read when
you need captured identifiers:

```tsx
match: /(channelId:(\i),guildId:(\i),)([\s\S]{0,600}?)(\i\.Fragment,\{children:\[)/,
replace: (_, head, channelId, guildId, between) =>
    `${head}${between}$self.HeaderToolbar,{vcChannelId:${channelId},vcGuildId:${guildId},children:[`
```

Patterns worth knowing:

```tsx
// append to an array of components
match: /(\i)\.push\(\i\)/, replace: "$&,$1.push($self.MyThing())"

// insert at the top of a function body
match: /(?<=function myFn\(\i\)\{)/, replace: "$self.hook(arguments);"

// swap a component
match: /\i\.Fragment,/, replace: "$self.Wrapper,"

// add a condition
match: /(?<=\.id\)\))(?=&&\i)/, replace: "&&!$self.shouldHide($1)"
```

### Getting values out of minified scope

The problem that comes up constantly: your injected component needs a variable
that only exists inside the minified function. Two options.

**Capture the identifier name and pass it as a prop** — precise, works in every
render context:

```tsx
match: /(channelId:(\i),)([\s\S]{0,200}?)(\i\.Fragment,\{children:\[)/,
replace: (_, head, cid, mid) => `${head}${mid}$self.Wrapper,{vcChannelId:${cid},children:[`
```

**Read a store instead** — simpler, but wrong wherever the component is rendered
for something other than the currently-selected channel (popouts, sidebar chats,
search results):

```tsx
import { getCurrentChannel } from "@utils/discord";
```

MediaTab uses the first approach for exactly that reason.

### Debugging a patch

1. DevTools → Console. Vencord logs
   `Patch by <Plugin> (<find>) errored` or a "found no module" warning.
2. `pnpm buildReporter` builds a headless reporter that runs every patch and
   reports failures — how upstream catches breakage in bulk.
3. Enable the **DevCompanion** plugin plus the Vencord VS Code extension to
   evaluate patches against the running client.
4. Or do what this project does: download Discord's bundle and run the regex
   against it in a test. See [TESTING.md](TESTING.md).

---

## Finding Discord's internals

From `@webpack`:

```ts
findByProps("sendMessage", "editMessage")     // module exporting these props
findByCode("someCodeSubstring")               // module whose source contains this
findComponentByCode(".HEADER_BAR", "foo")     // React component by source
findStore("MessageStore")
findByPropsLazy(...)                          // deferred until first access
findComponentByCodeLazy(...)
findCssClassesLazy("button", "wrapper")       // minified CSS class names
mapMangledModuleLazy(find, { key: filter })   // name mangled exports
```

Use the **`Lazy` variants at module top level** — plain finders run immediately,
before webpack is ready.

Discord components change often, so filters rot. A live example: `VencordToolbox`
looks for `findComponentByCodeLazy(".HEADER_BAR_BADGE_BOTTOM,", 'position:"bottom"')`,
and `position:"bottom"` no longer appears in that component. When a lookup is
load-bearing, either verify the filter or avoid the dependency — MediaTab hand-rolls
its button rather than inherit that risk.

### What's already wrapped for you

`@webpack/common` re-exports the useful things, so you rarely need a finder:

```ts
// stores
ChannelStore, UserStore, GuildStore, MessageStore, SelectedChannelStore,
SelectedGuildStore, RelationshipStore, PermissionStore, GuildMemberStore, …

// components
Button, Text, Forms, TextInput, TextArea, Select, SearchableSelect, Slider,
Switch, Checkbox, Tooltip, Popout, Modal, ConfirmModal, TabBar, Avatar,
Clickable, ScrollerThin, Timestamp, MaskedLink, …

// react
React, useState, useEffect, useMemo, useCallback, useRef, useReducer

// utilities
RestAPI, Constants, FluxDispatcher, SnowflakeUtils, NavigationRouter,
ChannelRouter, MessageActions, IconUtils, UserUtils, showToast, Toasts,
Parser, moment, lodash, i18n, …
```

Plus `@utils/*`: `openModal`, `openMediaModal`, `openImageModal`,
`copyToClipboard`, `classNameFactory`, `Logger`, `getCurrentChannel`,
`getIntlMessage`.

---

## Settings

```ts
import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

const settings = definePluginSettings({
    enableThing: {
        type: OptionType.BOOLEAN,
        default: true,
        description: "Shown in the settings UI",
        restartNeeded: true          // true for anything a patch reads
    },
    mode: {
        type: OptionType.SELECT,
        description: "…",
        options: [
            { label: "A", value: "a", default: true },
            { label: "B", value: "b" }
        ]
    },
    size: {
        type: OptionType.SLIDER,
        description: "…",
        default: 140,
        markers: [80, 120, 160, 200],
        stickToMarkers: false
    }
});

// read anywhere
settings.store.enableThing;
```

Types: `STRING`, `NUMBER`, `BIGINT`, `BOOLEAN`, `SELECT`, `SLIDER`,
`COMPONENT`, `CUSTOM`. Values persist automatically.

A setting a patch depends on needs `restartNeeded: true` and is usually paired
with `predicate: () => settings.store.x` on the patch.

---

## UI without patching

Prefer these — they can't break on a Discord update.

**Modal**

```tsx
import { openModal } from "@webpack/common";
import { Modal } from "@webpack/common";

openModal(props => (
    <Modal {...props} size="xxl" title="Title" subtitle="…"
           input={<Toolbar />}        // slot above the content
           actions={[{ text: "OK", variant: "primary", onClick: … }]}
           scrollerRef={ref} onScroll={onScroll}>
        content
    </Modal>
));
```

Sizes `sm` | `md` | `lg` | `xl` | `xxl`. Note `ModalProps` has **no**
`className`. The `ModalRoot` / `ModalHeader` / `ModalContent` components in
`@utils/modal` are deprecated in favour of this single `Modal`.

**Media lightbox**

```tsx
import { openMediaModal } from "@utils/modal";

openMediaModal({
    items: [{ url, original, type: "IMAGE", width, height, animated }],
    startingIndex: 0
});
```

Always pass both `width` and `height`, or the plugin depends on Vencord's
`DynamicImageModalAPI` being enabled.

**Chat bar button**

```tsx
import { ChatBarButton } from "@api/ChatButtons";

chatBarButton: {
    icon: MyIcon,
    render: ({ channel, isMainChat }) => isMainChat
        ? <ChatBarButton tooltip="Thing" onClick={…}><MyIcon /></ChatBarButton>
        : null
}
```

**Context menus**

```tsx
import { Menu } from "@webpack/common";

contextMenus: {
    "channel-context": (children, { channel }) => {
        children.push(<Menu.MenuItem id="my-item" label="Do it" action={…} />);
    }
}
```

Useful nav ids: `channel-context`, `user-context`, `message`, `guild-context`,
`gdm-context`, `thread-context`, `dev-context`. Use
`findGroupChildrenByChildId` from `@api/ContextMenu` to insert next to a
specific existing item rather than appending.

---

## Commands

```tsx
import { ApplicationCommandInputType, ApplicationCommandOptionType } from "@api/Commands";

commands: [{
    name: "media",
    description: "Open the media browser",
    inputType: ApplicationCommandInputType.BUILT_IN,
    options: [{ name: "query", type: ApplicationCommandOptionType.STRING, description: "…" }],
    execute: (opts, ctx) => { /* ctx.channel */ }
}]
```

---

## Build and test commands

Run these inside the `Vencord/` checkout:

```bash
pnpm build            # production build into dist/
pnpm watch            # rebuild on change
pnpm inject           # point Discord at this build
pnpm uninject         # undo
pnpm test:ts          # typecheck only
pnpm lint             # eslint
pnpm lint:fix         # autofix, including import order and file headers
pnpm buildReporter    # headless run that reports failing patches
```

Vencord's lint enforces a file header. Every source file must start with:

```
/*
 * Vencord, a Discord client mod
 * Copyright (c) <year> <author>
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
```

`pnpm lint-styles` deliberately skips `src/userplugins`, so check your CSS with
`npx stylelint "src/userplugins/yourPlugin/*.css"` yourself.

---

## Checklist for a new plugin

- [ ] Folder under `src/userplugins/name/` with `index.tsx`
- [ ] Correct file header in every source file
- [ ] `find` strings verified unique against a real Discord bundle
- [ ] `Lazy` finders at module top level
- [ ] Injected components wrapped in `<ErrorBoundary noop>`
- [ ] Settings a patch reads marked `restartNeeded: true`
- [ ] Official APIs preferred over patches wherever possible
- [ ] `pnpm test:ts && pnpm lint && pnpm build` all clean
- [ ] Tested with a reload (`Cmd+R`), not just a plugin toggle

---

## Sources

- [Vencord plugin docs](https://docs.vencord.dev/plugins/)
- [Installing custom plugins](https://docs.vencord.dev/installing/custom-plugins/)
- [sunnniee's unofficial plugin guide](https://gist.github.com/sunnniee/28bd595f8c07992f6d03289911289ba8)
- Vencord source at v1.14.16 — `src/utils/types.ts`, `src/api/`,
  `src/webpack/common/`, and the existing plugins, which are the best reference
  by a distance.
