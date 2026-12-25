const test = require('node:test');
const assert = require('node:assert');
const google = require('./google-simule');

const MAIL = 'depot.ejem@gmail.com', ABO = '11111111-2222-4333-8444-555555555555';
const PHOTO = 'data:image/jpeg;base64,' + Buffer.from('photo-test').toString('base64');
const ok = (r) => { assert.ok(r.ok, r.erreur); return r; };

/** Riadh au dépôt ; Fares (direction) coché « Reçoit les alertes qualité » avec un téléphone abonné. */
function pret() {
  const g = google(); g.installer();
  g.props.ADMIN_KEY = 'K';
  g.adminMagasinier('K', { nom: 'Fares Maazoun', email: 'direction@ejem.tn', pin: '9999', alertes: true });
  g.props.ONESIGNAL_APP_ID = 'app-ejem'; g.props.ONESIGNAL_KEY = 'cle-secrete';
  g.envois = [];
  g.onesignal = (u, o) => { g.envois.push(JSON.parse(o.payload)); return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ id: 'n1' }) }; };
  const riadh = ok(g.appel({ action: 'connexion', email: MAIL, pin: '11111111' })).jeton;
  const fares = ok(g.appel({ action: 'connexion', email: 'direction@ejem.tn', pin: '9999' })).jeton;
  ok(g.appel({ action: 'push', jeton: fares, id: ABO }));
  return { g, riadh, fares };
}
const base = (aq_id, photos) => ({ aq_id, appele: true, lieu: 'stockage', produit_id: 104, defauts: ['Déformé / cassé'], details: { 'Déformé / cassé': { choix: ['Carton écrasé'] } },
  quantite: '133', emplacement: 'SS2', reception_inconnue: true, isole: 'oui', photos });
function photo(g, jeton, aq_id) { return ok(g.appel({ action: 'aq_photo', jeton, aq_id, data: PHOTO })).id; }

test('alerte qualité : contrôles avant envoi (achat appelé, défaut, quantité, photo, « Autre » précisé)', () => {
  const { g, riadh } = pret();
  const id = 'AQT-20261220-213000-abcde', p = photo(g, riadh, id);
  const envoi = (x) => g.appel({ action: 'aq_envoyer', jeton: riadh, ...base(id, [p]), ...x });
  assert.match(envoi({ appele: false }).erreur, /Appelle d'abord l'achat/);
  assert.match(envoi({ defauts: [] }).erreur, /au moins un type de défaut/);
  assert.match(envoi({ defauts: ['Autre'] }).erreur, /Précise le défaut/);
  assert.match(envoi({ details: {} }).erreur, /Coche une précision pour « Déformé/);
  assert.match(envoi({ details: { 'Déformé / cassé': { choix: ['inventé'] } } }).erreur, /Coche une précision/);
  assert.match(envoi({ emplacement: '' }).erreur, /emplacement/);
  assert.match(envoi({ reception_inconnue: false }).erreur, /Choisis la réception/);
  assert.match(envoi({ picking_id: 500 }).erreur, /Réception introuvable/, 'un BL client n’est pas une réception');
  assert.match(envoi({ quantite: '0' }).erreur, /quantité concernée/);
  assert.match(envoi({ photos: [] }).erreur, /au moins une photo/);
  assert.match(envoi({ isole: '' }).erreur, /isolé/);
  assert.match(g.appel({ action: 'aq_photo', jeton: riadh, aq_id: 'mauvais', data: PHOTO }).erreur, /Alerte inconnue/);
  assert.equal(g.lire_('AlertesQualite').length, 0);
  assert.equal(g.mails.length, 0);
});

