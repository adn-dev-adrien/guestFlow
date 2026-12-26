/**
 * OverflowCard — « Option : l'Annexe » of the « Voyageurs » page (specs/guest-app/guest-app-party-and-beds.md rules 33-34): the overflow lodging the Studio names, offered as soon as a
 * traveller is being added. Its words (name, description sentence, « not free ») come from the server; the card holds a switch and a stepper of persons, nothing else.
 *
 * Props: `overflow` (the server's `GET /party` object), `on`, `locked` (the main lodging is exceeded: the switch is on and stays on), `lockedMax` (the main lodging's ceiling, for the
 * sentence), `mainName`, `persons`, `maxPersons`, `minPersons`, `onToggle(next)`, `onPersons(n)`.
 */
import QuantityStepper from './QuantityStepper';
import { useT } from '../i18n';

export default function OverflowCard({
  overflow, on, locked, lockedMax, persons, minPersons = 1, maxPersons, onToggle, onPersons,
}) {
  const t = useT();
  return (
    <section className="bedpanel" aria-label={t('party.overflow.title', { name: overflow.name })}>
      <em className="eb">{t('party.overflow.title', { name: overflow.name })}</em>
      <p className="txt">{overflow.sentence}</p>
      {overflow.free ? (
        <>
          <label className="cotrow">
            <span>{t('party.overflow.switch', { name: overflow.name })}</span>
            <input type="checkbox" role="switch" checked={on || locked} disabled={locked} onChange={(e) => onToggle(e.target.checked)} />
          </label>
          {locked ? <p className="hint">{t('party.overflow.locked', { max: lockedMax, main: overflow.mainName, name: overflow.name })}</p> : null}
          {on || locked ? (
            <div className="cotrow">
              <span>{t('party.overflow.persons', { name: overflow.name })}</span>
              <QuantityStepper small min={minPersons} max={maxPersons} value={persons} label={t('party.overflow.persons', { name: overflow.name })} onChange={onPersons} />
            </div>
          ) : null}
          {on || locked ? <p className="hint">{t('party.overflow.note')}</p> : null}
        </>
      ) : null}
    </section>
  );
}
