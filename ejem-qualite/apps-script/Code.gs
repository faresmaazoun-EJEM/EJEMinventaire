/**
 * EJEM Qualité — pilotage ISO 9001 / HACCP de la direction.
 * Appli web Google Apps Script du compte contact@ejem.tn, accès « Moi uniquement » : la connexion Google sert de porte.
 * Aucune clé Odoo ici : les indicateurs sont demandés au relais EJEM Stock (propriétés STOCK_URL et QUALITE_KEY).
 * Mise en place : exécuter installer() une fois dans l'éditeur, puis Déployer › Application Web.
 */
var TZ = 'Africa/Tunis';
var COLONNES = ['id', 'code', 'version', 'titre', 'statut', 'depose_le', 'fichier_id', 'empreinte', 'approuve_le', 'approuve_par', 'publie_le', 'original_id'];
var APPROBATEUR = 'Jamel Maazoun';
var EMAIL_DEFAUT = 'contact@ejem.tn';

function props_() { return PropertiesService.getScriptProperties(); }
function classeur_() { return SpreadsheetApp.openById(props_().getProperty('SHEET_ID')); }
function maintenant_() { return Utilities.formatDate(new Date(), TZ, "dd/MM/yyyy 'à' HH'h'mm"); }
function emails_() { return props_().getProperty('EMAILS') || EMAIL_DEFAUT; }

/** À lancer une fois : classeur, dossiers Drive (non partagés) et déclencheurs. */
function installer() {
  var p = props_();
  if (!p.getProperty('SHEET_ID')) {
    var ss = SpreadsheetApp.create('EJEM Qualité – registre');
    ss.getSheets()[0].setName('Documents').appendRow(COLONNES);
    ss.getSheets()[0].getRange('A:L').setNumberFormat('@');   // tout en texte : la version « 01 » garde son zéro
    var hi = ss.insertSheet('Historique'); hi.appendRow(['mois', 'kpi', 'valeur', 'n', 't', 'releve_le']); hi.getRange('A:A').setNumberFormat('@');
    var ac = ss.insertSheet('Actions'); ac.getRange('A:E').setNumberFormat('@'); ac.appendRow(['k', 'action', 'responsable', 'date', 'cause']);   // plan d'actions, date « aaaa-MM-jj »
    feuilleTaches_(ss);
    p.setProperty('SHEET_ID', ss.getId());
  }
  if (!p.getProperty('DOSSIER_ID')) {
    var d = DriveApp.createFolder('EJEM Qualité – documents');
    p.setProperty('DOSSIER_ID', d.getId());
    p.setProperty('DEPOT_ID', d.createFolder('À déposer').getId());
  }
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('bilanMensuel').timeBased().onMonthDay(1).atHour(8).create();
  ScriptApp.newTrigger('ramasserDepot').timeBased().everyHours(1).create();
  ScriptApp.newTrigger('rappelsEcheances').timeBased().everyDays(1).atHour(8).create();
  Logger.log('Installé. Dossier de dépôt : https://drive.google.com/drive/folders/' + p.getProperty('DEPOT_ID'));
}

function doGet() {
  return HtmlService.createTemplateFromFile('Index').evaluate().setTitle('EJEM Qualité')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* ---------- Documents ---------- */
function lireDocs_() {
  var v = classeur_().getSheetByName('Documents').getDataRange().getValues(), t = v.shift();
  return v.map(function (l, i) { var o = { ligne: i + 2 }; t.forEach(function (c, j) { o[c] = l[j] === null ? '' : String(l[j]); }); if (/^\d$/.test(o.version)) o.version = '0' + o.version; return o; });
}
function ecrire_(ligne, champs) {
  var f = classeur_().getSheetByName('Documents');
  Object.keys(champs).forEach(function (c) { f.getRange(ligne, COLONNES.indexOf(c) + 1).setValue(champs[c]); });
}
function empreinte_(blob) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, blob.getBytes())
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

