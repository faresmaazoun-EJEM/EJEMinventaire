// Fiabilité (Fiabilite.gs) : envois sans doublon, journal technique et mail, panne courte d'Odoo, « Renvoyer », pointage BL gardé, copie du classeur, travail du matin par étapes.
const { test } = require('node:test');
const assert = require('node:assert');
const google = require('./google-simule');

const MAIL = 'depot.ejem@gmail.com', A2 = { u: 96000, n: 2 };
function pret() {
  const g = google(); g.installer();
  const c = (pin) => g.appel({ action: 'connexion', email: MAIL, pin }).jeton;
  return { g, riadh: c('11111111'), louay: c('22222222') };
}
const journal = (g) => (g.neuf(), g.lire_('Journal').map((x) => [x.action, x.type]));
const alertes = (g) => g.mails.filter((m) => /problème technique/.test(m.subject));
const BL = { action: 'bl_terminer', bl_id: 500, debut: '2027-01-02T08:00:00.000Z', pointes: { 104: { u: 3000, n: 3 }, 105: { u: 400, n: 2 } } };
/** SS1 compté en réel par Riadh, prêt à terminer (A : 2 palettes, conformes ; B introuvable deux fois). */
function ss1(g, jeton) {
  g.setReglage_('mode', 'reel'); let id;
  ['A', 'B', 'C'].forEach((zone) => { const d = g.appel({ action: 'demarrer', jeton, emplacement: 'SS1', zone }); assert.ok(d.ok, d.erreur); id = d.inventaire.id; const f = g.appel({ action: 'finir_zone', jeton, part_id: d.inventaire.part_id, comptes: zone === 'A' ? { 100: A2 } : {} }); assert.ok(f.ok, f.erreur); });
  return { action: 'terminer', jeton, inventaire_id: id, comptes2: { 101: { u: 0, n: 0, x: 1 } } };
}

test('envoi refait avec le même numéro : même réponse, une seule fiche, un seul mail', () => {
  const { g, riadh } = pret(), q = { ...BL, jeton: riadh, envoi_id: 'abcdefgh-1' };
  const un = g.appel(q), deux = g.appel(q);
  assert.ok(un.ok, un.erreur); assert.deepEqual(deux, un); assert.equal(g.lire_('Controles').length, 1);
  const t = { ...ss1(g, riadh), envoi_id: 'abcdefgh-2' }, n = g.mails.length, a = g.appel(t); assert.ok(a.ok, a.erreur); const m = g.mails.length; assert.ok(m > n);
  assert.deepEqual(g.appel(t), a); assert.equal(g.mails.length, m);
});

test('même pointage BL renvoyé sans numéro (ancienne appli) : pas de deuxième contrôle ; un nouveau pointage compte', () => {
  const { g, riadh } = pret(); g.appel({ ...BL, jeton: riadh });
  const r = g.appel({ ...BL, jeton: riadh }); assert.ok(r.ok && r.deja); assert.equal(g.lire_('Controles').length, 1);
  g.appel({ ...BL, jeton: riadh, debut: '2027-01-02T10:00:00.000Z' }); g.neuf(); assert.equal(g.lire_('Controles').length, 2);
});

test('deuxième envoi pendant le premier, même par un autre téléphone : il attend ; place rendue après une erreur', () => {
  const { g, riadh, louay } = pret(), t = ss1(g, riadh); let pendant = null;
  const ex = g.odoo.execute; g.odoo.execute = (...x) => { if (!pendant) { pendant = true; const garde = { ...g.MEMO_ }; pendant = g.appel({ ...t, jeton: louay }); Object.assign(g.MEMO_, garde); } return ex(...x); };
  const r = g.appel(t); assert.ok(r.ok, r.erreur); assert.match(pendant.erreur, /^Envoi déjà en cours/); g.odoo.execute = ex;
  assert.ok(!Object.keys(g.cache).some((k) => k.startsWith('envoi_')), 'rien ne reste réservé');
  const rate = g.appel({ ...BL, jeton: riadh, pointes: {} }); assert.match(rate.erreur, /^BL incomplet/); assert.ok(g.appel({ ...BL, jeton: riadh }).ok);
});

