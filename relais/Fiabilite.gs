/**
 * EJEM Stock – fiabilité : envois sans doublon, journal des erreurs et des lenteurs, mail si c'est grave, pointage BL gardé,
 * copie du classeur chaque jour. Rien ici n'écrit dans Odoo.
 */

/* ===================== Envois sans doublon ===================== */

/** Envois qui créent quelque chose : ce qui les identifie, même envoyés deux fois ou par deux téléphones ('' = le numéro donné par le téléphone). */
var ENVOIS = { terminer: 'inventaire_id', bl_terminer: 'bl_id', rec_terminer: 'rec_id', aq_envoyer: 'aq_id', finir_zone: '', ss3_finir: '', ss3_envoyer: '', lac_finir: '', lac_envoyer: '',
  lac_tour_compter: '', lac_introuvable: '', haccp_signaler: '', haccp_corriger: '', haccp_economie: '', haccp_malus: '', haccp_passage: '', haccp_contrat: '' };
var ENVOI_S = 390, ENVOI_REPONSE_S = 3600;   // Google coupe un appel à 6 min : après, la réservation ne vaut plus rien

/**
 * Le téléphone qui n'a pas reçu la réponse (réseau coupé, trop long) renvoie le même envoi avec le même numéro :
 * pendant le travail on lui dit d'attendre, après on lui redonne la réponse, sans rien refaire.
 */
function unSeulEnvoi_(m, a, q, faire) {
  if (!(a in ENVOIS)) return faire();
  var id = /^[\w-]{8,60}$/.test(String(q.envoi_id || '')) ? m.id + '_' + q.envoi_id : '', quoi = ENVOIS[a] && q[ENVOIS[a]] ? a + '_' + String(q[ENVOIS[a]]).slice(0, 80) : id;
  if (!quoi) return faire();
  var c = CacheService.getScriptCache(), v = verrou_();
  try {
    var deja = id && c.get('reponse_' + id);
    if (deja) return JSON.parse(deja);
    if (c.get('envoi_' + quoi)) throw new Error('Envoi déjà en cours : attends une minute');
    c.put('envoi_' + quoi, '1', ENVOI_S);
  } finally { v.releaseLock(); }
  try {
    var r = faire();
    if (id) try { c.put('reponse_' + id, JSON.stringify(r), ENVOI_REPONSE_S); } catch (e) { /* trop gros : le deuxième envoi répondra « déjà terminé » */ }
    return r;
  } finally { c.remove('envoi_' + quoi); }
}

/* ===================== PDF et mail après la réponse ===================== */

/*
 * Fin d'un inventaire : le téléphone n'attend que l'essentiel (le comptage et Odoo). Le PDF et le mail sont notés dans l'onglet « Suites »,
 * puis faits par un déclencheur une minute plus tard. Un échec est refait (10 min, puis 1 h après), et le travail du matin reprend ce qui resterait.
 * Impossible à noter : fait tout de suite, comme avant.
 */
ONGLETS.Suites = ['id', 'genre', 'cle', 'le', 'pris', 'essais', 'pdf_id', 'donnees'];
LIGNES_SUPPRIMEES.push('Suites');
var SUITES = { inventaire: { onglet: 'Inventaires', faire: function (id, d, p) { suiteInventaire_(id, d, p); } }, lac: { onglet: 'LacComptages', faire: function (id, d, p) { suiteLac_(id, d, p); } } };
var SUITE_ATTENTES_MIN = [10, 60], SUITE_PRISE_S = 390;   // 3 essais ; Google coupe un travail à 6 min : après, la réservation ne vaut plus rien