/** Enregistre un PDF comme nouvelle version « en attente ». Un même PDF déposé deux fois est ignoré. */
function enregistrer_(blob, info) {
  var e = empreinte_(blob), docs = lireDocs_();
  if (docs.some(function (d) { return d.empreinte === e && d.statut !== 'remplace'; })) return null;
  // Une version en attente du même code est remplacée par le nouveau dépôt (Claude redépose à chaque changement).
  docs.filter(function (d) { return d.code === info.code && d.statut === 'attente'; }).forEach(retirer_);
  var nom = info.code + '_v' + info.version + '.pdf';
  var f = DriveApp.getFolderById(props_().getProperty('DOSSIER_ID')).createFile(blob.setName(nom));
  var id = Utilities.getUuid().slice(0, 8);
  classeur_().getSheetByName('Documents').appendRow([id, info.code, info.version, info.titre || info.code, 'attente', maintenant_(), f.getId(), e, '', '', '', '']);
  // Pas d'e-mail au dépôt : un seul e-mail par mois (bilanMensuel), décision du 22/12/2026. La cloche de l'appli montre l'attente.
  return id;
}
function retirer_(d) {
  [d.fichier_id, d.original_id].forEach(function (id) { if (id) try { DriveApp.getFileById(id).setTrashed(true); } catch (e) { /* déjà retiré */ } });
  ecrire_(d.ligne, { statut: 'remplace', fichier_id: '', original_id: '' });
}

/** Ramasse les PDF du dossier « À déposer » (nom : CODE_vNN_Titre.pdf). Les noms hors règle restent sur place. */
function ramasserDepot() { return surveiller_('le ramassage des documents déposés', 2, ramasserDepot_); }
function ramasserDepot_() {
  var it = DriveApp.getFolderById(props_().getProperty('DEPOT_ID')).getFiles(), n = 0;
  while (it.hasNext()) {
    var f = it.next(), info = lireNomFichier_(f.getName());
    if (!info) continue;
    enregistrer_(f.getBlob(), info); f.setTrashed(true); n++;
  }
  return n;
}

/** Dépôt depuis l'appli (bouton « Déposer un PDF »). */
function deposer(nom, base64) {
  var info = lireNomFichier_(nom);
  if (!info) throw new Error('Nom attendu : CODE_vNN_Titre.pdf (exemple : PRO-ACH-01_v01_Selection des fournisseurs.pdf)');
  var id = enregistrer_(Utilities.newBlob(Utilities.base64Decode(base64), 'application/pdf', nom), info);
  if (!id) throw new Error('Ce PDF est déjà dans l\'appli.');
  return etat();
}

/** Heure de l'approbation, donnée par le serveur (la même pour tous les documents d'un « Tout approuver »). */
function heure() { return maintenant_(); }

/** PDF déposé d'un document en attente : l'appli y écrit la mention d'approbation (pdf-lib, dans le navigateur). */
function pdf(id) {
  var d = lireDocs_().filter(function (x) { return x.id === id && x.statut === 'attente' && x.fichier_id; })[0];
  if (!d) throw new Error('Document introuvable');
  return Utilities.base64Encode(DriveApp.getFileById(d.fichier_id).getBlob().getBytes());
}

