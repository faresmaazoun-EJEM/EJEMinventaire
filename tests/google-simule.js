// Services Google et Odoo simulés en mémoire pour tester le relais sans compte Google ni Odoo.
const fs = require('fs');
const vm = require('vm');
const crypto = require('crypto');

/** Petit Odoo de test : 2 emplacements remplis, quelques codes palettes. */
function odooFictif() {
  const o = {
    appels: [], ecritures: [],
    locations: { 5: { id: 5, x_studio_palettes_occupees: 4 }, 15: { id: 15, x_studio_palettes_occupees: 3 }, 16: { id: 16, x_studio_palettes_occupees: 0 } },
    codes: [
      { id: 1, barcode: 'Palette de 48 CARTONS', product_id: [100, 'A'], uom_id: [147, 'PALETTE 48000'] },
      { id: 2, barcode: 'Palette de 20 cartons de 50 PCB', product_id: [101, 'B'], uom_id: [148, 'PALETTE 1000'] },
      { id: 3, barcode: 'Palette de 10 cartons de 100 PCB', product_id: [102, 'C'], uom_id: [148, 'PALETTE 1000'] },
      { id: 4, barcode: 'Palette SS2 article D', product_id: [103, 'D'], uom_id: [149, 'PALETTE 500'] }
    ],
    uoms: { 147: 48000, 148: 1000, 149: 500 },
    produits: {
      100: { default_code: 'REF-A', name: 'Article A', barcode: '6191234567890', x_studio_unites_par_palette: 48000 },
      101: { default_code: 'REF-B', name: 'Article B', barcode: false, x_studio_unites_par_palette: 1000 },
      102: { default_code: 'REF-C', name: 'Article C', barcode: false, x_studio_unites_par_palette: 1000 },
      103: { default_code: 'REF-D', name: 'Article D', barcode: false, x_studio_unites_par_palette: 500 }
    },
    // SS1 : A = 2 palettes (96000), B = 2 palettes (2000) ; SS2 : D = 1 palette
    quants: [
      { id: 900, product_id: [100, 'A'], location_id: [5, 'SS1'], quantity: 96000 },
      { id: 901, product_id: [101, 'B'], location_id: [5, 'SS1'], quantity: 2000 },
      { id: 902, product_id: [103, 'D'], location_id: [15, 'SS2'], quantity: 500 }
    ],
    mouvements: [],
    employes: [
      { id: 3, name: 'RIADH SASSI', identification_id: '11111111' },
      { id: 8, name: 'louay ben hareb', identification_id: '22222222' },
      { id: 18, name: 'Ahmed Soussi', identification_id: false }
    ]
  };
  o.execute = (model, method, args, kw) => {
    o.appels.push({ model, method, args, kw });
    if (method === 'write' || method === 'create') { o.ecritures.push({ model, method, args, kw }); return method === 'create' ? 999 : true; }
    const dom = args[0];
    if (model === 'stock.location') return args[0].map((id) => o.locations[id]);
    if (model === 'product.uom') return o.codes;
    if (model === 'uom.uom') return args[0].map((id) => ({ id, factor: o.uoms[id] }));
    if (model === 'stock.quant') return o.quants.filter((q) => dom[0][2].includes(q.location_id[0]));
    if (model === 'product.product') return args[0].map((id) => ({ id, ...o.produits[id] }));
    if (model === 'stock.move.line') return o.mouvements;
    if (model === 'hr.employee') { if (o.pasRH) throw new Error('Accès refusé'); return o.employes; }
    if (model === 'hr.employee.public') return o.employes.map((e) => ({ id: e.id, name: e.name }));
    throw new Error('modèle non simulé ' + model);
  };
  return o;
}

