/**
 * EJEM Inventaire – relais (Google Apps Script, compte contact@ejem.tn).
 * ------------------------------------------------------------------
 * - Reçoit les appels de l'appli téléphone (doPost) : connexion, démarrage, sauvegarde, récap, fin.
 * - Ouvre la page d'administration PC (doGet avec la clé ADMIN_KEY dans le lien).
 * - Lit Odoo ; n'écrit QUE la colonne « Compté » (inventory_quantity) des lignes de stock, en mode réel.
 *   Le stock ne bouge qu'au clic « Appliquer » d'un administrateur dans Odoo.
 *
 * Propriétés du script (Paramètres du projet > Propriétés du script) :
 *   ODOO_URL, ODOO_DB, ODOO_LOGIN (compte du magasinier), ODOO_KEY (sa clé API)
 *   Créées par installer() : SHEET_ID, FOLDER_ID, ADMIN_KEY
 */

var EMPLACEMENTS = [
  { id: 5, code: 'SS1', nom: 'Palette RDC', unite: 'palette' },
  { id: 15, code: 'SS2', nom: 'Palette 1er étage', unite: 'palette' },
  { id: 16, code: 'SS2BIS', nom: 'SS2 BIS · 1er faible hauteur', unite: 'palette' },
  { id: 19, code: 'SS3', nom: 'Central · picking', unite: 'unite', rangeParZone: true }
];
// Zones par défaut (modifiables dans la page admin). Dans SS1/SS2 elles servent seulement à partager le travail ;
// dans SS3 les articles sont rangés par zone (mémoire des zones, attendu par zone, alerte « hors zone »).
var ZONES_DEFAUT = { SS1: ['A', 'B', 'C'], SS2: ['A', 'B', 'C'], SS2BIS: ['Bloc'], SS3: ['A', 'B', 'C', 'Carton', 'Blanche'] };
var DEPARTEMENT_DEPOT = 5;              // « Logistique & Magasinage » dans Odoo
var EMAIL_DEFAUT = 'depot.ejem@gmail.com';
var DESTINATAIRES_DEFAUT = 'depot.ejem@gmail.com, emballages@ejem.tn';
var JETON_JOURS = 30, ESSAIS_MAX = 5, BLOCAGE_MIN = 15;
var PAUSE_MIN = 15;                     // sans activité depuis 15 min : zone en pause, elle peut être reprise
var NON_COMPTE_JOURS = 90;
var TZ = 'Africa/Tunis';

var ONGLETS = {
  Magasiniers: ['id', 'employe_id', 'nom', 'email', 'sel', 'pin_hash', 'pin_source', 'actif', 'role', 'push_id', 'push_le', 'notifs_vu', 'alertes_qa', 'site', 'odoo_user', 'parti'],
  Sessions: ['jeton', 'magasinier_id', 'expire'],
  Inventaires: ['id', 'emplacement_id', 'emplacement', 'magasinier_id', 'nom', 'mode', 'statut', 'debut', 'fin',
    'maj', 'attendu', 'palettes', 'points', 'comptes', 'comptes2', 'recap', 'pdf_id', 'odoo', 'erreur', 'type', 'zones', 'unite', 'a_recompter', 'envoi', 'second_id', 'second'],
  Parts: ['id', 'inventaire_id', 'zone', 'magasinier_id', 'nom', 'statut', 'debut', 'maj', 'fin', 'comptes'],
  ZonesArticles: ['cle', 'emplacement_id', 'pid', 'zone', 'date'],
  DernierComptage: ['cle', 'emplacement_id', 'pid', 'date'],
  Receptions: ['id', 'fournisseur_id', 'fournisseur', 'magasinier_id', 'nom', 'mode', 'debut', 'fin', 'signalement', 'remarque', 'nc',
    'reponses', 'produits', 'docs', 'pdf_id', 'reception', 'reception_id', 'controle_id', 'rattache_le', 'odoo', 'score', 'points', 'detail', 'cartons', 'version'],
  Controles: ['id', 'bl_id', 'bl', 'client', 'magasinier_id', 'nom', 'mode', 'debut', 'fin', 'statut', 'motif', 'texte', 'lignes', 'manuel', 'pdf_id'],
  BlocagesBL: ['bl_id', 'bl', 'client', 'magasinier_id', 'nom', 'date', 'manque'],
  AlertesQualite: ['id', 'date', 'magasinier_id', 'nom', 'source', 'lieu', 'reception_id', 'fournisseur_id', 'fournisseur', 'produit_id', 'produit',
    'defauts', 'precisions', 'quantite', 'emplacement', 'isole', 'photos', 'mode', 'odoo_id', 'odoo_nom', 'erreur',
    'picking_id', 'reception', 'semblables', 'gravite'],
  LacComptages: ['id', 'zone', 'zone_nom', 'loc', 'tour', 'statut', 'par_id', 'par', 'noms', 'debut', 'maj', 'fin', 'mode', 'comptes', 'a_recompter', 'recomptes',
    'recap', 'pdf_id', 'odoo', 'erreur', 'envoi', 'notes_vu'],
  LacSignaux: ['id', 'date', 'code', 'pid', 'ref', 'zone', 'par', 'vu'],
  LacIntrouvables: ['id', 'date', 'par', 'tour', 'mode', 'pid', 'ref', 'nom', 'type', 'zone', 'q', 'odoo_q', 'valeur', 'odoo', 'erreur'],
  LacTournant: ['cle', 'periode', 'mode', 'pid', 'classe', 'q1', 'q', 'odoo_q', 'valeur', 'par', 'date', 'odoo', 'erreur'],
  Ss3Signaux: ['id', 'date', 'type', 'code', 'pid', 'ref', 'texte', 'zone', 'par', 'vu'],
  Ss3Suivi: ['cle', 'mois', 'mode', 'pid', 'zone', 'statut', 'par', 'date'],
  ComptagesCibles: ['id', 'site', 'loc', 'lieu', 'pid', 'ref', 'nom', 'par_id', 'par', 'date1', 'q1', 'date', 'q', 'odoo_q', 'ecart', 'valeur', 'mode', 'statut', 'odoo', 'erreur', 'note', 'cle1', 'cle'],
  EcartsCauses: ['cle', 'ref', 'cause', 'texte', 'decide_le', 'mois', 'compte'],
  Reglages: ['cle', 'valeur'],
  Messages: ['id', 'envoye_le', 'par', 'type', 'texte', 'destinataires', 'nb', 'envoyes', 'recus', 'onesignal_id', 'erreur', 'version']
};

/* ===================== Points d'entrée ===================== */

function doPost(e) {
  var t0 = Date.now(), r, q = {}, m = null, err = null;
  try {
    q = JSON.parse((e && e.postData && e.postData.contents) || '{}') || {};
    var a = q.action;
    if (a === 'connexion') r = connexion_(q);
    else if (a === 'visages') r = visages_(q);
    else if (a === 'connexion_visage') r = connexionVisage_(q);
    else if (a === 'admin') r = adminAppel_(q);
    else if (a === 'kpi_qualite') r = kpiQualite_(q);
    else if (a === 'preuves_qualite') r = preuvesQualite_(q);
    else if (a === 'attestation_qualite') r = attestationQualite_(q);
    else {
      m = session_(q.jeton);
      r = unSeulEnvoi_(m, a, q, function () { return siteDe_(m) === 'lac' ? actionLac_(m, a, q) : actionDepot_(m, a, q); });
    }
    r.ok = true;
  } catch (x) {
    err = x;
    r = { ok: false, erreur: String(x && x.message || x) };
  }
  noterAppel_(q, m, r, err, Date.now() - t0);
  return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
}

