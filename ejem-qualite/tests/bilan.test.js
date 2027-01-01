// Bilan mensuel : quelle année est demandée à EJEM Stock, et ce qui est enregistré dans l'historique.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), vm = require('vm');
const lire = (f) => fs.readFileSync(__dirname + '/../apps-script/' + f, 'utf8');

/** Faux Drive : un dossier de copies, des fichiers { nom, jete }. */
function drive() {
  const fichiers = [], boite = { panne: false };
  const fichier = (nom, contenu) => { const f = { nom, contenu, jete: false, getName: () => nom, setTrashed: () => { f.jete = true; } }; fichiers.push(f); return f; };
  const dossier = { getId: () => 'copies', createFile: (n, t) => fichier(n, t), getFiles: () => { const l = fichiers.filter((f) => !f.jete); return { hasNext: () => l.length > 0, next: () => l.shift() }; } };
  return { fichiers, boite, fichier, app: { createFolder: () => dossier, getFolderById: () => dossier, getFileById: (id) => ({ makeCopy: (n) => { if (boite.panne) throw new Error('Service Drive indisponible'); fichier(n, id); } }) } };
}
function appli(depart, reponse, actions) {
  let maintenant = depart;
  const demandes = [], mails = [], cache = {}, histo = [['mois', 'kpi', 'valeur', 'n', 't', 'releve_le']];
  const props = { STOCK_URL: 'https://stock.test', QUALITE_KEY: 'x', SHEET_ID: 's' };
  const D = class extends Date { constructor(...a) { super(...(a.length ? a : [maintenant])); } };
  const feuille = (l) => ({ getDataRange: () => ({ getValues: () => l.map((x) => x.slice()) }), appendRow: (x) => l.push(x) });
  const plan = actions && feuille([['k', 'action', 'responsable', 'date', 'cause']].concat(actions));
  const dr = drive(), journal = [['Date', 'Personne', 'Action', 'Poste']];
  const c = {
    Date: D, DriveApp: dr.app, Logger: { log() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    SpreadsheetApp: { openById: () => ({ getSheets: () => [feuille(journal)], getSheetByName: (n) => n === 'Actions' ? (actions ? plan : null) : feuille(n === 'Historique' ? histo : [['id', 'code', 'version', 'statut']]) }) },
    CacheService: { getScriptCache: () => ({ get: (k) => cache[k] || null, put: (k, v) => { cache[k] = v; } }) },
    Utilities: { formatDate: (d, tz, f) => { const s = new Date(d.getTime() + 3600000).toISOString(); return f === 'yyyy-MM' ? s.slice(0, 7) : f === 'yyyy-MM-dd' ? s.slice(0, 10) : s; } },
    MailApp: { sendEmail: (m) => mails.push(m) },
    UrlFetchApp: { fetch: (u, o) => { const q = JSON.parse(o.payload); demandes.push(q); return { getContentText: () => JSON.stringify(reponse(q)) }; } }
  };
  vm.createContext(c); vm.runInContext(lire('Logique.gs') + '\n' + lire('Code.gs'), c);
  return { c, demandes, mails, histo, cache, props, dr, journal, le: (d) => { maintenant = d + 'T07:30:00Z'; } };
}
// EJEM Stock : 2026 rempli, 2027 vide.
const stock = (q) => ({ ok: true, achats: { conformite: (q.annee || 2027) === 2026 ? { v: 84.6, n: 11, t: 13 } : { v: null, n: 0, t: 0 } } });
const conformite = (a) => a.histo.filter((l) => l[1] === 'conformite').map((l) => [l[0], l[2]]);

test('1er janvier : le bilan de décembre demande l\'année écoulée', () => {
  const a = appli('2027-01-01T07:00:00Z', stock); a.c.bilanMensuel();
  assert.equal(a.demandes[0].annee, 2026);
  assert.deepEqual(conformite(a), [['2026-12', 84.6]]);
  assert.match(a.mails[0].subject, /2026-12/); assert.match(a.mails[0].htmlBody, /84,6 %/);
});

test('KPI Logistique : le bilan du 1er février demande les photos de janvier, e-mail avec « ≤ » et un nombre sans %', () => {
  const a = appli('2027-02-01T07:00:00Z', (q) => ({ ok: true, achats: {}, log: { logErreurs: { v: 0.6, n: 3, t: 500 }, logNuisibles: { v: 1, n: 1, t: 1 }, erreurs: ['Photos HACCP : essai'] } }));
  a.c.bilanMensuel();
  assert.equal(a.demandes[0].mois, '2027-01');
  assert.deepEqual(a.histo.filter((l) => l[1] === 'logErreurs').map((l) => [l[0], l[2]]), [['2027-01', 0.6]]);
  const h = a.mails[0].htmlBody; assert.match(h, /0,6 %/); assert.match(h, /≤ 0,5 %/); assert.match(h, /<b>1<\/b>[\s\S]*?>0<\/td>/);
  const k = a.c.kpis_(false), e = (c) => k.liste.find((x) => x.k === c).etat;
  assert.deepEqual([e('logErreurs'), e('logNuisibles'), e('logBph')], ['sous', 'sous', 'vide']); assert.deepEqual([...k.erreurs], ['Photos HACCP : essai']);
  assert.match(a.c.notifications_([], k.liste, 0).map((n) => n.txt).join(), /au-dessus du maximum de 0,5 %/);
});

test('KPI Commercial : valeurs, note pour information et erreurs du relais arrivent à l\'écran', () => {
  const a = appli('2027-02-01T07:00:00Z', () => ({ ok: true, achats: {}, com: { comConformes: { v: 96, n: 96, t: 100 }, comResolues: { v: 90, n: 9, t: 10 }, comSatisfaction: { v: null, n: 0, t: 0, note: 'Pour information : essai.' }, erreurs: ['Tickets : essai'] } }));
  const k = a.c.kpis_(false), l = k.liste.filter((x) => x.p === 'com');
  assert.deepEqual([...l.map((x) => x.etat)], ['atteint', 'sous', 'vide']); assert.equal(l[2].note, 'Pour information : essai.'); assert.deepEqual([...k.erreurs], ['Tickets : essai']);
});

test('l\'écran du 1er janvier reste sur la nouvelle année, sans reprendre le cache du bilan', () => {
  const a = appli('2027-01-01T07:00:00Z', stock); a.c.bilanMensuel();
  assert.equal(a.c.kpis_(false).liste.find((k) => k.k === 'conformite').v, null);
  assert.equal(a.demandes[1].annee, undefined);
});

test('1er février : année en cours ; un mois n\'est relevé qu\'une fois', () => {
  const a = appli('2027-02-01T07:00:00Z', stock); a.c.bilanMensuel(); a.c.bilanMensuel();
  assert.equal(a.demandes[0].annee, 2027);
  assert.equal(a.histo.filter((l) => l[1] === 'conformite').length, 1);
});

test('EJEM Stock injoignable : rien d\'enregistré, un nouveau lancement relève le mois', () => {
  let panne = true; const a = appli('2027-01-01T07:00:00Z', (q) => panne ? { ok: false, erreur: 'panne' } : stock(q));
  a.c.bilanMensuel(); assert.equal(a.histo.length, 1); assert.match(a.mails[0].htmlBody, /Attention : EJEM Stock : panne/);
  panne = false; a.c.bilanMensuel(); assert.deepEqual(conformite(a), [['2026-12', 84.6]]);
});

test('rappels d\'échéances : un e-mail à J-60, J-30 et J-15, un seul par palier, rien pour une action faite', () => {
  const a = appli('2026-12-22T07:30:00Z', stock);
  for (let d = Date.parse('2026-12-22'); d <= Date.parse('2027-04-05'); d += 86400000) {
    a.le(new Date(d).toISOString().slice(0, 10));
    if (new Date(d).toISOString().slice(0, 10) === '2027-02-15') a.c.marquerEcheance('contrats', true);
    a.c.rappelsEcheances(); a.c.rappelsEcheances();
  }
  assert.deepEqual(a.mails.map((m) => m.subject), ['J-60 : 4', 'J-30 : 3', 'J-15 : 3'].map((x) => 'EJEM Qualité – rappel ' + x + ' actions à faire'));
  assert.ok(a.mails.every((m) => m.to === 'contact@ejem.tn'));
  assert.match(a.mails[0].htmlBody, /prestataires nuisibles/); assert.doesNotMatch(a.mails[1].htmlBody, /prestataires nuisibles/);
  assert.throws(() => a.c.marquerEcheance('inconnue', true), /introuvable/);
});

test('rappels : un jour manqué est rattrapé, un envoi en échec est retenté', () => {
  const a = appli('2027-02-02T07:30:00Z', stock), envoyer = a.c.MailApp.sendEmail;
  a.c.MailApp.sendEmail = () => { throw new Error('quota'); }; assert.throws(() => a.c.rappelsEcheances(), /quota/); assert.equal(a.props.ECHECS_rappelsEcheances_, '1');
  a.c.MailApp.sendEmail = envoyer; a.c.rappelsEcheances();
  assert.match(a.mails[0].subject, /J-57/); assert.equal(a.mails.length, 1);
});

test('formations : « Faite », « Efficace ? », « Annuler », et KPI RH avec les prénoms du relais', () => {
  const a = appli('2027-03-10T07:30:00Z', () => ({ ok: true, achats: {}, rh: { prenoms: ['Jamel', 'Louay'], erreurs: ['Employés : essai'] } }));
  const v = () => [...a.c.kpis_(false).liste.filter((k) => k.p === 'rh').map((k) => k.v)];
  assert.deepEqual(v(), [null, 50]); assert.deepEqual([...a.c.kpis_(false).erreurs], ['Employés : essai']);
  assert.throws(() => a.c.noterEfficacite('formation', 'oui'), /pas encore faite/);
  a.c.marquerEcheance('formation', true); a.c.noterEfficacite('formation', 'non'); assert.deepEqual(v(), [100, 50]);
  assert.throws(() => a.c.noterEfficacite('formation', 'peut-être'));
  const eff = () => a.c.formationsDuJour_()[0].efficace;
  a.c.noterEfficacite('formation', 'oui'); assert.equal(eff(), 'oui');
  a.c.marquerEcheance('formation', false); a.c.marquerEcheance('formation', true); assert.equal(eff(), '', '« Annuler » efface aussi le jugement');
});

test('Direction : actions du classeur, présents, rappel unique, EJEM Stock injoignable', () => {
  let panne = false;
  const a = appli('2027-03-10T07:30:00Z', () => panne ? { ok: false, erreur: 'panne' } : { ok: true, achats: { conformite: { v: 90, n: 9, t: 10 } } }, [['pieges', 'Plan des pièges', 'DO', '2027-03-31'], ['a2', 'Autre', 'Achats', new Date('2027-06-30T10:00:00Z')]]);
  const v = () => [...a.c.kpis_(true).liste.filter((k) => k.p === 'dir').map((k) => k.v)];
  assert.deepEqual(v(), [100, null]);
  a.c.marquerEcheance('a2', true); a.c.marquerEcheance('formation', true);
  assert.throws(() => a.c.noterPresents('formation', '7'), /entre 0 et 6/); assert.throws(() => a.c.noterPresents('formation', '-1')); assert.throws(() => a.c.noterPresents('a2', '1'), /introuvable/);
  a.c.noterPresents('formation', '6'); assert.deepEqual(v(), [100, 100]); const pres = () => a.c.formationsDuJour_()[0].presents; assert.equal(pres(), 6);
  panne = true; assert.equal(v()[0], null); panne = false;
  a.c.noterPresents('formation', ''); assert.equal(pres(), null); a.c.noterPresents('formation', '6');
  a.c.marquerEcheance('formation', false); a.c.marquerEcheance('formation', true); assert.equal(pres(), null, '« Annuler » efface aussi les présents');
  a.c.rappelsEcheances(); assert.match(a.mails[0].subject, /: 3 actions/); assert.match(a.mails[0].htmlBody, /plan numéroté des pièges/);
});

test('écart d\'audit : une ligne de plus dans le plan d\'actions, avec sa cause ; rien si un champ manque', () => {
  const act = [['pieges', 'Plan des pièges', 'DO', '2027-03-31']], a = appli('2027-06-10T07:30:00Z', stock, act);
  let n = 0; a.c.Utilities.getUuid = () => 'abcdef12-' + n++;
  [['', 'c', 'q', '2027-07-31'], ['a', '', 'q', '2027-07-31'], ['a', 'c', ' ', '2027-07-31'], ['a', 'c', 'q', '31/07/2027'], ['a', 'c', 'q', '2027-13-45']].forEach((x) => assert.throws(() => a.c.ajouterEcart(...x)));
  const e = a.c.ajouterEcart('=1+1', 'Oubli de la feuille', 'Houda', '2027-07-31').echeances.pop();
  assert.deepEqual([e.k, e.audit, e.cause, e.qui, e.date], ['ec-abcdef12', true, 'Oubli de la feuille', 'Houda', '31/07/2027']); assert.match(e.txt, /^'=/);
  a.c.marquerEcheance('ec-abcdef12', true); assert.equal(a.c.kpis_(true).liste.find((k) => k.k === 'dirActions').v, 50);
});

test('onglet Actions absent : l\'appli marche, plan vide', () => {
  const a = appli('2027-07-01T07:30:00Z', stock);
  assert.equal(a.c.kpis_(false).liste.find((k) => k.k === 'dirActions').v, null);
});

test('le classeur range « 2026-12 » comme une date : l\'historique rend bien « 2026-12 », sans second relevé', () => {
  const a = appli('2027-01-01T07:36:00Z', stock); a.c.bilanMensuel();
  a.histo.slice(1).forEach((l) => { l[0] = new Date(l[0] + '-01T00:00:00+01:00'); });   // ce que fait Google Sheets à l'enregistrement
  assert.deepEqual([...new Set(a.c.historique_().map((h) => h.mois))], ['2026-12']);
  assert.equal(a.c.kpis_(false).liste.find((k) => k.k === 'conformite').avant, 84.6);
  const n = a.histo.length; a.c.bilanMensuel(); assert.equal(a.histo.length, n);
});

/* ---------- Copies de secours et pannes ---------- */
const noms = (a) => a.dr.fichiers.filter((f) => !f.jete).map((f) => f.nom);
test('copie du jour : registre et réglages, une seule fois, sans aucune clé', () => {
  const a = appli('2027-01-03T07:30:00Z', stock); a.c.marquerEcheance('contrats', true);
  a.c.rappelsEcheances(); a.c.rappelsEcheances();
  assert.deepEqual(noms(a), ['EJEM Qualité – copie 2027-01-03', 'EJEM Qualité – copie 2027-01-03 (réglages).json']);
  const r = JSON.parse(a.dr.fichiers[1].contenu); assert.ok(r.ECHEANCES_FAITES.contrats);
  assert.deepEqual(Object.keys(r), ['ECHEANCES_FAITES', 'FORMATIONS_EFFICACES', 'FORMATIONS_PRESENTS', 'RAPPELS_ENVOYES']);
  assert.equal(a.mails.length, 0);
});
test('ménage : 14 jours, la copie du 1er du mois 12 mois, rien d\'autre n\'est touché', () => {
  const a = appli('2027-06-20T07:30:00Z', stock), P = 'EJEM Qualité – copie ';
  [P + '2027-06-06', P + '2027-06-05', P + '2027-06-05 (réglages).json', P + '2026-07-01', P + '2026-05-01', 'Note de Fares', 'Copie 2020-01-02'].forEach((n) => a.dr.fichier(n));
  a.c.copieRegistre_();
  assert.deepEqual(a.dr.fichiers.filter((f) => f.jete).map((f) => f.nom), [P + '2027-06-05', P + '2027-06-05 (réglages).json', P + '2026-05-01']);
});
test('copie en panne : les rappels partent quand même, un seul e-mail de panne, nouvel essai ensuite', () => {
  const a = appli('2027-01-30T07:30:00Z', stock); a.dr.boite.panne = true;
  a.c.rappelsEcheances(); a.c.rappelsEcheances();
  assert.deepEqual(a.mails.map((m) => m.subject), ['EJEM Qualité : la copie de secours du registre n\'a pas marché', 'EJEM Qualité – rappel J-60 : 4 actions à faire']);
  a.dr.boite.panne = false; a.c.rappelsEcheances(); assert.equal(noms(a).length, 2);
});
test('historique Dolibarr : journal copié, pannes envoyées une seule fois ; sans réglage, rien', () => {
  const a = appli('2027-01-03T07:30:00Z', stock); a.c.rappelsEcheances(); assert.equal(noms(a).length, 2);
  a.props.HISTORIQUE_JOURNAL = 'J';
  a.journal.push([new Date('2027-01-03T06:00:00Z'), 'A', 'Connexion avec son CIN', ''], [new Date('2027-01-03T06:10:00Z'), '', 'Panne : <b>lecture</b>', '']);
  a.c.rappelsEcheances(); a.c.rappelsEcheances();
  assert.ok(noms(a).includes('Historique Dolibarr, journal – copie 2027-01-03'));
  assert.equal(a.mails.length, 1); assert.match(a.mails[0].subject, /^Historique Dolibarr : 1 panne depuis/); assert.match(a.mails[0].htmlBody, /&lt;b>lecture/);
  a.journal.push([new Date('2027-01-03T09:00:00Z'), '', 'Panne : autre', '']); a.c.rappelsEcheances();
  assert.equal(a.mails.length, 2); assert.doesNotMatch(a.mails[1].htmlBody, /lecture/);
});
test('ramassage : une panne isolée ne dérange pas, deux de suite préviennent, l\'erreur reste visible', () => {
  const a = appli('2027-01-03T07:30:00Z', stock), G = a.c.DriveApp.getFolderById;
  a.c.DriveApp.getFolderById = () => { throw new Error('Service Drive indisponible'); };
  assert.throws(() => a.c.ramasserDepot(), /indisponible/); assert.equal(a.mails.length, 0);
  a.c.DriveApp.getFolderById = G; assert.equal(a.c.ramasserDepot(), 0);
  a.c.DriveApp.getFolderById = () => { throw new Error('Service Drive indisponible'); };
  for (let i = 0; i < 3; i++) assert.throws(() => a.c.ramasserDepot(), /indisponible/);
  assert.equal(a.mails.length, 1); assert.match(a.mails[0].subject, /ramassage/);
});
test('bilan du mois en panne : prévient, et l\'erreur reste visible', () => {
  const a = appli('2027-02-01T07:00:00Z', stock); a.c.kpis_ = () => { throw new Error('classeur illisible'); };
  assert.throws(() => a.c.bilanMensuel(), /illisible/); assert.match(a.mails[0].subject, /bilan du mois n'a pas marché/);
});
test('seules les fonctions prévues sont ouvertes au navigateur', () => {
  const f = [...(lire('Code.gs') + lire('Logique.gs')).matchAll(/^function (\w+[^_\W])\(/gm)].map((m) => m[1]).sort();
  assert.deepEqual(f, ['ajouterEcart', 'ajouterTache', 'approuverUn', 'archive', 'attestation', 'bilanMensuel', 'cloturer', 'deposer', 'doGet', 'etat', 'heure', 'installer', 'marquerEcheance', 'noterEfficacite', 'noterPresents', 'pdf', 'piece', 'preuves', 'ramasserDepot', 'rappelsEcheances', 'supprimerTache', 'telecharger']);
});