test('alerte qualité en mode ESSAI : rien dans Odoo, mail [ESSAI] avec photos, notification à la direction', () => {
  const { g, riadh, fares } = pret();
  g.odoo.supplierinfo = [{ id: 1, partner_id: [40, 'LARPLAST'] }];
  const id = 'AQT-20261220-213000-abcde', p = photo(g, riadh, id);
  const r = ok(g.appel({ action: 'aq_envoyer', jeton: riadh, ...base(id, [p]) }));
  assert.equal(r.essai, true);
  assert.match(r.id, /^AQ-\d{4}-\d{2}-01$/);
  assert.equal(r.fournisseur, 'LARPLAST');
  assert.equal(g.odoo.ecritures.length, 0, 'aucune écriture Odoo en essai');
  const m = g.mails[0];
  assert.match(m.subject, /^\[ESSAI\] ALERTE QUALITÉ AQ-.*REF-E.* LARPLAST \(Stockage\)/);
  assert.equal(m.attachments.length, 1);
  assert.equal(m.to, 'contact@ejem.tn');
  assert.equal(g.envois.length, 1);
  assert.match(g.envois[0].headings.fr, /Alerte qualité AQ-/);
  assert.deepEqual(g.envois[0].include_subscription_ids, [ABO]);
  // Elle apparaît dans la cloche de Fares, pas dans celle de Riadh.
  assert.equal(ok(g.appel({ action: 'notifs', jeton: fares })).notifs[0].type, 'qualite');
  assert.equal(ok(g.appel({ action: 'notifs', jeton: riadh })).notifs.length, 0);
  // Renvoi du même formulaire (réseau coupé) : pas de doublon.
  const r2 = ok(g.appel({ action: 'aq_envoyer', jeton: riadh, ...base(id, [p]) }));
  assert.equal(r2.deja, true);
  assert.equal(g.lire_('AlertesQualite').length, 1);
  assert.equal(g.adminDonnees('K').alertes[0].id, r.id);
});