function actionDepot_(m, a, q) {
  if (a === 'accueil') return accueilDe_(m);
  if (a === 'demarrer') return demarrer_(m, q);
  if (a === 'sauver') return sauver_(m, q);
  if (a === 'finir_zone') return finirZone_(m, q);
  if (a === 'cloturer') return cloturer_(m, q);
  if (a === 'recap') return recapInventaire_(m, q);
  if (a === 'terminer') return terminer_(m, q);
  if (a === 'ss3_ref') return ss3Ref_();
  if (a === 'ss3_etat') return ss3Etat_(m);
  if (a === 'ss3_ouvrir') return ss3Ouvrir_(m, q);
  if (a === 'ss3_produit') return ss3Produit_(m, q);
  if (a === 'ss3_terminer') return ss3Terminer_(m);
  if (a === 'ss3_sauver') return ss3Sauver_(m, q);
  if (a === 'ss3_finir') return ss3Finir_(m, q);
  if (a === 'ss3_envoyer') return ss3Envoyer_(m, q);
  if (a === 'cc_compter') return ccCompter_(m, q);
  if (a === 'pdf') return pdfBase64_(rapportOuvert_(inventaireDe_(q.inventaire_id)));
  if (a === 'photo') return photo_(q.pid);
  if (a === 'photos') return photos_(q.pids);
  if (a === 'bl_chercher') return blChercher_(m, q);
  if (a === 'bl_ouvrir') return blOuvrirTel_(m, q);
  if (a === 'bl_sauver') return blSauver_(m, q);
  if (a === 'bl_terminer') return blTerminer_(m, q);
  if (a === 'bl_bloquer') return blBloquer_(m, q);
  if (a === 'rec_debut') return recDebut_(m);
  if (a === 'rec_photo') return recPhoto_(m, q);
  if (a === 'rec_produits') return recProduits_(m, q);
  if (a === 'rec_codes') return recCodes_(m, q);
  if (a === 'rec_odoo') return recOdoo_(m, q);
  if (a === 'rec_chercher') return recChercher_(m, q);
  if (a === 'rec_terminer') return recTerminer_(m, q);
  if (a === 'aq_photo') return aqPhoto_(m, q);
  if (a === 'aq_receptions') return aqReceptions_(m, q);
  if (a === 'aq_envoyer') return aqEnvoyer_(m, q);
  if (a === 'verifier') return verifier_(m, q);
  if (a === 'haccp_accueil') return haccpAccueil_(m);
  if (a === 'haccp_photo') return haccpPhoto_(m, q);
  if (a === 'haccp_modele') return haccpModele_(m, q);
  if (a === 'haccp_signaler') return haccpSignaler_(m, q);
  if (a === 'haccp_corriger') return haccpCorriger_(m, q);
  if (a === 'haccp_economie') return haccpEconomie_(m, q);
  if (a === 'haccp_malus') return haccpMalus_(m, q);
  if (a === 'haccp_passage') return haccpPassage_(m, q);
  if (a === 'haccp_historique') return haccpHistorique_(m, q);
  if (a === 'haccp_pdf') return haccpPdf_(m, q);
  if (a === 'haccp_registre_pdf') return haccpRegistrePdf_(m, q);
  if (a === 'haccp_contrat') return haccpContrat_(m, q);
  if (a === 'historique_stock') return historiqueStock_(m, q);
  if (a === 'doc_pdf') return docPdf_(m, q);
  if (a === 'haccp_img') return imageH_(q.id);
  if (a === 'push') return push_(m, q);
  if (a === 'notifs') return notifs_(m);
  throw new Error('Action inconnue');
}

function doGet(e) {
  var k = e && e.parameter && e.parameter.k;
  if (!k || k !== PropertiesService.getScriptProperties().getProperty('ADMIN_KEY')) {
    return HtmlService.createHtmlOutput('<p style="font-family:sans-serif">Lien d\'administration invalide. Utiliser le bouton « Inventaire » dans Odoo.</p>');
  }
  // L'ancienne page admin servie ici n'avait pas de code PIN : on renvoie vers la page admin (avec PIN).
  return HtmlService.createHtmlOutput('<p style="font-family:sans-serif">La page d\'administration est ici : <a href="' + PAGE_ADMIN + '#k=' + k + '" target="_top">EJEM Stock – Administration</a> (code PIN demandé).</p>');
}

/* ===================== Connexion ===================== */

function connexion_(q) {
  var email = norm_(q.email), pin = String(q.pin || '').replace(/\D/g, '');
  if (!email || !pin) throw new Error('Entre ton e-mail et ton code PIN');
  var p = PropertiesService.getScriptProperties(), cle = 'BLOQUE_' + email;
  var bloque = Number(p.getProperty(cle) || 0);
  if (Date.now() < bloque) throw new Error('Trop d\'essais : réessaie dans ' + Math.ceil((bloque - Date.now()) / 60000) + ' min');
  var m = lire_('Magasiniers').filter(function (x) {
    return x.actif !== 'non' && norm_(x.email) === email && x.pin_hash && hash_(x.sel, pin) === x.pin_hash;
  })[0];
  if (!m) {
    var n = Number(p.getProperty('ECHECS_' + email) || 0) + 1;
    if (n >= ESSAIS_MAX) { p.setProperty(cle, String(Date.now() + BLOCAGE_MIN * 60000)); p.setProperty('ECHECS_' + email, '0'); throw new Error('Trop d\'essais : accès bloqué ' + BLOCAGE_MIN + ' minutes'); }
    p.setProperty('ECHECS_' + email, String(n));
    throw new Error('E-mail ou code PIN incorrect (' + (ESSAIS_MAX - n) + ' essais restants)');
  }
  p.setProperty('ECHECS_' + email, '0');
  return ouvrirSession_(m);
}

function session_(jeton) {
  if (!/^[\w-]{20,60}$/.test(String(jeton || ''))) throw new Error('SESSION');
  var x = garde_('Sessions', 'session_' + jeton, function () {
    var s = trouver_('Sessions', 'jeton', jeton), m = s && trouver_('Magasiniers', 'id', s.magasinier_id);
    if (!m || m.actif === 'non') return null;
    delete m.sel; delete m.pin_hash;   // le code PIN, même brouillé, ne va pas dans la mémoire partagée
    return { expire: s.expire, m: m };
  });
  if (!x || new Date(x.expire) < new Date()) throw new Error('SESSION');
  return x.m;
}

/* ===================== Emplacements, zones et inventaires ===================== */
/*
 * Un inventaire = un emplacement (total, ou quelques zones de SS3). Chaque zone est une « part » comptée par
 * un magasinier ; plusieurs magasiniers comptent en même temps, un par zone. Quand toutes les zones sont
 * terminées, n'importe lequel d'entre eux ouvre le récap (2e comptage des écarts, puis « Terminer »).
 */

