// Situation mensuelle du dépôt : mail et PDF du 27.
const test = require('node:test');
const assert = require('node:assert');
const google = require('./google-simule');

const SOIR = new Date('2027-01-27T16:32:00Z');   // mercredi 27/01/2027, 17 h 32 à Tunis
const texte = (h) => String(h).replace(/<style>[\s\S]*?<\/style>/, '').replace(/<[^>]+>/g, ' ').replace(/&#39;/g, '\'').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

/** Janvier 2027 : SS1 et SS2 BIS comptés, SS2 pas clôturé, SS3 non compté ; des BL, réceptions et anomalies de chaque sorte. */
function pret(vide) {
  const g = google(); g.installer();
  g.setReglage_('haccp_mode', 'reel'); g.setReglage_('mode', 'reel');
  g.setReglage_('kpi_cibles', JSON.stringify({ k1: [{ d: '2026-12-01', v: 95 }], k3: [{ d: '2026-12-01', v: 95 }] }));
  g.odoo.pickings = [];
  if (vide) return g;
  const inv = (id, z, emp, statut, fin, recap, plus) => g.ajouter_('Inventaires', { id, emplacement_id: z, emplacement: emp, nom: 'Riadh Sassi', mode: 'reel', statut, debut: '2027-01-12T08:00:00Z', fin, palettes: 118, attendu: 120, type: 'total', recap: JSON.stringify(recap), ...plus });
  const part = (i, zone, nom, fin) => g.ajouter_('Parts', { id: i + zone, inventaire_id: i, zone, nom, statut: fin ? 'terminee' : 'en_cours', debut: '2027-01-12T08:00:00Z', fin });
  inv('I0', 5, 'SS1', 'annule', '2027-01-10T10:00:00Z', { ecarts: [{ pid: 9, ref: 'ANNULE', compteU: 1, odooU: 2 }] }); part('I0', 'A', 'Fantôme', '2027-01-10T09:00:00Z');
  inv('I1', 5, 'SS1', 'termine', '2027-01-12T15:36:00Z', { ecarts: [{ pid: 100, ref: 'REF-A', compteU: 95000, odooU: 96000 }], manquants: [{ pid: 101, ref: 'REF-B', compteU: 0, odooU: 2000 }], hors: [] });
  ['A', 'B', 'C'].forEach((z, i) => part('I1', z, ['Louay', 'Ahmed', 'Mohamed'][i], '2027-01-12T15:0' + i + ':00Z'));
  inv('I2', 16, 'SS2BIS', 'termine', '2027-01-13T10:00:00Z', { ecarts: [], manquants: [], hors: [] }, { palettes: 113, attendu: 113 }); part('I2', 'Bloc', 'Riadh', '2027-01-13T09:59:00Z');
  inv('I3', 15, 'SS2', 'en_cours', '', {}); part('I3', 'A', 'Nidhal', '2027-01-20T09:00:00Z'); part('I3', 'B', 'Nidhal', '');

  // BL : 11 pointé, 12 client sans pointage, 13 interne sans pointage, 14 annulé par un retour, 15 pointé non conforme, 16 validé en décembre
  const bl = (id, n, client, date) => ({ id, name: 'SH2701-0' + n, partner_id: [id, client], date_done: date, state: 'done', picking_type_id: 2 });
  const rcp = (id, n, four, date, plus) => ({ id, name: 'RCP2701-0' + n, partner_id: four, date_done: date, state: 'done', picking_type_id: 1, return_id: false, ...plus });
  g.odoo.pickings = [bl(11, 1, 'CLIENT X', '2027-01-05 08:00:00'), bl(12, 2, 'CLIENT Y', '2027-01-06 08:00:00'), bl(13, 3, 'EJEM (DEPOT)', '2027-01-06 09:00:00'), bl(14, 4, 'CLIENT Z', '2027-01-07 08:00:00'),
    bl(15, 5, 'CLIENT X', '2027-01-08 08:00:00'), bl(16, 6, 'ANCIEN', '2026-12-30 08:00:00'),
    rcp(21, 1, [40, 'LARPLAST'], '2027-01-05 10:00:00'), rcp(22, 2, [41, 'AUTRE <F>'], '2027-01-26 10:00:00'), rcp(23, 3, [41, 'AUTRE <F>'], '2027-01-09 10:00:00'),
    rcp(24, 4, [14, 'CLIENT Z'], '2027-01-07 12:00:00', { return_id: [14, 'SH2701-04'] }), rcp(25, 5, [41, 'AUTRE <F>'], '2027-01-11 10:00:00')];
  const ctl = (id, bl_id, n, statut, fin, lignes) => g.ajouter_('Controles', { id, bl_id, bl: n, client: 'X', nom: 'Louay', mode: 'reel', debut: fin, fin, statut, lignes: JSON.stringify(lignes) });
  ctl('C0', 90, 'SH2612-0', 'conforme', '2026-12-14T08:00:00Z', []);
  ctl('C1', 11, 'SH2701-01', 'conforme', '2027-01-05T07:50:00Z', [{ pid: 1, pointeU: 200, manU: 100 }]);
  ctl('C2', 15, 'SH2701-05', 'ecart', '2027-01-08T07:50:00Z', [{ pid: 1, pointeU: 200, manU: 200 }]);
  ctl('C3', 700, '#02304', 'ecart', '2027-01-08T07:50:00Z', [{ pid: 1, pointeU: 900, manU: 0 }]);
  const fiche = (id, fin, rid, four, score) => g.ajouter_('Receptions', { id, fournisseur_id: four, fournisseur: 'X', nom: 'Louay', mode: 'reel', debut: fin, fin, reception_id: rid, reception: rid ? 'RCP' + rid : '', score });
  fiche('F0', '2026-12-14T10:00:00Z', 1, 40, 50);
  fiche('F1', '2027-01-05T10:10:00Z', 21, 40, 80); fiche('F2', '2027-01-05T11:10:00Z', 21, 40, 60);
  fiche('F3', '2027-01-09T09:00:00Z', '', 41, 100);   // pas rattachée : même fournisseur, même jour que la réception 23
  // HACCP : une anomalie en retard, une dans le délai, une corrigée
  const ano = (id, date, plus) => g.ajouter_('HaccpAnomalies', { id, mois: date.slice(0, 7), date, zone: 'SS3', note: 'Carton', source: 'mag', signale_nom: 'Louay', statut: 'open', genre: 'anomalie', ...plus });
  ano('NC-1', '2027-01-15T08:00:00Z'); ano('NC-2', '2027-01-25T08:00:00Z'); ano('NC-3', '2027-01-04T08:00:00Z', { statut: 'fixed', corrige_le: '2027-01-05T08:00:00Z' });
  // Comptages ciblés : écart puis conforme (réglé), écart, deuxième comptage en attente, Lac et essai ignorés
  const cc = (id, pid, ref, statut, date, plus) => g.ajouter_('ComptagesCibles', { id, site: 'depot', loc: 19, pid, ref, par: 'Mohamed', date1: date, date: statut === 'attente' ? '' : date, q1: 10, q: 10, odoo_q: 0, statut, mode: 'reel', ...plus });
  cc('K1', 1, 'REGLE', 'ecart', '2027-01-10T08:00:00Z'); cc('K2', 1, 'REGLE', 'conforme', '2027-01-11T08:00:00Z');
  cc('K3', 2, 'Y101', 'ecart', '2027-01-12T08:00:00Z', { q: 1000 }); cc('K4', 3, 'SAC_BLANC', 'attente', '2027-01-13T08:00:00Z');
  cc('K5', 4, 'AU_LAC', 'ecart', '2027-01-13T08:00:00Z', { site: 'lac' }); cc('K6', 5, 'EN_ESSAI', 'ecart', '2027-01-13T08:00:00Z', { mode: 'essai' });
  // Odoo : deux comptages remplis mais pas appliqués (E sans écart, F avec écart), une alerte qualité ouverte
  g.odoo.quants.forEach((q) => { q.product_id = [q.product_id[0], '[REF-' + q.product_id[1] + '] Article']; });
  g.odoo.comptes = { 903: { inventory_quantity: 5000 }, 904: { inventory_quantity: 1500 } };
  g.odoo.alertesLog = [{ name: 'QA00030', stage_id: [1, 'Déclarée'], create_date: '2027-01-20 08:00:00', 'stage_id.done': false }, { name: 'QA00031', stage_id: [5, 'Clôturée'], create_date: '2027-01-20 08:00:00', 'stage_id.done': true }];
  return g;
}
const du27 = (g) => g.mails.filter((m) => /Situation du dépôt/.test(m.subject));
const chiffres = (g) => { g.HACCP_HORLOGE = SOIR.toISOString(); return g.chiffresMensuel_('2027-01', SOIR); };

test('Mail du 27 : envoyé le 27 au soir, une seule fois, au dépôt et à emballages@, avec le PDF', () => {
  const g = pret();
  g.bilanSecours(new Date('2027-01-26T16:32:00Z')); assert.equal(du27(g).length, 0, 'rien le 26');
  g.bilanSecours(SOIR);
  const m = du27(g); assert.equal(m.length, 1);
  assert.equal(m[0].to, 'depot.ejem@gmail.com, emballages@ejem.tn');
  assert.match(m[0].subject, /^Situation du dépôt, janvier 2027 : 5 zones sur 12 comptées, \d+ choses à faire$/);
  assert.equal(m[0].attachments[0].name, 'Situation-depot-2027-01.pdf');
  g.bilanSecours(new Date('2027-01-28T16:32:00Z')); g.haccpQuotidien(new Date('2027-01-28T06:00:00Z'));
  assert.equal(du27(g).length, 1, 'pas de doublon');
});

test('Mail du 27 : part aussi un dimanche, et jamais avant janvier 2027', () => {
  const g = pret(true);
  g.bilanSecours(new Date('2026-12-29T16:32:00Z')); assert.equal(du27(g).length, 0, 'décembre 2026 : pas d’envoi automatique');
  g.bilanSecours(new Date('2027-06-27T16:32:00Z')); assert.equal(du27(g).length, 1, 'dimanche 27 juin');
});

test('Mail du 27 : un envoi raté est refait le lendemain matin', () => {
  const g = pret(), envoi = g.MailApp.sendEmail;
  g.MailApp.sendEmail = (m) => { if (/Situation/.test(m.subject)) throw new Error('quota'); envoi(m); };
  assert.doesNotThrow(() => g.bilanSecours(SOIR)); assert.equal(du27(g).length, 0);
  g.MailApp.sendEmail = envoi;
  g.haccpQuotidien(new Date('2027-01-28T06:00:00Z')); assert.equal(du27(g).length, 1);
});

test('Mail du 27 : Odoo en panne, on attend le lendemain matin puis on part sans ses chiffres, en le disant', () => {
  const g = pret(), ex = g.odoo.execute;
  g.odoo.execute = (mod, ...a) => { if (mod === 'stock.picking') throw new Error('panne'); return ex(mod, ...a); };
  g.setReglage_('bilan_dernier', SOIR.toISOString());
  assert.doesNotThrow(() => g.bilanSecours(SOIR)); assert.equal(du27(g).length, 0, 'pas de rapport à moitié vide le 27');
  g.haccpQuotidien(new Date('2027-01-28T06:00:00Z'));
  assert.equal(du27(g).length, 1);
  const t = texte(du27(g)[0].htmlBody); assert.match(t, /Odoo n’a pas répondu/); assert.doesNotMatch(t, /NaN|undefined|null/);
});

test('Mail du 27 : inventaire par emplacement, seule l’application compte', () => {
  const d = chiffres(pret()), e = Object.fromEntries(d.inventaire.map((x) => [x.code, x]));
  assert.equal(d.zones.faites, 5); assert.equal(d.zones.total, 12);
  assert.equal(e.SS1.etat, 'compte'); assert.deepEqual([...e.SS1.ecarts.map((x) => x.ref)], ['REF-A']); assert.deepEqual([...e.SS1.manquants.map((x) => x.ref)], ['REF-B']);
  assert.equal(e.SS1.palettes, 118); assert.equal(e.SS1.attendu, 120);
  assert.equal(e.SS1.par, 'Louay (A), Ahmed (B), Mohamed (C)', 'l’inventaire annulé ne compte pas');
  assert.equal(e.SS2.etat, 'partiel'); assert.deepEqual([...e.SS2.reste], ['B', 'C']);
  assert.equal(e.SS2BIS.etat, 'compte'); assert.equal(e.SS3.etat, 'non'); assert.equal(e.SS3.reste.length, 5);
});

test('Mail du 27 : zones finies mais inventaire pas envoyé, état « à terminer »', () => {
  const g = pret(); g.majLigne_('Inventaires', 'id', 'I2', { statut: 'en_cours', fin: '' });
  const d = chiffres(g), e = d.inventaire.filter((x) => x.code === 'SS2BIS')[0];
  assert.equal(e.etat, 'a_terminer');
  assert.ok(g.actionsMensuel_(d).some((a) => /Terminer l’inventaire du SS2 BIS/.test(a.action)));
});

test('Mail du 27 : BL pointés, clients et internes séparés, retours et transferts à part', () => {
  const b = chiffres(pret()).bl;
  assert.equal(b.valides, 5); assert.equal(b.pointes, 2); assert.equal(b.taux, 40); assert.equal(b.cible, 95);
  assert.deepEqual([...b.clients], ['SH2701-02']); assert.deepEqual([...b.internes], ['SH2701-03']); assert.deepEqual([...b.retours], ['SH2701-04']);
  assert.equal(b.controles, 2); assert.deepEqual([...b.nonConformes], ['SH2701-05']);
  assert.equal(b.scan, 25, '100 unités scannées sur 400, sans le transfert');
});

test('Mail du 27 : réceptions avec fiche rattachée ou rapprochée, retours exclus, doublons vus', () => {
  const r = chiffres(pret()).receptions;
  assert.equal(r.total, 4); assert.equal(r.avec, 2);
  assert.deepEqual([...r.sans.map((x) => x.nom)], ['RCP2701-05', 'RCP2701-02']);
  assert.equal(r.score, 80); assert.equal(r.fiches, 3); assert.equal(r.ok70, 2);
  assert.deepEqual([...r.doubles.map((x) => x.nom + ' ' + x.n)], ['RCP2701-01 2']);
});

test('Mail du 27 : HACCP, comptages ciblés, comptages non appliqués et alertes qualité', () => {
  const d = chiffres(pret());
  assert.equal(d.haccp.ouvertes.length, 2); assert.equal(d.haccp.retard, 1); assert.equal(d.haccp.signalees, 3); assert.equal(d.haccp.corrigees, 1);
  assert.deepEqual([...d.cibles.ecarts.map((x) => x.ref)], ['Y101']); assert.deepEqual([...d.cibles.attente.map((x) => x.ref)], ['SAC_BLANC']); assert.equal(d.cibles.conformes, 1); assert.equal(d.cibles.articles, 3);
  assert.deepEqual([...d.nonAppliques.map((x) => x.ref + ' ' + x.compte + ' ' + x.odoo)], ['REF-E 5000 5000', 'REF-F 1500 2000']);
  assert.deepEqual([...d.alertes.map((x) => x.nom)], ['QA00030']);
});

test('Mail du 27 : chaque anomalie a son action, avec qui et pour quand', () => {
  const g = pret(), d = chiffres(g), an = [...g.anomaliesMensuel_(d)].map((x) => x.domaine + ' | ' + x.titre + ' | ' + x.detail).join('\n'), ac = [...g.actionsMensuel_(d)];
  assert.match(an, /SS3 : 5 zones non comptées dans l’appli/); assert.match(an, /REF-A : compté 95\s000, Odoo 96\s000/); assert.match(an, /1 BL client sorti sans pointage \| SH2701-02/);
  assert.match(an, /2 réceptions fournisseurs sans fiche/); assert.match(an, /Y101/); assert.match(an, /QA00030/); assert.match(an, /REF-F : compté 1\s500, Odoo 2\s000/);
  const une = (re) => { const l = ac.filter((a) => re.test(a.action)); assert.equal(l.length, 1, String(re)); return l[0]; };
  assert.equal(une(/Compter les 5 zones du SS3/).pour, '30/01', 'le 31 est un dimanche'); assert.equal(une(/Expliquer .*SS1.*REF-A/).qui, 'Riadh Sassi');
  assert.equal(une(/Appliquer dans Odoo.*REF-E/).qui, 'Fares Maazoun'); assert.doesNotMatch(une(/Appliquer dans Odoo/).action, /REF-F/);
  assert.equal(une(/Recompter.*REF-F/).pour, '29/01'); une(/Y101/); une(/2e comptage.*SAC_BLANC/);
  assert.doesNotMatch(une(/Remplir la fiche/).action, /RCP2701-05/, 'trop ancienne pour être remplie'); assert.match(une(/Remplir la fiche/).action, /RCP2701-02/);
  assert.equal(une(/anomalies HACCP/).pour, 'En retard'); assert.equal(une(/photos/).pour, 'En retard'); assert.equal(une(/Pointer chaque BL/).pour, 'Chaque jour');
  assert.ok(ac.every((a) => a.action && a.qui && a.pour));
});

test('Mail du 27 : un écart dont la cause est choisie n’est plus à expliquer', () => {
  const g = pret();
  g.ajouter_('EcartsCauses', { cle: 'I1:100', ref: 'REF-A', cause: 'perte' }); g.ajouter_('EcartsCauses', { cle: 'CC:K3', ref: 'Y101', cause: 'odoo' });
  const d = chiffres(g), ac = [...g.actionsMensuel_(d)].map((a) => a.action).join('\n');
  assert.doesNotMatch(ac, /Expliquer|Y101/); assert.ok([...g.anomaliesMensuel_(d)].some((a) => /SS1 : 1 écart/.test(a.titre)), 'il reste visible');
});

test('Mail du 27 : mêmes règles que les scores (BL du jour, retour tardif, fiche du lendemain)', () => {
  const g = pret(), p = g.odoo.pickings, ajout = (o) => p.push({ state: 'done', return_id: false, ...o });
  ajout({ id: 31, name: 'SH-JOUR', partner_id: [1, 'CLIENT X'], date_done: '2027-01-27 09:00:00', picking_type_id: 2 });
  ajout({ id: 32, name: 'SH-RENDU-TARD', partner_id: [1, 'CLIENT X'], date_done: '2027-01-12 09:00:00', picking_type_id: 2 });
  ajout({ id: 33, name: 'RCP-RETOUR', partner_id: [1, 'CLIENT X'], date_done: '2027-01-20 09:00:00', picking_type_id: 1, return_id: [32, 'SH-RENDU-TARD'] });
  g.ajouter_('Receptions', { id: 'F9', fournisseur_id: 41, fournisseur: 'X', mode: 'reel', debut: '2027-01-12T09:00:00Z', fin: '2027-01-12T09:00:00Z', reception_id: '', score: 90 });
  const d = chiffres(g);
  assert.equal(d.bl.valides, 6); assert.deepEqual([...d.bl.clients], ['SH2701-02', 'SH-RENDU-TARD']);
  assert.deepEqual([...d.receptions.sans.map((x) => x.nom)], ['RCP2701-02']);
});

test('Mail du 27 : réceptions sans fiche, même liste que le score', () => {
  const g = pret(); g.ajouter_('Receptions', { id: 'F8', fournisseur_id: 41, fournisseur: 'X', mode: 'reel', debut: '2027-01-15T09:00:00Z', fin: '2027-01-15T09:00:00Z', reception_id: 25, score: 90 });   // rattachée, mais 4 jours après
  const d = chiffres(g), x = g.sansFiche_(g.odooScores_('2027-01'));
  assert.deepEqual([...d.receptions.sans.map((r) => r.nom)].sort(), [...x.manque, ...x.afaire].map((r) => r.n).sort());
  assert.deepEqual([...d.receptions.sans.map((r) => r.nom)], ['RCP2701-05', 'RCP2701-02'], 'fiche trop tardive : comme pour le score');
});

test('Mail du 27 : ni prime ni score d’équipe, noms protégés, PDF au format qualité', () => {
  const g = pret(); g.bilanSecours(SOIR);
  const m = du27(g)[0], h = m.attachments[0].getDataAsString();
  [m.htmlBody, h].forEach((x) => { assert.doesNotMatch(texte(x), /prime|score d.équipe|undefined|NaN|null|\[object/i); assert.ok(!x.includes('AUTRE <F>')); });
  assert.match(h, /FOR-LOG-17/); assert.match(h, /^<!DOCTYPE html>/); assert.match(h, /AUTRE &lt;F&gt;/);
  assert.match(texte(h), /1\. Inventaire du mois.*2\. BL, réceptions et HACCP.*3\. Anomalies.*4\. Choses à faire/);
});

test('Mail du 27 : mois vide, tout tient sans erreur', () => {
  const g = pret(true); g.bilanSecours(SOIR);
  assert.equal(du27(g).length, 1); assert.match(du27(g)[0].subject, /0 zone sur 12 comptée/);
  assert.doesNotMatch(texte(du27(g)[0].htmlBody), /NaN|undefined|null/);
});

test('Mail du 27 : lecture seule dans Odoo', () => {
  const g = pret(); chiffres(g); g.bilanSecours(SOIR); assert.equal(g.odoo.ecritures.length, 0);
});

test('Mail du 27 : un écart recompté juste est annoncé comme tel, il ne manque que sa cause', () => {
  const g = pret(), cc = (id, pid, statut, date) => g.ajouter_('ComptagesCibles', { id, site: 'depot', loc: 5, pid, ref: 'x', date1: date, date, statut, mode: 'reel' });
  cc('J1', 100, 'conforme', '2027-01-14T08:00:00Z'); cc('J2', 101, 'conforme', '2027-01-14T08:00:00Z');
  let d = chiffres(g), ac = [...g.actionsMensuel_(d)].map((a) => a.action).join('\n');
  assert.match(ac, /Donner la cause de l’écart du SS1, recompté juste : REF-A/); assert.doesNotMatch(ac, /Expliquer|Retrouver/);
  const an = [...g.anomaliesMensuel_(d)].map((a) => a.titre + ' ' + a.detail).join('\n');
  assert.match(an, /SS1 : 1 écart.*Recompté juste depuis : REF-A/); assert.match(g.etatEmpMensuel_(d.inventaire[0]), /Compté, 1 écart recompté juste</);
  cc('J3', 100, 'ecart', '2027-01-15T08:00:00Z');   // de nouveau en écart : de nouveau à expliquer
  d = chiffres(g); assert.match([...g.actionsMensuel_(d)].map((a) => a.action).join('\n'), /Expliquer l’écart du SS1 : REF-A/);
  g.ajouter_('EcartsCauses', { cle: 'I1:100', ref: 'REF-A', cause: 'perte' }); cc('J4', 100, 'conforme', '2027-01-16T08:00:00Z');
  assert.doesNotMatch([...g.actionsMensuel_(chiffres(g))].map((a) => a.action).join('\n'), /REF-A/, 'cause choisie : plus rien à faire');
});
