/**
 * EJEM Stock – suivi HACCP du dépôt (registre FOR-LOG-03, procédure PRO-LOG-02).
 * ------------------------------------------------------------------
 * Principe : la preuve, c'est la photo. Chaque mois, l'équipe prend 24 photos (une par point de contrôle) avant
 * le dernier jour. Tout le monde peut signaler une anomalie (photo avant) et la corriger (photo après), et
 * documenter une économie. Le profil « contrôle qualité » (Fares) valide ou fait refaire, donne des malus et
 * prend les photos modèles. Sans réponse en 3 jours, une photo, une correction ou une économie est validée.
 *
 * Score de l'équipe sur 100 (révélé seulement à la clôture) :
 *   socle 50 × photos validées / points ISO (23, hors showroom)
 *   + 5 par anomalie trouvée par l'équipe et corrigée en 7 jours ou moins
 *   + 2 par anomalie trouvée par le contrôle qualité et corrigée en 7 jours ou moins
 *   + 5 par économie documentée et validée
 *   − 5 par anomalie non corrigée 7 jours après son signalement (une seule fois)
 *   − malus du contrôle qualité (5, 10, 25, 50 ou la totalité)
 *   borné entre 0 et 100. Prime HACCP (la même pour tous) = score × 4 jours, arrondie au jour entier supérieur.
 *
 * Aucune lecture ni écriture Odoo. Photos dans Drive (dossier « HACCP »), données dans la feuille de l'appli.
 */

var HACCP_TOUS = 24;
var HACCP_PRIME_MAX = 4;
var HACCP_DELAI_VALIDATION_J = 3;
var HACCP_DELAI_CORRECTION_J = 7;
var HACCP_NUISIBLES_MOIS = 2;
var HACCP_MALUS = [5, 10, 25, 50, 'tout'];
var HACCP_CIBLES_DEFAUT = { bph: 80, hyg: 70, nuis: 0, anos: 80 };
var HACCP_CIBLES_FINALES = { bph: 100, hyg: 85, nuis: 0, anos: 100 };
var HACCP_PHOTO_MAX = 3 * 1024 * 1024;

var HACCP_C_STOCK = 'Allée balayée, aucune palette ni carton au sol, palettes filmées';
var HACCP_C_SS3 = 'Rayonnages propres, cartons fermés, rien au sol';
/** Points de contrôle : [id, groupe, libellé, consigne, compte pour l'ISO]. */
var HACCP_POINTS = [
  ['ss1a', 'SS1', 'Zone A', HACCP_C_STOCK, true], ['ss1b', 'SS1', 'Zone B', HACCP_C_STOCK, true], ['ss1c', 'SS1', 'Zone C', HACCP_C_STOCK, true],
  ['ss2a', 'SS2', 'Zone A', HACCP_C_STOCK, true], ['ss2b', 'SS2', 'Zone B', HACCP_C_STOCK, true], ['ss2c', 'SS2', 'Zone C', HACCP_C_STOCK, true],
  ['ss2bis', 'SS2 BIS', 'Bloc', 'Allée balayée, aucune palette ni carton au sol', true],
  ['ss3a1', 'SS3', 'Zone A (1/2)', HACCP_C_SS3, true], ['ss3a2', 'SS3', 'Zone A (2/2)', HACCP_C_SS3, true], ['ss3b', 'SS3', 'Zone B', HACCP_C_SS3, true],
  ['ss3c', 'SS3', 'Zone C', HACCP_C_SS3, true], ['ss3carton', 'SS3', 'Carton', HACCP_C_SS3, true], ['ss3blanche', 'SS3', 'Blanche', HACCP_C_SS3, true],
  ['ss3exp', 'SS3', 'Expédition', 'Quai dégagé, aucun carton au sol', true],
  ['rec1', 'Réception', 'Photo 1 (avec la quarantaine)', 'Cadrer aussi le carré de quarantaine : produits isolés et étiquetés', true],
  ['rec2', 'Réception', 'Photo 2', 'Quai dégagé et balayé', true],
  ['prod1', 'Production', 'Photo 1', 'Plans de travail propres et rangés', true], ['prod2', 'Production', 'Photo 2', 'Sol balayé, chutes jetées', true],
  ['bureau', 'Bureau dépôt', 'Bureau', 'Rangé, pas de nourriture', true],
  ['poubelle', 'Poubelle principale', 'Poubelle', 'Vidée et fermée', true],
  ['resto', 'Salle de restauration', 'Salle', 'Tables et sol propres, déchets jetés', true],
  ['abrec', 'Abords extérieurs', 'Côté réception', 'Pas de déchets, pas de palettes vides abandonnées', true],
  ['abexp', 'Abords extérieurs', 'Côté expédition', 'Pas de déchets, pas de palettes vides abandonnées', true],
  ['showroom', 'Showroom', 'Showroom', 'Propre et rangé (hors périmètre ISO)', false]
];
var HACCP_ZONES = ['SS1', 'SS2', 'SS2 BIS', 'SS3', 'Réception', 'Quarantaine', 'Production', 'Bureau dépôt', 'Poubelle principale', 'Salle de restauration', 'Abords extérieurs', 'Showroom', 'Autre'];

var HACCP_ONGLETS = {
  HaccpPhotos: ['id', 'mois', 'point', 'magasinier_id', 'nom', 'date', 'statut', 'drive_id', 'motif', 'juge_le', 'juge_par'],
  HaccpAnomalies: ['id', 'mois', 'zone', 'note', 'source', 'signale_id', 'signale_nom', 'date', 'avant_id', 'statut', 'corrige_id', 'corrige_nom',
    'corrige_le', 'apres_id', 'valide_le', 'valide_par', 'alerte7'],
  HaccpEconomies: ['id', 'mois', 'quoi', 'montant', 'photo_id', 'magasinier_id', 'nom', 'date', 'statut', 'juge_le', 'motif'],
  HaccpMalus: ['id', 'mois', 'zone', 'mot', 'valeur', 'photo_id', 'nom', 'date'],
  HaccpNuisibles: ['id', 'date', 'constats', 'note', 'photo_id', 'magasinier_id', 'nom'],
  HaccpRapports: ['mois', 'cloture_le', 'mode', 'score', 'prime', 'resume', 'pdf_id']
};
Object.keys(HACCP_ONGLETS).forEach(function (k) { ONGLETS[k] = HACCP_ONGLETS[k]; });

/* ===================== Temps et mois ===================== */

