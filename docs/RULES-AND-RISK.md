# Rules, risk, and what this plugin does and doesn't do

Straight answers, including the ones you might not want.

---

## The short version

**Client mods are against Discord's Terms of Service.** Vencord says so itself:

> "Client modifications are against Discord's Terms of Service."
> — [Vencord FAQ](https://vencord.dev/faq/)

Discord's ToS §11 prohibits modifying, adapting, reverse engineering,
decompiling or creating derivative works of the service. Vencord is all of
those things. So is this plugin, by extension.

**In practice, nobody gets banned for it.** Vencord's own FAQ again:

> "Discord is pretty indifferent about them and there are no known cases of
> users getting banned for using client mods!"

Discord's enforcement attention goes to self-bots, spam tooling, mass DM
automation and malware — things that harm other users or the platform. Reading
your own message history in a nicer UI is not on that list.

**But the risk isn't zero, and it isn't mine to promise away.** Discord can
change its enforcement posture whenever it likes. If losing your account would
be genuinely bad — it's tied to a business, a community you run, purchases you
care about — that's a real consideration, and Vencord's own advice is to skip
client mods entirely in that case.

---

## On "make it undetectable"

I want to be straight with you about this, because it's two different requests
wearing the same words.

**What I did do:** made the plugin behave exactly like the normal Discord
client. That's ordinary good engineering. It means it doesn't generate weird
traffic, doesn't trip automated anti-abuse heuristics, and doesn't get you rate
limited. Details in the next section.

**What I didn't do, and won't:** build anything designed to defeat Discord's
ability to detect client mods — spoofing the client fingerprint, hiding the
modification from integrity checks, faking what build you're running. That's
evasion tooling, it's a different thing from "behave normally", and I'm not
going to write it.

**What nobody can honestly promise:** that a client mod is undetectable.
Vencord patches Discord's own JavaScript in the renderer process. Discord's code
runs in the same process and could inspect its own environment any time it
decided to. It currently doesn't do this aggressively — that's a policy choice
on their part, not a technical impossibility. Anyone telling you a client mod is
undetectable is telling you what they hope, not what they know.

The realistic protection isn't stealth. It's not doing anything worth
investigating, which is the design goal below.

---

## How this plugin stays boring

The genuine risk with client mods isn't the mod — it's plugins that behave in
ways a human at a keyboard couldn't. Vencord's FAQ warns about exactly this:
"do not use any plugins that implement abusive behaviour."

So, concretely:

| Behaviour | MediaTab |
|---|---|
| Sends messages, reacts, joins, or DMs on your behalf | Never. Read-only. |
| Automation, scheduling, background polling | None. Every request follows a click. |
| Reads channels you don't have access to | No. Uses your own permissions; a 403 is surfaced as a 403. |
| Bypasses Nitro or other paid limits | No. |
| Custom HTTP client, hand-rolled auth headers | No — uses Discord's own `RestAPI`. |
| Multiple requests in flight | No. Single paced queue, 350ms minimum gap. |
| Ignores rate limits | No. Honours `retry_after` on 429 and 202. |
| Unusual endpoints | No. Only `/messages/search`, the same endpoint the search box uses. |
| Telemetry, analytics, phoning home | None. |

Two of those deserve elaboration.

### It uses Discord's own HTTP client

Every request goes through `RestAPI` from `@webpack/common` — the same module
Discord's own UI uses. That means the auth token, API version, super-properties
header, user agent and rate-limit queue are all Discord's own, unmodified. At
the network layer, a MediaTab search is byte-for-byte shaped like a search you
typed into the search box, because it goes through the same code path.

The alternative — a raw `fetch` with a hand-attached token — would be both
easier to get wrong and the sort of thing that stands out. It isn't done here.

### One request at a time, paced

This is the one place the original design needed fixing, and it's worth
recording why.

The "All" tab searches five media types. The first version fired all five
requests in parallel per page. Functionally fine — but Discord's client only
ever has one search in flight, because a human triggered it. Five simultaneous
searches is a pattern no human produces at a keyboard.

So all search traffic now goes through a single queue with a 350ms minimum gap:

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

Slower on the All tab — about 2.5 seconds for the first page instead of half a
second. Worth it: it's also the single best defence against getting rate
limited, which was the more likely annoyance anyway. There's a test asserting
concurrency never exceeds 1 and that requests are properly spaced, so this can't
be regressed by accident.

The default tab is Images precisely because it's a single stream.

---

## Practical advice

**Don't screenshot it in servers that ban client mods.** This is the one that
actually catches people out, and it's Vencord's own advice. Some communities —
particularly Discord's own support servers and some large moderated servers —
will ban you for showing a modified client. The Media browser is visibly not
stock Discord. Crop it, or don't post it there.

**Don't hammer it.** Search is rate limited per account. The plugin paces itself,
but repeatedly re-running whole-server searches across a huge guild is a lot of
requests. Use narrow filters.

**Bulk download is CDN traffic, not API traffic**, and files are fetched 250ms
apart. Downloading hundreds of files at once is still worth being sensible about.

**Keep Vencord updated.** `./scripts/update.sh` pulls the latest, rebuilds, and
re-checks the plugin's patch against Discord's current code. (Re-running the
one-line installer does the same minus the patch check.)
Vencord's own auto-updater is switched off by `install.sh`, because it replaces
`dist/` with a downloaded release and would wipe out this build. Running an
outdated client mod is the more realistic risk here — stale patches break, and
broken patches can throw errors in Discord's own code paths. Update every few
weeks.

**Discord itself is not modified by this project.** `install.sh` only points
Vencord's existing `dist/` folder at this build. The `app.asar` shim was already
there from the official Vencord installer.

---

## What I'd say if you asked "should I run this"

For a normal personal account: the risk is low, the feature is read-only, and it
generates less unusual traffic than plenty of officially bundled Vencord
plugins. Historically, no one has been banned for this class of thing.

For an account you genuinely can't afford to lose: it's still a ToS violation
and I can't promise you it's safe. That's a real judgement call, and it's yours.

---

## Sources

- [Vencord FAQ](https://vencord.dev/faq/) — the ToS position and ban-risk
  statement quoted above
- [Is Vencord Safe?](https://vencord.cc/docs/security/) — Vencord's security
  documentation
- Discord Terms of Service §11 — the restriction on modifying the service
