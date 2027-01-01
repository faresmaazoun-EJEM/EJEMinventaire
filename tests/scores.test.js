// Scores d'équipe à partir de janvier 2027 (Scores.gs) : barèmes, causes d'écart, réceptions sans fiche, 4 KPI, prime limitée.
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
  g.toutCompte = () => { g.compteurInventaire_ = () => ({ total: 12, faites: 12, limite: 27, zones: Array.from({ length: 12 }, (_, i) => ({ code: 'SS1', zone: 'Z' + i, fait: true, date: '2027-01-10T09:00:00Z', nom: 'R' })) }); };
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

test('inventaire : part de 0, monte à chaque zone, −15 par zone manquante seulement après le 27', () => {
  const g = pret(), vrai = g.compteurInventaire_; let faites = 0;
  g.compteurInventaire_ = (m) => { const c = vrai(m); c.zones.forEach((z, i) => { z.fait = i < faites; z.ouvert = false; }); c.faites = faites; return c; };
  assert.equal(g.compteurInventaire_('2027-01').total, 12);
  const suite = (n) => n.map((k) => { faites = k; return g.m('inventaire').score; });
  assert.deepEqual(suite([0, 1, 6, 11, 12]), [0, 8, 50, 92, 100]);
  g.heure('2027-01-27T09:00:00Z'); assert.deepEqual(suite([10]), [83], 'le 27 compte encore');
  g.heure('2027-01-28T09:00:00Z'); assert.deepEqual(suite([0, 7, 9, 10, 11, 12]), [0, 0, 30, 53, 77, 100]);
  g.heure('2027-02-02T09:00:00Z'); assert.deepEqual(suite([10]), [53], 'mois terminé');
});

test('inventaire : une zone avec un écart rapporte 0 jusqu’au recomptage juste, quelle que soit la cause ; −15 après le 27', () => {
  const g = pret(), part = (inv, zone, comptes) => g.ajouter_('Parts', { id: inv + zone, inventaire_id: inv, zone, nom: 'Riadh', statut: 'terminee', debut: '2027-01-12T08:00:00Z', fin: '2027-01-12T09:00:00Z', comptes: JSON.stringify(comptes) });
  const id = g.inv({ code: 'SS1', fin: '2027-01-12T09:00:00Z', comptes: { 104: { u: 10, n: 1 }, 103: { u: 5, n: 1 } }, ecarts: [E(104, 10, 12)], manquants: [E(106, 0, 0)] });
  part(id, 'A', { 103: { u: 5, n: 1 } }); part(id, 'B', { 104: { u: 10, n: 1 } }); part(id, 'C', {});
  assert.equal(g.m('inventaire').score, 17, '2 zones justes sur 12 ; un article à 0 dans Odoo n’est pas un écart');
  const l = g.appel({ action: 'accueil', jeton: g.riadh }).recompter;
  assert.deepEqual(J(l.map((x) => [x.pid, x.lieu.nom, x.zone])), [[104, 'SS1', 'B']]); assert.ok(!/12|"q"|ecart|odooU/.test(JSON.stringify([l[0].ref, l[0].nom, Object.keys(l[0])])), 'ni quantité ni écart au téléphone');
  g.admin('ecart', id + ':104', 'odoo', '', '2027-01'); assert.equal(g.m('inventaire').score, 17, 'la cause ne change rien');
  g.cc({ loc: 5, pid: 104, date: '2027-01-13T09:00:00Z', ecart: -2 }); assert.equal(g.m('inventaire').score, 17, 'recompté, toujours en écart');
  g.cc({ loc: 5, pid: 104, date: '2027-01-14T09:00:00Z' }); assert.equal(g.m('inventaire').score, 25, 'recompté juste'); assert.equal(g.recomptages_().length, 0);
  g.cc({ loc: 5, pid: 103, date: '2027-01-15T09:00:00Z', ecart: 1 }); assert.equal(g.m('inventaire').score, 17, 'un comptage ciblé en écart retire la zone');
  assert.match(g.m('inventaire').lignes.map((x) => x.a + x.d).join(), /Zones avec écart : 1SS1 A/);
  assert.throws(() => g.admin('ecart', id + ':104', 'autre', '', '2027-01'), /Précise/); assert.throws(() => g.admin('ecart', id + ':104', 'zzz', '', '2027-01'), /inconnue/); assert.throws(() => g.admin('ecart', 'INV9:1', 'odoo', '', '2027-01'), /introuvable/);
});