test('Odoo absent un instant : lecture et « Compté » repris une fois ; une alerte qualité jamais ; panne longue = message clair, journal et mail', () => {
  const { g, riadh } = pret();
  g.odoo.pannes = 1; assert.ok(g.appel({ action: 'bl_ouvrir', jeton: riadh, bl_id: 500 }).ok); assert.deepEqual([...g.pauses], [2000]); assert.equal(journal(g).length, 0);
  g.neuf(); g.odoo_('res.partner', 'search_read', [[]], {}); const n = g.odoo.appels.length;
  g.odoo.pannes = 1; g.odoo_('stock.quant', 'write', [[900], { inventory_quantity: 1 }]); assert.equal(g.odoo.appels.length, n + 1);
  g.odoo.pannes = 1; assert.throws(() => g.odoo_('quality.alert', 'create', [{}]), /Odoo ne répond pas/); assert.equal(g.odoo.appels.length, n + 1);
  g.odoo.pannes = 9; const r = g.appel({ ...BL, jeton: riadh }); g.odoo.pannes = 0;
  assert.match(r.erreur, /^Odoo ne répond pas : réessaie/); assert.deepEqual(journal(g), [['bl_terminer', 'erreur']]);
  assert.equal(alertes(g).length, 1); assert.equal(alertes(g)[0].to, 'emballages@ejem.tn');
  g.odoo.pannes = 9; g.appel({ ...BL, jeton: riadh }); g.odoo.pannes = 0; assert.equal(alertes(g).length, 1, 'un mail par heure au plus'); assert.equal(journal(g).length, 2);
});

test('journal : ni les messages ordinaires ni les codes PIN ; appels lents et appels sans réponse notés', (t) => {
  const { g, riadh } = pret();
  g.appel({ action: 'connexion', email: MAIL, pin: '00000000' }); g.appel({ action: 'accueil', jeton: 'x'.repeat(30) }); g.appel({ action: 'demarrer', jeton: riadh, emplacement: 'SS1' }); g.appel({ action: 'admin', fn: 'donnees', k: 'faux' });
  assert.deepEqual(journal(g), []);
  g.appel({ action: 'accueil', jeton: riadh, incidents: [{ a: 'bl_ouvrir', s: 75, t: 'délai dépassé' }, { a: 'terminer', s: 180, t: 'délai dépassé' }, { a: '<b>', s: 'x' }] });
  assert.deepEqual(journal(g), [['bl_ouvrir', 'attente'], ['terminer', 'attente']]); assert.equal(alertes(g).length, 1, 'mail pour l\'envoi final seulement');
  g.appel({ ...BL, jeton: riadh, incidents: [{ a: 'bl_terminer', s: 180, t: 'délai dépassé' }] }); assert.equal(alertes(g).length, 1, 'le nouvel essai a marché : pas de mail');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() }); const g2 = pret(), ex = g2.g.odoo.execute; g2.g.odoo.execute = (...x) => { t.mock.timers.tick(20000); return ex(...x); };
  g2.g.appel({ action: 'verifier', jeton: g2.riadh, code: '6191111111111' }); g2.g.neuf(); const l = g2.g.lire_('Journal').pop(); assert.equal(l.type, 'lent'); assert.ok(Number(l.duree) >= 20); assert.equal(alertes(g2.g).length, 0);
});

test('journal : 1 000 lignes gardées, un onglet en panne ne bloque jamais l\'action, page admin', () => {
  const { g, riadh } = pret();
  for (let i = 0; i < 1005; i++) g.feuille_('Journal').d.push([new Date().toISOString(), 'a' + i, '1', 'erreur', 'x', 'R']);
  g.purgerJournal_(); g.neuf(); let l = g.lire_('Journal'); assert.equal(l.length, 1000); assert.equal(l[0].action, 'a5');
  const j = g.adminJournal(g.props.ADMIN_KEY); assert.equal(j.lignes.length, 100); assert.equal(j.lignes[0].action, 'a1004'); assert.equal(j.semaine.erreur, 1000); assert.throws(() => g.adminJournal('x'));
  g.ajouter_ = () => { throw new Error('classeur plein'); }; assert.ok(g.appel({ action: 'accueil', jeton: riadh, incidents: [{ a: 'x', s: 1 }] }).ok);
});

