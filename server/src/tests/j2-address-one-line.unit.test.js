// specs/emails/guest-email-texts-made-simple.md rule 58 — the J-2 « Adresse » is said on one line, and the map query carries no line break.
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');

const sequence = require('../domains/emails/utils/guestEmailSequenceTemplates');
const { buildStayContent } = require('../domains/emails/utils/stayContentContext');
const { renderTemplate } = require('../domains/emails/utils/emailTemplateRenderer');

const render = (body, content) => renderTemplate({ subject: '', body }, { vars: content.vars, flags: content.flags }).body;
const content = (lang, { companyAddress = '', arrival = {} } = {}) => buildStayContent({
  reservation: { startDate: '2099-01-10', endDate: '2099-01-12' },
  client: {},
  property: { name: 'La Granja' },
  settings: { companyAddress },
  facts: { arrival },
  lang,
});

for (const [lang, body] of [['fr', sequence.J2_BODY], ['en', sequence.J2_BODY_EN]]) {
  test(`rule 58: the company address typed on two lines reads on one (${lang})`, () => {
    const text = render(body, content(lang, { companyAddress: '1 chemin du Lac\n20000 Ajaccio' }));
    assert.match(text, /1 chemin du Lac, 20000 Ajaccio/);
    assert.doesNotMatch(text, /Lac\n20000/);
    assert.doesNotMatch(text, /%0A|%0D/i, 'no line break in the map query');
  });

  test(`rule 58: the property's own multi-line address too, CRLF included (${lang})`, () => {
    const text = render(body, content(lang, { arrival: { address: '2 rue Haute \r\n 20000 Ajaccio' } }));
    assert.match(text, /2 rue Haute, 20000 Ajaccio/);
    assert.doesNotMatch(text, /%0A|%0D/i);
  });
}