/** Nom de fichier sans caractère interdit. */
function nomPropre_(t) { return String(t).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function nomPdf_(d) { return nomPropre_(d.code + '_v' + d.version + '_' + d.titre + (d.statut === 'approuve' ? ' (approuvé)' : ' (en attente d\'approbation)')) + '.pdf'; }

/**
 * Téléchargement d'un document (en attente ou approuvé) : le fichier passe par l'appli, pas par un lien Drive,
 * car un lien Drive répond 403 quand le navigateur est connecté d'abord à un autre compte Google.
 */
function telecharger(id) {
  var d = lireDocs_().filter(function (x) { return x.id === id && (x.statut === 'attente' || x.statut === 'approuve') && x.fichier_id; })[0];
  if (!d) throw new Error('Document introuvable');
  return { nom: nomPdf_(d), type: 'application/pdf', base64: Utilities.base64Encode(DriveApp.getFileById(d.fichier_id).getBlob().getBytes()) };
}

/**
 * Dossier complet pour l'auditeur : un ZIP des documents en vigueur (dernière version de chaque code, approuvée ou en attente)
 * avec un sommaire. Fabriqué à la demande et renvoyé à l'appli, rien n'est gardé dans Drive.
 */
function archive() {
  var par = docsCourants_(sansRetires_(lireDocs_())), codes = Object.keys(par).sort();
  if (!codes.length) throw new Error('Aucun document à télécharger');
  var lignes = [['Code', 'Version', 'Titre', 'Statut', 'Déposé le', 'Approuvé par', 'Approuvé le', 'Empreinte SHA-256 du PDF déposé', 'Fichier']];
  var blobs = codes.map(function (c) {
    var d = par[c], nom = nomPdf_(d);
    lignes.push([d.code, d.version, d.titre, d.statut === 'approuve' ? 'Approuvé' : 'En attente d\'approbation', d.depose_le, d.approuve_par, d.approuve_le, d.empreinte, nom]);
    return DriveApp.getFileById(d.fichier_id).getBlob().setName(nom);
  });
  var csv = '\uFEFF' + lignes.map(function (l) { return l.map(function (x) { return '"' + String(x === null || x === undefined ? '' : x).replace(/"/g, '""') + '"'; }).join(';'); }).join('\r\n');
  blobs.unshift(Utilities.newBlob(csv, 'text/csv', '00_Sommaire.csv'));
  var prefixe = 'EJEM Qualité – dossier complet ', vieux = DriveApp.getFolderById(props_().getProperty('DOSSIER_ID')).getFiles();
  while (vieux.hasNext()) { var f = vieux.next(); if (f.getName().indexOf(prefixe) === 0) f.setTrashed(true); } // exports de la version 4
  var nomZip = prefixe + Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd HH'h'mm") + '.zip';
  return { nom: nomZip, type: 'application/zip', n: codes.length, base64: Utilities.base64Encode(Utilities.zip(blobs, nomZip).getBytes()) };
}

/**
 * Approuve un document : reçoit le PDF portant la mention, le range à côté du PDF déposé (gardé : c'est lui que l'empreinte prouve),
 * retire l'ancienne version approuvée du même code. Toute approbation est signée du nom de l'approbateur (décision du 22/12/2026).
 */
function approuverUn(id, quand, base64) {
  var docs = lireDocs_(), d = docs.filter(function (x) { return x.id === id && x.statut === 'attente'; })[0];
  if (!d) throw new Error('Document déjà approuvé ou introuvable');
  var octets = Utilities.base64Decode(base64);
  if (String.fromCharCode(octets[0] & 0xff, octets[1] & 0xff, octets[2] & 0xff, octets[3] & 0xff) !== '%PDF') throw new Error('PDF approuvé illisible');
  docs.filter(function (x) { return x.code === d.code && x.statut === 'approuve'; }).forEach(retirer_);
  var f = DriveApp.getFolderById(props_().getProperty('DOSSIER_ID')).createFile(Utilities.newBlob(octets, 'application/pdf', d.code + '_v' + d.version + '_approuve.pdf'));
  ecrire_(d.ligne, { statut: 'approuve', approuve_le: quand, approuve_par: APPROBATEUR, original_id: d.fichier_id, fichier_id: f.getId() });
  return true;
}

/** Fin d'une approbation : un seul e-mail « Approuvé par Jamel » avec les PDF approuvés en pièces jointes. */
function cloturer(ids, quand) {
  var faits = lireDocs_().filter(function (d) { return (ids || []).indexOf(d.id) >= 0 && d.statut === 'approuve' && d.approuve_le === quand; });
  if (faits.length) {
    try {
      MailApp.sendEmail(emails_(), 'Approuvé par Jamel – ' + faits.map(function (d) { return d.code + ' v' + d.version; }).join(', '),
        'Approuvé par ' + APPROBATEUR + ' le ' + quand + ' :\n\n' + faits.map(function (d) { return '• ' + d.code + ' v' + d.version + ' – ' + d.titre + '\n  Empreinte du document déposé : ' + d.empreinte; }).join('\n') +
        '\n\nLes PDF approuvés sont joints. Écris « publie » à Claude pour mettre à jour Odoo Connaissances.\n',
        { attachments: faits.map(function (d) { return DriveApp.getFileById(d.fichier_id).getBlob(); }) });
    } catch (err) { /* l'approbation reste valable */ }
  }
  return etat();
}

/* ---------- Indicateurs ---------- */
/** annee et mois (« aaaa-MM », photos HACCP) demandés à EJEM Stock ; vides = en cours. Chaque année a son propre cache. */
function kpiStock_(forcer, annee, mois) {
  var p = props_(), url = p.getProperty('STOCK_URL'), cle = p.getProperty('QUALITE_KEY');
  if (!url || !cle) return { erreur: 'Lien avec EJEM Stock pas encore réglé (STOCK_URL et QUALITE_KEY).' };
  var cache = CacheService.getScriptCache(), k = 'kpi' + (annee ? '_' + annee : ''), x = forcer ? null : cache.get(k);
  if (x) return JSON.parse(x);
  try {
    var r = JSON.parse(UrlFetchApp.fetch(url, { method: 'post', contentType: 'text/plain', muteHttpExceptions: true,
      payload: JSON.stringify({ action: 'kpi_qualite', cle: cle, forcer: !!forcer, annee: annee, mois: mois }) }).getContentText());
    if (!r.ok) return { erreur: 'EJEM Stock : ' + r.erreur };
    cache.put(k, JSON.stringify(r), 1800);
    return r;
  } catch (e) { return { erreur: 'EJEM Stock injoignable : ' + e.message }; }
}
/** Appel d'une route d'EJEM Stock ; erreur claire si elle ne répond pas. */
function stock_(corps) {
  var p = props_(); corps.cle = p.getProperty('QUALITE_KEY');
  var r = JSON.parse(UrlFetchApp.fetch(p.getProperty('STOCK_URL'), { method: 'post', contentType: 'text/plain', muteHttpExceptions: true, payload: JSON.stringify(corps) }).getContentText());
  if (!r.ok) throw new Error('EJEM Stock : ' + r.erreur);
  return r;
}
/** Preuves derrière les indicateurs (parcours de l'auditeur). Lues après le premier affichage : EJEM Stock les garde 30 min. */
function preuves(forcer) { return stock_({ action: 'preuves_qualite', forcer: !!forcer }); }
/** PDF de l'attestation sanitaire d'un article. */
function attestation(id) { var r = stock_({ action: 'attestation_qualite', id: Number(id) }); return { nom: r.nom, type: r.type, base64: r.base64 }; }
/** Fichier Drive joint à une preuve, pour le dossier PDF de l'auditeur : PDF ou image seulement. */
function piece(id) {
  var b = DriveApp.getFileById(String(id)).getBlob(), t = b.getContentType();
  if (!/^(application\/pdf|image\/(jpeg|png))$/.test(t)) throw new Error('Type de fichier non prévu');
  return { nom: b.getName(), type: t, base64: Utilities.base64Encode(b.getBytes()) };
}
function historique_() {
  var v = classeur_().getSheetByName('Historique').getDataRange().getValues(); v.shift();
  // Google Sheets range « 2026-12 » comme une date : on la rend en « aaaa-MM », sinon l'écran reste sur « Chargement… ».
  return v.map(function (l) { return { mois: l[0] && l[0].getTime ? Utilities.formatDate(l[0], TZ, 'yyyy-MM') : String(l[0]), kpi: String(l[1]), valeur: l[2] === '' ? null : Number(l[2]) }; });
}
/** Dernière valeur relevée pour un indicateur avant le mois donné. */
function avant_(hist, k, mois) {
  var l = hist.filter(function (h) { return h.kpi === k && h.mois < mois && h.valeur !== null; }).sort(function (a, b) { return a.mois < b.mois ? 1 : -1; });
  return l.length ? l[0] : null;
}
function kpis_(forcer, annee, moisVoulu) {
  var s = kpiStock_(forcer, annee, moisVoulu), hist = historique_(), mois = Utilities.formatDate(new Date(), TZ, 'yyyy-MM'), l = [];
  var rhErr = (s.rh || {}).erreurs || [];
  var an = annee || Number(mois.slice(0, 4)), ech = echeancesDuJour_(), form = formationsDuJour_(ech);
  s.rh = kpiRh_(form, (s.rh || {}).prenoms, an);
  s.dir = kpiDir_(ech, an);
  if (!s.erreur) s.dir.dirObjectifs = objectifs_(s);   // EJEM Stock injoignable : à mesurer, pas une part calculée sur trois indicateurs
  PROCESSUS.forEach(function (P) {
    P.kpi.forEach(function (d) {
      var x = valeurKpi_(s, P, d), v = x.v === undefined ? null : x.v, a = avant_(hist, d.k, mois);
      l.push({ p: P.id, processus: P.nom, k: d.k, nom: d.nom, cible: d.cible, max: !!d.max, u: d.u, dec: d.dec, src: d.src, v: v, n: x.n, t: x.t, note: x.note || '',
        etat: etatKpi_(v, d.cible, d.max), avant: a ? a.valeur : null, moisAvant: a ? a.mois : '', variation: variation_(v, a ? a.valeur : null, d.dec) });
    });
  });
  var ach = s.achats || {};
  return { liste: l, mois: mois, historique: hist, erreur: s.erreur || '', erreurs: (ach.erreurs || []).concat((s.log || {}).erreurs || [], (s.com || {}).erreurs || [], rhErr), alertesAnciennes: ach.alertesAnciennes || 0, ouvertes: s.ouvertes || {},
    mesure_le: ach.calcule_le ? Utilities.formatDate(new Date(ach.calcule_le), TZ, 'dd/MM/yyyy HH:mm') : '' };
}

/* ---------- Échéances ---------- */
function lireJson_(cle) { return JSON.parse(props_().getProperty(cle) || '{}'); }
var ACTIONS_LUES = null;   // une seule lecture du classeur par exécution
/** Plan d'actions : onglet « Actions » du registre, hors du code car le dépôt GitHub est public. */
function lireActions_() {
  if (ACTIONS_LUES) return ACTIONS_LUES;
  var f = classeur_().getSheetByName('Actions'), v = f ? f.getDataRange().getValues().slice(1) : [];
  return ACTIONS_LUES = actions_(v.map(function (l) { return [l[0], l[1], l[2], l[3] && l[3].getTime ? Utilities.formatDate(l[3], TZ, 'yyyy-MM-dd') : String(l[3]), l[4] || '']; }));
}
function echeancesDuJour_() { return echeances_(lireJson_('ECHEANCES_FAITES'), Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), lireActions_()); }

function formationsDuJour_(ech) { return formations_(ech || echeancesDuJour_(), lireJson_('FORMATIONS_EFFICACES'), lireJson_('FORMATIONS_PRESENTS')); }

/** Texte saisi, sur une ligne, jamais une formule. */
function net_(t, n) { t = String(t || '').replace(/\s+/g, ' ').trim().slice(0, n); return /^[=+\-@]/.test(t) ? "'" + t : t; }

/* ---------- Menu « À faire » ---------- */
/** Onglet « Taches » du registre, hors du code car le dépôt GitHub est public : précisions sur une échéance existante (même k) ou tâche libre. */
function feuilleTaches_(ss) {
  var f = (ss || classeur_()).getSheetByName('Taches');
  if (!f) { f = (ss || classeur_()).insertSheet('Taches'); f.getRange('A:L').setNumberFormat('@'); f.appendRow(COL_TACHES); }
  return f;
}
var TACHES_LUES = null;
function lireTaches_() {
  if (TACHES_LUES) return TACHES_LUES;
  var f = classeur_().getSheetByName('Taches'), v = f ? f.getDataRange().getValues().slice(1) : [];
  return TACHES_LUES = fichesTaches_(v.map(function (l) { return l.map(function (x) { return x && x.getTime ? Utilities.formatDate(x, TZ, 'yyyy-MM-dd') : String(x === null || x === undefined ? '' : x); }); }));
}
/** « Ajouter une tâche » : elle ne compte dans aucun indicateur, contrairement à une ligne de l'onglet « Actions ». */
function ajouterTache(titre, qui, date) {
  var t = net_(titre, 200);
  if (!t) throw new Error('Écris la tâche à faire');
  if (PRENOMS.indexOf(qui) < 0) throw new Error('Choisis une personne');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date))) throw new Error('Choisis une date');
  feuilleTaches_().appendRow(['ta-' + Utilities.getUuid().slice(0, 8), t, qui, date, '', '', '', '', '', '', '', '']);
  TACHES_LUES = null;
  return etat();
}
/** Supprime une tâche ajoutée à la main (k « ta-… »), jamais une ligne du système qualité. */
function supprimerTache(k) {
  var f = feuilleTaches_(), v = f.getDataRange().getValues(), i = /^ta-/.test(k) ? v.map(function (l) { return String(l[0]); }).indexOf(k) : -1;
  if (i < 1) throw new Error('Tâche introuvable');
  f.deleteRow(i + 1);
  var faits = lireJson_('ECHEANCES_FAITES'); delete faits[k]; props_().setProperty('ECHEANCES_FAITES', JSON.stringify(faits));
  TACHES_LUES = null;
  return etat();
}

/**
 * Écart trouvé en audit interne (Fares, 01/01/2027) : une ligne de plus dans l'onglet « Actions », avec sa cause, un responsable et une date.
 * Elle suit les mêmes rappels et le même indicateur que les actions du registre des risques.
 */
function ajouterEcart(action, cause, qui, date) {
  var l = [net_(action, 300), net_(qui, 80), String(date || ''), net_(cause, 300)];
  if (!l[0] || !l[1] || !l[3]) throw new Error('Remplis l\'action, la cause et le responsable');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(l[2]) || isNaN(Date.parse(l[2]))) throw new Error('Choisis une date');
  var f = classeur_().getSheetByName('Actions');
  if (!f) throw new Error('Onglet « Actions » introuvable dans le registre');
  f.appendRow(['ec-' + Utilities.getUuid().slice(0, 8), l[0], l[1], l[2], l[3]]);
  ACTIONS_LUES = null;
  return etat();
}

/** Bouton « Fait » (fait = true) ou « Annuler » (false) d'une échéance : une action faite n'a plus de rappel. */
function marquerEcheance(k, fait) {
  if (!ECHEANCES.concat(lireActions_(), lireTaches_().filter(function (t) { return t.libre; })).some(function (e) { return e.k === k; })) throw new Error('Échéance introuvable');
  var f = lireJson_('ECHEANCES_FAITES');
  if (fait) f[k] = maintenant_();
  else { delete f[k]; ['FORMATIONS_EFFICACES', 'FORMATIONS_PRESENTS'].forEach(function (c) { var x = lireJson_(c); delete x[k]; props_().setProperty(c, JSON.stringify(x)); }); }
  props_().setProperty('ECHEANCES_FAITES', JSON.stringify(f));
  return etat();
}

/** « Efficace ? Oui / Non » d'une formation faite ; vide = pas encore jugée. */
function noterEfficacite(k, v) {
  if (['oui', 'non', ''].indexOf(v) < 0 || !formationsDuJour_().some(function (f) { return f.k && f.k === k && f.fait; })) throw new Error('Formation introuvable ou pas encore faite');
  var f = lireJson_('FORMATIONS_EFFICACES');
  if (v) f[k] = v; else delete f[k];
  props_().setProperty('FORMATIONS_EFFICACES', JSON.stringify(f));
  return etat();
}

/** « Présents : n sur 6 » d'une formation faite ; vide = pas encore noté. */
function noterPresents(k, n) {
  var fo = formationsDuJour_().filter(function (f) { return f.k && f.k === k && f.fait && f.n; })[0];
  if (!fo) throw new Error('Formation introuvable ou pas encore faite');
  var t = String(n).trim();
  if (t && (!/^\d+$/.test(t) || Number(t) > fo.n)) throw new Error('Nombre de présents : entre 0 et ' + fo.n);
  var p = lireJson_('FORMATIONS_PRESENTS');
  if (t) p[k] = Number(t); else delete p[k];
  props_().setProperty('FORMATIONS_PRESENTS', JSON.stringify(p));
  return etat();
}

/** Chaque jour à 8 h : copies de secours, pannes de l'historique, puis rappels. Une copie ratée n'arrête jamais les rappels. */
function rappelsEcheances() {
  essayer_('la copie de secours du registre', copieRegistre_);
  essayer_('le contrôle de l\'historique Dolibarr', veilleHistorique_);
  return surveiller_('les rappels d\'échéances', 1, rappelsEcheances_);
}
/** Un seul e-mail pour les actions qui atteignent J-60, J-30 ou J-15 et ne sont pas faites. */
function rappelsEcheances_() {
  var envoyes = lireJson_('RAPPELS_ENVOYES'), cle = function (e) { return e.k + '|' + e.date + '|' + palier_(e.j); };
  var l = sansDoublon_(echeancesDuJour_()).filter(function (e) { return !e.fait && palier_(e.j) && !envoyes[cle(e)]; });
  if (!l.length) return 0;
  var proche = Math.min.apply(null, l.map(function (e) { return e.j; }));
  MailApp.sendEmail({ to: emails_(), subject: 'EJEM Qualité – rappel ' + compteur_(proche) + ' : ' + l.length + ' action' + (l.length > 1 ? 's' : '') + ' à faire',
    htmlBody: '<p>Bonjour,</p><p>Ces actions ne sont pas encore faites :</p>' +
      '<table border="1" cellpadding="6" style="border-collapse:collapse;font-family:Arial;font-size:13px"><tr><th>Compteur</th><th>Action</th><th>Responsable</th><th>Date limite</th></tr>' +
      l.map(function (e) { return '<tr><td><b>' + compteur_(e.j) + '</b></td><td>' + e.txt + '</td><td>' + e.qui + '</td><td>' + e.date + '</td></tr>'; }).join('') + '</table>' +
      '<p>Quand une action est terminée, touche « Fait » dans EJEM Qualité (menu HACCP ou menu Direction) : les rappels s\'arrêtent.</p>' +
      '<p><a href="' + (props_().getProperty('APP_URL') || '') + '">Ouvrir EJEM Qualité</a></p>' });
  l.forEach(function (e) { envoyes[cle(e)] = maintenant_(); });
  props_().setProperty('RAPPELS_ENVOYES', JSON.stringify(envoyes));
  return l.length;
}

/* ---------- Copies de secours et pannes ---------- */
var COPIE_JOURS = 14, COPIE_MOIS = 12;   // gardées 14 jours, et celle du 1er de chaque mois 12 mois
var REGLAGES_COPIES = ['ECHEANCES_FAITES', 'FORMATIONS_EFFICACES', 'FORMATIONS_PRESENTS', 'RAPPELS_ENVOYES'];   // jamais une clé d'accès

/** Registre et réglages saisis dans l'appli (actions faites, présents…), une fois par jour. */
function copieRegistre_() {
  copier_('COPIE_LE', 'EJEM Qualité – copie ', function (nom, dossier) {
    DriveApp.getFileById(props_().getProperty('SHEET_ID')).makeCopy(nom, dossier);
    var r = {}; REGLAGES_COPIES.forEach(function (k) { r[k] = lireJson_(k); });
    dossier.createFile(nom + ' (réglages).json', JSON.stringify(r, null, 1), 'application/json');
  });
}
/** Une copie par jour et par nom, puis ménage. Le jour n'est noté qu'après la copie : un échec est retenté au prochain passage. */
function copier_(marque, prefixe, faire) {
  var p = props_(), jour = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  if (p.getProperty(marque) === jour) return false;
  var id = p.getProperty('COPIE_DOSSIER');
  if (!id) { id = DriveApp.createFolder('EJEM Qualité – copies').getId(); p.setProperty('COPIE_DOSSIER', id); }
  var d = DriveApp.getFolderById(id);
  faire(prefixe + jour, d);
  p.setProperty(marque, jour);
  var avant = function (n) { return new Date(Date.parse(jour) - n * 86400000).toISOString().slice(0, 10); }, l = d.getFiles();
  while (l.hasNext()) {
    var f = l.next(), n = String(f.getName()), j = n.indexOf(prefixe) === 0 ? n.slice(prefixe.length, prefixe.length + 10) : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(j) && j < avant(/-01$/.test(j) ? COPIE_MOIS * 31 : COPIE_JOURS)) f.setTrashed(true);
  }
  return true;
}