function apresReponse_(genre, cle, d) {
  var x = { id: Utilities.getUuid(), genre: genre, cle: cle, le: new Date().toISOString(), pris: '', essais: 0, pdf_id: '' }, note = false;
  try {
    x.donnees = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(d), 'application/json')).getBytes());
    if (x.donnees.length <= LAC_CELLULE_MAX) { ajouter_('Suites', x); note = true; suiteProgrammer_(0); return; }
  } catch (e) {
    Logger.log('Suite : ' + e);
    if (note && !suitePrendre_(x.id)) return;   // déjà en route
  }
  x.essais = SUITE_ATTENTES_MIN.length + 1;
  suiteFaire_(x, d);
}
function suiteLire_(x) { return JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(x.donnees), 'application/x-gzip')).getDataAsString()); }
/** Données gardées d'un PDF pas encore fait, ou null. */
function suiteDe_(genre, cle) { var x = lire_('Suites').filter(function (l) { return l.genre === genre && l.cle === String(cle); }).pop(); return x ? suiteLire_(x) : null; }
/** Google refuse parfois d'effacer un déclencheur (vu le 01/01/2027) : un de trop ne trouve rien à faire, et le prochain passage l'efface. */
function suiteEffacer_() { try { supprimerDeclencheurs_(['suitesEnvois']); } catch (e) { Logger.log('Déclencheur : ' + e); } }
function suiteProgrammer_(min) {
  suiteEffacer_();
  ScriptApp.newTrigger('suitesEnvois').timeBased().at(new Date(Date.now() + (min ? min * 60000 : 1000))).create();
}
/** Réserve une ligne : deux travaux en même temps n'envoient pas deux fois le même mail. */
function suitePrendre_(id) {
  var v = verrou_();
  try {
    var x = trouver_('Suites', 'id', id);
    if (!x || (x.pris && Date.now() - Number(x.pris) < SUITE_PRISE_S * 1000)) return null;
    x.essais = Number(x.essais || 0) + 1;
    majLigne_('Suites', 'id', id, { pris: String(Date.now()), essais: x.essais });
    return x;
  } finally { v.releaseLock(); }
}
/** Le PDF n'est enregistré qu'une fois, même si le mail est refait. Renvoie vrai si c'est fini (réussi, ou abandonné et noté). */
function suiteFaire_(x, d) {
  var g = SUITES[x.genre], t0 = Date.now();
  try {
    if (!trouver_(g.onglet, 'id', x.cle)) { supprimerLigne_('Suites', 'id', x.id); return true; }
    g.faire(x.cle, d || suiteLire_(x), function (creer) {
      if (x.pdf_id) return DriveApp.getFileById(x.pdf_id).getBlob();
      var pdf = creer();
      x.pdf_id = enregistrerPdf_(pdf);
      majLigne_(g.onglet, 'id', x.cle, { pdf_id: x.pdf_id });
      majLigne_('Suites', 'id', x.id, { pdf_id: x.pdf_id });
      return pdf;
    });
  } catch (e) {
    var t = String(e.message || e), fin = Number(x.essais) > SUITE_ATTENTES_MIN.length;
    journal_('pdf et mail', Date.now() - t0, 'erreur', t, '', fin);
    if (!fin) { majLigne_('Suites', 'id', x.id, { pris: '' }); return false; }
    var l = trouver_(g.onglet, 'id', x.cle) || {};
    majLigne_(g.onglet, 'id', x.cle, { erreur: ((l.erreur ? l.erreur + ' ; ' : '') + (x.pdf_id ? 'mail non envoyé : ' : 'PDF et mail non envoyés : ') + t).slice(0, 2000) });
  }
  supprimerLigne_('Suites', 'id', x.id);
  return true;
}
function suitesFaire_() {
  var t0 = Date.now(), attente = 0;
  lire_('Suites').forEach(function (l) {
    if (Date.now() - t0 > MATIN_S * 1000) { attente = attente || 1; return; }
    var x = suitePrendre_(l.id);
    if (x && !suiteFaire_(x)) attente = Math.max(attente, SUITE_ATTENTES_MIN[x.essais - 1]);
  });
  if (attente) suiteProgrammer_(attente);
}
/** Déclencheur : effacé d'abord, pour que l'envoi noté pendant ce travail garde le sien. */
function suitesEnvois() { return tache_('pdf et mail', function () { suiteEffacer_(); suitesFaire_(); }); }

/* ===================== Journal technique ===================== */

ONGLETS.Journal = ['date', 'action', 'duree', 'type', 'erreur', 'qui'];
var JOURNAL_LENT_S = 15, JOURNAL_TACHE_S = 120, JOURNAL_MAX = 1000, JOURNAL_MAIL = 'emballages@ejem.tn';
var JOURNAL_TYPES = { erreur: 'Erreur', odoo: 'Envoi Odoo en échec', lent: 'Lent', attente: 'Sans réponse' };

/** Panne technique (programme, Google, Odoo) ou simple message pour la personne (« zone déjà prise », code PIN faux…) ? */
function technique_(e) {
  var t = String(e && e.message || e);
  return !!(e && e.name && e.name !== 'Error') || !!(e && e.passager) || /^Odoo|^Connexion Odoo refusée|^Serveur occupé|^Propriétés ODOO|^Clé API Odoo absente|^Exception/.test(t);
}

