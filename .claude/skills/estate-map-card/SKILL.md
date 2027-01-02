---
name: estate-map-card
description: Prepare a card of the guest app's estate map (« Le domaine ») as a recipe (card.json + photos and videos in a .zip) from an operator's request — the animals one by one, the bees, the story of a building and its works — and import it as a draft. Use when the operator asks to create, complete or duplicate a card of the estate map.
---

# Preparing a card of the estate map

A card is **data**. You write a recipe; GuestFlow judges it on import. Read
`docs/estate-map-card-recipe.md` for the format. For any doubt about behaviour, read
`../plugins/guest-app/specs/guest-app/guest-app-estate-map.md`.

## Steps

1. **Ask for the facts.** Names, dates, the story, who does what. Start from the photos and videos
   the operator gives you. To rework an existing card, export it first
   (`GET /api/guest-app/estate-cards/:id/recipe`).
2. **List what is missing** and ask for it. A card with a gap is better than a card with a guess.
3. **Sort and prepare the media.**
   - Photos: JPEG, PNG or WEBP, 2400 px on the long side, 10 MB at most. Convert HEIC.
   - Videos: H.264 in MP4, 100 MB at most
     (`ffmpeg -i in.mov -c:v libx264 -crf 23 -preset slow -vf "scale='min(1920,iw)':-2" -c:a aac -movflags +faststart out.mp4`).
     Take the poster from the first second.
4. **Write `card.json`** in French and English: a short title, a one-line teaser, then the blocks
   (portraits for animals one by one, timeline and before / after for works, gallery to show).
   Warm, plain, never salesy.
5. **Position:** only one the operator gave. Otherwise leave it out: the card waits in « À placer ».
6. **Zip and import** with the operator's ordinary administrator session
   (`POST /api/guest-app/estate-cards/import`), or hand over the `.zip` for « Importer » in the
   Studio. Ask for the access; never store it in a file of the repository.
7. **Report:** the card's title, what it contains, what is still missing, and that it is a draft to
   read and put online in Studio → Établissement → Le domaine.

## Never

- Invent a name, a date, an age or a story.
- Put a card online: the operator does.
- Send photos of a person who did not agree to appear.
