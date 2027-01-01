const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), vm = require('vm');
const L = {}; vm.createContext(L); vm.runInContext(fs.readFileSync(__dirname + '/../apps-script/Logique.gs', 'utf8'), L);

test('nom de fichier : CODE_vNN_Titre.pdf', () => {
  assert.deepEqual({ ...L.lireNomFichier_('PRO-ACH-01_v01_Selection et evaluation des fournisseurs.pdf') }, { code: 'PRO-ACH-01', version: '01', titre: 'Selection et evaluation des fournisseurs' });
  assert.deepEqual({ ...L.lireNomFichier_('EN-QUA-05_v04_projet.pdf') }, { code: 'EN-QUA-05', version: '04', titre: '' });
  assert.equal(L.lireNomFichier_('MAN-01_v04.pdf').code, 'MAN-01');
  assert.deepEqual({ ...L.lireNomFichier_('MAN-HACCP-01_v02_Manuel et etude HACCP.pdf') }, { code: 'MAN-HACCP-01', version: '02', titre: 'Manuel et etude HACCP' });
  assert.equal(L.lireNomFichier_('facture.pdf'), null);
  assert.equal(L.lireNomFichier_('PRO-ACH-01_v1.pdf'), null, 'version sur 2 chiffres');
  assert.equal(L.lireNomFichier_('PRO-ACH-01_v01.docx'), null);
});

test('chaque document rangé dans un menu a un code que le dépôt accepte, sans doublon', () => {
  const codes = L.PROCESSUS.flatMap((p) => [...p.docs]);
  codes.forEach((c) => assert.equal(L.lireNomFichier_(c + '_v01_Titre.pdf')?.code, c));
  assert.equal(new Set(codes).size, codes.length);
  assert.equal(codes.length, 16); assert.equal(L.PROCESSUS.flatMap((p) => [...p.kpi]).length, 19);
  Object.keys(L.RETIRES).forEach((c) => { assert.ok(!codes.includes(c), c); assert.ok(codes.includes(L.RETIRES[c][1]), c); assert.ok(L.PROCESSUS.some((p) => p.id === L.RETIRES[c][0])); });
});

test('un document supprimé reste visible jusqu\'à l\'approbation de la version qui le remplace', () => {
  const d = (code, version, statut) => ({ code, version, statut }), voir = (l) => [...L.sansRetires_(l).map((x) => x.code)];
  const avant = [d('PRO-LOG-03', '03', 'approuve'), d('PRO-LOG-01', '05', 'approuve'), d('PRO-LOG-01', '06', 'attente')];
  assert.deepEqual(voir(avant), ['PRO-LOG-03', 'PRO-LOG-01', 'PRO-LOG-01']); assert.deepEqual([...L.anciens_(avant).log], ['PRO-LOG-03']);
  const apres = [avant[0], d('PRO-LOG-01', '06', 'approuve')]; assert.deepEqual(voir(apres), ['PRO-LOG-01']); assert.equal(L.anciens_(L.sansRetires_(apres)).log, undefined);
  assert.deepEqual(voir([d('PRO-LOG-03', '03', 'approuve'), d('PRO-LOG-01', '10', 'approuve')]), ['PRO-LOG-01'], 'une version plus récente compte aussi');
});

test('état, variation et libellés des indicateurs', () => {
  assert.deepEqual([L.etatKpi_(80, 75), L.etatKpi_(75, 75), L.etatKpi_(57, 75), L.etatKpi_(null, 75), L.etatKpi_(0, 75)], ['atteint', 'atteint', 'sous', 'vide', 'sous']);
  assert.deepEqual([L.variation_(80, 79.2), L.variation_(57, 60), L.variation_(57, null), L.variation_(null, 60), L.variation_(50, 50)], [0.8, -3, null, null, 0]);
  assert.equal(L.variation_(0.094, 0.061, 3), 0.033); assert.deepEqual([L.etatKpi_(0.094, 0.09, true), L.etatKpi_(0.09, 0.09, true)], ['sous', 'atteint']);
  assert.deepEqual([L.signe_(0.8), L.signe_(-3), L.signe_(0), L.signe_(null)], ['+0,8 pt', '−3 pt', 'stable', 'première mesure']);
  assert.deepEqual([L.pc_(79.5), L.pc_(null), L.pc_(0)], ['79,5 %', 'à mesurer', '0 %']);
});

