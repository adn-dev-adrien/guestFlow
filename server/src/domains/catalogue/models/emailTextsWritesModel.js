// The e-mail wording columns of properties and resources (emails/models/emailTextsModel.js).

function setPropertyHookFr(database, id, value) {
  database.prepare('UPDATE properties SET emailHook = ? WHERE id = ?').run(value, Number(id));
}

function setPropertyHookEn(database, id, value) {
  database.prepare('UPDATE properties SET emailHookEn = ? WHERE id = ?').run(value, Number(id));
}

function setResourceBookedTextFr(database, id, value) {
  database.prepare('UPDATE resources SET emailBookedText = ? WHERE id = ?').run(value, Number(id));
}

function setResourceBookedTextEn(database, id, value) {
  database.prepare('UPDATE resources SET emailBookedTextEn = ? WHERE id = ?').run(value, Number(id));
}

module.exports = { setPropertyHookFr, setPropertyHookEn, setResourceBookedTextFr, setResourceBookedTextEn };
