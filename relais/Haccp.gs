/**
 * EJEM Stock – suivi HACCP du dépôt et prestataires (v4, 17/12/2026).
 * ------------------------------------------------------------------
 * Principe : la preuve, c'est la photo. Chaque mois, l'équipe prend 24 photos (une par point de contrôle) avant
 * le 25 (idéal : le 15). Tout le monde peut signaler une anomalie (photo avant) et la corriger (photo après), et
 * signaler une économie. AUCUNE VALIDATION : tout compte tout de suite. Le samedi, le profil « contrôle qualité »
 * (Fares) ajoute des anomalies et des « choses à faire », et peut donner un malus.
 *
 * Score d'équipe HACCP sur 100 (visible par l'équipe ; la prime reste dans l'admin) :
 *   À partir de janvier 2027 (barème réglable, Scores.gs) : +3 par photo, +3 par anomalie corrigée en 7 jours (celles du contrôle comprises),
 *   +3 par économie, −5 par anomalie en retard, − malus. Avant :
 *   socle 50 × photos prises / points ISO (23, hors showroom)
 *   + 5 par anomalie trouvée par l'équipe et corrigée en 7 jours ou moins
 *   + 2 par anomalie ou chose à faire du contrôle qualité corrigée en 7 jours ou moins
 *   + 5 par économie signalée
 *   − 5 par anomalie non corrigée 7 jours après son signalement (une seule fois)
 *   − malus du contrôle qualité (5, 10, 25, 50 ou la totalité)
 *   borné entre 0 et 100. Prime HACCP (admin seulement) = score × 4 jours, arrondie au jour entier supérieur.
 *
 * Prestataires (nuisibles, extincteurs) : le magasinier photographie la fiche de passage du prestataire (les
 * contrôles sont sur sa fiche), saisit la date, le technicien, sa note du prestataire et peut ajouter photos et
 * commentaire. Passage et contrat (une bande, tacite reconduction par défaut) sont verrouillés dès l'enregistrement.
 *
 * Aucune lecture ni écriture Odoo ici. Photos dans Drive (dossier « HACCP »), données dans la feuille de l'appli.
 */

var HACCP_TOUS = 24;
var HACCP_PRIME_MAX = 4;
var HACCP_DELAI_CORRECTION_J = 7;
var HACCP_NUISIBLES_MOIS = 2;
/** Prestataires suivis : passage enregistré par un magasinier (photo du rapport), contrat saisi par l'admin. */
var HACCP_PRESTA = {
  nuisibles: { lib: 'Nuisibles (dératisation et désinsectisation)', court: 'Nuisibles', mois: HACCP_NUISIBLES_MOIS },
  extincteurs: { lib: 'Extincteurs', court: 'Extincteurs', mois: 6 }
};
var HACCP_MALUS = [5, 10, 25, 50, 'tout'];
var HACCP_CIBLES_DEFAUT = { bph: 80, hyg: 70, nuis: 0, anos: 80, presta: 100 };
var HACCP_CIBLES_FINALES = { bph: 100, hyg: 85, nuis: 0, anos: 100, presta: 100 };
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
    'corrige_le', 'apres_id', 'valide_le', 'valide_par', 'alerte7', 'genre'],
  HaccpEconomies: ['id', 'mois', 'quoi', 'montant', 'photo_id', 'magasinier_id', 'nom', 'date', 'statut', 'juge_le', 'motif'],
  HaccpMalus: ['id', 'mois', 'zone', 'mot', 'valeur', 'photo_id', 'nom', 'date'],
  HaccpPassages: ['id', 'type', 'date', 'technicien', 'criteres', 'note', 'photo_id', 'pages', 'photos', 'prochain', 'magasinier_id', 'nom', 'pdf_id', 'supprime_le', 'supprime_par', 'motif_suppr', 'constat'],
  HaccpContrats: ['id', 'type', 'prestataire', 'numero', 'debut', 'fin', 'tacite', 'frequence', 'pdf_id', 'pages', 'cree_le', 'cree_par', 'supprime_le', 'supprime_par', 'motif_suppr'],
  HaccpAudit: ['date', 'action', 'objet', 'objet_id', 'par', 'motif'],
  HaccpRapports: ['mois', 'cloture_le', 'mode', 'score', 'prime', 'resume', 'pdf_id', 'scores', 'nettoyage_id']
};
Object.keys(HACCP_ONGLETS).forEach(function (k) { ONGLETS[k] = HACCP_ONGLETS[k]; });

/** Fiche de nettoyage : [nom court, propreté montrée par la photo] ; à défaut, le groupe, le libellé et la consigne du point. */
var FICHE_SOL = 'Sol propre, rien au sol', FICHE_RAYON = 'Rayonnages propres, rien au sol', FICHE_ABORDS = 'Aucun déchet, aucune palette vide';
var FICHE_POINTS = {
  ss1a: ['SS1 · Zone A', FICHE_SOL], ss1b: ['SS1 · Zone B', FICHE_SOL], ss1c: ['SS1 · Zone C', FICHE_SOL],
  ss2a: ['SS2 · Zone A', FICHE_SOL], ss2b: ['SS2 · Zone B', FICHE_SOL], ss2c: ['SS2 · Zone C', FICHE_SOL], ss2bis: ['SS2 BIS', FICHE_SOL],
  ss3a1: ['SS3 · Zone A 1/2', FICHE_RAYON], ss3a2: ['SS3 · Zone A 2/2', FICHE_RAYON], ss3b: ['SS3 · Zone B', FICHE_RAYON], ss3c: ['SS3 · Zone C', FICHE_RAYON],
  ss3carton: ['SS3 · Carton', FICHE_RAYON], ss3blanche: ['SS3 · Blanche', FICHE_RAYON], ss3exp: ['SS3 · Expédition', 'Quai dégagé et propre'],
  rec1: ['Réception 1', 'Quarantaine rangée'], rec2: ['Réception 2', 'Quai dégagé et balayé'], prod1: ['Production 1', 'Plans de travail propres'], prod2: ['Production 2', 'Sol balayé, chutes jetées'],
  bureau: ['Bureau dépôt', 'Rangé et propre'], poubelle: ['Poubelle', 'Vidée et fermée'], resto: ['Restauration', 'Tables et sol propres'],
  abrec: ['Abords réception', FICHE_ABORDS], abexp: ['Abords expédition', FICHE_ABORDS]
};
var CHEF_DE_SITE = 'Riadh Sassi';
/** Premier mois avec une fiche : avant, l'équipe n'avait pas la consigne « nettoie d'abord », la fiche ne peut donc pas l'affirmer. */
var FICHE_DEBUT = '2027-01';

/* ===================== Temps et mois ===================== */

/** Photos du mois : idéal le 15, limite le 25 (Fares, 22/12/2026). Le mois reste clôturé le 1er : une photo tardive compte encore. */
var HACCP_IDEAL = 15, HACCP_LIMITE = 25;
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
/** Jours calendaires (heure de Tunis) entre a et b : 0 = le même jour, négatif = b est passé. */
function joursCal_(a, b) { var f = function (d) { return Utilities.formatDate(new Date(d), TZ, 'yyyy-MM-dd'); }; return Math.round((Date.parse(f(b)) - Date.parse(f(a))) / 86400000); }
function plusJours_(iso, j) { return new Date(new Date(iso).getTime() + j * 86400000).toISOString(); }
function dateCourte_(iso) { return iso ? Utilities.formatDate(new Date(iso), TZ, 'dd/MM/yyyy') : ''; }

function hEssai_() { return reglage_('haccp_mode', 'essai') !== 'reel'; }
function estQualite_(m) { return m && m.role === 'qualite'; }
function exigeQualite_(m) { if (!estQualite_(m)) throw new Error('Réservé au profil contrôle qualité'); }
function pointsIso_() { return HACCP_POINTS.filter(function (p) { return p[4]; }); }
function point_(id) { var p = HACCP_POINTS.filter(function (x) { return x[0] === id; })[0]; if (!p) throw new Error('Point de contrôle inconnu'); return p; }
function nouvelIdH_(pref) { return pref + '-' + Utilities.formatDate(hNow_(), TZ, 'yyyyMMdd-HHmmss') + '-' + Math.random().toString(36).slice(2, 6); }

/* ===================== Statuts effectifs (aucune validation : tout compte tout de suite) ===================== */

function statutPhoto_(p) { return p.statut === 'a' ? 'v' : p.statut; }
function statutAno_(a) { return a.statut === 'fixed' ? 'done' : a.statut; }
function statutEco_(e) { return e.statut === 'a' ? 'v' : e.statut; }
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
  var cols = { HaccpPhotos: ['drive_id'], HaccpAnomalies: ['avant_id', 'apres_id'], HaccpEconomies: ['photo_id'], HaccpMalus: ['photo_id'], HaccpPassages: ['photo_id', 'pages', 'photos'], HaccpContrats: ['pages'] };
  return Object.keys(cols).some(function (o) { return lire_(o).some(function (l) { return cols[o].some(function (c) { return l[c] === id || (l[c] && l[c].charAt(0) === '[' && listeIds_(l[c]).indexOf(id) >= 0); }); }); });
}
function listeIds_(j) { try { var l = JSON.parse(j || '[]'); return Array.isArray(l) ? l.map(String) : []; } catch (e) { return []; }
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
  return { mois: mois, libelle: moisFr_(mois), points: points, faites: faites, total: points.length,
    joursRestants: moisDe_(now) === mois ? Math.max(0, HACCP_LIMITE - jourDuMois_(now)) : 0, fin: dateCourte_(mois + '-' + HACCP_LIMITE + 'T12:00:00Z'), ideal: HACCP_IDEAL, limite: HACCP_LIMITE, fiche: mois >= FICHE_DEBUT };
}

/* ===================== Téléphone ===================== */