function google() {
  const feuilles = {}, props = { ODOO_URL: 'https://odoo.test', ODOO_DB: 'db', ODOO_LOGIN: 'depot', ODOO_KEY: 'k' }, mails = [], fichiers = {};
  const odoo = odooFictif();
  const feuille = (nom) => {
    const d = [];
    const f = {
      d, getName: () => nom,
      getDataRange: () => ({ getValues: () => d.map((l) => l.slice()) }),
      getLastRow: () => d.length, getMaxRows: () => 1000, setFrozenRows() {},
      getRange: (r, c, nr = 1, nc = 1) => {
        const g = {
          setValue: (v) => { while (d.length < r) d.push([]); d[r - 1][c - 1] = String(v); return g; },
          setValues: (vals) => { vals.forEach((l, i) => l.forEach((v, j) => { while (d.length < r + i) d.push([]); d[r + i - 1][c + j - 1] = String(v); })); return g; },
          setNumberFormat: () => g, setFontWeight: () => g
        };
        return g;
      }
    };
    return f;
  };
  const ss = { getId: () => 'SS', setSpreadsheetTimeZone() {}, getSheetByName: (n) => feuilles[n], insertSheet: (n) => (feuilles[n] = feuille(n)), getSheets: () => Object.values(feuilles), deleteSheet() {} };
  const blob = (bytes, type, name) => { const b = { bytes, type, name, getBytes: () => Buffer.from(bytes), getAs: (t) => blob(bytes, t, name), setName: (n) => { b.name = n; return b; }, getName: () => b.name }; return b; };
  const ctx = {
    console, JSON, Math, Date, String, Number, Object, Array, parseFloat, parseInt, isNaN, isFinite, Error,
    SpreadsheetApp: { create: () => ss, openById: () => ss },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    DriveApp: {
      createFolder: () => ({ getId: () => 'D' }),
      getFolderById: () => ({ createFile: (b) => { const id = 'F' + Object.keys(fichiers).length; fichiers[id] = b; return { getId: () => id }; } }),
      getFileById: (id) => ({ getBlob: () => fichiers[id] })
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      getUuid: () => crypto.randomUUID(), base64Encode: (b) => Buffer.from(b).toString('base64'),
      newBlob: blob, DigestAlgorithm: { SHA_256: 'sha256' }, computeDigest: (a, s) => crypto.createHash(a).update(s).digest(),
      formatDate: (d, tz, f) => f === 'dd/MM/yyyy' ? d.toISOString().slice(0, 10).split('-').reverse().join('/') : f === 'yyyyMMdd-HHmmss' ? d.toISOString().replace(/\D/g, '').slice(0, 14).replace(/^(\d{8})/, '$1-') + Math.random().toString().slice(2, 5) : d.toISOString().slice(0, 16)
    },
    MailApp: { sendEmail: (m) => mails.push(m) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ t, setMimeType() { return this; } }) },
    HtmlService: { createHtmlOutput: (h) => ({ html: h }), createTemplateFromFile: (f) => { const t = { fichier: f, evaluate: () => { const o = { t, setTitle: () => o, addMetaTag: () => o }; return o; } }; return t; } },
    UrlFetchApp: {
      fetch: (u, o) => {
        if (!u.endsWith('/jsonrpc')) return { getResponseCode: () => 404, getContent: () => [] };
        const p = JSON.parse(o.payload).params; let result, error;
        try {
          if (p.service === 'common') result = 13;
          else { const [db, uid, key, model, method, args, kw] = p.args; result = odoo.execute(model, method, args, kw); }
        } catch (e) { error = { message: e.message }; }
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(error ? { error } : { result }) };
      }
    },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script/exec' }), getProjectTriggers: () => [], deleteTrigger() {}, newTrigger: (f) => ({ timeBased: () => ({ atHour: () => ({ everyDays: () => ({ inTimezone: () => ({ create() { ctx.declencheur = f; } }) }) }) }) }) },
    Logger: { log() {} }
  };
  vm.createContext(ctx);
  ['Metier.gs', 'Code.gs', 'Odoo.gs', 'Pdf.gs', 'Admin.gs', 'Rappel.gs'].forEach((f) => vm.runInContext(fs.readFileSync(__dirname + '/../relais/' + f, 'utf8'), ctx));
  ctx.appel = (q) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(q) } }).t);
  Object.assign(ctx, { mails, feuilles, props, odoo, fichiers });
  return ctx;
}

module.exports = google;
