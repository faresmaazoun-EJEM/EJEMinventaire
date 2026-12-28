// Scores d'équipe à partir de janvier 2027 (Scores.gs) : barèmes, causes d'écart, contrôle du samedi, réceptions sans fiche, 4 KPI, prime limitée.
const { test } = require('node:test');
const assert = require('node:assert');
const google = require('./google-simule');
const MAIL = 'depot.ejem@gmail.com', J = (x) => JSON.parse(JSON.stringify(x));

function pret(iso) {
  const g = google(); g.installer(); g.props.ADMIN_KEY = 'K';
  ['mode', 'ss3_mode', 'cc_mode', 'haccp_mode'].forEach((k) => g.setReglage_(k, 'reel'));
  g.frais = () => g.CacheService.getScriptCache().remove('scores27_v1_' + g.HACCP_HORLOGE.slice(0, 7));   // Odoo relu
  g.heure = (d) => { g.HACCP_HORLOGE = d; g.frais(); };
  g.heure(iso || '2027-01-20T09:00:00Z');
  g.odoo.pickings = []; g.odoo.tickets = [];
  const jeton = (pin) => g.appel({ action: 'connexion', email: MAIL, pin }).jeton;
  g.riadh = jeton('11111111'); g.louay = jeton('22222222');
  const s = g.pinAdminEntrer_('4821').jeton; g.admin = (fn, ...args) => g.adminAppel_({ fn, k: 'K', j: s, args });
  g.m = (k, mois) => g.scoresEquipe_(mois || '2027-01').metiers.find((x) => x.k === k);
  g.n = 0;
  g.inv = (o) => { const z = g.emplacement_(o.code || 'SS3'), id = 'INV' + (++g.n); g.ajouter_('Inventaires', { id, emplacement: z.code, emplacement_id: z.id, mode: 'reel', statut: 'termine', debut: o.fin, fin: o.fin, zones: '[]', nom: 'Riadh',
    comptes: JSON.stringify(o.comptes || {}), comptes2: JSON.stringify(o.comptes2 || {}), recap: JSON.stringify({ conformes: o.conformes || 0, ecarts: o.ecarts || [], manquants: o.manquants || [], hors: o.hors || [] }) }); return id; };
  g.cc = (o) => { const id = 'c' + (++g.n); g.ajouter_('ComptagesCibles', { id, site: 'depot', loc: 19, lieu: 'SS3 Central', par: 'Riadh', mode: 'reel', statut: o.ecart ? 'ecart' : 'conforme', q: 1, odoo_q: 1, ecart: 0, ref: 'REF-' + o.pid, ...o }); return id; };
  g.bl = (id, d, plus) => g.odoo.pickings.push({ id, name: 'SH' + id, partner_id: [1, 'CLIENT X'], date_done: d, state: 'done', picking_type_id: 2, ...plus }) && g.frais();
  g.rcp = (id, d, plus) => g.odoo.pickings.push({ id, name: 'RCP' + id, partner_id: [40, 'LARPLAST'], date_done: d, state: 'done', picking_type_id: 1, origin: 'CF1', ...plus }) && g.frais();
  g.ctl = (bl, fin, lignes) => g.ajouter_('Controles', { id: 'x' + bl, bl_id: bl, bl: 'SH' + bl, client: 'CLIENT X', nom: 'Riadh', mode: 'reel', debut: fin, fin, statut: 'conforme', lignes: JSON.stringify(lignes || [{ pid: 1, pointeU: 100, manU: 0 }]) });
  g.toutCompte = () => { g.compteurInventaire_ = () => ({ total: 12, faites: 12, zones: Array.from({ length: 12 }, (_, i) => ({ code: 'SS1', zone: 'Z' + i, fait: true, date: '2027-01-10T09:00:00Z', nom: 'R' })) }); };
  return g;
}
const E = (pid, u, o) => ({ pid, ref: 'REF-' + pid, nom: 'Article ' + pid, compteU: u, odooU: o });

test('décembre 2026 garde l’ancien calcul, janvier 2027 prend le nouveau', () => {
  const g = pret();
  assert.equal(g.scoresEquipe_('2026-12').regle, undefined); assert.equal(g.scoresEquipe_('2026-12').metiers[0].criteres.length, 3);
  const n = g.scoresEquipe_('2027-01');
  assert.equal(n.regle, '2027'); assert.deepEqual(J(n.metiers.map((m) => m.k)), ['pointage', 'reception', 'inventaire', 'haccp']);
  assert.equal(n.metiers[2].score, 0, '12 zones non comptées : plancher 0');
});

