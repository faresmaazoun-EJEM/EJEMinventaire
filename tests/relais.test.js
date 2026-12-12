const test = require('node:test');
const assert = require('node:assert');
const google = require('./google-simule');

const MAIL = 'depot.ejem@gmail.com';
function pret() {
  const g = google(); g.installer();
  const riadh = g.appel({ action: 'connexion', email: MAIL, pin: '11111111' });
  const louay = g.appel({ action: 'connexion', email: MAIL, pin: '22222222' });
  return { g, riadh: riadh.jeton, louay: louay.jeton, accueil: riadh };
}
const A = (n) => ({ u: 48000 * n, n });

test('installation : magasiniers du dépôt importés, PIN = CIN, noms propres', () => {
  const { g, accueil } = pret();
  const m = g.lire_('Magasiniers');
  assert.equal(m.length, 3);
  assert.deepEqual(m.map((x) => x.nom), ['Riadh Sassi', 'Louay Ben Hareb', 'Ahmed Soussi']);
  assert.equal(m[2].pin_source, 'aucun');
  assert.ok(m.every((x) => !/11111111|22222222/.test(JSON.stringify(x))), 'le CIN n\'est jamais stocké en clair');
  assert.equal(accueil.magasinier.nom, 'Riadh Sassi');
  assert.equal(accueil.essai, true, 'démarre en mode essai');
  assert.deepEqual(accueil.emplacements.map((z) => [z.code, z.attendu]), [['SS1', 4], ['SS2', 3], ['SS2BIS', null]]);
});

test('sans droits RH : import des noms sans PIN', () => {
  const g = google(); g.odoo.pasRH = true; g.installer();
  assert.ok(g.lire_('Magasiniers').every((m) => m.pin_source === 'aucun'));
});

test('connexion : mauvais PIN compté, blocage après 5 essais', () => {
  const g = google(); g.installer();
  let r = g.appel({ action: 'connexion', email: MAIL, pin: '00000000' });
  assert.match(r.erreur, /4 essais restants/);
  for (let i = 0; i < 4; i++) r = g.appel({ action: 'connexion', email: MAIL, pin: '00000000' });
  assert.match(r.erreur, /bloqué 15 minutes/);
  r = g.appel({ action: 'connexion', email: MAIL, pin: '11111111' });
  assert.match(r.erreur, /Trop d'essais/);
  assert.equal(g.appel({ action: 'accueil', jeton: 'faux' }).erreur, 'SESSION');
});

test('démarrage : référentiel, un seul magasinier par emplacement, reprise', () => {
  const { g, riadh, louay } = pret();
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1' });
  assert.ok(d.ok, d.erreur);
  assert.deepEqual(d.codes['Palette de 48 CARTONS'], { p: 100, u: 48000 });
  assert.equal(d.cartons['6191234567890'], 100);
  assert.deepEqual(d.attendus.sort(), [100, 101]);
  assert.equal(d.ailleurs[103], 'SS2');
  assert.equal(d.inventaire.attendu, 4);
  const autre = g.appel({ action: 'demarrer', jeton: louay, emplacement: 'ss1' });
  assert.match(autre.erreur, /en cours de comptage par Riadh Sassi/);
  const reprise = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 5 });
  assert.equal(reprise.inventaire.id, d.inventaire.id);
  const acc = g.appel({ action: 'accueil', jeton: louay });
  assert.equal(acc.emplacements[0].enCours.nom, 'Riadh Sassi');
  assert.equal(acc.emplacements[0].enCours.moi, false);
});