/**
 * Historique Dolibarr : ses données ne changent plus, seul son journal vit. Il est copié ici, et ses lignes « Panne : … » partent en un e-mail.
 * HISTORIQUE_JOURNAL = identifiant du classeur du journal ; absent, rien n'est fait.
 */
function veilleHistorique_() {
  var p = props_(), id = p.getProperty('HISTORIQUE_JOURNAL');
  if (!id) return;
  var v = SpreadsheetApp.openById(id).getSheets()[0].getDataRange().getValues();
  copier_('COPIE_HISTO_LE', 'Historique Dolibarr, journal – copie ', function (nom, dossier) { DriveApp.getFileById(id).makeCopy(nom, dossier); });
  var vu = Number(p.getProperty('HISTORIQUE_VU') || 0), fin = vu;
  var l = v.filter(function (x) { var t = x[0] && x[0].getTime ? x[0].getTime() : 0; if (t > fin) fin = t; return t > vu && /^Panne : /.test(String(x[2])); });
  if (l.length) mailPanne_('Historique Dolibarr : ' + l.length + (l.length > 1 ? ' pannes' : ' panne') + ' depuis le dernier contrôle',
    l.slice(-10).map(function (x) { return Utilities.formatDate(x[0], TZ, 'dd/MM/yyyy HH:mm') + ' : ' + String(x[2]).slice(8); }));
  p.setProperty('HISTORIQUE_VU', String(fin));
}

