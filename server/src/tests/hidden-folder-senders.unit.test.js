// specs/tech/express-5-upgrade.md rule 12 — every file sent by path goes through `{ root }` (loop dec2 plugins-misc-c1): the favicon and the
// property documents are served from an install under a hidden folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { buildFaviconHandler } = require('../middleware/dynamicFavicon');
const { sendRooted } = require('../domains/emails/utils/sendRooted');

async function withServer(app, fn) {
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  try { await fn(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise((resolve) => { server.close(resolve); }); }
}

test('the company logo favicon is served from an uploads folder under a dot-folder', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-favicon-'));
  const uploads = path.join(base, '.hidden', 'uploads');
  fs.mkdirSync(uploads, { recursive: true });
  fs.writeFileSync(path.join(uploads, 'company-logo.png'), 'PNGDATA');
  const app = express();
  app.get('/favicon.ico', buildFaviconHandler({ settingsModel: { read: () => ({ companyLogoPath: '/uploads/company-logo.png' }) }, uploadsDir: uploads }));
  try {
    await withServer(app, async (url) => {
      const res = await fetch(`${url}/favicon.ico`);
      assert.equal(res.status, 200);
      assert.equal(await res.text(), 'PNGDATA');
    });
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('sendRooted downloads an absolute file under a dot-folder, with its download name', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-download-'));
  const dir = path.join(base, '.hidden', 'docs');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.pdf'), 'PDFDATA');
  const app = express();
  app.get('/download', (_req, res) => sendRooted(res, path.join(dir, 'a.pdf'), { downloadName: 'Contrat.pdf' }));
  try {
    await withServer(app, async (url) => {
      const res = await fetch(`${url}/download`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-disposition'), /Contrat\.pdf/);
      assert.equal(await res.text(), 'PDFDATA');
    });
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('propertiesController.downloadDocument serves a private document stored under a dot-folder', async () => {
  const model = require('../domains/catalogue/models/propertiesModel');
  const files = require('../domains/catalogue/utils/propertyDocumentFiles');
  const controller = require('../domains/catalogue/controllers/propertiesController');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-propdoc-'));
  const dir = path.join(base, '.hidden', 'private-documents');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'b.pdf');
  fs.writeFileSync(file, 'DOCDATA');
  const originals = { getDocument: model.getDocument, resolveDocumentFile: files.resolveDocumentFile };
  model.getDocument = () => ({ name: 'Règlement', filePath: 'private/b.pdf' });
  files.resolveDocumentFile = () => file;
  const app = express();
  app.get('/doc', controller.downloadDocument);
  try {
    await withServer(app, async (url) => {
      const res = await fetch(`${url}/doc`);
      assert.equal(res.status, 200);
      assert.equal(await res.text(), 'DOCDATA');
    });
  } finally {
    Object.assign(model, { getDocument: originals.getDocument });
    Object.assign(files, { resolveDocumentFile: originals.resolveDocumentFile });
    fs.rmSync(base, { recursive: true, force: true });
  }
});