test('après le 27 : −15 par zone avec écart ou jamais clôturée, 12 zones dont 2 avec écart donnent 53', () => {
  const g = pret('2027-01-28T09:00:00Z'); g.compteurInventaire_ = () => ({ total: 12, faites: 12, limite: 27, zones: ['SS1', 'SS2', 'SS2BIS', 'SS3'].flatMap((code) => ['A', 'B', 'C'].map((zone) => ({ code, zone, fait: true, ouvert: false }))) });
  g.inv({ code: 'SS1', fin: '2027-01-12T09:00:00Z', manquants: [E(104, 0, 5)] }); g.cc({ pid: 105, date: '2027-01-12T09:00:00Z', ecart: -1 });
  assert.equal(g.m('inventaire').score, 53);
  const c = g.compteurInventaire_(); c.zones[5].ouvert = true; g.compteurInventaire_ = () => JSON.parse(JSON.stringify(c)); assert.equal(g.m('inventaire').score, 30, 'inventaire laissé ouvert');
  g.heure('2027-01-27T09:00:00Z'); assert.equal(g.m('inventaire').score, 83, 'le 27, encore rien de retiré');
});

test('à recompter : seulement depuis janvier 2027, le dernier comptage décide, le Lac et l’essai ne comptent pas', () => {
  const g = pret(); g.inv({ fin: '2026-12-16T09:00:00Z', ecarts: [E(100, 1, 2)] });
  g.inv({ fin: '2027-01-05T09:00:00Z', ecarts: [E(104, 1, 2)] }); g.inv({ fin: '2027-01-15T09:00:00Z', comptes: { 104: { u: 2, n: 1 } }, ecarts: [E(105, 5, 8)] });
  g.cc({ pid: 101, site: 'lac', loc: 21, date: '2027-01-09T09:00:00Z', ecart: -3 }); g.cc({ pid: 102, mode: 'essai', date: '2027-01-09T09:00:00Z', ecart: -3 });
  assert.deepEqual(J(g.recomptages_().map((e) => e.pid)), [105]); assert.equal(g.recomptages_('2027-02').length, 0);
});