test('récap : écart, non scanné (envoyé à 0), rangé ailleurs, mouvement', () => {
  const { g, riadh } = pret();
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1' });
  g.odoo.mouvements = [{ product_id: [101, 'B'] }];
  // A : 1 palette au lieu de 2 ; B : rien ; D : 1 palette alors qu'elle est en SS2 ; C : 1 palette, pas en stock
  const comptes = { 100: A(1), 103: { u: 500, n: 1 }, 102: { u: 1000, n: 1 } };
  const r = g.appel({ action: 'recap', jeton: riadh, inventaire_id: d.inventaire.id, comptes }).recap;
  assert.deepEqual(r.ecarts.map((x) => [x.ref, x.odooPal, x.comptePal]), [['REF-A', 2, 1]]);
  assert.deepEqual(r.manquants.map((x) => x.ref), ['REF-B']);
  assert.deepEqual(r.hors.map((x) => [x.ref, x.rangeA]), [['REF-C', ''], ['REF-D', 'SS2']]);
  assert.deepEqual(r.mouvements.map((x) => x.ref), ['REF-B']);
  assert.equal(r.palettes, 3);
  assert.deepEqual(r.aRecompter.sort(), [100, 101]);
  const mvt = g.odoo.appels.find((a) => a.model === 'stock.move.line');
  assert.match(mvt.args[0][1][2], /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
});

test('2e comptage : remplace le 1er seulement pour les articles recomptés', () => {
  const { g, riadh } = pret();
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1' });
  const r = g.appel({ action: 'recap', jeton: riadh, inventaire_id: d.inventaire.id,
    comptes: { 100: A(1), 101: { u: 2000, n: 2 } }, comptes2: { 100: A(2) } }).recap;
  assert.equal(r.ecarts.length, 0);
  assert.equal(r.conformes, 2);
});

test('fin en mode ESSAI : PDF + mail [ESSAI], aucune écriture Odoo, emplacement libéré', () => {
  const { g, riadh, louay } = pret();
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1' });
  const f = g.appel({ action: 'terminer', jeton: riadh, inventaire_id: d.inventaire.id, comptes: { 100: A(2), 101: { u: 2000, n: 2 } } });
  assert.ok(f.ok, f.erreur);
  assert.equal(f.inventaire.odoo, 'essai');
  assert.equal(f.inventaire.statut, 'termine');
  assert.equal(g.odoo.ecritures.length, 0);
  assert.equal(g.mails.length, 1);
  assert.match(g.mails[0].subject, /^\[ESSAI\] Inventaire SS1 – Riadh Sassi/);
  assert.equal(g.mails[0].to, 'depot.ejem@gmail.com, emballages@ejem.tn');
  assert.match(g.mails[0].attachments[0].getName(), /ESSAI\.pdf$/);
  const html = String(g.mails[0].attachments[0].bytes);
  assert.match(html, /Riadh Sassi/); assert.match(html, /ESSAI/); assert.match(html, /4 palettes|4 \/ 4/);
  const p = g.appel({ action: 'pdf', jeton: riadh, inventaire_id: d.inventaire.id });
  assert.ok(p.base64.length > 100);
  assert.ok(g.appel({ action: 'demarrer', jeton: louay, emplacement: 'SS1' }).ok, 'emplacement libre après la fin');
  assert.equal(g.appel({ action: 'terminer', jeton: riadh, inventaire_id: d.inventaire.id }).deja, true);
});

test('fin en mode RÉEL : seule la colonne « Compté » des stock.quant est écrite', () => {
  const { g, riadh } = pret();
  const cle = g.props.ADMIN_KEY;
  g.adminReglages(cle, { mode: 'reel' });
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1' });
  assert.equal(d.inventaire.mode, 'reel');
  const f = g.appel({ action: 'terminer', jeton: riadh, inventaire_id: d.inventaire.id, comptes: { 100: A(1), 102: { u: 1000, n: 1 } } });
  assert.equal(f.inventaire.odoo, 'envoye', f.inventaire.erreur);
  assert.ok(g.odoo.ecritures.every((e) => e.model === 'stock.quant' && e.kw.context.inventory_mode === true));
  const w = g.odoo.ecritures.filter((e) => e.method === 'write').map((e) => [e.args[0], e.args[1].inventory_quantity]).sort((a, b) => a[1] - b[1]);
  assert.deepEqual(w, [[[901], 0], [[900], 48000]]);
  const c = g.odoo.ecritures.filter((e) => e.method === 'create').map((e) => e.args[0]);
  assert.deepEqual(c, [{ product_id: 102, location_id: 5, inventory_quantity: 1000 }]);
  assert.doesNotMatch(g.mails[0].subject, /ESSAI/);
});

test('échec Odoo en mode réel : le PDF et le mail partent quand même, erreur signalée', () => {
  const { g, riadh } = pret();
  g.adminReglages(g.props.ADMIN_KEY, { mode: 'reel' });
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1' });
  const ex = g.odoo.execute; g.odoo.execute = (m, meth, a, k) => { if (meth === 'write') throw new Error('Accès refusé'); return ex(m, meth, a, k); };
  const f = g.appel({ action: 'terminer', jeton: riadh, inventaire_id: d.inventaire.id, comptes: { 100: A(2) } });
  assert.equal(f.inventaire.odoo, 'erreur');
  assert.match(f.inventaire.erreur, /Accès refusé/);
  assert.equal(g.mails.length, 1);
});

test('liste blanche : impossible d\'appliquer l\'inventaire ou d\'écrire ailleurs', () => {
  const g = google();
  assert.throws(() => g.odoo_('stock.quant', 'action_apply_inventory', [[900]]), /interdite/);
  assert.throws(() => g.odoo_('product.product', 'write', [[100], { name: 'x' }]), /interdite/);
  assert.throws(() => g.odoo_('stock.quant', 'unlink', [[900]]), /interdite/);
});

test('admin : clé obligatoire, PIN changé = ancien PIN refusé et téléphones déconnectés, annulation', () => {
  const { g, riadh } = pret();
  const cle = g.props.ADMIN_KEY;
  assert.throws(() => g.adminDonnees('mauvaise'), /invalide/);
  assert.match(g.doGet({ parameter: { k: 'x' } }).html, /invalide/);
  assert.equal(g.doGet({ parameter: { k: cle } }).t.cle, cle);
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS2' });
  let a = g.adminDonnees(cle);
  assert.equal(a.inventaires[0].statut, 'en_cours');
  assert.throws(() => g.adminMagasinier(cle, { id: 'M8', nom: 'Louay Ben Hareb', email: MAIL, pin: '11111111' }), /déjà utilisé/);
  g.adminMagasinier(cle, { id: 'M3', nom: 'Riadh Sassi', email: MAIL, pin: '4321', actif: true });
  assert.equal(g.appel({ action: 'accueil', jeton: riadh }).erreur, 'SESSION');
  assert.match(g.appel({ action: 'connexion', email: MAIL, pin: '11111111' }).erreur, /incorrect/);
  assert.ok(g.appel({ action: 'connexion', email: MAIL, pin: '4321' }).ok);
  a = g.adminAnnuler(cle, d.inventaire.id);
  assert.equal(a.inventaires[0].statut, 'annule');
  g.adminMagasinier(cle, { nom: 'Nouveau Gars', email: MAIL, pin: '5555' });
  assert.equal(g.adminDonnees(cle).magasiniers.length, 4);
  assert.equal(g.adminImporter(cle).importes, 0, 'pas de doublon à la réimportation');
});

test('clé API : testée puis enregistrée, jamais renvoyée, compteur de jours, rappel dans le mail', () => {
  const { g, riadh } = pret();
  const cle = g.props.ADMIN_KEY;
  let d = g.adminDonnees(cle);
  assert.equal(d.odoo.presente, true); assert.equal(d.odoo.jours, null);
  const ex = g.odoo.execute;
  g.UrlFetchApp.fetch = ((f) => (u, o) => { const p = JSON.parse(o.payload).params; if (p.service === 'common' && p.args[2] === 'mauvaise') return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ result: false }) }; return f(u, o); })(g.UrlFetchApp.fetch);
  assert.throws(() => g.adminCleOdoo(cle, { login: 'depot', key: 'mauvaise' }), /refuse/);
  assert.equal(g.props.ODOO_KEY, 'k', 'clé inchangée après refus');
  d = g.adminCleOdoo(cle, { login: 'depot', key: 'nouvelle-cle' });
  assert.equal(g.props.ODOO_KEY, 'nouvelle-cle');
  assert.equal(d.odoo.jours, 90);
  assert.ok(!JSON.stringify(d).includes('nouvelle-cle'), 'la clé n\'est jamais renvoyée');
  g.props.ODOO_KEY_DATE = new Date(Date.now() - 85 * 86400000).toISOString();
  assert.equal(g.adminDonnees(cle).odoo.jours, 5);
  const inv = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1' });
  g.appel({ action: 'terminer', jeton: riadh, inventaire_id: inv.inventaire.id, comptes: {} });
  assert.match(g.mails[0].htmlBody, /expire dans 5 jour/);
  g.odoo.execute = ex;
});

