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
 * Version 6.4 (25/12/2026, conformité ISO 9001 § 8.7 et § 10.2, choix de Fares) :
 *  - le n° de registre est celui d'Odoo (QA…) : on n'écrit plus le champ « name », le texte va dans « Titre » ;
 *  - tout en QCM : précision par défaut, emplacement, réception ; « Autre » ouvre un champ ;
 *  - gravité proposée (majeure 7 jours, mineure 15 jours), confirmée par l'achat dans Odoo.
 * Mode ESSAI : rien n'est écrit dans Odoo, le mail part avec [ESSAI].
 * Odoo : seule écriture permise ici, la création de l'alerte (quality.alert), photos comprises (champs Photo 1 / 2 / 3).
 */

var AQ_PHOTOS_MAX = 3, AQ_PHOTO_MAX_OCTETS = 1024 * 1024;
var AQ_DEFAUTS = ['Déformé / cassé', 'Percé / fuite', 'Fermeture / couvercle', 'Quantité manquante', 'Mauvais article',
  'Impression / étiquette', 'Sale / odeur / corps étranger', 'Abîmé au transport', 'Autre'];
// Les mêmes listes sont dans app.js (AQ_PRECISIONS, AQ_EMPLACEMENTS) ; un test vérifie qu'elles sont identiques.
var AQ_PRECISIONS = {
  'Déformé / cassé': ['Produit déformé', 'Produit cassé', 'Carton écrasé', 'Palette effondrée'],
  'Percé / fuite': ['Trou visible', 'Fuite au fond', 'Soudure ouverte', 'Film déchiré'],
  'Fermeture / couvercle': ['Ne ferme pas', 'S’ouvre tout seul', 'Mauvaise taille', 'Couvercle absent'],
  'Quantité manquante': ['Carton incomplet', 'Sachet incomplet', 'Carton entier manquant', 'Palette incomplète'],
  'Mauvais article': ['Autre référence dans le carton', 'Mauvaise taille', 'Mauvaise couleur', 'Articles mélangés'],
  'Impression / étiquette': ['Étiquette absente', 'Étiquette illisible', 'Étiquette fausse', 'Impression ratée', 'Mauvaise couleur ou logo'],
  'Sale / odeur / corps étranger': ['Poussière ou saleté', 'Mauvaise odeur', 'Corps étranger', 'Humidité ou moisissure', 'Trace de nuisible'],
  'Abîmé au transport': ['Carton écrasé', 'Carton mouillé', 'Carton déchiré', 'Palette renversée']
};
var AQ_EMPLACEMENTS = ['Zone quarantaine', 'SS1', 'SS2', 'SS2 BIS', 'SS3'];
var AQ_HYGIENE = 'Sale / odeur / corps étranger', AQ_DELAIS = { Majeure: 7, Mineure: 15 };   // PRO-MAN-02 § 4.3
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

/**
 * Texte des précisions à partir des choix cochés. details : { défaut: { choix: […], autre: '' } }.
 * Chaque défaut doit avoir au moins une précision ; le texte libre ne sert que pour « Autre ».
 */
