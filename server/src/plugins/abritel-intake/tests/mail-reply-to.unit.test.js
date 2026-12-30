// specs/platforms/abritel-mail-intake.md rule 6 — the shared reader hands over `replyTo`.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readMailsFrom } = require('../../sdk/mailboxReader');

const SENDER = 'sender@messages.homeaway.com';

async function replyToOf(replyTo) {
  class Imap {
    on() {}
    async connect() {}
    async getMailboxLock() { return { release() {} }; }
    async search() { return [1]; }
    async *fetch() { yield { uid: 1, envelope: { messageId: '<a@x>', from: [{ address: SENDER }], ...(replyTo === undefined ? {} : { replyTo }) }, headers: Buffer.from('') }; }
    async logout() {}
  }
  const [mail] = await readMailsFrom({ host: 'imap.x', user: 'u', password: 'p', sender: SENDER, ImapClient: Imap, smtpHostOf: () => 'smtp.x' });
  return mail.replyTo;
}

test('the first Reply-To, lower-cased', async () => {
  assert.equal(await replyToOf([{ address: 'AbC@Messages.HomeAway.com' }, { address: 'b@c.d' }]), 'abc@messages.homeaway.com');
});

test('absent, repeated from From, or malformed: null', async () => {
  for (const value of [undefined, [], [{ address: SENDER }], [{ address: 'no-at-sign' }], [{ address: 'a b@c.d' }], [{ address: `${'a'.repeat(5000)}@c.d` }]]) {
    assert.equal(await replyToOf(value), null);
  }
});