test('recompter au SS1 depuis la liste : accepté pour cet article seulement, mail d’alerte puis stock confirmé', () => {
  const g = pret(); const q = g.odoo.quants.find((x) => x.location_id[0] === 5), pid = q.product_id[0], juste = g.odoo.quants.filter((x) => x.location_id[0] === 5 && x.product_id[0] === pid).reduce((s, x) => s + x.quantity, 0);
  const compter = (n, p) => g.appel({ action: 'cc_compter', jeton: g.riadh, loc: 5, pid: p || pid, q: n });
  assert.match(compter(juste).erreur || '', /pas ouvert/);
  g.inv({ code: 'SS1', fin: '2027-01-12T09:00:00Z', ecarts: [E(pid, 1, 2)] });
  assert.equal(compter(juste + 1).recompter, true); assert.equal(compter(juste + 1).conforme, false); assert.match(g.mails.at(-1).subject, /ÉCART confirmé.*au SS1/);
  assert.equal(compter(juste).conforme, true); assert.equal(g.recomptages_().length, 0); assert.match(compter(juste).erreur || '', /pas ouvert/);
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
  assert.deepEqual(J(p.lignes.map((l) => l.p)), ['12 / 33', '17 / 33', '17 / 33']); assert.equal(p.score, 45, 'rien n’est donné d’avance : 1 BL pointé sur 2');
  assert.equal(p.lignes[0].d, 'SH2'); assert.match(p.lignes[2].a, /50 %/);
  g.odoo.tickets = [{ id: 7, ticket_ref: '00050', name: 'Mauvais article livré', create_date: '2027-01-10 08:00:00.123', x_studio_origine_de_la_nc: 'Préparation', x_studio_bl_concerne: [1, 'SH1'], tags: [] },
    { id: 8, ticket_ref: '00051', name: 'Manque', create_date: '2027-01-11 08:00:00', x_studio_origine_de_la_nc: 'Réclamation client', tags: ['Quantité manquante'] },
    { id: 9, ticket_ref: '00052', name: 'Couvercle', create_date: '2027-01-11 08:00:00', x_studio_origine_de_la_nc: 'Réclamation client', tags: ['Fermeture / couvercle'] }];
  g.heure('2027-01-20T10:00:00Z'); assert.equal(g.m('pointage').score, 30, 'origine Préparation = erreur du dépôt ; étiquette seule = à trancher');
  const r = g.admin('ecart', 'TK:8', 'depot', '', '2027-01').v; assert.equal(r.scores.metiers[0].score, 28); assert.equal(r.regles.clients.length, 2);
  g.admin('ecart', 'TK:7', 'non', '', '2027-01'); assert.equal(g.m('pointage').score, 30);
  assert.equal(g.scoresEquipe_('2027-01').kpi[2].v, '1');
  g.odoo.pasTickets = true; g.heure('2027-01-20T11:00:00Z'); assert.equal(g.m('pointage').score, 45, 'tickets illisibles : le reste compte');
  assert.equal(g.scoresEquipe_('2027-01').kpi[2].v, null);
});

test('un BL oublié ne descend jamais sous son tiers ; aucun BL : pas de score', () => {
  const g = pret(); assert.equal(g.m('pointage').score, null);
  g.heure('2027-01-20T09:30:00Z'); g.bl(1, '2027-01-05 08:00:00'); g.ctl(1, '2027-01-05T07:50:00Z');
  for (let i = 10; i < 30; i++) g.bl(i, '2027-01-06 08:00:00');
  assert.equal(g.m('pointage').score, 35);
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
  const r = g.m('reception'); assert.equal(r.score, 30, '2 fiches sur 4 : 50, moins 2 × 10'); assert.equal(r.lignes[2].d, 'AUTRE FOURNISSEUR le 06/01, TARPOFLEX le 11/01');
  assert.deepEqual(J(r.livraisons.map((x) => x.etat)), ['oubli', 'faite', 'retard', 'afaire']); assert.deepEqual([r.compteurs.n, r.compteurs.avec], [5, 3]);
  const t = g.equipeAccueil_().todo.find((x) => x.type === 'fiche'); assert.equal(t.titre, 'Réception : 1 fiche à faire'); assert.match(t.texte, /EBCI, livraison du 16\/01/);
  g.heure('2027-01-19T09:00:00Z'); assert.equal(g.m('reception').score, 10);
});

test('aucun article choisi par l’appli le samedi ; les comptages ciblés demandés donnent le 4e KPI', () => {
  const g = pret('2027-01-09T07:00:00Z'); g.toutCompte();
  const a = g.appel({ action: 'accueil', jeton: g.riadh }); assert.ok(a.ok, a.erreur); assert.equal(a.samedi, undefined); assert.ok(!/samedi/i.test(JSON.stringify(a.equipe)));
  assert.equal(g.scoresEquipe_('2027-01').kpi[3].v, null);
  g.cc({ pid: 101, date: '2027-01-08T09:00:00Z' }); g.cc({ pid: 102, date: '2027-01-08T09:00:00Z', statut: 'ecart', ecart: -2 });
  const k = g.scoresEquipe_('2027-01').kpi[3]; assert.equal(k.nom, 'Comptages ciblés conformes'); assert.equal(k.v, '1 sur 2');
});

