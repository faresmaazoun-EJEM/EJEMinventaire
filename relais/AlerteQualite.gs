/**
 * EJEM Stock – bouton rouge « Alerte qualité » (fiche de non-conformité du dépôt, PRO-MAN-02 / FOR-MAN-01).
 * ------------------------------------------------------------------
 * Choix de Fares (20/12/2026) :
 *  - le dépôt n'ouvre jamais de ticket d'assistance : toute NC trouvée au dépôt (réception ou stockage) passe par ce bouton ;
 *  - avant le formulaire, fenêtre « Avez-vous appelé l'achat avant ? La direction générale sera informée et une réclamation
 *    officielle va être émise. » ;
 *  - l'appli CRÉE l'alerte qualité dans Odoo à l'étape « Signalée par le dépôt » ; l'acheteuse la valide ou la rejette ;
 *    le dépôt ne décide rien ;
 *  - notification sur les téléphones des personnes cochées « Reçoit les alertes qualité » (Fares et Jamel) ;
 *  - photos réduites sur le téléphone (3 au plus).
 * Mode ESSAI : rien n'est écrit dans Odoo, le mail part avec [ESSAI].
 * Odoo : seule écriture permise ici, la création de l'alerte (quality.alert), photos comprises (champs Photo 1 / 2 / 3).
 */

var AQ_PHOTOS_MAX = 3, AQ_PHOTO_MAX_OCTETS = 1024 * 1024;
var AQ_DEFAUTS = ['Déformé / cassé', 'Percé / fuite', 'Fermeture / couvercle', 'Quantité manquante', 'Mauvais article',
  'Impression / étiquette', 'Sale / odeur / corps étranger', 'Abîmé au transport', 'Autre'];
var AQ_LIEUX = { reception: 'Réception fournisseur', stockage: 'Stockage', preparation: 'Préparation', chargement: 'Chargement' };
var AQ_ISOLE = { oui: 'Oui', non: 'Non', aucun: 'Pas de stock' };
var AQ_ETAPE = 'Signalée par le dépôt';
var AQ_EMAIL_DEFAUT = 'contact@ejem.tn';   // choix de Fares (20/12/2026) : les mails des alertes qualité arrivent sur contact@

function aqIdValide_(id) {
  id = String(id || '');
  if (!/^AQT-[0-9]{8}-[0-9]{6}-[A-Za-z0-9]{3,8}$/.test(id)) throw new Error('Alerte inconnue');
  return id;
}
function dossierAlertes_() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('AQ_FOLDER_ID');
  if (!id) { id = DriveApp.getFolderById(p.getProperty('FOLDER_ID')).createFolder('Alertes qualité').getId(); p.setProperty('AQ_FOLDER_ID', id); }
  return DriveApp.getFolderById(id);
}

/** Une photo envoyée dès qu'elle est prise (déjà réduite par le téléphone). */
function aqPhoto_(m, q) {
  var tmp = aqIdValide_(q.aq_id);
  if (lire_('AlertesQualite').some(function (a) { return a.photos && a.photos.indexOf(tmp) >= 0; })) throw new Error('Cette alerte est déjà envoyée');
  var data = String(q.data || '').replace(/^data:image\/\w+;base64,/, '');
  if (!data) throw new Error('Photo vide');
  var octets = Utilities.base64Decode(data);
  if (octets.length > AQ_PHOTO_MAX_OCTETS) throw new Error('Photo trop lourde');
  var f = dossierAlertes_().createFile(Utilities.newBlob(octets, 'image/jpeg', tmp + '-' + Date.now() + '.jpg'));
  return { id: f.getId() };
}

/** Numéro lisible AQ-AAAA-MM-nn (compteur par mois). */
function aqNumero_(d) {
  var mois = Utilities.formatDate(d, TZ, 'yyyy-MM'), n = lire_('AlertesQualite').filter(function (a) { return String(a.id).indexOf('AQ-' + mois + '-') === 0; }).length + 1;
  return 'AQ-' + mois + '-' + (n < 10 ? '0' : '') + n;
}