function zonesDe_(z) {
  var cfg = {}; try { cfg = JSON.parse(reglage_('zones', '{}')) || {}; } catch (e) { cfg = {}; }
  var l = cfg[z.code] && cfg[z.code].length ? cfg[z.code] : ZONES_DEFAUT[z.code];
  return (l || ['Bloc']).map(String);
}

function partsDe_(invId) { return lire_('Parts').filter(function (p) { return p.inventaire_id === invId; }); }

function etatZones_(inv, m) {
  var parts = partsDe_(inv.id);
  return JSON.parse(inv.zones || '[]').map(function (zone) {
    var p = parts.filter(function (x) { return x.zone === zone; })[0];
    if (!p) return { zone: zone, statut: 'libre' };
    var c = JSON.parse(p.comptes || '{}'), n = 0; Object.keys(c).forEach(function (k) { n += Number(c[k].n || 0); });
    return { zone: zone, statut: p.statut === 'terminee' ? 'terminee' : enPause_(p) ? 'pause' : 'en_cours', nom: p.nom,
      moi: m ? String(p.magasinier_id) === String(m.id) : false, n: n, inactifMin: inactifMin_(p) };
  });
}

function accueil_(m) {
  var invs = lire_('Inventaires'), occ = {};
  try { occ = occupationGardee_(); } catch (e) { occ = {}; }
  return {
    magasinier: { id: m.id, nom: m.nom, qualite: m.role === 'qualite' }, push: pushAccueil_(m), essai: essai_(), manuel: manuelAutorise_(), equipe: equipeAccueil_(),
    compteurInventaire: (function () { try { return compteurInventaire_(); } catch (e) { return null; } })(),
    cible: ccAccueil_(m), recompter: ccRecompter_(),
    emplacements: EMPLACEMENTS.map(function (z) {
      var enCours = invs.filter(function (i) { return Number(i.emplacement_id) === z.id && i.statut === 'en_cours' && i.zones; })[0];   // les comptages d'avant les zones (sans « zones ») sont ignorés
      var dernier = invs.filter(function (i) { return Number(i.emplacement_id) === z.id && i.statut === 'termine' && !essaiSs3_(i); }).pop();
      var r = { id: z.id, code: z.code, nom: z.nom, unite: z.unite, zones: zonesDe_(z), essai: !essai_() && modeInv_(z) === 'essai',
        attendu: z.unite === 'palette' ? (occ[z.id] || null) : null, dernier: dernier ? String(dernier.fin).slice(0, 10) : null, enCours: null };
      if (enUnites_(z)) { var zs = ss3Zones_(m), nb = function (k) { return zs.filter(function (x) { return x.statut === k; }).length; }; r.ss3 = { faites: nb('comptee'), total: zs.length, enCours: zs.length - nb('comptee') - nb('libre') }; return r; }
      if (enCours) {
        var ez = etatZones_(enCours, m), n = 0; ez.forEach(function (x) { n += x.n || 0; });
        r.enCours = { id: enCours.id, zones: ez, n: n, attendu: Number(enCours.attendu || 0), mode: enCours.mode,
          toutesFinies: ez.every(function (x) { return x.statut === 'terminee'; }) };
      }
      return r;
    })
  };
}

/**
 * Démarre ou rejoint le comptage d'une zone de SS1, SS2 ou SS2 BIS (le SS3 passe par ss3Ouvrir_). q : {emplacement, zone, reprendre}
 * Renvoie le référentiel Odoo du comptage et le comptage déjà fait dans cette zone.
 */
function demarrer_(m, q) {
  var z = emplacement_(q.emplacement), toutes = zonesDe_(z);
  if (enUnites_(z)) versionSs3_();
  var zone = toutes.length === 1 ? toutes[0] : String(q.zone || '');
  if (toutes.indexOf(zone) < 0) throw new Error('Choisis une zone de ' + z.code);
  var verrou = verrou_();
  var inv, part;
  try {
    inv = lire_('Inventaires').filter(function (i) { return Number(i.emplacement_id) === z.id && i.statut === 'en_cours' && i.zones; })[0];   // les comptages d'avant les zones (sans « zones ») sont ignorés
    if (inv) { if (JSON.parse(inv.zones || '[]').indexOf(zone) < 0) throw new Error('Zone inconnue'); }
    else {
      inv = { id: 'INV-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '-' + z.code, emplacement_id: z.id, emplacement: z.code,
        magasinier_id: m.id, nom: m.nom, mode: modeInv_(z), statut: 'en_cours', debut: new Date().toISOString(),
        maj: new Date().toISOString(), attendu: 0, palettes: 0, points: '', comptes: '{}', comptes2: '{}',
        type: 'total', zones: JSON.stringify(toutes), unite: z.unite };
      ajouter_('Inventaires', inv);
    }
    part = partsDe_(inv.id).filter(function (p) { return p.zone === zone; })[0];
    if (part && part.statut === 'terminee') throw new Error('La zone ' + zone + ' de ' + z.code + ' est déjà terminée');
    if (part && String(part.magasinier_id) !== String(m.id)) {
      if (!enPause_(part)) throw new Error('Zone ' + zone + ' de ' + z.code + ' : en cours de comptage par ' + part.nom + ' (actif il y a ' + inactifMin_(part) + ' min)');
      if (!q.reprendre) throw new Error('REPRISE');
      var nom = String(part.nom).indexOf(m.nom) >= 0 ? part.nom : part.nom + ' → ' + m.nom;
      majLigne_('Parts', 'id', part.id, { magasinier_id: m.id, nom: nom, maj: new Date().toISOString() });
      part = trouver_('Parts', 'id', part.id);
    }
    if (!part) {
      part = { id: inv.id + '-' + zone.replace(/\W/g, ''), inventaire_id: inv.id, zone: zone, magasinier_id: m.id, nom: m.nom,
        statut: 'en_cours', debut: new Date().toISOString(), maj: new Date().toISOString(), fin: '', comptes: '{}' };
      ajouter_('Parts', part);
    }
  } finally { verrou.releaseLock(); }
  var occ = z.unite === 'palette' && (inv.type || 'total') === 'total' ? demOccupation_() : null, plus = [occ];
  var ref = referentielOdoo_(z.id, z.unite, plus), memo = z.rangeParZone ? memoireZones_(z.id) : {};
  var att = attendus_(inv, z, ref, memo, plus[0]);
  if (!Number(inv.attendu)) majLigne_('Inventaires', 'id', inv.id, { attendu: att.total });
  return { inventaire: { id: inv.id, emplacement: z, zone: zone, part_id: part.id, debut: part.debut, mode: inv.mode, type: inv.type || 'total',
      unite: z.unite, attendu: att.total, attenduZone: att.parZone[zone] || null, zones: etatZones_(inv, m),
      comptes: JSON.parse(part.comptes || '{}'), comptes2: {} },
    codes: ref.codes, autres: ref.autres, cartons: ref.cartons, produits: ref.produits, attendus: ref.attendusIci, ailleurs: ref.ailleurs,
    zonesArticles: memo };
}

/**
 * Attendus d'un inventaire. Palettes : champ « palettes occupées » d'Odoo (total) ; cartons (SS3) : stock Odoo ÷ taille
 * du carton, avec un attendu approximatif par zone grâce à la mémoire des zones.
 */
