# MediaTab

Adds a **Media** button to the channel header that opens a browsable gallery of
every image, video, GIF, file and link in the channel, DM or server — like the
media tab on mobile, with real filters.

## Opening it

- The media icon in the channel header, next to the pin and member-list icons
- Right-click a channel, thread, group DM or user → **View Media**
- A button next to the message box, if you enable it in settings

## Filters

Tabs for **All · Images · Videos · GIFs · Audio · Files · Links**, plus:

- Free-text search over message content
- Author, multi-select and searchable
- Newest / oldest / most relevant
- This channel, or the whole server
- Date range, file extension, pinned only

## Layouts

- **Grid** — choose 2 to 10 items per row from the toolbar (4 by default), or
  "Fit to width" with an adjustable tile size
- **List** — name, author, channel, date, type, size
- **Details** — a sortable table; click a column header to sort

Newest first by default.

## Actions

Hover any item for **Jump to message**, **Copy link** and **Download**. Click the
checkbox to select several, then download them all or copy every link at once.

Clicking an image or video opens Discord's own viewer loaded with the whole
result set, so the arrow keys walk through the gallery.

## Notes

- Uses Discord's own message search through Discord's own HTTP client, so
  results are limited to channels you can read. Requests go out one at a time,
  paced, and rate limits or "server still indexing" responses are retried
  automatically. Nothing is sent, posted or automated — it only reads.
- Thumbnails are fetched resized, not full resolution.
- Spoilered media is blurred until hovered.
- The header button relies on a patch. If a Discord update breaks it, the context
  menu entry and the chat bar button keep working.