function aqPrecisions_(defauts, details) {
  return defauts.map(function (d) {
    var x = details[d] || {}, liste = AQ_PRECISIONS[d];
    var c = liste ? (Array.isArray(x.choix) ? x.choix : []).filter(function (p, i, t) { return liste.indexOf(p) >= 0 && t.indexOf(p) === i; }) : [];
    var autre = String(x.autre || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (autre) c = c.concat(autre);
    if (!c.length) throw new Error(liste ? 'Coche une précision pour « ' + d + ' »' : 'Précise le défaut « Autre »');
    return d + ' : ' + c.join(', ');
  }).join('. ');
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
  // Page d'avant la 6.4 encore ouverte sur un téléphone : pas de « details », on garde ses règles (rien n'est perdu).
  var v64 = !!(q.details && typeof q.details === 'object');
  var precisions = v64 ? aqPrecisions_(defauts, q.details) : String(q.precisions || '').trim().slice(0, 1000);
  if (!v64 && defauts.indexOf('Autre') >= 0 && !precisions) throw new Error('Précise le défaut « Autre »');
  var qte = Number(String(q.quantite || '').replace(',', '.'));
  if (!(qte > 0)) throw new Error('Indique la quantité concernée (en unités)');
  var isole = AQ_ISOLE[q.isole] ? q.isole : '';
  if (!isole) throw new Error('Indique si le stock est isolé en zone NC');
  var photos = (Array.isArray(q.photos) ? q.photos : []).map(String).filter(function (p, i, t) { return /^[A-Za-z0-9_-]{2,80}$/.test(p) && t.indexOf(p) === i; });
  if (!photos.length) throw new Error('Prends au moins une photo');
  if (photos.length > AQ_PHOTOS_MAX) throw new Error('3 photos au plus');
  var emplacement = String(q.emplacement || '').trim().slice(0, 80), picking = parseInt(q.picking_id, 10) || 0;
  if (v64 && lieu !== 'reception') {
    if (!emplacement) throw new Error('Indique l\'emplacement');
    if (!picking && q.reception_inconnue !== true) throw new Error('Choisis la réception, ou « Réception inconnue »');
  }
  return { lieu: lieu, pid: pid, defauts: defauts, precisions: precisions, qte: qte, isole: isole, photos: photos,
    emplacement: emplacement, inconnue: v64 && lieu !== 'reception' && !picking, reception_id: String(q.reception_id || '').slice(0, 40),
    fournisseur_id: parseInt(q.fournisseur_id, 10) || 0, picking_id: picking };
}

/** Dernières réceptions validées d'un article au dépôt (5 au plus), pour le QCM « De quelle réception ? ». Lecture seule. */
function aqReceptions_(m, q) {
  var pid = parseInt(q.produit_id, 10);
  if (!pid) throw new Error('Choisis le produit concerné');
  var ordre = [], qtes = {};
  odoo_('stock.move.line', 'search_read', [[['product_id', '=', pid], ['state', '=', 'done'], ['picking_id.picking_type_id', '=', TYPE_RECEPTION_DEPOT]]],
    { fields: ['picking_id', 'quantity_product_uom', 'date'], order: 'date desc, id desc', limit: 100 }).forEach(function (l) {
    var id = m2o_(l.picking_id);
    if (!id) return;
    if (qtes[id] === undefined) { qtes[id] = 0; ordre.push(id); }
    qtes[id] += Number(l.quantity_product_uom || 0);
  });
  if (!ordre.length) return { receptions: [] };
  var par = {};
  odoo_('stock.picking', 'search_read', [[['id', 'in', ordre]]], { fields: ['name', 'origin', 'date_done', 'partner_id'] }).forEach(function (p) { par[p.id] = p; });
  return { receptions: ordre.map(function (id) { return par[id]; }).filter(function (p) { return p && !/^retour/i.test(String(p.origin || '')); }).slice(0, 5).map(function (p) {
    return { id: p.id, name: p.name, date: isoOdoo_(p.date_done), qte: qtes[p.id], fournisseur: p.partner_id ? p.partner_id[1] : '' };
  }) };
}

/** Réception choisie : doit être une réception du dépôt. Renvoie aussi son fournisseur (la société, pas le contact). */
function aqReception_(id) {
  var p = odoo_('stock.picking', 'search_read', [[['id', '=', id], ['picking_type_id', '=', TYPE_RECEPTION_DEPOT]]], { fields: ['name', 'date_done', 'partner_id'] })[0];
  if (!p) throw new Error('Réception introuvable dans Odoo : choisis-la de nouveau');
  var par = p.partner_id ? odoo_('res.partner', 'read', [[m2o_(p.partner_id)]], { fields: ['name', 'commercial_partner_id'] })[0] : null;
  return { id: p.id, name: p.name, date: p.date_done ? Utilities.formatDate(new Date(isoOdoo_(p.date_done)), TZ, 'dd/MM/yyyy') : '', fournisseur_id: par ? m2o_(par.commercial_partner_id) || par.id : 0 };
}

/** NC semblables : même règle que le champ calculé d'Odoo (même article, même fournisseur s'il est connu, 12 mois). null = pas pu être lu. */
function aqSemblables_(art, f) {
  var dom = [['product_tmpl_id', '=', art.tmpl], ['create_date', '>=', utcOdoo_(Date.now() - 365 * 86400000)]];
  if (f.id) dom.push(['partner_id', '=', f.id]);
  try { return Number(odoo_('quality.alert', 'search_count', [dom])) || 0; } catch (e) { return null; }
}

/** Gravité proposée (PRO-MAN-02 § 4.3) : majeure si hygiène ou récidive, mineure sinon. L'achat la confirme ou la change dans Odoo. */
function aqGravite_(defauts, semblables) { return defauts.indexOf(AQ_HYGIENE) >= 0 || semblables > 0 ? 'Majeure' : 'Mineure'; }
function aqEcheance_(a) { return Utilities.formatDate(new Date(new Date(a.date).getTime() + AQ_DELAIS[a.gravite] * 86400000), TZ, 'dd/MM/yyyy'); }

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
 * Envoi de l'alerte. q : { aq_id, appele:true, lieu, reception_id?, fournisseur_id?, produit_id, defauts:[…], details:{défaut:{choix, autre}},
 *   quantite, emplacement, picking_id | reception_inconnue:true, isole:'oui'|'non'|'aucun', photos:[id Drive] }
 */
