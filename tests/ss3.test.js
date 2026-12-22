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
const zone = (g, j, z, comptes, type) => { const d = ok(g.appel({ action: 'demarrer', v: 2, jeton: j, emplacement: 'SS3', zone: z, type })); return ok(g.appel({ action: 'ss3_finir', jeton: j, id: d.comptage.id, comptes })); };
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

test('SS3 : essai séparé, aveugle, second comptage obligatoire, rien dans Odoo ni dans les scores', () => {
  const { g, riadh, louay } = pret();
  const acc = ok(g.appel({ action: 'accueil', jeton: riadh }));
  assert.equal(acc.essai, false); assert.equal(acc.emplacements[3].essai, true);
  const d = ok(g.appel({ action: 'demarrer', v: 2, jeton: riadh, emplacement: 'SS3', zone: 'A' }));
  assert.equal(d.comptage.mode, 'essai'); assert.deepEqual(d.derniers, []);
  ok(g.appel({ action: 'ss3_sauver', jeton: riadh, id: d.comptage.id, comptes: { 105: Q(2000, { c: 250, n: '1 abîmé' }) }, signaux: [{ code: 'X1', pid: 103, ref: 'REF-D' }] }));
  const enc = ok(g.appel({ action: 'accueil', jeton: louay })).emplacements[3].enCours;
  assert.equal(enc.n, 1); assert.equal(enc.attendu, 0);
  const repris = ok(g.appel({ action: 'demarrer', v: 2, jeton: riadh, emplacement: 'SS3', zone: 'A' }));
  assert.deepEqual(repris.comptage.comptes, { 105: { q: 2000, n: '1 abîmé', c: 250 } });
  const f = ok(g.appel({ action: 'ss3_finir', jeton: riadh, id: d.comptage.id, comptes: { 105: Q(1500, { c: 250, n: '1 abîmé' }), 104: Q(3000) } }));
  assert.equal(f.toutesFinies, false);
  zone(g, louay, 'B', { 105: Q(500), 104: Q(1000) });
  ['C', 'Carton'].forEach((z) => zone(g, louay, z, {}));
  const fin = zone(g, louay, 'Blanche', {});
  assert.equal(fin.toutesFinies, true); assert.ok(!/ecart|attendu|points/.test(JSON.stringify(fin)), 'écarts jamais envoyés au téléphone');
  // F : 1500 + 500 = 2000, conforme. E : 4000 au lieu de 5000. D : pas compté.
  const id = fin.inventaire_id;
  assert.match(g.appel({ action: 'cloturer', jeton: louay, inventaire_id: id }).erreur, /ferme l'application/, 'ancienne appli refusée');
  const s = ok(g.appel({ action: 'cloturer', v: 2, jeton: louay, inventaire_id: id }));
  assert.deepEqual(s.comptage.aRecompter, [104, 103]); assert.deepEqual(s.comptage.manquants, [103]); assert.deepEqual(s.comptage.ou[104], ['A', 'B']);
  assert.ok(!/5000|"qte"|odoo/i.test(JSON.stringify(s)));
  ['terminer', 'recap', 'pdf'].forEach((a) => assert.ok(!g.appel({ action: a, jeton: louay, inventaire_id: id }).ok, a + ' refusé au SS3'));
  assert.match(g.appel({ action: 'ss3_envoyer', jeton: louay, id, recomptes: { 104: Q(4000, { t: 5 }) } }).erreur, /Encore 1 article/);
  // Deux téléphones se partagent la liste ; le plus récent gagne.
  assert.deepEqual(ok(g.appel({ action: 'ss3_sauver', jeton: riadh, id, recomptes: { 103: Q(0, { t: 6 }) } })).recomptes, { 103: { q: 0, t: 6 }, 104: { q: 4000, t: 5 } });
  assert.equal(ok(g.appel({ action: 'ss3_sauver', jeton: riadh, id, recomptes: { 104: Q(1, { t: 2 }) } })).recomptes[104].q, 4000);
  const n = g.mails.length, e = ok(g.appel({ action: 'ss3_envoyer', jeton: louay, id, recomptes: {} }));
  assert.equal(e.inventaire.odoo, 'essai'); assert.equal(e.inventaire.palettes, 2); assert.ok(!('attendu' in e.inventaire));
  assert.equal(g.odoo.ecritures.length, 0);
  assert.equal(g.mails.length, n + 1); assert.match(g.mails[n].subject, /\[ESSAI\].*2\/3 articles, 2 point/);
  const html = String(g.mails[n].attachments[0].bytes); assert.match(html, /1 abîmé/); assert.match(html, /Articles comptés/);
  ok(g.appel({ action: 'ss3_envoyer', jeton: louay, id, recomptes: {} })); assert.equal(g.mails.length, n + 1, 'double envoi sans effet');
  assert.equal(g.lire_('DernierComptage').length, 0); assert.equal(g.compteurInventaire_().faites, 0);
  assert.deepEqual(J(g.memoireZones_(19)), { 104: 'A', 105: 'A' });
  const h = ok(g.appel({ action: 'historique_stock', jeton: riadh, type: 'inventaire' })).lignes[0];
  assert.equal(h.pdf, false); assert.equal(h.ecarts, null); assert.ok(!g.appel({ action: 'doc_pdf', jeton: riadh, type: 'inventaire', id }).ok);
  // Comptage suivant : articles peut-être oubliés de la zone.
  assert.deepEqual(J(ok(g.appel({ action: 'demarrer', v: 2, jeton: louay, emplacement: 'SS3', zone: 'A' })).derniers).sort(), [104, 105]);
});

test('SS3 réel : unités dans « Compté », jamais de 0, SS1 garde les palettes', () => {
  const { g, riadh } = pret(true);
  const f = zone(g, riadh, 'A', { 104: Q(2250), 101: Q(7) }, 'zone');
  const s = ok(g.appel({ action: 'cloturer', v: 2, jeton: riadh, inventaire_id: f.inventaire_id }));
  assert.deepEqual(J(s.comptage.aRecompter).sort(), [101, 104], 'écart et article rangé ailleurs');
  const e = ok(g.appel({ action: 'ss3_envoyer', jeton: riadh, id: f.inventaire_id, recomptes: { 104: Q(2350, { t: 1 }), 101: Q(0, { t: 1 }) } }));
  assert.equal(e.inventaire.odoo, 'envoye');
  assert.equal(g.odoo.comptes[903].inventory_quantity, 2350);
  assert.equal(g.odoo.ecritures.length, 1); assert.equal(g.odoo.crees.length, 0);
  assert.equal(g.lire_('DernierComptage').length, 1);
  const p = ok(g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1', zone: 'A' }));
  assert.equal(p.inventaire.unite, 'palette'); assert.deepEqual(J(p.codes['Palette de 48 CARTONS']), { p: 100, u: 48000 });
});

test('SS3 : zone reprise, zone ouverte par erreur, zone rouverte par l\'admin', () => {
  const { g, riadh, louay } = pret();
  const d = ok(g.appel({ action: 'demarrer', v: 2, jeton: riadh, emplacement: 'SS3', zone: 'A' })), id = d.comptage.id;
  assert.match(g.appel({ action: 'ss3_sauver', jeton: louay, id, comptes: {} }).erreur, /^REPRISE:Riadh/);
  assert.equal(ok(g.appel({ action: 'ss3_sauver', jeton: riadh, id, abandon: true })).statut, 'annule');
  assert.equal(ok(g.appel({ action: 'accueil', jeton: riadh })).emplacements[3].enCours, null);
  const f = zone(g, riadh, 'A', { 104: Q(1) }, 'zone'), inv = f.inventaire_id;
  ok(g.appel({ action: 'cloturer', v: 2, jeton: riadh, inventaire_id: inv }));
  g.adminRouvrirZone(g.props.ADMIN_KEY, inv, 'A');
  assert.match(g.appel({ action: 'ss3_sauver', jeton: riadh, id: inv, recomptes: { 104: Q(1) } }).erreur, /^REPRISE:/);
  zone(g, riadh, 'A', { 104: Q(5000) }, 'zone');
  assert.deepEqual(J(ok(g.appel({ action: 'cloturer', v: 2, jeton: riadh, inventaire_id: inv })).comptage.aRecompter), []);
});

test('SS3 admin : PCB différent, unité mal enregistrée, codes signalés, mode', () => {
  const { g, riadh } = pret(), k = g.props.ADMIN_KEY;
  g.odoo.uoms[70] = [1, 'CARTON 3450']; g.odoo.codes.push({ id: 90, barcode: 'C-D', product_id: [103, 'D'], uom_id: [70, 'CARTON 3450'] });
  const d = ok(g.appel({ action: 'demarrer', v: 2, jeton: riadh, emplacement: 'SS3', zone: 'A' }));
  ok(g.appel({ action: 'ss3_sauver', jeton: riadh, id: d.comptage.id, comptes: { 104: Q(1) }, signaux: [{ code: 'X1', pid: 104, ref: 'REF-E' }] }));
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
