// Shared fixture of the « Prolonger d'une heure » suites (specs/guest-app/guest-app-bath-session-access.md rule 19): the sheet's ask — it quotes, then confirms with the end it was shown.
// Not a test file.
/** `POST /session/extend` the way the sheet sends it: the quote's `endTime` rides with the payment (a quote the server refuses sends none, so the refusal stays the quote's). */
async function askExtend(call, base, payment, over = {}) {
  const quoted = await call('POST', `${base}/session/extend/quote`);
  const endTime = quoted.status === 200 ? quoted.body.data.endTime : undefined;
  return call('POST', `${base}/session/extend`, { payment, ...(endTime ? { endTime } : {}), ...over });
}

module.exports = { askExtend };