test('réception livrée en plusieurs fois : la première fiche compte, les suivantes ne la mettent pas en retard', () => {
  const g = pret('2027-01-12T09:00:00Z'); g.rcp(1, '2027-01-05 08:00:00');
  ['2027-01-09', '2027-01-05', '2027-01-07'].forEach((d, i) => g.ajouter_('Receptions', { id: 'M' + i, fournisseur_id: 40, fournisseur: 'LARPLAST', debut: d + 'T10:00:00Z', fin: d + 'T10:00:00Z', nom: 'Riadh', reception_id: 1 }));
  assert.equal(g.m('reception').score, 100);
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
  const id = g.inv({ code: 'SS1', fin: '2027-01-12T09:00:00Z', ecarts: [E(104, 4321, 9876)] }); g.admin('ecart', id + ':104', 'perte', '', '2027-01');
  g.admin('poids', { bareme: { zone: 15, bl: 5, client: 15, fiche: 10 }, mois: '2027-01' });
  assert.throws(() => g.admin('poids', { bareme: { zone: 500 } }), /entre 0 et 100/);
  const x = g.odoo.execute; g.odoo.execute = () => { throw new Error('panne'); };
  g.haccpQuotidien('2027-02-01T06:00:00Z');
  const r = g.trouver_('HaccpRapports', 'mois', '2027-01'), s = JSON.parse(r.scores); assert.deepEqual(s.metiers.map((m) => m.score), [null, null, 77, 0]); assert.equal(s.odoo, false);
  const h = g.DriveApp.getFileById(r.pdf_id).getBlob().getDataAsString();
  assert.match(h, /Écarts confirmés et causes/); assert.match(h, /Dépôt : casse ou perte/); assert.ok(!/samedi/i.test(h.slice(h.indexOf('Écarts confirmés'), h.indexOf('6. HACCP')))); assert.ok(!/9876/.test(h)); assert.ok(!/prime/i.test(h));
  g.odoo.execute = x; g.rcp(1, '2027-01-05 08:00:00'); assert.equal(g.admin('equipe', '2027-01').v.scores.metiers[1].score, 0, 'recalculé dans l’admin quand Odoo répond');
});

test('réceptions d’avant la première fiche réelle : ni −10, ni dans « réceptions avec fiche » de décembre', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-28T09:00:00Z') });
  const g = pret('2026-12-28T09:00:00Z'), fiche = (d, mode, id) => g.ajouter_('Receptions', { id: 'D' + d + id, fournisseur_id: 40, fournisseur: 'LARPLAST', debut: d + 'T10:00:00Z', fin: d + 'T10:00:00Z', nom: 'Riadh', mode, reception_id: id, score: 80 });
  g.rcp(1, '2026-12-03 08:00:00'); g.rcp(2, '2026-12-14 08:00:00'); fiche('2026-12-14', 'essai', 2);
  g.rcp(3, '2026-12-15 08:00:00'); fiche('2026-12-15', 'reel', 3); g.rcp(4, '2026-12-21 08:00:00', { partner_id: [43, 'TARPOFLEX'] });
  assert.equal(g.debutReception_(), '2026-12-15');
  assert.deepEqual(J(g.sansFiche_(g.odooScores_('2026-12')).manque.map((p) => p.f)), ['TARPOFLEX']);
  const k = g.kpi_(1).mois[0].k4; assert.deepEqual([k.n, k.t, k.v], [1, 2, 50]);
  g.CacheService.getScriptCache().remove('kpi_eq_v1_2026-12');
  assert.equal(g.scoresEquipe_('2026-12').metiers[1].criteres[0].v, 50);
});