test('alerte qualité en mode RÉEL depuis la réception : alerte Odoo à l’étape « Signalée par le dépôt » + photos dans les champs dédiés', () => {
  const { g, riadh } = pret();
  g.setReglage_('mode', 'reel');
  g.odoo.etapesAlerte = [{ id: 5, name: 'Signalée par le dépôt' }];
  g.odoo.etiquettesAlerte = [{ id: 7, name: 'Percé / fuite' }];
  const id = 'AQT-20261220-213500-fghij', p1 = photo(g, riadh, id), p2 = photo(g, riadh, id);
  const r = ok(g.appel({ action: 'aq_envoyer', jeton: riadh, ...base(id, [p1, p2]), lieu: 'reception', fournisseur_id: 40, reception_id: 'REC-20261220-210000-xyz12', picking_id: 600,
    defauts: ['Percé / fuite', 'Autre'], details: { 'Percé / fuite': { choix: ['Trou visible', 'Film déchiré'] }, Autre: { autre: ' Cartons  mouillés ' } }, isole: 'non' }));
  assert.equal(r.essai, false);
  assert.equal(r.odoo, 'QA00021');
  const al = g.odoo.ecritures.filter((e) => e.model === 'quality.alert');
  assert.equal(al.length, 1);
  const v = al[0].args[0];
  assert.equal(v.partner_id, 40);
  assert.equal(v.product_id, 104);
  assert.equal(v.stage_id, 5);
  assert.equal(v.picking_id, 600, 'Transfert = réception Odoo choisie (v5.4)');
  assert.deepEqual(v.tag_ids, [[6, 0, [7]]]);
  assert.equal(v.team_id, 1);
  assert.equal(v.x_studio_origine_de_la_nc, 'Réception fournisseur');
  assert.equal(v.x_studio_stock_isole, 'Non');
  assert.equal(v.name, undefined, 'n° QA laissé à Odoo');
  assert.equal(v.title, 'NC REF-E – Percé / fuite (Réception fournisseur)');
  assert.equal(v.x_studio_gravite, 'Mineure');
  assert.match(v.description, /Percé \/ fuite : Trou visible, Film déchiré\. Autre : Cartons mouillés/);
  assert.match(v.description, /REC-20261220-210000-xyz12/);
  assert.ok(v.x_studio_photo_1 && v.x_studio_photo_2, 'photos dans les champs Photo 1 et 2');
  assert.equal(v.x_studio_photo_3, undefined);
  assert.equal(g.odoo.ecritures.filter((e) => e.model === 'ir.attachment').length, 0, 'plus de pièce jointe (trombone)');
  assert.doesNotMatch(g.mails[0].subject, /ESSAI/);
  assert.match(g.mails[0].htmlBody, /QA00021 \(alerte EJEM Stock AQ-/);
  assert.match(g.mails[0].subject, /^ALERTE QUALITÉ QA00021 \(AQ-/);
  assert.match(g.mails[0].htmlBody, /mail\/view\?model=quality\.alert&amp;res_id=999/);
  assert.match(g.mails[0].htmlBody, /RCP2612-03021, fiche REC-/);
  assert.match(g.mails[0].htmlBody, /Isoler le stock en zone NC/);
  // Préparation et « Pas de stock » sont envoyés tels quels (choix ajoutés dans Odoo le 20/12/2026)
  const id2 = 'AQT-20261220-214000-klmno', q1 = photo(g, riadh, id2);
  ok(g.appel({ action: 'aq_envoyer', jeton: riadh, ...base(id2, [q1]), lieu: 'preparation', isole: 'aucun' }));
  const v2 = g.odoo.ecritures.filter((e) => e.model === 'quality.alert')[1].args[0];
  assert.equal(v2.x_studio_origine_de_la_nc, 'Préparation');
  assert.equal(v2.x_studio_stock_isole, 'Pas de stock');
  assert.equal(v2.picking_id, undefined, 'pas de Transfert hors réception');
});

test('liste blanche Odoo : seule la création d’alerte est permise en plus (pas de modification ni de suppression)', () => {
  const { g } = pret();
  assert.throws(() => g.odoo_('quality.alert', 'write', [[1], { name: 'x' }]), /interdite/);
  assert.throws(() => g.odoo_('quality.alert', 'unlink', [[1]]), /interdite/);
  assert.throws(() => g.odoo_('helpdesk.ticket', 'create', [{ name: 'x' }]), /interdite/);
  assert.throws(() => g.odoo_('ir.attachment', 'create', [{ res_model: 'helpdesk.ticket', res_id: 1 }]), /interdite/);
  assert.throws(() => g.odoo_('ir.attachment', 'create', [{ res_model: 'quality.alert', res_id: 1 }]), /interdite/);
});

const jourPlus = (iso, n) => new Date(new Date(iso).getTime() + n * 86400000).toLocaleDateString('fr-FR', { timeZone: 'Africa/Tunis' });

test('réceptions proposées pour l’article, puis réception choisie : Transfert et fournisseur de cette réception', () => {
  const { g, riadh } = pret();
  g.setReglage_('mode', 'reel');
  g.odoo.supplierinfo = [{ id: 1, partner_id: [41, 'AUTRE FOURNISSEUR'] }];
  const l = ok(g.appel({ action: 'aq_receptions', jeton: riadh, produit_id: 105 })).receptions;
  assert.equal(l.length, 1, 'deux lignes de la même réception = une seule réception, et aucun BL client');
  assert.deepEqual([l[0].id, l[0].name, l[0].qte, l[0].fournisseur], [600, 'RCP2612-03021', 1800, 'LARPLAST']);
  assert.deepEqual(ok(g.appel({ action: 'aq_receptions', jeton: riadh, produit_id: 100 })).receptions, []);
  const id = 'AQT-20261225-100000-abcde', p = photo(g, riadh, id);
  ok(g.appel({ action: 'aq_envoyer', jeton: riadh, ...base(id, [p]), produit_id: 105, reception_inconnue: false, picking_id: 600 }));
  const v = g.odoo.ecritures.find((e) => e.model === 'quality.alert').args[0];
  assert.equal(v.picking_id, 600);
  assert.equal(v.partner_id, 40, 'fournisseur de la réception, pas le premier de l’article');
  assert.match(g.mails[0].htmlBody, /RCP2612-03021 du 12\/12\/2026/);
});

test('gravité proposée et délai : hygiène ou récidive = majeure 7 jours, sinon mineure 15 jours', () => {
  const { g, riadh } = pret();
  let n = 0;
  const envoyer = (x) => { const id = 'AQT-20261225-11000' + (n++) + '-abcde', p = photo(g, riadh, id); return ok(g.appel({ action: 'aq_envoyer', jeton: riadh, ...base(id, [p]), ...x })); };
  const ligne = () => g.lire_('AlertesQualite').pop(), mail = () => g.mails[g.mails.length - 1].htmlBody;
  assert.equal(envoyer({}).gravite, 'Mineure');
  assert.match(mail(), /MINEURE/); assert.ok(mail().includes(jourPlus(ligne().date, 15)), 'échéance à 15 jours');
  assert.match(mail(), /PRO-MAN-02/); assert.match(mail(), /FOR-MAN-01/); assert.match(mail(), /Inconnue \(déclaré par le dépôt\)/);
  const h = 'Sale / odeur / corps étranger';
  assert.equal(envoyer({ defauts: [h], details: { [h]: { choix: ['Mauvaise odeur'] } } }).gravite, 'Majeure');
  assert.match(mail(), /MAJEURE/); assert.ok(mail().includes(jourPlus(ligne().date, 7)), 'échéance à 7 jours');
  g.odoo.ncSemblables = 1;
  assert.equal(envoyer({}).gravite, 'Majeure', 'récidive sur 12 mois');
  assert.equal(ligne().semblables, '1');
  g.odoo.pasAlertes = true;
  assert.equal(envoyer({}).gravite, 'Mineure');
  assert.match(mail(), /non lu dans Odoo/, 'jamais « 0 » quand Odoo n’a pas répondu');
});

test('champ Gravité pas encore créé dans Odoo : l’alerte est créée sans lui, une seule fois', () => {
  const { g, riadh } = pret();
  g.setReglage_('mode', 'reel'); g.odoo.sansGravite = true;
  const id = 'AQT-20261225-120000-abcde', p = photo(g, riadh, id);
  const r = ok(g.appel({ action: 'aq_envoyer', jeton: riadh, ...base(id, [p]) }));
  assert.equal(r.erreur, ''); assert.equal(r.odoo, 'QA00021');
  const l = g.odoo.ecritures.filter((e) => e.model === 'quality.alert');
  assert.equal(l.length, 1);
  assert.equal(l[0].args[0].x_studio_gravite, undefined);
  assert.match(l[0].args[0].description, /Gravité proposée : Mineure/);
});

test('page d’avant la 6.4 encore ouverte : l’alerte passe avec ses anciennes règles', () => {
  const { g, riadh } = pret();
  const id = 'AQT-20261225-130000-abcde', p = photo(g, riadh, id);
  const { details, reception_inconnue, ...vieux } = base(id, [p]);
  ok(g.appel({ action: 'aq_envoyer', jeton: riadh, ...vieux, precisions: '', emplacement: '' }));
  assert.equal(g.lire_('AlertesQualite').length, 1);
  assert.match(g.mails[0].htmlBody, /Non reliée/);
});

test('Odoo refuse la création : le mail le dit et demande de créer l’alerte à la main', () => {
  const { g, riadh } = pret();
  g.setReglage_('mode', 'reel');
  const ex = g.odoo.execute;
  g.odoo.execute = (m, me, a, k) => { if (m === 'quality.alert' && me === 'create') throw new Error('Accès refusé'); return ex(m, me, a, k); };
  const id = 'AQT-20261225-140000-abcde', p = photo(g, riadh, id);
  assert.match(ok(g.appel({ action: 'aq_envoyer', jeton: riadh, ...base(id, [p]) })).erreur, /non créée/);
  assert.match(g.mails[0].htmlBody, /PAS CRÉÉE dans Odoo/); assert.match(g.mails[0].htmlBody, /Accès refusé/);
  assert.doesNotMatch(g.mails[0].htmlBody, /mail\/view/);
});

test('QCM : mêmes précisions et emplacements dans l’appli et dans le relais', () => {
  const app = require('fs').readFileSync(require('path').join(__dirname, '../app.js'), 'utf8'), { g } = pret();
  const lire = (nom, fin) => new Function('return ' + app.split('const ' + nom + ' = ')[1].split(fin)[0] + fin.trim().replace(';', ''))();
  assert.deepEqual(lire('AQ_PRECISIONS', '};'), JSON.parse(JSON.stringify(g.AQ_PRECISIONS)));
  assert.deepEqual(lire('AQ_EMPLACEMENTS', '];'), JSON.parse(JSON.stringify(g.AQ_EMPLACEMENTS)));
  assert.deepEqual(lire('AQ_DEFAUTS', '];'), JSON.parse(JSON.stringify(g.AQ_DEFAUTS)));
});
