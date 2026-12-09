// Fixtures of the booklet page editor's suites: the page, the field descriptor (the server's own words, `serverProps.json`) and a host that draws the bar the editor sets.
import { vi } from 'vitest';
import PageEditor from '../components/PageEditor';
import { BarHost, fakeCtx, renderStudio } from './studioFixtures';
import serverProps from './serverProps.json';

export const TARGETS = [
  { key: 'lodging:1', type: 'lodging', id: '1', name: 'La Granja', scope: 1, self: true },
  { key: 'lodging:2', type: 'lodging', id: '2', name: 'L’Estiva', scope: 2, self: false },
];

export const FIELD = {
  key: 'booklet', type: 'bookletPages', label: 'Livret', props: { ...serverProps.booklet, mode: 'author', targets: TARGETS, library: [], soldItems: [] },
};

export const PAGE = {
  id: 7,
  slug: 'arrivee',
  icon: 'gate',
  coverMediaId: null,
  title: { fr: 'Arrivée', en: 'Arrival' },
  placeholder: false,
  placements: [{ propertyId: 1, name: 'La Granja', sortOrder: 1, published: true }, { propertyId: 2, name: 'L’Estiva', sortOrder: 0, published: true }],
  blocks: [
    { id: 70, pageId: 7, type: 'callout', data: { tone: 'warning', text: { fr: 'Roulez au pas.', en: 'Drive slowly.' } }, onlyForPropertyIds: null },
    { id: 71, pageId: 7, type: 'text', data: { html: { fr: '<p>Garez-vous sous le tilleul.</p>' } }, onlyForPropertyIds: [2] },
  ],
};

/** An `op(name, body)` answering the page and, for each other operation, `answers[name]`. */
export function makeOp(page, answers = {}) {
  return vi.fn(async (name, body) => {
    if (name === 'pageRead') return { page };
    const answer = answers[name];
    if (typeof answer === 'function') return answer(body);
    return answer || {};
  });
}

export function setupEditor({ page = PAGE, op = makeOp(page, { blockCreate: { block: { id: 72 } } }), upToDate = true } = {}) {
  const props = { onChanged: vi.fn(), onDeleted: vi.fn(), onPublish: vi.fn(), op };
  renderStudio(
    <BarHost>
      {(setBar) => (
        <PageEditor
          pageId={page.id}
          field={FIELD}
          ctx={fakeCtx({ setBar })}
          op={op}
          bookletPages={[{ id: 7, slug: 'arrivee', title: { fr: 'Arrivée' } }]}
          upToDate={upToDate}
          list={null}
          onChanged={props.onChanged}
          onDeleted={props.onDeleted}
          onPublish={props.onPublish}
        />
      )}
    </BarHost>,
  );
  return props;
}
