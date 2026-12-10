// specs/guest-app/guest-app-bath-session-access.md rule 12 (loop December 2 round 3, studio-d2) — the bath's booklet section has no title (#1290) but keeps its explanation:
// the sentence saying these pages are the lodgings' shared library is drawn under no heading.
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import FieldRenderer from '../components/FieldRenderer';
import { fakeCtx, field, renderStudio } from './studioFixtures';
import serverProps from './serverProps.json';

const targets = [{ key: 'bath:5', type: 'bath', id: '5', name: 'Bain nordique', scope: -5, self: true }];
const value = {
  pages: [], version: null, upToDate: false, untranslated: 0, versionLine: '',
};
const props = {
  ...serverProps.booklet, mode: 'place', targets, library: [], soldItems: [],
};

describe('BookletPagesField — place mode, section without a title', () => {
  it('rule 12: the description shows although the title is null', () => {
    const descriptor = field({ key: 'booklet', type: 'bookletPages', value, props });
    const section = { key: 'livret', title: null, description: 'Les pages du livret que voient les clients de ce bain.' };
    renderStudio(<FieldRenderer field={descriptor} value={value} onChange={() => {}} errors={{}} ctx={fakeCtx()} section={section} />);
    expect(screen.getByText('Les pages du livret que voient les clients de ce bain.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
  });
});