function aqEnvoyer_(m, q) {
  var tmp = aqIdValide_(q.aq_id), deja = lire_('AlertesQualite').filter(function (a) { return a.photos && a.photos.indexOf(tmp) >= 0; })[0];
  if (deja) return { id: deja.id, deja: true, odoo: deja.odoo_nom || '', essai: deja.mode !== 'reel' };
  var v = aqVerifier_(q);
  var p = odoo_('product.product', 'read', [[v.pid]], { fields: ['default_code', 'name', 'product_tmpl_id'] })[0];
  if (!p) throw new Error('Produit introuvable dans Odoo');
  var art = { id: p.id, ref: p.default_code || '', nom: p.name || '', tmpl: m2o_(p.product_tmpl_id) };
  var rec = null;
  if (v.picking_id) {
    // Depuis une fiche de réception, un lien illisible n'empêche pas l'alerte ; choisie dans la liste, la réception doit exister.
    try { rec = v.lieu === 'reception' ? receptionDeFiche_(v.picking_id, v.fournisseur_id) : aqReception_(v.picking_id); } catch (e) { if (v.lieu !== 'reception') throw e; }
    if (rec && !v.fournisseur_id) v.fournisseur_id = rec.fournisseur_id || 0;
  }
  var f = aqFournisseur_(v, art), now = new Date(), essai = essai_(), semblables = aqSemblables_(art, f);
  // Seules les photos prises pour CETTE alerte (nom « AQT-…-heure.jpg » donné par aqPhoto_) sont acceptées.
  var blobs = v.photos.map(function (id, i) {
    var b = DriveApp.getFileById(id).getBlob();
    if (String(b.getName()).indexOf(tmp + '-') !== 0) throw new Error('Photo inconnue : reprends la photo');
    return b.setName('photo-' + (i + 1) + '.jpg');
  });
  var a = { id: aqNumero_(now), date: now.toISOString(), magasinier_id: m.id, nom: m.nom, source: v.lieu === 'reception' ? 'reception' : 'depot',
    lieu: AQ_LIEUX[v.lieu], reception_id: v.reception_id, fournisseur_id: f.id || '', fournisseur: f.nom, produit_id: art.id,
    produit: (art.ref ? '[' + art.ref + '] ' : '') + art.nom, defauts: v.defauts.join(', '), precisions: v.precisions, quantite: v.qte,
    emplacement: v.emplacement, isole: AQ_ISOLE[v.isole], photos: tmp + ' ' + v.photos.join(' '), mode: essai ? 'essai' : 'reel', odoo_id: '', odoo_nom: '', erreur: '',
    picking_id: rec ? rec.id : '', reception: rec ? rec.name + (rec.date ? ' du ' + rec.date : '') : v.inconnue ? 'Inconnue' : '',
    semblables: semblables === null ? '' : semblables, gravite: aqGravite_(v.defauts, semblables) };
  var err = [];
  if (!essai) {
    try { aqOdoo_(a, art, f, v, blobs); } catch (e) { err.push('alerte Odoo non créée : ' + e.message); }
  }
  a.erreur = err.join(' ; ');
  try { aqMail_(a, blobs); } catch (e) { err.push('mail non envoyé : ' + e.message); }
  a.erreur = err.join(' ; ');
  ajouter_('AlertesQualite', a);
  try { aqPush_(a); } catch (e) { /* la notification n'empêche jamais l'alerte */ }
  return { id: a.id, odoo: a.odoo_nom, essai: essai, fournisseur: f.nom, gravite: a.gravite, erreur: a.erreur };
}

function aqReceptionTexte_(a) {
  if (a.reception === 'Inconnue') return 'Inconnue (déclaré par le dépôt)';
  return [a.reception, a.reception_id ? 'fiche ' + a.reception_id : ''].filter(Boolean).join(', ') || 'Non reliée';
}

