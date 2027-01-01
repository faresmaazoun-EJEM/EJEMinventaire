// Fin d'inventaire : Odoo par lots, PDF et mail après la réponse (Fiabilite.gs, « Suites »), sans perte ni doublon.
const { test } = require('node:test');
const assert = require('node:assert');
const google = require('./google-simule');

const MAIL = 'depot.ejem@gmail.com', plain = (x) => JSON.parse(JSON.stringify(x));
function pret() {
  const g = google(); g.installer(); g.setReglage_('mode', 'reel');
  return { g, jeton: g.connecter(MAIL, '11111111').jeton };
}
/** SS1 compté en réel : A conforme, B introuvable deux fois. */
function ss1(g, jeton) {
  let id;
  ['A', 'B', 'C'].forEach((zone) => { const d = g.appel({ action: 'demarrer', jeton, emplacement: 'SS1', zone }); assert.ok(d.ok, d.erreur); id = d.inventaire.id; const f = g.appel({ action: 'finir_zone', jeton, part_id: d.inventaire.part_id, comptes: zone === 'A' ? { 100: { u: 96000, n: 2 } } : {} }); assert.ok(f.ok, f.erreur); });
  return { action: 'terminer', jeton, inventaire_id: id, comptes2: { 101: { u: 0, n: 0, x: 1 } } };
}
const finaux = (g) => g.mails.filter((m) => m.attachments && /^Inventaire SS1/.test(m.subject));
const lire = (g, o) => (g.neuf(), plain(g.lire_(o)));

test('la réponse part avant le PDF et le mail ; une minute après ils sont faits, et rien ne reste en attente', () => {
  const { g, jeton } = pret(), t = ss1(g, jeton), avant = Object.keys(g.fichiers).length; g.sansSuites = true;
  const r = g.appel(t); assert.ok(r.ok, r.erreur); assert.equal(r.inventaire.odoo, 'envoye', r.inventaire.erreur); assert.equal(r.inventaire.statut, 'termine');
  assert.equal(finaux(g).length, 0); assert.equal(Object.keys(g.fichiers).length, avant); assert.equal(lire(g, 'Suites').length, 1); assert.ok(g.actifs.includes('suitesEnvois'));
  const p = g.appel({ action: 'pdf', jeton, inventaire_id: t.inventaire_id }); assert.ok(p.ok && p.base64, 'PDF demandé tout de suite : donné quand même');
  g.suites();
  assert.equal(finaux(g).length, 1); assert.equal(finaux(g)[0].attachments.length, 1); assert.equal(lire(g, 'Suites').length, 0); assert.ok(!g.actifs.includes('suitesEnvois'));
  const i = lire(g, 'Inventaires').find((x) => x.id === t.inventaire_id); assert.ok(g.fichiers[i.pdf_id]); assert.equal(i.erreur, '');
  assert.equal(Buffer.from(p.base64, 'base64').toString().replace(/Émis le[^"]*/, ''), g.fichiers[i.pdf_id].getDataAsString().replace(/Émis le[^"]*/, ''), 'le même PDF');
  g.suites(); g.neuf(); g.suitesEnvois(); assert.equal(finaux(g).length, 1);
});

test('mail refusé : refait 10 minutes puis 1 heure après avec le même PDF ; au 3e échec, noté sur l\'inventaire', () => {
  const { g, jeton } = pret(), t = ss1(g, jeton), envoi = g.MailApp.sendEmail, n = Object.keys(g.fichiers).length;
  g.MailApp.sendEmail = (m) => { if (m.attachments) throw new Error('quota dépassé'); envoi(m); };
  const r = g.appel(t); assert.ok(r.ok && r.inventaire.odoo === 'envoye');
  const dans = () => Math.round((new Date(g.declencheurAt) - Date.now()) / 60000);
  assert.equal(dans(), 10); assert.equal(lire(g, 'Suites')[0].essais, '1'); g.suites(); assert.equal(dans(), 60); g.suites();
  assert.equal(lire(g, 'Suites').length, 0); assert.equal(Object.keys(g.fichiers).length, n + 1, 'un seul PDF');
  const i = lire(g, 'Inventaires').find((x) => x.id === t.inventaire_id); assert.match(i.erreur, /mail non envoyé : quota dépassé/); assert.equal(i.odoo, 'envoye');
  const h = pret(), t2 = ss1(h.g, h.jeton), e2 = h.g.MailApp.sendEmail; let x = 0;
  h.g.MailApp.sendEmail = (m) => { if (m.attachments && !x++) throw new Error('panne'); e2(m); };
  h.g.appel(t2); assert.equal(finaux(h.g).length, 0); h.g.suites(); assert.equal(finaux(h.g).length, 1); assert.equal(lire(h.g, 'Inventaires').find((y) => y.id === t2.inventaire_id).erreur, '');
});

test('deux travaux en même temps : un seul mail ; travail coupé par Google : repris le matin', () => {
  const { g, jeton } = pret(), t = ss1(g, jeton); g.sansSuites = true; g.appel(t);
  const envoi = g.MailApp.sendEmail; let pendant = false;
  g.MailApp.sendEmail = (m) => { if (m.attachments && !pendant) { pendant = true; const garde = { ...g.MEMO_ }; g.neuf(); g.suitesFaire_(); Object.assign(g.MEMO_, garde); } envoi(m); };
  g.suites(); assert.equal(finaux(g).length, 1);
  const h = pret(), t2 = ss1(h.g, h.jeton); h.g.sansSuites = true; h.g.appel(t2); h.g.neuf();
  h.g.suitePrendre_(h.g.lire_('Suites')[0].id); h.g.suites(); assert.equal(finaux(h.g).length, 0, 'réservé : on attend');
  h.g.neuf(); h.g.majLigne_('Suites', 'cle', t2.inventaire_id, { pris: String(Date.now() - 400000) });
  h.g.neuf(); h.g.etapesMatin_(new Date()).find((e) => e[0] === 'suites')[1]([]); assert.equal(finaux(h.g).length, 1);
});