test('une fiche par livraison : même fournisseur le même jour, réception annulée puis refaite ; deux jours = deux livraisons', () => {
  const g = pret('2027-01-20T09:00:00Z'), fiche = (o) => g.ajouter_('Receptions', { id: 'R' + (++g.n), fournisseur_id: 40, fournisseur: 'LARPLAST', debut: o.fin, nom: 'Riadh', mode: 'reel', reception: 'RCP' + o.reception_id, ...o });
  g.rcp(1, '2027-01-05 08:00:00'); g.rcp(2, '2027-01-05 09:00:00'); fiche({ fin: '2027-01-05T10:00:00Z', reception_id: 2 });   // une fiche, deux réceptions
  g.rcp(3, '2027-01-07 08:00:00'); fiche({ fin: '2027-01-07T10:00:00Z', reception_id: 999 });                                  // fiche sur la réception annulée
  g.rcp(4, '2027-01-08 08:00:00');                                                                                             // autre jour : oubli
  const r = g.m('reception'); assert.equal(r.compteurs.n, 3); assert.equal(r.compteurs.avec, 2); assert.equal(r.score, 57, '66,7 − 10');
  assert.deepEqual(J(r.livraisons.map((x) => [x.ns.join('+'), x.etat, x.par])), [['RCP1+RCP2', 'faite', 'RCP2'], ['RCP3', 'faite', 'RCP999'], ['RCP4', 'oubli', '']]);
  const sf = g.sansFiche_({ rec: [{ id: 4, n: 'RCP4', f: 'LARPLAST', fid: 40, d: '2027-01-08T08:00:00.000Z' }] }); assert.equal(sf.manque[0].n, 'RCP4'); assert.equal(sf.afaire.length, 0);
});

test('réception : exemple de Fares, 19 fiches sur 20 et 36 codes sur 40 = 83 ; note des fournisseurs à part', () => {
  const g = pret('2027-01-30T09:00:00Z');
  for (let i = 1; i <= 20; i++) {
    g.rcp(i, '2027-01-12 08:00:00', { partner_id: [100 + i, 'F' + i] });
    if (i > 1) g.ajouter_('Receptions', { id: 'R' + i, fournisseur_id: 100 + i, fournisseur: 'F' + i, fin: '2027-01-12T10:00:00Z', nom: 'Riadh', mode: 'reel', reception_id: i, score: 88,
      detail: JSON.stringify(i === 2 ? [{ pid: 1, ref: 'A', pcb: 10, upp: 100, cb: { att: Array(40).fill('carton'), ok: Array(36).fill('carton'), manque: [], colle: [] } }] : i === 3 ? [{ pid: 105, ref: 'REF-F', nom: 'Article F', pcb: 200, upp: 0, cb: { att: [], ok: [], manque: ['palette'], colle: [] } }] : []) });
  }
  const r = g.m('reception'); assert.equal(r.score, 83); assert.deepEqual(J(r.lignes.map((l) => l.p)), ['+48', '+45', '−10']); assert.equal(r.res, '19 fiches sur 20, codes-barres 90 %');
  assert.deepEqual(J(r.compteurs), { n: 20, avec: 19, ok: 36, att: 40, qualite: 90, note: 88, fiches: 19 });
  assert.deepEqual(J(r.creer[0].m), ['code palette', 'unités par palette']);
  assert.deepEqual(J(g.admin('equipe', '2027-01').v.regles.creer.map((x) => [x.ref, x.m])), [['REF-F', ['code palette']]], 'unités par palette remplies dans Odoo depuis');
  assert.deepEqual(J(g.equipeAccueil_().scores[1].compteurs), J(r.compteurs));
});