test('inventaire : −15 par zone, un écart ne coûte rien avant la cause, puis −10 si le dépôt en est la cause', () => {
  const g = pret(), vrai = g.compteurInventaire_;
  g.compteurInventaire_ = (m) => { const c = vrai(m); c.zones.forEach((z, i) => { z.fait = i > 1; }); c.faites = c.total - 2; return c; };
  const id = g.inv({ fin: '2027-01-12T09:00:00Z', conformes: 8, ecarts: [E(104, 10, 12)], manquants: [E(105, 0, 5), E(106, 0, 0)] });
  assert.equal(g.m('inventaire').score, 70);
  assert.match(g.m('inventaire').lignes.map((l) => l.a).join(), /en attente de la direction : 2/, 'l’article à 0 dans Odoo n’est pas un écart');
  let r = g.admin('ecart', id + ':104', 'comptage', '', '2027-01').v;
  assert.equal(r.scores.metiers[2].score, 60); assert.equal(r.regles.ecarts.find((e) => e.cle === id + ':104').points, 10);
  g.admin('ecart', id + ':105', 'odoo', '', '2027-01'); assert.equal(g.m('inventaire').score, 60, 'cause Odoo : 0 point');
  g.admin('ecart', id + ':104', 'fournisseur', '', '2027-01'); assert.equal(g.m('inventaire').score, 70, 'décision changée');
  assert.throws(() => g.admin('ecart', id + ':104', 'autre', '', '2027-01'), /Précise/);
  assert.throws(() => g.admin('ecart', id + ':104', 'zzz', '', '2027-01'), /inconnue/);
  assert.throws(() => g.admin('ecart', 'INV9:1', 'odoo', '', '2027-01'), /introuvable/);
});

test('écart trouvé par un comptage ciblé : −25 si l’inventaire du mois le disait juste, −10 sinon, une seule fois', () => {
  const g = pret(); g.toutCompte();
  g.inv({ fin: '2027-01-05T09:00:00Z', conformes: 1, comptes: { 104: { u: 100, n: 1 } } });
  const a = g.cc({ pid: 104, date: '2027-01-08T09:00:00Z', q: 90, odoo_q: 100, ecart: -10 }), b = g.cc({ pid: 105, date: '2027-01-08T09:00:00Z', q: 5, odoo_q: 8, ecart: -3 });
  g.inv({ fin: '2027-01-15T09:00:00Z', ecarts: [E(105, 5, 8)] });   // le même écart, stock pas encore corrigé
  g.cc({ pid: 105, site: 'lac', date: '2027-01-09T09:00:00Z', ecart: -3 }); g.cc({ pid: 101, mode: 'essai', date: '2027-01-09T09:00:00Z', ecart: -3 });
  assert.equal(g.ecartsBruts_().length, 2, 'ni doublon, ni Lac, ni essai');
  g.admin('ecart', 'CC:' + a, 'mouvement', '', '2027-01'); assert.equal(g.m('inventaire').score, 75);
  g.admin('ecart', 'CC:' + b, 'perte', '', '2027-01'); assert.equal(g.m('inventaire').score, 65);
});

test('cause choisie après la clôture : la perte compte dans le mois en cours, jamais deux fois ; un écart de décembre ne coûte rien', () => {
  const g = pret('2027-02-03T09:00:00Z'); g.toutCompte();
  const dec = g.inv({ fin: '2026-12-16T09:00:00Z', ecarts: [E(100, 1, 2)] }), jan = g.inv({ fin: '2027-01-30T09:00:00Z', ecarts: [E(104, 1, 2), E(105, 1, 2)] });
  g.heure('2027-01-31T09:00:00Z'); g.admin('ecart', jan + ':105', 'comptage', '', '2027-01');
  g.heure('2027-02-03T09:00:00Z'); g.cloturerMois_('2027-01', 'test');
  g.admin('ecart', jan + ':104', 'comptage', '', '2027-02'); g.admin('ecart', dec + ':100', 'comptage', '', '2027-02');
  assert.equal(g.m('inventaire', '2027-02').score, 90);
  g.admin('ecart', jan + ':105', 'odoo', '', '2027-02'); g.admin('ecart', jan + ':105', 'comptage', '', '2027-02');
  assert.equal(g.m('inventaire', '2027-02').score, 90, 'déjà compté en janvier');
  assert.equal(JSON.parse(g.trouver_('HaccpRapports', 'mois', '2027-01').scores).metiers[2].score, 90);
});