/** Création de l'alerte dans Odoo, avec ses photos (champs dédiés). */
function aqOdoo_(a, art, f, v, blobs) {
  var desc = '<p><b>Alerte ' + esc_(a.id) + ' (EJEM Stock)</b>, signalée par ' + esc_(a.nom) + ' le ' + dateFr_(a.date) + '.</p><ul>' +
    '<li>Lieu : ' + esc_(a.lieu) + (a.emplacement ? ' – ' + esc_(a.emplacement) : '') + '</li>' +
    '<li>Défaut(s) : ' + esc_(a.defauts) + '</li>' + (a.precisions ? '<li>Précisions : ' + esc_(a.precisions) + '</li>' : '') +
    '<li>Quantité concernée : ' + esc_(nombreFr_(a.quantite)) + ' unités</li><li>Stock isolé en zone NC : ' + esc_(a.isole) + '</li>' +
    '<li>Réception : ' + esc_(aqReceptionTexte_(a)) + '</li>' +
    '<li>Gravité proposée : ' + a.gravite + ' (à confirmer par l\'achat), traitement avant le ' + aqEcheance_(a) + '</li></ul>' +
    '<p>L\'achat a été appelé par le dépôt avant l\'envoi. À l\'acheteuse de valider ou de rejeter la NC.</p>';
  // Pas de « name » : Odoo donne lui-même le n° de registre (QA…). Le texte va dans le champ « Titre ».
  var vals = { title: 'NC ' + (art.ref || art.nom) + ' – ' + a.defauts.split(', ')[0] + ' (' + a.lieu + ')', description: desc,
    product_id: art.id, product_tmpl_id: art.tmpl, x_studio_origine_de_la_nc: AQ_LIEUX[v.lieu], x_studio_stock_isole: AQ_ISOLE[v.isole] };
  if (f.id) vals.partner_id = f.id;
  // Réception de la fiche ou choisie dans la liste → champ standard « Transfert » de l'alerte.
  if (a.picking_id) vals.picking_id = a.picking_id;
  var etape = aqIds_('quality.alert.stage', [AQ_ETAPE])[0];
  if (etape) vals.stage_id = etape;
  var tags = aqIds_('quality.tag', a.defauts.split(', '));
  if (tags.length) vals.tag_ids = [[6, 0, tags]];
  var equipe = odoo_('quality.alert.team', 'search_read', [[]], { fields: ['id'], order: 'sequence asc, id asc', limit: 1 })[0];
  if (equipe) vals.team_id = equipe.id;
  // Photos dans les champs dédiés « Photo 1 / 2 / 3 » de l'onglet Fiche de non-conformité (choix de Fares, 20/12/2026, plutôt que le trombone).
  blobs.forEach(function (b, i) { vals['x_studio_photo_' + (i + 1)] = Utilities.base64Encode(b.getBytes()); });
  vals.x_studio_gravite = a.gravite;
  var id;
  try { id = odoo_('quality.alert', 'create', [vals]); } catch (e) {
    // Champ « Gravité » pas encore créé dans Odoo : Odoo refuse avant de créer quoi que ce soit, on repart sans lui (la gravité reste dans la description).
    if (!/x_studio_gravite/.test(e.message)) throw e;
    delete vals.x_studio_gravite;
    id = odoo_('quality.alert', 'create', [vals]);
  }
  id = Array.isArray(id) ? id[0] : id;
  a.odoo_id = id;
  try { a.odoo_nom = odoo_('quality.alert', 'read', [[id]], { fields: ['name'] })[0].name || ''; } catch (e) { a.odoo_nom = ''; }
}

function aqTable_(titre, lignes) {
  return '<table border="1" cellpadding="6" style="border-collapse:collapse;border-color:#cfd3d8;font-size:13px;width:100%;max-width:720px;margin:0 0 16px">' +
    '<caption style="text-align:left;font-weight:bold;font-size:15px;color:#714B67;padding:4px 0">' + titre + '</caption>' +
    lignes.map(function (l) { return '<tr><th style="text-align:left;vertical-align:top;width:33%;background:#f7f5f7">' + esc_(l[0]) + '</th><td>' + esc_(l[1]) + '</td></tr>'; }).join('') + '</table>';
}