function attendus_(inv, z, ref, memo, occ) {
  var parZone = {}, total = 0, zs = JSON.parse(inv.zones || '[]');
  if (z.unite === 'palette') {
    if ((inv.type || 'total') === 'total') { try { total = occupation_(lu_(occ))[z.id] || 0; } catch (e) { total = 0; } }
    return { total: total, parZone: parZone };
  }
  ref.attendusDetail.forEach(function (a) {
    var c = a.upp ? a.qte / a.upp : 0, zone = memo[a.pid];
    if (zone) parZone[zone] = (parZone[zone] || 0) + c;
    if ((inv.type || 'total') === 'total' || zs.indexOf(zone) >= 0) total += c;
  });
  Object.keys(parZone).forEach(function (k) { parZone[k] = Math.round(parZone[k]); });
  return { total: Math.round(total), parZone: parZone };
}

function sauver_(m, q) {
  var p = partDe_(m, q.part_id);
  if (p.statut === 'terminee') throw new Error('Cette zone est déjà terminée');
  var c = comptesPropres_(q.comptes);
  majLigne_('Parts', 'id', p.id, { comptes: JSON.stringify(c), maj: new Date().toISOString() });
  var inv = inventaireDe_(p.inventaire_id);
  majLigne_('Inventaires', 'id', inv.id, { maj: new Date().toISOString() });
  return { sauve: new Date().toISOString(), zones: etatZones_(inv, m) };
}

/** Le magasinier a fini sa zone. Quand toutes les zones sont finies, le récap de l'emplacement peut s'ouvrir. */
function finirZone_(m, q) {
  if (q.comptes) sauver_(m, q);
  var p = partDe_(m, q.part_id);
  majLigne_('Parts', 'id', p.id, { statut: 'terminee', fin: new Date().toISOString(), maj: new Date().toISOString() });
  var inv = inventaireDe_(p.inventaire_id), ez = etatZones_(inv, m);
  var finies = ez.every(function (x) { return x.statut === 'terminee'; }), r = { zones: ez, toutesFinies: finies, inventaire_id: inv.id, essai: inv.mode !== 'reel' };
  var rec = null;
  if (finies) {
    try { rec = calculRecap_(inv); r.ecarts = rec.ecarts.length; r.aFaire = rec.aFaire.length; r.points = rec.points; r.palettes = rec.palettes; r.attendu = rec.attendu; r.unite = rec.unite; }
    catch (e) { r.ecarts = null; }
  }
  var cp = sommeComptes_([JSON.parse((trouver_('Parts', 'id', p.id) || {}).comptes || '{}')]), n = 0;
  Object.keys(cp).forEach(function (k) { n += Number(cp[k].n || 0); });
  try { mailZone_(inv, p.zone, m.nom, n, ez, rec); } catch (e) { r.mail = 'mail non envoyé : ' + e.message; }
  return r;
}

/** Ouvre la clôture (récap, 2e comptage, fin) d'un inventaire dont toutes les zones sont terminées. */
function cloturer_(m, q) {
  var inv = inventaireDe_(q.inventaire_id);
  if (inv.statut !== 'en_cours') throw new Error('Cet inventaire est déjà terminé');
  verifierZonesFinies_(inv);
  if (enUnites_(emplacement_(inv.emplacement_id))) versionSs3_();
  majLigne_('Inventaires', 'id', inv.id, { magasinier_id: m.id, maj: new Date().toISOString() });
  var z = emplacement_(inv.emplacement_id), ref = referentielOdoo_(z.id, z.unite);
  return { inventaire: { id: inv.id, emplacement: z, zone: null, part_id: null, debut: inv.debut, mode: inv.mode, type: inv.type || 'total',
      unite: z.unite, attendu: Number(inv.attendu || 0), zones: etatZones_(inv, m), comptes: comptesInventaire_(inv),
      comptes2: JSON.parse(inv.comptes2 || '{}') },
    codes: ref.codes, autres: ref.autres, cartons: ref.cartons, produits: ref.produits, attendus: ref.attendusIci, ailleurs: ref.ailleurs,
    zonesArticles: z.rangeParZone ? memoireZones_(z.id) : {} };
}

function verifierZonesFinies_(inv) {
  var reste = etatZones_(inv).filter(function (x) { return x.statut !== 'terminee'; });
  if (reste.length) throw new Error('Zones pas encore terminées : ' + reste.map(function (x) { return x.zone + (x.nom ? ' (' + x.nom + ')' : ''); }).join(', '));
}

function comptesInventaire_(inv) {
  var r = sommeComptes_(partsDe_(inv.id).map(function (p) { return JSON.parse(p.comptes || '{}'); }));
  if (enUnites_(emplacement_(inv.emplacement_id))) Object.keys(r).forEach(function (k) { r[k] = { u: r[k].u, n: r[k].u > 0 ? 1 : 0 }; });
  return r;
}
/** SS3 : une appli pas encore mise à jour (ancien écran) ne doit ni compter ni terminer. */
function versionSs3_() { throw new Error('Le comptage du SS3 a changé : ferme l\'application puis rouvre-la'); }
/** Le rapport du SS3 montre le stock Odoo : il reste au bureau (mail et admin). */
function rapportOuvert_(inv) { if (inv.emplacement === 'SS3') throw new Error('Le rapport du SS3 est envoyé au bureau'); return inv; }

function sauverComptes2_(inv, q) {
  if (q.comptes2) majLigne_('Inventaires', 'id', inv.id, { comptes2: JSON.stringify(comptesPropres_(q.comptes2)), maj: new Date().toISOString() });
  return inventaireDe_(inv.id);
}

function recapInventaire_(m, q) {
  var inv = inventaireDe_(q.inventaire_id);
  if (enUnites_(emplacement_(inv.emplacement_id))) versionSs3_();   // le récap montre le stock : jamais au SS3
  verifierZonesFinies_(inv);
  inv = sauverComptes2_(inv, q);
  return { recap: calculRecap_(inv) };
}

/**
 * Articles attendus pour le récap : tous ceux de l'emplacement (inventaire total), ou seulement ceux que la mémoire
 * place dans les zones comptées (comptage par zone de SS3).
 */