var HACCP_HORLOGE = null;   // tests : date fixée
function hNow_() { return HACCP_HORLOGE ? new Date(HACCP_HORLOGE) : new Date(); }
function moisDe_(d) { return Utilities.formatDate(new Date(d), TZ, 'yyyy-MM'); }
function moisCourant_() { return moisDe_(hNow_()); }
function joursDuMois_(mois) { var y = +mois.slice(0, 4), m = +mois.slice(5, 7); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function jourDuMois_(d) { return +Utilities.formatDate(new Date(d), TZ, 'yyyy-MM-dd').slice(8, 10); }
function moisPrecedent_(mois) { var y = +mois.slice(0, 4), m = +mois.slice(5, 7) - 1; if (!m) { y--; m = 12; } return y + '-' + ('0' + m).slice(-2); }
function finDuMois_(mois) { return mois + '-' + ('0' + joursDuMois_(mois)).slice(-2); }
var MOIS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
function moisFr_(mois) { return MOIS_FR[+mois.slice(5, 7) - 1] + ' ' + mois.slice(0, 4); }
function joursEntre_(a, b) { return (new Date(b).getTime() - new Date(a).getTime()) / 86400000; }
function plusJours_(iso, j) { return new Date(new Date(iso).getTime() + j * 86400000).toISOString(); }
function dateCourte_(iso) { return iso ? Utilities.formatDate(new Date(iso), TZ, 'dd/MM/yyyy') : ''; }

function hEssai_() { return reglage_('haccp_mode', 'essai') !== 'reel'; }
function estQualite_(m) { return m && m.role === 'qualite'; }
function exigeQualite_(m) { if (!estQualite_(m)) throw new Error('Réservé au profil contrôle qualité'); }
function pointsIso_() { return HACCP_POINTS.filter(function (p) { return p[4]; }); }
function point_(id) { var p = HACCP_POINTS.filter(function (x) { return x[0] === id; })[0]; if (!p) throw new Error('Point de contrôle inconnu'); return p; }
function nouvelIdH_(pref) { return pref + '-' + Utilities.formatDate(hNow_(), TZ, 'yyyyMMdd-HHmmss') + '-' + Math.random().toString(36).slice(2, 6); }

/* ===================== Statuts effectifs (validation automatique après 3 jours) ===================== */

function statutPhoto_(p, now) {
  if (p.statut === 'a' && joursEntre_(p.date, now || hNow_()) >= HACCP_DELAI_VALIDATION_J) return 'v';
  return p.statut;
}
function statutAno_(a, now) {
  if (a.statut === 'fixed' && joursEntre_(a.corrige_le, now || hNow_()) >= HACCP_DELAI_VALIDATION_J) return 'done';
  return a.statut;
}
function statutEco_(e, now) {
  if (e.statut === 'a' && joursEntre_(e.date, now || hNow_()) >= HACCP_DELAI_VALIDATION_J) return 'v';
  return e.statut;
}
/** Échéance de correction d'une anomalie (7 jours après le signalement). */
function echeanceAno_(a) { return plusJours_(a.date, HACCP_DELAI_CORRECTION_J); }
function corrigeeATemps_(a) { return !!a.corrige_le && a.corrige_le <= echeanceAno_(a); }

/* ===================== Drive ===================== */

function dossierHaccp_(mois) {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('HACCP_FOLDER_ID');
  if (!id) { id = DriveApp.getFolderById(p.getProperty('FOLDER_ID')).createFolder('HACCP').getId(); p.setProperty('HACCP_FOLDER_ID', id); }
  if (!mois) return DriveApp.getFolderById(id);
  var k = 'HACCP_DIR_' + mois, sid = p.getProperty(k);
  if (!sid) { sid = DriveApp.getFolderById(id).createFolder(mois).getId(); p.setProperty(k, sid); }
  return DriveApp.getFolderById(sid);
}
function enregistrerPhotoH_(data, nom, mois) {
  data = String(data || '').replace(/^data:image\/\w+;base64,/, '');
  if (!data) throw new Error('Photo absente : prends la photo');
  var octets = Utilities.base64Decode(data);
  if (octets.length > HACCP_PHOTO_MAX) throw new Error('Photo trop lourde');
  return dossierHaccp_(mois).createFile(Utilities.newBlob(octets, 'image/jpeg', nom + '-' + hNow_().getTime() + '.jpg')).getId();
}
/** Photo en base64, seulement si elle appartient au suivi HACCP (jamais un fichier Drive quelconque). */
function imageH_(id) {
  id = String(id || '');
  if (!id || !photoConnueH_(id)) throw new Error('Photo inconnue');
  return { id: id, data: 'data:image/jpeg;base64,' + Utilities.base64Encode(DriveApp.getFileById(id).getBlob().getBytes()) };
}
function photoConnueH_(id) {
  if (HACCP_POINTS.some(function (p) { return reglage_('haccp_modele_' + p[0], '') === id; })) return true;
  var cols = { HaccpPhotos: ['drive_id'], HaccpAnomalies: ['avant_id', 'apres_id'], HaccpEconomies: ['photo_id'], HaccpMalus: ['photo_id'], HaccpNuisibles: ['photo_id'] };
  return Object.keys(cols).some(function (o) { return lire_(o).some(function (l) { return cols[o].some(function (c) { return l[c] === id; }); }); });
}

/* ===================== État du mois ===================== */

/** Photos du mois par point : la dernière prise compte ; « premier coup » si la première photo du point est validée. */
function photosDuMois_(mois, now) {
  var parPoint = {};
  lire_('HaccpPhotos').filter(function (p) { return p.mois === mois; }).forEach(function (p) {
    var e = parPoint[p.point] = parPoint[p.point] || { toutes: [] };
    p.eff = statutPhoto_(p, now); e.toutes.push(p);
  });
  Object.keys(parPoint).forEach(function (k) {
    var e = parPoint[k]; e.toutes.sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    e.derniere = e.toutes[e.toutes.length - 1]; e.premierCoup = e.toutes[0].eff === 'v';
  });
  return parPoint;
}

function campagne_(mois, m) {
  var now = hNow_(), pp = photosDuMois_(mois, now);
  var points = HACCP_POINTS.map(function (p) {
    var e = pp[p[0]], d = e && e.derniere;
    return { id: p[0], groupe: p[1], libelle: p[2], consigne: p[3], iso: p[4], modele: reglage_('haccp_modele_' + p[0], '') || '',
      statut: d ? d.eff : 'w', photo_id: d ? d.drive_id : '', photo: d ? d.id : '', nom: d ? d.nom : '', date: d ? d.date : '', motif: d && d.eff === 'r' ? d.motif : '' };
  });
  var faites = points.filter(function (p) { return p.statut === 'a' || p.statut === 'v'; }).length;
  var reste = joursDuMois_(mois) - jourDuMois_(now) + (moisDe_(now) === mois ? 0 : 0);
  return { mois: mois, libelle: moisFr_(mois), points: points, faites: faites, total: points.length,
    joursRestants: moisDe_(now) === mois ? Math.max(0, joursDuMois_(mois) - jourDuMois_(now)) : 0, fin: dateCourte_(finDuMois_(mois) + 'T12:00:00Z') };
}

/* ===================== Téléphone ===================== */

function haccpAccueil_(m) {
  var mois = moisCourant_(), c = campagne_(mois, m), now = hNow_();
  var anos = lire_('HaccpAnomalies').map(function (a) { a.eff = statutAno_(a, now); return a; });
  var r = { essai: hEssai_(), qualite: estQualite_(m), campagne: c, zones: HACCP_ZONES, malus: HACCP_MALUS,
    anomalies: anos.filter(function (a) { return a.eff === 'open' || a.eff === 'fixed'; }).map(anoTel_).reverse(),
    nuisibles: etatNuisibles_() };
  if (r.qualite) r.aValider = aValider_(now);
  return r;
}
function anoTel_(a) {
  return { id: a.id, zone: a.zone, note: a.note, source: a.source, signale: a.signale_nom, date: a.date, avant: a.avant_id, statut: a.eff || a.statut,
    corrige: a.corrige_nom, corrige_le: a.corrige_le, apres: a.apres_id, echeance: echeanceAno_(a), retard: !a.corrige_le && hNow_().toISOString() > echeanceAno_(a) };
}
function aValider_(now) {
  var photos = lire_('HaccpPhotos').filter(function (p) { return statutPhoto_(p, now) === 'a'; }).map(function (p) {
    var pt = point_(p.point); return { type: 'photo', id: p.id, titre: pt[1] + ' – ' + pt[2], nom: p.nom, date: p.date, photo: p.drive_id, auto: plusJours_(p.date, HACCP_DELAI_VALIDATION_J) };
  });
  var anos = lire_('HaccpAnomalies').filter(function (a) { return statutAno_(a, now) === 'fixed'; }).map(function (a) {
    return { type: 'anomalie', id: a.id, titre: a.zone + ' : ' + a.note, nom: a.corrige_nom, date: a.corrige_le, photo: a.apres_id, avant: a.avant_id, auto: plusJours_(a.corrige_le, HACCP_DELAI_VALIDATION_J) };
  });
  var ecos = lire_('HaccpEconomies').filter(function (e) { return statutEco_(e, now) === 'a'; }).map(function (e) {
    return { type: 'economie', id: e.id, titre: 'Économie : ' + e.quoi + ' (' + e.montant + ' TND)', nom: e.nom, date: e.date, photo: e.photo_id, auto: plusJours_(e.date, HACCP_DELAI_VALIDATION_J) };
  });
  return photos.concat(anos, ecos).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
}

/** Photo de campagne d'un point. Refusée = à refaire ; déjà prise (à valider ou validée) = refus. */
function haccpPhoto_(m, q) {
  var pt = point_(q.point), mois = moisCourant_(), e = photosDuMois_(mois)[pt[0]];
  if (e && (e.derniere.eff === 'a' || e.derniere.eff === 'v')) throw new Error('Photo déjà prise ce mois-ci par ' + e.derniere.nom);
  var id = enregistrerPhotoH_(q.data, pt[0], mois);
  ajouter_('HaccpPhotos', { id: nouvelIdH_('PH'), mois: mois, point: pt[0], magasinier_id: m.id, nom: m.nom, date: hNow_().toISOString(), statut: 'a', drive_id: id });
  var c = campagne_(mois, m);
  return { campagne: c, complete: c.faites === c.total };
}

function haccpModele_(m, q) {
  exigeQualite_(m);
  var pt = point_(q.point), ancien = reglage_('haccp_modele_' + pt[0], '');
  var id = enregistrerPhotoH_(q.data, 'modele-' + pt[0], null);
  setReglage_('haccp_modele_' + pt[0], id);
  if (ancien) try { DriveApp.getFileById(ancien).setTrashed(true); } catch (e) { /* sans gravité */ }
  return { modele: id };
}

function haccpSignaler_(m, q) {
  var zone = HACCP_ZONES.indexOf(q.zone) >= 0 ? q.zone : 'Autre', note = String(q.note || '').trim().slice(0, 200);
  if (!note) throw new Error('Écris un mot : ce qu\'il faut corriger');
  var mois = moisCourant_(), photo = enregistrerPhotoH_(q.data, 'anomalie-avant', mois), n = lire_('HaccpAnomalies').filter(function (a) { return a.mois === mois; }).length + 1;
  var a = { id: 'NC-' + mois + '-' + ('0' + n).slice(-2), mois: mois, zone: zone, note: note, source: estQualite_(m) ? 'qualite' : 'equipe',
    signale_id: m.id, signale_nom: m.nom, date: hNow_().toISOString(), avant_id: photo, statut: 'open' };
  ajouter_('HaccpAnomalies', a);
  try { mailH_('Anomalie ' + a.id + ' signalée par ' + m.nom + ' : ' + zone, '<p>Nouvelle anomalie à corriger dans les 7 jours (avant le ' + dateCourte_(echeanceAno_(a)) + ').</p>' +
    '<p><b>' + esc_(zone) + '</b> : ' + esc_(note) + '<br>Signalée par ' + esc_(m.nom) + ' le ' + dateFr_(a.date) + '.</p><p>N\'importe quel magasinier peut la corriger : HACCP dépôt › Anomalies à corriger, puis la photo après.</p>', [photo]); }
  catch (e) { /* le registre la garde */ }
  return { anomalie: anoTel_(a) };
}

function haccpCorriger_(m, q) {
  var a = trouver_('HaccpAnomalies', 'id', q.id);
  if (!a) throw new Error('Anomalie introuvable');
  if (a.statut !== 'open') throw new Error('Cette anomalie est déjà corrigée');
  var photo = enregistrerPhotoH_(q.data, 'anomalie-apres', a.mois);
  majLigne_('HaccpAnomalies', 'id', a.id, { statut: 'fixed', corrige_id: m.id, corrige_nom: m.nom, corrige_le: hNow_().toISOString(), apres_id: photo });
  return { anomalie: anoTel_(trouver_('HaccpAnomalies', 'id', a.id)) };
}

function haccpEconomie_(m, q) {
  var quoi = String(q.quoi || '').trim().slice(0, 200), montant = Math.round(Number(String(q.montant || '').replace(',', '.')) || 0);
  if (!quoi) throw new Error('Décris ce qui a été fait');
  if (!(montant > 0)) throw new Error('Indique la dépense évitée en TND');
  var mois = moisCourant_(), photo = enregistrerPhotoH_(q.data, 'economie', mois);
  ajouter_('HaccpEconomies', { id: nouvelIdH_('ECO'), mois: mois, quoi: quoi, montant: montant, photo_id: photo, magasinier_id: m.id, nom: m.nom, date: hNow_().toISOString(), statut: 'a' });
  return { ok: true };
}

function haccpMalus_(m, q) {
  exigeQualite_(m);
  var v = q.valeur === 'tout' ? 'tout' : Number(q.valeur);
  if (HACCP_MALUS.indexOf(v) < 0) throw new Error('Gravité inconnue');
  var mot = String(q.mot || '').trim().slice(0, 200), zone = HACCP_ZONES.indexOf(q.zone) >= 0 ? q.zone : 'Autre';
  if (!mot) throw new Error('Écris un mot : la raison du malus');
  var mois = moisCourant_(), photo = enregistrerPhotoH_(q.data, 'malus', mois);
  ajouter_('HaccpMalus', { id: nouvelIdH_('MAL'), mois: mois, zone: zone, mot: mot, valeur: v, photo_id: photo, nom: m.nom, date: hNow_().toISOString() });
  try { mailH_('Malus HACCP ' + (v === 'tout' ? 'TOTAL' : '−' + v) + ' : ' + zone, '<p>Le contrôle qualité a donné un malus à l\'équipe dépôt.</p><p><b>' + esc_(zone) + '</b> : ' + esc_(mot) +
    '<br>Gravité : <b>' + (v === 'tout' ? 'la totalité (score du mois à 0)' : '−' + v + ' points') + '</b>, le ' + dateFr_(hNow_().toISOString()) + '.</p>', [photo]); }
  catch (e) { /* le registre le garde */ }
  return { ok: true };
}

function haccpNuisibles_(m, q) {
  var constats = Math.max(0, parseInt(q.constats, 10) || 0), note = String(q.note || '').trim().slice(0, 200);
  var photo = enregistrerPhotoH_(q.data, 'nuisibles', moisCourant_());
  ajouter_('HaccpNuisibles', { id: nouvelIdH_('NUI'), date: hNow_().toISOString(), constats: constats, note: note, photo_id: photo, magasinier_id: m.id, nom: m.nom });
  return { nuisibles: etatNuisibles_() };
}
function etatNuisibles_() {
  var l = lire_('HaccpNuisibles').sort(function (a, b) { return a.date < b.date ? -1 : 1; }), d = l[l.length - 1];
  if (!d) return { dernier: null, echeance: null, retard: true };
  var ech = new Date(d.date); ech.setMonth(ech.getMonth() + HACCP_NUISIBLES_MOIS);
  return { dernier: d.date, constats: Number(d.constats || 0), echeance: ech.toISOString(), retard: hNow_() > ech };
}

/** Contrôle qualité : valider ou faire refaire (photo), valider ou rouvrir (anomalie corrigée), valider ou refuser (économie). */
function haccpJuger_(m, q) {
  exigeQualite_(m);
  var ok = !!q.ok, motif = String(q.motif || '').trim().slice(0, 200), now = hNow_().toISOString();
  if (!ok && !motif) throw new Error('Écris un mot pour expliquer');
  if (q.type === 'photo') {
    var p = trouver_('HaccpPhotos', 'id', q.id);
    if (!p || statutPhoto_(p) !== 'a') throw new Error('Cette photo n\'est plus à valider');
    majLigne_('HaccpPhotos', 'id', p.id, { statut: ok ? 'v' : 'r', motif: motif, juge_le: now, juge_par: m.nom });
    if (!ok) {
      var pt = point_(p.point);
      try { mailH_('Photo à refaire : ' + pt[1] + ' – ' + pt[2], '<p>La photo de <b>' + esc_(pt[1] + ' – ' + pt[2]) + '</b> prise par ' + esc_(p.nom) + ' le ' + dateFr_(p.date) +
        ' est à refaire.</p><p>Raison : <b>' + esc_(motif) + '</b></p><p>À refaire avant la fin du mois : HACCP dépôt › Campagne photos.</p>', [p.drive_id]); } catch (e) { /* sans gravité */ }
    }
  } else if (q.type === 'anomalie') {
    var a = trouver_('HaccpAnomalies', 'id', q.id);
    if (!a || statutAno_(a) !== 'fixed') throw new Error('Cette correction n\'est plus à valider');
    if (ok) majLigne_('HaccpAnomalies', 'id', a.id, { statut: 'done', valide_le: now, valide_par: m.nom });
    else {
      majLigne_('HaccpAnomalies', 'id', a.id, { statut: 'open', corrige_id: '', corrige_nom: '', corrige_le: '', apres_id: '', note: a.note + ' (rouverte : ' + motif + ')' });
      try { mailH_('Anomalie ' + a.id + ' rouverte : ' + a.zone, '<p>La correction de l\'anomalie <b>' + esc_(a.id) + '</b> (' + esc_(a.zone) + ' : ' + esc_(a.note) + ') n\'est pas acceptée.</p><p>Raison : <b>' + esc_(motif) + '</b></p>', [a.apres_id]); } catch (e) { /* sans gravité */ }
    }
  } else if (q.type === 'economie') {
    var e = trouver_('HaccpEconomies', 'id', q.id);
    if (!e || statutEco_(e) !== 'a') throw new Error('Cette économie n\'est plus à valider');
    majLigne_('HaccpEconomies', 'id', e.id, { statut: ok ? 'v' : 'r', motif: motif, juge_le: now });
  } else throw new Error('Type inconnu');
  return { aValider: aValider_(hNow_()) };
}

/* ===================== Score, prime, indicateurs ===================== */

/** Anomalies évaluées dans le mois : corrigées (date de correction) ou échéance de 7 jours dépassée sans correction. */
function anomaliesEvaluees_(mois, now) {
  var finMois = finDuMois_(mois) + 'T23:59:59Z';
  return lire_('HaccpAnomalies').map(function (a) {
    a.eff = statutAno_(a, now);
    var ech = echeanceAno_(a);
    if (a.corrige_le && corrigeeATemps_(a)) a.evalMois = moisDe_(a.corrige_le), a.issue = 'temps';
    else if (ech <= now.toISOString() || (a.corrige_le && !corrigeeATemps_(a))) a.evalMois = moisDe_(ech), a.issue = 'retard';
    else a.evalMois = null, a.issue = 'en_cours';
    return a;
  }).filter(function (a) { return a.evalMois === mois || (a.issue === 'en_cours' && a.mois === mois && finMois); });
}

/**
 * Calcul complet d'un mois. cloture = true : les photos et corrections encore « à valider » comptent comme validées.
 */
function scoreMois_(mois, cloture) {
  var now = hNow_(), iso = pointsIso_(), pp = photosDuMois_(mois, now), mags = {};
  lire_('Magasiniers').forEach(function (x) { mags[x.id] = x; });
  var valide = function (s) { return s === 'v' || (cloture && s === 'a'); };
  var part = {}, ajout = function (id, nom, k, v) {
    if (mags[id] && mags[id].role === 'qualite') return;
    var p = part[id] = part[id] || { id: id, nom: nom, photos: 0, anoEquipe: 0, anoQualite: 0, eco: 0, points: 0 };
    p[k] += 1; p.points += v;
  };
  var ppp = 50 / iso.length, nVal = 0, prises = 0, premier = 0;
  iso.forEach(function (p) {
    var e = pp[p[0]]; if (!e) return;
    var d = e.derniere; if (d.eff === 'a' || d.eff === 'v') prises++;
    if (e.premierCoup || (cloture && e.toutes[0].eff === 'a')) premier++;
    if (valide(d.eff)) { nVal++; ajout(d.magasinier_id, d.nom, 'photos', ppp); }
  });
  var socle = 50 * nVal / iso.length;
  var anos = anomaliesEvaluees_(mois, now), bonusE = 0, bonusQ = 0, retards = 0, aTemps = 0, evaluees = 0;
  anos.forEach(function (a) {
    if (a.issue === 'en_cours') return;
    evaluees++;
    if (a.issue === 'retard') { retards++; return; }
    if (!(a.eff === 'done' || (cloture && a.eff === 'fixed'))) { evaluees--; return; }
    aTemps++;
    if (a.source === 'qualite') { bonusQ++; ajout(a.corrige_id, a.corrige_nom, 'anoQualite', 2); }
    else { bonusE++; ajout(a.corrige_id, a.corrige_nom, 'anoEquipe', 5); }
  });
  var ecos = lire_('HaccpEconomies').filter(function (e) { return e.mois === mois && valide(statutEco_(e, now)); });
  ecos.forEach(function (e) { ajout(e.magasinier_id, e.nom, 'eco', 5); });
  var malus = lire_('HaccpMalus').filter(function (x) { return x.mois === mois; }), malusPts = 0, total = false;
  malus.forEach(function (x) { if (x.valeur === 'tout') total = true; else malusPts += Number(x.valeur || 0); });
  var brut = socle + 5 * bonusE + 2 * bonusQ + 5 * ecos.length - 5 * retards - malusPts;
  var score = total ? 0 : Math.max(0, Math.min(100, Math.round(brut)));
  var prime = Math.ceil(score * HACCP_PRIME_MAX / 100 - 1e-9);
  var parts = Object.keys(part).map(function (k) { return part[k]; }), somme = parts.reduce(function (s, p) { return s + p.points; }, 0) || 1;
  parts.forEach(function (p) { p.points = Math.round(p.points * 10) / 10; p.part = Math.round(p.points / somme * 100); });
  parts.sort(function (a, b) { return b.points - a.points; });
  var nuis = lire_('HaccpNuisibles').filter(function (n) { return moisDe_(n.date) === mois; });
  var constats = nuis.reduce(function (s, n) { return s + Number(n.constats || 0); }, 0);
  var cib = ciblesH_();
  return {
    mois: mois, libelle: moisFr_(mois), cloture: !!cloture, score: score, prime: prime, malusTotal: total,
    blocs: { socle: Math.round(socle * 10) / 10, photosValidees: nVal, pointsIso: iso.length, anoEquipe: bonusE, anoQualite: bonusQ, economies: ecos.length,
      montantEco: ecos.reduce(function (s, e) { return s + Number(e.montant || 0); }, 0), retards: retards, malus: malus.length, malusPts: malusPts },
    parts: parts,
    kpi: {
      bph: { v: Math.round(prises / iso.length * 100), calc: prises + ' photos prises / ' + iso.length + ' (hors showroom)', cible: cib.bph, finale: HACCP_CIBLES_FINALES.bph },
      hyg: { v: prises ? Math.round(premier / prises * 100) : null, calc: premier + ' validées du premier coup / ' + prises + ' prises', cible: cib.hyg, finale: HACCP_CIBLES_FINALES.hyg },
      nuis: { v: nuis.length ? constats : null, calc: nuis.length ? nuis.length + ' rapport(s) du prestataire, ' + constats + ' constat(s)' : 'pas de rapport du prestataire ce mois-ci', cible: 0, finale: 0 },
      anos: { v: evaluees ? Math.round(aTemps / evaluees * 100) : null, calc: aTemps + ' corrigées en 7 j ou moins / ' + evaluees + ' évaluées', cible: cib.anos, finale: HACCP_CIBLES_FINALES.anos }
    }
  };
}
function ciblesH_() {
  var c = {}; try { c = JSON.parse(reglage_('haccp_cibles', '{}')) || {}; } catch (e) { c = {}; }
  var r = {}; Object.keys(HACCP_CIBLES_DEFAUT).forEach(function (k) { r[k] = c[k] === undefined ? HACCP_CIBLES_DEFAUT[k] : Number(c[k]); });
  return r;
}

/* ===================== Journal des actions (auteur identifié) ===================== */

function journalH_(mois) {
  var l = [];
  lire_('HaccpPhotos').filter(function (p) { return p.mois === mois; }).forEach(function (p) {
    var pt = point_(p.point);
    l.push({ d: p.date, a: 'Photo ' + pt[1] + ' – ' + pt[2], w: p.nom });
    if (p.statut === 'r') l.push({ d: p.juge_le, a: 'Photo ' + pt[1] + ' – ' + pt[2] + ' refusée : « ' + p.motif + ' »', w: p.juge_par });
  });
  lire_('HaccpAnomalies').filter(function (a) { return a.mois === mois || moisDe_(a.corrige_le || a.date) === mois; }).forEach(function (a) {
    if (a.mois === mois) l.push({ d: a.date, a: 'Anomalie ' + a.id + ' signalée : ' + a.zone + ', ' + a.note, w: a.signale_nom });
    if (a.corrige_le && moisDe_(a.corrige_le) === mois) l.push({ d: a.corrige_le, a: 'Anomalie ' + a.id + ' corrigée (photo après)', w: a.corrige_nom });
  });
  lire_('HaccpEconomies').filter(function (e) { return e.mois === mois; }).forEach(function (e) { l.push({ d: e.date, a: 'Économie : ' + e.quoi + ' (' + e.montant + ' TND)' + (e.statut === 'r' ? ' – refusée' : ''), w: e.nom }); });
  lire_('HaccpMalus').filter(function (x) { return x.mois === mois; }).forEach(function (x) { l.push({ d: x.date, a: 'Malus ' + (x.valeur === 'tout' ? 'total' : '−' + x.valeur) + ' : ' + x.zone + ', ' + x.mot, w: x.nom }); });
  lire_('HaccpNuisibles').filter(function (n) { return moisDe_(n.date) === mois; }).forEach(function (n) { l.push({ d: n.date, a: 'Rapport du prestataire nuisibles : ' + n.constats + ' constat(s)' + (n.note ? ', ' + n.note : ''), w: n.nom }); });
  return l.filter(function (x) { return x.d; }).sort(function (a, b) { return a.d < b.d ? -1 : 1; });
}

/* ===================== Clôture, PDF, mails ===================== */

function mailH_(sujet, corps, photos) {
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT);
  if (!dest) return;
  var pj = (photos || []).filter(Boolean).map(function (id, i) { try { return DriveApp.getFileById(id).getBlob().setName('photo-' + (i + 1) + '.jpg'); } catch (e) { return null; } }).filter(Boolean);
  MailApp.sendEmail({ to: dest, subject: (hEssai_() ? '[ESSAI] ' : '') + 'HACCP dépôt – ' + sujet, name: 'EJEM HACCP',
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">' + corps + (hEssai_() ? '<p style="color:#c0392b">Mode ESSAI.</p>' : '') + '</div>', attachments: pj });
}

/** Clôture d'un mois : score, prime, PDF FOR-LOG-03, mail récapitulatif, journal des rapports. */
function cloturerMois_(mois, par) {
  var s = scoreMois_(mois, true), essai = hEssai_();
  var pdf = pdfHaccp_(mois, s, par || 'clôture automatique'), pdfId = dossierHaccp_().createFile(pdf).getId();
  var ancien = trouver_('HaccpRapports', 'mois', mois);
  if (ancien && ancien.pdf_id) try { DriveApp.getFileById(ancien.pdf_id).setTrashed(true); } catch (e) { /* déjà supprimé */ }
  var l = { mois: mois, cloture_le: hNow_().toISOString(), mode: essai ? 'essai' : 'reel', score: s.score, prime: s.prime,
    resume: JSON.stringify({ blocs: s.blocs, kpi: s.kpi, parts: s.parts }), pdf_id: pdfId };
  if (ancien) majLigne_('HaccpRapports', 'mois', mois, l); else ajouter_('HaccpRapports', l);
  mailRecapH_(s, pdf);
  return s;
}

function mailRecapH_(s, pdf) {
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT);
  if (!dest) return;
  var b = s.blocs, j = journalH_(s.mois), k = s.kpi;
  var kp = function (x, nom, unite) { return '<td style="padding:6px 10px;border:1px solid #ddd"><small>' + nom + '</small><br><b style="font-size:18px">' + (x.v === null ? '–' : x.v + (unite || ' %')) + '</b><br><small>' + esc_(x.calc) + '</small></td>'; };
  MailApp.sendEmail({ to: dest, name: 'EJEM HACCP', attachments: [pdf],
    subject: (hEssai_() ? '[ESSAI] ' : '') + 'HACCP dépôt – rapport de ' + s.libelle + ' clôturé – score de l\'équipe ' + s.score + '/100 – prime ' + s.prime + ' jour' + (s.prime > 1 ? 's' : ''),
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:720px">' +
      '<p>Le registre HACCP du dépôt de <b>' + esc_(s.libelle) + '</b> est clôturé (FOR-LOG-03, PDF joint).</p>' +
      '<p style="font-size:18px">Score de l\'équipe : <b style="color:#714B67">' + s.score + '/100</b> · Prime HACCP : <b style="color:#1f8a4c">' + s.prime + ' jour' + (s.prime > 1 ? 's' : '') + '</b> pour chaque magasinier</p>' +
      '<p>Calcul : ' + detailScoreTexte_(s) + '</p>' +
      '<table style="border-collapse:collapse"><tr>' + kp(k.bph, 'Réalisation contrôles BPH') + kp(k.hyg, 'Conformité hygiène') + kp(k.nuis, 'Constats nuisibles', '') + kp(k.anos, 'Anomalies corrigées ≤ 7 j') + '</tr></table>' +
      '<h3 style="color:#714B67">Part de chacun</h3><table border="1" cellpadding="5" style="border-collapse:collapse;font-size:13px"><tr><th>Magasinier</th><th>Photos validées</th><th>Anomalies équipe corrigées</th><th>Anomalies qualité corrigées</th><th>Économies</th><th>Points</th><th>Part</th></tr>' +
      s.parts.map(function (p) { return '<tr><td>' + esc_(p.nom) + '</td><td>' + p.photos + '</td><td>' + p.anoEquipe + '</td><td>' + p.anoQualite + '</td><td>' + p.eco + '</td><td>' + String(p.points).replace('.', ',') + '</td><td>' + p.part + ' %</td></tr>'; }).join('') + '</table>' +
      '<h3 style="color:#714B67">Détail des actions (auteur identifié)</h3><table border="1" cellpadding="4" style="border-collapse:collapse;font-size:12px"><tr><th>Date</th><th>Action</th><th>Auteur</th></tr>' +
      j.map(function (x) { return '<tr><td>' + dateFr_(x.d) + '</td><td>' + esc_(x.a) + '</td><td>' + esc_(x.w) + '</td></tr>'; }).join('') + '</table>' +
      (hEssai_() ? '<p style="color:#c0392b">Mode ESSAI : la prime n\'est pas encore transmise.</p>' : '') + '</div>' });
}

function detailScoreTexte_(s) {
  var b = s.blocs, t = [Math.round(b.socle) + ' (photos ' + b.photosValidees + '/' + b.pointsIso + ')'];
  if (b.anoEquipe) t.push('+ ' + 5 * b.anoEquipe + ' (' + b.anoEquipe + ' anomalie(s) trouvée(s) et corrigée(s) par l\'équipe)');
  if (b.anoQualite) t.push('+ ' + 2 * b.anoQualite + ' (' + b.anoQualite + ' anomalie(s) du contrôle qualité corrigée(s) à temps)');
  if (b.economies) t.push('+ ' + 5 * b.economies + ' (' + b.economies + ' économie(s), ' + b.montantEco + ' TND)');
  if (b.retards) t.push('− ' + 5 * b.retards + ' (' + b.retards + ' anomalie(s) non corrigée(s) après 7 jours)');
  if (b.malusPts) t.push('− ' + b.malusPts + ' (malus)');
  return t.join(' ') + (s.malusTotal ? ' ; malus TOTAL : score à 0' : '') + ' = <b>' + s.score + '/100</b> ; prime = ' + s.score + ' % × ' + HACCP_PRIME_MAX + ' jours = ' +
    String(Math.round(s.score * HACCP_PRIME_MAX) / 100).replace('.', ',') + ', arrondi à <b>' + s.prime + ' jour' + (s.prime > 1 ? 's' : '') + '</b>.';
}

/** Une photo Drive en data URL pour le PDF (vide si absente). */
function imgPdfH_(id) { if (!id) return ''; try { return 'data:image/jpeg;base64,' + Utilities.base64Encode(DriveApp.getFileById(id).getBlob().getBytes()); } catch (e) { return ''; } }

function pdfHaccp_(mois, s, par) {
  var essai = hEssai_(), now = hNow_(), pp = photosDuMois_(mois, now);
  var box = function (id, h) { var d = imgPdfH_(id); return d ? '<img src="' + d + '" style="width:100%;height:' + h + 'px;object-fit:cover">' : '<div style="height:' + h + 'px;background:#eee;color:#999;text-align:center;line-height:' + h + 'px">pas de photo</div>'; };
  var cartes = pointsIso_().map(function (p, i) {
    var e = pp[p[0]], d = e && e.derniere, st = !d ? '<b style="color:#c0392b">Non effectué</b>' : d.eff === 'v' || d.eff === 'a' ? '<b style="color:#1f8a4c">✓ Validée' + (e.premierCoup ? '' : ' (refaite)') + '</b>' : '<b style="color:#c0392b">Refusée, non refaite</b>';
    return '<td style="width:20%;vertical-align:top;padding:3px;border:1px solid #ddd">' + box(d && d.eff !== 'r' ? d.drive_id : '', 70) +
      '<div style="font-size:7pt;line-height:1.25"><b>' + (i + 1) + '. ' + esc_(p[1] + ' · ' + p[2]) + '</b><br><i>' + esc_(p[3]) + '</i><br>' + (d ? dateCourte_(d.date) + ' · ' + esc_(d.nom) + '<br>' : '') + st + '</div></td>';
  });
  var lignes = []; for (var i = 0; i < cartes.length; i += 5) lignes.push('<tr>' + cartes.slice(i, i + 5).join('') + '</tr>');
  var anos = lire_('HaccpAnomalies').filter(function (a) { return a.mois === mois || moisDe_(a.corrige_le || '2000-01-01') === mois; });
  var anosHtml = anos.map(function (a) {
    var eff = statutAno_(a, now), st = eff === 'done' || eff === 'fixed' ? (corrigeeATemps_(a) ? 'Corrigée à temps' : 'Corrigée en retard') : (hNow_().toISOString() > echeanceAno_(a) ? 'NON CORRIGÉE (retard)' : 'En cours (échéance ' + dateCourte_(echeanceAno_(a)) + ')');
    return '<table style="page-break-inside:avoid;margin-bottom:6px"><tr><th colspan="3">' + esc_(a.id) + ' · ' + esc_(a.zone) + ' : ' + esc_(a.note) + '</th></tr><tr>' +
      '<td style="width:24%">' + box(a.avant_id, 90) + '<div style="text-align:center;font-size:7pt">Avant</div></td><td style="width:24%">' + box(a.apres_id, 90) + '<div style="text-align:center;font-size:7pt">Après</div></td>' +
      '<td style="font-size:8.5pt">Signalée par ' + esc_(a.signale_nom) + (a.source === 'qualite' ? ' (contrôle qualité)' : '') + ' le ' + dateCourte_(a.date) +
      '<br>Corrigée par ' + esc_(a.corrige_nom || '—') + (a.corrige_le ? ' le ' + dateCourte_(a.corrige_le) : '') + '<br>Statut : <b>' + st + '</b>' + (a.valide_par ? '<br>Validée par ' + esc_(a.valide_par) : '') + '</td></tr></table>';
  }).join('') || '<p>Aucune anomalie ce mois-ci.</p>';
  var ecos = lire_('HaccpEconomies').filter(function (e) { return e.mois === mois; }), malus = lire_('HaccpMalus').filter(function (x) { return x.mois === mois; });
  var nuis = lire_('HaccpNuisibles').filter(function (n) { return moisDe_(n.date) === mois; }), en = etatNuisibles_();
  var b = s.blocs, k = s.kpi, j = journalH_(mois);
  var kpiTd = function (x, nom, u) { return '<td style="width:25%"><b style="font-size:15pt">' + (x.v === null ? '–' : x.v + (u === undefined ? ' %' : u)) + '</b><br><b>' + nom + '</b><br><small>' + esc_(x.calc) + '<br>Cible du moment ' + x.cible + (u === undefined ? ' %' : '') + ' · objectif ' + x.finale + (u === undefined ? ' %' : '') + '</small></td>'; };
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('haccp', par, essai) + '</style></head><body>' + (essai ? '<p><span class="essai">ESSAI : registre de test, la prime n\'est pas transmise</span></p>' : '') +
    '<p><span class="k"><b>Période :</b> ' + esc_(s.libelle) + '</span><span class="k"><b>Clôturé le :</b> ' + dateFr_(hNow_().toISOString()) + '</span><span class="k"><b>Pilote :</b> Riadh Sassi (PCS-LOG-01)</span></p>' +
    '<table><tr><td style="background:#e8f4f4;width:30%;text-align:center"><b style="font-size:26pt;color:#017E84">' + s.score + ' / 100</b><br>Score de l\'équipe</td>' +
    '<td style="background:#e5f4e4;width:20%;text-align:center"><b style="font-size:22pt;color:#1f8a4c">' + s.prime + ' j</b><br>Prime HACCP (chacun)</td><td style="font-size:9pt">' + detailScoreTexte_(s) + '</td></tr></table>' +
    '<h2>1. Indicateurs du mois (EN-QUA-05)</h2><table><tr>' + kpiTd(k.bph, 'Réalisation des contrôles BPH') + kpiTd(k.hyg, 'Conformité hygiène des locaux') + kpiTd(k.nuis, 'Constats nuisibles', '') + kpiTd(k.anos, 'Anomalies corrigées ≤ 7 j') + '</tr></table>' +
    '<p style="font-size:8pt;color:#555">Le showroom est suivi dans l\'appli mais il est hors du périmètre ISO : il n\'apparaît pas dans ce registre ni dans les indicateurs. Photos encore « à valider » à la clôture : comptées validées.</p>' +
    '<h2>2. Nuisibles (dératisation et désinsectisation)</h2><table><tr><th>Passage du prestataire</th><th>Constats</th><th>Ajouté par</th><th>Prochaine échéance</th></tr>' +
    (nuis.length ? nuis.map(function (n) { return '<tr><td>' + dateCourte_(n.date) + '</td><td>' + n.constats + (n.note ? ' · ' + esc_(n.note) : '') + '</td><td>' + esc_(n.nom) + '</td><td>' + dateCourte_(en.echeance) + '</td></tr>'; }).join('')
      : '<tr><td colspan="4">Pas de rapport ce mois-ci. Dernier rapport : ' + (en.dernier ? dateCourte_(en.dernier) : 'aucun') + ' ; échéance : ' + (en.echeance ? dateCourte_(en.echeance) : '—') + '.</td></tr>') + '</table>' +
    '<div style="page-break-before:always"></div><h2>3. Campagne photo du mois : ' + pointsIso_().length + ' points de contrôle</h2><table>' + lignes.join('') + '</table>' +
    '<div style="page-break-before:always"></div><h2>4. Anomalies, avant / après (registre FOR-MAN-01)</h2>' + anosHtml +
    (ecos.length ? '<h2>Économies documentées</h2><table><tr><th>Date</th><th>Action</th><th>TND</th><th>Auteur</th><th>Statut</th></tr>' + ecos.map(function (e) { var st = statutEco_(e, now); return '<tr><td>' + dateCourte_(e.date) + '</td><td>' + esc_(e.quoi) + '</td><td>' + e.montant + '</td><td>' + esc_(e.nom) + '</td><td>' + (st === 'r' ? 'Refusée' : 'Validée') + '</td></tr>'; }).join('') + '</table>' : '') +
    (malus.length ? '<h2>Malus du contrôle qualité</h2><table><tr><th>Date</th><th>Zone</th><th>Raison</th><th>Gravité</th></tr>' + malus.map(function (x) { return '<tr><td>' + dateCourte_(x.date) + '</td><td>' + esc_(x.zone) + '</td><td>' + esc_(x.mot) + '</td><td>' + (x.valeur === 'tout' ? 'Totalité' : '−' + x.valeur) + '</td></tr>'; }).join('') + '</table>' : '') +
    '<div style="page-break-before:always"></div><h2>5. Score de l\'équipe et part de chacun</h2><table><tr><th>Bloc</th><th>Règle</th><th>Ce mois</th><th>Points</th></tr>' +
    '<tr><td>Photos du mois</td><td>50 × validées / ' + b.pointsIso + '</td><td>' + b.photosValidees + ' / ' + b.pointsIso + '</td><td>' + nb_(b.socle) + '</td></tr>' +
    '<tr><td>Anomalies trouvées et corrigées par l\'équipe</td><td>+5 chacune</td><td>' + b.anoEquipe + '</td><td>+' + 5 * b.anoEquipe + '</td></tr>' +
    '<tr><td>Anomalies du contrôle qualité corrigées en 7 j ou moins</td><td>+2 chacune</td><td>' + b.anoQualite + '</td><td>+' + 2 * b.anoQualite + '</td></tr>' +
    '<tr><td>Économies documentées</td><td>+5 chacune</td><td>' + b.economies + ' (' + b.montantEco + ' TND)</td><td>+' + 5 * b.economies + '</td></tr>' +
    '<tr><td>Anomalies non corrigées après 7 jours</td><td>−5, une fois</td><td>' + b.retards + '</td><td>−' + 5 * b.retards + '</td></tr>' +
    '<tr><td>Malus du contrôle qualité</td><td>−5, −10, −25, −50 ou la totalité</td><td>' + b.malus + '</td><td>' + (s.malusTotal ? 'score à 0' : '−' + b.malusPts) + '</td></tr>' +
    '<tr><th colspan="3">Score de l\'équipe (de 0 à 100)</th><th>' + s.score + ' / 100</th></tr><tr><th colspan="3">Prime HACCP = score × ' + HACCP_PRIME_MAX + ' jours, arrondie au jour entier supérieur (la même pour tous)</th><th>' + s.prime + ' jour' + (s.prime > 1 ? 's' : '') + '</th></tr></table>' +
    '<p style="font-size:8pt;color:#555">Part de chacun, pour information : une photo validée vaut 50/' + b.pointsIso + ' points ; les points d\'une anomalie vont à celui qui la corrige ; une économie, 5 points à son auteur.</p>' +
    '<table><tr><th>Magasinier</th><th>Photos validées</th><th>Anomalies équipe</th><th>Anomalies qualité</th><th>Économies</th><th>Points</th><th>Part</th></tr>' +
    (s.parts.map(function (p) { return '<tr><td>' + esc_(p.nom) + '</td><td>' + p.photos + '</td><td>' + p.anoEquipe + '</td><td>' + p.anoQualite + '</td><td>' + p.eco + '</td><td>' + nb_(p.points) + '</td><td>' + p.part + ' %</td></tr>'; }).join('') || '<tr><td colspan="7">Aucune action ce mois-ci.</td></tr>') + '</table>' +
    '<h2>6. Détail des actions (auteur identifié)</h2><table><thead><tr><th style="width:18%">Date</th><th>Action</th><th style="width:22%">Auteur</th></tr></thead>' +
    j.map(function (x) { return '<tr><td>' + dateFr_(x.d) + '</td><td>' + esc_(x.a) + '</td><td>' + esc_(x.w) + '</td></tr>'; }).join('') + '</table>' +
    '<h2>7. Validation du registre</h2><table><tr><th>Établi par</th><th>Vérifié par</th><th>Approuvé par</th></tr><tr><td style="height:50px">Appli EJEM Stock, le ' + dateCourte_(hNow_().toISOString()) + '</td><td>Riadh Sassi, pilote PCS-LOG-01<br>Date et visa :</td><td>Fares Maazoun, direction<br>Date et visa :</td></tr></table>' +
    '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'haccp.html').getAs('application/pdf').setName('FOR-LOG-03_HACCP-depot_' + mois + (essai ? '_ESSAI' : '') + '.pdf');
}

/* ===================== Déclencheur quotidien (alertes A1, A4, A5 et clôture A6) ===================== */

/** À exécuter une fois depuis l'éditeur : contrôle HACCP tous les jours vers 7 h (heure de Tunis). */
function activerHaccp() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction && t.getHandlerFunction() === 'haccpQuotidien') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('haccpQuotidien').timeBased().atHour(7).everyDays(1).inTimezone(TZ).create();
  Logger.log('Contrôle HACCP activé : tous les jours vers 7 h.');
}