test('installation sans clé : pas de plantage, import après la clé', () => {
  const g = google(); delete g.props.ODOO_KEY; delete g.props.ODOO_LOGIN;
  g.installer();
  assert.equal(g.lire_('Magasiniers').length, 0);
  assert.equal(g.adminDonnees(g.props.ADMIN_KEY).odoo.presente, false);
  const d = g.adminCleOdoo(g.props.ADMIN_KEY, { login: 'depot', key: 'k2' });
  assert.equal(d.importes, 3);
});

test('admin par la page GitHub : même porte que le téléphone, clé obligatoire', () => {
  const { g } = pret();
  const k = g.props.ADMIN_KEY;
  assert.match(g.appel({ action: 'admin', fn: 'donnees', k: 'faux' }).erreur, /invalide/);
  assert.match(g.appel({ action: 'admin', fn: 'odoo_', k }).erreur, /inconnue/);
  const r = g.appel({ action: 'admin', fn: 'donnees', k });
  assert.equal(r.v.magasiniers.length, 3);
});

test('rappel de clé : un seul mail à contact@ejem.tn à 10 jours, avec mode d\'emploi et lien admin', () => {
  const { g } = pret();
  g.activerRappel(); assert.equal(g.declencheur, 'verifierCle');
  g.props.ODOO_KEY_DATE = new Date(Date.now() - 70 * 864e5).toISOString();
  assert.equal(g.verifierCle(), false, '20 jours restants : pas de mail');
  g.props.ODOO_KEY_DATE = new Date(Date.now() - 80 * 864e5).toISOString();
  assert.equal(g.verifierCle(), true);
  assert.equal(g.verifierCle(), false, 'pas de doublon le lendemain');
  const m = g.mails[0];
  assert.equal(m.to, 'contact@ejem.tn');
  assert.match(m.subject, /renouveler la clé API Odoo avant le \d\d\/\d\d\/\d{4} \(10 jours\)/);
  assert.match(m.htmlBody, /Sécurité du compte/); assert.match(m.htmlBody, /Tester et enregistrer la clé/);
  assert.match(m.htmlBody, new RegExp('admin.html#k=' + g.props.ADMIN_KEY));
  g.adminCleOdoo(g.props.ADMIN_KEY, { login: 'depot', key: 'k3' });
  g.props.ODOO_KEY_DATE = new Date(Date.now() - 85 * 864e5).toISOString();
  assert.equal(g.verifierCle(), true, 'nouvelle clé = nouveau rappel');
});