test('cloche : documents en attente, KPI sous la cible, alertes anciennes', () => {
  const docs = [{ code: 'PRO-ACH-01', version: '01', statut: 'attente' }, { code: 'EN-QUA-05', version: '04', statut: 'approuve' }];
  const kpis = [{ processus: 'Achats', nom: 'Livraisons à l\'heure', v: 57, cible: 75 }, { processus: 'Achats', nom: 'Classés A', v: null, cible: 51 }, { processus: 'Achats', nom: 'Conformité', v: 90, cible: 75 }];
  const n = L.notifications_(docs, kpis, 3);
  assert.deepEqual(n.map((x) => x.t), ['appro', 'kpi', 'nc']);
  assert.match(n[0].txt, /^1 document attend .* PRO-ACH-01 v01\.$/);
  assert.match(n[1].txt, /57 %, sous la cible de 75 %/);
  assert.match(n[2].txt, /3 alertes qualité sans actions correctives après 15 jours/);
  assert.equal(L.notifications_([], [{ v: null, cible: 51 }], 0).length, 0, 'un KPI pas encore mesuré ne sonne pas');
});

test('structure : 5 processus, 2 rubriques transverses, 4 KPI Achats avec les cibles 2027', () => {
  assert.deepEqual(L.PROCESSUS.filter((p) => !p.transverse).map((p) => p.nom), ['Direction', 'Achats', 'Logistique', 'Commercial', 'Ressources humaines']);
  assert.deepEqual(L.PROCESSUS.filter((p) => p.transverse).map((p) => p.nom), ['HACCP', 'Non-conformités']);
  const a = L.PROCESSUS.find((p) => p.id === 'ach');
  assert.deepEqual(a.kpi.map((k) => [k.k, k.cible]), [['classesA', 51], ['conformite', 90], ['ponctualite', 75], ['attestations', 95]]);
});

test('échéances : compteur, paliers J-60, J-30, J-15, cloche', () => {
  const j = (jour) => L.echeances_({}, jour)[0].j;
  assert.equal(j('2026-12-22'), 99); assert.equal(j('2027-01-30'), 60); assert.equal(j('2027-03-01'), 30); assert.equal(j('2027-03-16'), 15); assert.equal(j('2027-04-02'), -2);
  assert.deepEqual([99, 61, 60, 31, 30, 16, 15, 0, -1].map(L.palier_), [0, 0, 60, 60, 30, 30, 15, 15, 0]);
  assert.deepEqual([99, 0, -2].map(L.compteur_), ['J-99', 'Aujourd\'hui', 'Retard de 2 j']);
  const n = (faits, jour) => L.notifications_([], [], 0, L.echeances_(faits, jour)).length;
  assert.equal(n({}, '2026-12-22'), 0); assert.equal(n({}, '2027-02-10'), 4); assert.equal(n({ contrats: 'x' }, '2027-02-10'), 3);
  assert.equal(new Set(L.ECHEANCES.map((e) => e.k)).size, L.ECHEANCES.length);
  L.ECHEANCES.forEach((e) => assert.ok(L.PROCESSUS.some((p) => p.id === e.p)));
});