/** Travail automatique : prévient au bout de « seuil » échecs de suite, puis laisse l'erreur visible dans le journal Google. */
function surveiller_(quoi, seuil, faire) {
  var p = props_(), k = 'ECHECS_' + faire.name, n = Number(p.getProperty(k) || 0), r;
  try { r = faire(); } catch (e) {
    p.setProperty(k, String(n + 1));
    if (n + 1 >= seuil) alerte_(quoi, e);
    throw e;
  }
  if (n) p.setProperty(k, '0');
  return r;
}
/** Comme surveiller_, mais la suite du travail continue. */
function essayer_(quoi, faire) { try { surveiller_(quoi, 1, faire); } catch (e) { Logger.log(quoi + ' : ' + e); } }
/** Un e-mail par sujet toutes les 6 heures au plus. Ne fait jamais échouer le travail. */
function alerte_(quoi, erreur) {
  try {
    var c = CacheService.getScriptCache(), k = 'alerte_' + quoi;
    if (c.get(k)) return;
    mailPanne_('EJEM Qualité : ' + quoi + ' n\'a pas marché', [String(erreur && erreur.message || erreur).slice(0, 300)]);
    c.put(k, '1', 21600);
  } catch (e) { Logger.log('Alerte : ' + e); }
}
function mailPanne_(sujet, lignes) {
  var net = function (t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;'); };
  MailApp.sendEmail({ to: emails_(), subject: sujet, htmlBody: '<p>' + lignes.map(net).join('<br>') + '</p><p>Une panne de quelques minutes chez Google se répare seule. Si ce message revient, envoie-le à Claude.</p>' });
}

/** Tout ce que l'écran affiche. */
function etat(forcer) {
  var tous = sansRetires_(lireDocs_()), docs = tous.filter(function (d) { return d.statut !== 'remplace'; }), K = kpis_(forcer), ech = echeancesDuJour_(), form = formationsDuJour_(ech), jour = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  return { processus: PROCESSUS, anciens: anciens_(docs), docs: docs, histo: tous, kpis: K, echeances: ech, formations: form, jour: jour, prenoms: PRENOMS,
    taches: taches_({ jour: jour, docs: docs, echeances: ech, formations: form, kpis: K.liste, ouvertes: K.ouvertes, anciennes: K.alertesAnciennes, fiches: lireTaches_(), faits: lireJson_('ECHEANCES_FAITES') }), notifs: notifications_(docs, K.liste, K.alertesAnciennes, ech), approbateur: APPROBATEUR };
}

/** Le 1er du mois à 8 h : relève les valeurs du mois écoulé, puis envoie le bilan avec la variation. */
function bilanMensuel() { return surveiller_('le bilan du mois', 1, bilanMensuel_); }
function bilanMensuel_() {
  var d = new Date(); d.setDate(0);
  var mois = Utilities.formatDate(d, TZ, 'yyyy-MM'), K = kpis_(true, Number(mois.slice(0, 4)), mois);   // année du mois écoulé : le 1er janvier, c'est l'année d'avant
  var f = classeur_().getSheetByName('Historique'), quand = maintenant_();
  // EJEM Stock injoignable : rien n'est enregistré, pour pouvoir relancer bilanMensuel() plus tard.
  var deja = historique_().some(function (h) { return h.mois === mois; });
  if (!deja && !K.erreur) K.liste.forEach(function (k) { f.appendRow([mois, k.k, k.v === null ? '' : k.v, k.n === undefined ? '' : k.n, k.t === undefined ? '' : k.t, quand]); });
  var hist = historique_(), docs = sansRetires_(lireDocs_()), att = docs.filter(function (x) { return x.statut === 'attente'; });
  var lignes = K.liste.map(function (k) {
    var a = avant_(hist, k.k, mois), delta = variation_(k.v, a ? a.valeur : null, k.dec);
    return '<tr><td>' + k.processus + '</td><td>' + k.nom + '</td><td style="text-align:right"><b>' + unite_(k, k.v) + '</b></td><td style="text-align:right">' +
      (a ? unite_(k, a.valeur) : '—') + '</td><td style="text-align:right">' + (k.u === '' ? signe_(delta).replace(' pt', '') : signe_(delta)) + '</td><td style="text-align:right">' + (k.max ? k.cible ? '≤ ' : '' : '≥ ') + unite_(k, k.cible) + '</td></tr>';
  }).join('');
  var html = '<p>Bonjour Jamel,</p><p>Bilan qualité du mois (' + mois + ').</p>' +
    '<table border="1" cellpadding="6" style="border-collapse:collapse;font-family:Arial;font-size:13px"><tr><th>Processus</th><th>Indicateur</th><th>Valeur</th><th>Mois précédent</th><th>Variation</th><th>Cible</th></tr>' + lignes + '</table>' +
    '<p><b>Documents en attente d\'approbation :</b> ' + (att.length ? att.map(function (x) { return x.code + ' v' + x.version; }).join(', ') : 'aucun') + '.</p>' +
    '<p><b>Alertes qualité sans actions correctives après 15 jours :</b> ' + K.alertesAnciennes + '.</p>' +
    (K.erreur ? '<p>Attention : ' + K.erreur + '</p>' : '') + '<p><a href="' + (props_().getProperty('APP_URL') || '') + '">Ouvrir EJEM Qualité</a></p>';
  MailApp.sendEmail({ to: emails_(), subject: 'EJEM Qualité – bilan du mois ' + mois, htmlBody: html });
}