/** Contrôle de ce que le téléphone envoie (rien n'est fait si une règle n'est pas respectée). */
function aqVerifier_(q) {
  if (q.appele !== true) throw new Error('Appelle d\'abord l\'achat avant d\'envoyer une alerte');
  var lieu = AQ_LIEUX[q.lieu] ? q.lieu : '';
  if (!lieu) throw new Error('Indique où le problème a été trouvé');
  var pid = parseInt(q.produit_id, 10);
  if (!pid) throw new Error('Choisis le produit concerné');
  var defauts = (Array.isArray(q.defauts) ? q.defauts : []).filter(function (d, i, t) { return AQ_DEFAUTS.indexOf(d) >= 0 && t.indexOf(d) === i; });
  if (!defauts.length) throw new Error('Choisis au moins un type de défaut');
  var precisions = String(q.precisions || '').trim().slice(0, 1000);
  if (defauts.indexOf('Autre') >= 0 && !precisions) throw new Error('Précise le défaut « Autre »');
  var qte = Number(String(q.quantite || '').replace(',', '.'));
  if (!(qte > 0)) throw new Error('Indique la quantité concernée (en unités)');
  var isole = AQ_ISOLE[q.isole] ? q.isole : '';
  if (!isole) throw new Error('Indique si le stock est isolé en zone NC');
  var photos = (Array.isArray(q.photos) ? q.photos : []).map(String).filter(function (p, i, t) { return /^[A-Za-z0-9_-]{2,80}$/.test(p) && t.indexOf(p) === i; });
  if (!photos.length) throw new Error('Prends au moins une photo');
  if (photos.length > AQ_PHOTOS_MAX) throw new Error('3 photos au plus');
  return { lieu: lieu, pid: pid, defauts: defauts, precisions: precisions, qte: qte, isole: isole, photos: photos,
    emplacement: String(q.emplacement || '').trim().slice(0, 80), reception_id: String(q.reception_id || '').slice(0, 40),
    fournisseur_id: parseInt(q.fournisseur_id, 10) || 0, picking_id: parseInt(q.picking_id, 10) || 0 };
}

/** Fournisseur : celui de la fiche de réception, sinon le premier fournisseur de l'article dans Odoo. */
function aqFournisseur_(v, art) {
  if (v.fournisseur_id) {
    var p = odoo_('res.partner', 'read', [[v.fournisseur_id]], { fields: ['name'] })[0];
    if (p) return { id: p.id, nom: p.name };
  }
  var s = odoo_('product.supplierinfo', 'search_read', [[['product_tmpl_id', '=', art.tmpl]]], { fields: ['partner_id'], order: 'sequence asc, id asc', limit: 1 })[0];
  return s && s.partner_id ? { id: m2o_(s.partner_id), nom: s.partner_id[1] } : { id: 0, nom: '' };
}

/** Recherche par nom dans un modèle Odoo de configuration (étape, étiquettes, équipe) : absent = rien. */
function aqIds_(model, noms) {
  if (!noms.length) return [];
  return odoo_(model, 'search_read', [[['name', 'in', noms]]], { fields: ['id', 'name'] }).map(function (x) { return x.id; });
}

/**
 * Envoi de l'alerte. q : { aq_id, appele:true, lieu, reception_id?, fournisseur_id?, produit_id, defauts:[…], precisions,
 *   quantite, emplacement, isole:'oui'|'non'|'aucun', photos:[id Drive] }
 */