test('KPI RH : plan et encadrement', () => {
  const kpi = (faits, eff, jour, annee) => { const r = L.kpiRh_(L.formations_(L.echeances_(faits, jour), eff), ['Jamel', 'Houda', 'Louay', 'Riadh'], annee || 2027); return [r.rhPlan.v, r.rhEncadrement.v]; };
  assert.deepEqual(kpi({}, {}, '2027-01-15'), [null, 75], 'pas encore due : à mesurer');
  assert.deepEqual(kpi({}, {}, '2027-04-01'), [0, 75], 'date passée : 0 %');
  assert.deepEqual(kpi({ formation: 'x' }, { formation: 'oui' }, '2027-02-01'), [100, 75]);
  assert.deepEqual(kpi({ formation: 'x' }, { formation: 'non' }, '2027-04-01'), [100, 75]);
  assert.deepEqual(kpi({ formation: 'x' }, { formation: 'oui' }, '2026-12-24', 2026), [null, 75], 'le plan 2027 ne compte pas en 2026');
  assert.equal(L.kpiRh_([], undefined, 2027).rhEncadrement.v, null, 'Odoo illisible : à mesurer');
  L.FORMATIONS.filter((f) => f.k).forEach((f) => assert.ok(L.ECHEANCES.some((e) => e.k === f.k), f.k));
});

test('plan d\'actions : lignes du classeur, une ligne incomplète est ignorée, un même k partage le « Fait »', () => {
  const a = L.actions_([['pieges', 'Plan des pièges', 'DO', '2027-03-31'], ['', 'x', 'y', '2027-03-31'], ['z', 'x', 'y', '31/03/2027'], ['a2', 'Autre', 'Achats', '2027-06-30']]);
  assert.deepEqual([...a.map((x) => x.k)], ['pieges', 'a2']);
  const ec = L.echeances_({}, '2027-06-01', L.actions_([['ec-1', 'Écart', 'DO', '2027-07-31', 'Oubli']])).pop(); assert.deepEqual([ec.audit, ec.cause, ec.p], [true, 'Oubli', 'actions']);
  const e = L.echeances_({ pieges: 'x' }, '2027-02-10', a);
  assert.deepEqual([...e.filter((x) => x.k === 'pieges').map((x) => [x.p, x.fait].join())], ['haccp,x', 'actions,x']);
  assert.equal(L.notifications_([], [], 0, L.echeances_({}, '2027-02-10', a)).length, 4, 'plan des pièges : une seule notification');
});

test('KPI Direction : à mesurer avant la date, retard compté, année suivante', () => {
  const act = L.actions_([['a1', 'A', 'DO', '2027-03-31'], ['a2', 'B', 'DO', '2027-06-30']]);
  const kpi = (faits, jour, annee) => L.kpiDir_(L.echeances_(faits, jour, act), annee || 2027).dirActions.v;
  assert.equal(kpi({}, '2027-01-15'), null); assert.equal(kpi({}, '2027-07-01'), 0);
  assert.equal(kpi({ a1: 'x', audit27rh: 'x' }, '2027-07-01'), 50, 'les audits ne comptent pas ici');
  assert.equal(kpi({ a1: 'x' }, '2028-01-10', 2028), 0, 'ce qui n\'a jamais été fait en 2027 compte encore');
  assert.equal(kpi({ a1: 'x' }, '2026-12-24', 2026), null);
});

test('objectifs atteints : part des indicateurs mesurés, sans se compter lui-même', () => {
  const o = (s) => ({ ...L.objectifs_(s) });
  assert.deepEqual(o({}), { v: null, n: 0, t: 0 });
  assert.deepEqual(o({ achats: { classesA: { v: 60 }, conformite: { v: 10 } }, log: { logNuisibles: { v: 0 }, logErreurs: { v: 2 } }, dir: { dirActions: { v: 100 }, dirObjectifs: { v: 100 } } }), { v: 60, n: 3, t: 5 });
});