test('mise en attente impossible (déclencheur refusé, ou trop gros) : tout est fait avant la réponse, une seule fois', () => {
  const { g, jeton } = pret(), t = ss1(g, jeton); g.sansSuites = true;
  g.ScriptApp.newTrigger = () => { throw new Error('trop de déclencheurs'); };
  assert.ok(g.appel(t).ok); assert.equal(finaux(g).length, 1); assert.equal(lire(g, 'Suites').length, 0);
  const h = pret(), t2 = ss1(h.g, h.jeton); h.g.sansSuites = true; h.g.LAC_CELLULE_MAX = 50; h.g.appel(t2); assert.equal(finaux(h.g).length, 1); assert.equal(lire(h.g, 'Suites').length, 0);
});

test('Google refuse d\'effacer le déclencheur : le PDF et le mail partent quand même, une seule fois', () => {
  const { g, jeton } = pret(), t = ss1(g, jeton), efface = g.ScriptApp.deleteTrigger; g.sansSuites = true; g.appel(t);
  g.ScriptApp.deleteTrigger = () => { throw new Error('Unexpected error'); };
  g.suites(); g.suites(); assert.equal(finaux(g).length, 1); assert.equal(lire(g, 'Journal').length, 0);
  g.ScriptApp.deleteTrigger = efface; g.suites(); assert.ok(!g.actifs.includes('suitesEnvois')); assert.equal(finaux(g).length, 1);
});

test('Odoo : articles nouveaux en un seul appel, quantités par lots de 5 ; une écriture ratée repart seule ; un refus arrête', () => {
  const { g } = pret(), envoi = Array.from({ length: 12 }, (_, i) => ({ quantId: 2000 + i, pid: 100, qte: i + 1 })).concat([{ pid: 101, qte: 7 }, { pid: 102, qte: 8 }]);
  g.neuf(); g.odoo_('res.partner', 'search_read', [[]], {}); let n = g.compte.allers; g.ecrireComptes_(5, envoi);
  assert.equal(g.compte.allers - n, 4, '1 création groupée et 3 lots, au lieu de 14 appels');
  envoi.slice(0, 12).forEach((e) => assert.equal(g.odoo.comptes[e.quantId].inventory_quantity, e.qte)); assert.deepEqual(g.odoo.crees.map((x) => x.inventory_quantity), [7, 8]);
  assert.ok(g.odoo.ecritures.every((e) => e.model === 'stock.quant' && e.kw.context.inventory_mode === true));
  g.odoo.pannes = 1; g.ecrireComptes_(5, envoi.slice(0, 3)); g.odoo.comptes = {}; g.odoo.pannes = 2; g.ecrireComptes_(5, envoi.slice(0, 7)); assert.equal(Object.keys(g.odoo.comptes).length, 7);
  const ex = g.odoo.execute; g.odoo.execute = (m, me, a, k) => { if (me === 'write' && a[0][0] === 2002) throw new Error('Accès refusé'); return ex(m, me, a, k); };
  assert.throws(() => g.ecrireComptes_(5, envoi.slice(0, 7)), /Accès refusé/);
});

test('Lac : zone terminée avant le PDF et le mail ; l\'admin est prévenu que le PDF se prépare ; « Renvoyer » refait un PDF', () => {
  const g = google(); g.installer(); g.odoo.quants.push({ id: 950, product_id: [104, 'E'], location_id: [21, 'LAC'], quantity: 420 }); g.importerLac_(); g.setReglage_('lac_mode', 'reel');
  const j = g.appel({ action: 'connexion_visage', tel: g.cleTel_(), id: 'M2', pin: '33333333' }).jeton, lac = (action, q) => g.appel({ action, jeton: j, ...q }), cle = g.props.ADMIN_KEY;
  const o = lac('lac_ouvrir', { zone: 'AG' }), ex = g.odoo.execute; g.sansSuites = true;
  g.odoo.execute = (m, me, a, k) => { if (me === 'write') throw new Error('Accès refusé'); return ex(m, me, a, k); };
  const f = lac('lac_finir', { id: o.comptage.id, comptes: { 104: { q: 420 } } }); assert.ok(f.fini, f.erreur); assert.equal(f.odoo, 'erreur');
  const mails = () => g.mails.filter((m) => m.attachments && /Magasin Lac/.test(m.subject));
  assert.equal(mails().length, 0); assert.throws(() => (g.neuf(), g.adminLacPdf(cle, o.comptage.id)), /se prépare/);
  g.suites(); assert.match(mails()[0].subject, /^ANOMALIE/); g.neuf(); const un = g.adminLacPdf(cle, o.comptage.id); assert.ok(un.base64);
  g.odoo.execute = ex; g.neuf(); g.adminLacAction(cle, 'renvoyer', o.comptage.id); g.suites(); assert.equal(mails().length, 2); assert.doesNotMatch(mails()[1].subject, /ANOMALIE/);
  g.neuf(); assert.notEqual(g.adminLacPdf(cle, o.comptage.id).base64, un.base64); assert.equal(lire(g, 'LacComptages')[0].odoo, 'envoye');
});