function haccpQuotidien(maintenant) {
  if (maintenant instanceof Date || typeof maintenant === 'string') HACCP_HORLOGE = new Date(maintenant).toISOString();
  var now = hNow_(), mois = moisDe_(now), jour = jourDuMois_(now), fait = [];
  // A6 : le 1er du mois, clôture du mois précédent (une seule fois).
  var prec = moisPrecedent_(mois);
  if (jour === 1 && !trouver_('HaccpRapports', 'mois', prec)) { cloturerMois_(prec, 'clôture automatique'); fait.push('A6'); }
  // A1 : rappel 7 jours puis 2 jours avant la fin du mois si la campagne n'est pas complète.
  var reste = joursDuMois_(mois) - jour, c = campagne_(mois);
  if ((reste === 7 || reste === 2) && c.faites < c.total) {
    var manque = c.points.filter(function (p) { return p.statut !== 'a' && p.statut !== 'v'; });
    mailH_('rappel : ' + c.faites + '/' + c.total + ' photos, reste ' + reste + ' jours', '<p>La campagne photo de <b>' + esc_(c.libelle) + '</b> n\'est pas finie : <b>' + c.faites + ' photos sur ' + c.total +
      '</b>. Il reste ' + reste + ' jours (fin le ' + c.fin + ').</p><p>Photos à prendre :</p><ul>' + manque.map(function (p) { return '<li>' + esc_(p.groupe + ' – ' + p.libelle) + (p.statut === 'r' ? ' (à refaire : ' + esc_(p.motif) + ')' : '') + '</li>'; }).join('') + '</ul>');
    fait.push('A1');
  }
  // A4 : anomalie non corrigée 7 jours après son signalement (un seul mail par anomalie).
  lire_('HaccpAnomalies').forEach(function (a) {
    if (a.statut === 'open' && !a.alerte7 && now.toISOString() > echeanceAno_(a)) {
      mailH_('anomalie ' + a.id + ' non corrigée après 7 jours', '<p>L\'anomalie <b>' + esc_(a.id) + '</b> (' + esc_(a.zone) + ' : ' + esc_(a.note) + '), signalée le ' + dateCourte_(a.date) + ' par ' + esc_(a.signale_nom) +
        ', n\'est toujours pas corrigée. Elle enlève 5 points au score de l\'équipe.</p>', [a.avant_id]);
      majLigne_('HaccpAnomalies', 'id', a.id, { alerte7: now.toISOString() });
      fait.push('A4');
    }
  });
  // A5 : rapport du prestataire nuisibles absent à l'échéance (un mail par échéance).
  var en = etatNuisibles_(), cle = en.echeance || 'aucun';
  if (en.retard && reglage_('haccp_alerte_nuisibles', '') !== cle) {
    mailH_('rapport dératisation / désinsectisation en retard', '<p>' + (en.dernier ? 'Le dernier rapport du prestataire date du ' + dateCourte_(en.dernier) + ' ; le suivant était attendu le ' + dateCourte_(en.echeance) + '.' : 'Aucun rapport du prestataire n\'a encore été ajouté.') +
      '</p><p>Après son passage : HACCP dépôt › Rapport nuisibles, photo du rapport et nombre de constats.</p>');
    setReglage_('haccp_alerte_nuisibles', cle);
    fait.push('A5');
  }
  return fait;
}

