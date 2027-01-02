const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const google = require('./google-simule');
const plain = (x) => JSON.parse(JSON.stringify(x));

/** Stock du Lac : E = 420 (ligne 950), F = 100 (951), D = 50 (952) ; INSSPA : A = 10 (953). */
function monter(mode) {
  const g = google(); g.installer();
  g.odoo.quants.push(
    { id: 950, product_id: [104, 'E'], location_id: [21, 'LAC'], quantity: 420 }, { id: 951, product_id: [105, 'F'], location_id: [21, 'LAC'], quantity: 100 },
    { id: 952, product_id: [103, 'D'], location_id: [21, 'LAC'], quantity: 50 }, { id: 953, product_id: [100, 'A'], location_id: [31, 'INSSPA'], quantity: 10 });
  g.odoo.produits[104].standard_price = 2; g.odoo.produits[103].standard_price = 3;
  g.importerLac_();
  if (mode) g.setReglage_('lac_mode', mode);
  g.tel = g.cleTel_();
  g.entrer = (id, pin) => { const r = g.appel({ action: 'connexion_visage', tel: g.tel, id, pin }); assert.ok(r.ok, r.erreur); return (action, q) => g.appel({ action, jeton: r.jeton, ...q }); };
  return g;
}
const ZONES = ['AG', 'BG', 'BD', 'CG', 'CD'];
/** Compte une zone, recompte les écarts avec les mêmes quantités, termine. */
function compter(lac, zone, qtes, rec) {
  const o = lac('lac_ouvrir', { zone }); assert.ok(o.ok, o.erreur);
  const comptes = {}; Object.keys(qtes).forEach((p) => { comptes[p] = { q: qtes[p] }; });
  const f = lac('lac_finir', { id: o.comptage.id, comptes }); assert.ok(f.ok, f.erreur);
  if (f.fini) return f;
  const recomptes = {}; f.comptage.aRecompter.forEach((p) => { recomptes[p] = { q: rec && rec[p] !== undefined ? rec[p] : qtes[p] }; });
  const e = lac('lac_envoyer', { id: o.comptage.id, recomptes }); assert.ok(e.ok, e.erreur);
  return { ...e, recomptes: f.comptage.aRecompter };
}

test('visages : rien sans la clé du téléphone, prénoms avec', () => {
  const g = monter();
  assert.equal(g.appel({ action: 'visages', tel: 'x' }).erreur, 'TELEPHONE');
  assert.equal(g.appel({ action: 'connexion_visage', tel: '', id: 'M2', pin: '33333333' }).erreur, 'TELEPHONE');
  const l = g.appel({ action: 'visages', tel: g.tel }).gens;
  assert.deepEqual(l.map((x) => x.nom), ['Houda', 'Louay', 'Mariem', 'Riadh'], 'Ahmed et Fares, sans code : pas affichés');
  assert.deepEqual(l.map((x) => x.site), ['lac', 'depot', 'lac', 'depot']);
  assert.ok(l[0].photo);
  assert.ok(!JSON.stringify(l).includes('33333333') && !('pin_hash' in l[0]));
});