/** Mail de l'alerte : signalement, gravité et délai, suite à donner (qui, quoi, pour quand), procédure. */
function aqMail_(a, blobs) {
  var dest = reglage_('aq_emails', AQ_EMAIL_DEFAUT);
  if (!dest) return;
  var essai = a.mode !== 'reel', maj = a.gravite === 'Majeure', fin = aqEcheance_(a), num = a.odoo_nom || '';
  var suite = [['Achat, dès réception', 'Valider ou rejeter la NC dans Odoo (Qualité › Alertes qualité), confirmer la gravité, envoyer la réclamation écrite au fournisseur'],
    ['Achat, avant le ' + fin, 'Remplir la cause, la décision sur le produit et les actions correctives'],
    ['DO & Qualité, 30 jours après les actions', 'Vérifier l’efficacité, puis clôturer']];
  if (a.isole === AQ_ISOLE.non) suite.unshift(['Dépôt, tout de suite', 'Isoler le stock en zone NC']);
  if (!essai && !a.odoo_id) suite.unshift(['Achat, tout de suite', 'Créer l’alerte à la main dans Odoo : elle n’a pas pu être créée (' + (a.erreur || 'erreur') + ')']);
  MailApp.sendEmail({
    to: dest, name: 'EJEM Alerte qualité',
    subject: (essai ? '[ESSAI] ' : '') + 'ALERTE QUALITÉ ' + (num ? num + ' (' + a.id + ')' : a.id) + ' – ' + a.produit + (a.fournisseur ? ' – ' + a.fournisseur : '') + ' (' + a.lieu + ')',
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2328">' +
      '<div style="background:' + (maj ? '#b32626' : '#b0560b') + ';color:#ffffff;padding:10px 12px;max-width:720px;margin:0 0 14px"><b>Non-conformité ' + a.gravite.toUpperCase() + '</b> (gravité proposée, à confirmer par l’achat)<br>' +
      'Cause, décision et actions correctives avant le <b>' + fin + '</b> (' + AQ_DELAIS[a.gravite] + ' jours)</div>' +
      (a.odoo_id ? '<p><a href="' + esc_(cfg_().url + '/mail/view?model=quality.alert&res_id=' + a.odoo_id) + '" style="display:inline-block;background:#017E84;color:#ffffff;padding:10px 16px;font-weight:bold;text-decoration:none">Ouvrir la fiche ' + esc_(num) + ' dans Odoo</a></p>' : '') +
      aqTable_('1. Signalement', [['N° de registre', essai ? 'mode ESSAI : rien de créé dans Odoo (' + a.id + ')' : a.odoo_id ? num + ' (alerte EJEM Stock ' + a.id + '), étape « ' + AQ_ETAPE + ' »' : 'PAS CRÉÉE dans Odoo (' + a.id + ')'],
        ['Déclaré par', a.nom + ', le ' + dateFr_(a.date)], ['Lieu', a.lieu + (a.emplacement ? ' – ' + a.emplacement : '')], ['Produit', a.produit], ['Fournisseur', a.fournisseur || 'inconnu'],
        ['Réception', aqReceptionTexte_(a)], ['Défaut(s)', a.defauts], ['Précisions', a.precisions || '–'], ['Quantité concernée', nombreFr_(a.quantite) + ' unités'],
        ['Stock isolé en zone NC', a.isole], ['NC semblables (12 mois)', a.semblables === '' ? 'non lu dans Odoo' : a.semblables]]) +
      aqTable_('2. Suite à donner', suite) +
      '<p>' + blobs.length + ' photo(s) jointe(s).</p>' +
      '<p style="color:#5d6470;font-size:13px">Procédure PRO-MAN-02 (gestion des non-conformités). Fiche FOR-MAN-01 à imprimer depuis l’alerte Odoo. ISO 9001:2015 § 8.7 et § 10.2.<br>' +
      'Le dépôt a appelé l’achat avant l’envoi. La direction générale est informée par ce mail.</p>' + (essai ? '<p>Mode ESSAI.</p>' : '') + alerteCle_() + '</div>',
    attachments: blobs
  });
}

/** Les personnes cochées « Reçoit les alertes qualité » (page admin) reçoivent la notification sur leur téléphone. */
function aqDestinataires_() { return actifsPush_().filter(function (x) { return x.alertes_qa === 'oui'; }); }
function aqPush_(a) {
  var gens = aqDestinataires_();
  if (!gens.length) return;
  diffuser_(gens, 'qualite', a.nom, (a.mode !== 'reel' ? '[ESSAI] ' : '') + 'Alerte qualité ' + a.id,
    coupe_('NC ' + a.gravite.toLowerCase() + '. ' + a.produit + ' : ' + a.defauts + ' (' + nombreFr_(a.quantite) + ' u, ' + a.lieu + ')' + (a.fournisseur ? ' – ' + a.fournisseur : '') + '. Signalée par ' + a.nom + '.', PUSH_MAX));
}

/** Liste pour la page admin (300 dernières). */
function aqListe_() {
  return lire_('AlertesQualite').map(function (a) {
    return { id: a.id, date: a.date, nom: a.nom, lieu: a.lieu, produit: a.produit, fournisseur: a.fournisseur, defauts: a.defauts,
      quantite: a.quantite, isole: a.isole, mode: a.mode, odoo: a.odoo_nom, erreur: a.erreur };
  }).reverse().slice(0, 300);
}