function calculRecap_(inv) {
  var z = emplacement_(inv.emplacement_id), ss3 = enUnites_(z), comptes2 = JSON.parse(inv.comptes2 || '{}'), comptes = ss3 ? ss3Tous_(inv) : fusion2e_(comptesInventaire_(inv), comptes2);
  var t0 = Infinity; if (ss3) Object.keys(comptes).forEach(function (k) { if (comptes[k].u > 0 && comptes[k].t) t0 = Math.min(t0, comptes[k].t); });
  var plus = [ss3 ? demEntreesSorties_(z.id, Object.keys(comptes).map(Number), t0) : demMouvements_(z.id, inv.debut)], ref = referentielOdoo_(z.id, z.unite, plus), mv = ss3 ? entreesSortiesDe_(z.id, lu_(plus[0])) : null;
  if (ss3) ss3Ajuster_(comptes, mv, ref.attendusDetail);
  var attendus = ref.attendusDetail;
  if ((inv.type || 'total') === 'zone') {
    var memo = ss3Memo_(), zs = JSON.parse(inv.zones || '[]');
    attendus = attendus.filter(function (a) { return zs.indexOf(memo[a.pid]) >= 0 || comptes[a.pid]; });
  }
  var r = recap_(attendus, comptes, ref.produits, ref.ailleurs, ss3 ? Object.keys(mv).map(Number).filter(function (p) { return comptes[p] && comptes[p].u > 0; }) : articlesBouges_(lu_(plus[0])));
  r.attendu = Number(inv.attendu || 0); r.unite = z.unite; r.aFaire = aFaire_(r.aRecompter, comptes2);
  r.produits = {}; Object.keys(ref.produits || {}).forEach(function (k) { r.produits[k] = ref.produits[k]; });
  attendus.forEach(function (a) { if (!r.produits[a.pid]) r.produits[a.pid] = { ref: a.ref, nom: a.nom }; });
  r.parZone = etatZones_(inv).map(function (x) { return { zone: x.zone, nom: x.nom || '', n: x.n || 0 }; });
  try { r.nonComptes90 = nonComptes_(z, ref).length; } catch (e) { r.nonComptes90 = null; }
  if (ss3) { ss3Recap_(r, attendus, comptes, ref.avecCode); r.notes = ss3Notes_(inv, r); }
  return r;
}

/** Fin : PDF, mail, et en mode réel la quantité comptée des seuls articles scannés dans Odoo. */
function terminer_(m, q) {
  var inv = inventaireDe_(q.inventaire_id);
  if (enUnites_(emplacement_(inv.emplacement_id)) && !q.ss3) versionSs3_();
  if (inv.statut === 'termine') return { deja: true, inventaire: resume_(inv) };
  verifierZonesFinies_(inv);
  inv = sauverComptes2_(inv, q);
  var r = calculRecap_(inv), fin = new Date().toISOString(), odoo = 'essai', erreur = '';
  // Second comptage obligatoire (22/12/2026). Au SS3, ss3Envoyer_ l'a déjà vérifié.
  if (!q.ss3 && r.aFaire.length) throw new Error('Second comptage obligatoire, ' + r.aFaire.length + ' article(s) à recompter. Si tu ne vois pas la liste, ferme l\'application puis rouvre-la');
  inv.fin = fin; inv.nom = nomsInventaire_(inv);
  if (inv.mode === 'reel') {
    try { ecrireComptes_(Number(inv.emplacement_id), r.envoi); odoo = 'envoye'; }
    catch (e) { odoo = 'erreur'; erreur = String(e.message || e); }
    if (odoo === 'envoye') {
      try { r.controle = controleEnvoi_(Number(inv.emplacement_id), r.envoi, r.produits); }
      catch (e) { r.controle = ['contrôle impossible : ' + (e.message || e)]; }
      if (r.controle.length) { odoo = 'anomalie'; erreur = r.controle.length + ' anomalie(s) au contrôle Odoo'; try { mailAnomalieEnvoi_(inv, r.controle); } catch (e) { /* le récap la signale aussi */ } }
    }
  }
  inv.odoo = odoo; inv.erreur = erreur;
  try { memoriserComptage_(inv); } catch (e) { erreur = (erreur ? erreur + ' ; ' : '') + 'mémoire des zones non mise à jour'; }
  var pdf = creerPdf_(inv, r), pdfId = '';
  try { pdfId = enregistrerPdf_(pdf); } catch (e) { erreur = (erreur ? erreur + ' ; ' : '') + 'PDF non enregistré'; }
  try { if (q.ss3) ss3Mail_(inv, r, pdf); else envoyerMail_(inv, r, pdf); } catch (e) { erreur = (erreur ? erreur + ' ; ' : '') + 'mail non envoyé : ' + e.message; }
  majLigne_('Inventaires', 'id', inv.id, { statut: 'termine', fin: fin, nom: inv.nom, points: r.points, palettes: r.palettes, attendu: r.attendu || inv.attendu, envoi: '',
    comptes: JSON.stringify(comptesInventaire_(inv)),
    recap: recapTexte_(r),
    pdf_id: pdfId, odoo: odoo, erreur: erreur });
  if (q.ss3 && r.introuvables.length) ss3Noter_(r.introuvables.map(function (x) { return x.pid; }), JSON.parse(inv.zones)[0], 'cherche', inv.nom);
  return { inventaire: resume_(trouver_('Inventaires', 'id', inv.id)), lignes: r.envoi.length, sansCode: (r.sansCode || []).length };
}

function nomsInventaire_(inv) {
  var n = [];
  partsDe_(inv.id).forEach(function (p) { String(p.nom).split(' → ').forEach(function (x) { if (x && n.indexOf(x) < 0) n.push(x); }); });
  if (inv.second && n.indexOf(inv.second) < 0) n.push(inv.second);
  return n.join(', ') || inv.nom;
}

/** Mémoire des zones (SS3) et date du dernier comptage de chaque article scanné. */
function memoriserComptage_(inv) {
  var z = emplacement_(inv.emplacement_id), now = new Date().toISOString(), parts = partsDe_(inv.id).map(function (p) {
    return { zone: p.zone, comptes: JSON.parse(p.comptes || '{}') };
  });
  var tous = fusion2e_(comptesInventaire_(inv), JSON.parse(inv.comptes2 || '{}'));
  // Un essai du SS3 ne fait pas passer les articles pour « comptés depuis moins de 90 jours ».
  if (!essaiSs3_(inv)) majLot_('DernierComptage', 'cle', Object.keys(tous).filter(function (pid) { return Number(tous[pid].u) > 0; })
    .map(function (pid) { return { cle: z.id + ':' + pid, emplacement_id: z.id, pid: pid, date: now }; }));
  if (!z.rangeParZone) return;
  if (enUnites_(z)) parts.forEach(function (p) { Object.keys(p.comptes).forEach(function (k) { p.comptes[k] = { n: p.comptes[k].u }; }); });
  var dom = zonesDominantes_(parts);
  majLot_('ZonesArticles', 'cle', Object.keys(dom).map(function (pid) { return { cle: z.id + ':' + pid, emplacement_id: z.id, pid: pid, zone: dom[pid], date: now }; }));
}

function memoireZones_(locId) {
  var r = {};
  lire_('ZonesArticles').forEach(function (l) { if (Number(l.emplacement_id) === Number(locId)) r[l.pid] = l.zone; });
  return r;
}

/** Articles en stock dans Odoo à cet emplacement, pas comptés avec l'appli depuis plus de 90 jours (ou jamais). */
function nonComptes_(z, ref) {
  var d = {}, lim = new Date(Date.now() - NON_COMPTE_JOURS * 86400000).toISOString();
  lire_('DernierComptage').forEach(function (l) { if (Number(l.emplacement_id) === z.id) d[l.pid] = l.date; });
  return ref.attendusDetail.filter(function (a) { return !d[a.pid] || d[a.pid] < lim; }).map(function (a) {
    return { pid: a.pid, ref: a.ref, nom: a.nom, dernier: d[a.pid] ? String(d[a.pid]).slice(0, 10) : '' };
  }).sort(function (a, b) { return String(a.dernier).localeCompare(String(b.dernier)) || String(a.ref).localeCompare(String(b.ref)); });
}