test('blocage par personne : 5 erreurs de Houda ne bloquent pas Mariem ni le dépôt', () => {
  const g = monter();
  for (let i = 0; i < 5; i++) g.appel({ action: 'connexion_visage', tel: g.tel, id: 'M2', pin: '00000000' });
  assert.match(g.appel({ action: 'connexion_visage', tel: g.tel, id: 'M2', pin: '33333333' }).erreur, /Trop d'essais/);
  assert.equal(g.appel({ action: 'connexion_visage', tel: g.tel, id: 'M4', pin: '44444444' }).site, 'lac');
  const d = g.appel({ action: 'connexion_visage', tel: g.tel, id: 'M3', pin: '11111111' });
  assert.ok(d.ok && d.emplacements.length && d.tel === g.tel);
  assert.match(g.appel({ action: 'connexion_visage', tel: g.tel, id: 'M15', pin: '11111111' }).erreur, /pas encore enregistré/);
});

test('séparation : le Lac ne voit pas le dépôt, le dépôt ne voit pas le Lac ; e-mail + code marche toujours', () => {
  const g = monter(), lac = g.entrer('M2', '33333333');
  const a = lac('accueil');
  assert.equal(a.emplacements, undefined); assert.equal(a.zones.length, 6); assert.equal(a.zones[0].nom, 'Zone A'); assert.equal(a.zones[5].nom, 'INSSPA');
  ['demarrer', 'bl_chercher', 'haccp_accueil', 'rec_debut'].forEach((x) => assert.match(lac(x, {}).erreur, /réservée au dépôt/));
  const r = g.connecter('depot.ejem@gmail.com', '11111111');
  assert.ok(r.ok && r.tel);
  assert.match(g.appel({ action: 'lac_ouvrir', jeton: r.jeton, zone: 'AG' }).erreur, /inconnue/);
  assert.equal(g.actifsPush_().length, 3);
  assert.equal(lac('verifier', { code: 'Carton de 200 F' }).scan.u, 200);
});

test('importer le Lac deux fois : pas de doublon, le code ajouté plus tard dans Odoo est pris', () => {
  const g = monter();
  assert.equal(g.importerLac_(), 0);
  g.odoo.employesLac[2].identification_id = '55555555';
  assert.equal(g.importerLac_(), 1);
  g.entrer('M15', '55555555');
  assert.equal(g.lire_('Magasiniers').length, 6);
});

test('deux accès pour une personne : un seul visage, le code ouvre le dépôt ou le Lac', () => {
  const g = google(); g.installer();
  g.ajouter_('Magasiniers', { id: 'M15', employe_id: 15, nom: 'Fares Maazoun', email: 'x@y.tn', sel: 's', pin_hash: g.hash_('s', '12345678'), actif: 'oui', role: 'qualite' });
  g.importerLac_(); g.importerLac_();
  const f = g.lire_('Magasiniers').filter((m) => Number(m.employe_id) === 15);
  assert.deepEqual(f.map((m) => [m.id, m.site || 'depot']), [['M15', 'depot'], ['L15', 'lac']]);
  const cle = g.PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  g.adminMagasinier(cle, { id: 'L15', nom: f[1].nom, email: '', site: 'lac', pin: '1234567' });
  const tel = g.cleTel_(), co = (id, pin) => g.appel({ action: 'connexion_visage', tel, id, pin });
  const v = g.appel({ action: 'visages', tel }).gens.filter((x) => x.nom.startsWith('Fares')); assert.deepEqual(v.map((x) => x.site), ['deux']);
  assert.equal(co(v[0].id, '1234567').site, 'lac'); assert.ok(co(v[0].id, '12345678').emplacements);
  assert.throws(() => g.adminMagasinier(cle, { id: 'L15', nom: f[1].nom, email: '', site: 'lac', pin: '12345678' }), /autre accès/);
  for (let i = 0; i < 5; i++) co(i % 2 ? 'M15' : 'L15', '9999');
  assert.match(co('L15', '1234567').erreur, /Trop d'essais/, 'blocage commun aux deux accès');
});

test('articles et codes : contenu de chaque code, code de l\'article = 1', () => {
  const g = monter(), r = g.entrer('M2', '33333333')('lac_ref');
  assert.deepEqual(plain(r.codes['Carton de 200 F']), [105, 200]);
  assert.deepEqual(plain(r.codes['6191234567890']), [100, 1]);
  assert.equal(r.produits[104][0], 'REF-E');
});

test('zone sans écart : terminée tout de suite, essai = rien dans Odoo, PDF et mail à emballages@ seulement', () => {
  const g = monter(), lac = g.entrer('M2', '33333333');
  const r = compter(lac, 'AG', { 104: 420, 105: 100 });
  assert.equal(r.recomptes, undefined);
  assert.equal(g.odoo.ecritures.length, 0);
  assert.equal(g.mails.length, 1); assert.equal(g.mails[0].to, 'emballages@ejem.tn'); assert.match(g.mails[0].subject, /^\[ESSAI\] Magasin Lac – Zone A –/);
  const c = g.lire_('LacComptages')[0], html = String(g.fichiers[c.pdf_id].bytes);
  assert.match(html, /FOR-LOG-10/); assert.match(html, /Magasin Lac – Zone A</);
});

test('écart : recompté sans montrer la quantité, puis envoyé en réel avec « Assigné à »', () => {
  const g = monter('reel'), lac = g.entrer('M2', '33333333');
  const o = lac('lac_ouvrir', { zone: 'AG' });
  const f = lac('lac_finir', { id: o.comptage.id, comptes: { 104: { q: 400, n: '2 abîmés' }, 105: { q: 100 }, 101: { q: 0 } } });
  assert.deepEqual(f.comptage.aRecompter, [104]);
  assert.ok(!JSON.stringify(f).includes('420'), 'le stock Odoo n\'est jamais envoyé au téléphone');
  assert.equal(g.odoo.ecritures.length, 0);
  assert.match(lac('lac_envoyer', { id: o.comptage.id, recomptes: {} }).erreur, /Encore 1 article à recompter/);
  const e = lac('lac_envoyer', { id: o.comptage.id, recomptes: { 104: { q: 410 } } });
  assert.equal(e.odoo, 'envoye');
  assert.equal(g.odoo.comptes[950].inventory_quantity, 410); assert.equal(g.odoo.comptes[951].inventory_quantity, 100);
  assert.equal(g.odoo.comptes[950].user_id, 6);
  assert.ok(g.odoo.ecritures.every((x) => x.model === 'stock.quant'));
  assert.equal(g.odoo.comptes[952], undefined, 'article non compté : pas touché');
  // Deuxième envoi (réseau coupé) : rien n'est refait.
  const n = g.odoo.ecritures.length;
  assert.ok(lac('lac_envoyer', { id: o.comptage.id, recomptes: { 104: { q: 1 } } }).fini);
  assert.equal(g.odoo.ecritures.length, n); assert.equal(g.mails.length, 1);
  const recap = JSON.parse(g.lire_('LacComptages')[0].recap);
  assert.equal(recap.moins, -20); assert.deepEqual(recap.notes, [['REF-E', '2 abîmés']]);
});

test('article dans deux zones : les quantités s\'additionnent', () => {
  const g = monter('reel'), lac = g.entrer('M2', '33333333');
  compter(lac, 'AG', { 104: 300 });
  assert.equal(g.odoo.comptes[950].inventory_quantity, 300);
  g.odoo.quants.find((q) => q.id === 950).quantity = 300;     // Fares a cliqué « Appliquer »
  compter(lac, 'CD', { 104: 120 });
  assert.equal(g.odoo.comptes[950].inventory_quantity, 420);
});

test('INSSPA : écrit sur l\'emplacement 31, jamais mélangé avec le magasin', () => {
  const g = monter('reel'), lac = g.entrer('M2', '33333333');
  compter(lac, 'AG', { 100: 7 });
  assert.deepEqual([g.odoo.crees[0].location_id[0], g.odoo.crees[0].inventory_quantity], [21, 7]);
  compter(lac, 'INSSPA', { 100: 10 });
  assert.equal(g.odoo.comptes[953].inventory_quantity, 10);
});

test('total entre deux dates : les ventes et les arrivées sont prises en compte', () => {
  const g = monter(), t = (parts, mv, o) => g.lacTotal_(parts, mv, o);
  assert.equal(t([{ q: 100, t: 10 }], [], 90), 100);
  assert.equal(t([{ q: 100, t: 10 }, { q: 150, t: 1 }], [], 100), 250);
  const vente = [{ t: 5, q: 40, sens: -1 }];
  assert.equal(t([{ q: 100, t: 10 }, { q: 150, t: 1 }], vente, 210), 210);
  assert.equal(t([{ q: 100, t: 10 }, { q: 150, t: 1 }], vente, 60), 210);
  assert.equal(t([{ q: 100, t: 10 }, { q: 150, t: 1 }], vente, 300), 250);
  assert.equal(t([{ q: 100, t: 10 }], vente, 100), 100, 'vente avant le comptage : sans effet');
  assert.equal(t([{ q: 100, t: 1 }], [{ t: 5, q: 30, sens: 1 }], 130), 130);
  assert.equal(t([{ q: 100, t: 10 }, { q: 100, t: 1, v: true }], [], 100), 100, 'article changé de zone depuis le tour précédent');
  assert.equal(t([{ q: 90, t: 10 }, { q: 150, t: 1, v: true }], [], 250), 240);
});

test('zone prise : occupée pour les autres, reprise après 15 minutes, l\'ancien téléphone est prévenu', () => {
  const g = monter(), h = g.entrer('M2', '33333333'), m = g.entrer('M4', '44444444');
  const o = h('lac_ouvrir', { zone: 'BG' });
  h('lac_sauver', { id: o.comptage.id, comptes: { 104: { q: 5 } }, signaux: [{ code: 'XX1', pid: 104, ref: 'REF-E' }] });
  h('lac_sauver', { id: o.comptage.id, comptes: { 104: { q: 5 } }, signaux: [{ code: 'XX1', pid: 104, ref: 'REF-E' }] });
  assert.equal(g.lire_('LacSignaux').length, 1);
  assert.equal(m('accueil').zones[1].etat, 'occupee');
  assert.match(m('lac_ouvrir', { zone: 'BG' }).erreur, /Houda compte cette zone/);
  g.majLigne_('LacComptages', 'id', o.comptage.id, { maj: new Date(Date.now() - 16 * 60000).toISOString() });
  const r = m('lac_ouvrir', { zone: 'BG' });
  assert.equal(r.comptage.id, o.comptage.id); assert.equal(r.comptage.comptes[104].q, 5);
  assert.match(h('lac_sauver', { id: o.comptage.id, comptes: {} }).erreur, /^REPRISE:Mariem/);
});

test('introuvables après les 5 zones : confirmer 0 un par un, ou trouvé ; puis un nouveau tour', () => {
  const g = monter('reel'), lac = g.entrer('M2', '33333333');
  ZONES.slice(0, 4).forEach((z) => compter(lac, z, { 102: 1 }));
  assert.equal(lac('accueil').introuvables.ouvert, false);
  assert.equal(lac('lac_introuvables').liste.length, 0);
  const f = compter(lac, 'CD', { 104: 420 });
  assert.equal(f.introuvables, 2);
  const l = lac('lac_introuvables').liste;
  assert.deepEqual(l.map((x) => x.pid), [103, 105]); assert.equal(l[0].q, undefined);
  assert.deepEqual(lac('lac_introuvable', { pid: 103 }).restants, [105]);
  assert.equal(g.odoo.comptes[952].inventory_quantity, 0);
  assert.match(lac('lac_introuvable', { pid: 105, zone: 'BG', q: 0 }).erreur, /quantité/);
  const ex = g.odoo.execute; g.odoo.execute = (m, me, a, k) => { if (me === 'write') throw new Error('panne'); return ex(m, me, a, k); };
  assert.match(lac('lac_introuvable', { pid: 105, zone: 'BG', q: 80 }).erreur, /rien n'est confirmé/);
  g.odoo.execute = ex; assert.deepEqual(lac('lac_introuvables').liste.map((x) => x.pid), [105], 'toujours à traiter après une panne');
  assert.deepEqual(lac('lac_introuvable', { pid: 105, zone: 'BG', q: 80 }).restants, []);
  assert.equal(g.odoo.comptes[951].inventory_quantity, 80);
  assert.equal(lac('accueil').introuvables.ouvert, false);
  lac('lac_ouvrir', { zone: 'AG' });
  assert.equal(g.lire_('LacComptages').pop().tour, '2');
  assert.deepEqual(lac('lac_ouvrir', { zone: 'BG' }).derniers.sort(), [102, 105]);
});

test('recompté à 0 : aucun 0 envoyé, l\'article passera par les introuvables', () => {
  const g = monter('reel'), lac = g.entrer('M2', '33333333');
  compter(lac, 'AG', { 104: 420, 105: 90 }, { 105: 0 });
  assert.equal(g.odoo.comptes[951], undefined);
  ZONES.slice(1).forEach((z) => compter(lac, z, { 102: 1 }));
  assert.deepEqual(lac('lac_introuvables').liste.map((x) => x.pid), [103, 105]);
});

test('essai puis réel : les comptages d\'essai ne comptent pas en réel', () => {
  const g = monter(), lac = g.entrer('M2', '33333333');
  compter(lac, 'AG', { 104: 300 });
  g.setReglage_('lac_mode', 'reel');
  compter(lac, 'BG', { 104: 120 });
  assert.equal(g.odoo.comptes[950].inventory_quantity, 120);
  assert.equal(lac('accueil').zones[0].dernier, '');
});

test('panne Odoo à l\'envoi : gardé, puis renvoyé depuis l\'admin', () => {
  const g = monter('reel'), lac = g.entrer('M2', '33333333'), cle = g.props.ADMIN_KEY, ex = g.odoo.execute;
  g.odoo.execute = (m, me, a, k) => { if (me === 'write') throw new Error('panne'); return ex(m, me, a, k); };
  assert.equal(compter(lac, 'AG', { 104: 420 }).odoo, 'erreur');
  g.odoo.execute = ex;
  const a = g.adminLac(cle);
  assert.equal(a.inventaires[0].odoo, 'erreur');
  const b = g.adminLacAction(cle, 'renvoyer', a.inventaires[0].id);
  assert.equal(b.inventaires[0].odoo, 'envoye'); assert.equal(g.odoo.comptes[950].inventory_quantity, 420);
  assert.throws(() => g.adminLacAction(cle, 'renvoyer', a.inventaires[0].id), /Rien à renvoyer/);
});

test('admin : indicateurs, à regarder, zones modifiables, lien des téléphones, mode séparé du dépôt', () => {
  const g = monter(), lac = g.entrer('M2', '33333333'), cle = g.props.ADMIN_KEY;
  compter(lac, 'AG', { 104: 410, 105: 100 });
  const o = lac('lac_ouvrir', { zone: 'BG' });
  lac('lac_sauver', { id: o.comptage.id, comptes: { 104: { q: 1 } }, signaux: [{ code: 'ZZ9', pid: 104, ref: 'REF-E' }] });
  let a = g.adminLac(cle);
  assert.deepEqual(plain(a.mois[0].zones['Zone A']), { n: 2, ok: 1, plus: 0, moins: -20 });
  assert.equal(a.regarder[0].texte, 'Code inconnu : ZZ9');
  a = g.adminLacAction(cle, 'code', a.regarder[0].id); assert.equal(a.regarder.length, 0);
  const z = a.zones.filter((x) => !x.fixe).map((x) => ({ k: x.k, nom: x.nom }));
  assert.throws(() => g.adminLacReglages(cle, { zones: z.filter((x) => x.k !== 'BG') }), /comptage en cours/);
  z[0].nom = 'Entrée'; z.push({ k: '', nom: 'Mezzanine' });
  a = g.adminLacReglages(cle, { zones: z, mode: 'reel' });
  assert.equal(a.zones.length, 7); assert.equal(a.zones[0].k, 'AG'); assert.equal(a.zones[6].nom, 'INSSPA');
  assert.ok(g.essai_(), 'le mode du dépôt ne change pas'); assert.equal(g.lacMode_(), 'reel');
  g.adminLacAction(cle, 'lien');
  assert.equal(g.appel({ action: 'visages', tel: g.tel }).erreur, 'TELEPHONE');
  assert.throws(() => g.adminLac('faux'), /invalide/);
});

/** Produits de 200 à 219 en stock au Lac (10 unités, 2 TND) avec E, F, D : 23 articles ; 200 et 201 sortent souvent. */
function monterTour(mode, date) {
  const g = monter(mode); g.HACCP_HORLOGE = date;
  for (let i = 0; i < 20; i++) { g.odoo.produits[200 + i] = { default_code: 'T' + i, name: 'Produit ' + i, standard_price: 2 }; g.odoo.quants.push({ id: 1200 + i, product_id: [200 + i, 'T'], location_id: [21, 'LAC'], quantity: 10 }); }
  g.odoo.sortiesLac = { 200: 30, 201: 12, 202: 11 };
  return g;
}
const T1 = '2027-01-04T09:00:00.000Z', FEV = '2027-02-03T09:00:00.000Z', MARS = '2027-03-02T09:00:00.000Z';
/** Lignes de liste déjà comptées (q contre 10 dans Odoo). */
const poser = (g, cle, pids, x) => g.majLot_('LacTournant', 'cle', pids.map((pid) => ({ cle: cle + ':' + g.lacMode_() + ':' + pid, periode: cle, mode: g.lacMode_(), pid, classe: 'autre', ...x })));
const FAIT = { q: 10, odoo_q: 10, par: 'M2', date: '2027-01-20T10:00:00.000Z', valeur: 0 };

test('liste du mois : du 1er au 28, fermée ensuite, août comme les autres, fin de trimestre le 28', () => {
  const g = google(), p = (d) => { const x = g.lacPeriode_(new Date(d + 'T11:00:00Z')); return x && [x.cle, x.limite, x.reste, x.ferme, x.finTrim, x.suite]; };
  assert.equal(p('2026-12-31'), null);
  assert.deepEqual(p('2027-01-01'), ['2027-01', '2027-01-28', 27, false, '2027-03-28', '2027-02-01']);
  assert.deepEqual(p('2027-01-28').slice(2, 4), [0, false]); assert.deepEqual(p('2027-01-29').slice(2, 4), [-1, true]);
  assert.deepEqual(p('2027-08-10'), ['2027-08', '2027-08-28', 18, false, '2027-09-28', '2027-09-01']);
  assert.deepEqual(p('2027-12-05'), ['2027-12', '2027-12-28', 23, false, '2027-12-28', '2028-01-01']);
  assert.equal(g.lacPeriode_(new Date('2028-01-02T11:00:00Z')).avant, '2027-12');
});

test('liste du mois : retards, écarts, sorties fréquentes, puis tout le reste une fois par trimestre', () => {
  const g = google(), stock = []; for (let i = 1; i <= 30; i++) stock.push(i);
  const f = g.lacTourChoix_({ stock, sorties: { 1: 12, 2: 11 }, avant: [{ pid: 5 }, { pid: 6, date: 'x', q: 3, odoo_q: 4 }, { pid: 7, date: 'x', q: 4, odoo_q: 4 }], trim: [{ pid: 5 }, { pid: 6, date: 'x' }, { pid: 7, date: 'x' }] }, 1);
  assert.deepEqual(plain(f.slice(0, 3)), [{ pid: 5, classe: 'retard' }, { pid: 6, classe: 'ecart' }, { pid: 1, classe: 'souvent' }]);
  assert.equal(f.length, 3 + 13, '26 autres, sur les 2 mois qui restent'); assert.ok(!f.some((x) => x.pid === 7), 'déjà compté ce trimestre');
  const trim = f.map((x) => ({ pid: x.pid, date: 'x', q: 1, odoo_q: 1 })).concat([{ pid: 7, date: 'x', q: 1, odoo_q: 1 }]);
  const m = g.lacTourChoix_({ stock, sorties: { 1: 12 }, avant: trim, trim }, 2), vus = new Set(trim.concat(m).map((x) => x.pid));
  assert.equal(vus.size, 30, 'tout le magasin est compté à la fin du trimestre');
});

test('janvier : articles en écart dans Odoo, même à 0, et articles pas comptés depuis le 30 décembre ; jamais de service', () => {
  const g = monterTour('', T1), q = (id) => g.odoo.quants.find((x) => x.id === id);
  for (let i = 0; i < 20; i++) Object.assign(q(1200 + i), { last_count_date: '2026-12-31' });
  Object.assign(q(950), { last_count_date: '2026-12-30' }); Object.assign(q(951), { last_count_date: '2026-06-01' });   // F : pas compté
  Object.assign(q(952), { inventory_quantity_set: true, inventory_diff_quantity: 0 });                                        // D : compté, juste
  Object.assign(q(1200), { inventory_quantity_set: true, inventory_diff_quantity: -3 });
  Object.assign(q(1201), { quantity: 0, inventory_quantity_set: true, inventory_diff_quantity: 5 });
  g.odoo.produits[300] = { default_code: 'SERV', name: 'Impression', type: 'service' }; g.odoo.quants.push({ id: 1300, product_id: [300, 'S'], location_id: [21, 'LAC'], quantity: 250 });
  const lac = g.entrer('M2', '33333333'), l = lac('lac_tour'); assert.deepEqual(plain(l.produits.map((x) => [x.pid, x.c])), [[200, 'E'], [201, 'E'], [105, 'N']]);
  assert.deepEqual(plain(lac('accueil').tournant.tour), { faits: 0, total: 22, limite: '2027-03-28' });
});

test('liste du mois : figée, à l\'aveugle, écart recompté une fois, essai sans Odoo', () => {
  const g = monterTour('', FEV), lac = g.entrer('M2', '33333333'), a = lac('accueil').tournant;
  assert.deepEqual([a.limite, a.faites, a.total], ['2027-02-28', 0, 2 + 11]);
  g.odoo.sortiesLac = { 219: 99 };
  const l = lac('lac_tour'); assert.equal(l.total, a.total, 'liste figée'); assert.equal(l.mois, '2027-02'); assert.equal(l.produits.find((x) => x.pid === 200).c, 'S');
  assert.ok(!/odoo|stock|ecart/i.test(JSON.stringify(l)), 'stock jamais envoyé au téléphone');
  assert.equal(lac('lac_tour_compter', { pid: 200, q: 10 }).faites, 1, 'juste du premier coup');
  assert.deepEqual(lac('lac_tour_compter', { pid: 201, q: 7, second: true }), { ok: true, recompter: true }, 'pas de 2e comptage sans le 1er');
  assert.equal(lac('lac_tour').faites, 1);
  assert.match(lac('lac_tour_compter', { pid: 201, q: 0, second: true }).erreur, /Confirme 0/);
  assert.equal(lac('lac_tour_compter', { pid: 201, q: 8, second: true }).produits.find((x) => x.pid === 201).q, 8);
  assert.match(lac('lac_tour_compter', { pid: 9999, q: 1 }).erreur, /plus dans la liste/);
  assert.equal(g.odoo.ecritures.length, 0, 'essai : rien dans Odoo');
  const adm = g.adminLac(g.props.ADMIN_KEY).tournant;
  assert.equal(adm.sansEcart, 1); assert.deepEqual(plain(adm.ecarts.map((x) => [x.q, x.odoo, x.valeur])), [[8, 10, -4]]); assert.equal(adm.periode.tour.faits, 2);
  g.setReglage_('lac_mode', 'reel'); assert.equal(lac('accueil').tournant.faites, 0, 'passage en réel : on repart de zéro');
});

test('scan obligatoire (réglage) : pas de quantité sans code-barres, sauf 0', () => {
  const g = monterTour('', FEV), lac = g.entrer('M2', '33333333');
  assert.equal(lac('lac_tour').scan, false, 'éteint au départ'); g.setReglage_('lac_scan', 'oui'); assert.equal(lac('lac_tour').scan, true);
  assert.match(lac('lac_tour_compter', { pid: 200, q: 10 }).erreur, /Scanne d'abord/); assert.equal(lac('lac_tour').faites, 0);
  lac('lac_tour_compter', { pid: 200, q: 0, zero: true }); assert.equal(lac('lac_tour_compter', { pid: 200, q: 0, zero: true, second: true }).faites, 1);
});

test('comptage terminé : un seul mail à la direction, avec le rapport ; liste pas finie = bilan aux deux boîtes', () => {
  const P = 'direction@exemple.tn', fin = (perso) => {
    const g = monterTour('', FEV), lac = g.entrer('M2', '33333333'); if (perso) g.setReglage_('lac_mail_perso', P); lac('lac_tour');
    g.lire_('LacTournant').filter((x) => Number(x.pid) !== 200).forEach((x) => g.majLigne_('LacTournant', 'cle', x.cle, FAIT)); return { g, lac };
  };
  let { g, lac } = fin(true), m = () => g.mails.filter((x) => x.to.includes(P));
  lac('lac_tour_compter', { pid: 200, q: 10 }); assert.equal(m().length, 1); assert.equal(m()[0].to, P);
  assert.equal(m()[0].subject, '[ESSAI] Magasin Lac – comptage de février 2027 terminé : à appliquer dans Odoo'); assert.equal(m()[0].attachments.length, 1);
  g.haccpQuotidien('2027-02-21T06:00:00.000Z'); g.haccpQuotidien('2027-03-01T06:00:00.000Z'); assert.equal(m().length, 1, 'un seul'); assert.equal(recus(g).length, 1, 'bilan du mois à emballages@');
  ({ g, lac } = fin(true)); g.haccpQuotidien('2027-03-01T06:00:00.000Z'); assert.deepEqual(plain(m().map((x) => x.to)), [POUR + ',' + P]);
  ({ g, lac } = fin(false)); assert.ok(lac('lac_tour_compter', { pid: 200, q: 10 }).ok); assert.equal(m().length, 0, 'pas d\'adresse : pas de mail');
});

test('sacs ou pièces : question posée seulement si le chiffre est 5 fois plus grand ou plus petit, sans montrer Odoo', () => {
  const g = monterTour('', FEV), lac = g.entrer('M2', '33333333'), c = (q) => plain(lac('lac_tour_compter', { pid: 200, q, zero: !q }));
  assert.deepEqual(c(50), { ok: true, recompter: true, unite: true }); assert.deepEqual(c(2), { ok: true, recompter: true, unite: true });
  assert.deepEqual(c(49), { ok: true, recompter: true }); assert.deepEqual(c(3), { ok: true, recompter: true }); assert.deepEqual(c(0), { ok: true, recompter: true });
  assert.equal(lac('lac_tour_compter', { pid: 200, q: 50, second: true }).faites, 1, 'le 2e comptage est gardé');
});

test('liste du mois : en réel, « Compté » est rempli dans Odoo ; panne = rien de coché ; mois suivant = nouvelle liste', () => {
  const g = monterTour('reel', FEV), lac = g.entrer('M2', '33333333'), ex = g.odoo.execute;
  const n = lac('accueil').tournant.total;
  g.odoo.execute = (m, me, a, k) => { if (me === 'write') throw new Error('panne'); return ex(m, me, a, k); };
  assert.match(lac('lac_tour_compter', { pid: 200, q: 10 }).erreur, /rien n'est enregistré/); assert.equal(lac('lac_tour').faites, 0);
  g.odoo.execute = ex;
  assert.equal(lac('lac_tour_compter', { pid: 200, q: 10 }).faites, 1); assert.equal(g.odoo.comptes[1200].inventory_quantity, 10); assert.equal(g.odoo.comptes[1200].user_id, 6);
  lac('lac_tour_compter', { pid: 201, q: 9 }); lac('lac_tour_compter', { pid: 201, q: 9, second: true });
  g.HACCP_HORLOGE = MARS;
  const l = lac('lac_tour'), c = (x) => l.produits.filter((y) => y.c === x).map((y) => y.pid);
  assert.equal(l.faites, 0); assert.equal(c('R').length, n - 2, 'pas comptés en février : en retard'); assert.deepEqual(plain(c('E')), [201]);
  assert.equal(l.total, 23, 'mars finit le trimestre'); assert.equal(l.produits.find((x) => x.pid === 200).der, '2027-02-03');
});

test('zone de chaque article : dernier comptage par zone, A2 rangée dans la zone A, sinon sans zone', () => {
  const g = monterTour('', FEV), lac = g.entrer('M2', '33333333');
  compter(lac, 'BG', { 200: 10 }); g.ajouter_('LacComptages', { id: 'V', zone: 'AD', zone_nom: 'Zone A2', mode: 'essai', statut: 'termine', fin: '2026-12-30T10:00:00.000Z', debut: '2026-12-30T09:00:00.000Z', comptes: '{"201":{"q":4}}' });
  const l = lac('lac_tour'), z = (p) => l.produits.find((x) => x.pid === p).z;
  assert.deepEqual([z(200), z(201), z(103)], ['BG', 'AG', '']); assert.deepEqual(plain(l.zones.map((x) => x.nom)), ['Zone A', 'Zone B1', 'Zone B2', 'Zone C1', 'Zone C2']);
});

test('réglage des zones déjà enregistré avec A1 et A2 : une seule zone A', () => {
  const g = monter(); g.setReglage_('lac_zones', JSON.stringify([{ k: 'AG', nom: 'Zone A1' }, { k: 'AD', nom: 'Zone A2' }, { k: 'BG', nom: 'Zone B1' }]));
  assert.deepEqual(plain(g.lacZones_().map((z) => z.nom)), ['Zone A', 'Zone B1', 'INSSPA']);
});

test('après le 28 : liste fermée ; sorties illisibles : l\'accueil marche ; décembre = 6 zones les 30 et 31', () => {
  const g = monterTour('', FEV), lac = g.entrer('M2', '33333333'); lac('lac_tour');
  g.HACCP_HORLOGE = '2027-04-29T09:00:00.000Z';
  const f = lac('accueil').tournant; assert.equal(f.ferme, true); assert.equal(f.suite, '2027-05-01'); assert.match(lac('lac_tour').erreur, /la prochaine arrive le 1er mai/);
  g.HACCP_HORLOGE = '2027-09-02T09:00:00.000Z'; g.odoo.pasSorties = true;
  const a = lac('accueil'); assert.ok(a.ok && a.tournant === null && a.zones.length === 6, 'l\'accueil marche sans la liste'); assert.equal(a.totalAnnee, null);
  assert.match(g.adminLac(g.props.ADMIN_KEY).tournant.erreur, /Accès refusé/); g.odoo.pasSorties = false;
  g.HACCP_HORLOGE = '2027-12-20T09:00:00.000Z';
  const d = lac('accueil'); assert.ok(d.tournant.total, 'décembre a aussi sa liste'); assert.deepEqual(d.totalAnnee, { faites: 0, total: 6, debut: '2027-12-30', limite: '2027-12-31', reste: 11 });
  compter(lac, 'AG', { 200: 10 }); const c = g.lire_('LacComptages').pop(); g.majLigne_('LacComptages', 'id', c.id, { fin: '2027-12-20T10:00:00.000Z' });
  assert.equal(lac('accueil').totalAnnee.faites, 0, 'comptée avant le 30 : ne compte pas');
  g.majLigne_('LacComptages', 'id', c.id, { fin: '2027-12-30T10:00:00.000Z' }); assert.equal(lac('accueil').totalAnnee.faites, 1);
});

const POUR = 'emballages@ejem.tn', recus = (g) => g.mails.filter((x) => x.to === POUR && !/terminée|^.*Zone \S+ – /.test(x.subject));
test('inventaire total par mail : rappels 3 jours avant et la veille, bilan le 1er janvier, une seule fois', () => {
  const g = monterTour('', '2027-12-26T06:00:00.000Z'), lac = g.entrer('M2', '33333333'), m = () => recus(g).filter((x) => /inventaire total/.test(x.subject));
  g.haccpQuotidien('2027-12-26T06:00:00.000Z'); assert.equal(m().length, 0, 'J-4 : rien');
  g.haccpQuotidien('2027-12-27T06:00:00.000Z'); assert.equal(m().length, 1);
  assert.equal(m()[0].subject, '[ESSAI] Magasin Lac – inventaire total les 30 et 31 décembre : dans 3 jours');
  assert.match(m()[0].htmlBody, /6 zones/); assert.match(m()[0].htmlBody, /Zone A</); assert.match(m()[0].htmlBody, /INSSPA/); assert.match(m()[0].htmlBody, /mode ESSAI/);
  assert.ok(!/#k=|admin\.html/.test(m()[0].htmlBody), 'jamais le lien admin dans un mail de boîte partagée');
  g.haccpQuotidien('2027-12-28T06:00:00.000Z'); assert.equal(m().length, 1, 'un seul mail par étape');
  g.haccpQuotidien('2027-12-29T06:00:00.000Z'); assert.equal(m().length, 2);
  g.HACCP_HORLOGE = '2027-12-30T09:00:00.000Z'; compter(lac, 'AG', { 200: 10 });
  g.majLigne_('LacComptages', 'id', g.lire_('LacComptages').pop().id, { fin: '2027-12-30T10:00:00.000Z' });
  g.haccpQuotidien('2028-01-01T06:00:00.000Z'); assert.equal(m().length, 3);
  assert.equal(m()[2].subject, '[ESSAI] Magasin Lac – bilan de l\'inventaire total des 30 et 31 décembre : 1 zone comptée sur 6, 5 en retard');
  assert.match(m()[2].htmlBody, /liste « Produits à compter » de janvier/);
  g.haccpQuotidien('2028-01-02T06:00:00.000Z'); assert.equal(m().length, 3, 'un seul bilan'); assert.equal(g.mails.filter((x) => x.to === 'contact@ejem.tn').length, 0);
});

test('liste du mois par mail : rappels le 21 et le 26, bilan et rapport FOR-LOG-10 le lendemain du 28', () => {
  const g = monterTour('', FEV), lac = g.entrer('M2', '33333333'), m = () => recus(g); compter(lac, 'BG', { 200: 10 }); const n0 = m().length;
  poser(g, '2027-01', [201], { ...FAIT, q: 8, valeur: -4 });
  lac('lac_tour'); g.majLigne_('LacTournant', 'cle', '2027-02:essai:200', FAIT); g.majLigne_('LacTournant', 'cle', '2027-02:essai:201', { ...FAIT, q1: 6, q: 7, valeur: -6 });
  const total = lac('lac_tour').total, d = (x) => { g.haccpQuotidien(x + 'T06:00:00.000Z'); return m().length - n0; };
  assert.equal(d('2027-02-20'), 0); assert.equal(d('2027-02-21'), 1); const r = m()[n0];
  assert.equal(r.subject, '[ESSAI] Magasin Lac – il reste ' + (total - 2) + ' articles à compter avant le 28 février'); assert.match(r.htmlBody, /Reste à compter/); assert.match(r.htmlBody, /Code-barres/); assert.ok(!/zone/i.test(r.htmlBody), 'une seule liste, sans zones'); assert.ok(!/#k=|admin\.html/.test(r.htmlBody));
  assert.equal(d('2027-02-22'), 1); assert.equal(d('2027-02-26'), 2); assert.equal(d('2027-02-28'), 2, 'dernier jour : pas de mail'); assert.equal(d('2027-03-01'), 3); assert.equal(d('2027-03-02'), 3, 'un seul bilan');
  const b = m()[n0 + 2], h = String(b.attachments[0].bytes);
  assert.equal(b.subject, '[ESSAI] Magasin Lac – bilan de l\'inventaire de février 2027 : 2 comptés sur ' + total);
  assert.match(b.htmlBody, /<b>11<\/b> reportés en mars/); assert.match(b.htmlBody, /<b>1<\/b> avec un écart, à recompter en mars/); assert.match(b.attachments[0].name, /FOR-LOG-10_Inventaire-Lac_2027-02_ESSAI\.pdf/);
  assert.match(h, /<b>M2<\/b><\/td><td>2<\/td><td>1<\/td>/, 'par personne : comptés, écarts'); assert.match(b.htmlBody, /Par personne/);
  assert.match(h, /FOR-LOG-10/); assert.match(h, /PCS-LOG-01/); assert.match(h, /hors du périmètre de certification/); assert.match(h, /2e mois de suite/); assert.match(h, /Directeur des opérations<\/td><td><b>08\/03/); assert.match(h, /<td>10<\/td><td>6<\/td><td>7<\/td><td>−3<\/td>/);
  assert.match(h, /4\. Codes-barres/); assert.ok(!/Résultat par zone|Sans zone|<th>Zone/.test(h + b.htmlBody), 'zones seulement à l\'inventaire total');
});

test('liste du mois par mail : liste finie = pas de rappel ; Odoo en panne = bilan avec les numéros', () => {
  const g = monterTour('', FEV), lac = g.entrer('M2', '33333333'), m = () => recus(g);
  lac('lac_tour'); g.lire_('LacTournant').forEach((x) => g.majLigne_('LacTournant', 'cle', x.cle, FAIT));
  g.haccpQuotidien('2027-02-21T06:00:00.000Z'); g.haccpQuotidien('2027-02-26T06:00:00.000Z'); assert.equal(m().length, 0);
  g.odoo.execute = () => { throw new Error('panne'); };
  assert.doesNotThrow(() => g.haccpQuotidien('2027-03-01T06:00:00.000Z')); assert.equal(m().length, 1); assert.match(m()[0].htmlBody, /<b>0<\/b> reportés/);
  assert.match(String(m()[0].attachments[0].bytes), /Tout est compté/);
});

test('unité de vente lue dans le nom : sacs, lots, packs ; rien si le nom n\'est pas clair', () => {
  const u = (n) => { const x = require('../logique').uniteVente(n); return x && x.n + ' ' + x.pl; };
  assert.equal(u('Fourchettes en bois HYG — Vente : sac de 100 pièces · 10 sacs par carton'), '100 sacs'); assert.equal(u('Coupe (1 unité de vente = 25 pièces) (500 pièces / carton)'), '25 lots');
  assert.equal(u('Pack 50 cuillères DAR PACK'), '50 packs'); assert.equal(u('Gant nitrile — 10 boîtes de 100 gants'), '100 boîtes'); assert.equal(u('Bol 500 ml — 10 sacs × 50 unités · 500 / carton'), null); assert.equal(u(''), null);
});

test('le fichier à coller dans Apps Script est à jour', () => {
  assert.equal(fs.readFileSync(__dirname + '/../relais/projet-google/Code.gs', 'utf8'), require('../relais/assembler')());
});
