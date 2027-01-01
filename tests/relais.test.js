const test = require('node:test');
const assert = require('node:assert');
const google = require('./google-simule');
const finaux = (g) => g.mails.filter((m) => !/ – zone .* terminée par |problème technique/.test(m.subject));
const zones = (g) => g.mails.filter((m) => / – zone .* terminée par /.test(m.subject));

const MAIL = 'depot.ejem@gmail.com';
function pret() {
  const g = google(); g.installer();
  const riadh = g.connecter(MAIL, '11111111');
  const louay = g.connecter(MAIL, '22222222');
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
  assert.deepEqual(accueil.emplacements.map((z) => [z.code, z.attendu]), [['SS1', 4], ['SS2', 3], ['SS2BIS', null], ['SS3', null]]);
});

test('sans droits RH : import des noms sans PIN', () => {
  const g = google(); g.odoo.pasRH = true; g.installer();
  assert.ok(g.lire_('Magasiniers').every((m) => m.pin_source === 'aucun'));
});

test('connexion : mauvais PIN compté, blocage après 5 essais', () => {
  const g = google(); g.installer();
  let r = g.connecter(MAIL, '00000000');
  assert.match(r.erreur, /4 essais restants/);
  for (let i = 0; i < 4; i++) r = g.connecter(MAIL, '00000000');
  assert.match(r.erreur, /bloqué 15 minutes/);
  r = g.connecter(MAIL, '11111111');
  assert.match(r.erreur, /Trop d'essais/);
  assert.equal(g.appel({ action: 'accueil', jeton: 'faux' }).erreur, 'SESSION');
});

/** Démarre la zone, enregistre le comptage et la termine. Renvoie l'id de l'inventaire. */
function compterZone(g, jeton, emp, zone, comptes, extra = {}) {
  const d = g.appel({ action: 'demarrer', jeton, emplacement: emp, zone, ...extra });
  assert.ok(d.ok, d.erreur);
  const f = g.appel({ action: 'finir_zone', jeton, part_id: d.inventaire.part_id, comptes });
  assert.ok(f.ok, f.erreur);
  return { id: d.inventaire.id, d, f };
}
/** SS1 en entier par Riadh (zones A, B, C), le comptage dans la zone A. */
/** Second comptage qui confirme le premier : mêmes quantités pour les écarts, « Pas trouvé » pour les articles non comptés. */
function second(g, jeton, id) {
  const r = g.appel({ action: 'recap', jeton, inventaire_id: id }).recap, c = {};
  r.ecarts.forEach((x) => { c[x.pid] = { u: x.compteU, n: x.comptePal }; }); r.manquants.forEach((x) => { c[x.pid] = { u: 0, n: 0, x: 1 }; });
  return c;
}
function ss1(g, jeton, comptes) {
  const a = compterZone(g, jeton, 'SS1', 'A', comptes);
  compterZone(g, jeton, 'SS1', 'B', {}); compterZone(g, jeton, 'SS1', 'C', {});
  return a.id;
}

test('démarrage : zone obligatoire, référentiel palettes, un magasinier par zone, plusieurs par emplacement', () => {
  const { g, riadh, louay } = pret();
  assert.match(g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1' }).erreur, /Choisis une zone/);
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1', zone: 'A' });
  assert.ok(d.ok, d.erreur);
  assert.deepEqual(d.codes['Palette de 48 CARTONS'], { p: 100, u: 48000 });
  assert.equal(d.codes['Carton de 200 F'], undefined, 'pas de carton en SS1');
  assert.equal(d.autres['Carton de 200 F'].k, 'carton');
  assert.equal(d.cartons['6191234567890'], 100);
  assert.deepEqual(d.attendus.sort(), [100, 101]);
  assert.equal(d.ailleurs[103], 'SS2');
  assert.equal(d.inventaire.attendu, 4);
  assert.equal(d.inventaire.zone, 'A');
  assert.match(g.appel({ action: 'demarrer', jeton: louay, emplacement: 'ss1', zone: 'A' }).erreur, /Zone A de SS1 : en cours de comptage par Riadh Sassi/);
  const b = g.appel({ action: 'demarrer', jeton: louay, emplacement: 'SS1', zone: 'B' });
  assert.ok(b.ok, b.erreur);
  assert.equal(b.inventaire.id, d.inventaire.id, 'même inventaire, autre zone');
  const reprise = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 5, zone: 'A' });
  assert.equal(reprise.inventaire.part_id, d.inventaire.part_id);
  const acc = g.appel({ action: 'accueil', jeton: louay });
  const z = acc.emplacements[0].enCours.zones;
  assert.deepEqual(z.map((x) => [x.zone, x.statut, x.nom || '']), [['A', 'en_cours', 'Riadh Sassi'], ['B', 'en_cours', 'Louay Ben Hareb'], ['C', 'libre', '']]);
  assert.equal(acc.emplacements[3].code, 'SS3');
  assert.deepEqual(acc.emplacements[3].zones, ['A', 'B', 'C', 'Carton', 'Blanche']);
  assert.equal(acc.emplacements[2].zones.length, 1, 'SS2 BIS = un seul bloc');
  assert.ok(g.appel({ action: 'demarrer', jeton: louay, emplacement: 'SS2BIS' }).ok, 'pas de choix de zone en SS2 BIS');
});

