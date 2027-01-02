---
name: game-library
description: Prepare games for the guest app's library (« Ludothèque ») as a recipe (games.json + photos in a .zip) from the operator's photos of the boxes — board and outdoor games to borrow, online games, escape games — and import them as drafts. Use when the operator asks to add, describe, translate or complete games of the library.
---

# Preparing games for the library

A game is **data**. You write a recipe; GuestFlow judges it on import, all or nothing, and names every
refused field. For any doubt about behaviour, read `../plugins/guest-app/specs/guest-app/guest-app-game-library.md`.

## Steps

1. **Start from the operator's photos** of the boxes and what they say. Read the name, the ages, the
   players and the duration **on the box**; what cannot be read is asked, never guessed.
2. **Ask once, in one list,** for what only the operator knows: copies, price for the guest (none =
   free), replacement price, the address of an online game.
3. **Check what is already there:** `GET /api/guest-app/games/recipe` exports the library in this very
   format. A name already used is refused; an import never changes an existing game.
4. **Prepare the photos:** the operator's own, JPEG, PNG or WEBP, 2400 px on the long side, 10 MB at
   most. Convert HEIC. The first photo is the cover: the box or the game laid out, square framing.
5. **Write the presentation** in French and English: two to four sentences of your own on what players
   do and who will enjoy it. Warm, plain, never salesy.
6. **Zip and import** with the operator's ordinary administrator session: `POST
   /api/guest-app/games/import`, multipart, the archive in the field `file`. Or hand over the `.zip`
   for Studio → Établissement → Ludothèque → « Importer ». Ask for the access; never store it in a
   file of the repository.
7. **Report:** the games imported, what is still missing for each, and that they are drafts to read
   and put online in the Studio.

## The archive

`games.json` at the root and the photos in `images/` (file names: letters, digits, `.`, `_`, `-`).

```json
{
  "format": "game-library",
  "version": 1,
  "games": [
    {
      "name": { "fr": "Le Renard filou", "en": "The Sly Fox" },
      "presentation": { "fr": "<p>…</p>", "en": "<p>…</p>" },
      "kind": "board",
      "ages": { "min": 4, "max": 10 },
      "players": { "min": 2, "max": 4 },
      "duration": "20 min",
      "copies": 1,
      "url": "https://jeu.exemple.fr",
      "price": 4,
      "replacementPrice": 25,
      "photos": ["images/renard-1.jpg", "images/renard-2.jpg"]
    }
  ]
}
```

- 1 to 50 games per archive. An unknown field is refused.
- Required: `name.fr`, `kind`, `ages.min` (0-18), `players.min` and `players.max` (1-99).
- `kind`: `board`, `outdoor`, `digital` (Kelzik…) or `escape`.
- `name` 80 characters, `duration` 20, `presentation` 5 000 per language, 10 photos.
- `copies`: 0 to 20, what can be borrowed; 0 or absent for a game only played online.
- `url`: `https://` only. `price` and `replacementPrice`: euros, 0.01 to 500; leave out when none.
- Going online then needs a photo, a presentation, and a copy or an address.

## Never

- Copy a publisher's text or picture: write it, photograph it.
- Invent an age, a number of players, a price or a stock.
- Put a game online: the operator does.