test('pointage : trois tiers, BL internes, retournés, du jour et d’avant le premier pointage exclus', () => {
  const g = pret();
  g.bl(1, '2027-01-05 08:00:00'); g.ctl(1, '2027-01-05T07:50:00Z', [{ pointeU: 100, manU: 50 }]);
  g.bl(2, '2027-01-06 08:00:00');                                             // oublié
  g.bl(3, '2027-01-06 08:00:00', { partner_id: [9, 'EJEM (DEPOT)'] });          // interne
  g.bl(4, '2027-01-07 08:00:00'); g.rcp(90, '2027-01-08 08:00:00', { return_id: [4, 'SH4'], origin: 'Retour de SH4' });   // retourné
  g.bl(5, '2027-01-20 08:00:00');                                             // aujourd’hui
  g.bl(6, '2027-01-04 08:00:00');                                             // avant le premier pointage
  let p = g.m('pointage');
  assert.deepEqual(J(p.lignes.map((l) => l.p)), ['28 / 33', '33 / 33', '17 / 33']); assert.equal(p.score, 78);
  assert.equal(p.lignes[0].d, 'SH2'); assert.match(p.lignes[2].a, /50 %/);
  g.odoo.tickets = [{ id: 7, ticket_ref: '00050', name: 'Mauvais article livré', create_date: '2027-01-10 08:00:00.123', x_studio_origine_de_la_nc: 'Préparation', x_studio_bl_concerne: [1, 'SH1'], tags: [] },
    { id: 8, ticket_ref: '00051', name: 'Manque', create_date: '2027-01-11 08:00:00', x_studio_origine_de_la_nc: 'Réclamation client', tags: ['Quantité manquante'] },
    { id: 9, ticket_ref: '00052', name: 'Couvercle', create_date: '2027-01-11 08:00:00', x_studio_origine_de_la_nc: 'Réclamation client', tags: ['Fermeture / couvercle'] }];
  g.heure('2027-01-20T10:00:00Z'); assert.equal(g.m('pointage').score, 63, 'origine Préparation = erreur du dépôt ; étiquette seule = à trancher');
  const r = g.admin('ecart', 'TK:8', 'depot', '', '2027-01').v; assert.equal(r.scores.metiers[0].score, 48); assert.equal(r.regles.clients.length, 2);
  g.admin('ecart', 'TK:7', 'non', '', '2027-01'); assert.equal(g.m('pointage').score, 63);
  assert.equal(g.scoresEquipe_('2027-01').kpi[2].v, '1');
  g.odoo.pasTickets = true; g.heure('2027-01-20T11:00:00Z'); assert.equal(g.m('pointage').score, 78, 'tickets illisibles : le reste compte');
  assert.equal(g.scoresEquipe_('2027-01').kpi[2].v, null);
});

test('un BL oublié ne descend jamais sous son tiers ; aucun BL : pas de score', () => {
  const g = pret(); assert.equal(g.m('pointage').score, null);
  g.heure('2027-01-20T09:30:00Z'); g.bl(1, '2027-01-05 08:00:00'); g.ctl(1, '2027-01-05T07:50:00Z');
  for (let i = 10; i < 30; i++) g.bl(i, '2027-01-06 08:00:00');
  assert.equal(g.m('pointage').score, 67);
});

test('réception : −10 sans fiche à la fin du lendemain ouvré, un défaut signalé ne coûte rien', () => {
  const g = pret('2027-01-18T09:00:00Z');   // lundi
  const fiche = (o) => g.ajouter_('Receptions', { id: 'R' + (++g.n), fournisseur_id: 40, fournisseur: 'LARPLAST', debut: o.fin, nom: 'Riadh', ...o });
  g.rcp(1, '2027-01-05 08:00:00'); fiche({ fin: '2027-01-05T10:00:00Z', reception_id: 1, signalement: 'cartons mouillés', nc: 2 });
  g.rcp(2, '2027-01-06 08:00:00', { partner_id: [41, 'AUTRE FOURNISSEUR'] });          // jamais
  g.rcp(3, '2027-01-07 08:00:00'); fiche({ fin: '2027-01-08T10:00:00Z' });             // pas rattachée, même fournisseur
  g.rcp(4, '2027-01-11 08:00:00', { partner_id: [43, 'TARPOFLEX'] }); fiche({ fin: '2027-01-14T10:00:00Z', reception_id: 4 });   // trop tard
  g.rcp(5, '2027-01-16 08:00:00', { partner_id: [44, 'EBCI'] });                       // samedi : jusqu’à lundi soir
  g.rcp(6, '2027-01-12 08:00:00', { partner_id: [2, 'EJEM SHOWROOM'] }); g.rcp(7, '2027-01-12 08:00:00', { return_id: [99, 'SH99'], origin: 'Retour de SH99' });
  const r = g.m('reception'); assert.equal(r.score, 80); assert.equal(r.lignes[0].d, 'AUTRE FOURNISSEUR, TARPOFLEX'); assert.match(r.lignes[1].a, /signalé : 1/);
  const t = g.equipeAccueil_().todo.find((x) => x.type === 'fiche'); assert.equal(t.titre, 'Réception : 1 fiche à faire'); assert.match(t.texte, /EBCI, livraison du 16\/01/);
  g.heure('2027-01-19T09:00:00Z'); assert.equal(g.m('reception').score, 70);
});