/* ===================== Admin ===================== */

function adminHaccp(cle, mois) {
  admin_(cle);
  mois = /^\d{4}-\d{2}$/.test(mois || '') ? mois : moisCourant_();
  var now = hNow_(), rap = trouver_('HaccpRapports', 'mois', mois);
  var s = rap ? JSON.parse(rap.resume || '{}') : scoreMois_(mois, true);
  if (!rap) s.cloture = false;
  if (rap) { s.score = Number(rap.score); s.prime = Number(rap.prime); s.cloture = true; s.mois = mois; s.libelle = moisFr_(mois); }
  return {
    mois: mois, libelle: moisFr_(mois), essai: hEssai_(), courant: moisCourant_(), score: s, rapport: rap ? { cloture_le: rap.cloture_le, mode: rap.mode, pdf: !!rap.pdf_id } : null,
    campagne: campagne_(mois),
    anomalies: lire_('HaccpAnomalies').map(function (a) { a.eff = statutAno_(a, now); return anoTel_(a); }).reverse(),
    economies: lire_('HaccpEconomies').filter(function (e) { return e.mois === mois; }).map(function (e) { return { id: e.id, quoi: e.quoi, montant: Number(e.montant), nom: e.nom, date: e.date, statut: statutEco_(e, now), photo: e.photo_id }; }),
    malus: lire_('HaccpMalus').filter(function (x) { return x.mois === mois; }).map(function (x) { return { zone: x.zone, mot: x.mot, valeur: x.valeur, nom: x.nom, date: x.date, photo: x.photo_id }; }),
    nuisibles: { etat: etatNuisibles_(), liste: lire_('HaccpNuisibles').map(function (n) { return { date: n.date, constats: Number(n.constats), note: n.note, nom: n.nom, photo: n.photo_id }; }).reverse() },
    rapports: lire_('HaccpRapports').map(function (r) { return { mois: r.mois, libelle: moisFr_(r.mois), cloture_le: r.cloture_le, mode: r.mode, score: Number(r.score), prime: Number(r.prime), pdf: !!r.pdf_id }; })
      .sort(function (a, b) { return a.mois < b.mois ? 1 : -1; }),
    journal: journalH_(mois), cibles: ciblesH_(), qualite: lire_('Magasiniers').filter(function (m) { return m.role === 'qualite' && m.actif !== 'non'; }).map(function (m) { return m.nom; })
  };
}
function adminHaccpImg(cle, id) { admin_(cle); return imageH_(id); }
function adminHaccpPdf(cle, mois) {
  admin_(cle);
  var rap = trouver_('HaccpRapports', 'mois', mois), b;
  if (rap && rap.pdf_id) b = DriveApp.getFileById(rap.pdf_id).getBlob();
  else b = pdfHaccp_(mois, scoreMois_(mois, true), 'aperçu (mois non clôturé)').setName('FOR-LOG-03_HACCP-depot_' + mois + '_APERCU.pdf');
  return { nom: b.getName(), base64: Utilities.base64Encode(b.getBytes()) };
}
function adminHaccpCloturer(cle, mois) {
  admin_(cle);
  if (!/^\d{4}-\d{2}$/.test(mois || '')) throw new Error('Mois invalide');
  if (mois >= moisCourant_()) throw new Error('On ne clôture qu\'un mois terminé');
  cloturerMois_(mois, 'administration');
  return adminHaccp(cle, mois);
}
function adminHaccpReglages(cle, x) {
  admin_(cle);
  if (x.mode === 'essai' || x.mode === 'reel') setReglage_('haccp_mode', x.mode);
  if (x.cibles) {
    var c = {}; Object.keys(HACCP_CIBLES_DEFAUT).forEach(function (k) { var v = Number(x.cibles[k]); if (x.cibles[k] !== undefined && x.cibles[k] !== '' && v >= 0 && v <= 100) c[k] = v; });
    setReglage_('haccp_cibles', JSON.stringify(c));
  }
  return adminHaccp(cle, x.mois);
}