test('« Renvoyer » : envoi Odoo en échec, comptage gardé, renvoyé depuis l\'admin, article qui a bougé laissé à recompter', () => {
  const { g, riadh } = pret(), t = ss1(g, riadh), cle = g.props.ADMIN_KEY, ex = g.odoo.execute;
  g.odoo.execute = (m, meth, a, k) => { if (meth === 'write') throw new Error('Serveur arrêté'); return ex(m, meth, a, k); };
  const r = g.appel(t); assert.equal(r.inventaire.odoo, 'erreur'); assert.deepEqual(journal(g), [['terminer', 'odoo']]); assert.match(alertes(g)[0].htmlBody, /Renvoyer/);
  g.neuf(); assert.throws(() => g.adminRenvoyer(cle, t.inventaire_id), /Serveur arrêté/); assert.equal(g.trouver_('Inventaires', 'id', t.inventaire_id).odoo, 'erreur', 'toujours à renvoyer');
  g.odoo.execute = ex; g.neuf(); const n = g.mails.length, d = g.adminRenvoyer(cle, t.inventaire_id).inventaires.find((i) => i.id === t.inventaire_id);
  assert.deepEqual([d.odoo, d.erreur], ['envoye', '']); assert.equal(g.odoo.comptes[900].inventory_quantity, 96000); assert.equal(g.odoo.comptes[901], undefined, 'pas compté : jamais mis à 0'); assert.equal(g.mails.length, n);
  g.neuf(); assert.throws(() => g.adminRenvoyer(cle, t.inventaire_id), /Rien à renvoyer/);
  // L'article a bougé : il ne part pas.
  const u = pret(), q = ss1(u.g, u.riadh), e2 = u.g.odoo.execute; u.g.odoo.execute = (m, meth, a, k) => { if (meth === 'write') throw new Error('Serveur arrêté'); return e2(m, meth, a, k); };
  u.g.appel(q); u.g.odoo.execute = e2; u.g.odoo.mouvements = [{ product_id: [100, 'A'] }]; u.g.neuf();
  const x = u.g.adminRenvoyer(u.g.props.ADMIN_KEY, q.inventaire_id).inventaires.find((i) => i.id === q.inventaire_id);
  assert.equal(x.odoo, 'anomalie'); assert.match(x.erreur, /à recompter.*REF-A/); assert.equal(u.g.odoo.comptes[900], undefined);
});

test('« Renvoyer » : refusé si un inventaire plus récent est déjà parti', () => {
  const { g, riadh } = pret(), t = ss1(g, riadh), ex = g.odoo.execute;
  g.odoo.execute = (m, meth, a, k) => { if (meth === 'write') throw new Error('Serveur arrêté'); return ex(m, meth, a, k); }; g.appel(t); g.odoo.execute = ex;
  g.ajouter_('Inventaires', { id: 'N', emplacement_id: 5, emplacement: 'SS1', statut: 'termine', mode: 'reel', odoo: 'envoye', type: 'total', fin: new Date(Date.now() + 60000).toISOString(), zones: '["A"]' });
  g.neuf(); assert.throws(() => g.adminRenvoyer(g.props.ADMIN_KEY, t.inventaire_id), /plus récent/);
});

test('« Renvoyer » au SS3 : la zone en échec repart, avec les mouvements depuis le comptage', () => {
  const { g, riadh } = pret(); g.setReglage_('mode', 'reel'); g.setReglage_('ss3_mode', 'reel');
  const z = g.appel({ action: 'ss3_ouvrir', jeton: riadh, zone: 'A' }).comptage, ex = g.odoo.execute, quand = Date.now() - 1000;
  g.odoo.execute = (m, meth, a, k) => { if (meth === 'write') throw new Error('Serveur arrêté'); return ex(m, meth, a, k); };
  const f = g.appel({ action: 'ss3_finir', jeton: riadh, id: z.id, comptes: { 105: { q: 2000, t: quand }, 104: { q: 5000, t: quand } } }); assert.ok(f.ok, f.erreur); assert.equal(f.odoo, 'erreur'); g.odoo.execute = ex;
  g.odoo.quants.find((q) => q.id === 904).quantity = 1800;   // 200 sortis après le comptage
  g.odoo.mouvementsLac = [{ product_id: [105, 'F'], quantity_product_uom: 200, date: new Date(Date.now() + 1000).toISOString().replace('T', ' ').slice(0, 19), location_id: [19, 'SS3'], location_dest_id: [8, 'CLIENT'] }];
  g.neuf(); const id = g.lire_('Inventaires')[0].id, i = g.adminRenvoyer(g.props.ADMIN_KEY, id).inventaires.find((x) => x.id === id); assert.equal(i.odoo, 'envoye', i.erreur);
  assert.deepEqual([g.odoo.comptes[904].inventory_quantity, g.odoo.comptes[903].inventory_quantity], [1800, 5000]);
});

test('pointage BL gardé sur le serveur : repris ailleurs, effacé à la fin', () => {
  const { g, riadh, louay } = pret(), ouvrir = (jeton) => g.appel({ action: 'bl_ouvrir', jeton, bl_id: 500 });
  assert.equal(ouvrir(riadh).brouillon, undefined);
  assert.ok(g.appel({ action: 'bl_sauver', jeton: riadh, bl_id: 500, debut: BL.debut, pointes: { 104: { u: 1000, n: 1, tape: 0, man: 0 }, mal: { u: 'x' } } }).ok);
  const b = ouvrir(louay).brouillon; assert.deepEqual([b.par, b.moi, b.debut, b.pointes], ['Riadh Sassi', false, BL.debut, { 104: { u: 1000, n: 1, man: 0, tape: 0 } }]); assert.equal(ouvrir(riadh).brouillon.moi, true);
  g.appel({ ...BL, jeton: riadh }); assert.equal(ouvrir(louay).brouillon, undefined);
});