test('contrôle du samedi : 5 articles, un par emplacement d’abord, sans quantité d’Odoo ; −2 par article oublié', () => {
  const g = pret('2027-01-08T07:00:00Z'); g.toutCompte();
  g.odoo.quants.push(...[100, 101, 102].map((p, i) => ({ id: 910 + i, product_id: [p, 'x'], location_id: [19, 'SS3'], quantity: 7777 })), { id: 920, product_id: [102, 'C'], location_id: [16, 'SS2BIS'], quantity: 3000 });
  g.heure('2027-01-09T07:00:00Z');
  const a = g.appel({ action: 'accueil', jeton: g.riadh }); assert.ok(a.ok, a.erreur);
  assert.equal(a.samedi.articles.length, 5); assert.equal(a.samedi.points, 2);
  assert.deepEqual([...new Set(a.samedi.articles.map((x) => x.lieu.nom))].sort(), ['SS1', 'SS2', 'SS2 BIS', 'SS3 Central']); assert.equal(new Set(a.samedi.articles.map((x) => x.pid)).size, 5);
  assert.ok(!/7777|96000|"q"|odoo_q/.test(JSON.stringify(a.samedi)));
  assert.equal(a.equipe.todo[0].type, 'samedi'); assert.match(a.equipe.todo[0].titre, /5 articles/);
  assert.equal(g.tirerSamedi_(), false, 'un seul tirage'); assert.equal(g.lire_('ControlesSamedi').length, 5);
  // Un article de SS1 se compte seulement s’il est tiré.
  const s1 = a.samedi.articles.find((x) => x.lieu.nom === 'SS1'), q = g.odoo.quants.find((x) => x.product_id[0] === s1.pid && x.location_id[0] === 5).quantity;
  const c = g.appel({ action: 'cc_compter', jeton: g.riadh, loc: 5, pid: s1.pid, q }); assert.ok(c.ok, c.erreur); assert.equal(c.conforme, true);
  assert.match(g.appel({ action: 'cc_compter', jeton: g.riadh, loc: 5, pid: 105, q: 1 }).erreur, /pas ouvert/);
  assert.equal(g.samediAccueil_().articles.filter((x) => x.etat === 'conforme').length, 1);
  const s2 = a.samedi.articles.find((x) => x.lieu.nom === 'SS2'); g.appel({ action: 'cc_compter', jeton: g.riadh, loc: 15, pid: s2.pid, q: 1 });
  assert.equal(g.samediAccueil_().articles.find((x) => x.pid === s2.pid).etat, 'recompter'); g.appel({ action: 'cc_compter', jeton: g.riadh, loc: 15, pid: s2.pid, q: 1 });
  assert.equal(g.m('inventaire').score, 100, 'rien avant la fin du jour');
  g.heure('2027-01-10T09:00:00Z'); assert.equal(g.m('inventaire').score, 94); assert.equal(g.samediAccueil_(), null);
  assert.equal(g.scoresEquipe_('2027-01').kpi[3].v, '1 sur 2');
  const r = g.admin('samediAnnuler', '2027-01-09', '2027-01').v; assert.equal(r.scores.metiers[2].score, 100); assert.equal(r.regles.samedis.length, 0);
  g.heure('2027-01-09T16:00:00Z'); assert.equal(g.tirerSamedi_(), false, 'annulé : pas de nouveau tirage');
});