function aqEnvoyer_(m, q) {
  var tmp = aqIdValide_(q.aq_id), deja = lire_('AlertesQualite').filter(function (a) { return a.photos && a.photos.indexOf(tmp) >= 0; })[0];
  if (deja) return { id: deja.id, deja: true, odoo: deja.odoo_nom || '', essai: deja.mode !== 'reel' };
  var v = aqVerifier_(q);
  var p = odoo_('product.product', 'read', [[v.pid]], { fields: ['default_code', 'name', 'product_tmpl_id'] })[0];
  if (!p) throw new Error('Produit introuvable dans Odoo');
  var art = { id: p.id, ref: p.default_code || '', nom: p.name || '', tmpl: m2o_(p.product_tmpl_id) };
  var f = aqFournisseur_(v, art), now = new Date(), essai = essai_();
  // Seules les photos prises pour CETTE alerte (nom « AQT-…-heure.jpg » donné par aqPhoto_) sont acceptées.
  var blobs = v.photos.map(function (id, i) {
    var b = DriveApp.getFileById(id).getBlob();
    if (String(b.getName()).indexOf(tmp + '-') !== 0) throw new Error('Photo inconnue : reprends la photo');
    return b.setName('photo-' + (i + 1) + '.jpg');
  });
  var a = { id: aqNumero_(now), date: now.toISOString(), magasinier_id: m.id, nom: m.nom, source: v.lieu === 'reception' ? 'reception' : 'depot',
    lieu: AQ_LIEUX[v.lieu], reception_id: v.reception_id, fournisseur_id: f.id || '', fournisseur: f.nom, produit_id: art.id,
    produit: (art.ref ? '[' + art.ref + '] ' : '') + art.nom, defauts: v.defauts.join(', '), precisions: v.precisions, quantite: v.qte,
    emplacement: v.emplacement, isole: AQ_ISOLE[v.isole], photos: tmp + ' ' + v.photos.join(' '), mode: essai ? 'essai' : 'reel', odoo_id: '', odoo_nom: '', erreur: '' };
  var err = [];
  if (!essai) {
    try { aqOdoo_(a, art, f, v, blobs); } catch (e) { err.push('alerte Odoo non créée : ' + e.message); }
  }
  try { aqMail_(a, blobs); } catch (e) { err.push('mail non envoyé : ' + e.message); }
  a.erreur = err.join(' ; ');
  ajouter_('AlertesQualite', a);
  try { aqPush_(a); } catch (e) { /* la notification n'empêche jamais l'alerte */ }
  return { id: a.id, odoo: a.odoo_nom, essai: essai, fournisseur: f.nom, erreur: a.erreur };
}

/** Création de l'alerte dans Odoo, avec ses photos (champs dédiés). */
function aqOdoo_(a, art, f, v, blobs) {
  var desc = '<p><b>Alerte ' + esc_(a.id) + ' (EJEM Stock)</b>, signalée par ' + esc_(a.nom) + ' le ' + dateFr_(a.date) + '.</p><ul>' +
    '<li>Lieu : ' + esc_(a.lieu) + (a.emplacement ? ' – ' + esc_(a.emplacement) : '') + '</li>' +
    '<li>Défaut(s) : ' + esc_(a.defauts) + '</li>' + (a.precisions ? '<li>Précisions : ' + esc_(a.precisions) + '</li>' : '') +
    '<li>Quantité concernée : ' + esc_(nombreFr_(a.quantite)) + ' unités</li><li>Stock isolé en zone NC : ' + esc_(a.isole) + '</li>' +
    (a.reception_id ? '<li>Fiche de réception : ' + esc_(a.reception_id) + '</li>' : '') + '</ul>' +
    '<p>L\'achat a été appelé par le dépôt avant l\'envoi. À l\'acheteuse de valider ou de rejeter la NC.</p>';
  var vals = { name: 'NC ' + (art.ref || art.nom) + ' – ' + a.defauts.split(', ')[0] + ' (' + a.lieu + ')', description: desc,
    product_id: art.id, product_tmpl_id: art.tmpl, x_studio_origine_de_la_nc: AQ_LIEUX[v.lieu], x_studio_stock_isole: AQ_ISOLE[v.isole] };
  if (f.id) vals.partner_id = f.id;
  // v5.4 : alerte lancée depuis une fiche liée à une réception Odoo → champ standard « Transfert » de l'alerte.
  if (v.picking_id && v.lieu === 'reception') { try { var pk = receptionDeFiche_(v.picking_id, f.id); if (pk) vals.picking_id = pk.id; } catch (e) { /* lien ignoré */ } }
  var etape = aqIds_('quality.alert.stage', [AQ_ETAPE])[0];
  if (etape) vals.stage_id = etape;
  var tags = aqIds_('quality.tag', a.defauts.split(', '));
  if (tags.length) vals.tag_ids = [[6, 0, tags]];
  var equipe = odoo_('quality.alert.team', 'search_read', [[]], { fields: ['id'], order: 'sequence asc, id asc', limit: 1 })[0];
  if (equipe) vals.team_id = equipe.id;
  // Photos dans les champs dédiés « Photo 1 / 2 / 3 » de l'onglet Fiche de non-conformité (choix de Fares, 20/12/2026, plutôt que le trombone).
  blobs.forEach(function (b, i) { vals['x_studio_photo_' + (i + 1)] = Utilities.base64Encode(b.getBytes()); });
  var id = odoo_('quality.alert', 'create', [vals]);
  id = Array.isArray(id) ? id[0] : id;
  a.odoo_id = id;
  try { a.odoo_nom = odoo_('quality.alert', 'read', [[id]], { fields: ['name'] })[0].name || ''; } catch (e) { a.odoo_nom = ''; }
}

