/**
 * `guest_estate_cards` — the cards of the estate map (specs/guest-app/guest-app-estate-map.md §5). One list for the whole
 * establishment. A factory: the plugin builds it on `ctx.db`, tests on an in-memory database.
 */

const fromRow = (row) => ({
  id: row.id,
  title: JSON.parse(row.title),
  teaser: row.teaser ? JSON.parse(row.teaser) : null,
  coverMediaId: row.coverMediaId,
  lat: row.lat,
  lng: row.lng,
  zoom: row.zoom,
  bearing: row.bearing,
  pitch: row.pitch,
  blocks: JSON.parse(row.blocks),
  sortOrder: row.sortOrder,
  published: Number(row.published) === 1,
  fromArrival: Number(row.fromArrival) === 1,
});

const COLUMNS = Object.freeze(['title', 'teaser', 'coverMediaId', 'lat', 'lng', 'zoom', 'bearing', 'pitch', 'blocks', 'fromArrival']);

const valuesOf = (card) => [
  JSON.stringify(card.title), card.teaser ? JSON.stringify(card.teaser) : null, card.coverMediaId, card.lat, card.lng,
  card.zoom, card.bearing, card.pitch, JSON.stringify(card.blocks), card.fromArrival ? 1 : 0,
];

function createEstateCardsModel(db) {
  const all = () => db.prepare('SELECT * FROM guest_estate_cards ORDER BY sortOrder, id').all().map(fromRow);
  const published = () => db.prepare('SELECT * FROM guest_estate_cards WHERE published = 1 ORDER BY sortOrder, id').all().map(fromRow);
  const countPublished = () => db.prepare('SELECT COUNT(*) AS n FROM guest_estate_cards WHERE published = 1').get().n;
  const get = (id) => {
    const row = db.prepare('SELECT * FROM guest_estate_cards WHERE id = ?').get(Number(id));
    return row ? fromRow(row) : null;
  };

  /** A new card is a draft, after the last one. */
  function insert(card, { now }) {
    const stamp = now.toISOString();
    const { lastInsertRowid } = db.prepare(`INSERT INTO guest_estate_cards (${COLUMNS.join(', ')}, sortOrder, createdAt, updatedAt)
      VALUES (${COLUMNS.map(() => '?').join(', ')}, (SELECT COALESCE(MAX(sortOrder) + 1, 0) FROM guest_estate_cards), ?, ?)`)
      .run(...valuesOf(card), stamp, stamp);
    return get(lastInsertRowid);
  }

  function update(id, card, { now }) {
    db.prepare(`UPDATE guest_estate_cards SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')}, updatedAt = ? WHERE id = ?`)
      .run(...valuesOf(card), now.toISOString(), Number(id));
    return get(id);
  }

  function setPublished(id, value, { now }) {
    db.prepare('UPDATE guest_estate_cards SET published = ?, updatedAt = ? WHERE id = ?').run(value ? 1 : 0, now.toISOString(), Number(id));
    return get(id);
  }

  function setPosition(id, { lat, lng }, { now }) {
    db.prepare('UPDATE guest_estate_cards SET lat = ?, lng = ?, updatedAt = ? WHERE id = ?').run(lat, lng, now.toISOString(), Number(id));
    return get(id);
  }

  const setOrder = db.transaction((ids) => {
    const write = db.prepare('UPDATE guest_estate_cards SET sortOrder = ? WHERE id = ?');
    ids.forEach((id, order) => write.run(order, id));
  });

  const remove = (id) => db.prepare('DELETE FROM guest_estate_cards WHERE id = ?').run(Number(id)).changes > 0;

  return {
    all, countPublished, get, insert, published, remove, setOrder, setPosition, setPublished, update,
  };
}

module.exports = createEstateCardsModel;
