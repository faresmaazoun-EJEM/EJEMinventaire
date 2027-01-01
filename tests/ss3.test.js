// SS3 : même écran que le Lac, quantités en unités, second comptage obligatoire, essai séparé du dépôt.
const test = require('node:test');
const assert = require('node:assert');
const google = require('./google-simule');
const J = (x) => JSON.parse(JSON.stringify(x));

function pret(reel) {
  const g = google(); g.installer(); g.setReglage_('mode', 'reel'); if (reel) g.setReglage_('ss3_mode', 'reel');
  const c = (pin) => g.appel({ action: 'connexion', email: 'depot.ejem@gmail.com', pin }).jeton;
  const o = g.odoo;
  // F : 250 par carton (PCB 200 sur la fiche) + sac de 25 ; E : 1000 par carton ; D : aucun conditionnement carton.
  o.uoms[49] = [250, 'carton 250']; o.codes.find((x) => x.id === 6).uom_id = [49, 'carton 250'];
  o.quants.push({ id: 905, product_id: [103, 'D'], location_id: [19, 'SS3'], quantity: 40 });
  return { g, riadh: c('11111111'), louay: c('22222222') };
}
const ok = (r) => { assert.ok(r.ok, r.erreur); return r; };
const ouvrir = (g, j, z, plus) => ok(g.appel({ action: 'ss3_ouvrir', jeton: j, zone: z, ...plus })).comptage;
const zone = (g, j, z, comptes, plus) => ok(g.appel({ action: 'ss3_finir', jeton: j, id: ouvrir(g, j, z).id, comptes, ...plus }));
const etat = (g, j) => ok(g.appel({ action: 'ss3_etat', jeton: j }));
const Q = (q, plus) => ({ q, ...plus });

test('genre d\'un conditionnement d\'après son nom dans Odoo', () => {
  const g = google(), k = (n, u) => g.genreCond_(n, u);
  assert.deepEqual([k('carton 1000', 1000), k('CARTON 250', 250), k('SAC 50', 50), k('fardeau 1000', 1000)], ['carton', 'carton', 'sac', 'sac']);
  ['PALETTE 48000', 'patette 74000', 'palette13000', '288 palette', '9 PALIERS', 'Paliers de 12'].forEach((n) => assert.equal(k(n, 500), 'palette', n));
  assert.equal(k('CARTON 3450', 1), 'autre'); assert.equal(k('9360', 9360), 'autre');
});

test('SS3 : articles et codes du téléphone, sans stock Odoo ni PCB', () => {
  const { g, riadh } = pret(), r = ok(g.appel({ action: 'ss3_ref', jeton: riadh }));
  assert.deepEqual(r.codes['Carton de 200 F'], [105, 250, 'carton']);
  assert.deepEqual(r.codes['6191111111111'], [104, 1000, 'carton']);
  assert.deepEqual(r.codes['Sac de 25 F'], [105, 25, 'sac']);
  assert.equal(r.codes['Palette de 20 cartons E'][2], 'palette');
  assert.deepEqual(r.cartons, { 104: [1000], 105: [250] });
  assert.ok(!/quantity|5000|"40"/.test(JSON.stringify(r)));
});