test('zones : récap impossible tant qu\'une zone n\'est pas finie ; comptages additionnés', () => {
  const { g, riadh, louay } = pret();
  const a = compterZone(g, riadh, 'SS1', 'A', { 100: A(1) });
  assert.equal(a.f.toutesFinies, false);
  assert.match(g.appel({ action: 'recap', jeton: riadh, inventaire_id: a.id }).erreur, /pas encore terminées : B, C/);
  compterZone(g, louay, 'SS1', 'B', { 100: A(1), 101: { u: 1000, n: 1 } });
  const c = compterZone(g, louay, 'SS1', 'C', { 101: { u: 1000, n: 1 } });
  assert.equal(c.f.toutesFinies, true);
  const cl = g.appel({ action: 'cloturer', jeton: riadh, inventaire_id: a.id });
  assert.deepEqual(cl.inventaire.comptes, { 100: A(2), 101: { u: 2000, n: 2 } });
  const r = g.appel({ action: 'recap', jeton: riadh, inventaire_id: a.id }).recap;
  assert.equal(r.conformes, 2); assert.equal(r.points, 0);
  assert.deepEqual(r.parZone.map((x) => [x.zone, x.n]), [['A', 1], ['B', 2], ['C', 1]]);
  assert.match(g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1', zone: 'A' }).erreur, /déjà terminée/);
});

test('récap : écart, non compté (pas envoyé), rangé ailleurs, mouvement', () => {
  const { g, riadh } = pret();
  g.odoo.mouvements = [{ product_id: [101, 'B'] }];
  const id = ss1(g, riadh, { 100: A(1), 103: { u: 500, n: 1 }, 102: { u: 1000, n: 1 } });
  const r = g.appel({ action: 'recap', jeton: riadh, inventaire_id: id }).recap;
  assert.deepEqual(r.ecarts.map((x) => [x.ref, x.odooPal, x.comptePal]), [['REF-A', 2, 1]]);
  assert.deepEqual(r.manquants.map((x) => x.ref), ['REF-B']);
  assert.deepEqual(r.hors.map((x) => [x.ref, x.rangeA]), [['REF-C', ''], ['REF-D', 'SS2']]);
  assert.deepEqual(r.mouvements.map((x) => x.ref), ['REF-B']);
  assert.equal(r.palettes, 3);
  assert.deepEqual(r.aRecompter.sort(), [100, 101]);
  assert.ok(!r.envoi.some((e) => e.pid === 101), 'article non compté jamais envoyé');
  const mvt = g.odoo.appels.find((x) => x.model === 'stock.move.line');
  assert.match(mvt.args[0][1][2], /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
});

test('2e comptage : remplace le 1er seulement pour les articles recomptés', () => {
  const { g, riadh } = pret();
  const id = ss1(g, riadh, { 100: A(1), 101: { u: 2000, n: 2 } });
  const r = g.appel({ action: 'recap', jeton: riadh, inventaire_id: id, comptes2: { 100: A(2) } }).recap;
  assert.equal(r.ecarts.length, 0);
  assert.equal(r.conformes, 2);
  assert.deepEqual(g.appel({ action: 'cloturer', jeton: riadh, inventaire_id: id }).inventaire.comptes2, { 100: A(2) });
});

test('second comptage obligatoire : sans lui, rien ne part ; « Pas trouvé » laisse Odoo tel quel', () => {
  const { g, riadh } = pret();
  g.adminReglages(g.props.ADMIN_KEY, { mode: 'reel' });
  const id = ss1(g, riadh, { 100: A(1) }), fin = (comptes2) => g.appel({ action: 'terminer', jeton: riadh, inventaire_id: id, comptes2 });
  const recap = (comptes2) => g.appel({ action: 'recap', jeton: riadh, inventaire_id: id, comptes2 }).recap.aFaire;
  assert.match(fin().erreur, /Second comptage obligatoire, 2 article/);
  assert.match(fin({ 100: A(1) }).erreur, /1 article/);
  assert.match(fin({ 100: A(1), 101: { u: 0, n: 0, m: 1 } }).erreur, /1 article/, 'remis à 0 par erreur : encore à recompter');
  assert.equal(g.odoo.ecritures.length, 0); assert.equal(finaux(g).length, 0);
  assert.deepEqual(recap({ 101: { u: 0, n: 0, x: 1 } }), [100]);
  assert.deepEqual(recap({ 100: { u: 0, n: 0, x: 1 }, 101: { u: 0, n: 0, x: 1 } }), []);
  const f = fin({ 100: { u: 0, n: 0, x: 1 }, 101: { u: 2000, n: 2 } });
  assert.equal(f.inventaire.odoo, 'envoye', f.erreur);
  assert.deepEqual(g.odoo.ecritures.filter((e) => e.method === 'write').map((e) => e.args[1].inventory_quantity), [2000], 'REF-A pas trouvé : ni 1 palette, ni 0');
});

test('fin en mode ESSAI : PDF + mail [ESSAI], aucune écriture Odoo, emplacement libéré', () => {
  const { g, riadh, louay } = pret();
  const id = ss1(g, riadh, { 100: A(2), 101: { u: 2000, n: 2 } });
  const f = g.appel({ action: 'terminer', jeton: riadh, inventaire_id: id });
  assert.ok(f.ok, f.erreur);
  assert.equal(f.inventaire.odoo, 'essai');
  assert.equal(f.inventaire.statut, 'termine');
  assert.equal(g.odoo.ecritures.length, 0);
  assert.equal(finaux(g).length, 1);
  assert.match(finaux(g)[0].subject, /^\[ESSAI\] Inventaire SS1 – Riadh Sassi/);
  assert.equal(finaux(g)[0].to, 'depot.ejem@gmail.com, emballages@ejem.tn');
  assert.match(finaux(g)[0].attachments[0].getName(), /ESSAI\.pdf$/);
  const html = String(finaux(g)[0].attachments[0].bytes);
  assert.match(html, /Riadh Sassi/); assert.match(html, /ESSAI/); assert.match(html, /4 \/ 4/); assert.match(html, /Par zone/);
  const p = g.appel({ action: 'pdf', jeton: riadh, inventaire_id: id });
  assert.ok(p.base64.length > 100);
  assert.ok(g.appel({ action: 'demarrer', jeton: louay, emplacement: 'SS1', zone: 'A' }).ok, 'emplacement libre après la fin');
  assert.equal(g.appel({ action: 'terminer', jeton: riadh, inventaire_id: id }).deja, true);
  assert.equal(g.lire_('DernierComptage').length, 2, 'date du dernier comptage gardée');
});

test('fin en mode RÉEL : seuls les articles scannés partent dans la colonne « Compté »', () => {
  const { g, riadh, louay } = pret();
  g.adminReglages(g.props.ADMIN_KEY, { mode: 'reel' });
  const a = compterZone(g, riadh, 'SS1', 'A', { 100: A(1) });
  assert.equal(a.d.inventaire.mode, 'reel');
  compterZone(g, louay, 'SS1', 'B', { 102: { u: 1000, n: 1 } }); compterZone(g, louay, 'SS1', 'C', {});
  const f = g.appel({ action: 'terminer', jeton: louay, inventaire_id: a.id, comptes2: second(g, louay, a.id) });
  assert.equal(f.inventaire.odoo, 'envoye', f.inventaire.erreur);
  assert.ok(g.odoo.ecritures.every((e) => e.model === 'stock.quant' && e.kw.context.inventory_mode === true));
  const w = g.odoo.ecritures.filter((e) => e.method === 'write').map((e) => [e.args[0], e.args[1].inventory_quantity]);
  assert.deepEqual(w, [[[900], 48000]], 'B (non compté) n\'est pas mis à 0');
  const c = g.odoo.ecritures.filter((e) => e.method === 'create').flatMap((e) => e.args[0]);
  assert.deepEqual(c, [{ product_id: 102, location_id: 5, inventory_quantity: 1000, inventory_date: g.Utilities.formatDate(new Date(), 'Africa/Tunis', 'yyyy-MM-dd') }]);
  assert.ok(g.odoo.ecritures.filter((e) => e.method === 'write').every((e) => /^\d{4}-\d\d-\d\d$/.test(e.args[1].inventory_date)), 'date de comptage envoyée');
  assert.doesNotMatch(finaux(g)[0].subject, /ESSAI/);
  assert.match(finaux(g)[0].subject, /Riadh Sassi, Louay Ben Hareb/);
});

test('échec Odoo en mode réel : le PDF et le mail partent quand même, erreur signalée', () => {
  const { g, riadh } = pret();
  g.adminReglages(g.props.ADMIN_KEY, { mode: 'reel' });
  const id = ss1(g, riadh, { 100: A(2) });
  const ex = g.odoo.execute; g.odoo.execute = (m, meth, a, k) => { if (meth === 'write') throw new Error('Accès refusé'); return ex(m, meth, a, k); };
  const f = g.appel({ action: 'terminer', jeton: riadh, inventaire_id: id, comptes2: second(g, riadh, id) });
  assert.equal(f.inventaire.odoo, 'erreur');
  assert.match(f.inventaire.erreur, /Accès refusé/);
  assert.equal(finaux(g).length, 1);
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
  assert.match(g.doGet({ parameter: { k: 'x' } }).t, /invalide/);
  assert.match(g.doGet({ parameter: { k: cle } }).t, /code PIN demandé/, 'ancienne page admin sans PIN : plus servie');
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS2', zone: 'A' });
  let a = g.adminDonnees(cle);
  assert.equal(a.inventaires[0].statut, 'en_cours');
  assert.throws(() => g.adminMagasinier(cle, { id: 'M8', nom: 'Louay Ben Hareb', email: MAIL, pin: '11111111' }), /déjà utilisé/);
  g.adminMagasinier(cle, { id: 'M3', nom: 'Riadh Sassi', email: MAIL, pin: '4321', actif: true });
  assert.equal(g.appel({ action: 'accueil', jeton: riadh }).erreur, 'SESSION');
  assert.match(g.connecter(MAIL, '11111111').erreur, /incorrect/);
  assert.ok(g.connecter(MAIL, '4321').ok);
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
  const id = ss1(g, riadh, {});
  g.appel({ action: 'terminer', jeton: riadh, inventaire_id: id, comptes2: second(g, riadh, id) });
  assert.match(finaux(g)[0].htmlBody, /expire dans 5 jour/);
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
  assert.match(g.appel({ action: 'admin', fn: 'donnees', k }).erreur, /PIN_REQUIS/, 'clé seule ne suffit plus');
  assert.equal(g.appel({ action: 'admin', fn: 'pinEtat', k }).v.defini, false);
  assert.match(g.appel({ action: 'admin', fn: 'pinEntrer', k, pin: '12' }).erreur, /4 à 8 chiffres/);
  const c = g.appel({ action: 'admin', fn: 'pinEntrer', k, pin: '4821' }).v;
  assert.equal(c.cree, true);
  assert.equal(g.appel({ action: 'admin', fn: 'pinEtat', k }).v.defini, true);
  const r = g.appel({ action: 'admin', fn: 'donnees', k, j: c.jeton });
  assert.equal(r.v.magasiniers.length, 3);
  assert.match(g.appel({ action: 'admin', fn: 'donnees', k, j: 'x'.repeat(36) }).erreur, /PIN_REQUIS/);
  assert.match(g.appel({ action: 'admin', fn: 'pinEntrer', k: 'faux', pin: '4821' }).erreur, /invalide/, 'PIN sans la clé : refusé');
  for (let i = 0; i < 4; i++) assert.match(g.appel({ action: 'admin', fn: 'pinEntrer', k, pin: '0000' }).erreur, /faux/);
  assert.match(g.appel({ action: 'admin', fn: 'pinEntrer', k, pin: '0000' }).erreur, /bloquée 15 min/);
  assert.match(g.appel({ action: 'admin', fn: 'pinEntrer', k, pin: '4821' }).erreur, /Trop d'essais/, 'même le bon code est bloqué');
  g.cache && Object.keys(g.cache).forEach((x) => { if (x === 'adminPinEssais') delete g.cache[x]; });
  assert.match(g.appel({ action: 'admin', fn: 'pinChanger', k, j: c.jeton, ancien: '1111', pin: '5555' }).erreur, /Ancien code PIN faux/);
  assert.ok(g.appel({ action: 'admin', fn: 'pinChanger', k, j: c.jeton, ancien: '4821', pin: '5555' }).v.ok);
});

test('rappel de clé : un seul mail à contact@ejem.tn à 10 jours, avec mode d\'emploi et lien admin', () => {
  const { g } = pret();
  g.activerRappel(); assert.equal(g.declencheur, 'verifierCle');
  g.props.ODOO_KEY_DATE = new Date(Date.now() - 70 * 864e5).toISOString();
  assert.equal(g.verifierCle(), false, '20 jours restants : pas de mail');
  g.props.ODOO_KEY_DATE = new Date(Date.now() - 80 * 864e5).toISOString();
  assert.equal(g.verifierCle(), true);
  assert.equal(g.verifierCle(), false, 'pas de doublon le lendemain');
  const m = finaux(g)[0];
  assert.equal(m.to, 'contact@ejem.tn');
  assert.match(m.subject, /renouveler la clé API Odoo avant le \d\d\/\d\d\/\d{4} \(10 jours\)/);
  assert.match(m.htmlBody, /Sécurité du compte/); assert.match(m.htmlBody, /Tester et enregistrer la clé/);
  assert.match(m.htmlBody, new RegExp('admin.html#k=' + g.props.ADMIN_KEY));
  g.adminCleOdoo(g.props.ADMIN_KEY, { login: 'depot', key: 'k3' });
  g.props.ODOO_KEY_DATE = new Date(Date.now() - 85 * 864e5).toISOString();
  assert.equal(g.verifierCle(), true, 'nouvelle clé = nouveau rappel');
});

test('pause après 15 min : un autre magasinier continue la même zone ; l\'ancien téléphone est écarté', () => {
  const { g, riadh, louay } = pret();
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1', zone: 'A' });
  g.appel({ action: 'sauver', jeton: riadh, part_id: d.inventaire.part_id, comptes: { 100: A(1) } });
  g.majLigne_('Parts', 'id', d.inventaire.part_id, { maj: new Date(Date.now() - 16 * 60000).toISOString() });
  const z = g.appel({ action: 'accueil', jeton: louay }).emplacements[0].enCours.zones[0];
  assert.equal(z.statut, 'pause'); assert.equal(z.n, 1);
  assert.equal(g.appel({ action: 'demarrer', jeton: louay, emplacement: 'SS1', zone: 'A' }).erreur, 'REPRISE');
  const r = g.appel({ action: 'demarrer', jeton: louay, emplacement: 'SS1', zone: 'A', reprendre: true });
  assert.ok(r.ok, r.erreur);
  assert.equal(r.inventaire.part_id, d.inventaire.part_id);
  assert.deepEqual(r.inventaire.comptes, { 100: A(1) });
  assert.equal(g.trouver_('Parts', 'id', d.inventaire.part_id).nom, 'Riadh Sassi → Louay Ben Hareb');
  assert.match(g.appel({ action: 'sauver', jeton: riadh, part_id: d.inventaire.part_id, comptes: {} }).erreur, /introuvable/);
});

test('admin : libérer met les zones en pause ; rouvrir une zone terminée', () => {
  const { g, riadh, louay } = pret();
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS2', zone: 'A' });
  const k = g.props.ADMIN_KEY;
  const j = g.appel({ action: 'admin', fn: 'pinEntrer', k, pin: '4821' }).v.jeton;
  const v = g.appel({ action: 'admin', fn: 'liberer', k, j, args: [d.inventaire.id] });
  assert.ok(v.ok, v.erreur);
  assert.equal(g.appel({ action: 'accueil', jeton: louay }).emplacements[1].enCours.zones[0].statut, 'pause');
  g.appel({ action: 'finir_zone', jeton: riadh, part_id: d.inventaire.part_id, comptes: {} });
  const w = g.appel({ action: 'admin', fn: 'rouvrir', k, j, args: [d.inventaire.id, 'A'] });
  assert.ok(w.ok, w.erreur);
  assert.ok(g.appel({ action: 'demarrer', jeton: louay, emplacement: 'SS2', zone: 'A', reprendre: true }).ok);
});

test('admin : zones modifiables, pointage manuel, articles non comptés depuis 90 jours', () => {
  const { g, riadh } = pret();
  const k = g.props.ADMIN_KEY;
  let a = g.adminReglages(k, { zones: { SS1: 'A, B, C, D', SS2: 'A,B,C', SS2BIS: 'Bloc', SS3: 'A,B,C,Carton,Blanche' }, manuel: false });
  assert.deepEqual(a.zones[0].zones, ['A', 'B', 'C', 'D']);
  assert.equal(a.reglages.manuel, false);
  assert.equal(g.appel({ action: 'accueil', jeton: riadh }).manuel, false);
  assert.throws(() => g.adminReglages(k, { zones: { SS1: '', SS2: 'A', SS2BIS: 'Bloc', SS3: 'A' } }), /au moins une zone/);
  g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1', zone: 'D' });
  assert.throws(() => g.adminReglages(k, { zones: { SS1: 'A', SS2: 'A,B,C', SS2BIS: 'Bloc', SS3: 'A,B,C,Carton,Blanche' } }), /comptage en cours/);
  const n = g.adminNonComptes(k);
  assert.deepEqual(n.map((x) => [x.code, x.liste.length]), [['SS1', 2], ['SS2', 1], ['SS2BIS', 0], ['SS3', 2]]);
});

test('corrections à la main : gardées, listées dans le récap et le PDF', () => {
  const { g, riadh } = pret();
  const id = ss1(g, riadh, { 100: { u: 96000, n: 2, m: 1 }, 101: { u: 0, n: 0, m: 1 } });
  const r = g.appel({ action: 'recap', jeton: riadh, inventaire_id: id }).recap;
  assert.deepEqual(r.corriges.map((x) => [x.ref, x.comptePal, x.corrections]), [['REF-A', 2, 1], ['REF-B', 0, 1]]);
  assert.deepEqual(r.manquants.map((x) => x.ref), ['REF-B']);
  const t = g.appel({ action: 'terminer', jeton: riadh, inventaire_id: id, comptes2: second(g, riadh, id) });
  assert.ok(t.ok, t.erreur);
});

test('pointage BL : recherche par code ou derniers chiffres, BL du dépôt seulement', () => {
  const { g, riadh } = pret();
  const c = g.appel({ action: 'bl_chercher', jeton: riadh, code: 'sh2612-04305' });
  assert.ok(c.ok, c.erreur);
  assert.deepEqual(c.bls.map((b) => [b.id, b.client]), [[500, 'CLIENT X']]);
  const ch = g.appel({ action: 'bl_chercher', jeton: riadh, chiffres: '4306' });
  assert.deepEqual(ch.bls.map((b) => b.name), ['SH2612-04306']);
  const doms = g.odoo.appels.filter((a) => a.model === 'stock.picking').slice(-2).map((a) => a.args[0]), type = (d) => d.find((t) => t[0] === 'picking_type_id')[2];
  assert.deepEqual(doms.map(type), [2, 7], 'BL du dépôt, puis transferts internes du dépôt');
  assert.ok(doms.every((d) => d.some((t) => t[1] === 'child_of')) && doms[1].some((t) => t[0] === 'location_dest_id' && t[2] === 21), 'dépôt seulement, et vers le Lac');
  assert.match(g.appel({ action: 'bl_chercher', jeton: riadh, chiffres: '12' }).erreur, /au moins 3 chiffres/);
});

test('pointage BL : terminé seulement à 100 % ; incomplet ou en trop = refusé ; PDF à la demande', () => {
  const { g, riadh } = pret();
  const o = g.appel({ action: 'bl_ouvrir', jeton: riadh, bl_id: 500 });
  assert.ok(o.ok, o.erreur);
  assert.deepEqual(o.lignes.map((l) => [l.ref, l.qte, l.upc]), [['REF-E', 3000, 1000], ['REF-F', 400, 200]]);
  assert.equal(o.codes['Palette de 20 cartons E'].k, 'palette');
  assert.equal(o.codes['Sac de 25 F'].u, 25, 'un scan de sac = 25 u, mais le carton reste le PCB (200)');
  assert.equal(o.deja, null);
  const ok = g.appel({ action: 'bl_terminer', jeton: riadh, bl_id: 500, pointes: { 104: { u: 3000, n: 3 }, 105: { u: 400, n: 2 } } });
  assert.equal(ok.statut, 'conforme');
  assert.equal(g.mails.length, 0);
  assert.equal(g.appel({ action: 'bl_ouvrir', jeton: riadh, bl_id: 500 }).deja.statut, 'conforme');
  const n = g.lire_('Controles').length;
  const ko = { action: 'bl_terminer', jeton: riadh, bl_id: 500, pointes: { 104: { u: 2000, n: 2 }, 105: { u: 400, n: 1, man: 400 } } };
  assert.match(g.appel(ko).erreur, /^BL incomplet .*REF-E/);
  assert.match(g.appel({ ...ko, motif: 'rupture' }).erreur, /^BL incomplet/, 'ancien téléphone avec motif : refusé aussi');
  assert.match(g.appel({ ...ko, pointes: { 104: { u: 4000, n: 4 }, 105: { u: 400, n: 2 } } }).erreur, /^BL incomplet/, 'en trop');
  assert.match(g.appel({ ...ko, pointes: { 104: { u: 3000, n: 3 }, 105: { u: 400, n: 2 }, 100: { u: 5, n: 1 } } }).erreur, /^BL incomplet/, 'article hors BL');
  assert.equal(g.lire_('Controles').length, n); assert.equal(g.mails.length, 0);
  const pdf = g.adminPdfControle(g.props.ADMIN_KEY, g.lire_('Controles')[0].id);
  assert.match(pdf.nom, /^SH2612-04305/); assert.ok(pdf.base64);
  g.adminReglages(g.props.ADMIN_KEY, { manuel: false });
  assert.match(g.appel(ko).erreur, /interdit/);
  assert.match(g.appel({ action: 'bl_ouvrir', jeton: riadh, bl_id: 502 }).erreur, /introuvable/);
});

test('scan + quantité : compté comme scanné (score, prime), montré à part dans le bilan, le PDF et l’admin', () => {
  const { g, riadh } = pret(), k = g.props.ADMIN_KEY;
  g.odoo.pickings.forEach((p) => { if (p.state === 'done') p.date_done = g.utcOdoo_(new Date(Date.now() - 60000)); });
  const t = g.appel({ action: 'bl_terminer', jeton: riadh, bl_id: 500, pointes: { 104: { u: 3000, n: 1, man: 0, tape: 3000 }, 105: { u: 400, n: 1, man: 200, tape: 9999 } } });
  assert.ok(t.ok, t.erreur);
  const l = JSON.parse(g.lire_('Controles')[0].lignes);
  assert.deepEqual(l.map((x) => [x.ref, x.tapU, x.manU]), [['REF-E', 3000, 0], ['REF-F', 200, 200]], 'jamais plus que le pointé hors main');
  assert.deepEqual([g.kpi_(1).mois[0].k3.n, g.kpi_(1).mois[0].k3.t], [3200, 3400]);
  assert.equal(g.modeScan_([l[0]]), 'scanne');
  assert.equal(g.adminJournalBL(k, 7).lignes.find((x) => x.bl === 'SH2612-04305').tape, 2);
  assert.match(String(g.pdfControle_({ bl: 'X', client: 'C', nom: 'R', fin: new Date().toISOString(), mode: 'reel' }, { conforme: true, lignes: l, manuel: 1 }).bytes), /scan \+ quantité : 3.?000 u/);
  g.setReglage_('bilan_dernier', new Date(Date.now() - 3600000).toISOString());
  let j = new Date(Date.now() + 60000); if (j.getUTCDay() === 0) j = new Date(j.getTime() + 86400000);
  const b = g.bilanSoir(j), h = g.mails.pop().htmlBody;
  assert.deepEqual([b.chiffres.periode.tapL, b.chiffres.periode.tapC, b.chiffres.periode.cartons], [2, 4, 5]);
  assert.match(h, /Scan \+ quantité tapée \(compté comme scanné\)/); assert.match(h, /2 lignes<br>4 cartons/);
});

test('BL bloqué (terminer refusé) : noté une fois, alerte du bilan avec ce qui manque, disparaît quand le BL est fini', () => {
  const { g, riadh } = pret(), appel = (action, x) => g.appel({ action, jeton: riadh, ...x });
  g.odoo.pickings.forEach((p) => { if (p.state === 'done') p.date_done = g.utcOdoo_(new Date(Date.now() - 60000)); });
  assert.equal(appel('bl_bloquer', { bl_id: 500, pointes: { 104: { u: 3000, n: 3 }, 105: { u: 400, n: 2 } } }).bloque, false);
  appel('bl_bloquer', { bl_id: 500, pointes: {} });
  assert.equal(appel('bl_bloquer', { bl_id: 500, pointes: { 104: { u: 1000, n: 1 }, 105: { u: 400, n: 2 } } }).bloque, true);
  appel('bl_bloquer', { bl_id: 700, pointes: { 105: { u: 200, n: 1 } } });
  assert.equal(g.lire_('BlocagesBL').length, 2);
  assert.equal(g.lire_('Controles').length, 0, 'un blocage n’est pas un contrôle');
  assert.equal(appel('bl_ouvrir', { bl_id: 500 }).deja, null);
  const bilan = () => { g.setReglage_('bilan_dernier', new Date(Date.now() - 3600000).toISOString()); let j = new Date(Date.now() + 60000); if (j.getUTCDay() === 0) j = new Date(j.getTime() + 86400000); return g.bilanSoir(j); };
  const b = bilan(), h = g.mails.pop().htmlBody;
  assert.match(b.chiffres.alertes[0].titre, /^1 BL bloqué, chargement incomplet/);
  assert.match(h, /REF-E : manque 2 cartons/); assert.match(h, /REF-F : manque 1 carton\b/, 'transfert, à part');
  assert.ok(!b.chiffres.alertes.some((a) => /sans pointage/.test(a.titre) && /04305/.test(a.detail)), 'pas compté deux fois dans les alertes');
  assert.ok(appel('bl_terminer', { bl_id: 500, pointes: { 104: { u: 3000, n: 3 }, 105: { u: 400, n: 2 } } }).ok);
  assert.equal(bilan().chiffres.bloques.length, 0);
});

test('bilan du soir : taux, BL sans contrôle, top articles ; déclencheur 16 h 55 exactes ; rien le dimanche', () => {
  const { g, riadh } = pret();
  g.activerBilan(); assert.ok(g.declencheurs.includes('bilanSoir')); assert.ok(g.declencheurs.includes('bilanSecours'));
  // samedi 19/12/2026 17 h (Tunis) -> lundi 21/12 16 h 55 ; avant 16 h 55 -> le jour même
  assert.equal(g.prochainBilan_(new Date('2026-12-19T16:00:00Z')).toISOString(), '2026-12-21T15:55:00.000Z');
  assert.equal(g.prochainBilan_(new Date('2026-12-18T10:00:00Z')).toISOString(), '2026-12-18T15:55:00.000Z');
  // contrôle non conforme fait avant la version 6.3 : l’historique reste lisible
  g.ajouter_('Controles', { id: 'CTL-ancien', bl_id: 500, bl: 'SH2612-04305', client: 'CLIENT X', nom: 'Riadh', mode: 'essai', fin: new Date().toISOString(), statut: 'non_conforme', motif: 'abime',
    lignes: JSON.stringify(g.conformiteBL_([{ pid: 104, ref: 'REF-E', nom: 'Article E', qte: 3000, upc: 1000 }], { 104: { u: 2000, n: 2 } }).lignes) });
  g.setReglage_('bilan_dernier', '2026-12-12T00:00:00.000Z');
  // un samedi après le contrôle (indépendant du jour où les tests tournent)
  let samedi = new Date(Date.now() + 86400000); while (samedi.getUTCDay() !== 6) samedi = new Date(samedi.getTime() + 86400000);
  g.odoo.pickings.forEach((p) => { p.date_done = '2026-12-12 08:00:00'; });
  const b = g.bilanSoir(samedi);
  assert.ok(b);
  assert.equal(b.stats.tauxJour, 0);
  assert.deepEqual(b.sansControle.map((x) => x.bl), ['SH2612-04306'], 'le BL du Lac est exclu, le BL contrôlé aussi');
  assert.deepEqual(b.stats.top.map((x) => [x.ref, x.fois]), [['REF-E', 1]]);
  const m = g.mails.pop();
  assert.match(m.subject, /Bilan pointage BL du .* – 0 % conformes, 1 BL sans contrôle/);
  assert.match(m.htmlBody, /SH2612-04306/);
  assert.match(m.subject, /^\[ESSAI\] ALERTE – /, 'BL non conforme et BL client sans pointage : alerte dans le sujet');
  assert.doesNotMatch(m.htmlBody, /<svg|<script/, 'graphiques lisibles dans Gmail');
  assert.equal(g.bilanSoir(new Date(samedi.getTime() + 86400000)), null, 'dimanche');
  assert.doesNotThrow(() => g.bilanSoir({ triggerUid: '123', 'day-of-week': 2 }), 'appel par le déclencheur horaire (objet événement)');
  assert.ok(g.declencheurAt > new Date(), 'le déclencheur reprogramme le bilan suivant');
  // filet : bilan déjà parti ce jour-là -> rien ; sinon envoyé
  const lundi = new Date('2026-12-21T16:40:00Z'); g.setReglage_('bilan_dernier', '2026-12-21T15:55:10.000Z');
  const n = g.mails.length; assert.equal(g.bilanSecours(lundi), null); assert.equal(g.mails.length, n);
  g.setReglage_('bilan_dernier', '2026-12-19T15:55:00.000Z');
  assert.ok(g.bilanSecours(lundi)); assert.equal(g.mails.length, n + 1);
});

test('pointage d’un transfert vers le Lac (#…) : accepté, hors taux BL, scores et prime, montré à part dans le bilan', () => {
  const { g, riadh } = pret();
  const appel = (action, x) => g.appel({ action, jeton: riadh, ...x });
  assert.deepEqual(appel('bl_chercher', { code: '#02304' }).bls.map((b) => [b.id, b.client]), [[700, 'Transfert vers le Lac']]);
  assert.deepEqual(appel('bl_chercher', { chiffres: '2304' }).bls.map((b) => b.name), ['#02304']);
  assert.equal(appel('bl_chercher', { code: '#02306' }).bls.length, 0, 'mouvement entre emplacements du dépôt : refusé');
  assert.match(appel('bl_ouvrir', { bl_id: 701 }).erreur, /introuvable/);
  assert.equal(appel('bl_ouvrir', { bl_id: 700 }).lignes[0].qte, 400);
  // Un vrai BL pointé, puis les chiffres AVANT et APRÈS le pointage du transfert : identiques.
  g.odoo.pickings.forEach((p) => { if (p.state === 'done') p.date_done = g.utcOdoo_(new Date(Date.now() - 60000)); });
  assert.ok(appel('bl_terminer', { bl_id: 500, pointes: { 104: { u: 3000, n: 3 }, 105: { u: 400, n: 2 } } }).ok);
  const mois = g.moisDe_(new Date().toISOString());
  const chiffres = () => { const k = g.kpi_(1); return JSON.stringify([k.mois, { ...g.scoresEquipe_(mois), calcule_le: '' }]); };
  const avant = chiffres();
  assert.match(appel('bl_terminer', { bl_id: 700, pointes: { 105: { u: 200, n: 1 } } }).erreur, /^BL incomplet/);
  assert.equal(appel('bl_terminer', { bl_id: 700, pointes: { 105: { u: 400, n: 2 } } }).statut, 'conforme');
  assert.equal(chiffres(), avant);
  assert.equal(appel('bl_ouvrir', { bl_id: 700 }).deja.statut, 'conforme', 'déjà contrôlé : signalé');
  g.setReglage_('bilan_dernier', new Date(Date.now() - 3600000).toISOString());
  let j = new Date(Date.now() + 60000); if (j.getUTCDay() === 0) j = new Date(j.getTime() + 86400000);
  const b = g.bilanSoir(j);
  assert.deepEqual(JSON.parse(JSON.stringify(b.controles.map((c) => c.bl))), ['SH2612-04305']);
  assert.deepEqual(JSON.parse(JSON.stringify(b.transferts.map((t) => [t.bl, t.statut]))), [['#02304', 'conforme']]);
  assert.match(g.mails.pop().htmlBody, /Transferts vers le Lac \(1\)/);
});

test('bilan BL : modes, tendance par mois, alertes (code carton, client, interne)', () => {
  const { g } = pret();
  const l = (pid, u, man, statut = 'ok') => ({ pid, ref: 'R' + pid, nom: 'N' + pid + ' — x', pointeU: u, manU: man, statut });
  const c = (id, fin, lignes, statut = 'conforme') => ({ id, bl: 'BL' + id, client: 'C' + id, nom: 'Riadh', fin, statut, motif: '', lignes });
  const v = (id, date, client = 'C' + id) => ({ id, bl: 'BL' + id, client, date });
  const d = { depuis: '2027-01-05T15:55:00.000Z', now: '2027-01-06T15:55:00.000Z', debut: '2026-12-14',
    controles: [c(1, '2026-12-14T09:00:00.000Z', [l(1, 10, 10)]), c(2, '2027-01-06T09:00:00.000Z', [l(1, 10, 0)]), c(3, '2027-01-06T10:00:00.000Z', [l(1, 10, 10), l(2, 5, 0), l(3, 5, 5), l(4, 5, 5)]), c(4, '2027-01-06T11:00:00.000Z', [l(3, 5, 5)])],
    valides: [v(9, '2026-12-12T09:00:00.000Z'), v(1, '2026-12-14T08:00:00.000Z'), v(2, '2027-01-06T08:00:00.000Z'), v(3, '2027-01-06T08:00:00.000Z'), v(4, '2027-01-06T08:00:00.000Z'),
      v(5, '2027-01-06T08:00:00.000Z'), v(6, '2027-01-06T08:00:00.000Z', 'STE ETS JAMELDDINE MAAZOUN E-J-E-M, Siège LAC')],
    codes: { 1: '2026-04-01 08:00:00', 4: '2027-01-06 15:00:00' } };   // article 3 sans code ; article 4 codé après le pointage
  const r = g.chiffresBilan_(d), p = r.periode, js = (x) => JSON.parse(JSON.stringify(x));
  assert.deepEqual([p.scan, p.mixte, p.main, p.n, p.pointes, p.valides], [1, 1, 1, 3, 3, 5]);
  assert.deepEqual(js(r.mois.map((m) => m.mois)), ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05']);
  assert.deepEqual([r.mois[0].v.pointes, r.mois[0].v.valides, r.mois[0].v.main], [1, 1, 1], 'le BL d’avant le premier jour de pointage ne compte pas');
  assert.deepEqual(js(r.avecCode), { lignes: 1, bls: 1 }, 'seulement l’article qui avait déjà un code');
  assert.deepEqual(js(r.sansCode.map((a) => [a.ref, a.fois])), [['R3', 2]]);
  assert.deepEqual(js(r.alertes.map((a) => a.niveau)), ['urgent', 'suivre', 'suivre']);
  assert.match(r.alertes[0].titre, /^1 BL client sorti sans pointage/); assert.match(r.alertes[2].titre, /interne/);
  assert.deepEqual(js(g.moisBilan_('2026-12-14', '2027-08')), ['2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08'], 'puis les 6 derniers mois');
  assert.equal(g.chiffresBilan_({ ...d, codes: null }).avecCode.lignes, 0, 'Odoo muet : pas de fausse alerte');
  assert.ok(!g.blInterne_('STE EJEMPLO')); assert.ok(g.blInterne_('EJEM (DEPOT)'));
  const vide = g.chiffresBilan_({ ...d, controles: [], valides: [], debut: '' });
  assert.equal(vide.alertes.length, 0);
  assert.match(g.htmlBilan_({ depuis: d.depuis, jusqua: d.now, chiffres: vide, stats: { top: [] }, attente: [], kpi: null }), /Aucune anomalie/);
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

/* ---------- Réception fournisseur ---------- */
const PHOTO = Buffer.from('jpeg-factice').toString('base64');
function ficheComplete(g, jeton, recId, extra = {}) {
  const ph = (type, produit) => { const r = g.appel({ action: 'rec_photo', jeton, rec_id: recId, type, data: 'data:image/jpeg;base64,' + PHOTO }); assert.ok(r.ok, r.erreur); return { id: r.id, type, produit }; };
  const reponses = {};
  g.FICHE_RECEPTION.blocs.forEach((b) => b.lignes.forEach((l) => { reponses[l[0]] = { v: 'C' }; }));
  reponses.b2_cbsleeve = { v: 'NA' };
  return { action: 'rec_terminer', jeton, rec_id: recId, fournisseur: { id: 40, nom: 'LARPLAST' }, reponses, aSignaler: false, remarque: '',
    produits: { 1: { pid: 104, qte: 45000, codes: { carton: '6191111111111', palette: 'Palette de 20 cartons E' } }, 2: { pid: 105, qte: 1000, codes: { carton: 'Carton de 200 F' } } },
    photos: [ph('doc'), ph('doc'), ph('etiquette', 1), ph('produit', 1), ph('palette', 1), ph('etiquette', 2), ph('produit', 2)], ...extra };
}

test('réception : fournisseurs Odoo, fiche figée FOR-LOG-02 v09, photos une par une', () => {
  const { g, riadh } = pret();
  const d = g.appel({ action: 'rec_debut', jeton: riadh });
  assert.deepEqual(d.fournisseurs.map((f) => f.nom), ['LARPLAST', 'AUTRE FOURNISSEUR'], 'seulement les fournisseurs');
  assert.equal(d.fiche.code, 'FOR-LOG-02'); assert.equal(d.fiche.version, '09');
  assert.equal(d.fiche.blocs.reduce((t, b) => t + b.lignes.length, 0), 11);
  assert.equal(d.fiche.blocs[0].lignes[0][3].defaut, 'C', 'camion conforme par défaut');
  assert.equal(d.essai, true);
  assert.match(g.appel({ action: 'rec_photo', jeton: riadh, rec_id: '../x', type: 'doc', data: PHOTO }).erreur, /Fiche inconnue/);
  assert.equal(g.appel({ action: 'rec_photo', jeton: 'faux', rec_id: 'REC-20261213-101500-abc', type: 'doc', data: PHOTO }).erreur, 'SESSION');
});

test('réception : contrôles avant envoi (réponses, action NC, photos, signalement)', () => {
  const { g, riadh } = pret();
  const id = 'REC-20261213-101500-abc', q = ficheComplete(g, riadh, id);
  const essai = (modif) => g.appel({ ...q, ...modif }).erreur;
  assert.match(essai({ fournisseur: {} }), /Choisis le fournisseur/);
  assert.match(essai({ reponses: { ...q.reponses, b1_code: {} } }), /Réponds à : Code produit/);
  assert.match(essai({ reponses: { ...q.reponses, b2_etat: { v: 'NC' } } }), /action faite/);
  assert.match(essai({ reponses: { ...q.reponses, b2_etat: { v: 'NC', actions: ['autre'], nb: 1 } } }), /Écris l'action/);
  assert.match(essai({ reponses: { ...q.reponses, b2_etat: { v: 'NC', actions: ['carton'] } } }), /nombre de cartons pour : État du carton/);
  assert.match(essai({ reponses: { ...q.reponses, b2_qte: { v: 'NC', actions: ['acheteur'], bl: { 1: 45 } } } }), /Produit 2 : indique les cartons inscrits sur le BL/);
  assert.match(essai({ reponses: { ...q.reponses, b1_code: { v: 'NC', actions: ['carton'] } } }), /action faite pour : Code produit/, 'action d\'une autre ligne refusée');
  assert.match(essai({ photos: q.photos.filter((p) => p.type !== 'doc') }), /facture et le BL/);
  assert.match(essai({ photos: q.photos.filter((p) => !(p.produit === 2 && p.type === 'etiquette')) }), /Produit 2 : il manque la photo de l'étiquette/);
  assert.match(essai({ aSignaler: true }), /signaler à l'achat/);
  assert.match(essai({ produits: { 1: q.produits[1] } }), /Produit 2 : choisis l'article Odoo/);
  assert.match(essai({ produits: { ...q.produits, 2: { pid: 105, qte: '' } } }), /Produit 2 : indique la quantité/);
  assert.match(essai({ produits: { ...q.produits, 2: { pid: 999, qte: 5 } } }), /Produit 2 : article introuvable/);
  assert.match(essai({ photos: q.photos.filter((p) => !(p.produit === 1 && p.type === 'palette')) }), /Produit 1 : il manque la photo de la palette \(2 palette/);
  assert.equal(g.lire_('Receptions').length, 0);
});

test('réception : PDF unique, mail aux 2 adresses, photos temporaires à la corbeille, envoi en double sans effet', () => {
  const { g, riadh } = pret();
  const id = 'REC-20261213-101500-abc', q = ficheComplete(g, riadh, id);
  q.reponses.b2_etat = { v: 'NC', actions: ['carton', 'acheteur'], nb: 5 };
  const r = g.appel(q);
  assert.ok(r.ok, r.erreur);
  // poids : 23 au total, N/A sur le code sleeve (1) → 22 comptés ; état du carton NC sur 5 cartons / 50 reçus → −0,2 → 21,8/22
  assert.equal(r.points, '21,8/22'); assert.equal(r.score, 99.1); assert.equal(r.couleur, 'vert'); assert.equal(r.signale, false);
  const m = g.mails.pop();
  assert.equal(m.to, 'depot.ejem@gmail.com, emballages@ejem.tn');
  assert.match(m.subject, /^\[ESSAI\] Réception fournisseur LARPLAST terminée, faite par Riadh Sassi le \d\d\/\d\d\/\d{4} – score 99,1 %$/);
  assert.match(m.htmlBody, /REF-E/); assert.match(m.htmlBody, /45 cartons · 2 palettes \+ 5 carton\(s\) en vrac/);
  assert.match(m.htmlBody, /5 cartons · 0 palette \+ 5 carton\(s\) en vrac/);
  assert.match(m.htmlBody, /État du carton[^<]*: 5 carton\(s\) sur 50, Carton changé \+ Informer l’acheteur \(−0,2 pt\)/);
  assert.match(m.htmlBody, /l'acheteur est informé/);
  assert.equal(m.attachments.length, 1);
  const pdf = m.attachments[0];
  assert.match(pdf.name, /^Reception-LARPLAST-.*-ESSAI\.pdf$/);
  const html = Buffer.from(pdf.bytes).toString();
  assert.match(html, /FOR-LOG-02/); assert.match(html, /Version : 09/); assert.match(html, /PRO-LOG-01/);
  assert.match(html, /N° d’attestation attendus \(Odoo\) :<\/b> REF-E : ATTESTATION SANITAIRE 2024\/034 EA\/51\/2024/);
  assert.equal((html.match(/data:image\/jpeg/g) || []).length, 7, 'toutes les photos sont dans le PDF');
  const l = g.lire_('Receptions')[0];
  assert.match(html, /Score : <span style="color:#1e8449">99,1 %/); assert.match(html, /Produits reçus/);
  // score expliqué : colonne Points + encadré « Pourquoi ce score »
  assert.match(html, /<th>Points<\/th>/); assert.match(html, /1,8\/2<\/b>/);
  assert.match(html, /Pourquoi ce score \?<\/b><br>Points obtenus 21,8 sur 22 points possibles = 21,8 ÷ 22 = <b>99,1 %/);
  assert.match(html, /État du carton[^<]* : 5 carton\(s\) sur 50, Carton changé \+ Informer l’acheteur : −0,2 point</);
  assert.match(html, /Non comptés \(N\/A[^<]*: Code à barres sur le sleeve/);
  assert.match(html, /Axes d’amélioration pour le fournisseur<\/b><ul[^>]*><li><b>État du carton[^<]*<\/b> : Mieux protéger les cartons/);
  assert.match(m.htmlBody, /Axes d’amélioration pour le fournisseur/);
  assert.equal(l.score, '99.1'); assert.equal(l.cartons, '50'); assert.equal(l.version, '09'); assert.equal(JSON.parse(l.detail)[0].palettes, 2);
  assert.equal(l.fournisseur, 'LARPLAST'); assert.equal(l.nc, '1'); assert.equal(l.produits, '2'); assert.equal(l.docs, '2'); assert.equal(l.mode, 'essai');
  assert.ok(Object.values(g.dossiers).some((d) => /photos/.test(d.nom || '') && d.corbeille), 'dossier photos à la corbeille');
  assert.equal(g.appel(q).deja, true); assert.equal(g.lire_('Receptions').length, 1);
  assert.match(g.appel({ action: 'rec_photo', jeton: riadh, rec_id: id, type: 'doc', data: PHOTO }).erreur, /déjà terminée/);
  assert.ok(!g.odoo.ecritures.length, 'rien écrit dans Odoo');
});

test('réception : colisage (cartons, palettes, vrac) et infos Odoo manquantes', () => {
  const { g } = pret();
  const c = g.colisage_(1450, 500, 0);
  assert.deepEqual([c.cartons, c.hors, c.palettes], [2, 450, null]);
  assert.deepEqual(c.alertes, ['Quantité non multiple du PCB (500) : vérifier le PCB dans Odoo ou la quantité', 'Unités par palette manquant dans Odoo']);
  assert.equal(g.texteColisage_(c), '2 cartons + 450 unité(s) hors carton');
  const d = g.colisage_(45000, 1000, 20000);
  assert.deepEqual([d.cartons, d.palettes, d.vrac, d.alertes.length], [45, 2, 5, 0]);
  assert.deepEqual(g.colisage_(10, 0, 0).alertes.length, 2);
  assert.deepEqual(g.colisage_(1000, 300, 1000).alertes, ['Quantité non multiple du PCB (300) : vérifier le PCB dans Odoo ou la quantité', 'Unités par palette (1000) non multiple du PCB (300) : à vérifier dans Odoo']);
  const L = require('../logique.js');
  [[1450, 500, 0], [45000, 1000, 20000], [10, 0, 0], [1000, 300, 1000], [5000, 0, 2000]].forEach((a) => assert.deepEqual(L.colisage(...a), JSON.parse(JSON.stringify(g.colisage_(...a)))));
});

test('réception : article libre, signalement, produits du fournisseur et recherche', () => {
  const { g, riadh } = pret();
  const q = ficheComplete(g, riadh, 'REC-20261213-101500-lib', { aSignaler: true, remarque: 'Odeur forte sur 2 palettes' });
  q.produits[2] = { libre: 'XYZ-99', qte: 300 };
  const r = g.appel(q);
  assert.ok(r.ok, r.erreur); assert.equal(r.signale, true); assert.equal(r.alertes, 1);
  const m = g.mails.pop();
  assert.match(m.subject, /^\[ESSAI\] À SIGNALER – Réception fournisseur LARPLAST/);
  assert.match(m.htmlBody, /Odeur forte/); assert.match(m.htmlBody, /XYZ-99 \(introuvable\)/);
  const p = g.appel({ action: 'rec_produits', jeton: riadh, fournisseur_id: 40 });
  assert.deepEqual(p.produits.map((x) => [x.ref, x.pcb, x.upp]), [['REF-F', 200, 4000], ['REF-E', 1000, 20000]], 'les plus reçus d\'abord');
  assert.deepEqual(g.appel({ action: 'rec_chercher', jeton: riadh, t: 'ref-a' }).produits.map((x) => x.ref), ['REF-A']);
  assert.deepEqual(g.appel({ action: 'rec_chercher', jeton: riadh, t: 'a' }).produits, []);
  // recherche tolérante : espace, _ ou - au lieu du séparateur du code, accents, × au lieu de x
  assert.deepEqual(g.appel({ action: 'rec_chercher', jeton: riadh, t: 'REF E' }).produits.map((x) => x.ref), ['REF-E']);
  assert.deepEqual(g.appel({ action: 'rec_chercher', jeton: riadh, t: 'ref_f' }).produits.map((x) => x.ref), ['REF-F']);
  assert.deepEqual(g.motsRecherche_('DPL04 H65×H75 pour Sac_Frite'), ['dpl04', 'h65xh75', 'sac', 'frite']);
  assert.equal(g.normRecherche_('Dévidoir LAR_5214'), 'devidoir lar 5214');
  const d = g.adminDonnees(g.props.ADMIN_KEY).receptions[0];
  assert.deepEqual([d.score, d.couleur, d.alertes, d.signalement], [100, 'vert', 1, 'signaler']);
});

test('réception RAS ; v5.4 : réceptions Odoo du fournisseur, PDF joint à la fin (essai puis réel), rattachement de nuit, ZIP', () => {
  const { g, riadh, louay } = pret();
  const k = g.props.ADMIN_KEY;
  const l0 = g.appel({ action: 'rec_odoo', jeton: riadh, fournisseur_id: 40 });
  assert.ok(Array.isArray(l0.receptions), JSON.stringify(l0));
  // commande en attente : articles avec infos Odoo, quantités additionnées, lignes annulées ignorées
  g.odoo.pickings.push({ id: 610, name: 'RCP2612-03050', partner_id: [40, 'LARPLAST'], scheduled_date: '2026-12-24 09:00:00', state: 'assigned', picking_type_id: 1, origin: 'CF1' });
  [[105, 1000, 'assigned'], [105, 800, 'assigned'], [104, 500, 'cancel']].forEach((x, i) => g.odoo.moves.push({ id: 90 + i, picking_id: 610, product_id: [x[0], 'P'], product_uom_qty: x[1], state: x[2] }));
  const c = g.appel({ action: 'rec_odoo', jeton: riadh, fournisseur_id: 40 }).receptions.find((x) => x.id === 610);
  assert.deepEqual(c.articles.map((a) => [a.pid, a.ref, a.pcb, a.upp, a.qte]), [[105, 'REF-F', 200, 4000, 1800]]);
  // fiche sans réception choisie : rien de joint, mail le dit
  const id = 'REC-20261213-101500-xyz';
  assert.ok(g.appel(ficheComplete(g, riadh, id)).ok);
  let m = g.mails.pop(); assert.match(m.subject, /^\[ESSAI\] Réception fournisseur LARPLAST/); assert.match(m.htmlBody, /Aucune réception Odoo choisie/);
  assert.equal(g.adminDonnees(k).receptions[0].signalement, '');
  // essai : réception 600 choisie → lien noté, rien écrit dans Odoo
  const id1 = 'REC-20261213-103000-ess';
  const r1 = g.appel(ficheComplete(g, riadh, id1, { picking_id: 600 }));
  assert.ok(r1.ok, r1.erreur); assert.equal(r1.reception, 'RCP2612-03021');
  let l = g.lire_('Receptions').find((x) => x.id === id1);
  assert.equal(l.reception, 'RCP2612-03021'); assert.match(String(l.odoo), /essai/);
  assert.ok(!g.odoo.ecritures.length, 'essai : rien écrit dans Odoo');
  assert.match(g.mails.pop().htmlBody, /jointe à la réception Odoo <b>RCP2612-03021<\/b>/);
  // une réception d'un autre fournisseur est refusée
  assert.ok(!g.appel(ficheComplete(g, riadh, 'REC-20261213-104000-aut', { picking_id: 601 })).ok);
  // réel : PDF joint sur stock.picking 600
  g.setReglage_('mode', 'reel');
  const id2 = 'REC-20261213-111500-abc';
  assert.ok(g.appel(ficheComplete(g, louay, id2, { picking_id: 600 })).ok);
  l = g.lire_('Receptions').find((x) => x.id === id2);
  assert.equal(l.reception, 'RCP2612-03021');
  const w = g.odoo.ecritures.filter((x) => x.model === 'ir.attachment').pop();
  assert.equal(w.args[0].res_model, 'stock.picking'); assert.equal(w.args[0].res_id, 600);
  assert.match(g.adminPdfReception(k, id2).nom, /^Reception-LARPLAST-.*\.pdf$/);
  // ZIP des PDF de la liste
  const z = g.adminZipReceptions(k, [id, id1, id2], 0, 'Receptions-LARPLAST-2026');
  assert.equal(z.n, 3); assert.equal(z.suivant, null); assert.match(z.nom, /^Receptions-LARPLAST-2026\.zip$/);
  assert.throws(() => g.adminZipReceptions(k, [], 0, 'x'), /Aucune fiche/);
  assert.equal(typeof g.adminRattacher, 'undefined', 'rattachement manuel retiré de l\'admin');
  // garde-fous Odoo inchangés
  assert.throws(() => g.odoo_('ir.attachment', 'create', [{ res_model: 'res.partner', res_id: 1 }]), /interdite/);
  assert.throws(() => g.odoo_('ir.attachment', 'create', [{ res_model: 'quality.check', res_id: 486 }]), /interdite/);
  assert.throws(() => g.odoo_('quality.check', 'write', [[486], { quality_state: 'pass' }]), /interdite/);
});

test('rattachement de nuit : une seule réception validée du fournisseur à ±2 jours → jointe ; sinon rien', () => {
  const { g, riadh } = pret();
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  g.odoo.pickings.forEach((p) => { if (p.id === 600) { p.state = 'done'; p.date_done = now; } });
  const id = 'REC-20261213-120000-nui';
  assert.ok(g.appel(ficheComplete(g, riadh, id)).ok);
  const faits = g.rattacherNuit_();
  assert.equal(faits.length, 1, JSON.stringify(faits));
  const l = g.lire_('Receptions').find((x) => x.id === id);
  assert.equal(l.reception, 'RCP2612-03021'); assert.match(String(l.odoo), /automatique la nuit/);
  assert.equal(g.rattacherNuit_().length, 0, 'déjà rattachée, et réception déjà prise');
});

test('contrôle après envoi : Odoo relu ; conforme = rien ; différence = statut anomalie + mail ANOMALIE', () => {
  for (const casse of [false, true]) {
    const { g, riadh } = pret();
    g.setReglage_('mode', 'reel');
    const id = ss1(g, riadh, { 100: A(1) });
    g.odoo.ignorerEcritures = casse;
    g.mails.length = 0;
    const t = g.appel({ action: 'terminer', jeton: riadh, inventaire_id: id, comptes2: second(g, riadh, id) });
    const l = g.lire_('Inventaires').find((x) => x.id === id);
    if (!casse) { assert.equal(l.odoo, 'envoye', JSON.stringify(t)); assert.ok(!g.mails.some((m) => /^ANOMALIE/.test(m.subject))); }
    else {
      assert.equal(l.odoo, 'anomalie');
      const m = g.mails.find((x) => /^ANOMALIE/.test(x.subject));
      assert.ok(m, 'mail ANOMALIE'); assert.match(m.htmlBody, /REF-A.*rien trouvé dans Odoo/);
    }
  }
});

test('admin : effacer complètement une fiche de réception (PDF à la corbeille, hors KPI), refaisable ; PDF qualité', () => {
  const { g, riadh } = pret();
  const id = 'REC-20261213-101500-del';
  assert.ok(g.appel(ficheComplete(g, riadh, id)).ok);
  const k = g.props.ADMIN_KEY;
  const pdfId = g.lire_('Receptions')[0].pdf_id;
  const html = String(g.fichiers[pdfId].bytes);
  assert.match(html, /@top-right\{content:"Code : FOR-LOG-02\\A Version : 09\\A Procédure : PRO-LOG-01/);
  assert.match(html, /counter\(page\) " \/ " counter\(pages\)/);
  assert.match(html, /Émis le .* par Riadh/);
  g.setReglage_('docs_iso', JSON.stringify({ reception: { version: '10' } }));
  assert.equal(g.docIso_('reception').version, '10'); assert.equal(g.docIso_('reception').code, 'FOR-LOG-02');
  const d = g.adminSupprimerReception(k, id);
  assert.equal(d.receptions.length, 0); assert.equal(g.lire_('Receptions').length, 0);
  assert.equal(g.fichiers[pdfId].corbeille, true);
  assert.throws(() => g.adminSupprimerReception(k, id), /introuvable/);
  assert.ok(g.appel(ficheComplete(g, riadh, id)).ok, 'le magasinier refait la fiche avec le même numéro');
  assert.equal(g.lire_('Receptions').length, 1);
});

test('journal des pointages : mode scanné / à la main / mixte / pas pointé ; produits à la main avec code carton', () => {
  const { g, riadh } = pret();
  g.odoo.pickings.forEach((p) => { p.date_done = new Date().toISOString().replace('T', ' ').slice(0, 19); });
  g.appel({ action: 'bl_terminer', jeton: riadh, bl_id: 500, pointes: { 104: { u: 3000, n: 3, man: 1000 }, 105: { u: 400, n: 2 } } });
  const j = g.adminJournalBL(g.props.ADMIN_KEY, 7);
  assert.deepEqual(j.lignes.map((x) => [x.bl, x.mode]).sort(), [['SH2612-04305', 'mixte'], ['SH2612-04306', 'pas_pointe']]);
  assert.deepEqual(j.produitsMain.map((x) => [x.ref, x.fois, x.unites, x.codes]), [['REF-E', 1, 1000, ['6191111111111']]]);
  assert.equal(g.modeScan_([{ pointeU: 10, manU: 10 }]), 'main');
  assert.equal(g.modeScan_([{ pointeU: 10, manU: 0 }]), 'scanne');
  assert.equal(g.modeScan_([]), 'vide');
});

test('KPI : 6 indicateurs du mois, cibles datées modifiables dans l\'admin', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-27T12:00:00Z') });
  const { g, riadh } = pret();
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  g.odoo.pickings.forEach((p) => { p.date_done = now; });
  g.odoo.qualite.forEach((c) => { c.control_date = now; });
  g.appel({ action: 'bl_terminer', jeton: riadh, bl_id: 500, pointes: { 104: { u: 3000, n: 3, man: 1000 }, 105: { u: 400, n: 2 } } });
  assert.ok(g.appel(ficheComplete(g, riadh, 'REC-20261213-101500-kpi')).ok);
  const k = g.props.ADMIN_KEY;
  let r = g.adminCible(k, 'k1', '50');
  assert.match(String(g.adminCible.length), /3/);
  const m = r.mois[0];
  assert.equal(r.def.length, 7);
  assert.deepEqual([r.mois[0].k7.v, r.mois[0].k7.n], [100, 1], 'score moyen des fiches');
  assert.deepEqual([m.k1.n, m.k1.t, m.k1.v, m.k1.cible], [1, 2, 50, 50], '1 BL pointé sur 2 validés (le Lac exclu)');
  g.odoo.pickings.push({ ...g.odoo.pickings.find((p) => p.id === 500), id: 599, name: 'SH-AVANT', date_done: new Date(Date.now() - 3 * 86400000).toISOString().replace('T', ' ').slice(0, 19) });
  assert.equal(g.kpi_(2).mois.reduce((t, x) => t + x.k1.t, 0), 2, 'BL sorti avant le premier jour de pointage : pas compté');
  assert.deepEqual([m.k2.n, m.k2.t], [1, 1]);
  assert.equal(m.k3.v, Math.round(2400 / 3400 * 1000) / 10);
  assert.deepEqual([m.k4.n, m.k4.t, m.k4.v], [1, 2, 50]);
  assert.deepEqual([m.k5.n, m.k5.t, m.k5.v], [1, 1, 100], 'réception conforme = fiche ≥ 70 %');
  assert.ok(m.k6.t >= 4);
  g.CacheService.getScriptCache().put('kpi_eq_v1_' + g.moisCourant_(), '', 1);   // indicateurs Odoo gardés 30 min
  const eq = g.appel({ action: 'accueil', jeton: riadh }).equipe;
  assert.deepEqual(eq.scores.map((x) => x.nom), ['Pointage BL', 'Réception', 'Inventaire', 'HACCP'], '4 scores d’équipe, toujours visibles');
  const sp = eq.scores[0];
  assert.deepEqual(sp.criteres.map((c) => [c.c, c.poids]), [['av', 45], ['ex', 45], ['rap', 10]]);
  assert.equal(sp.score, Math.round((50 * 45 + 100 * 45 + m.k3.v * 10) / 100), 'pointage : 45 avancement + 45 exactitude + 10 rapidité');
  assert.ok(sp.conseils.length && /Pointez chaque BL/.test(sp.conseils[0]));
  assert.ok(Array.isArray(eq.todo));
  assert.ok(!JSON.stringify(eq).match(/prime/i), 'jamais de prime sur le téléphone');
  g.setReglage_('mode', 'essai');
  assert.throws(() => g.adminCible(k, 'k9', 10), /inconnu/);
  assert.throws(() => g.adminCible(k, 'k2', 150), /entre 0 et 100/);
  g.odoo.pasQualite = true;
  r = g.adminKpi(k, 3);
  assert.equal(r.mois.length, 3); assert.equal(r.mois[0].k5.v, 100, 'k5 ne dépend plus des contrôles qualité Odoo');
  const k5 = g.kpiMois_({ mois: '2026-12', blValides: [], controles: [], receptionsOdoo: 3, fiches: 3, scores: [95, 70, 69.9], couverture: null }).k5;
  assert.deepEqual([k5.n, k5.t, k5.v], [2, 3, 66.7], 'seuil 70 % inclus, 69,9 % non conforme');
  assert.equal(g.cibleA_([{ d: '2026-12-01', v: 50 }, { d: '2027-01-15', v: 80 }], '2027-01-31'), 80);
  assert.equal(g.cibleA_([{ d: '2026-12-01', v: 50 }, { d: '2027-01-15', v: 80 }], '2026-12-31'), 50);
});

test('vérificateur : code carton, code article, code inconnu ; emplacements sans quantités ; infos manquantes', () => {
  const { g, riadh } = pret();
  const c = g.appel({ action: 'verifier', jeton: riadh, code: 'Carton de 200 F' });
  assert.ok(c.ok, c.erreur);
  assert.equal(c.trouve, true); assert.equal(c.type, 'conditionnement');
  assert.deepEqual([c.article.ref, c.scan.u, c.scan.nom], ['REF-F', 200, 'carton 200']);
  assert.deepEqual(c.conditionnements.map((x) => [x.nom, x.u, x.scanne]), [['sac 25', 25, false], ['carton 200', 200, true]]);
  assert.ok(c.emplacements.length >= 1 && c.emplacements.every((e) => !/\d{3,}/.test(e)), 'noms seulement');
  assert.ok(c.manque.includes('Pas de code-barres palette'));
  assert.ok(c.manque.includes('Pas de photo dans Odoo'));
  const minus = g.appel({ action: 'verifier', jeton: riadh, code: 'carton de 200 f' });
  assert.equal(minus.article.ref, 'REF-F', 'casse ignorée si pas de code exact');
  const a = g.appel({ action: 'verifier', jeton: riadh, code: '6191234567890' });
  assert.deepEqual([a.type, a.scan.u, a.article.ref], ['article', 1, 'REF-A']);
  const x = g.appel({ action: 'verifier', jeton: riadh, code: 'N-EXISTE-PAS' });
  assert.equal(x.trouve, false);
  assert.equal(g.odoo.ecritures.length, 0, 'lecture seule');
});

test('mail à chaque zone finie ; à la dernière : toutes les zones finies, écarts, en attente d\'envoi', () => {
  const { g, riadh } = pret();
  const d = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1', zone: 'A' });
  const r1 = g.appel({ action: 'finir_zone', jeton: riadh, part_id: d.inventaire.part_id, comptes: { 100: A(2) } });
  assert.equal(r1.toutesFinies, false);
  assert.equal(zones(g).length, 1);
  assert.match(zones(g)[0].subject, /^\[ESSAI\] SS1 – zone A terminée par Riadh Sassi – 2 palettes$/);
  for (const z of ['B', 'C']) {
    const dz = g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1', zone: z });
    var rz = g.appel({ action: 'finir_zone', jeton: riadh, part_id: dz.inventaire.part_id, comptes: {} });
  }
  assert.equal(rz.toutesFinies, true); assert.equal(rz.essai, true);
  assert.equal(typeof rz.ecarts, 'number');
  assert.equal(zones(g).length, 3);
  assert.match(zones(g)[2].subject, /TOUTES LES ZONES FINIES, \d+ écart\(s\), en attente d'envoi/);
  assert.equal(finaux(g).length, 0, 'pas de mail final avant Terminer');
  const t = g.appel({ action: 'terminer', jeton: riadh, inventaire_id: rz.inventaire_id, comptes2: second(g, riadh, rz.inventaire_id) });
  assert.ok(t.ok, t.erreur);
  assert.equal(finaux(g).length, 1);
});

test('l\'action « pilotage » n\'existe plus (EJEM Pilotage supprimé)', () => {
  const { g } = pret();
  g.props.PILOTAGE_SECRET = 'S3CRET';
  const r = g.appel({ action: 'pilotage', secret: 'S3CRET' });
  assert.ok(!r.ok && !r.kpi);
});

test('réception v08 : actions multiples, moitié si corrigé sur place, prorata des cartons, cartons BL par produit, N/A d\'office', () => {
  const { g, riadh } = pret();
  const q = ficheComplete(g, riadh, 'REC-20261220-101500-v8a');
  Object.assign(q.reponses, {
    b1_code: { v: 'NC', actions: ['etiquette', 'acheteur'] },            // corrigé sur place : −1,5
    b1_cb: { v: 'NC', actions: ['acheteur'] },                           // non corrigé : −3
    b1_qte: { v: 'NC', actions: ['acheteur'], nb: 10 },                  // prorata 10/50 de 3 : −0,6
    b2_qte: { v: 'NC', actions: ['bl', 'acheteur'], bl: { 1: 46, 2: 5 } }, // corrigé : −1,5
    b2_sleeve: { v: 'NA' }, b2_cbsleeve: { v: 'C' }                       // sleeve N/A → code sleeve N/A d'office
  });
  const r = g.appel(q);
  assert.ok(r.ok, r.erreur);
  // max = 23 − 1 (sleeve) − 1 (code sleeve) = 21 ; pertes 1,5 + 3 + 0,6 + 1,5 = 6,6 → 14,4/21
  assert.equal(r.points, '14,4/21'); assert.equal(r.score, 68.6); assert.equal(r.couleur, 'rouge');
  const l = g.lire_('Receptions')[0], rep = JSON.parse(l.reponses);
  assert.deepEqual(rep.b2_cbsleeve, { v: 'NA', auto: 'si' });
  assert.deepEqual(rep.b2_qte.bl, { 1: 46, 2: 5 });
  const m = g.mails.pop();
  assert.match(m.htmlBody, /La quantité reçue[^<]*: REF-E : 45 carton\(s\) reçu\(s\) \/ 46 sur le BL ; REF-F : 5 carton\(s\) reçu\(s\) \/ 5 sur le BL, Écart noté sur le BL fournisseur \+ Informer l’acheteur \(corrigé sur place\) \(−1,5 pt\)/);
  assert.match(m.htmlBody, /Code produit : Étiquette EJEM collée \+ Informer l’acheteur \(corrigé sur place\) \(−1,5 pt\)/);
  // pas d'article alimentaire : attestation N/A d'office, même si le magasinier a répondu
  const q2 = ficheComplete(g, riadh, 'REC-20261220-101500-v8b', { produits: { 1: { pid: 105, qte: 45000, codes: { carton: 'Carton de 200 F' } }, 2: { pid: 105, qte: 1000, codes: { carton: 'Carton de 200 F' } } } });
  const r2 = g.appel(q2);
  assert.ok(r2.ok, r2.erreur);
  assert.deepEqual(JSON.parse(g.lire_('Receptions')[1].reponses).b1_cert, { v: 'NA', auto: 'alim' });
  // même calcul sur le téléphone
  const L = require('../logique.js');
  const ctx = { cartons: 50, alim: true };
  assert.deepEqual(L.scoreFiche(g.FICHE_RECEPTION, q.reponses, ctx), { points: 14.4, max: 21, pct: 68.6 });
  // ancienne fiche (une seule action « action ») toujours lisible
  assert.equal(g.libelleAction_({ v: 'NC', action: 'achat' }), 'Signalé à l’achat');
});

test('évaluation des fournisseurs par année : 50/25/25, délais de l\'année, attestation sur articles livrés, KPI pondéré', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-27T12:00:00Z') });
  const G = pret().g;
  assert.equal(G.scoreFournisseur_({ rec: 90, delai: null, att: 60 }), 80, 'délais absents : poids réparti');
  assert.equal(G.scoreFournisseur_({ rec: null, delai: null, att: null }), null);
  assert.deepEqual([80, 79.9, 60, 59.9, null].map((s) => G.classeFournisseur_(s)), ['A', 'B', 'B', 'C', null]);
  const P = G.anneeFournisseurs_(2026, '2026-12-20T12:00:00Z');
  assert.equal(new Date(P.debut).toISOString(), '2025-12-31T23:00:00.000Z', '01/01 minuit heure de Tunis');
  const { g, riadh } = pret();
  g.odoo.fournisseurs[0].on_time_rate = 50;
  g.odoo.fournisseurs.push({ id: 43, name: 'Contact LARPLAST', supplier_rank: 0, parent: 40 });
  // réception 600 (LARPLAST, 12/12) : F (non alimentaire) et E (alimentaire, sans attestation)
  Object.assign(g.odoo.moves[3], { purchase_line_id: [70, 'L'], date: '2026-12-12 10:00:00' });
  Object.assign(g.odoo.moves[4], { purchase_line_id: [71, 'L'], date: '2026-12-12 10:00:00' });
  g.odoo.lignesAchat = [
    { id: 70, partner_id: [40, 'L'], order_id: [9, 'PO123'], product_qty: 1000, date_planned: '2026-12-10 08:00:00', move_ids: [4] },  // reçu 2 jours en retard
    { id: 71, partner_id: [43, 'C'], order_id: [9, 'PO123'], product_qty: 20000, date_planned: '2026-12-12 08:00:00', move_ids: [5] }, // à l'heure (contact)
    { id: 72, partner_id: [40, 'L'], order_id: [8, 'PO100'], product_qty: 500, date_planned: '2025-06-01 08:00:00', move_ids: [] }     // autre année : ignoré
  ];
  assert.ok(g.appel(ficheComplete(g, riadh, 'REC-20261219-101500-four')).ok);
  const k = g.props.ADMIN_KEY;
  const r = g.adminFournisseurs(k, true, 2026);
  assert.equal(r.annee, 2026);
  const l = r.fournisseurs.find((f) => f.id === 40), a = r.fournisseurs.find((f) => f.id === 41);
  assert.deepEqual([l.nRec, l.rec, l.nFiches, l.delai, l.delaiOdoo], [1, 100, 1, 95.2, 50], 'délais = 20 000 à l\'heure / 21 000 commandés, contact rattaché');
  assert.deepEqual([l.att, l.nAtt, l.tAtt, l.nonAlim, l.alimCert, l.alimSans], [50, 1, 2, 1, 0, 1], 'non alimentaire = conforme');
  assert.deepEqual([l.score, l.classe], [86.3, 'A']);
  assert.deepEqual([a.score, a.classe], [null, null], 'aucune donnée : pas noté');
  assert.deepEqual([r.kpi.v, r.kpi.recA, r.kpi.recT, r.kpi.a, r.kpi.sans], [100, 1, 1, 1, 1], 'KPI pondéré par les réceptions');
  // attestation ajoutée sur E : 100 %
  g.odoo.produits[104].x_studio_attestation_sanitaire = 'PDF';
  assert.equal(g.adminFournisseurs(k, true, 2026).fournisseurs.find((f) => f.id === 40).att, 100);
  // autre année : personne n'a livré
  assert.equal(g.adminFournisseurs(k, true, 2025).fournisseurs.length, 0);
  // détail : réception, commande, retard, articles
  const d = g.adminFournisseurDetail(k, 40, 2026);
  assert.equal(d.receptions.length, 1);
  assert.deepEqual([d.receptions[0].nom, d.receptions[0].commande, d.receptions[0].retard], ['RCP2612-03021', 'PO123', 2]);
  assert.deepEqual(d.articles.map((x) => x.etat).sort(), ['alimentaire certifié', 'non alimentaire']);
  const pdf = g.adminFournisseurPdf(k, 40, 2026);
  assert.match(pdf.nom, /^Bilan-fournisseur-2026-LARPLAST/);
  // Malus NC : 5 points par alerte de cause fournisseur, 20 au plus ; cause EJEM ignorée
  assert.equal(G.scoreAvecMalus_(86.3, 1), 81.3);
  assert.equal(G.scoreAvecMalus_(86.3, 9), 66.3, 'plafond 20 points');
  assert.equal(G.scoreAvecMalus_(10, 4), 0, 'jamais sous 0');
  assert.equal(G.scoreAvecMalus_(null, 3), null);
  g.odoo.causesAlerte = [{ id: 1, name: 'Erreur de conditionnement fournisseur' }, { id: 2, name: 'Défaut de fabrication' }];
  g.odoo.alertesQualite = [{ id: 1, name: 'QA00030', partner_id: [43, 'Contact LARPLAST'], reason_id: 2 }, { id: 2, name: 'QA00031', partner_id: [40, 'LARPLAST'], reason_id: 1 },
    { id: 3, name: 'QA00032', partner_id: [40, 'LARPLAST'], reason_id: 5 }];
  const rm = g.adminFournisseurs(k, true, 2026), lm = rm.fournisseurs.find((f) => f.id === 40);
  assert.deepEqual([lm.nNC, lm.malus, lm.scoreBase, lm.score], [2, 10, 98.8, 88.8], 'contact rattaché à la société, cause EJEM (5) ignorée');
  assert.match(g.adminFournisseurPdf(k, 40, 2026).nom, /LARPLAST/);
  g.odoo.pasAlertes = true;
  const rx = g.adminFournisseurs(k, true, 2026);
  assert.ok(rx.erreurs.some((e) => /malus NC non appliqué/.test(e)));
  assert.equal(rx.fournisseurs.find((f) => f.id === 40).score, 98.8);
  g.odoo.pasAlertes = false; g.odoo.alertesQualite = [];
  // Odoo refuse les commandes d'achat : critère délais retiré, message
  g.odoo.pasAchats = true;
  const r2 = g.adminFournisseurs(k, true, 2026);
  assert.ok(r2.erreurs.length);
  assert.equal(r2.fournisseurs.find((f) => f.id === 40).score, 100, 'sans délais : (100×50 + 100×25) ÷ 75');
});

test('délais fournisseurs : un reste recommandé compte une seule fois, à sa première date prévue', () => {
  const { g } = pret();
  const L = (id, qte, recu, aLHeure, cree, derniere, plus) => ({ id, partner_id: [40, 'L'], product_id: [101, 'P'], order_id: [id, 'PO' + id], product_qty: qte, recu, ouvert: 0, aLHeure, create_date: cree + ' 09:00:00.123456', derniere, ...plus });
  const calc = (...l) => { const r = g.resteUneFois_(l); return [r.reduce((s, x) => s + x.aLHeure, 0), r.reduce((s, x) => s + x.qteComptee, 0)]; };
  assert.deepEqual(calc(L(1, 100, 40, 40, '2026-10-01', '2026-10-10'), L(2, 60, 0, 0, '2026-10-11', ''), L(3, 60, 60, 60, '2026-10-20', '2026-10-25')), [40, 100],
    'reste de 60 recommandé deux fois : 100 commandés, 40 à l\'heure, le reste livré ensuite reste un retard');
  assert.deepEqual(calc(L(1, 100, 40, 40, '2026-10-01', '2026-10-10'), L(2, 90, 90, 90, '2026-10-10', '2026-10-15')), [70, 130], 'reste 60 + 30 nouveaux : seuls les 30 nouveaux s\'ajoutent');
  assert.deepEqual(calc(L(1, 100, 40, 40, '2026-10-01', '2026-10-10'), L(2, 90, 90, 90, '2026-10-05', '2026-10-15')), [130, 190], 'commandé avant la livraison incomplète : une vraie commande de plus');
  assert.deepEqual(calc(L(1, 100, 40, 40, '2026-10-01', '2026-10-10', { ouvert: 60 }), L(2, 60, 60, 60, '2026-10-12', '2026-10-15')), [100, 160], 'reste encore attendu : pas abandonné');
  assert.deepEqual(calc(L(1, 100, 40, 40, '2026-10-01', '2026-10-10'), L(2, 60, 60, 60, '2026-10-12', '2026-10-15', { product_id: [102, 'Q'] })), [100, 160], 'autre article');
  assert.deepEqual(calc(L(1, 100, 40, 40, '2026-10-01', '2026-10-10')), [40, 100], 'reste jamais recommandé : compté en retard');
  // dans l'évaluation : lignes et mouvements lus dans Odoo
  Object.assign(g.odoo.moves[3], { purchase_line_id: [70, 'L'], date: '2026-12-12 10:00:00' });
  const q = g.odoo.moves[3].quantity;
  g.odoo.lignesAchat = [{ id: 69, partner_id: [40, 'L'], product_id: [101, 'P'], order_id: [8, 'PO122'], product_qty: q, date_planned: '2026-12-01 08:00:00', create_date: '2026-11-20 08:00:00', move_ids: [] },
    { id: 70, partner_id: [40, 'L'], product_id: [101, 'P'], order_id: [9, 'PO123'], product_qty: q, date_planned: '2026-12-12 08:00:00', create_date: '2026-12-02 08:00:00', move_ids: [4] }];
  const f = g.evaluationFournisseurs_(2026, '2026-12-20T12:00:00Z').fournisseurs.find((x) => x.id === 40);
  assert.deepEqual([f.qOk, f.qTot, f.delai], [0, q, 0], 'livré après la première date : en retard, compté une fois');
});

test('KPI pour EJEM Qualité : route fermée sans clé, 4 indicateurs Achats de l\'année', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-27T12:00:00Z') });
  const { g, riadh } = pret();
  const appel = g.appel;
  assert.equal(appel({ action: 'kpi_qualite', cle: 'x' }).ok, false, 'pas de clé définie : fermé');
  g.props.QUALITE_KEY = 'cle-qualite';
  assert.equal(appel({ action: 'kpi_qualite', cle: 'mauvaise' }).erreur, 'Accès refusé');
  assert.equal(appel({ action: 'kpi_qualite' }).ok, false);
  Object.assign(g.odoo.moves[3], { purchase_line_id: [70, 'L'], date: '2026-12-12 10:00:00' });
  g.odoo.lignesAchat = [{ id: 70, partner_id: [40, 'L'], order_id: [9, 'PO123'], product_qty: 1000, date_planned: '2026-12-10 08:00:00', move_ids: [4] }];
  assert.ok(g.appel(ficheComplete(g, riadh, 'REC-20261219-101500-kpiq')).ok);
  g.odoo.alertesAnciennes = 3;
  const a = g.kpiAchats_(2026, '2026-12-20T12:00:00Z');
  assert.equal(a.annee, 2026);
  assert.deepEqual([a.conformite.v, a.conformite.n, a.conformite.t], [100, 1, 1], 'fiche à 100 % ≥ 70 %');
  assert.equal(a.classesA.t, 1);
  assert.equal(a.ponctualite.v, 0, 'reçu 2 jours après la date prévue');
  assert.equal(a.alertesAnciennes, 3);
  assert.ok(a.attestations.t >= a.attestations.n);
  const r = appel({ action: 'kpi_qualite', cle: 'cle-qualite', annee: 2026, forcer: true });
  assert.equal(r.ok, true); assert.equal(r.achats.annee, 2026);
  assert.deepEqual(r.log.logReceptions, r.achats.conformite, 'même calcul que les Achats'); assert.ok(r.com.comResolues);
  assert.ok(r.rh.prenoms.length && r.rh.prenoms.every((p) => !/\s/.test(p)), 'prénoms seulement'); assert.deepEqual([...r.rh.erreurs], []);
});

test('Attestations : en vente et en stock, sans le stock gardé à INSSPA ; la liste suit l\'indicateur', () => {
  const { g } = pret(), o = g.odoo, v = () => { const r = g.attestationsEnStock_(); return [r.n, r.t]; };
  [100, 101, 103, 105].forEach((id) => { o.produits[id].x_studio_article_alimentaire = true; });
  o.produits[100].x_studio_attestation_sanitaire = true; o.produits[102].x_studio_article_alimentaire = true; // 102 : aucun stock
  assert.deepEqual(v(), [1, 5]);
  o.produits[105].sale_ok = false; assert.deepEqual(v(), [1, 4], 'hors vente : pas compté');
  o.quants.find((q) => q.product_id[0] === 103).location_id = [31, 'INSSPA']; assert.deepEqual(v(), [1, 3], 'tout le stock à INSSPA : pas compté');
  o.quants.push({ id: 990, product_id: [101, 'B'], location_id: [31, 'INSSPA'], quantity: 5 }); assert.deepEqual(v(), [1, 3], 'une partie à INSSPA : compté');
  o.quants.push({ id: 991, product_id: [104, 'E'], location_id: [40, 'APP1'], quantity: 5 }); assert.deepEqual(v(), [1, 3], 'une partie à APP1 : compté');
  const e = o.quants.filter((q) => q.product_id[0] === 104), avant = e.map((q) => q.location_id); e.forEach((q) => { q.location_id = [40, 'APP1']; }); assert.deepEqual(v(), [1, 2], 'tout le stock à APP1 : pas compté');
  e.forEach((q, i) => { q.location_id = avant[i]; });
  assert.deepEqual([...g.articlesAttestation_()].map((x) => [x.ref, x.ok]), [['REF-A', true], ['REF-B', false], ['REF-E', false]]);
  o.quants.find((q) => q.product_id[0] === 100).location_id = [21, 'LAC']; assert.deepEqual(v(), [1, 3], 'stock au Lac seulement : compté, même si le compte du relais est rattaché au dépôt');
});

test('KPI Logistique : erreurs et réclamations sans double compte, nuisibles, photos du mois', () => {
  const { g } = pret(), log = (mois) => g.kpiLogistique_(2026, mois || '2026-12', { v: 80, n: 8, t: 10 }, '2026-12-20T12:00:00Z'), d = '2026-12-05 09:00:00';
  g.odoo.blAnnee = 400;
  g.odoo.alertesLog = [
    { id: 1, create_date: d, x_studio_origine_de_la_nc: 'Préparation', reason_id: [5, 'Erreur EJEM (stockage, préparation, livraison)'], x_studio_ticket_assistance: [10, 'T'] },
    { id: 2, create_date: d, x_studio_origine_de_la_nc: 'Réclamation client', reason_id: [1, 'Erreur de conditionnement fournisseur'], x_studio_ticket_assistance: [11, 'T'] },
    { id: 3, create_date: d, x_studio_origine_de_la_nc: 'Chargement', reason_id: false, x_studio_ticket_assistance: false },
    { id: 4, create_date: '2025-12-05 09:00:00', x_studio_origine_de_la_nc: 'Préparation', reason_id: false, x_studio_ticket_assistance: false }];
  g.odoo.tickets = [{ id: 10, create_date: d, tags: ['Mauvais article'] }, { id: 11, create_date: d, tags: ['Quantité manquante'] },
    { id: 12, create_date: d, tags: ['Quantité manquante', 'Mauvais article'] }, { id: 13, create_date: d, tags: ['Abîmé au transport'] }, { id: 14, create_date: d, tags: ['Autre'] }];
  let r = log();
  assert.deepEqual([r.logErreurs.v, r.logErreurs.n, r.logErreurs.t], [0.5, 2, 400], 'alerte 1 + ticket 12 ; 10 déjà compté, 11 = fournisseur');
  assert.deepEqual([r.logReclamations.v, r.logReclamations.n], [0.5, 2], 'alerte 3 + ticket 13');
  assert.equal(r.logNuisibles.v, null, 'aucun passage : à mesurer');
  assert.deepEqual([r.logBph.v, r.logBph.t, r.logHygiene.v], [0, 23, null], 'aucune photo');
  const p = (date, constat) => ({ id: date, type: 'nuisibles', date: date + 'T12:00:00.000Z', constat });
  ['2026-10-01', '2026-11-01', '2025-11-01'].forEach((x) => g.ajouter_('HaccpPassages', p(x, 'oui'))); g.ajouter_('HaccpPassages', p('2026-12-01', 'non')); g.ajouter_('HaccpPassages', p('2026-09-01', ''));
  assert.deepEqual([log().logNuisibles.v, log().logNuisibles.t], [2, 3], 'année civile, passage sans réponse ignoré');
  g.odoo.pasAlertes = true; r = log();
  assert.equal(r.logErreurs.v, null, 'illisible = à mesurer, jamais 0'); assert.match(r.erreurs[0], /Accès refusé/);
});

test('KPI Logistique : écarts de stock sans explication, en valeur et en nombre', () => {
  const { g } = pret(), P = '2027-03-20T12:00:00Z', k = (an) => { const r = g.kpiLogistique_(an || 2027, '2027-03', { v: 1, n: 1, t: 1 }, P); return [r.logEcartValeur.v, r.logEcartNombre.v, r.erreurs.join()]; };
  const inv = (id, fin, recap) => g.ajouter_('Inventaires', { id, emplacement_id: 5, emplacement: 'SS1', mode: 'reel', statut: 'termine', debut: fin, fin, recap: JSON.stringify(recap) });
  const cc = (id, pid, statut, date, ecart) => g.ajouter_('ComptagesCibles', { id, site: 'depot', loc: 19, pid, ref: 'R' + pid, lieu: 'SS3', date1: date, date, q1: 1, q: 1, odoo_q: 0, ecart, statut, mode: 'reel' });
  const stock = {}; g.odoo.quants.forEach((q) => { stock[q.product_id[0]] = (stock[q.product_id[0]] || 0) + q.quantity; });
  const total = Object.values(stock).reduce((a, b) => a + b, 0); Object.values(g.odoo.produits).forEach((p) => { p.standard_price = 2; });
  const part = (u) => Math.round(u / total * 100000) / 1000;
  inv('D', '2026-12-28T10:00:00Z', { ecarts: [{ pid: 100, ref: 'A', compteU: 1, odooU: 9 }] });
  assert.deepEqual(k(), [null, null, ''], 'aucun comptage fini en 2027 : à mesurer'); assert.equal(g.preuves_(2027, '2027-03', P).ecarts, null);
  inv('J', '2027-01-12T10:00:00Z', { ecarts: [], manquants: [], hors: [] }); assert.deepEqual(k(), [0, 0, ''], 'tout est juste : 0');
  inv('F', '2027-02-12T10:00:00Z', { ecarts: [{ pid: 100, ref: 'A', compteU: 10, odooU: 20 }], manquants: [{ pid: 101, ref: 'B', compteU: 0, odooU: 5 }] });
  cc('M', 100, 'ecart', '2027-02-20T10:00:00Z', 3); cc('N', 100, 'ecart', '2027-03-10T10:00:00Z', 4);
  assert.deepEqual(k(), [part(10 + 5 + 3 + 4), 3, ''], 'manquants et surplus additionnés ; article 100 en février (2 endroits) et en mars : 2 ; article 101 : 1');
  g.ajouter_('EcartsCauses', { cle: 'F:101', ref: 'B', cause: 'comptage', texte: 'lot oublié' }); g.ajouter_('EcartsCauses', { cle: 'CC:N', ref: 'A', cause: 'perte' });
  assert.deepEqual(k(), [part(17), 2, ''], 'cause écrite : pas compté ; perte : compté');
  const e = g.preuves_(2027, '2027-03', P).ecarts; assert.equal(e.length, 4); assert.equal(e.filter((x) => x.compte).length, 3); assert.match(e.find((x) => x.ref === 'B').cause, /erreur de comptage : lot oublié/); assert.equal(e.find((x) => x.ref === 'B').valeur, 10);
  assert.deepEqual(k(2026).slice(0, 2), [null, null], 'mesuré à partir de 2027');
  Object.values(g.odoo.produits).forEach((p) => { delete p.standard_price; }); assert.deepEqual(k().slice(0, 2), [null, null]); assert.match(k()[2], /coût des articles illisible/);
});

test('KPI Commercial : date annoncée notée une seule fois, une seule livraison, réclamations de plus de 30 jours', () => {
  const { g } = pret(), com = () => g.kpiCommercial_(2026, '2026-12-20T12:00:00Z');
  const bl = (id, sale, cree, prevu, livre, plus) => ({ id, name: 'BL' + id, sale_id: [sale, 'CO' + sale], create_date: cree + '.123456', scheduled_date: prevu, date_done: livre, state: livre ? 'done' : 'assigned', backorder_id: false, ...plus });
  g.odoo.tickets = []; g.odoo.blCommandes = [bl(20, 20, '2026-11-20 09:00:00', '2026-11-30 09:00:00', '2026-12-02 09:00:00')];
  assert.equal(com().comConformes.v, null, 'aucune date notée : à mesurer');
  g.odoo.blCommandes.push(
    bl(1, 1, '2026-12-01 09:00:00', '2026-12-01 09:00:00', '2026-12-01 15:00:00'),  // livré le jour même
    bl(2, 2, '2026-12-01 09:00:00', '2026-12-08 09:00:00', '2026-12-08 12:00:00'),  // Sousse : annoncé le 8, livré le 8
    bl(3, 3, '2026-12-01 09:00:00', '2026-12-02 09:00:00', '2026-12-05 12:00:00'),  // annoncé le 2, repoussé au 5
    bl(4, 4, '2026-12-01 09:00:00', '2026-11-16 09:00:00', '2026-12-02 12:00:00'),  // date avant la création : jour de création, en retard
    bl(6, 6, '2026-12-01 09:00:00', '2026-12-01 09:00:00', '2026-12-01 12:00:00'),
    bl(7, 6, '2026-12-01 12:00:00', '2026-12-01 12:00:00', '2026-12-01 13:00:00', { backorder_id: [6, 'BL6'] }), // deux livraisons
    bl(8, 7, '2026-12-01 09:00:00', '2026-12-01 09:00:00', '2026-12-01 12:00:00'),
    bl(9, 7, '2026-12-01 12:00:00', '2026-12-09 09:00:00', false, { backorder_id: [8, 'BL8'] }));                 // reliquat pas livré
  assert.equal(g.noterDates_('2026-12-01T16:30:00Z'), 8, 'premier passage : les BL du jour seulement');
  g.odoo.blCommandes.find((b) => b.id === 3).scheduled_date = '2026-12-05 09:00:00';
  g.odoo.blCommandes.push(bl(10, 8, '2026-12-01 23:30:00', '2026-12-02 09:00:00', '2026-12-02 08:00:00'));         // 0 h 30 à Tunis le 2
  assert.equal(g.noterDates_('2026-12-02T06:00:00Z'), 1, 'un BL déjà noté garde sa première date');
  assert.deepEqual([...g.lire_('DatesBL').map((x) => x.bl + ' ' + x.annonce)], ['1 2026-12-01', '2 2026-12-08', '3 2026-12-02', '4 2026-12-01', '6 2026-12-01', '7 2026-12-01', '8 2026-12-01', '9 2026-12-09', '10 2026-12-02']);
  let r = com(); assert.deepEqual([r.comConformes.n, r.comConformes.t], [3, 7], '1, 2 et 8 ; commande d\'avant le premier BL noté hors calcul');
  g.odoo.tickets = [{ id: 1, create_date: '2026-12-02 09:00:00', close_date: '2026-12-03 09:00:00', tags: [] }, { id: 2, create_date: '2026-11-25 09:00:00', close_date: '2026-11-26 09:00:00', tags: [] }, { id: 5, create_date: '2026-12-15 09:00:00', close_date: false, tags: [] },
    { id: 3, create_date: '2025-11-02 09:00:00', close_date: false, tags: [] }, { id: 4, create_date: '2025-11-02 09:00:00', close_date: '2025-11-03 09:00:00', tags: [] }];
  g.odoo.notes = [{ rating: 5, consumed: true, create_date: '2026-12-03 09:00:00' }, { rating: 4, consumed: true, create_date: '2026-12-04 09:00:00' }, { rating: 0, consumed: false, create_date: '2026-12-05 09:00:00' }];
  r = com();
  assert.equal(r.comConformes.n, 1, 'moins les 2 réclamations depuis le premier BL noté');
  assert.deepEqual([r.comResolues.n, r.comResolues.t], [2, 3], 'ticket de 5 jours hors calcul, vieux ticket ouvert de 2025 compté');
  assert.equal(r.comSatisfaction.v, null); assert.equal(r.comSatisfaction.note, 'Pour information : 2 notes après réclamation sur 3 envois, moyenne 4,5/5.');
  assert.deepEqual([...r.erreurs], []);
  g.odoo.pasTickets = true; r = com();
  assert.deepEqual([r.comConformes.v, r.comResolues.v], [null, null], 'illisible = à mesurer'); assert.match(r.erreurs[0], /Accès refusé/);
});

test('Preuves pour EJEM Qualité : route fermée sans clé, mêmes nombres que les indicateurs, gardées 30 min', () => {
  const { g, riadh } = pret(), appel = g.appel, d = '2026-12-05 09:00:00', q = (x) => appel({ action: 'preuves_qualite', cle: 'cle-qualite', annee: 2026, mois: '2026-12', ...x });
  assert.equal(q().ok, false, 'pas de clé définie : fermé');
  g.props.QUALITE_KEY = 'cle-qualite'; assert.equal(q({ cle: 'mauvaise' }).erreur, 'Accès refusé'); assert.equal(appel({ action: 'attestation_qualite', id: 101, cle: 'mauvaise' }).erreur, 'Accès refusé');
  assert.ok(appel(ficheComplete(g, riadh, 'REC-20261219-101500-preu')).ok);
  g.odoo.blAnnee = 400;
  g.odoo.alertesLog = [{ id: 1, name: 'QA00001', title: 'Mauvais article', create_date: d, stage_id: [2, 'Déclarée'], x_studio_origine_de_la_nc: 'Préparation', reason_id: false, x_studio_ticket_assistance: [10, 'T'] }];
  g.odoo.tickets = [{ id: 10, name: 'A', create_date: d, close_date: false, tags: ['Mauvais article'] }, { id: 12, name: 'B', create_date: d, close_date: '2026-12-06 09:00:00', tags: ['Quantité manquante'] }];
  const p = g.preuves_(2026, '2026-12', '2026-12-20T12:00:00Z');
  assert.deepEqual([...p.erreurs], [], 'aucune lecture en erreur');
  const a = g.kpiAchats_(2026, '2026-12-20T12:00:00Z'), l = g.kpiLogistique_(2026, '2026-12', a.conformite, '2026-12-20T12:00:00Z');
  assert.deepEqual([p.fiches.filter((x) => x.ok).length, p.fiches.length], [a.conformite.n, a.conformite.t]);
  assert.deepEqual([p.articles.filter((x) => x.ok).length, p.articles.length], [a.attestations.n, a.attestations.t]);
  assert.deepEqual([p.points.filter((x) => x.ok).length, p.points.length], [l.logBph.n, l.logBph.t]);
  assert.equal(p.cas.err.filter((x) => x.compte).length, l.logErreurs.n); assert.equal(p.cas.err.find((x) => x.type === 'ticket' && x.id === 10).compte, false, 'déjà compté par son alerte');
  assert.equal(p.alertes[0].etape, 'Déclarée'); assert.equal(p.tickets.length, 2); assert.equal(p.commandes, null, 'aucune date notée');
  assert.equal(JSON.stringify(p).includes('undefined'), false);
  const ouv = g.ouvertes_(); assert.deepEqual([ouv.alertes.length, ouv.tickets.map((x) => x.id).join()], [1, '10'], 'seulement ce qui est encore ouvert'); assert.equal(ouv.tickets[0].urgent, false);
  g.odoo.pasAlertes = true; assert.equal(g.ouvertes_().alertes, null, 'illisible : null, jamais une liste vide'); g.odoo.pasAlertes = false;
  const un = q({ forcer: true }); assert.equal(un.ok, true); g.odoo.alertesLog = []; assert.equal(q().alertes.length, 1, 'gardées'); assert.equal(q({ forcer: true }).alertes.length, 0);
  g.odoo.pasTickets = true; const e = q({ forcer: true }); assert.equal(e.tickets, null, 'illisible : null, jamais une liste vide'); assert.match(e.erreurs.join(), /Réclamations clients/);
  const id = Number(Object.keys(g.odoo.produits)[0]); Object.assign(g.odoo.produits[id], { x_studio_article_alimentaire: true, x_studio_attestation_sanitaire: 'JVBERi0=', default_code: 'REF/1' });
  const att = appel({ action: 'attestation_qualite', cle: 'cle-qualite', id }); assert.deepEqual([att.nom, att.base64], ['Attestation_REF-1.pdf', 'JVBERi0=']);
  g.odoo.produits[id].x_studio_article_alimentaire = false; assert.equal(appel({ action: 'attestation_qualite', cle: 'cle-qualite', id }).ok, false, 'article non alimentaire : rien');
});

test('photos : toutes les miniatures d’un écran en une seule lecture Odoo', () => {
  const { g, riadh } = pret();
  const ids = Object.keys(g.odoo.produits).map(Number).slice(0, 3);
  g.odoo.produits[ids[0]].image_128 = 'AAAA';
  const avant = g.odoo.appels ? g.odoo.appels.length : null;
  const r = g.appel({ action: 'photos', jeton: riadh, pids: [ids[0], ids[1], String(ids[2]), ids[0], 'x', -4, 999999] });
  assert.equal(r.ok, true);
  assert.equal(r.imgs[ids[0]], 'AAAA');
  assert.equal(r.imgs[ids[1]], '');
  assert.equal(r.imgs[999999], '', 'article inconnu : vide, sans erreur');
  assert.deepEqual(Object.keys(r.imgs).map(Number).sort((a, b) => a - b), [...ids, 999999].sort((a, b) => a - b));
  if (avant !== null) assert.equal(g.odoo.appels.length - avant, 1, 'une seule lecture Odoo');
  assert.deepEqual(g.appel({ action: 'photos', jeton: riadh, pids: [] }).imgs, {});
  assert.equal(g.appel({ action: 'photos', jeton: 'faux', pids: ids }).erreur, 'SESSION');
});