test('contrôle du samedi : ni en semaine, ni en décembre, ni en ESSAI, ni après 15 h', () => {
  for (const [d, mode] of [['2027-01-08T07:00:00Z', 'reel'], ['2026-12-26T07:00:00Z', 'reel'], ['2027-01-09T07:00:00Z', 'essai'], ['2027-01-09T15:00:00Z', 'reel']]) {
    const g = pret(d); g.setReglage_('cc_mode', mode); assert.equal(g.tirerSamedi_(), false, d);
  }
});

test('KPI : premier comptage juste, et écart réglé en 3 jours = cause choisie et stock corrigé', () => {
  const g = pret('2027-01-20T09:00:00Z');
  const id = g.inv({ fin: '2027-01-12T09:00:00Z', conformes: 8, ecarts: [E(104, 10, 12)], manquants: [E(105, 0, 5)], comptes2: { 104: { u: 10, n: 1 }, 100: { u: 5, n: 1 } } });
  g.cc({ pid: 101, date: '2027-01-13T09:00:00Z' }); g.cc({ pid: 102, date: '2027-01-13T09:00:00Z', date1: '2027-01-13T08:00:00Z' });
  let k = g.scoresEquipe_('2027-01').kpi; assert.equal(k[0].v, '66,7 %', '8 justes sur 12'); assert.equal(k[1].v, '0 sur 2');
  g.heure('2027-01-14T09:00:00Z'); assert.equal(g.scoresEquipe_('2027-01').kpi[1].v, null, 'moins de 3 jours : pas encore jugé');
  g.odoo.ajustements = [{ product_id: [104, 'E'], date: '2027-01-13 10:00:00', location_id: [19, 'SS3'], location_dest_id: [14, 'Perte'] }];
  g.admin('ecart', id + ':104', 'comptage', '', '2027-01'); g.heure('2027-01-14T09:10:00Z');
  assert.equal(g.scoresEquipe_('2027-01').kpi[1].v, '1 sur 1');
});

test('prime stock : 2 jours au plus si l’inventaire est sous 50, seulement avec les nouvelles règles, jamais au téléphone', () => {
  const g = pret(), sc = (inv, regle) => ({ regle, metiers: [{ k: 'inventaire', score: inv }, { k: 'reception', score: 100 }, { k: 'pointage', score: 100 }, { k: 'haccp', score: 90 }] });
  assert.deepEqual([g.primes_(sc(49, '2027')).stock.jours, g.primes_(sc(49, '2027')).stock.limite], [2, true]);
  assert.equal(g.primes_(sc(50, '2027')).stock.jours, 4); assert.equal(g.primes_(sc(49)).stock.jours, 4); assert.equal(g.primes_(sc(10, '2027')).haccp.jours, 4);
  assert.ok(!/prime|jours de|limite":/i.test(JSON.stringify(g.equipeAccueil_().scores)) && !/prime/i.test(JSON.stringify(g.equipeAccueil_())));
});

test('barème réglable dans l’admin ; Odoo en panne : inventaire et HACCP restent calculés ; journal du mois avec règles et causes, sans stock d’Odoo', () => {
  const g = pret('2027-02-01T06:00:00Z'); g.toutCompte();
  const id = g.inv({ fin: '2027-01-12T09:00:00Z', ecarts: [E(104, 4321, 9876)] }); g.admin('ecart', id + ':104', 'perte', '', '2027-01');
  g.admin('poids', { bareme: { zone: 15, ecart: 20, surprise: 25, cible: 2, bl: 5, client: 15, fiche: 10 }, mois: '2027-01' });
  assert.throws(() => g.admin('poids', { bareme: { zone: 500 } }), /entre 0 et 100/);
  const x = g.odoo.execute; g.odoo.execute = () => { throw new Error('panne'); };
  g.haccpQuotidien('2027-02-01T06:00:00Z');
  const r = g.trouver_('HaccpRapports', 'mois', '2027-01'), s = JSON.parse(r.scores); assert.deepEqual(s.metiers.map((m) => m.score), [null, null, 80, 0]); assert.equal(s.odoo, false);
  const h = g.DriveApp.getFileById(r.pdf_id).getBlob().getDataAsString();
  assert.match(h, /Écarts confirmés et causes/); assert.match(h, /Dépôt : casse ou perte/); assert.match(h, /Contrôles du samedi/); assert.ok(!/9876/.test(h)); assert.ok(!/prime/i.test(h));
  g.odoo.execute = x; g.rcp(1, '2027-01-05 08:00:00'); assert.equal(g.admin('equipe', '2027-01').v.scores.metiers[1].score, 90, 'recalculé dans l’admin quand Odoo répond');
});
