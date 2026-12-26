import { request, reach } from './http';

export const emailsApi = {
  // Traductions (specs/site/translation-catalogue.md §4.3). The catalogue is filled in outside GuestFlow:
  // one file down, one file up.
  getTranslationSummary: () => request('/translations/summary'),
  // Raw CSV text rather than a multipart upload: the browser already holds the file as a string.
  importTranslations: (csv, { confirmRemovals = false } = {}) => request(
    `/translations/import${confirmRemovals ? '?confirmRemovals=true' : ''}`,
    { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: csv },
  ),
  // Downloaded through fetch rather than a bare link so the session cookie travels and a failure is
  // an error we can show, not a browser error page.
  downloadTranslations: async () => {
    const res = await reach('/translations/export');
    if (!res.ok) throw new Error('Téléchargement impossible.');
    const blob = await res.blob();
    const disposition = res.headers.get('Content-Disposition') || '';
    const match = /filename="([^"]+)"/.exec(disposition);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = match ? match[1] : 'traductions.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return a.download;
  },
  // PWA Web Push (specs/guest-app/pwa-push-notifications.md §4.3). Per-user (the session cookie identifies the user).
  getPushPublicKey: () => request('/push/public-key'),
  subscribePush: (subscription) => request('/push/subscribe', { method: 'POST', body: { subscription } }),
  unsubscribePush: (endpoint) => request('/push/subscribe', { method: 'DELETE', body: { endpoint } }),
  getPushPreferences: () => request('/push/preferences'),
  updatePushPreferences: (prefs) => request('/push/preferences', { method: 'PUT', body: prefs }),
  sendPushTest: () => request('/push/test', { method: 'POST' }),
  // Email automation (specs/emails/email-automation.md)
  getEmailTemplates:        (view, reservationId) => request(`/email-templates${view ? `?view=${view}${reservationId ? `&reservationId=${reservationId}` : ''}` : ''}`),
  getEmailTemplatesTimeline: () => request('/email-templates?view=timeline'),
  describeTemplateWhen:     (body) => request('/email-templates/when', { method: 'POST', body, readOnly: true }),
  getEmailMentions: () => request('/email-mentions'),
  createEmailMention: (body) => request('/email-mentions', { method: 'POST', body }),
  updateEmailMention: (id, body) => request(`/email-mentions/${id}`, { method: 'PUT', body }),
  deleteEmailMention: (id) => request(`/email-mentions/${id}`, { method: 'DELETE' }),
  reorderEmailMentions: (ids) => request('/email-mentions/order', { method: 'PUT', body: { ids } }),
  saveConfirmationOrder: (items) => request('/email-mentions/confirmation-order', { method: 'PUT', body: { items } }),
  // specs/emails/guest-email-texts-made-simple.md — « Textes des e-mails », one page, one file.
  getEmailTexts: (propertyId) => request(`/email-texts${propertyId ? `?propertyId=${encodeURIComponent(propertyId)}` : ''}`),
  saveEmailTexts: (changes) => request('/email-texts', { method: 'PUT', body: { changes } }),
  confirmEmailText: (key) => request('/email-texts/confirm', { method: 'POST', body: { key } }),
  translateEmailTexts: () => request('/email-texts/translate', { method: 'POST' }),
  importEmailTexts: (csv, { confirm = false } = {}) => request(
    `/email-texts/import${confirm ? '?confirm=true' : ''}`,
    { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: csv },
  ),
  downloadEmailTexts: async () => {
    const res = await reach('/email-texts/export');
    if (!res.ok) throw new Error('Téléchargement impossible.');
    const blob = await res.blob();
    const match = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = match ? match[1] : 'textes-emails.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return a.download;
  },
  getEmailReadiness: () => request('/email-readiness'),
  previewEmailDraft: (body) => request('/emails/preview', { method: 'POST', body, readOnly: true }),
  sendTestEmail: (body) => request('/emails/test', { method: 'POST', body }),
  getEmailTemplateVariables: (id) => request(`/email-templates/${id || 'new'}/variables`),
  getEmailTemplate:         (id) => request(`/email-templates/${id}`),
  createEmailTemplate:      (data) => request('/email-templates', { method: 'POST', body: data }),
  updateEmailTemplate:      (id, data) => request(`/email-templates/${id}`, { method: 'PUT', body: data }),
  deleteEmailTemplate:      (id) => request(`/email-templates/${id}`, { method: 'DELETE' }),
  // `lang` overrides the language for THIS preview only (specs/site/site-english-version.md §6). Absent,
  // the server resolves it as a real send would: the client's language, then the reservation's.
  // `occurrenceKey` names which installment an installment request is for (specs/payments/direct-installments.md rule 19).
  previewEmail: ({ reservationId, templateId, lang, occurrenceKey }) =>
    request(`/emails/preview?reservationId=${encodeURIComponent(reservationId)}&templateId=${encodeURIComponent(templateId)}${lang ? `&lang=${encodeURIComponent(lang)}` : ''}${occurrenceKey ? `&occurrenceKey=${encodeURIComponent(occurrenceKey)}` : ''}`),
  // `confirmResend` — explicit resend of a guest-sequence email already sent (specs/emails/guest-email-sequence.md
  // rule 13bis); without it the server answers 409 ALREADY_SENT.
  sendEmail:    ({ reservationId, templateId, overrides, confirmResend, lang, occurrenceKey }) =>
    request('/emails/send', { method: 'POST', body: { reservationId, templateId, overrides, confirmResend: Boolean(confirmResend), ...(lang ? { lang } : {}), ...(occurrenceKey ? { occurrenceKey } : {}) } }),
  // Guest email sequence simulation (specs/emails/guest-email-sequence.md §4.3) — nothing sent, nothing written.
  getEmailSequenceSimulation: ({ from, to }) =>
    request(`/email-sequence/simulation?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  getPendingEmails:          () => request('/emails/pending'),
  acknowledgePendingEmail:   ({ templateId, reservationId, occurrenceKey }) =>
    request(`/emails/pending/${encodeURIComponent(templateId)}/${encodeURIComponent(reservationId)}/acknowledge${occurrenceKey ? `?occurrenceKey=${encodeURIComponent(occurrenceKey)}` : ''}`, { method: 'POST' }),
  // Mark a pending email as sent outside GuestFlow (specs/emails/mark-email-sent-manually.md).
  markEmailSent:             ({ templateId, reservationId, occurrenceKey }) =>
    request(`/emails/pending/${encodeURIComponent(templateId)}/${encodeURIComponent(reservationId)}/mark-sent${occurrenceKey ? `?occurrenceKey=${encodeURIComponent(occurrenceKey)}` : ''}`, { method: 'POST' }),
  // Manual email compose (specs/emails/manual-email-from-template.md)
  getEmailEligibleReservations: (q) =>
    request(`/emails/eligible-reservations${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  queueEmail: ({ templateId, reservationId, force }) =>
    request('/emails/queue', { method: 'POST', body: { templateId, reservationId, force: Boolean(force) } }),
  getEmailHistory: (params = {}) => {
    const filtered = Object.entries(params)
      .filter(([, v]) => v != null && v !== '')
      .reduce((acc, [k, v]) => { acc[k] = String(v); return acc; }, {});
    const qs = new URLSearchParams(filtered).toString();
    return request(`/emails/history${qs ? `?${qs}` : ''}`);
  },
  // The e-mail of a history row as the guest read it: HTML rebuilt by the server from the stored text.
  getHistoryEmailHtml: (id) => request(`/emails/history/${encodeURIComponent(id)}/html`),
  // specs/emails/outside-stay-email-log.md rule 9 — « Renvoyer » on an e-mail of no stay: the owner of its kind sends it again to the same address.
  resendHistoryEmail: (id) => request(`/emails/history/${encodeURIComponent(id)}/resend`, { method: 'POST', body: {} }),
};