/** Une ligne dans l'onglet « Journal », et un mail si c'est grave. Ne fait jamais échouer l'action. */
function journal_(action, ms, type, erreur, qui, grave) {
  var s = Math.round(ms / 100) / 10, texte = String(erreur || '').replace(/\s+/g, ' ').slice(0, 300);
  try { ajouter_('Journal', { date: new Date().toISOString(), action: action, duree: s, type: type, erreur: texte, qui: qui || '' }); } catch (e) { Logger.log('Journal : ' + e); }
  if (!grave) return;
  try {
    // Un mail par heure et par action au plus : une panne d'Odoo toucherait tout le monde à la fois.
    var c = CacheService.getScriptCache(), k = 'journal_mail_' + action;
    if (c.get(k)) return;
    c.put(k, '1', 3600);
    MailApp.sendEmail({ to: reglage_('journal_mail', JOURNAL_MAIL), name: 'EJEM Stock',
      subject: 'EJEM Stock : problème technique (' + action + ')',
      htmlBody: '<p><b>' + esc_(JOURNAL_TYPES[type] || type) + '</b> pendant « ' + esc_(action) + ' »' + (qui ? ', ' + esc_(qui) : '') + ', le ' + dateFr_(new Date().toISOString()) + ' (' + String(s).replace('.', ',') + ' s).</p>' +
        (texte ? '<p>' + esc_(texte) + '</p>' : '') +
        (type === 'odoo' ? '<p><b>À faire :</b> page admin d\'EJEM Stock, bouton « Renvoyer » sur la ligne de l\'inventaire. Le comptage est gardé.</p>' : type === 'attente' ? '<p>Le téléphone n\'a pas eu de réponse. L\'envoi a pu réussir quand même : vérifier dans la page admin.</p>' : '') +
        '<p style="color:#777">Un seul mail par heure pour la même action. Tout le détail : page admin, Réglages, « Journal technique ».</p>' });
  } catch (e) { Logger.log('Mail du journal : ' + e); }
}

/** Fin d'un appel du téléphone ou de l'admin : rien à noter s'il a marché en moins de 15 s. */
function noterAppel_(q, m, r, err, ms) {
  try {
    var a = String(q.action || '').slice(0, 40), nom = a === 'admin' ? 'admin ' + String(q.fn || '').slice(0, 40) : a, qui = m ? m.nom : '';
    if (m) incidents_(q.incidents, qui, err ? '' : a);
    if (err) { if (technique_(err)) journal_(nom, ms, 'erreur', err.message || err, qui, a in ENVOIS); return; }
    var i = r.inventaire || {}, odoo = !r.deja && a in ENVOIS && (r.odoo === 'erreur' || i.odoo === 'erreur' || /alerte Odoo non créée/.test(r.erreur || ''));
    if (odoo) journal_(nom, ms, 'odoo', r.erreur || i.erreur || (i.emplacement || ''), qui, true);
    else if (/^erreur/.test(String(r.odoo || ''))) journal_(nom, ms, 'erreur', r.odoo, qui, false);   // fiche de réception : rattachée la nuit suivante
    else if (ms > JOURNAL_LENT_S * 1000) journal_(nom, ms, 'lent', '', qui, false);
  } catch (e) { Logger.log('Journal : ' + e); }
}
/** Ce que le téléphone a vu et pas le serveur : appels restés sans réponse (Google les a peut-être coupés). */
function incidents_(l, qui, reussi) {
  (Array.isArray(l) ? l : []).slice(0, 5).forEach(function (x) {
    var a = String((x && x.a) || '').replace(/[^\w]/g, '').slice(0, 40), s = Number(x && x.s);
    if (a && s >= 0 && s < 1000) journal_(a, s * 1000, 'attente', String(x.t || '').slice(0, 60), qui, a in ENVOIS && a !== reussi);   // le même envoi vient de réussir : pas de mail
  });
}
/** Travaux automatiques (bilan, matin) : une panne ou une durée anormale est notée, et la panne envoyée par mail. */
function tache_(nom, faire) {
  var t0 = Date.now();
  try { var r = faire(); } catch (e) { journal_(nom, Date.now() - t0, 'erreur', e.message || e, 'automatique', true); throw e; }
  if (Date.now() - t0 > JOURNAL_TACHE_S * 1000) journal_(nom, Date.now() - t0, 'lent', '', 'automatique', false);
  return r;
}
/** Garde les 1 000 dernières lignes. */
function purgerJournal_() {
  var f = feuille_('Journal'), v = verrou_();
  try { var trop = f.getLastRow() - 1 - JOURNAL_MAX; if (trop > 0) f.deleteRows(2, trop); } finally { ecrit_('Journal'); v.releaseLock(); }
}
function adminJournal(cle) {
  admin_(cle);
  var l = lire_('Journal').reverse(), lim = new Date(Date.now() - 7 * 86400000).toISOString(), n = {};
  l.forEach(function (x) { if (x.date >= lim) n[x.type] = (n[x.type] || 0) + 1; });
  return { semaine: n, types: JOURNAL_TYPES, lignes: l.slice(0, 100), copie: PropertiesService.getScriptProperties().getProperty('COPIE_LE') || '' };
}

