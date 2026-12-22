// Bilan mensuel : quelle année est demandée à EJEM Stock, et ce qui est enregistré dans l'historique.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), vm = require('vm');
const lire = (f) => fs.readFileSync(__dirname + '/../apps-script/' + f, 'utf8');

function appli(maintenant, reponse) {
  const demandes = [], mails = [], cache = {}, histo = [['mois', 'kpi', 'valeur', 'n', 't', 'releve_le']];
  const props = { STOCK_URL: 'https://stock.test', QUALITE_KEY: 'x', SHEET_ID: 's' };
  const D = class extends Date { constructor(...a) { super(...(a.length ? a : [maintenant])); } };
  const feuille = (l) => ({ getDataRange: () => ({ getValues: () => l.map((x) => x.slice()) }), appendRow: (x) => l.push(x) });
  const c = {
    Date: D,
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null }) },
    SpreadsheetApp: { openById: () => ({ getSheetByName: (n) => feuille(n === 'Historique' ? histo : [['id', 'code', 'version', 'statut']]) }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache[k] || null, put: (k, v) => { cache[k] = v; } }) },
    Utilities: { formatDate: (d, tz, f) => { const s = new Date(d.getTime() + 3600000).toISOString(); return f === 'yyyy-MM' ? s.slice(0, 7) : s; } },
    MailApp: { sendEmail: (m) => mails.push(m) },
    UrlFetchApp: { fetch: (u, o) => { const q = JSON.parse(o.payload); demandes.push(q); return { getContentText: () => JSON.stringify(reponse(q)) }; } }
  };
  vm.createContext(c); vm.runInContext(lire('Logique.gs') + '\n' + lire('Code.gs'), c);
  return { c, demandes, mails, histo, cache };
}
// EJEM Stock : 2026 rempli, 2027 vide.
const stock = (q) => ({ ok: true, achats: { conformite: (q.annee || 2027) === 2026 ? { v: 84.6, n: 11, t: 13 } : { v: null, n: 0, t: 0 } } });
const conformite = (a) => a.histo.filter((l) => l[1] === 'conformite').map((l) => [l[0], l[2]]);

test('1er janvier : le bilan de décembre demande l\'année écoulée', () => {
  const a = appli('2027-01-01T07:00:00Z', stock); a.c.bilanMensuel();
  assert.equal(a.demandes[0].annee, 2026);
  assert.deepEqual(conformite(a), [['2026-12', 84.6]]);
  assert.match(a.mails[0].subject, /2026-12/); assert.match(a.mails[0].htmlBody, /84,6 %/);
});

test('l\'écran du 1er janvier reste sur la nouvelle année, sans reprendre le cache du bilan', () => {
  const a = appli('2027-01-01T07:00:00Z', stock); a.c.bilanMensuel();
  assert.equal(a.c.kpis_(false).liste.find((k) => k.k === 'conformite').v, null);
  assert.equal(a.demandes[1].annee, undefined);
});

test('1er février : année en cours ; un mois n\'est relevé qu\'une fois', () => {
  const a = appli('2027-02-01T07:00:00Z', stock); a.c.bilanMensuel(); a.c.bilanMensuel();
  assert.equal(a.demandes[0].annee, 2027);
  assert.equal(a.histo.filter((l) => l[1] === 'conformite').length, 1);
});

test('EJEM Stock injoignable : rien d\'enregistré, un nouveau lancement relève le mois', () => {
  let panne = true; const a = appli('2027-01-01T07:00:00Z', (q) => panne ? { ok: false, erreur: 'panne' } : stock(q));
  a.c.bilanMensuel(); assert.equal(a.histo.length, 1); assert.match(a.mails[0].htmlBody, /Attention : EJEM Stock : panne/);
  panne = false; a.c.bilanMensuel(); assert.deepEqual(conformite(a), [['2026-12', 84.6]]);
});
