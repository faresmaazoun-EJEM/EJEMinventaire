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
const ZONES = ['AG', 'AD', 'BG', 'BD', 'CG', 'CD'];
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
  assert.equal(a.emplacements, undefined); assert.equal(a.zones.length, 7); assert.equal(a.zones[6].nom, 'INSSPA');
  ['demarrer', 'bl_chercher', 'haccp_accueil', 'rec_debut'].forEach((x) => assert.match(lac(x, {}).erreur, /réservée au dépôt/));
  const r = g.appel({ action: 'connexion', email: 'depot.ejem@gmail.com', pin: '11111111' });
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
  assert.equal(g.mails.length, 1); assert.equal(g.mails[0].to, 'emballages@ejem.tn'); assert.match(g.mails[0].subject, /^\[ESSAI\] Magasin Lac – Zone A gauche/);
  const c = g.lire_('LacComptages')[0], html = String(g.fichiers[c.pdf_id].bytes);
  assert.match(html, /FOR-LOG-10/); assert.match(html, /Magasin Lac – Zone A gauche/);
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
  assert.equal(m('accueil').zones[2].etat, 'occupee');
  assert.match(m('lac_ouvrir', { zone: 'BG' }).erreur, /Houda compte cette zone/);
  g.majLigne_('LacComptages', 'id', o.comptage.id, { maj: new Date(Date.now() - 16 * 60000).toISOString() });
  const r = m('lac_ouvrir', { zone: 'BG' });
  assert.equal(r.comptage.id, o.comptage.id); assert.equal(r.comptage.comptes[104].q, 5);
  assert.match(h('lac_sauver', { id: o.comptage.id, comptes: {} }).erreur, /^REPRISE:Mariem/);
});

test('introuvables après les 6 zones : confirmer 0 un par un, ou trouvé ; puis un nouveau tour', () => {
  const g = monter('reel'), lac = g.entrer('M2', '33333333');
  ZONES.slice(0, 5).forEach((z) => compter(lac, z, { 102: 1 }));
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
  assert.deepEqual(plain(a.mois[0].zones['Zone A gauche']), { n: 2, ok: 1, plus: 0, moins: -20 });
  assert.equal(a.regarder[0].texte, 'Code inconnu : ZZ9');
  a = g.adminLacAction(cle, 'code', a.regarder[0].id); assert.equal(a.regarder.length, 0);
  const z = a.zones.filter((x) => !x.fixe).map((x) => ({ k: x.k, nom: x.nom }));
  assert.throws(() => g.adminLacReglages(cle, { zones: z.filter((x) => x.k !== 'BG') }), /comptage en cours/);
  z[0].nom = 'Entrée'; z.push({ k: '', nom: 'Mezzanine' });
  a = g.adminLacReglages(cle, { zones: z, mode: 'reel' });
  assert.equal(a.zones.length, 8); assert.equal(a.zones[0].k, 'AG'); assert.equal(a.zones[7].nom, 'INSSPA');
  assert.ok(g.essai_(), 'le mode du dépôt ne change pas'); assert.equal(g.lacMode_(), 'reel');
  g.adminLacAction(cle, 'lien');
  assert.equal(g.appel({ action: 'visages', tel: g.tel }).erreur, 'TELEPHONE');
  assert.throws(() => g.adminLac('faux'), /invalide/);
});

/** Produits de 200 à 219 en stock au Lac, 10 unités chacun ; 200 fait 80 % des ventes, 201 et 202 les 15 % suivants. */
function monterTour(mode, date) {
  const g = monter(mode); g.HACCP_HORLOGE = date;
  for (let i = 0; i < 20; i++) { g.odoo.produits[200 + i] = { default_code: 'T' + i, name: 'Produit ' + i, standard_price: 2 }; g.odoo.quants.push({ id: 1200 + i, product_id: [200 + i, 'T'], location_id: [21, 'LAC'], quantity: 10 }); }
  g.odoo.ventesLac = { 200: 850, 201: 60, 202: 50, 203: 40 };
  return g;
}
const T1 = '2027-01-04T09:00:00.000Z';