test('codes-barres : attendus selon la quantité, contrôlés avec Odoo par le relais', () => {
  const g = pret(), c = (q, pcb, upp, codes) => J(g.codesAttendus_(g.colisage_(q, pcb, upp), codes)), T = { carton: ['a'], palette: ['b'] };
  assert.deepEqual(c(20000, 1000, 20000, T), { att: ['carton', 'palette'], manque: [] });
  assert.deepEqual(c(19000, 1000, 20000, T), { att: ['carton'], manque: [] }, 'pas de palette complète');
  assert.deepEqual(c(500, 1000, 20000, T), { att: [], manque: [] }, 'moins d’un carton');
  assert.deepEqual(c(20000, 0, 0, T), { att: ['carton'], manque: [] }, 'colisage inconnu : carton seul');
  assert.deepEqual(c(20000, 1000, 20000, { carton: ['a'], palette: [] }), { att: ['carton'], manque: ['palette'] });
  const r = g.appel({ action: 'rec_codes', jeton: g.riadh, pids: [104, 105] }); assert.ok(r.ok, r.erreur);
  assert.deepEqual(J(r.codes), { 104: { carton: ['6191111111111'], palette: ['Palette de 20 cartons E'] }, 105: { carton: ['Carton de 200 F'], palette: [] } }, 'le sac de 25 ne prouve pas le carton');
  const F = g.FICHE_RECEPTION, rep = {}; F.blocs.forEach((b) => b.lignes.forEach((l) => { rep[l[0]] = { v: 'C' }; }));
  const q = { fournisseur: { id: 40, nom: 'LARPLAST' }, reponses: rep, photos: [{ id: 'd', type: 'doc' }].concat(['etiquette', 'produit', 'palette'].map((t) => ({ id: t, type: t, produit: 1 }))),
    produits: { 1: { pid: 104, qte: 20000, codes: { carton: ' 6191111111111 ', palette: 'faux' }, colle: ['carton', 'palette'] } } };
  const fiche = () => g.verifierFiche_(F, q, g.infosArticles_(q.produits));
  assert.throws(fiche, /Produit 1 : bipe le code-barres de la palette .*rouvre-la/, 'sans bip ni motif : la fiche ne passe pas, même depuis une ancienne version');
  q.produits[1].sans = { palette: 'toString' }; assert.throws(fiche, /bipe le code-barres/, 'motif inconnu');
  q.produits[1].sans = { palette: 'illisible', carton: 'camera' };
  const d = g.verifierFiche_(F, q, g.infosArticles_(q.produits)).detail[0];
  assert.deepEqual(J(d.cb), { att: ['carton', 'palette'], manque: [], ok: ['carton'], colle: ['carton'], sans: { palette: 'illisible' } }, 'un motif ne donne pas le point');
  assert.deepEqual(J(g.SANS_BIP), require('../logique.js').SANS_BIP);
  assert.match(g.tableProduits_([d]), /carton : bipé \(étiquette EJEM collée\)/); assert.match(g.tableProduits_([d]), /palette : pas bipé \(Étiquette illisible ou abîmée\)/);
});

test('HACCP : 3 points par photo, anomalie corrigée en 7 jours (celles de Fares aussi) et économie ; −5 en retard ; décembre inchangé', () => {
  const g = pret('2027-01-28T09:00:00Z'), ano = (id, source, date, cor) => g.ajouter_('HaccpAnomalies', { id, mois: '2027-01', source, date, corrige_le: cor || '', statut: cor ? 'done' : 'open', zone: 'Z', note: 'n', corrige_id: '1', corrige_nom: 'R', genre: 'anomalie' });
  const iso = g.pointsIso_(); g.photosDuMois_ = () => Object.fromEntries(iso.map((p) => [p[0], { derniere: { eff: 'v', magasinier_id: '1', nom: 'R' } }]));
  assert.equal(g.scoreMois_('2027-01').score, 69);
  ano('A1', 'equipe', '2027-01-05T09:00:00Z', '2027-01-08T09:00:00Z'); ano('A2', 'qualite', '2027-01-05T09:00:00Z', '2027-01-06T09:00:00Z'); ano('A3', 'qualite', '2027-01-05T09:00:00Z', '2027-01-20T09:00:00Z');
  const h = g.m('haccp'); assert.equal(h.score, 70, '69 + 2 × 3 − 5'); assert.deepEqual(J(h.lignes.map((l) => l.p)), ['+69', '+6', '0', '−5']);
  assert.equal(g.scoreMois_('2026-12').blocs.pts.anoQ, 2); assert.equal(g.scoreMois_('2026-12').score, 50);
});