test('SS3 : une zone, écart recompté par une autre personne, mail au bureau, rien dans Odoo en essai', () => {
  const { g, riadh, louay } = pret(); g.setReglage_('lac_mail_perso', 'perso@test.tn');
  assert.deepEqual(etat(g, riadh).zones.map((z) => z.statut), Array(5).fill('libre'));
  const c = ouvrir(g, riadh, 'A'); assert.equal(c.mode, 'essai'); assert.equal(c.appris, false);
  assert.match(g.appel({ action: 'demarrer', v: 2, jeton: riadh, emplacement: 'SS3', zone: 'A' }).erreur, /ferme l'application/, 'ancienne appli refusée');
  const sv = ok(g.appel({ action: 'ss3_sauver', jeton: riadh, id: c.id, comptes: { 105: Q(2000, { c: 250, n: '1 abîmé' }), 104: Q(25000) } }));
  assert.deepEqual(J(sv.trop), [104], 'cinq fois plus qu\'Odoo : cartons ou pièces ?'); assert.ok(!/5000/.test(JSON.stringify(sv)));
  assert.match(g.appel({ action: 'ss3_ouvrir', jeton: louay, zone: 'A' }).erreur, /Riadh la compte/, 'une seule personne par zone');
  assert.deepEqual(ouvrir(g, riadh, 'A').comptes[105].q, 2000, 'reprise');
  assert.deepEqual(ok(g.appel({ action: 'accueil', jeton: louay })).emplacements[3].ss3, { faites: 0, total: 5, enCours: 1 });
  const n = g.mails.length, f = zone(g, riadh, 'A', { 105: Q(2000, { c: 250, n: '1 abîmé' }), 104: Q(4000, { c: 1000 }) });
  assert.equal(f.recompter, 1); assert.equal(g.mails.length, n, 'pas de mail avant le second comptage');
  assert.ok(!/ecart|attendu|5000/.test(JSON.stringify(f)), 'écarts jamais envoyés au téléphone');
  assert.match(g.appel({ action: 'ss3_ouvrir', jeton: riadh, zone: 'A' }).erreur, /Une autre personne/);
  let z = etat(g, riadh).zones[0]; assert.deepEqual([z.statut, z.peut, z.n], ['a_recompter', false, 1]); assert.equal(etat(g, louay).zones[0].peut, true);
  const s = ouvrir(g, louay, 'A'), id = s.id; assert.deepEqual([s.statut, s.premier, s.aRecompter], ['a_recompter', 'Riadh', [104]]);
  assert.match(g.appel({ action: 'ss3_envoyer', jeton: louay, id, recomptes: {} }).erreur, /Encore 1 article/);
  assert.match(g.appel({ action: 'ss3_sauver', jeton: riadh, id, recomptes: { 104: Q(1, { t: 9 }) } }).erreur, /^REPRISE:Louay/);
  const e = ok(g.appel({ action: 'ss3_envoyer', jeton: louay, id, recomptes: { 104: Q(4000, { t: 5 }) } }));
  assert.equal(e.odoo, 'essai'); assert.equal(e.n, 2); assert.equal(e.etat.faites, 1); assert.equal(e.etat.fini, false);
  assert.equal(g.odoo.ecritures.length, 0); assert.equal(g.mails.length, n + 1);
  const m = g.mails[n]; assert.equal(m.to, 'emballages@ejem.tn,perso@test.tn'); assert.equal(m.subject, '[ESSAI] SS3, zone A terminée : 1 article à appliquer, 1 avec écart');
  assert.match(m.htmlBody, /Riadh/i); assert.match(m.htmlBody, /Recomptée par<\/b> louay/i); assert.match(m.htmlBody, /5 cartons.*4 cartons.*4 cartons.*−1 carton/); assert.match(m.htmlBody, /Garder la différence/);
  assert.match(String(m.attachments[0].bytes), /1 abîmé/);
  ok(g.appel({ action: 'ss3_envoyer', jeton: louay, id, recomptes: {} })); assert.equal(g.mails.length, n + 1, 'double envoi sans effet');
  assert.equal(g.lire_('DernierComptage').length, 0); assert.equal(g.compteurInventaire_().faites, 0);
  assert.deepEqual(J(g.memoireZones_(19)), { 104: 'A', 105: 'A' });
  ['terminer', 'recap', 'pdf', 'cloturer'].forEach((a) => assert.ok(!g.appel({ action: a, jeton: louay, inventaire_id: id }).ok, a + ' refusé au SS3'));
  const h = ok(g.appel({ action: 'historique_stock', jeton: riadh, type: 'inventaire' })).lignes[0]; assert.equal(h.pdf, false); assert.equal(h.ecarts, null);
  // Comptage suivant : la liste de la zone, ce qui sort souvent d'abord.
  g.odoo.sortiesLac = { 105: 20, 104: 3 }; g.CacheService.getScriptCache().remove('ss3_sorties'); const c2 = ok(g.appel({ action: 'ss3_ouvrir', jeton: louay, zone: 'A' }));
  assert.deepEqual(J(c2.derniers), [105, 104]); assert.deepEqual(J(c2.comptage.souvent), [105]);
});

test('SS3 réel : unités dans « Compté », jamais de 0, introuvable cherché puis confirmé, fin du SS3', () => {
  const { g, riadh, louay } = pret(true); g.setReglage_('zones', JSON.stringify({ SS3: ['A', 'B'] }));
  ['103|A', '104|A', '105|B'].forEach((x) => { const [p, z] = x.split('|'); g.ajouter_('ZonesArticles', { cle: '19:' + p, emplacement_id: 19, pid: Number(p), zone: z, date: 'x' }); });
  g.odoo.quants.push({ id: 906, product_id: [102, 'C'], location_id: [19, 'SS3'], quantity: 60 }); g.odoo.arrivees = [{ product_id: [102, 'C'], 'date:min': '2026-12-15 08:00:00' }];
  let e = etat(g, riadh); assert.deepEqual(J(e.reste), [{ pid: 102, zone: '', nouveau: true, le: '2026-12-15' }], 'nouveau produit sans zone, dès le début');
  assert.equal(ouvrir(g, riadh, 'A').appris, true);
  const f = zone(g, riadh, 'A', { 104: Q(5000) });
  assert.equal(f.odoo, 'envoye', 'aucun écart : la zone part tout de suite'); assert.equal(g.odoo.comptes[903].inventory_quantity, 5000); assert.equal(g.odoo.comptes[905], undefined, 'introuvable : jamais 0');
  assert.match(g.mails[g.mails.length - 1].htmlBody, /1 produit introuvable : REF-D.*Ne rien appliquer pour lui/);
  assert.match(g.appel({ action: 'ss3_terminer', jeton: riadh }).erreur, /pas encore comptées/);
  // B : F compté, E trouvé là aussi mais remis en A (déjà comptée) : à chercher à la fin.
  const b = zone(g, louay, 'B', { 105: Q(2000) }, { places: [{ pid: 104, remis: true }] });
  assert.equal(b.etat.toutes, true); assert.equal(b.etat.fini, false); assert.deepEqual(J(b.etat.reste.map((x) => [x.pid, x.zone])), [[102, ''], [103, 'A'], [104, 'A']]);
  assert.match(g.appel({ action: 'ss3_terminer', jeton: louay }).erreur, /Encore 3 produits/);
  // C trouvé en B, E recompté (comptage ciblé), D introuvable pour de bon.
  g.setReglage_('cc_mode', 'reel');
  ok(g.appel({ action: 'ss3_produit', jeton: louay, pid: 102, zone: 'B' })); assert.equal(g.memoireZones_(19)[102], 'B');
  const cc = (pid, q) => ok(g.appel({ action: 'cc_compter', jeton: louay, loc: 19, pid, q, cle: 'k' + pid })); cc(102, 60); cc(104, 5000);
  e = ok(g.appel({ action: 'ss3_produit', jeton: louay, pid: 103, introuvable: true })); assert.deepEqual(J(e.reste), []);
  const n = g.mails.length; assert.equal(ok(g.appel({ action: 'ss3_terminer', jeton: louay })).fini, true);
  assert.equal(g.mails.length, n + 1); assert.match(g.mails[n].subject, /^SS3 terminé : 2 zones comptées, 1 produit introuvable/); assert.match(g.mails[n].htmlBody, /REF-D/);
  const ra = JSON.parse(g.lire_('Inventaires').find((i) => i.zones === '["A"]').recap); assert.deepEqual(ra.manquants.map((x) => [x.ref, x.odooU]), [['REF-D', 40]]);
  ok(g.appel({ action: 'ss3_terminer', jeton: louay })); assert.equal(g.mails.length, n + 1);
  const p = ok(g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1', zone: 'A' })); assert.equal(p.inventaire.unite, 'palette');
});

test('SS3 : sortie après le comptage d\'un article, pas un écart', () => {
  const { g, riadh } = pret(true), c = ouvrir(g, riadh, 'A');
  ok(g.appel({ action: 'ss3_sauver', jeton: riadh, id: c.id, comptes: { 104: Q(5000) } }));
  g.odoo.quants.find((x) => x.id === 903).quantity = 4000;
  g.odoo.mouvementsLac = [{ product_id: [104, 'E'], location_id: [19, 'SS3'], location_dest_id: [9, 'Client'], quantity: 1000, quantity_product_uom: 1000, date: new Date(Date.now() + 60000).toISOString().replace('T', ' ').slice(0, 19) }];
  const f = ok(g.appel({ action: 'ss3_finir', jeton: riadh, id: c.id, comptes: { 104: Q(5000) } }));
  assert.equal(f.recompter, undefined); assert.equal(g.odoo.comptes[903].inventory_quantity, 4000);
  assert.match(g.mails.pop().htmlBody, />1<\/b>sortis ou entrés pendant le comptage/);
});

test('SS3 : produit changé de zone, zone reprise, ouverte par erreur, rouverte par l\'admin, Odoo en panne', () => {
  const { g, riadh, louay } = pret();
  g.ajouter_('ZonesArticles', { cle: '19:104', emplacement_id: 19, pid: 104, zone: 'C', date: 'x' });
  const c = ouvrir(g, riadh, 'A'), id = c.id; assert.equal(c.memo[104], 'C');
  assert.match(g.appel({ action: 'ss3_sauver', jeton: louay, id, comptes: {} }).erreur, /^REPRISE:Riadh/);
  const s = ok(g.appel({ action: 'ss3_sauver', jeton: riadh, id, comptes: { 104: Q(5000) }, places: [{ pid: 104 }] })); assert.deepEqual(J(s.ici), [104]); assert.equal(g.memoireZones_(19)[104], 'A');
  // Pause de plus de 15 minutes : un collègue continue.
  g.majLigne_('Parts', 'id', id, { maj: new Date(Date.now() - 20 * 60000).toISOString() });
  assert.equal(g.appel({ action: 'ss3_ouvrir', jeton: louay, zone: 'A' }).erreur, 'REPRISE');
  assert.equal(ouvrir(g, louay, 'A', { reprendre: true }).comptes[104].q, 5000);
  const v = ouvrir(g, riadh, 'B'); assert.equal(ok(g.appel({ action: 'ss3_sauver', jeton: riadh, id: v.id, abandon: true })).statut, 'annule'); assert.equal(etat(g, riadh).zones[1].statut, 'libre');
  const f = zone(g, louay, 'A', { 104: Q(1) }); assert.equal(f.recompter, 1);
  const inv = g.lire_('Inventaires').find((i) => i.statut === 'en_cours').id;
  g.adminRouvrirZone(g.props.ADMIN_KEY, inv, 'A'); assert.match(g.appel({ action: 'ss3_sauver', jeton: riadh, id: inv, recomptes: { 104: Q(1) } }).erreur, /^REPRISE:/);
  const c3 = ouvrir(g, louay, 'A'); const ex = g.odoo.execute; g.odoo.execute = () => { throw new Error('Odoo en panne'); };
  const r = g.appel({ action: 'ss3_finir', jeton: louay, id: c3.id, comptes: { 104: Q(5000) } });
  assert.equal(r.ok, false); assert.equal(etat(g, louay).zones[0].statut, 'en_cours', 'rien de perdu');
  g.odoo.execute = ex; assert.equal(zone(g, louay, 'A', { 104: Q(5000) }).etat.faites, 1);
});

test('SS3 admin : PCB différent, unité mal enregistrée, codes signalés, mode', () => {
  const { g, riadh } = pret(), k = g.props.ADMIN_KEY;
  g.odoo.uoms[70] = [1, 'CARTON 3450']; g.odoo.codes.push({ id: 90, barcode: 'C-D', product_id: [103, 'D'], uom_id: [70, 'CARTON 3450'] });
  const d = ouvrir(g, riadh, 'A');
  ok(g.appel({ action: 'ss3_sauver', jeton: riadh, id: d.id, comptes: { 104: Q(1) }, signaux: [{ code: 'X1', pid: 104, ref: 'REF-E' }] }));
  let a = g.adminSs3(k);
  assert.deepEqual(J(a.fiches.liste.map((x) => x.ref)), ['REF-D', 'REF-F']);
  assert.match(a.fiches.liste[0].texte, /CARTON 3450.*1 unité/); assert.match(a.fiches.liste[1].texte, /PCB 200.*carton de 250/);
  assert.deepEqual([a.fiches.total, a.fiches.sansCarton, a.mode, a.signaux.length], [3, 1, 'essai', 1]);
  a = g.adminSs3Action(k, 'vu', a.signaux[0].id); assert.equal(a.signaux.length, 0);
  assert.equal(g.adminSs3Action(k, 'mode', 'reel').mode, 'reel');
});

test('récap trop long pour une cellule : listes raccourcies, vrais nombres gardés', () => {
  const g = google(), l = Array.from({ length: 700 }, (_, i) => ({ pid: i, ref: 'REF-' + i, nom: 'Nom assez long '.repeat(6), odooU: 1000, compteU: 0, odooPal: 1, comptePal: null }));
  const t = g.recapTexte_({ ecarts: l, manquants: l, hors: [], mouvements: [], conformes: 3, parZone: [], unite: 'unite' });
  assert.ok(t.length < 50000); assert.equal(JSON.parse(t).nb.ecarts, 700);
});
