# Estate map card recipe

A card of « Le domaine » as a `.zip` (`specs/guest-app/guest-app-estate-map.md` rules 28-31):

```
card.json
images/   jpg, jpeg, png, webp — 10 MB each
videos/   mp4, mov in H.264 — 100 MB each
```

The archive is 200 MB at most and `card.json` 200 KB. File names: letters, digits, `.`, `_`, `-`, 80 characters at most.

## `card.json`

```json
{
  "format": "estate-map-card",
  "version": 1,
  "card": {
    "title": { "fr": "Les brebis", "en": "The sheep" },
    "teaser": { "fr": "…", "en": "…" },
    "cover": "images/pre.jpg",
    "position": { "lat": 45.1637, "lng": 4.6318 },
    "view": { "zoom": 18.4, "bearing": 0, "pitch": 56 },
    "fromArrival": false,
    "blocks": [
      { "type": "text", "data": { "html": { "fr": "<p>…</p>", "en": "<p>…</p>" } } },
      { "type": "portraits", "data": { "items": [ { "mediaId": "images/vanille.jpg", "name": "…", "line": { "fr": "…" }, "text": { "fr": "…" } } ] } }
    ]
  }
}
```

| Field | Rule |
|---|---|
| `title` | required, French required, 80 characters |
| `teaser` | optional, 120 characters |
| `cover` | optional; without it the first photo of the blocks |
| `position` | optional (the card then waits in « À placer »); within 5 km of the establishment |
| `view` | optional; zoom 12 to 21, bearing -180 to 360, pitch 0 to 75 |
| `fromArrival` | `true` keeps the card until 00:00 (Paris) on the arrival day |
| `blocks` | 60 at most |

Every text is `{ "fr": "…", "en": "…" }`, `en` optional. `name` of a portrait is plain text. Rich text (`text.html`) keeps paragraphs, line breaks, bold, italic, lists and `https:`, `tel:`, `mailto:` links.

## Blocks

A media field holds a file of the archive.

| `type` | `data` |
|---|---|
| `text` | `{ html }` |
| `image` | `{ mediaId, caption? }` |
| `gallery` | `{ items: [{ mediaId, caption? }] }` — 1 to 30 |
| `callout` | `{ tone: "info" \| "warning", title?, text }` |
| `faq` | `{ items: [{ question, answer }] }` — 1 to 50 |
| `button` | `{ label, target }` — `{ "kind": "url", "href": "https://…" }`, `{ "kind": "page", "slug": "…" }` or `{ "kind": "places" }` |
| `portraits` | `{ items: [{ mediaId, name, line?, text? }] }` — 1 to 60 |
| `timeline` | `{ steps: [{ date, title, text?, mediaIds? }] }` — 1 to 40 steps, 12 photos each; `date` is a free text too: `{ "fr": "Printemps 2022" }` |
| `beforeAfter` | `{ beforeId, afterId, caption? }` |
| `video` | `{ mediaId, posterId?, caption? }` — `mediaId` a file of `videos/`, `posterId` a photo (give one) |

## Import and export

- `POST /api/guest-app/estate-cards/import` — multipart, one `file`. `201 { card }`, or `422 { errors: [{ field, message }] }` with nothing written. Always a new draft.
- `GET /api/guest-app/estate-cards/:id/recipe` — the same recipe, to start from.

Both need an administrator session.
