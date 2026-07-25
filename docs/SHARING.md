# Giving it to a friend

Short version: they need Vencord installed the normal way, then three commands.

There is no way around building it — Vencord compiles plugins into its bundle,
so there's no file to drop in. See
[VENCORD-PLUGINS.md](VENCORD-PLUGINS.md) for why. The build is quick and the
scripts handle it.

---

## What they need first

| | |
|---|---|
| **Vencord** | Installed normally from [vencord.dev/download](https://vencord.dev/download/). Start Discord once and confirm the Vencord tab appears in Settings. |
| **Node.js 22+** | [nodejs.org](https://nodejs.org/) — the LTS build is fine |
| **git** | Preinstalled on macOS and Linux. On Windows: [git-scm.com](https://git-scm.com/), which also gives them Git Bash |

Works on macOS, Windows and Linux. Windows users should run the commands in
**Git Bash**, not PowerShell.

---

## Getting them the code

### Option A — a git repo (best)

Push this project somewhere they can clone:

```bash
cd ~/Documents/code/random-quick/vencord-custom-media-extension
git init
git add .
git commit -m "MediaTab"
gh repo create mediatab --private --source=. --push   # or --public
```

`Vencord/` and the test caches are gitignored, so you're only sharing the
plugin, scripts and docs — a few hundred KB.

If the repo is private, add them as a collaborator, or just use Option B.

### Option B — a zip

```bash
cd ~/Documents/code/random-quick
zip -r mediatab.zip vencord-custom-media-extension \
    -x '*/Vencord/*' '*/tests/.build/*' '*/tests/.cache/*' '*/.git/*' \
       '*/vencord-settings-backup-*/*'
```

Send them `mediatab.zip`. Same contents as the repo.

### Not recommended — sending a built `dist/`

You *could* zip `Vencord/dist/` and have them drop it into their Vencord data
folder, skipping the build entirely. It would work.

Don't do this, and don't accept it from anyone else. "Replace your Discord
client code with this bundle I sent you" is exactly the shape of every Discord
token stealer. Your friend cannot read a minified 700KB bundle to check what's
in it. Building from source means they run code they can actually inspect, from
a Vencord checkout they cloned themselves. Keep that property.

---

## What they run

```bash
git clone <your repo url> mediatab      # or unzip mediatab.zip
cd mediatab

./scripts/setup.sh       # clones Vencord, installs deps, builds — ~2 minutes

# quit Discord completely first (Cmd+Q / tray → Quit, not just the window)
./scripts/install.sh
```

Then in Discord:

1. **Settings → Vencord → Plugins**
2. Search **MediaTab**, toggle it on
3. Reload with `Ctrl+R` / `Cmd+R`

The Media icon appears in the channel header.

---

## What the scripts do on their machine

`install.sh` finds their Vencord data folder automatically:

| Platform | Location |
|---|---|
| macOS | `~/Library/Application Support/Vencord` |
| Linux | `~/.config/Vencord` (or `$XDG_CONFIG_HOME/Vencord`) |
| Windows | `%APPDATA%\Vencord` |

If they have an unusual install — Vesktop, flatpak, portable — they can point at
it directly:

```bash
VENCORD_DIR="/path/to/Vencord" ./scripts/install.sh
```

It then symlinks that folder's `dist/` at the build in their clone. Their
Discord app bundle is never modified, their stock Vencord build is moved aside
rather than deleted, and their settings are backed up first. Fully reversible
with `./scripts/uninstall.sh`.

On Windows without Developer Mode, symlinks aren't allowed, so the script copies
the build instead and tells them to re-run it after each rebuild.

---

## Things to tell them

**It's a ToS thing.** Client mods are against Discord's Terms of Service, though
nobody gets banned for using them. Point them at
[RULES-AND-RISK.md](RULES-AND-RISK.md) — it's the honest version, including why
"undetectable" isn't something anyone can promise.

**Their auto-updater gets turned off.** Vencord's updater replaces `dist/` with
a downloaded release, which would wipe the plugin out. They update with
`./scripts/update.sh` instead, which pulls the latest Vencord, rebuilds, and
verifies the plugin's patch still matches Discord's current code.

**Don't screenshot it in servers that ban client mods.** The Media browser is
visibly not stock Discord.

**If the header button goes missing after a Discord update**, that's the patch.
Right-click a channel → **View Media** still works, and
[MAINTENANCE.md](MAINTENANCE.md) explains the fix — which is usually a one-line
regex change, with tests that tell you when it's right.

---

## If they hit trouble

| Symptom | Fix |
|---|---|
| `Could not find a Vencord install` | They haven't installed Vencord yet, or it's in a custom location — use `VENCORD_DIR=...` |
| `Discord is still running` | Closing the window isn't quitting. macOS `Cmd+Q`; Windows/Linux quit from the tray icon |
| `node >= 22 required` | Update Node from nodejs.org |
| Plugin isn't in the list | The build didn't include it — re-run `./scripts/setup.sh` and check for errors |
| Plugin is listed but no button | They enabled it but didn't reload. `Ctrl+R` / `Cmd+R` |
| Everything looks right, still nothing | DevTools console, look for `Patch by MediaTab`. See [MAINTENANCE.md](MAINTENANCE.md) |