test('tournant : 4 listes par an, pause en août, rien avant janvier 2027 ni en décembre', () => {
  const g = google(), p = (d) => { const x = g.lacPeriode_(new Date(d + 'T11:00:00Z')); return x && [x.cle, x.limite, x.reste, x.pause]; };
  assert.equal(p('2026-12-31'), null);
  assert.deepEqual(p('2027-01-01'), ['2027-1', '2027-03-31', 89, false]); assert.deepEqual(p('2027-03-31'), ['2027-1', '2027-03-31', 0, false]);
  assert.deepEqual(p('2027-04-01'), ['2027-2', '2027-05-31', 60, false]); assert.deepEqual(p('2027-06-01'), ['2027-3', '2027-09-30', 121, false]);
  assert.equal(p('2027-08-01')[3], true); assert.equal(p('2027-08-31')[3], true); assert.equal(p('2027-09-01')[3], false);
  assert.deepEqual(p('2027-10-01'), ['2027-4', '2027-11-30', 60, false]); assert.equal(p('2027-12-01'), null); assert.equal(p('2028-01-01')[0], '2028-1');
});

test('tournant : fortes ventes à chaque liste, moyennes 2 fois par an, faibles une fois par an', () => {
  const g = google(), pids = [], ventes = { 1: 800, 2: 75, 3: 75, 4: 50 }, n = {};
  for (let i = 1; i <= 24; i++) pids.push(i);
  for (let i = 0; i < 4; i++) g.lacTourChoix_(pids, ventes, i).forEach((x) => { (n[x.pid] = n[x.pid] || []).push(x.classe); });
  assert.deepEqual([n[1].length, n[2].length, n[3].length], [4, 2, 2]); assert.equal(n[1][0], 'fort'); assert.equal(n[2][0], 'moyen');
  for (let i = 4; i <= 24; i++) assert.deepEqual(n[i], ['faible'], 'produit ' + i);
});

test('tournant : liste figée, comptage à l\'aveugle, écart recompté une fois, essai sans Odoo', () => {
  const g = monterTour('', T1), lac = g.entrer('M2', '33333333'), a = lac('accueil').tournant;
  assert.equal(a.limite, '2027-03-31'); assert.equal(a.faites, 0); assert.ok(a.total > 3 && a.total < 20);
  g.odoo.ventesLac = { 215: 9999 };
  const l = lac('lac_tour'); assert.equal(l.total, a.total, 'liste figée'); assert.ok(l.produits.some((x) => x.pid === 200));
  assert.ok(!/odoo|stock|ecart/i.test(JSON.stringify(l)), 'stock jamais envoyé au téléphone');
  assert.equal(lac('lac_tour_compter', { pid: 200, q: 10 }).faites, 1, 'juste du premier coup');
  const p = l.produits.find((x) => x.pid !== 200 && x.pid >= 200).pid;
  assert.deepEqual(lac('lac_tour_compter', { pid: p, q: 7, second: true }), { ok: true, recompter: true }, 'pas de 2e comptage sans le 1er');
  assert.equal(lac('lac_tour').faites, 1);
  assert.match(lac('lac_tour_compter', { pid: p, q: 0, second: true }).erreur, /Confirme 0/);
  assert.equal(lac('lac_tour_compter', { pid: p, q: 8, second: true }).produits.find((x) => x.pid === p).q, 8);
  assert.match(lac('lac_tour_compter', { pid: 9999, q: 1 }).erreur, /plus dans la liste/);
  assert.equal(g.odoo.ecritures.length, 0, 'essai : rien dans Odoo');
  const adm = g.adminLac(g.props.ADMIN_KEY).tournant;
  assert.equal(adm.sansEcart, 1); assert.deepEqual(plain(adm.ecarts.map((x) => [x.q, x.odoo, x.valeur])), [[8, 10, -4]]);
  // Liste séparée : une zone comptée n'enlève rien à la liste. Passage en réel : on repart de zéro.
  compter(lac, 'AG', { 200: 10 }); assert.equal(lac('accueil').tournant.faites, 2);
  g.setReglage_('lac_mode', 'reel'); assert.equal(lac('accueil').tournant.faites, 0);
});

