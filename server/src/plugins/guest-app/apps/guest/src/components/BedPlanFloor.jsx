/**
 * BedPlanFloor — one floor of the plan, drawn schematically (specs/guest-app/guest-app-party-and-beds.md rules 16-20): a box per room, its beds drawn by type as buttons, the
 * occupants as dots, the room's count, the cots as small boxes, the annotations of the room and of its visible beds (rule 11). The draft is the page's; this only draws it and reports the tap.
 *
 * Props: `floor` (`{ rooms: [{ id, name, cots, beds: [{ id, type, extra, places }] }] }`), `occ` (bedId → persons), `cots` (roomId → count), `showExtra` (the extra beds
 * are offered), `locked` (the plan is frozen: beds are not buttons), `onTap(bedId)`.
 */
import { useT } from '../i18n';

const CAP = { bunk: 'beds.cap.bunk', bunk3: 'beds.cap.bunk' };

export default function BedPlanFloor({
  floor, occ, cots, showExtra, locked = false, onTap,
}) {
  const t = useT();
  return (
    <div className="bedfloor">
      {floor.rooms.map((room) => {
        const people = room.beds.reduce((sum, bed) => sum + (occ[bed.id] || 0), 0);
        const cot = cots[room.id] || 0;
        const shown = room.beds.filter((bed) => !bed.extra || occ[bed.id] || showExtra);
        const notes = [room.note, ...shown.filter((bed) => bed.note).map((bed) => t('beds.noteOf', { type: t(`beds.type.${bed.extra ? 'extra' : bed.type}`), note: bed.note }))].filter(Boolean);
        const count = [people ? t('beds.roomCount', { n: people }) : '', cot ? `${cot} ${t('beds.cap.cot')}` : ''].filter(Boolean).join(' · ');
        return (
          <div key={room.id} className={`bedroom${room.beds.length > 3 ? ' wide' : ''}`}>
            <h3>{room.name}{count ? <small>{count}</small> : null}</h3>
            <div className="bedrow">
              {shown.map((bed) => {
                const n = occ[bed.id] || 0;
                const type = t(`beds.type.${bed.extra ? 'extra' : bed.type}`);
                const state = n ? t('beds.persons', { n }) : t('beds.free');
                const caption = bed.extra ? t('beds.cap.extra') : (CAP[bed.type] ? t(CAP[bed.type]) : '');
                return (
                  <button
                    key={bed.id}
                    type="button"
                    className={`bed ${bed.type}${bed.extra ? ' extra' : ''}${n ? ' on' : ''}`}
                    disabled={locked}
                    aria-label={t('beds.bedLabel', { type, room: room.name, state })}
                    onClick={() => onTap(bed.id)}
                  >
                    <span className="who" aria-hidden="true">{Array.from({ length: n }, (_, i) => <i key={i} className="dot" />)}</span>
                    {caption ? <span className="cap" aria-hidden="true">{caption}</span> : null}
                  </button>
                );
              })}
              {Array.from({ length: cot }, (_, i) => <span key={`cot${i}`} className="bed cot" aria-hidden="true"><span className="cap">{t('beds.cap.cot')}</span></span>)}
            </div>
            <div>{notes.map((note) => <p key={note} className="rnote">{note}</p>)}</div>
          </div>
        );
      })}
    </div>
  );
}