test('pause après 15 min : un autre magasinier continue le même comptage ; l\'ancien téléphone est écarté', () => {
  const { g, riadh, louay } = pret();
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1' });
  g.appel({ action: 'sauver', jeton: riadh, inventaire_id: d.inventaire.id, comptes: { 100: A(1) } });
  g.majLigne_('Inventaires', 'id', d.inventaire.id, { maj: new Date(Date.now() - 16 * 60000).toISOString() });
  const acc = g.appel({ action: 'accueil', jeton: louay });
  assert.equal(acc.emplacements[0].enCours.pause, true);
  assert.equal(acc.emplacements[0].enCours.palettes, 1);
  assert.equal(g.appel({ action: 'demarrer', jeton: louay, emplacement: 'SS1' }).erreur, 'REPRISE');
  const r = g.appel({ action: 'demarrer', jeton: louay, emplacement: 'SS1', reprendre: true });
  assert.ok(r.ok, r.erreur);
  assert.equal(r.inventaire.id, d.inventaire.id);
  assert.deepEqual(r.inventaire.comptes, { 100: A(1) });
  assert.equal(g.trouver_('Inventaires', 'id', d.inventaire.id).nom, 'Riadh Sassi → Louay Ben Hareb');
  assert.match(g.appel({ action: 'sauver', jeton: riadh, inventaire_id: d.inventaire.id, comptes: {} }).erreur, /introuvable/);
});

test('admin : libérer met le comptage en pause sans rien perdre', () => {
  const { g, riadh, louay } = pret();
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS2' });
  const k = g.props.ADMIN_KEY;
  const v = g.appel({ action: 'admin', fn: 'liberer', k, args: [d.inventaire.id] });
  assert.ok(v.ok, v.erreur);
  assert.equal(g.appel({ action: 'accueil', jeton: louay }).emplacements[1].enCours.pause, true);
  assert.equal(g.trouver_('Inventaires', 'id', d.inventaire.id).statut, 'en_cours');
});

test('corrections à la main : gardées, listées dans le récap et le PDF', () => {
  const { g, riadh } = pret();
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1' });
  const comptes = { 100: { u: 96000, n: 2, m: 1 }, 101: { u: 0, n: 0, m: 1 } };
  const r = g.appel({ action: 'recap', jeton: riadh, inventaire_id: d.inventaire.id, comptes }).recap;
  assert.deepEqual(r.corriges.map((x) => [x.ref, x.comptePal, x.corrections]), [['REF-A', 2, 1], ['REF-B', 0, 1]]);
  assert.deepEqual(r.manquants.map((x) => x.ref), ['REF-B']);
  const t = g.appel({ action: 'terminer', jeton: riadh, inventaire_id: d.inventaire.id, comptes });
  assert.ok(t.ok, t.erreur);
});

test('miniature produit : lue dans Odoo (image_128), réservée aux magasiniers connectés', () => {
  const { g, riadh } = pret();
  g.odoo.produits[100].image_128 = 'QUJD';
  const p = g.appel({ action: 'photo', jeton: riadh, pid: 100 });
  assert.equal(p.img, 'QUJD');
  assert.equal(g.appel({ action: 'photo', jeton: riadh, pid: 101 }).img, '');
  assert.equal(g.appel({ action: 'photo', jeton: 'faux', pid: 100 }).erreur, 'SESSION');
  assert.ok(g.odoo.appels.some((a) => a.model === 'product.product' && a.method === 'read'));
});