function haccpAccueil_(m) {
  var mois = moisCourant_(), c = campagne_(mois, m), now = hNow_();
  var anos = lire_('HaccpAnomalies').map(function (a) { a.eff = statutAno_(a, now); return a; });
  var r = { essai: hEssai_(), qualite: estQualite_(m), campagne: c, zones: HACCP_ZONES, malus: HACCP_MALUS,
    anomalies: anos.filter(function (a) { return a.eff === 'open'; }).map(anoTel_).reverse(),
    corrigees: anos.filter(function (a) { return a.eff === 'done' && moisDe_(a.corrige_le || a.date) === mois; }).length,
    prestataires: etatPrestataires_(), inventaire: compteurInventaire_(mois) };
  return r;
}
function anoTel_(a) {
  return { id: a.id, genre: a.genre || 'anomalie', zone: a.zone, note: a.note, source: a.source, signale: a.signale_nom, date: a.date, avant: a.avant_id, statut: a.eff || a.statut,
    corrige: a.corrige_nom, corrige_le: a.corrige_le, apres: a.apres_id, echeance: echeanceAno_(a), retard: !a.corrige_le && hNow_().toISOString() > echeanceAno_(a) };
}
/** Photo de campagne d'un point. Elle compte tout de suite ; une nouvelle photo du même point la remplace (la dernière compte). */
function haccpPhoto_(m, q) {
  var pt = point_(q.point), mois = moisCourant_();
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
  var tache = q.genre === 'tache';
  if (tache) exigeQualite_(m);
  var a = { id: (tache ? 'AF-' : 'NC-') + mois + '-' + ('0' + n).slice(-2), mois: mois, zone: zone, note: note, source: estQualite_(m) ? 'qualite' : 'equipe',
    signale_id: m.id, signale_nom: m.nom, date: hNow_().toISOString(), avant_id: photo, statut: 'open', genre: tache ? 'tache' : 'anomalie' };
  ajouter_('HaccpAnomalies', a);
  try { mailH_((tache ? 'Chose à faire ' : 'Anomalie ') + a.id + ' ' + (tache ? 'demandée' : 'signalée') + ' par ' + m.nom + ' : ' + zone, '<p>' + (tache ? 'Nouvelle chose à faire' : 'Nouvelle anomalie à corriger') + ' dans les 7 jours (avant le ' + dateCourte_(echeanceAno_(a)) + ').</p>' +
    '<p><b>' + esc_(zone) + '</b> : ' + esc_(note) + '<br>' + (tache ? 'Demandée' : 'Signalée') + ' par ' + esc_(m.nom) + ' le ' + dateFr_(a.date) + '.</p><p>N\'importe quel magasinier peut s\'en occuper : accueil › À faire, puis la photo après.</p>', [photo]); }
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
  try { mailH_('Économie signalée par ' + m.nom + ' : ' + montant + ' TND', '<p><b>' + esc_(quoi) + '</b><br>Dépense évitée : <b>' + montant + ' TND</b>, signalée par ' + esc_(m.nom) + ' le ' + dateFr_(hNow_().toISOString()) + '.</p>', [photo]); }
  catch (e) { /* le registre la garde */ }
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

/* ===================== Prestataires : passages (nuisibles, extincteurs), contrats, journal d'audit ===================== */

/** Note du prestataire par le magasinier : [clé, question, la bonne réponse est « oui »]. */
var PRESTA_CRITERES = [['tel', 'Répond au téléphone', true], ['dates', 'Respecte les dates', true], ['taches', 'Fait ses tâches en entier', true],
  ['rapport', 'Rapport remis et complet', true], ['changer', 'Prestataire à changer ?', false]];
var PRESTA_PAGES_MAX = 6, PRESTA_PHOTOS_MAX = 10;

function typePresta_(t) { if (!HACCP_PRESTA[t]) throw new Error('Prestataire inconnu'); return t; }
function auditH_(action, objet, id, par, motif) { ajouter_('HaccpAudit', { date: hNow_().toISOString(), action: action, objet: objet, objet_id: id, par: par || '', motif: motif || '' }); }
function passagesActifs_(type) {
  return lire_('HaccpPassages').filter(function (p) { return (!type || p.type === type) && !p.supprime_le; }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
}
/** Échéance d'un passage : date du prochain passage saisie, sinon la fréquence par défaut (2 mois nuisibles, 6 mois extincteurs, convention General Incendie du 07/03/2024). */
function echeancePassage_(p) {
  if (p.prochain) return p.prochain + (p.prochain.length === 10 ? 'T12:00:00.000Z' : '');
  var d = new Date(p.date); d.setMonth(d.getMonth() + HACCP_PRESTA[p.type].mois); return d.toISOString();
}
function criteres_(j) { var c; try { c = typeof j === 'string' ? JSON.parse(j || '{}') : j; } catch (e) { c = {}; } return c || {}; }
/** Note du passage : nombre de réponses favorables sur les critères répondus. */
function notePresta_(j) {
  var c = criteres_(j), n = 0, t = 0;
  PRESTA_CRITERES.forEach(function (k) { var v = c[k[0]]; if (v !== 'oui' && v !== 'non') return; t++; if ((v === 'oui') === k[2]) n++; });
  return { n: n, t: t };
}
/**
 * Évaluation annuelle d'un prestataire (PRO-ACH-01 § 3.5, décision de la direction du 21/12/2026) : % de « Oui » sur les
 * 4 critères notés à chaque passage de l'année civile (téléphone, dates, tâches en entier, rapport), mêmes classes A/B/C
 * que les fournisseurs. « Prestataire à changer ? » n'entre pas dans la note : il est compté à part.
 */
var PRESTA_EVAL = ['tel', 'dates', 'taches', 'rapport'];
function evalPrestataire_(type, annee) {
  var l = passagesActifs_(type).filter(function (p) { return String(p.date).slice(0, 4) === String(annee); }), oui = 0, t = 0, changer = 0;
  l.forEach(function (p) {
    var c = criteres_(p.criteres);
    PRESTA_EVAL.forEach(function (k) { if (c[k] === 'oui' || c[k] === 'non') { t++; if (c[k] === 'oui') oui++; } });
    if (c.changer === 'oui') changer++;
  });
  var note = t ? Math.round(oui / t * 1000) / 10 : null;
  return { type: type, annee: Number(annee), passages: l.length, note: note, classe: classeFournisseur_(note), changer: changer };
}
/** Année en cours, et l'année écoulée si elle a des passages (bilan de janvier). */
function evalPrestataires_() {
  var an = Number(Utilities.formatDate(hNow_(), TZ, 'yyyy')), r = [];
  Object.keys(HACCP_PRESTA).forEach(function (t) {
    var p = evalPrestataire_(t, an - 1); if (p.passages) r.push(p);
    r.push(evalPrestataire_(t, an));
  });
  return r;
}
function texteEvalPresta_(e) {
  return 'Évaluation ' + e.annee + ' : ' + (e.note === null ? 'pas encore de passage noté' : e.note + ' % de « Oui » → classe ' + e.classe) + ' (' + e.passages + ' passage' + (e.passages > 1 ? 's' : '') + ')' +
    (e.changer ? ' · « à changer » coché ' + e.changer + ' fois' : '');
}
function pagesPassage_(p) { var l = listeIds_(p.pages); return l.length ? l : p.photo_id ? [p.photo_id] : []; }
function etatPassages_(type) {
  var l = passagesActifs_(type), d = l[l.length - 1], base = { type: type, lib: HACCP_PRESTA[type].lib, court: HACCP_PRESTA[type].court, contrat: contratDe_(type) };
  if (!d) { base.dernier = null; base.echeance = null; base.retard = true; base.jours = null; return base; }
  var ech = echeancePassage_(d);
  base.dernier = d.date; base.technicien = d.technicien || ''; base.note = notePresta_(d.criteres); base.echeance = ech;
  // compteur en jours calendaires (21/12/2026) : J-X jusqu'au jour prévu inclus, « retard de X j » à partir du lendemain
  base.jours = joursCal_(hNow_(), ech); base.retard = base.jours < 0; base.passages = l.length;
  return base;
}
function etatNuisibles_() { return etatPassages_('nuisibles'); }
/** Contrat : tacite reconduction par défaut (pas de date de fin) ; une date de fin seulement pour une durée fixe. */
function etatContrat_(c) {
  var tacite = c.tacite === 'oui' || !c.fin, fin = tacite ? '' : c.fin + 'T23:59:59.000Z', j = fin ? Math.floor(joursEntre_(hNow_(), fin)) : null;
  return { id: c.id, type: c.type, lib: HACCP_PRESTA[c.type] ? HACCP_PRESTA[c.type].court : c.type, prestataire: c.prestataire, numero: c.numero, debut: c.debut,
    fin: tacite ? '' : c.fin, tacite: tacite, pdf: !!c.pdf_id, pages: listeIds_(c.pages), cree_le: c.cree_le, cree_par: c.cree_par,
    statut: j !== null && j < 0 ? 'expire' : 'valide', jours: j, supprime_le: c.supprime_le || '', supprime_par: c.supprime_par || '', motif_suppr: c.motif_suppr || '' };
}
function contratsActifs_() {
  return lire_('HaccpContrats').filter(function (c) { return !c.supprime_le; }).map(etatContrat_).sort(function (a, b) { return a.type < b.type ? -1 : a.cree_le < b.cree_le ? -1 : 1; });
}
function contratDe_(type) { var l = contratsActifs_().filter(function (c) { return c.type === type; }); return l.length ? l[l.length - 1] : null; }
function texteContrat_(c) {
  if (!c) return 'aucun contrat enregistré';
  return (c.numero ? 'n° ' + c.numero + ' · ' : '') + (c.tacite ? 'tacite reconduction depuis le ' + dateIso_(c.debut) : 'du ' + dateIso_(c.debut) + ' au ' + dateIso_(c.fin) + (c.statut === 'expire' ? ' (EXPIRÉ)' : ''));
}
function dateIso_(d) { return d ? String(d).slice(0, 10).split('-').reverse().join('/') : ''; }
function etatPrestataires_() {
  return { nuisibles: etatPassages_('nuisibles'), extincteurs: etatPassages_('extincteurs'), contrats: contratsActifs_(), criteres: PRESTA_CRITERES.map(function (k) { return { id: k[0], q: k[1], bon: k[2] ? 'oui' : 'non' }; }) };
}
function passageVue_(p) {
  return { id: p.id, type: p.type, lib: HACCP_PRESTA[p.type] ? HACCP_PRESTA[p.type].court : p.type, date: p.date, technicien: p.technicien || '', criteres: criteres_(p.criteres),
    notePresta: notePresta_(p.criteres), note: p.note || '', pages: pagesPassage_(p), photos: listeIds_(p.photos), prochain: echeancePassage_(p), nom: p.nom, pdf: !!p.pdf_id,
    supprime_le: p.supprime_le || '', supprime_par: p.supprime_par || '', motif_suppr: p.motif_suppr || '' };
}

/**
 * Passage d'un prestataire, enregistré par un magasinier : photo(s) de la fiche remplie et signée par le prestataire (obligatoire),
 * date sans heure, technicien, note du prestataire (5 questions Oui/Non), prochain passage, photos et commentaire en plus.
 * Verrouillé dès l'enregistrement (seule l'administration le supprime). Aucune anomalie automatique.
 * Mail immédiat avec la fiche de passage en PDF (FOR-LOG-13), transmissible au prestataire.
 */
function enregistrerPassage_(m, q, parAdmin) {
  var type = typePresta_(q.type), d = /^\d{4}-\d{2}-\d{2}$/, auj = Utilities.formatDate(hNow_(), TZ, 'yyyy-MM-dd');
  if (!d.test(q.date || '')) throw new Error('Indique la date du passage');
  if (q.date > auj) throw new Error('La date du passage ne peut pas être dans le futur');
  var tech = String(q.technicien || '').trim().slice(0, 80);
  if (!tech) throw new Error('Écris le nom du technicien');
  var crit = {}, rep = q.criteres || {};
  PRESTA_CRITERES.forEach(function (k) {
    var v = String(rep[k[0]] || '').toLowerCase();
    if (v !== 'oui' && v !== 'non') throw new Error('Réponds à la question : ' + k[1]);
    crit[k[0]] = v;
  });
  // Nuisibles constatés : compté dans EN-QUA-05. Vide accepté (téléphone resté sur l'ancienne version) : le passage n'est alors pas compté.
  var constat = type === 'nuisibles' && (q.constat === 'oui' || q.constat === 'non') ? q.constat : '';
  var pages = [].concat(q.pages || []).filter(Boolean), photos = [].concat(q.photos || []).filter(Boolean);
  if (!pages.length) throw new Error('Photographie la fiche de passage du prestataire');
  if (pages.length > PRESTA_PAGES_MAX) throw new Error('Au plus ' + PRESTA_PAGES_MAX + ' pages pour la fiche');
  if (photos.length > PRESTA_PHOTOS_MAX) throw new Error('Au plus ' + PRESTA_PHOTOS_MAX + ' photos en plus');
  var prochain = d.test(q.prochain || '') ? q.prochain : '';
  if (prochain && prochain <= q.date) throw new Error('La date du prochain passage doit être après la date du passage');
  var date = q.date + 'T12:00:00.000Z', mois = moisDe_(date);
  var idsPages = pages.map(function (x, i) { return enregistrerPhotoH_(x, 'passage-' + type + '-page' + (i + 1), mois); });
  var idsPhotos = photos.map(function (x, i) { return enregistrerPhotoH_(x, 'passage-' + type + '-ajout' + (i + 1), mois); });
  var r = { id: nouvelIdH_(type === 'nuisibles' ? 'NUI' : 'EXT'), type: type, date: date, technicien: tech, criteres: JSON.stringify(crit),
    note: String(q.note || '').trim().slice(0, 500), photo_id: idsPages[0], pages: JSON.stringify(idsPages), photos: JSON.stringify(idsPhotos),
    prochain: prochain, magasinier_id: m.id, nom: m.nom, pdf_id: '', constat: constat };
  if (!r.prochain) r.prochain = echeancePassage_(r).slice(0, 10);
  var pdf = null;
  try { pdf = pdfPassage_(r, m.nom); r.pdf_id = dossierHaccp_(mois).createFile(pdf).getId(); } catch (e) { pdf = null; }
  ajouter_('HaccpPassages', r);
  auditH_('enregistrement', 'passage ' + type, r.id, m.nom, parAdmin ? 'ajouté par l’administration' : '');
  try { mailPassage_(r, pdf); } catch (e) { /* le registre le garde */ }
  return r;
}
function haccpPassage_(m, q) { var r = enregistrerPassage_(m, q, false); return { prestataires: etatPrestataires_(), passage: passageVue_(r) }; }

/** Fiche de passage (FOR-LOG-13) : en-tête, fiche du prestataire photographiée, ajouts du magasinier, note du prestataire. */
function pdfPassage_(r, par) {
  var essai = hEssai_(), c = contratDe_(r.type), n = notePresta_(r.criteres), crit = criteres_(r.criteres);
  var titre = (r.type === 'nuisibles' ? 'Lutte contre les nuisibles' : 'Contrôle des extincteurs') + ' – passage du ' + dateIso_(r.date);
  var img = function (id, cap, h) { var s = imgPdfH_(id); return '<div style="display:inline-block;width:48%;margin:0 1% 8px 0;vertical-align:top;font-size:8pt;page-break-inside:avoid">' +
    (s ? '<img src="' + s + '" style="width:100%;height:' + h + 'px;object-fit:contain;border:1px solid #999">' : '<div style="height:60px;background:#eee">photo absente</div>') + '<br>' + esc_(cap) + '</div>'; };
  var kv = [['Prestataire', c ? c.prestataire : 'non renseigné'], ['Contrat', texteContrat_(c)], ['Date du passage', dateIso_(r.date)], ['Technicien', r.technicien],
    ['Enregistré par', r.nom], ['Prochain passage', dateIso_(echeancePassage_(r))]].concat(r.constat ? [['Nuisibles constatés', r.constat === 'oui' ? 'Oui' : 'Non']] : []);
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('passage', par, essai) + '</style></head><body>' + (essai ? '<p><span class="essai">ESSAI : fiche de test</span></p>' : '') +
    '<h1 style="font-size:14pt;color:#714B67">' + esc_(titre) + '</h1><p>Passage n° ' + esc_(r.id) + ' · enregistré et verrouillé</p>' +
    '<table>' + kv.map(function (x) { return '<tr><th style="width:32%">' + esc_(x[0]) + '</th><td>' + esc_(x[1]) + '</td></tr>'; }).join('') + '</table>' +
    '<h2>Fiche de passage du prestataire (photographiée)</h2><p style="font-size:8pt;color:#555">Les contrôles sont ceux de la fiche remplie et signée par le prestataire.</p>' +
    listeIds_(r.pages).map(function (id, i) { return img(id, 'Fiche du prestataire · page ' + (i + 1), 330); }).join('') +
    '<h2>Ajouts du magasinier</h2><p>Commentaire : ' + (r.note ? '« ' + esc_(r.note) + ' »' : 'aucun') + '</p>' +
    listeIds_(r.photos).map(function (id, i) { return img(id, 'Photo ' + (i + 1) + ' du magasinier', 200); }).join('') +
    '<h2 style="page-break-before:auto">Note du prestataire par le magasinier</h2><table><tr><th>Critère</th><th style="width:25%">Réponse</th></tr>' +
    PRESTA_CRITERES.map(function (k) { var v = crit[k[0]], bon = (v === 'oui') === k[2]; return '<tr><td>' + esc_(k[1]) + '</td><td style="color:' + (bon ? '#1f8a4c' : '#c0392b') + ';font-weight:bold">' + (v === 'oui' ? 'Oui' : 'Non') + '</td></tr>'; }).join('') +
    '</table><p><b>Note du passage : ' + n.n + ' / ' + n.t + '</b> (réponses favorables).</p>' +
    '<p style="font-size:8pt;color:#555">Passage verrouillé : seule l’administration peut le supprimer (motif tracé au registre FOR-LOG-14). Ce document peut être transmis au prestataire.</p></body></html>';
  return Utilities.newBlob(html, 'text/html', 'passage.html').getAs('application/pdf').setName('FOR-LOG-13_Passage-' + r.type + '_' + r.date.slice(0, 10) + (essai ? '_ESSAI' : '') + '.pdf');
}
function mailPassage_(r, pdf) {
  var n = notePresta_(r.criteres), c = contratDe_(r.type), court = HACCP_PRESTA[r.type].court;
  mailDepot_('Passage ' + court.toLowerCase() + ' du ' + dateIso_(r.date) + ' – ' + (c ? c.prestataire + ' – ' : '') + 'note ' + n.n + '/' + n.t,
    '<p>Passage du prestataire <b>' + esc_(HACCP_PRESTA[r.type].lib) + '</b> enregistré par ' + esc_(r.nom) + '.</p><p>Date : <b>' + dateIso_(r.date) + '</b> · technicien : ' + esc_(r.technicien) +
    '<br>Note du prestataire : <b>' + n.n + '/' + n.t + '</b>' + (criteres_(r.criteres).changer === 'oui' ? ' · <b style="color:#c0392b">le magasinier propose de changer de prestataire</b>' : '') +
    (r.constat ? '<br>Nuisibles constatés : <b' + (r.constat === 'oui' ? ' style="color:#c0392b">Oui' : '>Non') + '</b>' : '') +
    '<br>Prochain passage : ' + dateIso_(echeancePassage_(r)) + (r.note ? '<br>Commentaire : « ' + esc_(r.note) + ' »' : '') + '</p>' +
    '<p>La fiche de passage (FOR-LOG-13, PDF joint) contient la fiche du prestataire photographiée ; elle peut lui être transmise.</p>', pdf ? [pdf] : [], 'EJEM Stock');
}

/** Contrat (une bande) : prestataire, n°, date de début, photo(s) ou PDF ; tacite reconduction par défaut. Verrouillé : seule l'admin le remplace. */
function enregistrerContrat_(par, x, remplacer) {
  var type = typePresta_(x.type), d = /^\d{4}-\d{2}-\d{2}$/, prest = String(x.prestataire || '').trim().slice(0, 100);
  if (!prest) throw new Error('Écris le nom du prestataire');
  if (!d.test(x.debut || '')) throw new Error('Indique la date de début du contrat');
  var tacite = x.tacite !== false && x.tacite !== 'non';
  if (!tacite && (!d.test(x.fin || '') || x.fin <= x.debut)) throw new Error('Durée fixe : indique une date de fin après le début');
  var actuel = contratDe_(type);
  if (actuel && !remplacer) throw new Error('Un contrat est déjà enregistré et verrouillé : seule l’administration peut le remplacer');
  var pages = [].concat(x.pages || []).filter(Boolean), pdf = '';
  if (pages.length > PRESTA_PAGES_MAX) throw new Error('Au plus ' + PRESTA_PAGES_MAX + ' photos du contrat');
  if (x.pdf) {
    var o = Utilities.base64Decode(String(x.pdf).replace(/^data:[^,]+,/, ''));
    if (o.length > 8 * 1024 * 1024) throw new Error('PDF trop lourd (8 Mo maximum)');
    pdf = dossierHaccp_().createFile(Utilities.newBlob(o, 'application/pdf', 'Contrat-' + type + '-' + prest.replace(/[^\w-]+/g, '_') + '.pdf')).getId();
  }
  if (!pages.length && !pdf) throw new Error('Photographie le contrat');
  var ids = pages.map(function (p, i) { return enregistrerPhotoH_(p, 'contrat-' + type + '-page' + (i + 1), null); });
  var c = { id: nouvelIdH_('CTR'), type: type, prestataire: prest, numero: String(x.numero || '').trim().slice(0, 50), debut: x.debut, fin: tacite ? '' : x.fin,
    tacite: tacite ? 'oui' : 'non', frequence: '', pdf_id: pdf, pages: JSON.stringify(ids), cree_le: hNow_().toISOString(), cree_par: par };
  if (actuel) {
    majLigne_('HaccpContrats', 'id', actuel.id, { supprime_le: c.cree_le, supprime_par: par, motif_suppr: 'remplacé par le contrat ' + c.id });
    auditH_('suppression', 'contrat ' + type, actuel.id, par, 'remplacé par un nouveau contrat');
  }
  ajouter_('HaccpContrats', c);
  auditH_('enregistrement', 'contrat ' + type, c.id, par, prest);
  return c;
}
function haccpContrat_(m, q) { enregistrerContrat_(m.nom, q, false); return { prestataires: etatPrestataires_() }; }

/** Historique visible par tous : journaux de bord clôturés (PDF), passages (d'un prestataire si type), contrats en vigueur. */
function haccpHistorique_(m, q) {
  var t = q && HACCP_PRESTA[q.type] ? q.type : '';
  return {
    rapports: lire_('HaccpRapports').map(function (r) { return { mois: r.mois, libelle: moisFr_(r.mois), cloture_le: r.cloture_le, mode: r.mode, pdf: !!r.pdf_id }; })
      .sort(function (a, b) { return a.mois < b.mois ? 1 : -1; }),
    fiches: moisFiches_(), passages: passagesActifs_(t).map(passageVue_).reverse(), prestataires: etatPrestataires_()
  };
}
function pdfB64_(b) { return { nom: b.getName(), base64: Utilities.base64Encode(b.getBytes()) }; }
/** PDF d'un journal de bord clôturé (q.mois), d'une fiche de nettoyage (q.nettoyage = mois) ou d'une fiche de passage (q.passage). */
function haccpPdf_(m, q) {
  if (q.nettoyage) return pdfB64_(ficheNettoyage_(String(q.nettoyage), m.nom));
  if (q.passage) {
    var p = trouver_('HaccpPassages', 'id', String(q.passage));
    if (!p || p.supprime_le) throw new Error('Passage introuvable');
    return pdfB64_(p.pdf_id ? DriveApp.getFileById(p.pdf_id).getBlob() : pdfPassage_(p, m.nom));
  }
  var rap = trouver_('HaccpRapports', 'mois', String(q.mois || ''));
  if (!rap || !rap.pdf_id) throw new Error('Ce mois n’est pas encore clôturé');
  return pdfB64_(DriveApp.getFileById(rap.pdf_id).getBlob());
}
function haccpRegistrePdf_(m, q) { return pdfB64_(pdfRegistrePresta_(m.nom, q && HACCP_PRESTA[q.type] ? q.type : '')); }

/* ===================== Fiche de nettoyage du mois (FOR-LOG-16) ===================== */

/** Dernière photo de chaque point ISO du mois ; prete = les 23 endroits sont pris (le showroom ne compte pas). */
function photosFiche_(mois) {
  var pp = photosDuMois_(mois, hNow_());
  var l = pointsIso_().map(function (p) { var d = pp[p[0]] && pp[p[0]].derniere; return { p: p, d: d && (d.eff === 'a' || d.eff === 'v') ? d : null }; });
  return { lignes: l, prises: l.filter(function (x) { return x.d; }).length, prete: l.every(function (x) { return x.d; }) };
}
/** Mois qui ont leur fiche, du plus récent au plus ancien. */
function moisFiches_() {
  var vus = {}; lire_('HaccpPhotos').forEach(function (p) { vus[p.mois] = 1; });
  return Object.keys(vus).filter(function (m) { return m >= FICHE_DEBUT && photosFiche_(m).prete; }).sort().reverse().map(function (m) { return { mois: m, libelle: moisFr_(m), figee: m < moisCourant_() }; });
}
/**
 * La fiche du mois en cours est refaite à chaque ouverture : une photo remplacée la met donc à jour.
 * Celle d'un mois clôturé est figée : le PDF gardé dans Drive est toujours le même.
 */
function ficheNettoyage_(mois, par) {
  if (!/^\d{4}-\d{2}$/.test(mois)) throw new Error('Mois invalide');
  if (mois < FICHE_DEBUT) throw new Error('La fiche de nettoyage commence en ' + moisFr_(FICHE_DEBUT));
  var rap = trouver_('HaccpRapports', 'mois', mois);
  if (rap && rap.nettoyage_id) return DriveApp.getFileById(rap.nettoyage_id).getBlob();
  var f = photosFiche_(mois);
  if (!f.prete) throw new Error('La fiche sera prête quand les ' + f.lignes.length + ' endroits seront en photo (' + f.prises + ' pour le moment)');
  var b = pdfNettoyage_(mois, f, par);
  if (rap) majLigne_('HaccpRapports', 'mois', mois, { nettoyage_id: dossierHaccp_().createFile(b).getId() });
  return b;
}
function pdfNettoyage_(mois, f, par) {
  var essai = hEssai_(), c = 'border:1px solid #ccc;padding:5px 7px;vertical-align:top;';
  var fin = f.lignes.reduce(function (x, l) { return l.d.date > x ? l.d.date : x; }, '');
  // Corrigée après la fin du mois : elle n'est pas comptée, la fiche décrit le mois.
  var anos = lire_('HaccpAnomalies').filter(function (a) { return a.mois === mois; }), ok = anos.filter(function (a) { return statutAno_(a) === 'done' && moisDe_(a.corrige_le || a.date) === mois; }).length;
  var bloc = function (t, v, coul) { return '<td style="' + c + 'width:25%;font-size:9pt">' + t + '<br><b style="font-size:11pt' + (coul ? ';color:' + coul : '') + '">' + esc_(v) + '</b></td>'; };
  var cartes = f.lignes.map(function (l, i) {
    var t = FICHE_POINTS[l.p[0]] || [l.p[1] + ' · ' + l.p[2], l.p[3]], s = imgPdfH_(l.d.drive_id);
    return '<td style="' + c + 'width:20%;padding:3px">' + (s ? '<img src="' + s + '" style="width:100%;height:84px;object-fit:cover">' : '<div style="height:84px;background:#eee;color:#999;text-align:center;line-height:84px;font-size:8pt">photo illisible</div>') +
      '<div style="font-size:7.5pt;line-height:1.25"><b>' + (i + 1) + '. ' + esc_(t[0]) + '</b><br>' + esc_(t[1]) + '<br><span style="color:#555">' + dateCourte_(l.d.date).slice(0, 5) + ' · ' + esc_(l.d.nom) + '</span></div></td>';
  });
  while (cartes.length % 5) cartes.push('<td style="border:0"></td>');
  var rangs = []; for (var i = 0; i < cartes.length; i += 5) rangs.push('<tr>' + cartes.slice(i, i + 5).join('') + '</tr>');
  var lib = moisFr_(mois);
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('nettoyage', par, essai) + '</style></head><body>' + (essai ? '<p style="margin:0 0 6px"><span class="essai" style="font-size:10pt">ESSAI : fiche de test</span></p>' : '') +
    '<table><tr>' + bloc('Mois', lib.charAt(0).toUpperCase() + lib.slice(1)) + bloc('Endroits propres en photo', f.prises + ' sur ' + f.lignes.length, '#176b3a') + bloc('Terminée le', dateCourte_(fin)) +
    bloc('Anomalies corrigées', anos.length ? ok + ' sur ' + anos.length : 'Aucune anomalie') + '</tr></table>' +
    '<p style="font-size:9pt;margin:7px 0">Chaque photo est prise après le nettoyage. Elle prouve que l’endroit est propre à la date indiquée.</p>' +
    '<table style="table-layout:fixed">' + rangs.join('') + '</table>' +
    '<table style="margin-top:12px;page-break-inside:avoid"><tr><td style="' + c + 'width:50%;height:46px;font-size:9pt">Établie par<br><b>EJEM Stock, à partir des photos</b></td>' +
    '<td style="' + c + 'font-size:9pt">Vérifiée par le chef de site<br><b>' + CHEF_DE_SITE + '</b><br>Date et visa :</td></tr></table></body></html>';
  return Utilities.newBlob(html, 'text/html', 'nettoyage.html').getAs('application/pdf').setName('FOR-LOG-16_Fiche-de-nettoyage_' + mois + (essai ? '_ESSAI' : '') + '.pdf');
}

/** Registre des passages et des contrats (FOR-LOG-14), avec les suppressions tracées. */
function pdfRegistrePresta_(par, type) {
  var essai = hEssai_(), types = type ? [type] : Object.keys(HACCP_PRESTA);
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('prestataires', par, essai) + '</style></head><body>' + (essai ? '<p><span class="essai">ESSAI : registre de test</span></p>' : '') +
    types.map(function (t) {
      var contrats = lire_('HaccpContrats').filter(function (c) { return c.type === t; }).map(etatContrat_), pass = lire_('HaccpPassages').filter(function (p) { return p.type === t; }).map(passageVue_).reverse();
      return '<h2>' + esc_(HACCP_PRESTA[t].lib) + '</h2>' + evalPrestataires_().filter(function (e) { return e.type === t; }).map(function (e) { return '<p><b>' + esc_(texteEvalPresta_(e)) + '</b></p>'; }).join('') +
        '<table><tr><th>Prestataire</th><th>Contrat</th><th>Saisi par</th><th>État</th></tr>' +
        (contrats.map(function (c) { return '<tr><td>' + esc_(c.prestataire) + '</td><td>' + esc_(texteContrat_(c)) + '</td><td>' + esc_(c.cree_par) + ' le ' + dateCourte_(c.cree_le) + '</td><td>' +
          (c.supprime_le ? 'Remplacé ou supprimé le ' + dateCourte_(c.supprime_le) + ' (' + esc_(c.motif_suppr) + ')' : c.statut === 'expire' ? '<b style="color:#c0392b">EXPIRÉ</b>' : 'En vigueur, verrouillé') + '</td></tr>'; }).join('') ||
          '<tr><td colspan="4">Aucun contrat enregistré.</td></tr>') + '</table>' +
        '<table><tr><th>N°</th><th>Date</th><th>Technicien</th><th>Commentaire du magasinier</th><th>Note</th><th>Enregistré par</th><th>Prochain</th><th>État</th></tr>' +
        (pass.map(function (p) { return '<tr><td>' + esc_(p.id) + '</td><td>' + dateIso_(p.date) + '</td><td>' + esc_(p.technicien) + '</td><td>' + esc_(p.note || '—') + '</td><td>' + p.notePresta.n + '/' + p.notePresta.t +
          '</td><td>' + esc_(p.nom) + '</td><td>' + dateIso_(p.prochain) + '</td><td>' + (p.supprime_le ? '<b style="color:#c0392b">Supprimé le ' + dateCourte_(p.supprime_le) + ' par ' + esc_(p.supprime_par) + ' : ' + esc_(p.motif_suppr) + '</b>' : 'Verrouillé') + '</td></tr>'; }).join('') ||
          '<tr><td colspan="8">Aucun passage enregistré.</td></tr>') + '</table>';
    }).join('') +
    '<h2>Journal d’audit</h2><table><tr><th>Quand</th><th>Qui</th><th>Action</th><th>Motif</th></tr>' +
    (lire_('HaccpAudit').filter(function (x) { return !type || String(x.objet).indexOf(type) >= 0; }).reverse().slice(0, 100).map(function (x) {
      return '<tr><td>' + dateFr_(x.date) + '</td><td>' + esc_(x.par) + '</td><td>' + esc_(x.action + ' ' + x.objet + ' ' + x.objet_id) + '</td><td>' + esc_(x.motif || '—') + '</td></tr>'; }).join('') ||
      '<tr><td colspan="4">Rien à signaler.</td></tr>') + '</table>' +
    '<p style="font-size:8pt;color:#555">Un passage ou un contrat enregistré est verrouillé : il ne peut pas être modifié. Seule l’administration peut le supprimer ; la suppression reste visible ici avec son motif.</p></body></html>';
  return Utilities.newBlob(html, 'text/html', 'registre.html').getAs('application/pdf').setName('FOR-LOG-14_Registre-prestataires_' + Utilities.formatDate(hNow_(), TZ, 'yyyy-MM-dd') + (essai ? '_ESSAI' : '') + '.pdf');
}

/* ===================== Compteur d'inventaire du mois (affichage seul) ===================== */

/** Les zones de chaque emplacement ; une zone terminée dans le mois (inventaire non annulé) compte. */
function compteurInventaire_(mois) {
  mois = mois || moisCourant_();
  var invs = {}; lire_('Inventaires').forEach(function (i) { invs[i.id] = i; });
  var faites = {};
  lire_('Parts').forEach(function (p) {
    var i = invs[p.inventaire_id];
    if (p.statut !== 'terminee' || !p.fin || !i || i.statut === 'annule' || essaiSs3_(i) || moisDe_(p.fin) !== mois) return;
    var k = i.emplacement + '|' + p.zone; if (!faites[k] || faites[k].date < p.fin) faites[k] = { nom: p.nom, date: p.fin, ouvert: i.statut !== 'termine' };
  });
  var zones = [];
  EMPLACEMENTS.forEach(function (z) { zonesDe_(z).forEach(function (zone) { var f = faites[z.code + '|' + zone]; zones.push({ code: z.code, zone: zone, fait: !!f, nom: f ? f.nom : '', date: f ? f.date : '', ouvert: !!f && f.ouvert }); }); });
  var n = zones.filter(function (x) { return x.fait; }).length;
  return { mois: mois, libelle: moisFr_(mois), faites: n, total: zones.length, zones: zones, limite: INVENTAIRE_LIMITE,
    joursRestants: moisDe_(hNow_()) === mois ? Math.max(0, joursDuMois_(mois) - jourDuMois_(hNow_())) : 0 };
}

/* ===================== Score d'équipe HACCP, prime (admin), indicateurs ===================== */

/** Anomalies évaluées dans le mois : corrigées (date de correction) ou échéance de 7 jours dépassée sans correction. */
function anomaliesEvaluees_(mois, now) {
  return lire_('HaccpAnomalies').map(function (a) {
    a.eff = statutAno_(a);
    var ech = echeanceAno_(a);
    if (a.corrige_le && corrigeeATemps_(a)) a.evalMois = moisDe_(a.corrige_le), a.issue = 'temps';
    else if (ech <= now.toISOString() || a.corrige_le) a.evalMois = moisDe_(ech), a.issue = 'retard';
    else a.evalMois = null, a.issue = 'en_cours';
    return a;
  }).filter(function (a) { return a.evalMois === mois || (a.issue === 'en_cours' && a.mois === mois); });
}

/** Points HACCP du mois : barème de l'admin à partir de janvier 2027, ancien calcul avant. */
function pointsHaccp_(mois, n) {
  if (!regle2027_(mois)) return { photo: 50 / n, anoE: 5, anoQ: 2, eco: 5, retard: 5 };
  var b = bareme_(); return { photo: b.photo, anoE: b.ano, anoQ: b.ano, eco: b.eco, retard: b.retard };
}
/** Calcul d'un mois (aucune validation : tout compte dès l'enregistrement). */
function scoreMois_(mois) {
  var now = hNow_(), iso = pointsIso_(), pp = photosDuMois_(mois, now), mags = {};
  lire_('Magasiniers').forEach(function (x) { mags[x.id] = x; });
  var part = {}, ajout = function (id, nom, k, v) {
    if (mags[id] && mags[id].role === 'qualite') return;
    var p = part[id] = part[id] || { id: id, nom: nom, photos: 0, anoEquipe: 0, anoQualite: 0, eco: 0, points: 0 };
    p[k] += 1; p.points += v;
  };
  var P = pointsHaccp_(mois, iso.length), ppp = P.photo, prises = 0;
  iso.forEach(function (p) {
    var e = pp[p[0]]; if (!e || e.derniere.eff !== 'v') return;
    prises++; ajout(e.derniere.magasinier_id, e.derniere.nom, 'photos', ppp);
  });
  var socle = P.photo * prises;
  var anos = anomaliesEvaluees_(mois, now), bonusE = 0, bonusQ = 0, retards = 0, aTemps = 0, evaluees = 0;
  anos.forEach(function (a) {
    if (a.issue === 'en_cours') return;
    evaluees++;
    if (a.issue === 'retard') { retards++; return; }
    aTemps++;
    if (a.source === 'equipe') { bonusE++; ajout(a.corrige_id, a.corrige_nom, 'anoEquipe', P.anoE); }
    else { bonusQ++; ajout(a.corrige_id, a.corrige_nom, 'anoQualite', P.anoQ); }
  });
  var ecos = lire_('HaccpEconomies').filter(function (e) { return e.mois === mois && statutEco_(e) === 'v'; });
  ecos.forEach(function (e) { ajout(e.magasinier_id, e.nom, 'eco', P.eco); });
  var malus = lire_('HaccpMalus').filter(function (x) { return x.mois === mois; }), malusPts = 0, total = false;
  malus.forEach(function (x) { if (x.valeur === 'tout') total = true; else malusPts += Number(x.valeur || 0); });
  var brut = socle + P.anoE * bonusE + P.anoQ * bonusQ + P.eco * ecos.length - P.retard * retards - malusPts;
  var score = total ? 0 : Math.max(0, Math.min(100, Math.round(brut)));
  var prime = Math.ceil(score * HACCP_PRIME_MAX / 100 - 1e-9);
  var parts = Object.keys(part).map(function (k) { return part[k]; }), somme = parts.reduce(function (s, p) { return s + p.points; }, 0) || 1;
  parts.forEach(function (p) { p.points = Math.round(p.points * 10) / 10; p.part = Math.round(p.points / somme * 100); });
  parts.sort(function (a, b) { return b.points - a.points; });
  var nQ = lire_('HaccpAnomalies').filter(function (a) { return a.mois === mois && a.source === 'qualite'; }).length;
  var nuis = passagesActifs_('nuisibles').filter(function (n) { return moisDe_(n.date) === mois; });
  var presta = kpiPresta_(mois), cib = ciblesH_(), sansQ = Math.max(0, prises - nQ);
  return {
    mois: mois, libelle: moisFr_(mois), score: score, prime: prime, malusTotal: total,
    blocs: { pts: P, socle: Math.round(socle * 10) / 10, photosValidees: prises, pointsIso: iso.length, anoEquipe: bonusE, anoQualite: bonusQ, economies: ecos.length,
      montantEco: ecos.reduce(function (s, e) { return s + Number(e.montant || 0); }, 0), retards: retards, malus: malus.length, malusPts: malusPts },
    parts: parts,
    kpi: {
      bph: { v: Math.round(prises / iso.length * 100), calc: prises + ' photos prises / ' + iso.length + ' (hors showroom)', cible: cib.bph, finale: HACCP_CIBLES_FINALES.bph },
      hyg: { n: sansQ, v: prises ? Math.round(sansQ / prises * 100) : null, calc: sansQ + ' photos sans anomalie relevée par le contrôle qualité / ' + prises + ' prises (' + nQ + ' relevée(s))', cible: cib.hyg, finale: HACCP_CIBLES_FINALES.hyg },
      nuis: { v: nuis.some(function (n) { return n.constat; }) ? nuis.filter(function (n) { return n.constat === 'oui'; }).length : null, calc: nuis.length ? nuis.length + ' passage(s) du prestataire, nuisibles constatés : ' + nuis.map(function (n) { return n.constat || 'voir sa fiche'; }).join(', ') : 'pas de passage du prestataire ce mois-ci', cible: 0, finale: 0 },
      anos: { v: evaluees ? Math.round(aTemps / evaluees * 100) : null, calc: aTemps + ' corrigées en 7 j ou moins / ' + evaluees + ' évaluées', cible: cib.anos, finale: HACCP_CIBLES_FINALES.anos },
      presta: { v: presta.attendus ? Math.round(presta.ok / presta.attendus * 100) : null, calc: presta.ok + ' passages à l’heure / ' + presta.attendus + ' attendus (12 mois)', cible: cib.presta, finale: HACCP_CIBLES_FINALES.presta }
    }
  };
}
/** Passages à l'heure sur 12 mois : chaque échéance tombée dans la période est tenue si le passage suivant est enregistré au plus tard ce jour-là. */
function kpiPresta_(mois) {
  var fin = finDuMois_(mois) + 'T23:59:59.000Z', now = hNow_().toISOString(); if (now < fin) fin = now;
  var debut = plusJours_(fin, -365), ok = 0, attendus = 0;
  Object.keys(HACCP_PRESTA).forEach(function (t) {
    var l = passagesActifs_(t).filter(function (p) { return p.date <= fin; });
    l.forEach(function (p, i) {
      var ech = echeancePassage_(p); if (ech < debut || ech > fin) return;
      attendus++; var suivant = l[i + 1];
      if (suivant && suivant.date.slice(0, 10) <= ech.slice(0, 10)) ok++;
    });
  });
  return { ok: ok, attendus: attendus };
}
function ciblesH_() {
  var c = {}; try { c = JSON.parse(reglage_('haccp_cibles', '{}')) || {}; } catch (e) { c = {}; }
  var r = {}; Object.keys(HACCP_CIBLES_DEFAUT).forEach(function (k) { r[k] = c[k] === undefined ? HACCP_CIBLES_DEFAUT[k] : Number(c[k]); });
  return r;
}

/* ===================== Journal des actions (auteur identifié) ===================== */

function journalH_(mois) {
  var l = [];
  lire_('HaccpPhotos').filter(function (p) { return p.mois === mois; }).forEach(function (p) { var pt = point_(p.point); l.push({ d: p.date, a: 'Photo ' + pt[1] + ' – ' + pt[2], w: p.nom }); });
  lire_('HaccpAnomalies').filter(function (a) { return a.mois === mois || moisDe_(a.corrige_le || a.date) === mois; }).forEach(function (a) {
    var g = a.genre === 'tache' ? 'Chose à faire ' : 'Anomalie ';
    if (a.mois === mois) l.push({ d: a.date, a: g + a.id + ' ' + (a.genre === 'tache' ? 'demandée' : 'signalée') + ' : ' + a.zone + ', ' + a.note, w: a.signale_nom });
    if (a.corrige_le && moisDe_(a.corrige_le) === mois) l.push({ d: a.corrige_le, a: g + a.id + ' corrigée (photo après)', w: a.corrige_nom });
  });
  lire_('HaccpEconomies').filter(function (e) { return e.mois === mois; }).forEach(function (e) { l.push({ d: e.date, a: 'Économie : ' + e.quoi + ' (' + e.montant + ' TND)', w: e.nom }); });
  lire_('HaccpMalus').filter(function (x) { return x.mois === mois; }).forEach(function (x) { l.push({ d: x.date, a: 'Malus ' + (x.valeur === 'tout' ? 'total' : '−' + x.valeur) + ' : ' + x.zone + ', ' + x.mot, w: x.nom }); });
  lire_('HaccpPassages').filter(function (n) { return moisDe_(n.date) === mois; }).forEach(function (n) {
    var np = notePresta_(n.criteres);
    l.push({ d: n.date, a: 'Passage ' + HACCP_PRESTA[n.type].court.toLowerCase() + ' : technicien ' + (n.technicien || '?') + ', note ' + np.n + '/' + np.t + (n.note ? ', « ' + n.note + ' »' : ''), w: n.nom });
  });
  lire_('HaccpAudit').filter(function (x) { return x.action === 'suppression' && moisDe_(x.date) === mois; }).forEach(function (x) { l.push({ d: x.date, a: 'Suppression ' + x.objet + ' ' + x.objet_id + ' : ' + x.motif, w: x.par }); });
  return l.filter(function (x) { return x.d; }).sort(function (a, b) { return a.d < b.d ? -1 : 1; });
}

/* ===================== Mails, clôture ===================== */

/** Tous les mails de l'appli partent aux seuls destinataires du réglage (depot.ejem@gmail.com et emballages@ejem.tn). */
function mailDepot_(sujet, corps, pj, exp) {
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT);
  if (!dest) return;
  MailApp.sendEmail({ to: dest, subject: (hEssai_() ? '[ESSAI] ' : '') + sujet, name: exp || 'EJEM Stock', attachments: pj || [],
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:720px">' + corps + (hEssai_() ? '<p style="color:#c0392b">Mode ESSAI.</p>' : '') + '</div>' });
}
function mailH_(sujet, corps, photos) {
  var pj = (photos || []).filter(Boolean).map(function (id, i) { try { return DriveApp.getFileById(id).getBlob().setName('photo-' + (i + 1) + '.jpg'); } catch (e) { return null; } }).filter(Boolean);
  mailDepot_('HACCP dépôt – ' + sujet, corps, pj, 'EJEM HACCP');
}

/** Clôture d'un mois : scores d'équipe, journal de bord FOR-LOG-03 (sans prime), mail, journal des rapports. La prime reste dans l'admin. */
function cloturerMois_(mois, par, sansFiche) {   // sansFiche : la fiche de nettoyage (25 photos) se fait dans l'étape d'après
  var s = scoreMois_(mois), sc = null;
  try { sc = scoresEquipe_(mois); } catch (e) { sc = null; }
  var pdf = pdfJournal_(mois, s, sc, par || 'clôture automatique'), pdfId = dossierHaccp_().createFile(pdf).getId();
  var ancien = trouver_('HaccpRapports', 'mois', mois);
  if (ancien && ancien.pdf_id) try { DriveApp.getFileById(ancien.pdf_id).setTrashed(true); } catch (e) { /* déjà supprimé */ }
  var l = { mois: mois, cloture_le: hNow_().toISOString(), mode: hEssai_() ? 'essai' : 'reel', score: s.score, prime: s.prime,
    resume: JSON.stringify({ blocs: s.blocs, kpi: s.kpi, parts: s.parts }), pdf_id: pdfId, scores: sc ? JSON.stringify(sc) : '' };
  if (ancien) majLigne_('HaccpRapports', 'mois', mois, l); else ajouter_('HaccpRapports', l);
  try { if (!sansFiche && mois >= FICHE_DEBUT && photosFiche_(mois).prete) ficheNettoyage_(mois, par || 'clôture automatique'); } catch (e) { /* refaite et figée à la première ouverture */ }
  try { mailJournal_(mois, s, sc, pdf); } catch (e) { /* le PDF reste dans le journal des rapports */ }
  return s;
}

/** Détail du score HACCP en texte (sans prime). */
function detailScoreTexte_(s) {
  var b = s.blocs, P = b.pts, t = [Math.round(b.socle) + ' (photos ' + b.photosValidees + '/' + b.pointsIso + ')'];
  if (b.anoEquipe) t.push('+ ' + nb_(P.anoE * b.anoEquipe) + ' (' + b.anoEquipe + ' anomalie(s) trouvée(s) et corrigée(s) par l\'équipe)');
  if (b.anoQualite) t.push('+ ' + nb_(P.anoQ * b.anoQualite) + ' (' + b.anoQualite + ' anomalie(s) ou chose(s) à faire du contrôle qualité corrigée(s) à temps)');
  if (b.economies) t.push('+ ' + nb_(P.eco * b.economies) + ' (' + b.economies + ' économie(s), ' + b.montantEco + ' TND)');
  if (b.retards) t.push('− ' + nb_(P.retard * b.retards) + ' (' + b.retards + ' anomalie(s) non corrigée(s) après 7 jours)');
  if (b.malusPts) t.push('− ' + b.malusPts + ' (malus)');
  return t.join(' ') + (s.malusTotal ? ' ; malus TOTAL : score à 0' : '') + ' = <b>' + s.score + '/100</b>';
}

/** Une photo Drive en data URL pour le PDF (vide si absente). */
function imgPdfH_(id) { if (!id) return ''; try { return 'data:image/jpeg;base64,' + Utilities.base64Encode(DriveApp.getFileById(id).getBlob().getBytes()); } catch (e) { return ''; } }

/** Partie HACCP du journal de bord : registre photo, anomalies avant/après, économies, malus, calcul du score. */
function htmlHaccpJournal_(mois, s) {
  var now = hNow_(), pp = photosDuMois_(mois, now);
  var box = function (id, h) { var d = imgPdfH_(id); return d ? '<img src="' + d + '" style="width:100%;height:' + h + 'px;object-fit:cover">' : '<div style="height:' + h + 'px;background:#eee;color:#999;text-align:center;line-height:' + h + 'px">pas de photo</div>'; };
  var cartes = pointsIso_().map(function (p, i) {
    var e = pp[p[0]], d = e && e.derniere;
    return '<td style="width:20%;vertical-align:top;padding:3px;border:1px solid #ddd">' + box(d ? d.drive_id : '', 70) +
      '<div style="font-size:7pt;line-height:1.25"><b>' + (i + 1) + '. ' + esc_(p[1] + ' · ' + p[2]) + '</b><br><i>' + esc_(p[3]) + '</i><br>' +
      (d ? dateCourte_(d.date) + ' · ' + esc_(d.nom) + '<br><b style="color:#1f8a4c">✓ Prise</b>' : '<b style="color:#c0392b">Non effectuée</b>') + '</div></td>';
  });
  var lignes = []; for (var i = 0; i < cartes.length; i += 5) lignes.push('<tr>' + cartes.slice(i, i + 5).join('') + '</tr>');
  var anos = lire_('HaccpAnomalies').filter(function (a) { return a.mois === mois || moisDe_(a.corrige_le || '2000-01-01') === mois; });
  var anosHtml = anos.map(function (a) {
    var st = a.corrige_le ? (corrigeeATemps_(a) ? 'Corrigée à temps' : 'Corrigée en retard') : (now.toISOString() > echeanceAno_(a) ? 'NON CORRIGÉE (retard)' : 'En cours (échéance ' + dateCourte_(echeanceAno_(a)) + ')');
    return '<table style="page-break-inside:avoid;margin-bottom:6px"><tr><th colspan="3">' + esc_(a.id) + (a.genre === 'tache' ? ' (chose à faire)' : '') + ' · ' + esc_(a.zone) + ' : ' + esc_(a.note) + '</th></tr><tr>' +
      '<td style="width:24%">' + box(a.avant_id, 90) + '<div style="text-align:center;font-size:7pt">Avant</div></td><td style="width:24%">' + box(a.apres_id, 90) + '<div style="text-align:center;font-size:7pt">Après</div></td>' +
      '<td style="font-size:8.5pt">' + (a.genre === 'tache' ? 'Demandée' : 'Signalée') + ' par ' + esc_(a.signale_nom) + (a.source === 'qualite' ? ' (contrôle qualité)' : '') + ' le ' + dateCourte_(a.date) +
      '<br>Corrigée par ' + esc_(a.corrige_nom || '—') + (a.corrige_le ? ' le ' + dateCourte_(a.corrige_le) : '') + '<br>Statut : <b>' + st + '</b></td></tr></table>';
  }).join('') || '<p>Aucune anomalie ce mois-ci.</p>';
  var ecos = lire_('HaccpEconomies').filter(function (e) { return e.mois === mois; }), malus = lire_('HaccpMalus').filter(function (x) { return x.mois === mois; }), b = s.blocs;
  return '<p>' + b.photosValidees + ' photos prises sur ' + b.pointsIso + ' (showroom hors périmètre ISO). Aucune validation : une photo prise compte.</p><table>' + lignes.join('') + '</table>' +
    '<h3>Anomalies et choses à faire, avant / après (registre FOR-MAN-01)</h3>' + anosHtml +
    (ecos.length ? '<h3>Économies documentées</h3><table><tr><th>Date</th><th>Ce qui a été fait</th><th>TND</th><th>Par</th></tr>' + ecos.map(function (e) { return '<tr><td>' + dateCourte_(e.date) + '</td><td>' + esc_(e.quoi) + '</td><td>' + e.montant + '</td><td>' + esc_(e.nom) + '</td></tr>'; }).join('') + '</table>' : '') +
    (malus.length ? '<h3>Malus du contrôle qualité</h3><table><tr><th>Date</th><th>Zone</th><th>Raison</th><th>Gravité</th></tr>' + malus.map(function (x) { return '<tr><td>' + dateCourte_(x.date) + '</td><td>' + esc_(x.zone) + '</td><td>' + esc_(x.mot) + '</td><td>' + (x.valeur === 'tout' ? 'Totalité' : '−' + x.valeur) + '</td></tr>'; }).join('') + '</table>' : '') +
    '<p style="font-size:9pt">Calcul du score d’équipe HACCP : ' + detailScoreTexte_(s) + '.</p>';
}

/** Partie prestataires du journal de bord : contrats, passages du mois avec la fiche photographiée. */
function htmlPrestaJournal_(mois) {
  var pres = etatPrestataires_(), passMois = passagesActifs_().filter(function (n) { return moisDe_(n.date) === mois; });
  var ph = function (id, cap) { var d = imgPdfH_(id); return d ? '<div style="display:inline-block;width:31%;margin:0 1% 6px 0;vertical-align:top;font-size:7.5pt;page-break-inside:avoid"><img src="' + d + '" style="width:100%;height:190px;object-fit:contain;border:1px solid #999"><br>' + esc_(cap) + '</div>' : ''; };
  return '<table><tr><th>Objet</th><th>Prestataire</th><th>Contrat</th><th>Dernier passage</th><th>Note</th><th>Prochain passage</th></tr>' +
    ['nuisibles', 'extincteurs'].map(function (t) { var e = pres[t], c = e.contrat;
      return '<tr><td>' + esc_(e.court) + '</td><td>' + esc_(c ? c.prestataire : '—') + '</td><td>' + esc_(texteContrat_(c)) + '</td><td>' + (e.dernier ? dateIso_(e.dernier) + ' · ' + esc_(e.technicien) : '<b style="color:#c0392b">aucun</b>') +
        '</td><td>' + (e.note ? e.note.n + ' / ' + e.note.t : '—') + '</td><td>' + (e.echeance ? dateIso_(e.echeance) + (e.retard ? ' <b style="color:#c0392b">EN RETARD</b>' : '') : '—') + '</td></tr>'; }).join('') + '</table>' +
    (passMois.map(function (n) { var np = notePresta_(n.criteres);
      return '<p><b>Passage ' + esc_(HACCP_PRESTA[n.type].court.toLowerCase()) + ' du ' + dateIso_(n.date) + '</b> · technicien ' + esc_(n.technicien || '?') + ' · enregistré par ' + esc_(n.nom) + ' · note ' + np.n + '/' + np.t + (n.note ? ' · « ' + esc_(n.note) + ' »' : '') + '</p>' +
        pagesPassage_(n).map(function (id, i) { return ph(id, 'Fiche du prestataire · page ' + (i + 1)); }).join('') + listeIds_(n.photos).map(function (id, i) { return ph(id, 'Ajout du magasinier ' + (i + 1)); }).join(''); }).join('') || '<p>Aucun passage ce mois-ci.</p>');
}

/* ===================== Déclencheur quotidien ===================== */

/** À exécuter une fois depuis l'éditeur : contrôle tous les jours vers 7 h (heure de Tunis). */
function activerHaccp() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction && t.getHandlerFunction() === 'haccpQuotidien') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('haccpQuotidien').timeBased().atHour(7).everyDays(1).inTimezone(TZ).create();
  Logger.log('Contrôle HACCP activé : tous les jours vers 7 h.');
}

/**
 * Tous les jours vers 7 h : le 1er, clôture du mois précédent (journal de bord) ; rappel de la campagne photo 7 jours avant sa limite (le 18) ;
 * passage prestataire en retard (un mail par échéance). Rien d'autre (liste fermée des mails).
 * En plus, notifications (Push.gs) : HACCP au contrôle qualité, zones d'inventaire à compter le 18 et le 24.
 */
function haccpQuotidien(maintenant) {
  var date = maintenant instanceof Date || typeof maintenant === 'string';   // tests ; le déclencheur passe un objet « événement »
  if (date) HACCP_HORLOGE = new Date(maintenant).toISOString();
  var now = hNow_(), jour = jourDuMois_(now), prec = moisPrecedent_(moisDe_(now)), l = etapesMatin_(now);
  var cloture = function (fait) { if (!trouver_('HaccpRapports', 'mois', prec)) { cloturerMois_(prec, 'clôture automatique', !date); fait.push('journal'); } };
  if (date) { var fait = []; if (jour === 1) cloture(fait); l.forEach(function (e) { try { e[1](fait); } catch (x) { Logger.log(e[0] + ' : ' + x); } }); return fait; }
  // Le plus long à la fin, chacun dans son étape. Pas réussi le 1er : réessayé jusqu'au 5.
  if (jour <= 5) l.push(['cloture', cloture], ['fiche-nettoyage', function () {
    var r = trouver_('HaccpRapports', 'mois', prec);
    if (r && !r.nettoyage_id && prec >= FICHE_DEBUT && photosFiche_(prec).prete) ficheNettoyage_(prec, 'clôture automatique');
  }]);
  return matinParEtapes_(now, l);
}
/** Les étapes du matin, dans l'ordre : [nom, fonction(fait)]. Une étape en panne (Odoo injoignable…) n'arrête pas les autres : elle est refaite 9 min plus tard (Fiabilite.gs). */
function etapesMatin_(now) {
  var mois = moisDe_(now), jour = jourDuMois_(now);
  return [
    ['rappel-photos', function (fait) {
      var reste = HACCP_LIMITE - jour, c = campagne_(mois);
      if (reste !== 7 || c.faites >= c.total) return;
      var manque = c.points.filter(function (p) { return p.statut !== 'v'; });
      mailH_('rappel : ' + c.faites + '/' + c.total + ' photos, reste 7 jours', '<p>La campagne photo de <b>' + esc_(c.libelle) + '</b> n\'est pas finie : <b>' + c.faites + ' photos sur ' + c.total +
        '</b>. Il reste 7 jours (fin le ' + c.fin + ').</p><p>Photos à prendre :</p><ul>' + manque.map(function (p) { return '<li>' + esc_(p.groupe + ' – ' + p.libelle) + '</li>'; }).join('') + '</ul>');
      fait.push('rappel');
    }],
    ['prestataires', function (fait) {
      Object.keys(HACCP_PRESTA).forEach(function (t) {
        var e = etatPassages_(t), cle = 'haccp_alerte_' + t, val = e.echeance || 'aucun';
        if (!e.retard || reglage_(cle, '') === val) return;
        mailDepot_('Passage ' + HACCP_PRESTA[t].court.toLowerCase() + ' EN RETARD', '<p>' + (e.dernier ? 'Dernier passage le ' + dateIso_(e.dernier) + ' ; le suivant était attendu le <b>' + dateIso_(e.echeance) + '</b> et n’est pas enregistré.' :
          'Aucun passage n’est encore enregistré dans l’appli.') + '</p><p>Après le passage : accueil › ' + (t === 'nuisibles' ? 'Lutte contre les nuisibles' : 'Contrôle des extincteurs') + ', photo de la fiche du prestataire.</p>', [], 'EJEM Stock');
        setReglage_(cle, val);
        fait.push('retard-' + t);
      });
    }],
    // Équipe (Personnel.gs) : une fiche employé archivée dans Odoo coupe l'accès à l'appli.
    ['personnel', function (fait) { if (comparerPersonnel_().partis.length) fait.push('departs'); }],
    // Notifications (Push.gs) : rappels HACCP au contrôle qualité, zones d'inventaire le 18 et le 24.
    ['notifications', function () { rappelsHaccp_(now); rappelInventaire_(now); }],
    // Réception (v5.4) : fiches sans réception Odoo rattachées s'il n'y a qu'une réception possible.
    ['rattachement', function (fait) { if (rattacherNuit_().length) fait.push('rattachement'); }],
    // Lac : la liste des produits à compter est prête avant l'ouverture du magasin.
    ['lac-liste', function () { lacTourAccueil_(); }],
    // Situation mensuelle du 27 : seulement si elle n'est pas partie la veille au soir (Mensuel.gs).
    ['mensuel', function (fait) { if (jour > MENSUEL_JOUR && mensuelAuto_(now)) fait.push('mensuel'); }],
    // Lac : rappels et bilans des dates d'inventaire, par mail à contact@ (Lac.gs).
    ['lac-dates', function (fait) { if (lacDatesMail_(now).length) fait.push('lac-dates'); }],
    // Entretien : les connexions expirées sortent de l'onglet « Sessions », lu à chaque appel ; le journal technique garde 1 000 lignes.
    ['entretien', function () { purgerSessions_(); purgerJournal_(); }],
    // EJEM Qualité : date annoncée au client des nouveaux BL (Qualite.gs), aussi notée le soir par bilanSecours.
    ['dates-bl', function () { noterDates_(now); }],
    // PDF et mail d'un inventaire restés en attente (Fiabilite.gs).
    ['suites', function () { suitesFaire_(); }],
    // Copie du classeur : toutes les données de l'appli y sont.
    ['copie', function () { copierClasseur_(now); }]
  ];
}

/* ===================== Admin ===================== */

function adminHaccp(cle, mois) {
  admin_(cle);
  mois = /^\d{4}-\d{2}$/.test(mois || '') ? mois : moisCourant_();
  var rap = trouver_('HaccpRapports', 'mois', mois), s = rap ? JSON.parse(rap.resume || '{}') : scoreMois_(mois);
  s.cloture = !!rap; s.mois = mois; s.libelle = moisFr_(mois);
  if (rap) { s.score = Number(rap.score); s.prime = Number(rap.prime); }
  return {
    mois: mois, libelle: moisFr_(mois), essai: hEssai_(), courant: moisCourant_(), score: s, rapport: rap ? { cloture_le: rap.cloture_le, mode: rap.mode, pdf: !!rap.pdf_id } : null,
    campagne: campagne_(mois),
    anomalies: lire_('HaccpAnomalies').map(function (a) { a.eff = statutAno_(a); return anoTel_(a); }).reverse(),
    economies: lire_('HaccpEconomies').filter(function (e) { return e.mois === mois; }).map(function (e) { return { id: e.id, quoi: e.quoi, montant: Number(e.montant), nom: e.nom, date: e.date, statut: statutEco_(e), photo: e.photo_id }; }),
    malus: lire_('HaccpMalus').filter(function (x) { return x.mois === mois; }).map(function (x) { return { zone: x.zone, mot: x.mot, valeur: x.valeur, nom: x.nom, date: x.date, photo: x.photo_id }; }),
    prestataires: etatPrestataires_(), evalPresta: evalPrestataires_(), passages: lire_('HaccpPassages').map(passageVue_).reverse(),
    contrats: lire_('HaccpContrats').map(etatContrat_).reverse(), audit: lire_('HaccpAudit').reverse().slice(0, 200), inventaire: compteurInventaire_(mois),
    rapports: lire_('HaccpRapports').map(function (r) { return { mois: r.mois, libelle: moisFr_(r.mois), cloture_le: r.cloture_le, mode: r.mode, score: Number(r.score), prime: Number(r.prime), pdf: !!r.pdf_id }; })
      .sort(function (a, b) { return a.mois < b.mois ? 1 : -1; }),
    journal: journalH_(mois), cibles: ciblesH_(), qualite: lire_('Magasiniers').filter(function (m) { return m.role === 'qualite' && m.actif !== 'non'; }).map(function (m) { return m.nom; })
  };
}
function adminHaccpImg(cle, id) { admin_(cle); return imageH_(id); }
/** PDF du journal de bord : celui de la clôture s'il existe, sinon un aperçu du mois. */
function adminHaccpPdf(cle, mois, type) {
  admin_(cle);
  if (type === 'nettoyage') return pdfB64_(ficheNettoyage_(String(mois || ''), 'administration'));
  var rap = trouver_('HaccpRapports', 'mois', mois), b;
  if (rap && rap.pdf_id) b = DriveApp.getFileById(rap.pdf_id).getBlob();
  else { var sc = null; try { sc = scoresEquipe_(mois); } catch (e) { sc = null; } b = pdfJournal_(mois, scoreMois_(mois), sc, 'aperçu (mois non clôturé)').setName('FOR-LOG-03_Journal-de-bord_' + mois + '_APERCU.pdf'); }
  return pdfB64_(b);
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
/** L'admin ajoute un passage ; il est enregistré à son nom, verrouillé comme les autres. */
function adminHaccpPassage(cle, x) {
  admin_(cle);
  enregistrerPassage_({ id: 'admin', nom: 'Administration' }, x, true);
  return adminHaccp(cle, x.mois);
}
/** L'admin saisit ou REMPLACE le contrat d'un prestataire (l'ancien reste au registre, marqué remplacé). */
function adminHaccpContrat(cle, x) {
  admin_(cle);
  enregistrerContrat_('Administration', x, true);
  return adminHaccp(cle, x.mois);
}
/** Suppression (passage ou contrat) : l'enregistrement reste dans la feuille, marqué supprimé, avec le motif dans le journal d'audit. */
function adminHaccpSupprimer(cle, objet, id, motif) {
  admin_(cle);
  motif = String(motif || '').trim().slice(0, 200);
  if (!motif) throw new Error('Motif de la suppression obligatoire');
  var onglet = objet === 'contrat' ? 'HaccpContrats' : objet === 'passage' ? 'HaccpPassages' : '';
  if (!onglet) throw new Error('Objet inconnu');
  var r = trouver_(onglet, 'id', id);
  if (!r || r.supprime_le) throw new Error('Enregistrement introuvable ou déjà supprimé');
  majLigne_(onglet, 'id', id, { supprime_le: hNow_().toISOString(), supprime_par: 'Administration', motif_suppr: motif });
  auditH_('suppression', objet + ' ' + r.type, id, 'Administration', motif);
  return adminHaccp(cle);
}
function adminHaccpContratPdf(cle, id) {
  admin_(cle);
  var c = trouver_('HaccpContrats', 'id', id);
  if (!c || !c.pdf_id) throw new Error('Pas de PDF pour ce contrat');
  return pdfB64_(DriveApp.getFileById(c.pdf_id).getBlob());
}
function adminHaccpPassagePdf(cle, id) {
  admin_(cle);
  var p = trouver_('HaccpPassages', 'id', id);
  if (!p) throw new Error('Passage introuvable');
  return pdfB64_(p.pdf_id ? DriveApp.getFileById(p.pdf_id).getBlob() : pdfPassage_(p, 'administration'));
}
function adminHaccpRegistrePdf(cle, type) { admin_(cle); return pdfB64_(pdfRegistrePresta_('administration', HACCP_PRESTA[type] ? type : '')); }