function resume_(i) {
  return { id: i.id, emplacement: i.emplacement, nom: i.nom, debut: i.debut, fin: i.fin, mode: i.mode, statut: i.statut,
    type: i.type || 'total', zones: i.zones ? JSON.parse(i.zones) : [], unite: i.unite || 'palette',
    palettes: Number(i.palettes || 0), attendu: Number(i.attendu || 0), points: i.points === '' ? null : Number(i.points),
    odoo: i.odoo || '', erreur: i.erreur || '', duree: i.fin ? duree_(i.debut, i.fin) : duree_(i.debut, new Date().toISOString()), pdf: !!i.pdf_id };
}

function inactifMin_(x) { return Math.max(0, Math.round((Date.now() - new Date(x.maj || x.debut).getTime()) / 60000)); }
function enPause_(x) { return inactifMin_(x) >= PAUSE_MIN; }

/** Miniature du produit (image_128 d'Odoo, quelques Ko), chargée au premier scan de l'article. */
function photo_(pid) {
  pid = parseInt(pid, 10);
  if (!(pid > 0)) throw new Error('Article inconnu');
  var r = odoo_('product.product', 'read', [[pid]], { fields: ['image_128'] });
  return { pid: pid, img: (r && r[0] && r[0].image_128) || '' };
}

/** Miniatures de plusieurs produits en une seule lecture Odoo (une liste de 51 articles lançait 51 appels en même temps). */
function photos_(pids) {
  var ids = {}, imgs = {};
  (Array.isArray(pids) ? pids : []).forEach(function (p) { p = parseInt(p, 10); if (p > 0) ids[p] = 1; });
  ids = Object.keys(ids).map(Number).slice(0, 80);
  ids.forEach(function (p) { imgs[p] = ''; });
  if (ids.length) odoo_('product.product', 'read', [ids], { fields: ['image_128'] }).forEach(function (r) { imgs[r.id] = r.image_128 || ''; });
  return { imgs: imgs };
}

function inventaireDe_(id) {
  var inv = trouver_('Inventaires', 'id', id);
  if (!inv) throw new Error('Inventaire introuvable');
  return inv;
}
function partDe_(m, id) {
  var p = trouver_('Parts', 'id', id);
  if (!p || String(p.magasinier_id) !== String(m.id)) throw new Error('Zone introuvable');
  return p;
}

function emplacement_(x) {
  var s = String(x || '').toUpperCase().replace(/[\s_-]/g, '');
  if (s === 'SS3CENTRAL') s = 'SS3';
  var z = EMPLACEMENTS.filter(function (e) { return String(e.id) === s || e.code === s; })[0];
  if (!z) throw new Error('Emplacement inconnu : ' + x);
  return z;
}

function manuelAutorise_() { return reglage_('pointage_manuel', 'oui') !== 'non'; }
function essai_() { return reglage_('mode', 'essai') !== 'reel'; }
function reglage_(cle, defaut) { var l = trouver_('Reglages', 'cle', cle); return l ? l.valeur : defaut; }
function setReglage_(cle, v) { if (trouver_('Reglages', 'cle', cle)) majLigne_('Reglages', 'cle', cle, { valeur: v }); else ajouter_('Reglages', { cle: cle, valeur: v }); }

/* ===================== Installation ===================== */

/** À exécuter une fois : crée la feuille, le dossier des PDF et la clé du lien admin, puis importe les magasiniers. */
function installer() {
  var p = PropertiesService.getScriptProperties();
  if (!p.getProperty('SHEET_ID')) {
    var ss = SpreadsheetApp.create('EJEM Inventaire – données');
    ss.setSpreadsheetTimeZone(TZ);
    Object.keys(ONGLETS).forEach(function (n) { if (!ss.getSheetByName(n)) ss.insertSheet(n); });
    ss.getSheets().forEach(function (f) { if (!ONGLETS[f.getName()]) ss.deleteSheet(f); });
    p.setProperty('SHEET_ID', ss.getId());
  }
  Object.keys(ONGLETS).forEach(function (n) { feuille_(n); });
  if (!p.getProperty('FOLDER_ID')) p.setProperty('FOLDER_ID', DriveApp.createFolder('EJEM Inventaire – PDF').getId());
  if (!p.getProperty('ADMIN_KEY')) p.setProperty('ADMIN_KEY', Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''));
  var n = 0;
  try { n = importerMagasiniers_(); } catch (e) { Logger.log('Magasiniers non importés (clé API absente ?) : ' + e.message); }
  Logger.log('Installation faite. ' + n + ' magasinier(s) importé(s). Lien admin = URL de l\'application web + ?k=' + p.getProperty('ADMIN_KEY'));
}

/** Ajoute les salariés du département dépôt absents de la liste. PIN initial = n° d'identification (CIN) de la fiche Odoo. */
function importerMagasiniers_() {
  var deja = {}, n = 0;
  lire_('Magasiniers').forEach(function (m) { if (m.employe_id) deja[m.employe_id] = true; });
  employesOdoo_().forEach(function (e) {
    if (deja[e.id]) return;
    var sel = Utilities.getUuid(), cin = String(e.identification_id || '').replace(/\D/g, '');
    ajouter_('Magasiniers', { id: 'M' + e.id, employe_id: e.id, nom: titre_(e.name), email: EMAIL_DEFAUT, sel: sel,
      pin_hash: cin ? hash_(sel, cin) : '', pin_source: cin ? 'CIN' : 'aucun', actif: 'oui' });
    n++;
  });
  return n;
}

var PAGE_ADMIN = 'https://faresmaazoun-ejem.github.io/EJEMinventaire/admin.html';
/** Affiche dans le journal le lien d'administration à mettre dans le bouton Odoo (la clé est après #, jamais envoyée à GitHub). */
function lienAdmin() { Logger.log(PAGE_ADMIN + '#k=' + PropertiesService.getScriptProperties().getProperty('ADMIN_KEY')); }