/* ===================== Renvoyer un inventaire du dépôt ou du SS3 vers Odoo ===================== */

/**
 * L'envoi vers Odoo avait échoué : le comptage gardé repart dans la colonne « Compté » (jamais « Appliquer »).
 * Le stock a pu bouger depuis. Au SS3 les mouvements sont ajoutés au comptage ; ailleurs, un article qui a bougé n'est pas envoyé : il est à recompter.
 */
function adminRenvoyer(cle, id) {
  admin_(cle);
  return unSeulEnvoi_({ id: 'admin' }, 'terminer', { inventaire_id: id }, function () {
    var inv = trouver_('Inventaires', 'id', id);
    if (!inv || inv.statut !== 'termine' || inv.mode !== 'reel' || inv.odoo !== 'erreur') throw new Error('Rien à renvoyer pour cet inventaire');
    var zs = function (x) { return JSON.parse(x.zones || '[]'); };
    var apres = lire_('Inventaires').filter(function (x) { return x.emplacement_id === inv.emplacement_id && x.statut === 'termine' && x.mode === 'reel' && x.odoo !== 'erreur' && x.fin > inv.fin && (x.type !== 'zone' || zs(x).some(function (z) { return zs(inv).indexOf(z) >= 0; })); })[0];
    if (apres) throw new Error('Un inventaire plus récent est déjà parti dans Odoo : ne pas renvoyer celui-ci');
    var loc = Number(inv.emplacement_id), r = calculRecap_(inv), envoi = r.envoi, bouge = {};
    if (!enUnites_(emplacement_(loc))) {
      articlesBouges_(lu_(odooLot_([demMouvements_(loc, inv.debut)])[0])).forEach(function (p) { bouge[p] = true; });
      envoi = envoi.filter(function (e) { return !bouge[e.pid]; });
    }
    var refs = {}; r.envoi.forEach(function (e) { if (bouge[e.pid]) refs[((r.produits || {})[e.pid] || {}).ref || e.pid] = true; });
    ecrireComptes_(loc, envoi);   // échec : l'inventaire reste « Échec », le message part à l'écran
    var notes = [], ctl;
    try { ctl = controleEnvoi_(loc, envoi, r.produits); } catch (e) { ctl = ['contrôle impossible : ' + (e.message || e)]; }
    if (ctl.length) { notes.push(ctl.length + ' anomalie(s) au contrôle Odoo'); try { mailAnomalieEnvoi_(inv, ctl); } catch (e) { /* la ligne de l'admin la montre aussi */ } }
    refs = Object.keys(refs);
    if (refs.length) notes.push('Pas envoyé, à recompter (stock bougé depuis le début du comptage) : ' + refs.join(', '));
    majLigne_('Inventaires', 'id', id, { odoo: notes.length ? 'anomalie' : 'envoye', erreur: notes.join(' ; ').slice(0, 2000) });
    return adminDonnees(cle);
  });
}

/* ===================== Pointage BL en cours ===================== */

var BL_GARDE_S = 21600;   // 6 h, dans la mémoire de Google : le classeur ne grossit pas
function blSauver_(m, q) {
  var id = parseInt(q.bl_id, 10);
  if (!(id > 0)) throw new Error('BL inconnu');
  CacheService.getScriptCache().put('bl_cours_' + id, JSON.stringify({ par_id: m.id, par: m.nom, le: new Date().toISOString(), debut: String(q.debut || '').slice(0, 30), pointes: pointesPropres_(q.pointes) }), BL_GARDE_S);
  return {};
}
/** Ouverture d'un BL : avec le pointage déjà commencé, pour un téléphone qui ne l'a pas (cassé, vidé, changé). */
function blOuvrirTel_(m, q) {
  var r = blOuvrir_(m, q), x = null;
  try { x = JSON.parse(CacheService.getScriptCache().get('bl_cours_' + r.bl.id) || 'null'); } catch (e) { x = null; }
  if (x && Object.keys(x.pointes).some(function (k) { return x.pointes[k].u > 0; })) r.brouillon = { par: x.par, moi: x.par_id === m.id, le: x.le, debut: x.debut, pointes: x.pointes };
  return r;
}
function blOublier_(id) { try { CacheService.getScriptCache().remove('bl_cours_' + id); } catch (e) { /* effacé tout seul après 6 h */ } }

