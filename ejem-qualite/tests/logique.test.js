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
  ['PRO-LOG-01', 'PRO-LOG-03', 'PRO-LOG-04', 'PRO-MAN-01', 'PRO-MAN-03', 'PRO-MAN-04', 'MAN-HACCP-01', 'EN-QUA-01', 'EN-QUA-02', 'EN-QUA-03', 'EN-QUA-04', 'EN-QUA-06', 'EN-RH-01'].forEach((c) => assert.ok(codes.includes(c), c));
});

test('état, variation et libellés des indicateurs', () => {
  assert.deepEqual([L.etatKpi_(80, 75), L.etatKpi_(75, 75), L.etatKpi_(57, 75), L.etatKpi_(null, 75), L.etatKpi_(0, 75)], ['atteint', 'atteint', 'sous', 'vide', 'sous']);
  assert.deepEqual([L.variation_(80, 79.2), L.variation_(57, 60), L.variation_(57, null), L.variation_(null, 60), L.variation_(50, 50)], [0.8, -3, null, null, 0]);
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
  assert.match(n[2].txt, /3 alertes qualité ouvertes/);
  assert.equal(L.notifications_([], [{ v: null, cible: 51 }], 0).length, 0, 'un KPI pas encore mesuré ne sonne pas');
});

test('structure : 5 processus, 2 rubriques transverses, 4 KPI Achats avec les cibles 2027', () => {
  assert.deepEqual(L.PROCESSUS.filter((p) => !p.transverse).map((p) => p.nom), ['Direction', 'Achats', 'Logistique', 'Commercial', 'Ressources humaines']);
  assert.deepEqual(L.PROCESSUS.filter((p) => p.transverse).map((p) => p.nom), ['HACCP', 'Non-conformités']);
  const a = L.PROCESSUS.find((p) => p.id === 'ach');
  assert.deepEqual(a.kpi.map((k) => [k.k, k.cible]), [['classesA', 51], ['conformite', 75], ['ponctualite', 75], ['attestations', 95]]);
});

test('échéances : compteur, paliers J-60, J-30, J-15, cloche', () => {
  const j = (jour) => L.echeances_({}, jour)[0].j;
  assert.equal(j('2026-12-22'), 99); assert.equal(j('2027-01-30'), 60); assert.equal(j('2027-03-01'), 30); assert.equal(j('2027-03-16'), 15); assert.equal(j('2027-04-02'), -2);
  assert.deepEqual([99, 61, 60, 31, 30, 16, 15, 0, -1].map(L.palier_), [0, 0, 60, 60, 30, 30, 15, 15, 0]);
  assert.deepEqual([99, 0, -2].map(L.compteur_), ['J-99', 'Aujourd\'hui', 'Retard de 2 j']);
  const n = (faits, jour) => L.notifications_([], [], 0, L.echeances_(faits, jour)).length;
  assert.equal(n({}, '2026-12-22'), 0); assert.equal(n({}, '2027-02-10'), 5); assert.equal(n({ contrats: 'x' }, '2027-02-10'), 4);
  assert.equal(new Set(L.ECHEANCES.map((e) => e.k)).size, L.ECHEANCES.length);
  L.ECHEANCES.forEach((e) => assert.ok(L.PROCESSUS.some((p) => p.id === e.p)));
});

test('KPI RH : plan, efficacité et encadrement', () => {
  const kpi = (faits, eff, jour, annee) => { const r = L.kpiRh_(L.formations_(L.echeances_(faits, jour), eff), ['Jamel', 'Houda', 'Louay', 'Riadh'], annee || 2027); return [r.rhPlan.v, r.rhEfficacite.v, r.rhEncadrement.v]; };
  assert.deepEqual(kpi({}, {}, '2027-01-15'), [null, null, 75], 'pas encore due : à mesurer');
  assert.deepEqual(kpi({}, {}, '2027-04-01'), [0, null, 75], 'date passée : 0 %');
  assert.deepEqual(kpi({ formation: 'x' }, { formation: 'oui' }, '2027-02-01'), [100, 100, 75]);
  assert.deepEqual(kpi({ formation: 'x' }, { formation: 'non' }, '2027-04-01'), [100, 0, 75]);
  assert.deepEqual(kpi({ formation: 'x' }, { formation: 'oui' }, '2026-12-24', 2026), [null, null, 75], 'le plan 2027 ne compte pas en 2026');
  assert.equal(L.kpiRh_([], undefined, 2027).rhEncadrement.v, null, 'Odoo illisible : à mesurer');
  L.FORMATIONS.filter((f) => f.k).forEach((f) => assert.ok(L.ECHEANCES.some((e) => e.k === f.k), f.k));
});

test('plan d\'actions : lignes du classeur, une ligne incomplète est ignorée, un même k partage le « Fait »', () => {
  const a = L.actions_([['rappel', 'Exercice', 'DO', '2027-03-31'], ['', 'x', 'y', '2027-03-31'], ['z', 'x', 'y', '31/03/2027'], ['a2', 'Autre', 'Achats', '2027-06-30']]);
  assert.deepEqual([...a.map((x) => x.k)], ['rappel', 'a2']);
  const e = L.echeances_({ rappel: 'x' }, '2027-02-10', a);
  assert.deepEqual([...e.filter((x) => x.k === 'rappel').map((x) => [x.p, x.fait].join())], ['haccp,x', 'actions,x']);
  assert.equal(L.notifications_([], [], 0, L.echeances_({}, '2027-02-10', a)).length, 5, 'exercice de rappel : une seule notification');
});

test('KPI Direction : à mesurer avant la date, retard compté, année suivante, présents sur 6', () => {
  const act = L.actions_([['a1', 'A', 'DO', '2027-03-31'], ['a2', 'B', 'DO', '2027-06-30']]);
  const kpi = (faits, pres, jour, annee) => { const e = L.echeances_(faits, jour, act), r = L.kpiDir_(e, L.formations_(e, {}, pres), annee || 2027); return ['dirRevue', 'dirActions', 'dirAudits', 'dirFormes'].map((k) => r[k].v); };
  assert.deepEqual(kpi({}, {}, '2027-01-15'), [null, null, null, null]);
  assert.deepEqual(kpi({}, {}, '2027-07-01'), [null, 0, 0, 0]);
  assert.deepEqual(kpi({ a1: 'x', audit27rh: 'x', revue27: 'x', formation: 'x' }, {}, '2027-07-01'), [100, 50, 20, null], 'séance faite, présents pas notés');
  assert.deepEqual(kpi({ formation: 'x' }, { formation: 5 }, '2027-03-20'), [null, null, null, 83.3]);
  assert.deepEqual(kpi({ formation: 'x' }, { formation: 0 }, '2027-03-20')[3], 0);
  assert.deepEqual(kpi({ a1: 'x' }, {}, '2028-01-10', 2028).slice(0, 3), [0, 0, 0], 'ce qui n\'a jamais été fait en 2027 compte encore');
  assert.deepEqual(kpi({ a1: 'x' }, {}, '2026-12-24', 2026), [null, null, null, null]);
});

test('objectifs atteints : part des indicateurs mesurés, sans se compter lui-même', () => {
  const o = (s) => ({ ...L.objectifs_(s) });
  assert.deepEqual(o({}), { v: null, n: 0, t: 0 });
  assert.deepEqual(o({ achats: { classesA: { v: 60 }, conformite: { v: 10 } }, log: { logNuisibles: { v: 0 }, logErreurs: { v: 2 } }, dir: { dirRevue: { v: 100 }, dirObjectifs: { v: 100 } } }), { v: 60, n: 3, t: 5 });
});