/** Page admin (GitHub Pages) : appelle les fonctions admin par la même porte que le téléphone. */
function adminAppel_(q) {
  var f = { donnees: adminDonnees, detail: adminDetail, pdf: adminPdf, magasinier: adminMagasinier, importer: adminImporter,
    reglages: adminReglages, annuler: adminAnnuler, renvoyer: adminRenvoyer, journal: adminJournal, liberer: adminLiberer, cle: adminCleOdoo, rouvrir: adminRouvrirZone,
    nonComptes: adminNonComptes, pdfControle: adminPdfControle, pdfReception: adminPdfReception, zipReceptions: adminZipReceptions,
    supprimerReception: adminSupprimerReception, kpi: adminKpi, cible: adminCible, journalBL: adminJournalBL,
    haccp: adminHaccp, haccpImg: adminHaccpImg, haccpPdf: adminHaccpPdf, haccpCloturer: adminHaccpCloturer, haccpReglages: adminHaccpReglages,
    haccpPassage: adminHaccpPassage, haccpContrat: adminHaccpContrat, haccpSupprimer: adminHaccpSupprimer, haccpContratPdf: adminHaccpContratPdf, haccpRegistrePdf: adminHaccpRegistrePdf,
    haccpPassagePdf: adminHaccpPassagePdf, equipe: adminEquipe, poids: adminPoids, ecart: adminEcart,
    messages: adminMessages, message: adminMessage, version: adminVersion, fournisseurs: adminFournisseurs,
    fournisseurDetail: adminFournisseurDetail, fournisseurPdf: adminFournisseurPdf,
    lac: adminLac, lacReglages: adminLacReglages, lacAction: adminLacAction, lacDetail: adminLacDetail, lacPdf: adminLacPdf, ss3: adminSs3, ss3Action: adminSs3Action, personnel: adminPersonnel, cc: adminCc, ccAction: adminCcAction }[q.fn];
  if (!f && ['pinEtat', 'pinEntrer', 'pinChanger'].indexOf(q.fn) < 0) throw new Error('Fonction admin inconnue');
  var cle = String(q.k || '');
  admin_(cle);
  // Code PIN admin : demandé à l'ouverture de la page, puis jeton de session (6 h max).
  if (q.fn === 'pinEtat') return { v: { defini: !!PropertiesService.getScriptProperties().getProperty('ADMIN_PIN_HASH') } };
  if (q.fn === 'pinEntrer') return { v: pinAdminEntrer_(q.pin) };
  jetonAdmin_(q.j);
  if (q.fn === 'pinChanger') return { v: pinAdminChanger_(q.ancien, q.pin) };
  return { v: f.apply(null, [cle].concat(q.args || [])) };
}

/* ===================== Code PIN de la page admin ===================== */
var ADMIN_PIN_ESSAIS = 5, ADMIN_PIN_BLOCAGE_MIN = 15, ADMIN_JETON_S = 21600;

function pinValide_(pin) {
  pin = String(pin || '');
  if (!/^\d{4,8}$/.test(pin)) throw new Error('Le code PIN doit faire de 4 à 8 chiffres');
  return pin;
}
/** Vérifie le PIN (le crée s'il n'existe pas encore) et renvoie un jeton de session. 5 erreurs = 15 min de blocage. */
function pinAdminEntrer_(pin) {
  var p = PropertiesService.getScriptProperties(), c = CacheService.getScriptCache(), now = Date.now();
  var bl = JSON.parse(c.get('adminPinEssais') || '{"n":0,"jusqua":0}');
  if (bl.jusqua > now) throw new Error('Trop d\'essais : admin bloquée ' + Math.ceil((bl.jusqua - now) / 60000) + ' min');
  pin = pinValide_(pin);
  var h = p.getProperty('ADMIN_PIN_HASH');
  if (!h) {   // premier passage : création du code
    var sel = Utilities.getUuid();
    p.setProperty('ADMIN_PIN_SEL', sel); p.setProperty('ADMIN_PIN_HASH', hash_(sel, pin));
  } else if (hash_(p.getProperty('ADMIN_PIN_SEL'), pin) !== h) {
    bl.n++; if (bl.n >= ADMIN_PIN_ESSAIS) bl = { n: 0, jusqua: now + ADMIN_PIN_BLOCAGE_MIN * 60000 };
    c.put('adminPinEssais', JSON.stringify(bl), 3600);
    throw new Error(bl.jusqua > now ? 'Code faux : admin bloquée ' + ADMIN_PIN_BLOCAGE_MIN + ' min' : 'Code PIN faux (' + (ADMIN_PIN_ESSAIS - bl.n) + ' essai(s) restant(s))');
  }
  c.put('adminPinEssais', '{"n":0,"jusqua":0}', 3600);
  var j = Utilities.getUuid();
  c.put('admj_' + j, '1', ADMIN_JETON_S);
  return { jeton: j, cree: !h };
}
function jetonAdmin_(j) {
  if (!j || !/^[\w-]{20,60}$/.test(String(j)) || !CacheService.getScriptCache().get('admj_' + j)) throw new Error('PIN_REQUIS');
}
function pinAdminChanger_(ancien, nouveau) {
  var p = PropertiesService.getScriptProperties();
  if (hash_(p.getProperty('ADMIN_PIN_SEL'), String(ancien || '')) !== p.getProperty('ADMIN_PIN_HASH')) throw new Error('Ancien code PIN faux');
  nouveau = pinValide_(nouveau);
  var sel = Utilities.getUuid();
  p.setProperty('ADMIN_PIN_SEL', sel); p.setProperty('ADMIN_PIN_HASH', hash_(sel, nouveau));
  return { ok: true };
}

/* ===================== Stockage (Google Sheet) ===================== */

/*
 * Mémoire d'un seul appel : le classeur est ouvert une fois et chaque onglet lu une fois (l'accueil relisait « Reglages » 75 fois).
 * Toute écriture oublie l'onglet écrit ; prendre le verrou oublie tout, pour décider sur des données fraîches.
 */
function memoNeuf_() { return { ss: null, f: {}, d: {}, cfg: null, uid: null, uidGarde: false, verrou: null, n: 0 }; }   // cfg, uid : réglages et identifiant Odoo (Odoo.gs)
var MEMO_ = memoNeuf_();
function oublier_(nom) { if (nom) delete MEMO_.d[nom]; else MEMO_.d = {}; }
/**
 * Verrou du relais, compté : ajouter_ et les autres le prennent aussi, parfois dans une section déjà verrouillée. Google ne compte pas :
 * le premier releaseLock() le rend, et un autre téléphone passait au milieu de demarrer_. Seul le dernier le rend vraiment,
 * après avoir envoyé les écritures en attente (sinon le suivant lit la feuille d'avant).
 */
function verrou_() {
  if (!MEMO_.n) { var v = LockService.getScriptLock(); try { v.waitLock(20000); } catch (e) { throw new Error('Serveur occupé : réessaie dans une minute'); } MEMO_.verrou = v; oublier_(); }
  MEMO_.n++;
  return { releaseLock: function () {
    if (--MEMO_.n) return;
    try { SpreadsheetApp.flush(); } finally { MEMO_.verrou.releaseLock(); }
  } };
}

/*
 * Gardé d'un appel à l'autre (10 min) : la connexion du téléphone, l'onglet « Reglages » et le résumé des pointages BL, relus avant à chaque action.
 * Chaque écriture change la version de l'onglet : tout ce qui a été gardé avant ne sert plus, donc un réglage, un départ ou un code changé
 * dans l'admin compte tout de suite. Seule une cellule changée À LA MAIN dans la feuille peut attendre 10 min.
 */
var GARDE_S = 600, GARDES = { Reglages: 'Reglages', Sessions: 'Sessions', Magasiniers: 'Sessions', Controles: 'Controles' };   // onglet écrit : version à changer
function garde_(quoi, cle, lire) {
  var c = CacheService.getScriptCache(), kv = 'version_' + quoi, ver = null;
  try {
    var x = c.getAll([kv, cle]);
    ver = x[kv];
    if (ver && x[cle]) { var g = JSON.parse(x[cle]); if (g.v === ver) return g.d; }
    if (!ver) { ver = Utilities.getUuid(); c.put(kv, ver, 21600); }
  } catch (e) { ver = null; }
  // La version est lue AVANT la feuille : si quelqu'un écrit entre les deux, ce qui est gardé ici est déjà périmé.
  var d = lire();
  if (ver && d) { try { c.put(cle, JSON.stringify({ v: ver, d: d }), GARDE_S); } catch (e) { /* trop gros : relu la prochaine fois */ } }
  return d;
}
/** Après une écriture : l'onglet est à relire, dans cet appel et dans les suivants. */
function ecrit_(nom) {
  oublier_(nom);
  if (!GARDES[nom]) return;
  SpreadsheetApp.flush();
  try { CacheService.getScriptCache().put('version_' + GARDES[nom], Utilities.getUuid(), 21600); } catch (e) { /* au pire, périmé dans 10 min */ }
}