/* ===================== Copie du classeur ===================== */

var COPIE_JOURS = 14, COPIE_MOIS = 12, COPIE_NOM = 'EJEM Inventaire – copie ';
/** Une copie par jour, gardée 14 jours ; celle du 1er du mois, 12 mois. Renvoie vrai si la copie vient d'être faite. */
function copierClasseur_(now) {
  var p = PropertiesService.getScriptProperties(), jour = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  if (p.getProperty('COPIE_LE') === jour) return false;
  var d = p.getProperty('COPIE_DOSSIER');
  if (!d) { d = DriveApp.createFolder('EJEM Inventaire – copies').getId(); p.setProperty('COPIE_DOSSIER', d); }
  d = DriveApp.getFolderById(d);
  DriveApp.getFileById(p.getProperty('SHEET_ID')).makeCopy(COPIE_NOM + jour, d);
  p.setProperty('COPIE_LE', jour);
  var vieux = function (j) { return new Date(now.getTime() - j * 86400000).toISOString().slice(0, 10); }, l = d.getFiles();
  while (l.hasNext()) {
    var f = l.next(), n = String(f.getName()), x = n.indexOf(COPIE_NOM) === 0 ? n.slice(COPIE_NOM.length) : '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(x) && x < vieux(/-01$/.test(x) ? COPIE_MOIS * 31 : COPIE_JOURS)) f.setTrashed(true);
  }
  return true;
}

/* ===================== Travail du matin, par étapes ===================== */

/*
 * Google coupe un travail à 6 min, sans rien dire. Les étapes faites sont notées : après 2 min 30, la suite part dans un nouveau travail,
 * qui a de nouveau 6 min. Cette suite est programmée AVANT de commencer : si Google coupe, elle part quand même. Deux essais par étape.
 */
var MATIN_S = 150, MATIN_SUITE_MIN = 9, MATIN_ESSAIS = 2;
function matinParEtapes_(now, etapes) {
  var p = PropertiesService.getScriptProperties(), jour = Utilities.formatDate(now, TZ, 'yyyy-MM-dd'), t0 = Date.now(), fait = [];
  var s = null; try { s = JSON.parse(p.getProperty('MATIN') || 'null'); } catch (e) { s = null; }
  if (!s || s.jour !== jour) s = { jour: jour, faites: [], essais: {} };
  var garder = function () { p.setProperty('MATIN', JSON.stringify(s)); };
  var reste = function () { return etapes.filter(function (e) { return s.faites.indexOf(e[0]) < 0; }); };
  if (!reste().length) { matinSuite_(0); return fait; }
  matinSuite_(MATIN_SUITE_MIN);
  for (var l = reste(), i = 0; i < l.length; i++) {
    var n = l[i][0], t1 = Date.now();
    if (i && t1 - t0 > MATIN_S * 1000) { matinSuite_(1); return fait; }
    s.essais[n] = (s.essais[n] || 0) + 1;
    if (s.essais[n] > MATIN_ESSAIS) { s.faites.push(n); garder(); journal_('matin ' + n, 0, 'erreur', 'Abandonné après ' + MATIN_ESSAIS + ' essais (panne ou plus de 6 minutes)', 'automatique', true); continue; }
    garder();
    try { l[i][1](fait); s.faites.push(n); }
    catch (e) { journal_('matin ' + n, Date.now() - t1, 'erreur', e.message || e, 'automatique', s.essais[n] >= MATIN_ESSAIS); if (s.essais[n] >= MATIN_ESSAIS) s.faites.push(n); }
    garder();
    if (Date.now() - t1 > JOURNAL_TACHE_S * 1000) journal_('matin ' + n, Date.now() - t1, 'lent', '', 'automatique', false);
  }
  matinSuite_(reste().length ? MATIN_SUITE_MIN : 0);
  return fait;
}
/** Programme la suite dans n minutes (0 : plus rien à faire). */
function matinSuite_(n) {
  try {
    supprimerDeclencheurs_(['haccpSuite']);
    if (n) ScriptApp.newTrigger('haccpSuite').timeBased().at(new Date(Date.now() + n * 60000)).create();
  } catch (e) { journal_('matin', 0, 'erreur', 'Suite pas programmée : ' + (e.message || e), 'automatique', false); }
}
function haccpSuite() { return haccpQuotidien(); }