test('copie du classeur : une par jour, 14 jours gardés, le 1er du mois 12 mois', () => {
  const { g } = pret(), faire = (d) => g.copierClasseur_(new Date(d + 'T06:00:00Z'));
  assert.equal(faire('2027-01-01'), true); assert.equal(faire('2027-01-01'), false); faire('2027-01-02'); faire('2027-01-20');
  const noms = () => g.dossiers[g.props.COPIE_DOSSIER].copies.filter((x) => !x.corbeille).map((x) => x.nom.slice(-10));
  assert.deepEqual(noms(), ['2027-01-01', '2027-01-20']); faire('2028-03-02'); assert.deepEqual(noms(), ['2028-03-02']);
});

test('matin : clôture à la fin, chaque étape une fois par jour, rien de programmé quand tout est fait', () => {
  const { g } = pret(); g.HACCP_HORLOGE = '2027-02-01T06:00:00Z';
  const f = [...g.haccpQuotidien({ authMode: 'FULL' })]; assert.equal(f[f.length - 1], 'journal'); assert.ok(g.trouver_('HaccpRapports', 'mois', '2027-01')); assert.equal(g.props.COPIE_LE, '2027-02-01');
  assert.deepEqual([...g.actifs], []); assert.ok(g.declencheurs.includes('haccpSuite'), 'filet posé avant de commencer');
  g.neuf(); assert.deepEqual([...g.haccpSuite()], []);
});

test('matin : après 2 min 30 la suite part à part ; coupé par Google, repris ; deux échecs = abandon et mail', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-02-10T06:00:00Z') });
  const { g } = pret(), now = new Date(), vu = []; let coupe = true;
  const l = [['un', () => { vu.push('un'); t.mock.timers.tick(200000); }], ['deux', () => { vu.push('deux'); if (coupe) throw { coupe: true }; }], ['trois', () => vu.push('trois')], ['casse', () => { vu.push('casse'); throw new Error('panne'); }]];
  g.matinParEtapes_(now, l); assert.deepEqual(vu, ['un']); assert.deepEqual([...g.actifs], ['haccpSuite']); assert.ok(g.lire_('Journal').some((x) => x.action === 'matin un' && x.type === 'lent'));
  g.matinParEtapes_(now, l); assert.deepEqual(vu, ['un', 'deux', 'trois', 'casse']); assert.deepEqual([...g.actifs], ['haccpSuite'], 'à refaire'); assert.equal(alertes(g).length, 0);
  coupe = false; g.matinParEtapes_(now, l); assert.deepEqual(vu.slice(4), ['deux', 'casse']); assert.equal(alertes(g).length, 1); assert.deepEqual([...g.actifs], []);
  g.matinParEtapes_(now, l); assert.equal(vu.length, 6);
  // Coupé deux fois par Google au milieu de l'étape : notée abandonnée, la suite passe.
  g.props.MATIN = JSON.stringify({ jour: '2027-02-10', faites: ['un', 'trois', 'casse'], essais: { deux: 2 } }); g.neuf(); g.matinParEtapes_(now, l); assert.equal(vu.length, 6); assert.ok(g.lire_('Journal').some((x) => /Abandonné/.test(x.erreur)));
});

test('clôture du mois ratée le 1er : reprise jusqu\'au 5', () => {
  const { g } = pret(); g.HACCP_HORLOGE = '2027-02-03T06:00:00Z'; assert.ok([...g.haccpQuotidien()].includes('journal'));
  const h = pret().g; h.HACCP_HORLOGE = '2027-02-06T06:00:00Z'; assert.ok(![...h.haccpQuotidien()].includes('journal'));
});

test('bilan du soir en panne : noté et envoyé par mail', () => {
  const { g } = pret(); g.odoo.execute = () => { throw new Error('base arrêtée'); };
  assert.throws(() => g.bilanSoir(new Date('2027-01-04T15:55:00Z')), /base arrêtée/); assert.deepEqual(journal(g), [['bilanSoir', 'erreur']]); assert.equal(alertes(g).length, 1);
});

test('les envois protégés sont les mêmes sur le téléphone et sur le serveur', () => {
  const src = require('fs').readFileSync(__dirname + '/../app.js', 'utf8').match(/const ENVOIS = (\[[\s\S]*?\]);/)[1];
  assert.deepEqual(eval(src).sort(), Object.keys(pret().g.ENVOIS).sort());
});