function aqMail_(a, blobs) {
  var dest = reglage_('aq_emails', AQ_EMAIL_DEFAUT);
  if (!dest) return;
  var essai = a.mode !== 'reel';
  MailApp.sendEmail({
    to: dest, name: 'EJEM Alerte qualité',
    subject: (essai ? '[ESSAI] ' : '') + 'ALERTE QUALITÉ ' + a.id + ' – ' + a.produit + (a.fournisseur ? ' – ' + a.fournisseur : '') + ' (' + a.lieu + ')',
    htmlBody: '<p style="color:#c0392b;font-size:16px"><b>Alerte qualité ' + esc_(a.id) + '</b> envoyée par <b>' + esc_(a.nom) + '</b> le ' + dateFr_(a.date) + '.</p>' +
      '<table border="1" cellpadding="4" style="border-collapse:collapse;font-size:13px">' +
      [['Lieu', a.lieu + (a.emplacement ? ' – ' + a.emplacement : '')], ['Produit', a.produit], ['Fournisseur', a.fournisseur || 'inconnu'],
        ['Défaut(s)', a.defauts], ['Précisions', a.precisions || '–'], ['Quantité concernée', nombreFr_(a.quantite) + ' unités'],
        ['Stock isolé en zone NC', a.isole], ['Fiche de réception', a.reception_id || '–'],
        ['Odoo', essai ? 'mode ESSAI : rien de créé' : a.odoo_nom ? 'alerte ' + a.odoo_nom + ' créée à l’étape « ' + AQ_ETAPE + ' »' : 'non créée (' + (a.erreur || 'erreur') + ')']]
        .map(function (l) { return '<tr><th style="text-align:left">' + esc_(l[0]) + '</th><td>' + esc_(l[1]) + '</td></tr>'; }).join('') + '</table>' +
      '<p>Le dépôt a appelé l’achat avant l’envoi. <b>Achat :</b> valider ou rejeter la NC dans Odoo (Qualité › Alertes qualité), puis envoyer la réclamation officielle au fournisseur. La direction générale est informée par ce mail.</p>' +
      '<p>' + blobs.length + ' photo(s) jointe(s).</p>' + (essai ? '<p>Mode ESSAI.</p>' : '') + alerteCle_(),
    attachments: blobs
  });
}

/** Les personnes cochées « Reçoit les alertes qualité » (page admin) reçoivent la notification sur leur téléphone. */
function aqDestinataires_() { return actifsPush_().filter(function (x) { return x.alertes_qa === 'oui'; }); }
function aqPush_(a) {
  var gens = aqDestinataires_();
  if (!gens.length) return;
  diffuser_(gens, 'qualite', a.nom, (a.mode !== 'reel' ? '[ESSAI] ' : '') + 'Alerte qualité ' + a.id,
    coupe_(a.produit + ' : ' + a.defauts + ' (' + nombreFr_(a.quantite) + ' u, ' + a.lieu + ')' + (a.fournisseur ? ' – ' + a.fournisseur : '') + '. Signalée par ' + a.nom + '.', PUSH_MAX));
}

/** Liste pour la page admin (300 dernières). */
function aqListe_() {
  return lire_('AlertesQualite').map(function (a) {
    return { id: a.id, date: a.date, nom: a.nom, lieu: a.lieu, produit: a.produit, fournisseur: a.fournisseur, defauts: a.defauts,
      quantite: a.quantite, isole: a.isole, mode: a.mode, odoo: a.odoo_nom, erreur: a.erreur };
  }).reverse().slice(0, 300);
}