test('À faire : chaque tâche une fois, une ligne groupée attend ses étapes', () => {
  const act = L.actions_([['risque02', 'Plan et rappel', 'Responsable Logistique, Responsable RH', '2027-03-31'], ['rappel', 'Test', 'DO & Qualité', '2027-06-30'], ['r1', 'Attestations', 'Responsables Achats', '2027-12-31']]);
  const fiches = L.fichesTaches_([['risque02', '', '', '', '', '', '', '', '', '', 'pieges,formation', ''], ['r1', 'Attestations à obtenir', '', '', '', '', 'A | B', '', '', '', '', 'attestations'], ['tq-x', 'Organisme', 'Fares', '2027-01-31'], ['', 'vide']]);
  const go = (faits, plus) => L.taches_({ jour: '2027-01-02', docs: [], echeances: L.echeances_(faits, '2027-01-02', act), formations: L.formations_(L.echeances_(faits, '2027-01-02', act), {}, {}), fiches, faits, ouvertes: { alertes: [], tickets: [] }, anciennes: 0,
    kpis: [{ p: 'ach', processus: 'Achats', k: 'attestations', nom: 'Attestations', cible: 95, v: 80 }, { p: 'log', processus: 'Logistique', k: 'logBph', nom: 'Contrôles', cible: 80, v: 0, n: 0, t: 23 }, { p: 'dir', processus: 'Direction', k: 'dirObjectifs', nom: 'O', cible: 90, v: 50 }], ...plus });
  const k = (l) => [...l.map((x) => x.k)], t = go({});
  assert.equal(new Set(k(t)).size, t.length, 'pas de doublon');
  assert.ok(!k(t).includes('risque02') && k(t).includes('pieges')); assert.ok(!k(t).includes('kpi-attestations') && !k(t).includes('kpi-dirObjectifs'));
  const b = t.find((x) => x.k === 'kpi-logBph'); assert.deepEqual([b.date, b.qui.join(), b.auto], ['2027-01-31', 'Riadh', true]);
  const r = t.find((x) => x.k === 'r1'); assert.deepEqual([r.t, r.qui.join(), r.e.join()], ['Attestations à obtenir', 'Mariem,Houda', 'A,B']);
  const f = go({ pieges: 'x', formation: 'x', r1: 'x' }); assert.ok(k(f).includes('risque02') && k(f).includes('suite-formation') && k(f).includes('kpi-attestations'));
  const o = go({}, { ouvertes: { odoo: 'https://o', alertes: null, tickets: [{ id: 5, nom: '5', objet: '', le: '2026-11-13', etape: '', qui: 'SARRA' }] }, anciennes: 2 });
  const c = o.find((x) => x.k === 'ticket-5'); assert.deepEqual([c.j, c.qui.join(), c.url], [-20, 'Asma,Ibtissem', 'https://o/odoo/helpdesk.ticket/5']); assert.ok(k(o).includes('anciennes'));
  assert.deepEqual([...L.personnes_('Responsables Logistique et Commercial')], ['Asma', 'Ibtissem', 'Riadh']); assert.deepEqual([...L.personnes_('Cabinet X')], ['Cabinet X']);
});

test('À faire : délais de PRO-MAN-02 v09', () => {
  const t = L.taches_({ jour: '2027-01-02', docs: [], echeances: [], formations: [], kpis: [], fiches: [], faits: {}, anciennes: 0, ouvertes: { odoo: '',
    alertes: [{ id: 1, nom: 'A', le: '2026-12-25', etape: 'Déclarée', qui: '' }, { id: 2, nom: 'B', le: '2026-12-01', etape: "Vérification de l'efficacité", verif: '2027-01-14', qui: '' }, { id: 3, nom: 'C', le: '2026-12-01', etape: 'Vérification de l’efficacité', verif: '', qui: '' }],
    tickets: [{ id: 1, nom: 'T', le: '2026-12-25', etape: '', qui: '' }, { id: 2, nom: 'U', le: '2026-12-25', etape: '', qui: '', urgent: true }] } });
  const d = (k) => t.find((x) => x.k === k).date;
  assert.deepEqual(['alerte-1', 'alerte-2', 'alerte-3', 'ticket-1', 'ticket-2'].map(d), ['2027-01-09', '2027-01-14', '', '2027-01-24', '2027-01-05']);
  assert.match(t.find((x) => x.k === 'alerte-2').t, /^Vérifier l'efficacité/);
});