function valeurs_(nom) {
  var lire = function () { return feuille_(nom).getDataRange().getValues(); };
  return MEMO_.d[nom] || (MEMO_.d[nom] = nom === 'Reglages' ? garde_('Reglages', 'onglet_Reglages', function () { return lire().map(function (l) { return l.map(String); }); }) : lire());
}
function feuille_(nom) {
  if (MEMO_.f[nom]) return MEMO_.f[nom];
  var ss = MEMO_.ss || (MEMO_.ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'))), f = ss.getSheetByName(nom);
  if (!f) f = ss.insertSheet(nom);
  if (!f.getLastRow()) {
    f.getRange(1, 1, f.getMaxRows(), ONGLETS[nom].length).setNumberFormat('@');
    f.getRange(1, 1, 1, ONGLETS[nom].length).setValues([ONGLETS[nom]]).setFontWeight('bold');
    f.setFrozenRows(1);
  }
  return (MEMO_.f[nom] = f);
}
function lire_(nom) {
  var d = valeurs_(nom), t = (d[0] || []).map(String);
  return d.slice(1).filter(function (l) { return l.some(function (v) { return v !== ''; }); }).map(function (l) {
    var o = {}; t.forEach(function (k, i) { o[k] = l[i] === undefined ? '' : String(l[i]); }); return o;
  });
}
function trouver_(nom, col, val) { return lire_(nom).filter(function (o) { return String(o[col]) === String(val); })[0]; }
function ajouter_(nom, o) {
  var f = feuille_(nom), v = verrou_();
  try {
    var t = f.getRange(1, 1, 1, f.getLastColumn()).getValues()[0].map(String);
    ONGLETS[nom].forEach(function (k) { if (t.indexOf(k) < 0) { t.push(k); f.getRange(1, t.length).setNumberFormat('@').setValue(k); } });
    var r = f.getLastRow() + 1;
    f.getRange(r, 1, 1, t.length).setNumberFormat('@').setValues([t.map(function (k) { return o[k] === undefined ? '' : String(o[k]); })]);
  } finally { ecrit_(nom); v.releaseLock(); }
}
/** Dans ces onglets une ligne peut être supprimée : sans verrou, l'écriture tomberait sur la ligne d'à côté. */
var LIGNES_SUPPRIMEES = ['Parts', 'Receptions', 'Sessions'];
function majLigne_(nom, col, val, champs) {
  if (LIGNES_SUPPRIMEES.indexOf(nom) < 0) return majLigneNue_(nom, col, val, champs);
  var v = verrou_();
  try { return majLigneNue_(nom, col, val, champs); } finally { v.releaseLock(); }
}
function majLigneNue_(nom, col, val, champs) {
  oublier_(nom);   // relu juste avant d'écrire, puis oublié : le prochain lecteur voit l'écriture
  var f = feuille_(nom), d = f.getDataRange().getValues(), t = d[0].map(String), ic = t.indexOf(col);
  for (var i = 1; i < d.length; i++) if (String(d[i][ic]) === String(val)) {
    var parCol = {};
    Object.keys(champs).forEach(function (k) {
      if (t.indexOf(k) < 0) { t.push(k); f.getRange(1, t.length).setNumberFormat('@').setValue(k); }
      parCol[t.indexOf(k)] = champs[k] === undefined || champs[k] === null ? '' : String(champs[k]);
    });
    // Une écriture par suite de colonnes voisines (avant : une par cellule, 15 pour finir un inventaire).
    // Seules les cellules modifiées sont écrites : une autre écriture faite au même moment sur la même ligne n'est pas effacée.
    var cols = Object.keys(parCol).map(Number).sort(function (a, b) { return a - b; });
    try {
      for (var a = 0; a < cols.length; a = b + 1) {
        var b = a;
        while (b + 1 < cols.length && cols[b + 1] === cols[b] + 1) b++;
        f.getRange(i + 1, cols[a] + 1, 1, b - a + 1).setNumberFormat('@').setValues([cols.slice(a, b + 1).map(function (c) { return parCol[c]; })]);
      }
    } finally { ecrit_(nom); }
    return true;
  }
  return false;
}

/**
 * Retire les connexions expirées de l'onglet « Sessions » : il est lu à chaque appel et ne faisait que grossir.
 * Lancé chaque matin par haccpQuotidien. Une date illisible est gardée (session_ accepte encore cette connexion). 200 lignes au plus par passage.
 */
function purgerSessions_() {
  var f = feuille_('Sessions'), v = verrou_(), n = 0;
  try {
    var d = f.getDataRange().getValues(), ie = (d[0] || []).map(String).indexOf('expire'), now = Date.now();
    for (var i = d.length - 1; ie >= 0 && i >= 1 && n < 200; i--) {
      if (new Date(String(d[i][ie])).getTime() < now) { f.deleteRow(i + 1); n++; }
    }
    return n;
  } finally { ecrit_('Sessions'); v.releaseLock(); }
}

/** Ajoute ou met à jour beaucoup de lignes en une seule écriture (630 articles au SS3 : une écriture par article dépasserait le temps permis). */
function majLot_(nom, col, objets) {
  if (!objets.length) return;
  var f = feuille_(nom), v = verrou_();
  try {
    var d = f.getDataRange().getValues(), t = d[0].map(String), ic = t.indexOf(col), rang = {};
    for (var i = 1; i < d.length; i++) rang[String(d[i][ic])] = i;
    objets.forEach(function (o) {
      var r = rang[String(o[col])];
      if (r === undefined) { r = rang[String(o[col])] = d.length; d.push(t.map(function () { return ''; })); }
      t.forEach(function (k, j) { if (o[k] !== undefined) d[r][j] = String(o[k]); });
    });
    f.getRange(2, 1, d.length - 1, t.length).setNumberFormat('@').setValues(d.slice(1).map(function (l) { return t.map(function (k, j) { return l[j] === undefined ? '' : String(l[j]); }); }));
  } finally { ecrit_(nom); v.releaseLock(); }
}

/** Supprime la ligne dont la colonne col vaut val (première trouvée). */
function supprimerLigne_(nom, col, val) {
  var f = feuille_(nom), v = verrou_();
  try {
    var d = f.getDataRange().getValues(), ic = d[0].map(String).indexOf(col);
    for (var i = 1; i < d.length; i++) if (String(d[i][ic]) === String(val)) { f.deleteRow(i + 1); return true; }
    return false;
  } finally { ecrit_(nom); v.releaseLock(); }
}

function norm_(e) { return String(e || '').trim().toLowerCase(); }
function hash_(sel, pin) { return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sel + ':' + pin)); }
function esc_(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function titre_(s) { return String(s || '').toLowerCase().replace(/(^|[\s-])\S/g, function (x) { return x.toUpperCase(); }); }