test('tournant : en réel, « Compté » est rempli dans Odoo ; panne = rien de coché ; période suivante = nouvelle liste', () => {
  const g = monterTour('reel', T1), lac = g.entrer('M2', '33333333'), ex = g.odoo.execute;
  lac('accueil');
  g.odoo.execute = (m, me, a, k) => { if (me === 'write') throw new Error('panne'); return ex(m, me, a, k); };
  assert.match(lac('lac_tour_compter', { pid: 200, q: 10 }).erreur, /rien n'est enregistré/); assert.equal(lac('lac_tour').faites, 0);
  g.odoo.execute = ex;
  assert.equal(lac('lac_tour_compter', { pid: 200, q: 10 }).faites, 1); assert.equal(g.odoo.comptes[1200].inventory_quantity, 10); assert.equal(g.odoo.comptes[1200].user_id, 6);
  g.HACCP_HORLOGE = '2027-04-01T09:00:00.000Z';
  const l = lac('lac_tour'); assert.equal(l.faites, 0); assert.equal(l.produits.find((x) => x.pid === 200).der, '2027-01-04');
});

test('tournant : pause d\'août, ventes illisibles, décembre = 7 zones les 30 et 31', () => {
  const g = monterTour('', '2027-08-10T09:00:00.000Z'), lac = g.entrer('M2', '33333333');
  assert.deepEqual(lac('accueil').tournant, { pause: true }); assert.match(lac('lac_tour').erreur, /Pause en août/);
  g.HACCP_HORLOGE = '2027-09-02T09:00:00.000Z'; g.odoo.pasVentes = true;
  const a = lac('accueil'); assert.ok(a.ok && a.tournant === null && a.zones.length === 7, 'l\'accueil marche sans la liste');
  assert.equal(a.produits, 24, '23 au magasin + 1 à INSSPA');
  assert.match(g.adminLac(g.props.ADMIN_KEY).tournant.erreur, /Accès refusé/);
  g.HACCP_HORLOGE = '2027-12-20T09:00:00.000Z';
  const d = lac('accueil'); assert.equal(d.tournant, null); assert.deepEqual(d.totalAnnee, { faites: 0, total: 7, debut: '2027-12-30', limite: '2027-12-31', reste: 11 });
  compter(lac, 'AG', { 200: 10 }); const f = g.lire_('LacComptages').pop(); g.majLigne_('LacComptages', 'id', f.id, { fin: '2027-12-20T10:00:00.000Z' });
  assert.equal(lac('accueil').totalAnnee.faites, 0, 'comptée avant le 30 : ne compte pas');
  g.majLigne_('LacComptages', 'id', f.id, { fin: '2027-12-30T10:00:00.000Z' }); assert.equal(lac('accueil').totalAnnee.faites, 1);
  // Demande de Fares (24/12/2026) : le compteur des 30 et 31 apparaît dès décembre 2026 ; les listes de produits démarrent toujours en janvier 2027.
  g.HACCP_HORLOGE = '2026-12-24T09:00:00.000Z'; const h = lac('accueil'); assert.equal(h.tournant, null);
  assert.deepEqual(h.totalAnnee, { faites: 0, total: 7, debut: '2026-12-30', limite: '2026-12-31', reste: 7 }, 'la zone comptée en 2027 ne compte pas pour 2026');
  g.HACCP_HORLOGE = '2026-11-30T09:00:00.000Z'; assert.equal(lac('accueil').totalAnnee, null, 'rien avant décembre');
});

const POUR = 'contact@ejem.tn';
test('dates du Lac par mail à contact@ : inventaire total, rappels 3 jours avant et la veille, bilan le 1er janvier, une seule fois', () => {
  const g = monterTour('', '2026-12-26T06:00:00.000Z'), lac = g.entrer('M2', '33333333'), m = () => g.mails.filter((x) => x.to === POUR);
  g.haccpQuotidien('2026-12-26T06:00:00.000Z'); assert.equal(m().length, 0, 'J-4 : rien');
  assert.ok(g.haccpQuotidien('2026-12-27T06:00:00.000Z').includes('lac-dates')); assert.equal(m().length, 1);
  assert.equal(m()[0].subject, '[ESSAI] Magasin Lac – inventaire total les 30 et 31 décembre : dans 3 jours');
  assert.match(m()[0].htmlBody, /30 et 31 décembre 2026/); assert.match(m()[0].htmlBody, /7 zones/); assert.match(m()[0].htmlBody, /Zone A gauche/); assert.match(m()[0].htmlBody, /INSSPA/);
  assert.match(m()[0].htmlBody, /mode ESSAI/); assert.match(m()[0].htmlBody, /Magasin Lac › Zones et accès › Mode du Lac/);
  assert.ok(!/#k=|admin\.html/.test(m()[0].htmlBody), 'jamais le lien admin dans un mail de boîte partagée');
  g.haccpQuotidien('2026-12-27T09:00:00.000Z'); g.haccpQuotidien('2026-12-28T06:00:00.000Z'); assert.equal(m().length, 1, 'un seul mail par étape');
  g.haccpQuotidien('2026-12-29T06:00:00.000Z'); assert.equal(m().length, 2); assert.equal(m()[1].subject, '[ESSAI] Magasin Lac – inventaire total les 30 et 31 décembre : demain');
  g.haccpQuotidien('2026-12-30T06:00:00.000Z'); g.haccpQuotidien('2026-12-31T06:00:00.000Z'); assert.equal(m().length, 2, 'rien pendant les deux jours');
  g.HACCP_HORLOGE = '2026-12-30T09:00:00.000Z'; compter(lac, 'AG', { 200: 10 });
  g.majLigne_('LacComptages', 'id', g.lire_('LacComptages').pop().id, { fin: '2026-12-30T10:00:00.000Z' });
  g.HACCP_HORLOGE = '2026-12-22T09:00:00.000Z'; compter(lac, 'AD', { 201: 10 });
  g.majLigne_('LacComptages', 'id', g.lire_('LacComptages').pop().id, { fin: '2026-12-22T10:00:00.000Z' });
  g.haccpQuotidien('2027-01-01T06:00:00.000Z'); assert.equal(m().length, 3);
  assert.equal(m()[2].subject, '[ESSAI] Magasin Lac – bilan de l\'inventaire total des 30 et 31 décembre : 1 zone comptée sur 7, 6 en retard');
  assert.match(m()[2].htmlBody, /Zone A gauche<\/td><td[^>]*>Comptée/); assert.match(m()[2].htmlBody, /Zone A droite<\/td><td[^>]*>En retard/, 'comptée le 22 : en retard');
  assert.match(m()[2].htmlBody, /rien n.a été envoyé dans Odoo/);
  g.haccpQuotidien('2027-01-01T09:00:00.000Z'); g.haccpQuotidien('2027-01-02T06:00:00.000Z'); assert.equal(m().length, 3, 'un seul bilan');
});

test('dates du Lac par mail : jour manqué rattrapé, mode réel, tout compté', () => {
  const g = monterTour('reel', '2026-12-28T06:00:00.000Z'), lac = g.entrer('M2', '33333333'), m = () => g.mails.filter((x) => x.to === POUR);
  g.haccpQuotidien('2026-12-28T06:00:00.000Z'); assert.equal(m().length, 1, 'le 27 a été manqué : le rappel part le 28');
  assert.equal(m()[0].subject, 'Magasin Lac – inventaire total les 30 et 31 décembre : dans 2 jours'); assert.ok(!/mode ESSAI/.test(m()[0].htmlBody));
  g.HACCP_HORLOGE = '2026-12-31T09:00:00.000Z';
  ZONES.concat('INSSPA').forEach((z, i) => { compter(lac, z, z === 'INSSPA' ? { 100: 10 } : { [200 + i]: 10 }); g.majLigne_('LacComptages', 'id', g.lire_('LacComptages').pop().id, { fin: '2026-12-31T10:00:00.000Z' }); });
  g.haccpQuotidien('2027-01-03T06:00:00.000Z'); assert.equal(m().length, 2, 'bilan rattrapé le 3');
  assert.equal(m()[1].subject, 'Magasin Lac – bilan de l\'inventaire total des 30 et 31 décembre : 7 zones comptées sur 7');
  assert.match(m()[1].htmlBody, /Inventaire physique/); assert.ok(!/En retard/.test(m()[1].htmlBody));
  g.haccpQuotidien('2027-01-09T06:00:00.000Z'); assert.equal(m().length, 2);
  const g2 = monterTour('', '2027-01-09T06:00:00.000Z'); g2.haccpQuotidien('2027-01-09T06:00:00.000Z');
  assert.equal(g2.mails.filter((x) => x.to === POUR).length, 0, 'plus de 7 jours après : pas de bilan');
});

test('dates du Lac par mail : liste « Produits à compter », rappels 14 et 3 jours avant la limite, bilan le lendemain', () => {
  const g = monterTour('', T1), lac = g.entrer('M2', '33333333'), m = () => g.mails.filter((x) => x.to === POUR);
  const total = lac('lac_tour').total; assert.ok(total > 3);
  g.haccpQuotidien('2027-03-16T06:00:00.000Z'); assert.equal(m().length, 0, 'J-15 : rien');
  g.haccpQuotidien('2027-03-17T06:00:00.000Z'); assert.equal(m().length, 1);
  assert.equal(m()[0].subject, '[ESSAI] Magasin Lac – produits à compter avant le 31 mars : reste ' + total + ' sur ' + total + ', dans 14 jours');
  g.haccpQuotidien('2027-03-20T06:00:00.000Z'); assert.equal(m().length, 1);
  g.haccpQuotidien('2027-03-28T06:00:00.000Z'); assert.equal(m().length, 2); assert.match(m()[1].subject, /dans 3 jours$/);
  g.haccpQuotidien('2027-03-31T06:00:00.000Z'); assert.equal(m().length, 2, 'dernier jour : pas de mail');
  g.haccpQuotidien('2027-04-01T06:00:00.000Z'); assert.equal(m().length, 3);
  assert.equal(m()[2].subject, '[ESSAI] Magasin Lac – bilan des produits à compter avant le 31 mars : 0 compté sur ' + total + ', ' + total + ' en retard');
  assert.match(m()[2].htmlBody, /T0 – Produit 0/, 'les produits non comptés sont nommés');
  g.haccpQuotidien('2027-04-02T06:00:00.000Z'); assert.equal(m().length, 3);
});

test('dates du Lac par mail : liste finie = pas de rappel, Odoo en panne = bilan sans les noms, pas de rappel en août', () => {
  const g = monterTour('', T1), lac = g.entrer('M2', '33333333'), m = () => g.mails.filter((x) => x.to === POUR);
  lac('lac_tour');
  g.lire_('LacTournant').forEach((x) => g.majLigne_('LacTournant', 'cle', x.cle, { date: '2027-01-05T10:00:00.000Z', q: 10, par: 'M2' }));
  g.haccpQuotidien('2027-03-17T06:00:00.000Z'); g.haccpQuotidien('2027-03-28T06:00:00.000Z'); assert.equal(m().length, 0, 'liste finie : aucun rappel');
  g.haccpQuotidien('2027-04-01T06:00:00.000Z'); assert.equal(m().length, 1); assert.match(m()[0].subject, /: \d+ comptés sur \d+$/); assert.ok(!/en retard/i.test(m()[0].subject + m()[0].htmlBody));
  g.haccpQuotidien('2027-05-17T06:00:00.000Z'); assert.equal(m().length, 2, 'rappel de la 2e liste');
  const execute = g.odoo.execute; g.odoo.execute = () => { throw new Error('panne'); };
  assert.doesNotThrow(() => g.haccpQuotidien('2027-06-01T06:00:00.000Z')); assert.equal(m().length, 3, 'bilan de la 2e liste malgré la panne Odoo');
  assert.match(m()[2].subject, /bilan des produits à compter avant le 31 mai/);
  assert.ok(/en retard/.test(m()[2].subject) && !/Produit \d/.test(m()[2].htmlBody), 'sans les noms, Odoo ne répond pas');
  g.odoo.execute = execute;
  g.haccpQuotidien('2027-08-10T06:00:00.000Z'); assert.equal(m().length, 3, 'août : rien');
});

test('le fichier à coller dans Apps Script est à jour', () => {
  assert.equal(fs.readFileSync(__dirname + '/../relais/projet-google/Code.gs', 'utf8'), require('../relais/assembler')());
});
