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
  ['PRO-LOG-01', 'PRO-LOG-03', 'PRO-LOG-04', 'PRO-MAN-01', 'PRO-MAN-03', 'PRO-MAN-04', 'MAN-HACCP-01'].forEach((c) => assert.ok(codes.includes(c), c));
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
