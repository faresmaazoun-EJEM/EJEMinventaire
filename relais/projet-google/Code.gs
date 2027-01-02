/* ===== Code.gs ===== */
/**
 * EJEM Inventaire – relais (Google Apps Script, compte contact@ejem.tn).
 * ------------------------------------------------------------------
 * - Reçoit les appels de l'appli téléphone (doPost) : connexion, démarrage, sauvegarde, récap, fin.
 * - Sert la page d'administration PC (action « admin », clé ADMIN_KEY et code PIN).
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
    if (a === 'visages') r = visages_(q);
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

/**
 * Du texte simple, jamais une page HtmlService : une telle page donne à celui qui la reçoit toutes les fonctions du relais
 * sans « _ » à la fin, sans connexion ni code PIN (tests/acces.test.js).
 */
function doGet(e) {
  var k = e && e.parameter && e.parameter.k;
  return ContentService.createTextOutput(!k || k !== PropertiesService.getScriptProperties().getProperty('ADMIN_KEY')
    ? 'Lien d\'administration invalide. Utiliser le bouton « Inventaire » dans Odoo.'
    : 'La page d\'administration a changé d\'adresse (code PIN demandé) : ' + PAGE_ADMIN + '#k=' + k);
}

/* ===================== Connexion ===================== */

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

/** Fin : en mode réel la quantité comptée des seuls articles scannés dans Odoo ; le PDF et le mail partent juste après la réponse. */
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
  majLigne_('Inventaires', 'id', inv.id, { statut: 'termine', fin: fin, nom: inv.nom, points: r.points, palettes: r.palettes, attendu: r.attendu || inv.attendu, envoi: '',
    comptes: JSON.stringify(comptesInventaire_(inv)),
    recap: recapTexte_(r), pdf_id: '', odoo: odoo, erreur: erreur });
  apresReponse_('inventaire', inv.id, { ss3: !!q.ss3, r: Object.assign({}, r, { envoi: [] }) });
  if (q.ss3 && r.introuvables.length) ss3Noter_(r.introuvables.map(function (x) { return x.pid; }), JSON.parse(inv.zones)[0], 'cherche', inv.nom);
  return { inventaire: resume_(trouver_('Inventaires', 'id', inv.id)), lignes: r.envoi.length, sansCode: (r.sansCode || []).length };
}
/** Le PDF et le mail de l'inventaire, une minute après la réponse au téléphone (Fiabilite.gs). */
function suiteInventaire_(id, d, pdfDe) {
  var inv = inventaireDe_(id), pdf = pdfDe(function () { return creerPdf_(inv, d.r); });
  if (d.ss3) ss3Mail_(inv, d.r, pdf); else envoyerMail_(inv, d.r, pdf);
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

/* ===== Metier.gs ===== */
/**
 * EJEM Inventaire – règles de calcul (sans appel Google ni Odoo, testées à part).
 */

/** Nombre de palettes que représente une quantité en unités (2 décimales). */
function palettes_(unites, uparPal) {
  if (!uparPal || uparPal <= 0) return null;
  return Math.round(unites / uparPal * 100) / 100;
}

/**
 * Compare le comptage à Odoo pour un emplacement.
 * attendus : [{pid, ref, nom, qte (unités Odoo), upp (unités par palette), quants:[{id, qte}]}]
 * comptes  : {pid: {u: unités comptées, n: palettes scannées}}
 * produits : {pid: {ref, nom, upp}} (pour les articles scannés mais pas attendus ici)
 * ailleurs : {pid: 'SS2'} emplacement où Odoo range l'article
 * mouvements : [pid, ...] articles avec une entrée ou sortie validée depuis le début du comptage
 * Renvoie les listes du récap et les lignes à envoyer dans Odoo.
 */
function recap_(attendus, comptes, produits, ailleurs, mouvements) {
  comptes = comptes || {}; produits = produits || {}; ailleurs = ailleurs || {};
  var mvt = {}; (mouvements || []).forEach(function (p) { mvt[p] = true; });
  var vus = {}, ecarts = [], manquants = [], hors = [], bouges = [], envoi = [], ok = 0;
  attendus.forEach(function (a) {
    vus[a.pid] = true;
    var c = comptes[a.pid] || { u: 0, n: 0 };
    var ligne = { pid: a.pid, ref: a.ref, nom: a.nom, odooU: a.qte, compteU: c.u,
      odooPal: palettes_(a.qte, a.upp), comptePal: c.n || palettes_(c.u, a.upp) || 0 };
    if (!c.u) { manquants.push(ligne); if (mvt[a.pid]) bouges.push(ligne); return; }
    if (Math.abs(c.u - a.qte) > 0.0001) ecarts.push(ligne);
    else ok++;
    if (mvt[a.pid]) bouges.push(ligne);
    // Seuls les articles scannés partent dans Odoo (décision du 13/12) : un article non compté n'est jamais mis à 0.
    // Une seule ligne de stock porte la quantité comptée ; les éventuelles autres passent à 0.
    (a.quants || []).forEach(function (q, i) { envoi.push({ pid: a.pid, quantId: q.id, qte: i === 0 ? c.u : 0 }); });
    if (!(a.quants || []).length) envoi.push({ pid: a.pid, quantId: null, qte: c.u });
  });
  Object.keys(comptes).forEach(function (k) {
    var pid = Number(k), c = comptes[k];
    if (vus[pid] || !c || !c.u) return;
    var p = produits[pid] || {};
    var ligne = { pid: pid, ref: p.ref || String(pid), nom: p.nom || '', odooU: 0, compteU: c.u,
      odooPal: 0, comptePal: c.n || palettes_(c.u, p.upp) || 0, rangeA: ailleurs[pid] || '' };
    hors.push(ligne);
    if (mvt[pid]) bouges.push(ligne);
    envoi.push({ pid: pid, quantId: null, qte: c.u });
  });
  var tri = function (a, b) { return String(a.ref).localeCompare(String(b.ref)); };
  [ecarts, manquants, hors, bouges].forEach(function (l) { l.sort(tri); });
  var palettes = 0; Object.keys(comptes).forEach(function (k) { palettes += Number((comptes[k] || {}).n || 0); });
  // Articles corrigés à la main (−/+ ou retrait) : listés pour le responsable, sans compter comme écart.
  var att = {}; attendus.forEach(function (a) { att[a.pid] = a; });
  var corriges = Object.keys(comptes).filter(function (k) { return (comptes[k] || {}).m > 0; }).map(function (k) {
    var pid = Number(k), c = comptes[k], p = att[pid] || produits[pid] || {};
    return { pid: pid, ref: p.ref || String(pid), nom: p.nom || '', comptePal: c.n, compteU: c.u, corrections: c.m };
  }).sort(tri);
  return { ecarts: ecarts, manquants: manquants, hors: hors, mouvements: bouges, envoi: envoi,
    conformes: ok, palettes: palettes, corriges: corriges, points: ecarts.length + manquants.length + hors.length + bouges.length,
    aRecompter: ecarts.concat(manquants).map(function (l) { return l.pid; }) };
}

/** Additionne les comptages des zones : {pid: {u, n, m}}. */
function sommeComptes_(liste) {
  var r = {};
  (liste || []).forEach(function (c) {
    Object.keys(c || {}).forEach(function (k) {
      var v = c[k] || {}, t = r[k] || (r[k] = { u: 0, n: 0 });
      t.u = Math.round((t.u + Number(v.u || 0)) * 1000) / 1000; t.n += Number(v.n || 0);
      if (v.m) t.m = (t.m || 0) + Number(v.m);
    });
  });
  return r;
}

/** Zone où chaque article a été le plus compté (pour la mémoire des zones). parts : [{zone, comptes}] */
function zonesDominantes_(parts) {
  var best = {};
  (parts || []).forEach(function (p) {
    Object.keys(p.comptes || {}).forEach(function (k) {
      var n = Number((p.comptes[k] || {}).n || 0);
      if (n > 0 && (!best[k] || n > best[k].n)) best[k] = { zone: p.zone, n: n };
    });
  });
  var r = {}; Object.keys(best).forEach(function (k) { r[k] = best[k].zone; });
  return r;
}

/**
 * Contrôle d'un BL : compare ce qui a été pointé à ce que dit Odoo.
 * lignes  : [{pid, ref, nom, qte (unités), upc (unités par carton)}]
 * pointes : {pid: {u (unités pointées), n (scans), man (unités pointées à la main), tape (unités du nombre tapé après un scan)}}
 * Le nombre tapé après un scan compte comme scanné (score, prime) ; il est montré à part (tapU).
 */
function conformiteBL_(lignes, pointes) {
  pointes = pointes || {};
  var vus = {}, res = [], manuel = 0;
  lignes.forEach(function (l) {
    vus[l.pid] = true;
    var p = pointes[l.pid] || {}, u = Number(p.u || 0), man = Number(p.man || 0), tape = Math.max(0, Math.min(Number(p.tape || 0), Math.round((u - man) * 1000) / 1000));
    if (man) manuel++;
    var ecart = Math.round((u - l.qte) * 1000) / 1000;
    res.push({ pid: l.pid, ref: l.ref, nom: l.nom, attenduU: l.qte, pointeU: u, ecartU: ecart, upc: l.upc || 0,
      attenduC: l.upc ? Math.round(l.qte / l.upc * 100) / 100 : null, pointeC: l.upc ? Math.round(u / l.upc * 100) / 100 : null,
      manU: man, tapU: tape, statut: Math.abs(ecart) < 0.001 ? 'ok' : ecart < 0 ? 'manque' : 'trop' });
  });
  Object.keys(pointes).forEach(function (k) {
    var pid = Number(k), p = pointes[k] || {};
    if (vus[pid] || !Number(p.u)) return;
    res.push({ pid: pid, ref: p.ref || String(pid), nom: p.nom || '', attenduU: 0, pointeU: Number(p.u), ecartU: Number(p.u), upc: 0,
      attenduC: null, pointeC: null, manU: Number(p.man || 0), statut: 'pas_dans_bl' });
  });
  var ko = res.filter(function (x) { return x.statut !== 'ok'; });
  return { conforme: !ko.length, lignes: res, ecarts: ko, manuel: manuel };
}

/**
 * Chiffres du bilan du soir.
 * controles : [{statut: 'conforme'|'non_conforme', fin, lignes: [{ref, nom, statut}]}] (30 derniers jours)
 * jourIso   : début de la journée (ISO) pour le taux du jour
 */
function statsBilan_(controles, jourIso) {
  var jour = controles.filter(function (c) { return c.fin >= jourIso; });
  var taux = function (l) { return l.length ? Math.round(l.filter(function (c) { return c.statut === 'conforme'; }).length / l.length * 1000) / 10 : null; };
  var parArticle = {};
  controles.forEach(function (c) {
    (c.lignes || []).forEach(function (l) {
      if (l.statut === 'ok') return;
      var a = parArticle[l.ref] || (parArticle[l.ref] = { ref: l.ref, nom: l.nom, fois: 0 });
      a.fois++;
    });
  });
  var top = Object.keys(parArticle).map(function (k) { return parArticle[k]; })
    .sort(function (a, b) { return b.fois - a.fois || String(a.ref).localeCompare(String(b.ref)); }).slice(0, 3);
  return { tauxJour: taux(jour), taux30: taux(controles), nbJour: jour.length, nb30: controles.length, top: top };
}

/** Applique le 2e comptage : pour chaque article recompté (au moins un scan), le 2e chiffre remplace le 1er. */
function fusion2e_(comptes, comptes2) {
  var r = {};
  Object.keys(comptes || {}).forEach(function (k) { r[k] = comptes[k]; });
  Object.keys(comptes2 || {}).forEach(function (k) { if (!comptes2[k]) return;
    if (comptes2[k].n > 0) r[k] = comptes2[k];
    else if (comptes2[k].x) r[k] = { u: 0, n: 0 };   // « Pas trouvé » : non compté, Odoo garde sa quantité
  });
  return r;
}
/** Articles encore à recompter : ni scannés, ni marqués « Pas trouvé » au second comptage. */
function aFaire_(aRecompter, comptes2) {
  return aRecompter.filter(function (p) { var c = (comptes2 || {})[p]; return !(c && (c.n > 0 || c.x)); });
}

/** Nettoie un comptage reçu du téléphone : entiers positifs seulement. */
function comptesPropres_(c) {
  var r = {};
  Object.keys(c || {}).forEach(function (k) {
    var pid = parseInt(k, 10), v = c[k] || {};
    var u = Number(v.u), n = parseInt(v.n, 10);
    var m = parseInt(v.m, 10) || 0;
    if (pid > 0 && isFinite(u) && u >= 0 && n >= 0) { r[pid] = { u: u, n: n }; if (m > 0) r[pid].m = m; if (v.x && !n) r[pid].x = 1; }
  });
  return r;
}

/** Durée lisible entre deux dates ISO : « 2 h 31 » ou « 31 min ». */
function duree_(debut, fin) {
  var m = Math.max(0, Math.round((new Date(fin) - new Date(debut)) / 60000));
  return m >= 60 ? Math.floor(m / 60) + ' h ' + ('0' + (m % 60)).slice(-2) : m + ' min';
}

/* ===================== Réception, journal des pointages, KPI ===================== */

/**
 * Règles de la fiche de réception v08 (mêmes calculs sur le téléphone, logique.js, et dans le relais, Metier.gs).
 * ctx = { cartons: cartons reçus (tous produits), alim: au moins un article alimentaire }.
 */
function optsLigne_(l) { return l[3] || {}; }
/** Réponse effective : N/A d'office si la ligne ne s'applique pas (pas d'article alimentaire, sleeve N/A…). */
function reponseLigne_(l, rep, ctx) {
  var o = optsLigne_(l), x = (rep || {})[l[0]] || {};
  if (o.alim && ctx && ctx.alim === false) return { v: 'NA', auto: 'alim' };
  if (o.si) { var y = (rep || {})[o.si] || {}; if (y.v !== 'C' && y.v !== 'NC') return { v: 'NA', auto: 'si' }; }
  return x;
}
/** Actions cochées d'une NC (liste de codes ; une ancienne fiche n'en a qu'une dans « action »). */
function actionsNC_(x) { return x && x.actions && x.actions.length ? x.actions : x && x.action ? [x.action] : []; }
function corrigeSurPlace_(l, x) {
  var a = actionsNC_(x);
  return (optsLigne_(l).fix || []).some(function (f) { return a.indexOf(f[0]) >= 0; });
}
/** Points perdus par une NC : au prorata des cartons (lignes « nb »), sinon la moitié si corrigée sur place, sinon tout. */
function perteLigne_(l, x, ctx) {
  var w = Number(l[2] || 1), o = optsLigne_(l), p = w;
  if (o.nb) {
    var c = Number(ctx && ctx.cartons) || 0, n = Math.max(0, Number(x && x.nb) || 0);
    p = c > 0 ? w * Math.min(n, c) / c : w;
  } else if (corrigeSurPlace_(l, x)) p = w / 2;
  return Math.round(p * 100) / 100;
}
/** Score pondéré de la fiche. */
function scoreFicheV8_(F, rep, ctx) {
  var pts = 0, max = 0;
  F.blocs.forEach(function (b) {
    b.lignes.forEach(function (l) {
      var x = reponseLigne_(l, rep, ctx), w = Number(l[2] || 1);
      if (x.v === 'C') { pts += w; max += w; } else if (x.v === 'NC') { max += w; pts += w - perteLigne_(l, x, ctx); }
    });
  });
  pts = Math.round(pts * 100) / 100;
  return { points: pts, max: max, pct: max ? Math.round(pts / max * 1000) / 10 : null };
}
/** Score d'une fiche (v08 : actions sur place, prorata des cartons). */
function scoreFiche_(F, rep, ctx) { return scoreFicheV8_(F, rep, ctx); }
function couleurScore_(pct, seuils) {
  if (pct === null || pct === undefined || pct === '') return 'gris';
  pct = Number(pct);
  return pct >= seuils.vert ? 'vert' : pct >= seuils.orange ? 'orange' : 'rouge';
}

/**
 * Colisage déduit de la quantité reçue (en unités) et des infos Odoo (PCB = unités par carton, unités par palette).
 * Même calcul que Logique.colisage côté téléphone. Les infos manquantes ou incohérentes deviennent des alertes pour l'achat.
 */
function colisage_(qte, pcb, upp) {
  qte = Number(qte) || 0; pcb = Number(pcb) || 0; upp = Number(upp) || 0;
  var r = { qte: qte, pcb: pcb, upp: upp, cartons: null, hors: 0, palettes: null, vrac: null, alertes: [] };
  if (pcb > 0) {
    r.cartons = Math.floor(qte / pcb); r.hors = qte - r.cartons * pcb;
    if (r.hors) r.alertes.push('Quantité non multiple du PCB (' + pcb + ') : vérifier le PCB dans Odoo ou la quantité');
  } else r.alertes.push('PCB (unités par carton) manquant dans Odoo');
  if (upp > 0) {
    if (pcb > 0) {
      var cpp = Math.floor(upp / pcb);
      if (upp % pcb) r.alertes.push('Unités par palette (' + upp + ') non multiple du PCB (' + pcb + ') : à vérifier dans Odoo');
      if (cpp > 0) { r.palettes = Math.floor(r.cartons / cpp); r.vrac = r.cartons - r.palettes * cpp; }
    } else r.palettes = Math.floor(qte / upp);
  } else r.alertes.push('Unités par palette manquant dans Odoo');
  return r;
}
function normCode_(s) { return String(s || '').trim().replace(/\s+/g, ' ').toUpperCase(); }
/** Pourquoi un carton ou une palette n'a pas été bipé (choisi sur le téléphone) : mêmes clés que SANS_BIP de logique.js. */
var SANS_BIP = { illisible: 'Étiquette illisible ou abîmée', etiquette: 'Pas d’étiquette EJEM à coller', faux: 'Code différent dans Odoo', camera: 'La caméra ne lit pas' };
/** Codes-barres à biper pour un produit reçu : un carton, et une palette s'il y en a une complète. Sans code dans Odoo : rien à biper, article à compléter. */
function codesAttendus_(c, codes) {
  var r = { att: [], manque: [] };
  (c.cartons === 0 ? [] : ['carton']).concat(c.palettes >= 1 ? ['palette'] : []).forEach(function (k) { (((codes || {})[k] || []).length ? r.att : r.manque).push(k); });
  return r;
}
function texteColisage_(c) {
  var s = [];
  if (c.cartons !== null) s.push(c.cartons + ' carton' + (c.cartons > 1 ? 's' : '') + (c.hors ? ' + ' + c.hors + ' unité(s) hors carton' : ''));
  if (c.palettes !== null) s.push(c.palettes + ' palette' + (c.palettes > 1 ? 's' : '') + (c.vrac !== null ? ' + ' + c.vrac + ' carton(s) en vrac' : ''));
  return s.join(' · ');
}

/**
 * Contrôle d'une fiche de réception avant le PDF (messages clairs pour le magasinier).
 * q.produits : {n: {pid, libre, qte}} ; infos : {pid: {ref, nom, pcb, upp}} lus dans Odoo par le relais.
 */
function verifierFiche_(F, q, infos) {
  var f = q.fournisseur || {}, nom = String(f.nom || '').trim();
  if (!nom) throw new Error('Choisis le fournisseur');
  var photos = (q.photos || []).filter(function (p) { return p && p.id && ['doc', 'etiquette', 'produit', 'palette'].indexOf(p.type) >= 0; })
    .map(function (p) { return { id: String(p.id), type: p.type, produit: p.type === 'doc' ? 0 : parseInt(p.produit, 10) || 0 }; });
  var docs = photos.filter(function (p) { return p.type === 'doc'; }).length;
  var prods = {};
  photos.forEach(function (p) { if (p.type !== 'doc') (prods[p.produit] = prods[p.produit] || {})[p.type] = true; });
  var nums = Object.keys(prods).map(Number).sort(function (a, b) { return a - b; });
  if (!nums.length) throw new Error('Ajoute au moins un produit avec ses photos');
  var detail = nums.map(function (n) {
    var x = (q.produits || {})[n] || {}, pid = parseInt(x.pid, 10) || 0, libre = String(x.libre || '').trim().slice(0, 60);
    if (!pid && !libre) throw new Error('Produit ' + n + ' : choisis l\'article Odoo (ou écris son code)');
    var qte = Number(String(x.qte || '').replace(',', '.'));
    if (!(qte > 0)) throw new Error('Produit ' + n + ' : indique la quantité totale reçue, en unités');
    var info = pid ? (infos || {})[pid] : null;
    if (pid && !info) throw new Error('Produit ' + n + ' : article introuvable dans Odoo');
    var c = info ? colisage_(qte, info.pcb, info.upp) : { qte: qte, pcb: 0, upp: 0, cartons: null, hors: 0, palettes: null, vrac: null, alertes: ['Produit introuvable dans Odoo (code saisi : ' + libre + ')'] };
    if (!prods[n].etiquette) throw new Error('Produit ' + n + ' : il manque la photo de l\'étiquette');
    if (!prods[n].produit) throw new Error('Produit ' + n + ' : il manque la photo du produit');
    if (c.palettes >= 1 && !prods[n].palette) throw new Error('Produit ' + n + ' : il manque la photo de la palette (' + c.palettes + ' palette(s) d\'après Odoo)');
    c.n = n; c.pid = pid || ''; c.ref = info ? info.ref : libre; c.nom = info ? info.nom : ''; c.libre = !pid;
    if (info && info.codes) {
      var att = codesAttendus_(c, info.codes), lus = x.codes || {};
      att.ok = att.att.filter(function (k) { var lu = normCode_(lus[k]); return !!lu && info.codes[k].some(function (y) { return normCode_(y) === lu; }); });
      att.colle = att.ok.filter(function (k) { return (x.colle || []).indexOf(k) >= 0; });
      att.sans = {};
      att.att.forEach(function (k) {
        if (att.ok.indexOf(k) >= 0) return;
        var pq = String((x.sans || {})[k] || '');
        if (!Object.prototype.hasOwnProperty.call(SANS_BIP, pq)) throw new Error('Produit ' + n + ' : bipe le code-barres ' + (k === 'carton' ? 'du carton' : 'de la palette') + ' (étape 2, sous les photos). Si tu ne vois pas le bouton, ferme l\'appli et rouvre-la');
        att.sans[k] = pq;
      });
      c.cb = att;
    }
    c.alim = info ? !!info.alim : null; c.att = info ? info.att || '' : '';
    return c;
  });
  var ctx = ctxFiche_(detail);
  var rep = {}, nc = 0, communes = {};
  F.actions.forEach(function (a) { communes[a[0]] = true; });
  F.blocs.forEach(function (b) {
    b.lignes.forEach(function (l) {
      var opt = l[3] || {}, x = reponseLigne_(l, q.reponses || {}, ctx), v = x.v;
      if (x.auto) { rep[l[0]] = { v: 'NA', auto: x.auto }; return; }
      if (['C', 'NC', 'NA'].indexOf(v) < 0) throw new Error('Réponds à : ' + l[1]);
      var o = { v: v };
      if (v === 'NC') {
        nc++;
        var ok = {}; (opt.fix || []).forEach(function (a) { ok[a[0]] = true; });
        var acts = actionsNC_(x).filter(function (a, i, t) { return (ok[a] || communes[a]) && t.indexOf(a) === i; });
        if (!acts.length) throw new Error('Choisis l\'action faite pour : ' + l[1]);
        o.actions = acts; o.texte = String(x.texte || '').trim().slice(0, 300);
        if (acts.indexOf('autre') >= 0 && !o.texte) throw new Error('Écris l\'action faite pour : ' + l[1]);
        if (opt.nb) {
          var nb = parseInt(x.nb, 10);
          if (!(nb >= 1)) throw new Error('Indique le nombre de cartons pour : ' + l[1]);
          o.nb = ctx.cartons ? Math.min(nb, ctx.cartons) : nb;
        }
        if (opt.parProduit) {
          o.bl = {};
          detail.forEach(function (d) {
            var y = (x.bl || {})[d.n];
            if (y === undefined || y === null || String(y).trim() === '' || !(Number(y) >= 0)) throw new Error('Produit ' + d.n + ' : indique les cartons inscrits sur le BL du fournisseur');
            o.bl[d.n] = Math.round(Number(y));
          });
        }
      }
      rep[l[0]] = o;
    });
  });
  if (!docs) throw new Error('Prends en photo la facture et le BL du fournisseur');
  var signaler = q.aSignaler === true || q.aSignaler === 'oui';
  var remarque = String(q.remarque || '').trim().slice(0, 1000);
  if (signaler && !remarque) throw new Error('Écris ce qu\'il faut signaler à l\'achat');
  var score = scoreFiche_(F, rep, ctx);
  return { fournisseur: { id: parseInt(f.id, 10) || '', nom: nom }, reponses: rep, nc: nc, photos: photos, docs: docs, produits: nums.length,
    detail: detail, signalement: signaler ? 'signaler' : '', remarque: remarque, score: score, ctx: ctx };
}
/** Contexte de la fiche : cartons reçus (somme des cartons complets) et présence d'un article alimentaire. */
function ctxFiche_(detail) {
  var cartons = 0, alim = false;
  (detail || []).forEach(function (d) { cartons += Number(d.cartons || 0); if (d.alim || d.libre) alim = true; });   // article inconnu : on pose la question
  return { cartons: cartons, alim: alim };
}

/** Mode de pointage d'un BL d'après ses lignes : 'scanne', 'main', 'mixte' ou 'vide' (rien de pointé). */
function modeScan_(lignes) {
  var total = 0, main = 0;
  (lignes || []).forEach(function (l) { total += Number(l.pointeU || 0); main += Math.min(Number(l.manU || 0), Number(l.pointeU || 0)); });
  if (!total) return 'vide';
  if (!main) return 'scanne';
  return main >= total ? 'main' : 'mixte';
}

/** Produits pointés à la main (sans scan), à rattacher à un code-barres : [{pid, ref, nom, fois, unites, dernier}]. */
function produitsMain_(controles) {
  var r = {};
  controles.forEach(function (c) {
    (c.lignes || []).forEach(function (l) {
      if (!Number(l.manU)) return;
      var a = r[l.pid] || (r[l.pid] = { pid: l.pid, ref: l.ref, nom: l.nom, fois: 0, unites: 0, dernier: '' });
      a.fois++; a.unites += Number(l.manU); if (c.fin > a.dernier) a.dernier = c.fin;
    });
  });
  return Object.keys(r).map(function (k) { return r[k]; }).sort(function (a, b) { return b.fois - a.fois || (a.dernier < b.dernier ? 1 : -1); });
}

/** Cible en vigueur à une date (ISO) : la dernière fixée avant cette date. hist = [{d:'AAAA-MM-JJ', v:nombre}] */
function cibleA_(hist, dateIso) {
  var c = null;
  (hist || []).slice().sort(function (a, b) { return a.d < b.d ? -1 : 1; }).forEach(function (x) { if (x.d <= String(dateIso).slice(0, 10)) c = x.v; });
  return c;
}

/** Une réception est « conforme » si le score de sa fiche est au moins de 70 % (choix de la direction, 20/12/2026). */
var SEUIL_RECEPTION_CONFORME = 70;
var KPI_DEF = [
  { k: 'k1', nom: 'Taux de BL pointés', calcul: 'BL contrôlés ÷ BL du dépôt validés dans Odoo depuis le premier jour de pointage', iso: 'Couverture du contrôle à la sortie (PCS-LOG-01)' },
  { k: 'k2', nom: 'Taux de BL conformes', calcul: 'BL conformes ÷ BL contrôlés', iso: 'Taux d\'erreur de préparation / livraison = 100 % − ce taux (EN-QUA-05, LOG)' },
  { k: 'k3', nom: 'Taux de scan', calcul: 'Unités scannées, y compris un scan suivi du nombre total ÷ unités pointées (scan + à la main)', iso: 'Avancement de la pose des codes-barres' },
  { k: 'k4', nom: 'Taux de réceptions avec fiche', calcul: 'Fiches de réception ÷ réceptions du dépôt validées dans Odoo', iso: 'Couverture PRO-LOG-01' },
  { k: 'k5', nom: 'Taux de réceptions conformes', calcul: 'Fiches de réception FOR-LOG-02 avec un score ≥ 70 % ÷ fiches avec score (décision de la direction du 20/12/2026)', iso: 'Taux de conformité des réceptions (LOG) et des achats à la réception (ACH), EN-QUA-05' },
  { k: 'k6', nom: 'Couverture inventaire', calcul: 'Articles en stock comptés depuis moins de 90 jours ÷ articles en stock', iso: 'Exactitude du stock (PRO-LOG-03)' },
  { k: 'k7', nom: 'Score moyen des réceptions', calcul: 'Moyenne des scores des fiches de réception du mois (points pondérés C ÷ C + NC)', iso: 'Qualité des livraisons fournisseurs (PRO-LOG-01, évaluation PRO-ACH-01)' }
];

/**
 * KPI d'un mois. d = { mois:'AAAA-MM', blValides:[{id}], controles:[{bl_id, statut, lignes, fin}] (dernier contrôle par BL),
 *   receptionsOdoo:n, fiches:n, scores:[n], couverture:{comptes, total} | null }
 */
function kpiMois_(d) {
  var pc = function (n, t) { return t ? Math.round(n / t * 1000) / 10 : null; };
  var ids = {}; d.blValides.forEach(function (b) { ids[b.id] = true; });
  var ctlMois = d.controles.filter(function (c) { return String(c.fin).slice(0, 7) === d.mois; });
  var pointes = d.controles.filter(function (c) { return ids[c.bl_id]; }).length;
  var tot = 0, scan = 0;
  ctlMois.forEach(function (c) { (c.lignes || []).forEach(function (l) { var u = Number(l.pointeU || 0); tot += u; scan += Math.max(0, u - Math.min(Number(l.manU || 0), u)); }); });
  return {
    mois: d.mois,
    k1: { v: pc(pointes, d.blValides.length), n: pointes, t: d.blValides.length },
    k2: { v: pc(ctlMois.filter(function (c) { return c.statut === 'conforme'; }).length, ctlMois.length), n: ctlMois.filter(function (c) { return c.statut === 'conforme'; }).length, t: ctlMois.length },
    k3: { v: pc(scan, tot), n: Math.round(scan), t: Math.round(tot) },
    k4: { v: pc(Math.min(d.fiches, d.receptionsOdoo), d.receptionsOdoo), n: d.fiches, t: d.receptionsOdoo },
    k5: (function (s) { var ok = s.filter(function (x) { return x >= SEUIL_RECEPTION_CONFORME; }).length; return { v: pc(ok, s.length), n: ok, t: s.length }; })(d.scores || []),
    k6: d.couverture ? { v: pc(d.couverture.comptes, d.couverture.total), n: d.couverture.comptes, t: d.couverture.total } : { v: null, n: 0, t: 0 },
    k7: (function (s) { s = (s || []).filter(function (x) { return x !== null && x !== '' && isFinite(x); }).map(Number);
      return { v: s.length ? Math.round(s.reduce(function (a, b) { return a + b; }, 0) / s.length * 10) / 10 : null, n: s.length, t: s.length }; })(d.scores)
  };
}

/* ===== Odoo.gs ===== */
/**
 * EJEM Inventaire – accès Odoo (JSON-RPC, clé API du compte magasinier).
 * Liste blanche : lecture partout ; écriture UNIQUEMENT sur stock.quant (colonne « Compté ») et, pour la réception,
 * une pièce jointe sur un contrôle qualité ou une réception ; pour le bouton « Alerte qualité », la création de l'alerte (photos comprises).
 */

var LECTURE = ['search_read', 'read', 'search_count', 'formatted_read_group'];
var ECRITURE_QUANT = ['write', 'create'];
// Réception : seule autre écriture, une pièce jointe (PDF de la fiche) sur le contrôle qualité ou la réception.
// Alerte qualité du dépôt (20/12/2026) : création de l'alerte (quality.alert), photos dans ses champs Photo 1/2/3.
var PIECE_JOINTE_SUR = ['stock.picking'];   // v5.4 : plus de contrôle qualité Odoo à la réception
var ZONES_ODOO = { 5: 'SS1', 15: 'SS2', 16: 'SS2BIS', 39: 'ZONE colorant', 19: 'SS3', 32: 'SS3 Production' };

/** Réglages Odoo : lus en une fois et gardés pour tout l'appel (avant : 4 lectures des propriétés à chaque appel Odoo, 20 à 50 par action). */
function cfgSans_() {
  if (!MEMO_.cfg) {
    var p = PropertiesService.getScriptProperties().getProperties();
    MEMO_.cfg = { url: String(p.ODOO_URL || '').replace(/\/+$/, ''), db: p.ODOO_DB || null, login: p.ODOO_LOGIN || null, key: p.ODOO_KEY || null };
  }
  var c = MEMO_.cfg;
  if (!c.url || !c.db) throw new Error('Propriétés ODOO_URL ou ODOO_DB manquantes.');
  return { url: c.url, db: c.db, login: c.login, key: c.key };   // une copie : la page admin y essaie une nouvelle clé avant de l'enregistrer
}
function cfg_() {
  var c = cfgSans_();
  if (!c.login || !c.key) throw new Error('Clé API Odoo absente : la coller dans la page admin (Réglages).');
  return c;
}

var ODOO_REPRISE_MS = 2000, ODOO_REPRISE_MAX_MS = 30000;   // une seule reprise, et pas après une attente déjà longue
function rpc_(c, service, method, args) {
  var q = requete_(c, service, method, args), url = q.url;
  delete q.url;
  var res;
  try { res = UrlFetchApp.fetch(url, q); } catch (e) { throw passager_(e.message || e); }
  return reponse_(res);
}
function requete_(c, service, method, args) {
  return { url: c.url + '/jsonrpc', method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ jsonrpc: '2.0', method: 'call', id: 1, params: { service: service, method: method, args: args } }) };
}
/** Odoo absent un instant (redémarrage, réseau de Google) : à distinguer d'un refus d'Odoo, qui ne change pas si on redemande. */
function passager_(t) { var e = new Error('Odoo ne répond pas : réessaie dans un moment (' + String(t).slice(0, 120) + ')'); e.passager = true; return e; }
function reponse_(res) {
  var body;
  try { body = JSON.parse(res.getContentText()); } catch (e) { throw passager_('code ' + res.getResponseCode()); }
  if (body.error) {
    var d = body.error.data || {}, e = new Error('Odoo : ' + (d.message || body.error.message));
    e.refus = /AccessDenied/.test(String(d.name || '')) || /^access denied$/i.test(String(d.message || ''));   // clé refusée ou compte désactivé (et non un droit manquant sur un modèle)
    e.absent = /MissingError/.test(String(d.name || ''));   // un enregistrement n'existe pas (ou plus)
    throw e;
  }
  return body.result;
}

/**
 * Identifiant Odoo du compte. Demandé à Odoo une fois puis gardé 6 h (avant : une connexion Odoo de plus à chaque action).
 * Ce n'est pas un secret : la clé API part toujours avec chaque appel et Odoo la vérifie à chaque fois.
 */
var UID_GARDE = 'odoo_uid_v1', UID_GARDE_S = 21600;
function uid_(c) {
  if (MEMO_.uid) return MEMO_.uid;
  var cache = CacheService.getScriptCache(), qui = c.url + '|' + c.db + '|' + c.login, x = null;
  try { x = JSON.parse(cache.get(UID_GARDE) || 'null'); } catch (e) { x = null; }
  if (x && x.qui === qui && Number(x.uid) > 0) { MEMO_.uidGarde = true; return (MEMO_.uid = Number(x.uid)); }
  var uid = rpc_(c, 'common', 'login', [c.db, c.login, c.key]);
  if (!uid) throw new Error('Connexion Odoo refusée : vérifier ODOO_LOGIN et ODOO_KEY.');
  try { cache.put(UID_GARDE, JSON.stringify({ qui: qui, uid: uid }), UID_GARDE_S); } catch (e) { /* sans mémoire : on redemandera à Odoo */ }
  MEMO_.uidGarde = false;
  return (MEMO_.uid = uid);
}
function oublierUid_() { MEMO_.uid = null; MEMO_.uidGarde = false; try { CacheService.getScriptCache().remove(UID_GARDE); } catch (e) { /* rien à oublier */ } }
/** Login ou clé changés (page admin) : la suite du même appel relit les réglages et redemande l'identifiant. */
function oublierOdoo_() { MEMO_.cfg = null; oublierUid_(); }

/** Seul point d'appel à Odoo : contrôle la liste blanche avant d'envoyer. */
function odoo_(model, method, args, kwargs) {
  var ok = LECTURE.indexOf(method) >= 0 || (model === 'stock.quant' && ECRITURE_QUANT.indexOf(method) >= 0) ||
    (model === 'quality.alert' && method === 'create') ||
    (model === 'ir.attachment' && method === 'create' && args && args[0] && PIECE_JOINTE_SUR.indexOf(args[0].res_model) >= 0);
  if (!ok) throw new Error('Opération Odoo interdite : ' + model + '.' + method);
  kwargs = kwargs || {};
  if (model === 'stock.quant' && ECRITURE_QUANT.indexOf(method) >= 0) {
    kwargs.context = { inventory_mode: true };
  }
  var c = cfg_(), appel = function () { return rpc_(c, 'object', 'execute_kw', [c.db, uid_(c), c.key, model, method, args, kwargs]); };
  var t0 = Date.now();
  try { return appel(); } catch (e) {
    // Panne d'un instant : une lecture, ou la colonne « Compté » (la même valeur remplace la même valeur), repart une fois.
    // Jamais une alerte qualité ni une pièce jointe : la première a pu passer.
    if (e.passager && (LECTURE.indexOf(method) >= 0 || model === 'stock.quant') && Date.now() - t0 < ODOO_REPRISE_MAX_MS) { Utilities.sleep(ODOO_REPRISE_MS); return appel(); }
    if (!uidPerdu_(e)) throw e;
    oublierUid_();
    return appel();
  }
}
/** L'identifiant gardé est-il refusé par Odoo ? */
function uidPerdu_(e) {
  // Identifiant gardé mais refusé par Odoo : rien n'a été fait côté Odoo. On refait une vraie connexion, puis l'appel repart une seule fois.
  // Deux réponses d'Odoo veulent dire cela : « Access Denied » (clé expirée, compte désactivé) et, si le compte de l'identifiant n'existe plus,
  // « Record does not exist… res.users(<identifiant>,) » (vu sur le vrai Odoo le 23/12/2026). Toute autre erreur remonte telle quelle, sans être rejouée.
  var perdu = e.absent && String(e.message).indexOf('res.users(' + MEMO_.uid + ',') >= 0;
  return (e.refus || perdu) && MEMO_.uidGarde;
}

/**
 * Plusieurs LECTURES Odoo en même temps : l'attente est celle de la plus longue, et non leur somme.
 * demandes = [[modèle, méthode, args, kwargs] | null]. Renvoie dans le même ordre {r: réponse} ou {e: erreur}, à ouvrir avec lu_() :
 * chaque erreur ressort là où sa réponse sert. null (rien à demander) = {r: []}.
 */
function odooLot_(demandes) {
  demandes.forEach(function (d) { if (d && LECTURE.indexOf(d[1]) < 0) throw new Error('Opération Odoo interdite dans un lot : ' + d[0] + '.' + d[1]); });
  var vrais = demandes.filter(Boolean), c = vrais.length ? cfg_() : null;
  var lancer = function () {
    var res;
    try { res = UrlFetchApp.fetchAll(vrais.map(function (d) { return requete_(c, 'object', 'execute_kw', [c.db, uid_(c), c.key, d[0], d[1], d[2], d[3] || {}]); })); }
    catch (e) { if (e.refus || e.passager) throw e; return vrais.map(function () { return { e: passager_(e.message || e) }; }); }
    return res.map(function (x) { try { return { r: reponse_(x) }; } catch (e) { return { e: e }; } });
  };
  var t0 = Date.now(), l = vrais.length ? lancer() : [];
  if (l.some(function (x) { return x.e && x.e.passager; }) && Date.now() - t0 < ODOO_REPRISE_MAX_MS) { Utilities.sleep(ODOO_REPRISE_MS); l = lancer(); }
  if (l.some(function (x) { return x.e && uidPerdu_(x.e); })) { oublierUid_(); l = lancer(); }   // que des lectures : tout le lot peut repartir
  return demandes.map(function (d) { return d ? l.shift() : { r: [] }; });
}
function lu_(x) { if (x.e) throw x.e; return x.r; }

function m2o_(v) { return Array.isArray(v) ? v[0] : (v || null); }

/** Palettes occupées par emplacement (champ Studio de la fiche emplacement). */
function demOccupation_() { return ['stock.location', 'read', [EMPLACEMENTS.map(function (z) { return z.id; })], { fields: ['x_studio_palettes_occupees'] }]; }
function occupation_(lus) { var r = {}; lus.forEach(function (l) { r[l.id] = Number(l.x_studio_palettes_occupees || 0); }); return r; }
function occupationOdoo_() { return occupation_(lu_(odooLot_([demOccupation_()])[0])); }
/** Pour l'accueil seulement (palettes affichées à côté de chaque emplacement) : gardé 5 min. Un comptage relit toujours Odoo. */
function occupationGardee_() {
  var c = CacheService.getScriptCache(), x = null;
  try { x = JSON.parse(c.get('occupation_v1') || 'null'); } catch (e) { x = null; }
  if (x) return x;
  x = occupationOdoo_();
  try { c.put('occupation_v1', JSON.stringify(x), 300); } catch (e) { /* relu la prochaine fois */ }
  return x;
}

/**
 * Conditionnements Odoo (product.uom) avec code-barres : {code: {p: id article, u: unités, k: 'palette'|'carton'}}.
 * Le genre vient du nom de l'unité (« palette 48000 » = palette ; « carton 1000 », « sac 100 », « fardeau 500 » = carton).
 */
function conditionnements_(pids) {
  var lignes = lu_(odooLot_([demCodes_(pids)])[0]);
  return conditionnementsDe_(lignes, lu_(odooLot_([demUnites_(lignes.map(function (x) { return m2o_(x.uom_id); }))])[0]));
}
function demCodes_(pids) {
  var dom = [['barcode', '!=', false]];
  if (pids) dom.push(['product_id', 'in', pids]);
  return ['product.uom', 'search_read', [dom], { fields: ['barcode', 'product_id', 'uom_id'] }];
}
/** Unités Odoo (taille et nom), sans doublon ; null s'il n'y en a aucune. */
function demUnites_(ids) {
  var u = {}; ids.forEach(function (id) { if (id) u[id] = true; });
  ids = Object.keys(u).map(Number);
  return ids.length ? ['uom.uom', 'read', [ids], { fields: ['factor', 'name'] }] : null;
}
function conditionnementsDe_(lignes, unites) {
  var uoms = {}, r = {};
  unites.forEach(function (u) { uoms[u.id] = u; });
  lignes.forEach(function (x) {
    var u = uoms[m2o_(x.uom_id)] || {}, nom = String(u.name || (Array.isArray(x.uom_id) ? x.uom_id[1] : '') || '');
    r[x.barcode] = { p: m2o_(x.product_id), u: Number(u.factor || 0), k: /^\s*palette/i.test(nom) ? 'palette' : 'carton',
      g: genreCond_(nom, Number(u.factor || 0)), n: nom };   // g et n : SS3 (carton, sac, palette ou autre)
  });
  return r;
}

/**
 * Tout ce qu'il faut pour compter un emplacement :
 *  codes      : codes de l'unité comptée ici (palettes en SS1/SS2/SS2BIS ; vide en SS3, voir ss3Ref_) {code: {p, u}}
 *  autres     : codes de l'autre unité (pour dire « c'est une palette / un carton »)
 *  cartons    : {code-barres de la fiche article: id article}
 *  produits   : {id: {ref, nom, upp}} (upp = unités par palette ; en SS3, unités du conditionnement carton s'il y en a un seul, jamais le PCB)
 *  attendusIci: [id article] rangés ici selon Odoo (sans quantités : comptage à l'aveugle)
 *  ailleurs   : {id: 'SS2'} où Odoo range les articles qui ne sont pas ici
 *  attendusDetail : pour le récap, avec quantités et lignes de stock
 */
function referentielOdoo_(locId, unite, plus) {
  unite = unite || 'palette';
  // plus : autres lectures à faire en même temps ; chaque demande y est remplacée par sa réponse.
  plus = plus || [];
  var lot = odooLot_([demCodes_(), ['stock.quant', 'search_read',
    [[['location_id', 'in', Object.keys(ZONES_ODOO).map(Number)], ['quantity', '!=', 0]]],
    { fields: ['product_id', 'location_id', 'quantity'], order: 'quantity desc' }]].concat(plus));
  var lignes = lu_(lot[0]), quants = lu_(lot[1]), ids = {};
  plus.forEach(function (d, i) { plus[i] = lot[i + 2]; });
  lignes.concat(quants).forEach(function (x) { ids[m2o_(x.product_id)] = true; });
  lot = odooLot_([demUnites_(lignes.map(function (x) { return m2o_(x.uom_id); })),
    ['product.product', 'read', [Object.keys(ids).map(Number)],
      { fields: ['default_code', 'name', 'barcode', 'x_studio_unites_par_palette', 'x_studio_pcb'], context: { active_test: false } }]]);
  var tous = conditionnementsDe_(lignes, lu_(lot[0])), articles = lu_(lot[1]), codes = {}, autres = {}, taille = {};
  Object.keys(tous).forEach(function (k) {
    var x = tous[k];
    if (x.k === unite) { codes[k] = { p: x.p, u: x.u }; if (!taille[x.p] || x.u > taille[x.p]) taille[x.p] = x.u; }
    else autres[k] = { p: x.p, u: x.u, k: x.k };
  });

  if (unite === 'unite') { var ca = cartonsDe_(tous); Object.keys(ca).forEach(function (p) { if (ca[p].length === 1) taille[p] = ca[p][0]; }); }

  var produits = {}, cartons = {};
  articles.forEach(function (p) {
    var upp = unite === 'unite' ? (taille[p.id] || 0) : unite === 'carton' ? (Number(p.x_studio_pcb || 0) || taille[p.id] || 0) : Number(p.x_studio_unites_par_palette || 0);
    produits[p.id] = { ref: p.default_code || '', nom: p.name || '', upp: upp };
    if (p.barcode) cartons[p.barcode] = p.id;
  });

  var detail = {}, ailleurs = {};
  quants.forEach(function (q) {
    var pid = m2o_(q.product_id), loc = m2o_(q.location_id);
    if (loc === locId) {
      var p = produits[pid] || {};
      var a = detail[pid] || (detail[pid] = { pid: pid, ref: p.ref, nom: p.nom, upp: p.upp, qte: 0, quants: [] });
      a.qte += Number(q.quantity); a.quants.push({ id: q.id, qte: Number(q.quantity) });
    } else if (!ailleurs[pid]) ailleurs[pid] = ZONES_ODOO[loc];
  });
  var attendusDetail = Object.keys(detail).map(function (k) { return detail[k]; });
  attendusDetail.forEach(function (a) { delete ailleurs[a.pid]; });
  // SS3 : articles qu'un scan peut trouver ; l'étiquette de palette ne compte pas.
  var avecCode = {}; Object.keys(tous).forEach(function (k) { if (tous[k].g !== 'palette') avecCode[tous[k].p] = true; }); Object.keys(cartons).forEach(function (k) { avecCode[cartons[k]] = true; });
  return { codes: codes, autres: autres, avecCode: avecCode, cartons: cartons, produits: produits, ailleurs: ailleurs,
    attendusIci: attendusDetail.map(function (a) { return a.pid; }), attendusDetail: attendusDetail };
}

/** Articles avec une entrée ou une sortie validée dans l'emplacement depuis le début du comptage. */
function demMouvements_(locId, debutIso) {
  var d = new Date(debutIso).toISOString().replace('T', ' ').slice(0, 19); // Odoo stocke en UTC
  return ['stock.move.line', 'search_read',
    [[['state', '=', 'done'], ['date', '>=', d], '|', ['location_id', '=', locId], ['location_dest_id', '=', locId]]],
    { fields: ['product_id'] }];
}
function articlesBouges_(lignes) {
  var vus = {};
  lignes.forEach(function (l) { vus[m2o_(l.product_id)] = true; });
  return Object.keys(vus).map(Number);
}

/**
 * Remplit la colonne « Compté » d'Odoo (inventory_quantity). Ne touche PAS au stock :
 * un administrateur doit ensuite cliquer « Appliquer » dans Inventaire physique.
 */
/**
 * Contrôle après envoi : relit Odoo et compare, article par article, la quantité comptée et la date écrites
 * avec ce que le magasinier a scanné. Renvoie la liste des anomalies (vide = tout est conforme).
 */
function controleEnvoi_(locId, envoi, refs) {
  var jour = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), parPid = {}, anomalies = [];
  envoi.forEach(function (e) { parPid[e.pid] = (parPid[e.pid] || 0) + Number(e.qte); });
  var pids = Object.keys(parPid).map(Number);
  if (!pids.length) return anomalies;
  var lus = odoo_('stock.quant', 'search_read', [[['location_id', 'in', [locId]], ['product_id', 'in', pids], ['inventory_quantity_set', '=', true]]],
    { fields: ['product_id', 'quantity', 'inventory_quantity', 'inventory_date', 'inventory_quantity_set'] });
  var odoo = {};
  lus.forEach(function (q) {
    var pid = q.product_id[0], o = odoo[pid] || (odoo[pid] = { qte: 0, dates: [], n: 0 });
    o.qte += Number(q.inventory_quantity || 0); o.n++; o.dates.push(String(q.inventory_date || ''));
  });
  var nom = function (pid) { var r = refs && refs[pid]; return r ? (r.ref || '') + (r.nom ? ' ' + r.nom : '') : 'article ' + pid; };
  pids.forEach(function (pid) {
    var o = odoo[pid];
    if (!o) anomalies.push(nom(pid) + ' : rien trouvé dans Odoo (attendu ' + nb_(parPid[pid]) + ' u comptées)');
    else {
      if (Math.abs(o.qte - parPid[pid]) > 0.001) anomalies.push(nom(pid) + ' : Odoo affiche ' + nb_(o.qte) + ' u comptées, scanné ' + nb_(parPid[pid]) + ' u');
      if (o.dates.some(function (d) { return d !== jour; })) anomalies.push(nom(pid) + ' : date de comptage dans Odoo ' + o.dates.join(', ') + ' au lieu du ' + jour);
    }
  });
  return anomalies;
}

/** Mail immédiat si le contrôle après envoi trouve une anomalie. */
function mailAnomalieEnvoi_(inv, anomalies) {
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT);
  if (!dest || !anomalies.length) return;
  MailApp.sendEmail({ to: dest, name: 'EJEM Inventaire',
    subject: 'ANOMALIE – ' + libelleInv_(inv) + ' – contrôle Odoo après envoi : ' + anomalies.length + ' point(s)',
    htmlBody: '<p>Après l\'envoi de <b>' + esc_(libelleInv_(inv)) + '</b> (' + esc_(inv.nom) + '), l\'appli a relu Odoo et trouvé des différences avec ce qui a été scanné :</p><ul>' +
      anomalies.map(function (a) { return '<li>' + esc_(a) + '</li>'; }).join('') + '</ul><p><b>Ne pas faire « Appliquer »</b> sur ces articles avant de vérifier dans Odoo (Inventaire physique).</p>' });
}

function ecrireComptes_(locId, envoi) {
  // Date du comptage dans la colonne « Date prévue » (inventory_date) : elle reste visible jusqu'à « Appliquer ».
  // Un « Compté » non appliqué est simplement remplacé par la nouvelle valeur.
  var parQte = {}, jour = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), neufs = [];
  envoi.forEach(function (e) {
    if (e.quantId) (parQte[e.qte] = parQte[e.qte] || []).push(e.quantId);
    else neufs.push({ product_id: e.pid, location_id: locId, inventory_quantity: e.qte, inventory_date: jour });
  });
  if (neufs.length) odoo_('stock.quant', 'create', [neufs]);
  ecrireQuants_(Object.keys(parQte).map(function (q) { return [parQte[q], { inventory_quantity: Number(q), inventory_date: jour }]; }));
}
/**
 * Colonne « Compté » : 5 écritures Odoo à la fois, chacune sur ses propres lignes de stock. Celle qui échoue repart seule par odoo_(),
 * avec ses règles habituelles ; la même valeur remplace la même valeur, donc la refaire ne change rien. Un vrai refus d'Odoo ressort comme avant.
 */
var ECRITURES_LOT = 5;
function ecrireQuants_(l) {
  var c = cfg_(), seule = function (a) { odoo_('stock.quant', 'write', a); };
  for (var i = 0; i < l.length; i += ECRITURES_LOT) {
    var lot = l.slice(i, i + ECRITURES_LOT), res = null;
    if (lot.length > 1) try {
      res = UrlFetchApp.fetchAll(lot.map(function (a) { return requete_(c, 'object', 'execute_kw', [c.db, uid_(c), c.key, 'stock.quant', 'write', a, { context: { inventory_mode: true } }]); }));
    } catch (e) { res = null; }
    lot.forEach(function (a, k) { try { if (!res) throw new Error(); reponse_(res[k]); } catch (e) { seule(a); } });
  }
}

/** Salariés du département dépôt. Le n° d'identification n'est lisible que si le compte a les droits RH. */
function employesOdoo_() {
  var dom = [[['department_id', '=', DEPARTEMENT_DEPOT]]];
  try {
    return odoo_('hr.employee', 'search_read', dom, { fields: ['name', 'identification_id'] });
  } catch (e) {
    return odoo_('hr.employee.public', 'search_read', dom, { fields: ['name'] });
  }
}

/** Joint un PDF à un enregistrement Odoo (contrôle qualité ou réception). */
function joindreOdoo_(model, id, nom, base64) {
  return odoo_('ir.attachment', 'create', [{ name: nom, datas: base64, res_model: model, res_id: id, mimetype: 'application/pdf' }]);
}

/* ===== Pdf.gs ===== */
/**
 * EJEM Inventaire – récap PDF, enregistrement dans Drive et envoi par mail.
 */

var LOGO_URL = 'https://faresmaazoun-ejem.github.io/EJEMinventaire/logo-ejem.jpg';

function logoData_() {
  try {
    var b = UrlFetchApp.fetch(LOGO_URL, { muteHttpExceptions: true });
    if (b.getResponseCode() === 200) return 'data:image/jpeg;base64,' + Utilities.base64Encode(b.getContent());
  } catch (e) { /* pas de logo : le PDF reste lisible */ }
  return '';
}

function dateFr_(iso) { return iso ? Utilities.formatDate(new Date(iso), TZ, 'dd/MM/yyyy HH:mm') : ''; }
function nb_(x) { return x === null || x === undefined || x === '' ? '–' : String(Math.round(Number(x) * 100) / 100).replace('.', ','); }

function tableau_(titre, lignes, cols, couleur) {
  if (!lignes.length) return '';
  return '<h2 style="color:' + couleur + '">' + esc_(titre) + ' (' + lignes.length + ')</h2><table><tr>' +
    cols.map(function (c) { return '<th>' + c[0] + '</th>'; }).join('') + '</tr>' +
    lignes.map(function (l) { return '<tr>' + cols.map(function (c) { return '<td>' + esc_(c[1](l)) + '</td>'; }).join('') + '</tr>'; }).join('') +
    '</table>';
}

var STYLE_PDF_ = 'body{font-family:Arial,sans-serif;font-size:10pt;color:#222}h1{font-size:16pt;color:#714B67;margin:0}' +
  'h2{font-size:12pt;margin:16px 0 4px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:3px 5px;text-align:left}' +
  'th{background:#f2edf1}.k{display:inline-block;margin-right:18px}.essai{color:#c0392b;font-weight:bold;font-size:14pt;border:2px solid #c0392b;padding:4px 8px;display:inline-block}';

/* ===================== Mise en page « document qualité » (ISO) ===================== */
// Codes PROVISOIRES (sauf réception), modifiables dans admin › Réglages ; à aligner sur le projet ISO.
var DOCS_ISO_DEFAUT = {
  reception: { titre: 'Fiche de réception & contrôle', code: 'FOR-LOG-02', version: '09', procedure: 'PRO-LOG-01', date: '28/12/2026' },
  inventaire: { titre: 'Rapport d\'inventaire', code: 'FOR-LOG-10', version: '02', procedure: 'PCS-LOG-01', date: '02/01/2027' },
  pointage: { titre: 'Pointage du bon de livraison', code: 'FOR-LOG-11', version: '01', procedure: 'PRO-LOG-03', date: '15/12/2026' },
  bilan: { titre: 'Bilan journalier du pointage BL', code: 'FOR-LOG-12', version: '02', procedure: 'PRO-LOG-03', date: '24/12/2026' },
  haccp: { titre: 'Journal de bord du dépôt', code: 'FOR-LOG-03', version: '01', procedure: 'PRO-LOG-02', date: '17/12/2026' },
  nettoyage: { titre: 'Fiche de nettoyage du dépôt', code: 'FOR-LOG-16', version: '01', procedure: 'PRO-LOG-02', date: '01/01/2027' },
  mensuel: { titre: 'Situation mensuelle du dépôt', code: 'FOR-LOG-17', version: '01', procedure: 'PCS-LOG-01', date: '27/01/2027' },
  passage: { titre: 'Fiche de passage prestataire', code: 'FOR-LOG-13', version: '01', procedure: 'PRO-LOG-02', date: '17/12/2026' },
  prestataires: { titre: 'Registre des passages prestataires', code: 'FOR-LOG-14', version: '01', procedure: 'PRO-LOG-02', date: '17/12/2026' }
};
var LOGO_PDF_URL = 'https://faresmaazoun-ejem.github.io/EJEMinventaire/logo-ejem-pdf.jpg';

/** Fiche d'identification d'un document (défaut + réglage « docs_iso » de l'admin). */
function docIso_(cle) {
  var d = {}, def = DOCS_ISO_DEFAUT[cle] || {}, perso = {};
  try { perso = JSON.parse(reglage_('docs_iso', '{}') || '{}')[cle] || {}; } catch (e) { perso = {}; }
  Object.keys(def).forEach(function (k) { d[k] = perso[k] ? String(perso[k]) : def[k]; });
  return d;
}

var logoPdfCache_ = null;
/** Petit logo (75 px) pour l'en-tête des pages : le moteur PDF l'affiche à sa taille en pixels. */
function logoPdf_() {
  if (logoPdfCache_ !== null) return logoPdfCache_;
  logoPdfCache_ = '';
  try {
    var b = UrlFetchApp.fetch(LOGO_PDF_URL, { muteHttpExceptions: true });
    if (b.getResponseCode() === 200) logoPdfCache_ = 'data:image/jpeg;base64,' + Utilities.base64Encode(b.getContent());
  } catch (e) { /* sans logo */ }
  return logoPdfCache_;
}

/** Texte entre guillemets pour « content » CSS (\A = retour à la ligne). */
function cssStr_(s) { return '"' + String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\A ') + '"'; }

/**
 * Style complet d'un PDF qualité : en-tête répété sur chaque page (logo, titre, code, version, procédure,
 * date d'application) et pied (émis le, par, pagination « Page X / Y »).
 */
function stylePdf_(cle, emisPar, essai) {
  var d = docIso_(cle), logo = logoPdf_(), bord = 'border-bottom:1.5px solid #714B67;';
  var emis = 'Émis le ' + Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy à HH:mm') + (emisPar ? ' par ' + emisPar : '') + ' (appli EJEM Stock)' +
    '\nDocument maîtrisé : toute copie imprimée n\'est valable que le jour de son impression.';
  return STYLE_PDF_ + 'thead{display:table-header-group}tr{page-break-inside:avoid}' +
    '@page{size:A4;margin:32mm 12mm 18mm 12mm;' +
    '@top-left{content:' + (logo ? 'url(' + logo + ')' : cssStr_('EJEM')) + ';width:28mm;vertical-align:middle;' + bord + '}' +
    '@top-center{content:' + cssStr_(d.titre + (essai ? ' – ESSAI' : '') + '\nEnregistrement qualité – EJEM') + ';white-space:pre;font-family:Arial,sans-serif;' +
      'font-size:13pt;font-weight:bold;color:' + (essai ? '#c0392b' : '#714B67') + ';vertical-align:middle;' + bord + '}' +
    '@top-right{content:' + cssStr_('Code : ' + d.code + '\nVersion : ' + d.version + '\nProcédure : ' + d.procedure + '\nDate d\'application : ' + d.date) +
      ';white-space:pre;font-family:Arial,sans-serif;font-size:7.5pt;text-align:right;width:48mm;vertical-align:middle;' + bord + '}' +
    '@bottom-left{content:' + cssStr_(emis) + ';white-space:pre;font-family:Arial,sans-serif;font-size:7pt;color:#666;border-top:1px solid #ccc}' +
    '@bottom-right{content:"Page " counter(page) " / " counter(pages);font-family:Arial,sans-serif;font-size:8pt;font-weight:bold;width:25mm;text-align:right;border-top:1px solid #ccc}}';
}

/** Bandeau ESSAI en haut du corps (le titre est déjà dans l'en-tête de page). */
function bandeauEssai_(essai) {
  return essai ? '<p><span class="essai">ESSAI : document de test, rien n\'est enregistré dans Odoo</span></p>' : '';
}

function libelleInv_(inv) {
  var zs = inv.zones ? JSON.parse(inv.zones) : [];
  return 'Inventaire ' + inv.emplacement + ((inv.type || 'total') === 'zone' ? ' – zone' + (zs.length > 1 ? 's ' : ' ') + zs.join(', ') : '');
}

function motUnite_(u) { return u === 'unite' ? 'articles' : u === 'carton' ? 'cartons' : 'palettes'; }

/** Construit le PDF du récap (blob). */
function creerPdf_(inv, r) {
  var essai = inv.mode !== 'reel', ss3 = r.unite === 'unite', U = ss3 || r.unite === 'carton' ? 'Cartons' : 'Palettes', T = ss3 ? 'Articles' : U;
  var colsEcart = [['Réf.', function (l) { return l.ref; }], ['Article', function (l) { return l.nom; }],
    [U + ' Odoo', function (l) { return nb_(l.odooPal); }], [U + ' comptés', function (l) { return nb_(l.comptePal); }],
    ['Unités Odoo', function (l) { return nb_(l.odooU); }], ['Unités comptées', function (l) { return nb_(l.compteU); }]];
  var colsHors = colsEcart.slice(0, 2).concat([[U, function (l) { return nb_(l.comptePal); }],
    ['Unités', function (l) { return nb_(l.compteU); }], ['Rangé dans Odoo à', function (l) { return l.rangeA || 'nulle part'; }]]);
  var odoo = { envoye: 'Quantités comptées des articles scannés envoyées dans Odoo (à appliquer par un administrateur). Les articles non comptés n\'ont pas été touchés.',
    anomalie: 'Quantités comptées envoyées dans Odoo, mais le CONTRÔLE après envoi a trouvé des différences (liste ci-dessous) : ne pas « Appliquer » ces articles avant vérification.',
    erreur: 'ÉCHEC de l\'envoi dans Odoo : ' + (inv.erreur || ''), essai: 'Mode ESSAI : rien envoyé dans Odoo.' }[inv.odoo] || '';
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('inventaire', inv.nom, essai) + '</style></head><body>' + bandeauEssai_(essai) +
    '<h1>' + esc_(libelleInv_(inv)) + '</h1><p>Inventaire n° ' + esc_(inv.id) + '</p>' +
    '<p><span class="k"><b>Magasinier(s) :</b> ' + esc_(inv.nom) + '</span><span class="k"><b>Début :</b> ' + dateFr_(inv.debut) +
    '</span><span class="k"><b>Fin :</b> ' + dateFr_(inv.fin) + '</span><span class="k"><b>Durée :</b> ' + duree_(inv.debut, inv.fin) + '</span></p>' +
    '<p><span class="k"><b>' + T + ' comptés :</b> ' + r.palettes + ' / ' + (r.attendu || '–') + ' attendus</span>' +
    '<span class="k"><b>Articles conformes :</b> ' + r.conformes + '</span><span class="k"><b>Points à voir :</b> ' + r.points + '</span></p>' +
    '<p>' + esc_(odoo) + (inv.odoo === 'envoye' ? ' Contrôle après envoi : Odoo relu, quantités et dates conformes.' : '') + (ss3 ? ' Comptage en unités. La colonne « Cartons » utilise le conditionnement carton d\'Odoo.' : '') + '</p>' +
    (r.controle && r.controle.length ? '<h2 style="color:#c0392b">Anomalies du contrôle Odoo après envoi (' + r.controle.length + ')</h2><ul>' + r.controle.map(function (a) { return '<li>' + esc_(a) + '</li>'; }).join('') + '</ul>' : '') +
    tableau_('Par zone', r.parZone || [], [['Zone', function (l) { return l.zone; }], ['Magasinier', function (l) { return l.nom; }], [T, function (l) { return nb_(l.n); }]], '#714B67') +
    tableau_('Écarts', r.ecarts, colsEcart, '#c0392b') +
    tableau_('Non comptés (rien envoyé dans Odoo, à vérifier)', r.manquants.concat(r.introuvables || []), colsEcart, '#c0392b') +
    tableau_('Scannés ici mais rangés ailleurs dans Odoo', r.hors, colsHors, '#d35400') +
    tableau_('Mouvements Odoo pendant le comptage (à vérifier)', r.mouvements, colsEcart, '#017E84') +
    tableau_('Corrigés à la main par le magasinier (−/+ ou retrait)', r.corriges || [], colsEcart.slice(0, 2).concat([
      [U + ' finaux', function (l) { return nb_(l.comptePal); }], ['Unités finales', function (l) { return nb_(l.compteU); }],
      ['Corrections', function (l) { return nb_(l.corrections); }]]), '#7f6000') +
    tableau_('Notes des magasiniers', r.notes || [], [['Réf.', function (l) { return l.ref; }], ['Article', function (l) { return l.nom; }], ['Zone', function (l) { return l.zone; }], ['Note', function (l) { return l.note; }]], '#714B67') +
    (r.points ? '' : '<h2 style="color:#017E84">Aucun écart : tout est conforme.</h2>') +
    (r.nonComptes90 ? '<p><b>Rappel :</b> ' + r.nonComptes90 + ' article(s) en stock dans ' + esc_(inv.emplacement) + ' n\'ont pas été comptés depuis plus de ' + NON_COMPTE_JOURS + ' jours (liste dans la page admin).</p>' : '') +
    '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'recap.html').getAs('application/pdf')
    .setName(inv.id + (essai ? '-ESSAI' : '') + '.pdf');
}

function enregistrerPdf_(pdf) {
  return DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID')).createFile(pdf).getId();
}

function envoyerMail_(inv, r, pdf) {
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT);
  if (!dest) return;
  var essai = inv.mode !== 'reel';
  MailApp.sendEmail({
    to: dest,
    subject: (essai ? '[ESSAI] ' : '') + libelleInv_(inv) + ' – ' + inv.nom + ' – ' + dateFr_(inv.fin) +
      ' – ' + r.palettes + '/' + (r.attendu || '?') + ' ' + motUnite_(r.unite) + ', ' + r.points + ' point(s) à voir',
    htmlBody: '<p>' + esc_(libelleInv_(inv)) + ' terminé par <b>' + esc_(inv.nom) + '</b> le ' + dateFr_(inv.fin) + '.</p>' +
      '<p>' + titre_(motUnite_(r.unite)) + ' comptés : ' + r.palettes + ' / ' + (r.attendu || '–') + '. Écarts : ' + r.ecarts.length +
      '. Non comptés (rien envoyé) : ' + r.manquants.length + '. Rangés ailleurs : ' + r.hors.length + '.</p>' +
      '<p>' + (essai ? 'Mode ESSAI : rien n\'a été envoyé dans Odoo.' :
        inv.odoo === 'envoye' ? 'Les quantités comptées sont dans Odoo : Inventaire > Opérations > Ajustements > Inventaire physique, à vérifier puis « Appliquer ». Contrôle après envoi : Odoo relu, tout est conforme.' :
        inv.odoo === 'anomalie' ? '<b style="color:#c0392b">ANOMALIE : le contrôle après envoi a trouvé ' + (r.controle || []).length + ' différence(s) avec Odoo</b> (détail dans le mail « ANOMALIE » et le PDF). Ne pas « Appliquer » ces articles avant vérification.' :
        'ATTENTION : l\'envoi dans Odoo a échoué (' + esc_(inv.erreur) + ').') + '</p><p>Le récap détaillé est en pièce jointe.</p>' + alerteCle_(),
    attachments: [pdf], name: 'EJEM Inventaire'
  });
}

/** Mail court à chaque zone finie ; à la dernière zone : inventaire complet, en attente d'envoi (écarts à voir). */
function mailZone_(inv, zone, nom, n, zones, rec) {
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT);
  if (!dest) return;
  var essai = inv.mode !== 'reel', ss3 = enUnites_(emplacement_(inv.emplacement_id)), un = ss3 ? 'articles' : motUnite_(inv.unite);
  var sujet = (essai ? '[ESSAI] ' : '') + inv.emplacement + ' – zone ' + zone + ' terminée par ' + nom + ' – ' + n + ' ' + un +
    (rec ? ' – TOUTES LES ZONES FINIES, ' + rec.ecarts.length + ' écart(s), en attente d\'envoi' : '');
  var html = '<p>Zone <b>' + esc_(zone) + '</b> de <b>' + esc_(inv.emplacement) + '</b> terminée par <b>' + esc_(nom) + '</b> le ' + dateFr_(new Date().toISOString()) + ' : ' + n + ' ' + un + (ss3 ? ' comptés.</p>' : ' scannés.</p>') +
    '<p>Zones : ' + zones.map(function (x) { return esc_(x.zone) + ' ' + (x.statut === 'terminee' ? '✓' : x.statut === 'libre' ? '(pas commencée)' : '(en cours' + (x.nom ? ', ' + esc_(x.nom) : '') + ')'); }).join(' · ') + '</p>' +
    (rec ? '<p><b>Toutes les zones sont finies.</b> ' + rec.palettes + ' / ' + (rec.attendu || '–') + ' ' + un + ' ; ' + rec.ecarts.length + ' écart(s), ' +
      rec.manquants.length + ' non compté(s), ' + rec.hors.length + ' rangé(s) ailleurs. Le magasinier doit maintenant ' +
      (ss3 ? 'faire le second comptage des écarts : un mail suivra à la fin' + (essai ? ' (mode essai : rien ne part dans Odoo).' : '.') : essai ? 'terminer l\'inventaire (mode essai : rien ne part dans Odoo).' : 'valider l\'envoi dans Odoo (ou plus tard) : un mail suivra à l\'envoi.') + '</p>' : '');
  MailApp.sendEmail({ to: dest, subject: sujet, htmlBody: html + alerteCle_(), name: 'EJEM Inventaire' });
}

/** Rappel dans chaque mail quand la clé API Odoo expire dans 7 jours ou moins. */
function alerteCle_() {
  var e = etatCle_();
  if (e.jours === null || e.jours > 7) return '';
  return '<p style="color:#c0392b"><b>Clé API Odoo de l\'appli inventaire : ' + (e.jours > 0 ? 'expire dans ' + e.jours + ' jour(s)' : 'EXPIRÉE') +
    '.</b> Créer une nouvelle clé dans Odoo (compte ' + esc_(e.login) + ') et la coller dans la page admin, onglet Réglages.</p>';
}

/** PDF d'un inventaire terminé, en base64 pour le téléchargement depuis le téléphone ou l'admin. */
function pdfBase64_(inv) {
  var blob;
  if (inv.pdf_id) blob = DriveApp.getFileById(inv.pdf_id).getBlob();
  else {
    if (!inv.fin) throw new Error('Inventaire non terminé');
    var d = suiteDe_('inventaire', inv.id);   // le PDF se prépare encore : le même, tout de suite
    blob = creerPdf_(inv, d ? d.r : calculRecap_(inv));
  }
  return { nom: blob.getName() || (inv.id + '.pdf'), base64: Utilities.base64Encode(blob.getBytes()) };
}

/* ===== Admin.gs ===== */
/**
 * EJEM Inventaire – page d'administration PC (ouverte depuis le bouton Odoo, lien avec clé secrète).
 * Aucune fonction ici ne touche au stock Odoo.
 */

function admin_(cle) {
  var k = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!k || cle !== k) throw new Error('Lien d\'administration invalide');
}

function adminDonnees(cle) {
  admin_(cle);
  var invs = lire_('Inventaires').map(function (i) {
    var r = resume_(i); r.magasinier_id = i.magasinier_id;
    var d = i.recap ? JSON.parse(i.recap) : null;
    r.nb = d ? { ecarts: (d.nb || {}).ecarts || d.ecarts.length, manquants: (d.nb || {}).manquants || d.manquants.length, hors: (d.nb || {}).hors || d.hors.length, mouvements: (d.nb || {}).mouvements || d.mouvements.length, conformes: d.conformes } : null;
    if (i.statut === 'en_cours') r.zonesEtat = etatZones_(i);
    return r;
  }).reverse();
  var controles = lire_('Controles').map(function (c) {
    return { id: c.id, bl: c.bl, client: c.client, nom: c.nom, fin: c.fin, statut: c.statut, motif: libelleMotif_(c), manuel: Number(c.manuel || 0), mode: c.mode, pdf: true };
  }).reverse().slice(0, 300);
  return {
    inventaires: invs, controles: controles, receptions: receptionsListe_(),
    zones: EMPLACEMENTS.map(function (z) { return { code: z.code, zones: zonesDe_(z), rangement: !!z.rangeParZone }; }),
    magasiniers: lire_('Magasiniers').map(function (m) {
      return { id: m.id, nom: m.nom, email: m.email, pin: m.pin_hash ? (m.pin_source === 'CIN' ? 'CIN (Odoo)' : 'personnalisé') : 'aucun', actif: m.actif !== 'non', role: m.role === 'qualite' ? 'qualite' : '', alertes: m.alertes_qa === 'oui', site: siteDe_(m), odoo: !!m.employe_id, parti: m.actif === 'non' ? m.parti || '' : '',
        bloque: Date.now() < Number(PropertiesService.getScriptProperties().getProperty('BLOQUE_' + m.id) || 0) };
    }),
    personnelLe: reglage_('personnel_le', ''),
    alertes: aqListe_(),
    reglages: { mode: essai_() ? 'essai' : 'reel', destinataires: reglage_('destinataires', DESTINATAIRES_DEFAUT), manuel: manuelAutorise_(),
      aqEmails: reglage_('aq_emails', AQ_EMAIL_DEFAUT),
      bilanDernier: reglage_('bilan_dernier', ''),
      docs: Object.keys(DOCS_ISO_DEFAUT).map(function (c) { var d = docIso_(c); d.cle = c; return d; }) },
    odoo: etatCle_(), compteurInventaire: (function () { try { return compteurInventaire_(); } catch (e) { return null; } })()
  };
}

var CLE_JOURS = 90;

/** État de la clé API Odoo, sans jamais la renvoyer. */
function etatCle_() {
  var p = PropertiesService.getScriptProperties(), d = p.getProperty('ODOO_KEY_DATE');
  var r = { login: p.getProperty('ODOO_LOGIN') || '', presente: !!p.getProperty('ODOO_KEY'), date: d || '', expire: '', jours: null };
  if (d) {
    var exp = new Date(new Date(d).getTime() + CLE_JOURS * 86400000);
    r.expire = exp.toISOString(); r.jours = Math.ceil((exp - new Date()) / 86400000);
  }
  return r;
}

/**
 * Enregistre une nouvelle clé API Odoo (et le login du compte si donné), après l'avoir testée
 * par une connexion et une lecture. La clé n'est jamais renvoyée ni affichée.
 */
function adminCleOdoo(cle, x) {
  admin_(cle);
  var p = PropertiesService.getScriptProperties();
  var key = String(x.key || '').trim(), login = String(x.login || p.getProperty('ODOO_LOGIN') || '').trim();
  if (!key || !login) throw new Error('Login et clé API obligatoires');
  var c = cfgSans_(); c.login = login; c.key = key;
  var uid = rpc_(c, 'common', 'login', [c.db, login, key]);
  if (!uid) throw new Error('Odoo refuse cette clé pour ' + login + ' : rien n\'a été changé');
  rpc_(c, 'object', 'execute_kw', [c.db, uid, key, 'stock.location', 'search_count', [[['id', 'in', [5, 15, 16]]]]]);
  p.setProperty('ODOO_LOGIN', login); p.setProperty('ODOO_KEY', key); p.setProperty('ODOO_KEY_DATE', new Date().toISOString());
  oublierOdoo_();
  var r = adminDonnees(cle);
  if (!lire_('Magasiniers').length) r.importes = importerMagasiniers_(), r.magasiniers = adminDonnees(cle).magasiniers;
  return r;
}

function adminDetail(cle, id) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i) throw new Error('Inventaire introuvable');
  return { inventaire: resume_(i), recap: i.recap ? JSON.parse(i.recap) : null };
}

function adminPdf(cle, id) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i) throw new Error('Inventaire introuvable');
  return pdfBase64_(i);
}

/** Crée ou modifie un magasinier. pin vide = inchangé. Changer le PIN ou l'e-mail déconnecte ses téléphones. */
function adminMagasinier(cle, x) {
  admin_(cle);
  var nom = String(x.nom || '').trim(), email = norm_(x.email), pin = String(x.pin || '').replace(/\D/g, '');
  var lac = x.site === 'lac' || (x.site === undefined && x.id && siteDe_(trouver_('Magasiniers', 'id', x.id) || {}) === 'lac');
  if (!lac && !email && x.id) email = EMAIL_DEFAUT;   // passage du Lac au dépôt : e-mail commun du dépôt
  if (!nom || (!email && !lac)) throw new Error('Nom et e-mail obligatoires');
  if (x.pin && pin.length < 4) throw new Error('Le code PIN doit avoir au moins 4 chiffres');
  var autres = lire_('Magasiniers').filter(function (m) { return m.id !== x.id && m.actif !== 'non' && norm_(m.email) === email; });
  if (pin && email && autres.some(function (m) { return m.pin_hash && hash_(m.sel, pin) === m.pin_hash; }))
    throw new Error('Ce code PIN est déjà utilisé par une autre personne avec le même e-mail');
  var moi = { id: x.id || '', nom: nom, employe_id: x.id ? (trouver_('Magasiniers', 'id', x.id) || {}).employe_id : '' };
  if (pin && lire_('Magasiniers').some(function (m) { return m.id !== x.id && m.actif !== 'non' && m.pin_hash && memePersonne_(m, moi) && hash_(m.sel, pin) === m.pin_hash; }))
    throw new Error('Ce code ouvre déjà l\'autre accès de cette personne : choisis un code différent');
  if (!x.id) {
    if (!pin) throw new Error('Code PIN obligatoire pour un nouveau magasinier');
    var sel = Utilities.getUuid();
    ajouter_('Magasiniers', { id: 'M' + Date.now(), employe_id: '', nom: nom, email: email, sel: sel, pin_hash: hash_(sel, pin), pin_source: 'perso', actif: 'oui', role: x.role === 'qualite' && !lac ? 'qualite' : '', alertes_qa: x.alertes === true && !lac ? 'oui' : '', site: lac ? 'lac' : '' });
    return adminDonnees(cle);
  }
  var m = trouver_('Magasiniers', 'id', x.id);
  if (!m) throw new Error('Magasinier introuvable');
  var ch = { nom: nom, email: email, actif: x.actif === false ? 'non' : 'oui' };
  if (x.site !== undefined) ch.site = lac ? 'lac' : '';
  if (x.role !== undefined || lac) ch.role = x.role === 'qualite' && !lac ? 'qualite' : '';
  if (x.alertes === true || x.alertes === false) ch.alertes_qa = x.alertes && !lac ? 'oui' : '';
  if (pin) { ch.sel = Utilities.getUuid(); ch.pin_hash = hash_(ch.sel, pin); ch.pin_source = 'perso'; }
  majLigne_('Magasiniers', 'id', x.id, ch);
  if (pin || email !== norm_(m.email) || ch.actif === 'non' || (ch.site !== undefined && siteDe_(ch) !== siteDe_(m))) deconnecter_(x.id);
  return adminDonnees(cle);
}

function deconnecter_(mid) {
  var f = feuille_('Sessions'), d = f.getDataRange().getValues(), t = d[0].map(String), ic = t.indexOf('magasinier_id');
  for (var i = 1; i < d.length; i++) if (String(d[i][ic]) === String(mid)) majLigne_('Sessions', 'jeton', d[i][0], { expire: '2000-01-01T00:00:00.000Z' });
}

function adminImporter(cle) {
  admin_(cle);
  var n = importerMagasiniers_();
  var r = adminDonnees(cle); r.importes = n;
  return r;
}

function adminReglages(cle, x) {
  admin_(cle);
  if (x.mode === 'essai' || x.mode === 'reel') setReglage_('mode', x.mode);
  if (x.destinataires !== undefined) setReglage_('destinataires', String(x.destinataires).trim());
  if (x.aqEmails !== undefined) setReglage_('aq_emails', String(x.aqEmails).trim());
  if (x.manuel === true || x.manuel === false) setReglage_('pointage_manuel', x.manuel ? 'oui' : 'non');
  if (x.docs) {
    var docs = {};
    Object.keys(DOCS_ISO_DEFAUT).forEach(function (c) {
      var d = x.docs[c] || {}, o = {};
      ['titre', 'code', 'version', 'procedure', 'date'].forEach(function (k) { var v = String(d[k] || '').trim().slice(0, 80); if (v && v !== DOCS_ISO_DEFAUT[c][k]) o[k] = v; });
      if (Object.keys(o).length) docs[c] = o;
    });
    setReglage_('docs_iso', JSON.stringify(docs));
  }
  if (x.zones) {
    var cfg = {};
    EMPLACEMENTS.forEach(function (z) {
      var l = String(x.zones[z.code] || '').split(',').map(function (s) { return s.trim(); }).filter(function (s, i, t) { return s && t.indexOf(s) === i; });
      if (!l.length) throw new Error(z.code + ' : il faut au moins une zone');
      var enCours = lire_('Inventaires').filter(function (i) { return Number(i.emplacement_id) === z.id && i.statut === 'en_cours' && i.zones; })[0];   // les comptages d'avant les zones (sans « zones ») sont ignorés
      if (enCours && l.join(',') !== zonesDe_(z).join(',')) throw new Error(z.code + ' : comptage en cours, zones modifiables après sa fin');
      cfg[z.code] = l;
    });
    setReglage_('zones', JSON.stringify(cfg));
  }
  return adminDonnees(cle);
}

/** Met en pause tout de suite les zones en cours d'un inventaire : elles peuvent être reprises par un autre magasinier, rien n'est perdu. */
function adminLiberer(cle, id) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i || i.statut !== 'en_cours') throw new Error('Seul un inventaire en cours peut être libéré');
  partsDe_(id).forEach(function (p) {
    if (p.statut === 'terminee' && i.second) majLigne_('Inventaires', 'id', id, { maj: new Date(Date.now() - (PAUSE_MIN + 1) * 60000).toISOString() });   // SS3 : second comptage à reprendre
    if (p.statut !== 'terminee') majLigne_('Parts', 'id', p.id, { maj: new Date(Date.now() - (PAUSE_MIN + 1) * 60000).toISOString() });
  });
  return adminDonnees(cle);
}

/** Rouvre une zone terminée par erreur (le comptage de la zone est gardé). */
function adminRouvrirZone(cle, id, zone) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i || i.statut !== 'en_cours') throw new Error('Seul un inventaire en cours peut être modifié');
  var p = partsDe_(id).filter(function (x) { return x.zone === zone; })[0];
  if (!p) throw new Error('Zone pas commencée');
  if (i.a_recompter) majLigne_('Inventaires', 'id', id, { a_recompter: '', comptes2: '{}', second: '', second_id: '' });   // SS3 : la liste à recompter sera refaite
  majLigne_('Parts', 'id', p.id, { statut: 'en_cours', fin: '', maj: new Date(Date.now() - (PAUSE_MIN + 1) * 60000).toISOString() });
  return adminDonnees(cle);
}

/** Articles en stock non comptés avec l'appli depuis plus de 90 jours, par emplacement (lecture Odoo). */
function adminNonComptes(cle) {
  admin_(cle);
  return EMPLACEMENTS.map(function (z) {
    var ref = referentielOdoo_(z.id, z.unite), l = nonComptes_(z, ref);
    return { code: z.code, total: ref.attendusDetail.length, liste: l };
  });
}

function adminPdfControle(cle, id) {
  admin_(cle);
  var c = trouver_('Controles', 'id', id);
  if (!c) throw new Error('Contrôle introuvable');
  if (!c.pdf_id) {   // BL conforme : le PDF est fait à la demande, rien n'est enregistré
    var l = JSON.parse(c.lignes || '[]'), p = pdfControle_(c, { conforme: c.statut === 'conforme', lignes: l, manuel: Number(c.manuel || 0) });
    return { nom: p.getName(), base64: Utilities.base64Encode(p.getBytes()) };
  }
  var b = DriveApp.getFileById(c.pdf_id).getBlob();
  return { nom: b.getName() || (c.bl + '.pdf'), base64: Utilities.base64Encode(b.getBytes()) };
}

/** Annule un comptage abandonné (rien n'est envoyé dans Odoo). */
function adminAnnuler(cle, id) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i || i.statut !== 'en_cours') throw new Error('Seul un inventaire en cours peut être annulé');
  majLigne_('Inventaires', 'id', id, { statut: 'annule', fin: new Date().toISOString() });
  return adminDonnees(cle);
}

/* ===== Controle.gs ===== */
/**
 * EJEM Inventaire – pointage des BL à la sortie du dépôt et bilan du soir.
 * Lecture seule dans Odoo : rien n'est écrit, le résultat part par mail (PDF).
 */

var TYPE_BL_DEPOT = 2;        // « Dépôt principal Sidi sofiène: Bons de livraison »
var STOCK_DEPOT = 26;         // SS/Stock (les BL du showroom du Lac sont exclus)
// Motifs des contrôles « non conforme » d'avant la version 6.3 (depuis, un BL ne se termine qu'à 100 %) : gardés pour l'historique.
var MOTIFS = { rupture: 'Rupture de stock', abime: 'Article abîmé', client: 'Client prévenu', autre: 'Autre' };
var BILAN_HEURE = 16, BILAN_MINUTE = 55;

function domaineBL_() { return [['picking_type_id', '=', TYPE_BL_DEPOT], ['location_id', 'child_of', STOCK_DEPOT], ['state', '!=', 'cancel']]; }
/**
 * Transferts internes du dépôt vers le Lac (#02…, robot ou manuels), pointables comme un BL avant le départ.
 * Ils ne comptent NI dans le taux de BL pointés, NI dans les scores, NI dans la prime (choix de Fares, 24/12/2026) :
 * derniersControles_() les ignore, le bilan les montre à part. Dans la feuille Controles, on les reconnaît à leur numéro (#…).
 */
var TYPE_TRANSFERT_DEPOT = 7;   // « Dépôt principal Sidi sofiène: Transferts internes »
function domaineTransfert_() { return [['picking_type_id', '=', TYPE_TRANSFERT_DEPOT], ['location_id', 'child_of', STOCK_DEPOT], ['location_dest_id', 'child_of', LAC_LOC], ['state', 'not in', ['draft', 'cancel']]]; }
function estTransfert_(nom) { return String(nom || '').charAt(0) === '#'; }
function clientBL_(p) { return estTransfert_(p.name) ? 'Transfert vers le Lac' : Array.isArray(p.partner_id) ? p.partner_id[1] : ''; }
function utcOdoo_(d) { return new Date(d).toISOString().replace('T', ' ').slice(0, 19); }
function isoOdoo_(s) { return s ? String(s).replace(' ', 'T') + 'Z' : ''; }

/** Trouve un BL par son code-barres (numéro complet) ou par les derniers chiffres tapés. */
function blChercher_(m, q) {
  var filtre = [], code = String(q.code || '').trim().toUpperCase(), ch = String(q.chiffres || '').replace(/\D/g, '');
  if (code) filtre.push(['name', '=', code]);
  else if (ch.length >= 3) filtre.push(['name', 'ilike', ch], ['date', '>=', utcOdoo_(Date.now() - 15 * 86400000)]);
  else throw new Error('Scanne le BL ou tape au moins 3 chiffres');
  var dem = function (dom) { return ['stock.picking', 'search_read', [dom.concat(filtre)], { fields: ['name', 'partner_id', 'date_done', 'state'], order: 'id desc', limit: 20 }]; };
  var lot = odooLot_([code && estTransfert_(code) ? null : dem(domaineBL_()), !code || estTransfert_(code) ? dem(domaineTransfert_()) : null]);
  var l = lu_(lot[0]).concat(lu_(lot[1]));
  if (ch && !code) l = l.filter(function (p) { return String(p.name).replace(/\D/g, '').slice(-ch.length) === ch; });
  var ctl = derniersControles_(true);
  return { bls: l.map(function (p) {
    var c = ctl[p.id];
    return { id: p.id, name: p.name, client: clientBL_(p), date: isoOdoo_(p.date_done), etat: p.state,
      controle: c ? { nom: c.nom, fin: c.fin, statut: c.statut } : null };
  }) };
}

/** Mouvements d'un BL -> lignes en unités de l'article : { lignes: [{pid, ref, nom, qte, upc}], codes: conditionnements de ces articles }. */
function lignesBL_(moves) {
  var pids = {}; moves.forEach(function (x) { pids[m2o_(x.product_id)] = true; });
  pids = Object.keys(pids).map(Number);
  if (!pids.length) return { lignes: [], codes: {} };
  var lot = odooLot_([['product.product', 'read', [pids], { fields: ['default_code', 'name', 'uom_id', 'x_studio_pcb'], context: { active_test: false } }], demCodes_(pids)]);
  var prods = {}, conds = lu_(lot[1]), uomIds = moves.map(function (x) { return m2o_(x.product_uom); }).concat(conds.map(function (x) { return m2o_(x.uom_id); }));
  lu_(lot[0]).forEach(function (p) { prods[p.id] = p; uomIds.push(m2o_(p.uom_id)); });
  var unites = lu_(odooLot_([demUnites_(uomIds)])[0]), f = {}, par = {};
  unites.forEach(function (u) { f[u.id] = Number(u.factor || 1); });
  moves.forEach(function (x) {
    var pid = m2o_(x.product_id), p = prods[pid] || {}, q = Number(x.state === 'done' || x.quantity ? x.quantity : x.product_uom_qty) || 0;
    var fm = f[m2o_(x.product_uom)] || 1, fp = f[m2o_(p.uom_id)] || 1;
    var l = par[pid] || (par[pid] = { pid: pid, ref: p.default_code || '', nom: p.name || '', qte: 0, upc: Number(p.x_studio_pcb || 0) });
    l.qte = Math.round((l.qte + q * fm / fp) * 1000) / 1000;
  });
  var lignes = Object.keys(par).map(function (k) { return par[k]; }).filter(function (l) { return l.qte > 0; })
    .sort(function (a, b) { return String(a.ref).localeCompare(String(b.ref)); });
  return { lignes: lignes, codes: conditionnementsDe_(conds.filter(function (x) { var l = par[m2o_(x.product_id)]; return l && l.qte > 0; }), unites) };
}

function blOuvrir_(m, q) {
  var id = parseInt(q.bl_id, 10);
  var dem = function (dom) { return ['stock.picking', 'search_read', [dom.concat([['id', '=', id]])], { fields: ['name', 'partner_id', 'date_done', 'state'] }]; };
  var lot = odooLot_([dem(domaineBL_()), dem(domaineTransfert_()), ['stock.move', 'search_read', [[['picking_id', '=', id], ['state', '!=', 'cancel']]],
    { fields: ['product_id', 'quantity', 'product_uom_qty', 'product_uom', 'state'] }]]);
  var p = lu_(lot[0])[0] || lu_(lot[1])[0];
  if (!p) throw new Error('BL introuvable (ni un BL du dépôt, ni un transfert vers le Lac)');
  var o = lignesBL_(lu_(lot[2])), lignes = o.lignes, codes = o.codes;
  // Carton = PCB de la fiche article ; sinon le plus GRAND conditionnement hors palette (un sac ou un pack n'est pas un carton).
  var carton = {};
  Object.keys(codes).forEach(function (k) { var c = codes[k]; if (c.k === 'carton' && (!carton[c.p] || c.u > carton[c.p])) carton[c.p] = c.u; });
  lignes.forEach(function (l) { if (!(l.upc > 0) && carton[l.pid]) l.upc = carton[l.pid]; });
  var c = derniersControles_(true)[id];
  return { bl: { id: id, name: p.name, client: clientBL_(p), date: isoOdoo_(p.date_done), etat: p.state },
    lignes: lignes, codes: codes, manuel: manuelAutorise_(), essai: essai_(),
    deja: c ? { nom: c.nom, fin: c.fin, statut: c.statut } : null };
}

function pointesPropres_(x) {
  var r = {};
  Object.keys(x || {}).forEach(function (k) {
    var pid = parseInt(k, 10), v = x[k] || {}, u = Number(v.u), n = parseInt(v.n, 10) || 0, man = Number(v.man) || 0, tape = Number(v.tape) || 0;
    if (pid > 0 && isFinite(u) && u >= 0) r[pid] = { u: u, n: n, man: man >= 0 ? man : 0, tape: tape >= 0 && isFinite(tape) ? tape : 0 };
  });
  return r;
}

/** Lignes du BL relues dans Odoo et comparées au pointage du téléphone. */
function comparerBL_(m, q) {
  var o = blOuvrir_(m, q), pointes = pointesPropres_(q.pointes);
  if (!manuelAutorise_()) Object.keys(pointes).forEach(function (k) {
    if (pointes[k].man) throw new Error('Le pointage à la main est interdit : scanne les cartons');
  });
  return { bl: o.bl, r: conformiteBL_(o.lignes, pointes), vide: !o.lignes.length };
}

/** Fin du contrôle d'un BL : seulement à 100 % du BL, ni moins ni plus (règle de Fares, 24/12/2026). */
function blTerminer_(m, q) {
  // Même pointage (même début) déjà enregistré : le téléphone n'avait pas reçu la réponse.
  var deja = q.debut && lire_('Controles').filter(function (c) { return String(c.bl_id) === String(parseInt(q.bl_id, 10)) && c.magasinier_id === m.id && c.debut === String(q.debut) && c.statut === 'conforme'; })[0];
  if (deja) { blOublier_(deja.bl_id); return { statut: 'conforme', ecarts: 0, manuel: Number(deja.manuel || 0), deja: true }; }
  var o = comparerBL_(m, q), r = o.r;
  if (o.vide || !r.conforme) throw new Error('BL incomplet : le camion part seulement avec 100 % du BL' + (r.ecarts.length ? ' (à revoir : ' + r.ecarts.slice(0, 5).map(function (l) { return l.ref; }).join(', ') + ')' : ''));
  ajouter_('Controles', { id: 'CTL-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '-' + o.bl.id, bl_id: o.bl.id, bl: o.bl.name, client: o.bl.client,
    magasinier_id: m.id, nom: m.nom, mode: essai_() ? 'essai' : 'reel', debut: q.debut || new Date().toISOString(), fin: new Date().toISOString(),
    statut: 'conforme', motif: '', texte: '', lignes: JSON.stringify(r.lignes), manuel: r.manuel, pdf_id: '' });
  blOublier_(o.bl.id);
  return { statut: 'conforme', ecarts: 0, manuel: r.manuel };
}

/** Le magasinier a voulu terminer un BL incomplet : noté pour le bilan du soir (une ligne par BL, la dernière tentative). */
function blBloquer_(m, q) {
  var o = comparerBL_(m, q);
  if (o.vide || o.r.conforme) return { bloque: false };
  var x = { bl_id: o.bl.id, bl: o.bl.name, client: o.bl.client, magasinier_id: m.id, nom: m.nom, date: new Date().toISOString(),
    manque: JSON.stringify(o.r.ecarts.map(function (l) { return { ref: l.ref, u: Math.round(-l.ecartU * 1000) / 1000, upc: l.upc }; })) };
  if (trouver_('BlocagesBL', 'bl_id', o.bl.id)) majLigne_('BlocagesBL', 'bl_id', o.bl.id, x); else ajouter_('BlocagesBL', x);
  return { bloque: true };
}

/** BL bloqués depuis moins de 7 jours et pas terminés depuis. ctl : derniersControles_(true). */
var BLOCAGE_JOURS = 7;
function blBloques_(ctl, now) {
  var lim = new Date(new Date(now).getTime() - BLOCAGE_JOURS * 86400000).toISOString();
  return lire_('BlocagesBL').filter(function (x) { var c = ctl[x.bl_id]; return x.date >= lim && !(c && c.fin >= x.date); })
    .map(function (x) { return { id: Number(x.bl_id), bl: x.bl, client: x.client, nom: x.nom, date: x.date, manque: JSON.parse(x.manque || '[]') }; })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
}

/** Dernier contrôle de chaque BL : {bl_id: ligne}. Les transferts vers le Lac n'y sont que si on les demande. */
function derniersControles_(avecTransferts) {
  var r = {};
  lire_('Controles').forEach(function (c) { if (!avecTransferts && estTransfert_(c.bl)) return; if (!r[c.bl_id] || c.fin > r[c.bl_id].fin) r[c.bl_id] = c; });
  return r;
}

/**
 * Ce que le score du mois lit dans les pointages, sans relire tout l'onglet à chaque accueil (il grossit chaque mois) :
 * debut = premier jour de pointage, vus = tous les BL pointés {id: true}, mois = derniers contrôles finis ce mois-là, en unités pointées et scannées.
 */
function resumeControles_(mois) {
  var g = garde_('Controles', 'ctl_v1_' + mois, function () {
    var ctl = derniersControles_(), l = [];
    Object.keys(ctl).forEach(function (k) {
      var c = ctl[k], tot = 0, scan = 0;
      if (moisDe_(c.fin) !== mois) return;
      lacJson_(c.lignes, []).forEach(function (x) { var u = Number(x.pointeU || 0); tot += u; scan += Math.max(0, u - Math.min(Number(x.manU || 0), u)); });
      l.push([c.statut === 'conforme' ? 1 : 0, tot, scan]);
    });
    return { debut: debutPointage_(ctl), vus: Object.keys(ctl).join(','), mois: l };
  });
  var vus = {}; g.vus.split(',').forEach(function (k) { if (k) vus[k] = true; });
  return { debut: g.debut, vus: vus, mois: g.mois };
}

function libelleMotif_(c) { return c.motif ? (MOTIFS[c.motif] || c.motif) + (c.texte ? ' : ' + c.texte : '') : ''; }

function pdfControle_(c, r) {
  var essai = c.mode !== 'reel';
  var cols = [['Réf.', function (l) { return l.ref; }], ['Article', function (l) { return l.nom; }],
    ['Attendu (u)', function (l) { return nb_(l.attenduU); }], ['Pointé (u)', function (l) { return nb_(l.pointeU); }],
    ['Écart (u)', function (l) { return nb_(l.ecartU); }], ['Cartons att./pointés', function (l) { return l.upc ? nb_(l.attenduC) + ' / ' + nb_(l.pointeC) : '–'; }],
    ['État', function (l) { return { ok: 'OK', manque: 'MANQUE', trop: 'EN TROP', pas_dans_bl: 'PAS DANS LE BL' }[l.statut] + (l.tapU ? ' (scan + quantité : ' + nb_(l.tapU) + ' u)' : '') + (l.manU ? ' (dont ' + nb_(l.manU) + ' u sans scan)' : ''); }]];
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('pointage', c.nom, essai) + '</style></head><body>' + bandeauEssai_(essai) +
    '<h1>Bon de livraison ' + esc_(c.bl) + '</h1><p>' + (estTransfert_(c.bl) ? '' : 'Client : ') + esc_(c.client) + '</p>' +
    '<p><span class="k"><b>Magasinier :</b> ' + esc_(c.nom) + '</span><span class="k"><b>Contrôlé le :</b> ' + dateFr_(c.fin) + '</span></p>' +
    '<p style="font-size:13pt;color:' + (r.conforme ? '#017E84' : '#c0392b') + '"><b>' + (r.conforme ? 'CONFORME' : 'NON CONFORME') + '</b>' +
    (c.motif ? ' – motif : ' + esc_(libelleMotif_(c)) : '') + '</p>' +
    (r.manuel ? '<p>' + r.manuel + ' ligne(s) pointée(s) à la main (sans scan).</p>' : '') +
    tableau_('Lignes du BL', r.lignes, cols, '#714B67') + '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'bl.html').getAs('application/pdf').setName(c.bl.replace(/\W/g, '-') + (essai ? '-ESSAI' : '') + '.pdf');
}

/* ===================== Bilan du soir (16 h 55, lundi à samedi) ===================== */
/* Heure EXACTE : un déclencheur « à une date précise » est reprogrammé à chaque envoi pour le jour ouvré suivant
   (un déclencheur quotidien Google n'est précis qu'à ± 15 min). Filet : bilanSecours, chaque jour vers 17 h 30,
   envoie le bilan s'il n'est pas parti et refait la chaîne. */

/** Prochain 16 h 55 (heure de Tunis) strictement après « apres », dimanche exclu. */
function prochainBilan_(apres) {
  var d = apres || new Date(), p2 = function (n) { return (n < 10 ? '0' : '') + n; };
  for (var i = 0; i < 9; i++) {
    var j = new Date(d.getTime() + i * 86400000);
    var t = new Date(Utilities.formatDate(j, TZ, 'yyyy-MM-dd') + 'T' + p2(BILAN_HEURE) + ':' + p2(BILAN_MINUTE) + ':00' + Utilities.formatDate(j, TZ, 'XXX'));
    if (t.getTime() > d.getTime() && Utilities.formatDate(t, TZ, 'u') !== '7') return t;
  }
  return null;
}

function supprimerDeclencheurs_(noms) {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction && noms.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
}

/** Programme le prochain bilan à l'heure exacte (remplace l'ancien déclencheur bilanSoir). */
function programmerBilan_(apres) {
  supprimerDeclencheurs_(['bilanSoir']);
  var t = prochainBilan_(apres);
  ScriptApp.newTrigger('bilanSoir').timeBased().at(t).create();
  setReglage_('bilan_prochain', t.toISOString());
  return t;
}

/** À lancer une fois dans l'éditeur (et après tout changement d'heure) : bilan à 16 h 55 exactes + filet de 17 h 30. */
function activerBilan() {
  supprimerDeclencheurs_(['bilanSoir', 'bilanSecours']);
  var t = programmerBilan_();
  ScriptApp.newTrigger('bilanSecours').timeBased().atHour(17).nearMinute(30).everyDays(1).inTimezone(TZ).create();
  Logger.log('Prochain bilan : ' + Utilities.formatDate(t, TZ, 'EEEE dd/MM/yyyy HH:mm'));
  return t;
}

/** Filet de sécurité : si le bilan du jour n'est pas parti (déclencheur perdu), l'envoie et refait la chaîne. */
function bilanSecours(maintenant) {
  var now = maintenant instanceof Date ? maintenant : new Date(), jour = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  try { mensuelAuto_(now); } catch (e) { Logger.log('Situation mensuelle : ' + e); }   // le 27 au soir (Mensuel.gs), avant le bilan : une panne du bilan ne le bloque pas
  var dernier = reglage_('bilan_dernier', ''), res = null;
  if (Utilities.formatDate(now, TZ, 'u') !== '7' && Utilities.formatDate(now, TZ, 'HHmm') >= ('' + BILAN_HEURE + BILAN_MINUTE) &&
      (!dernier || Utilities.formatDate(new Date(dernier), TZ, 'yyyy-MM-dd') !== jour)) res = bilanSoir(now);
  programmerBilan_(now);
  try { noterDates_(now); } catch (e) { /* EJEM Qualité : rattrapé demain à 7 h */ }
  return res;
}

function bilanSoir(maintenant) { return tache_('bilanSoir', function () { return bilanSoir_(maintenant); }); }
function bilanSoir_(maintenant) {
  // Le déclencheur horaire passe un objet « événement » en argument : seule une vraie date (tests) est prise en compte.
  var parDeclencheur = !(maintenant instanceof Date || typeof maintenant === 'string');
  var now = parDeclencheur ? new Date() : new Date(maintenant);
  if (parDeclencheur) { try { programmerBilan_(now); } catch (e) { Logger.log('Reprogrammation du bilan : ' + e); } }
  if (Utilities.formatDate(now, TZ, 'u') === '7') return null;   // dimanche
  var depuis = reglage_('bilan_dernier', '') || new Date(now.getTime() - 86400000).toISOString();
  var ctl = derniersControles_(), debut = debutPointage_(ctl), moisDebut = moisBilan_(debut, jourBilan_(now).slice(0, 7))[0];
  // Une seule lecture d'Odoo : les BL validés depuis le début du graphique mensuel (ou depuis le dernier bilan).
  var lim = new Date(new Date(moisDebut + '-01T00:00:00Z').getTime() - 86400000).toISOString(); if (depuis < lim) lim = depuis;
  var valides = odoo_('stock.picking', 'search_read', [domaineBL_().concat([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(lim)], ['date_done', '<', utcOdoo_(now)]])],
    { fields: ['name', 'partner_id', 'date_done'], order: 'date_done asc' })
    .map(function (p) { return { id: p.id, bl: p.name, client: Array.isArray(p.partner_id) ? p.partner_id[1] : '', date: new Date(isoOdoo_(p.date_done)).toISOString() }; });
  var tous = Object.keys(ctl).map(function (k) { return ctl[k]; }).filter(function (c) { return c.fin >= lim; })
    .map(function (c) { return { id: Number(c.bl_id), bl: c.bl, client: c.client, nom: c.nom, fin: c.fin, statut: c.statut, motif: libelleMotif_(c), lignes: JSON.parse(c.lignes || '[]') }; });
  var mois0 = jourBilan_(now).slice(0, 7), pids = {}, codes = null;
  tous.forEach(function (c) { if (c.fin >= depuis || jourBilan_(c.fin).slice(0, 7) === mois0) c.lignes.forEach(function (l) { if (Number(l.manU)) pids[l.pid] = true; }); });
  try { codes = codesCarton_(Object.keys(pids).map(Number)); } catch (e) { Logger.log('Codes carton du bilan : ' + e); }
  var bloques = [];
  try { bloques = blBloques_(derniersControles_(true), now); } catch (e) { Logger.log('BL bloqués du bilan : ' + e); }
  var chiffres = chiffresBilan_({ depuis: depuis, now: now.toISOString(), debut: debut, valides: valides, controles: tous, codes: codes, bloques: bloques.filter(function (x) { return !estTransfert_(x.bl); }) });
  var lim30 = new Date(now.getTime() - 30 * 86400000).toISOString(), sans = chiffres.sans;
  var s = statsBilan_(tous.filter(function (c) { return c.fin >= lim30; }), depuis);
  var b = { depuis: depuis, jusqua: now.toISOString(), stats: s, chiffres: chiffres, controles: chiffres.controles, sansControle: sans, valides: chiffres.periode.valides, sansCodes: !codes };
  try {
    b.kpi = kpi_(1, now);
  } catch (e) { b.kpi = null; }
  try {
    b.attente = lire_('Inventaires').filter(function (i) { return i.statut === 'en_cours'; }).map(function (i) {
      var ez = etatZones_(i), finies = ez.filter(function (x) { return x.statut === 'terminee'; }).length;
      return { emp: i.emplacement, debut: i.debut, finies: finies, total: ez.length, nom: i.nom, mode: i.mode };
    });
  } catch (e) { b.attente = []; }
  try { b.transferts = transfertsBilan_(depuis, now, bloques.filter(function (x) { return estTransfert_(x.bl); })); } catch (e) { b.transferts = null; Logger.log('Transferts du bilan : ' + e); }
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT), essai = essai_();
  if (dest) MailApp.sendEmail({
    to: dest,
    subject: (essai ? '[ESSAI] ' : '') + (chiffres.alertes.some(function (a) { return a.niveau === 'urgent'; }) ? 'ALERTE – ' : '') + 'Bilan pointage BL du ' + Utilities.formatDate(now, TZ, 'dd/MM/yyyy') + ' – ' +
      (s.tauxJour === null ? 'aucun contrôle' : s.tauxJour + ' % conformes') + ', ' + sans.length + ' BL sans contrôle',
    htmlBody: htmlBilan_(b), attachments: [Utilities.newBlob(htmlBilan_(b, true), 'text/html', 'bilan.html').getAs('application/pdf').setName('Bilan-BL-' + Utilities.formatDate(now, TZ, 'yyyy-MM-dd') + '.pdf')],
    name: 'EJEM Pointage BL'
  });
  setReglage_('bilan_dernier', now.toISOString());
  return b;
}

/** Transferts dépôt → Lac de la période, pour le bilan : pointés, et validés dans Odoo sans pointage. Informatif, hors KPI. */
function transfertsBilan_(depuis, now, bloques) {
  var ctl = derniersControles_(true), vus = {};
  (bloques || []).forEach(function (x) { vus[x.id] = true; });
  var faits = Object.keys(ctl).map(function (k) { return ctl[k]; }).filter(function (c) { return estTransfert_(c.bl) && c.fin >= depuis; })
    .map(function (c) { return { bl: c.bl, date: c.fin, nom: c.nom, statut: c.statut, motif: libelleMotif_(c) }; });
  var sans = odoo_('stock.picking', 'search_read', [domaineTransfert_().concat([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(depuis)], ['date_done', '<', utcOdoo_(now)]])],
    { fields: ['name', 'date_done'], order: 'date_done asc' }).filter(function (p) { return !ctl[p.id] && !vus[p.id]; })
    .map(function (p) { return { bl: p.name, date: isoOdoo_(p.date_done), nom: '', statut: '', motif: '' }; });
  return faits.concat((bloques || []).map(function (x) { return { bl: x.bl, date: x.date, nom: x.nom, statut: 'bloque', motif: texteManque_(x.manque) }; }), sans);
}

/* ===== Bilan.gs ===== */
/**
 * EJEM Stock – bilan du soir du pointage BL : chiffres et mise en page (mail et PDF).
 * En haut : alertes, indicateurs, graphiques. En bas : le détail.
 * Gmail n'affiche ni SVG ni script : les graphiques sont des tableaux colorés, identiques dans le mail et le PDF.
 */

var MODES_BL_ = ['scan', 'mixte', 'main'];
var NOM_MODE_ = { scan: 'Automatique', mixte: 'Mixte', main: 'Manuel' };
var COUL_B_ = { scan: '#009088', mixte: '#e8a317', main: '#8f4a80', sans: '#d9d5d8', rouge: '#b3261e', orange: '#8a5a00', vert: '#1b7a3d', encre: '#26202a', doux: '#5f5863', prune: '#714B67' };
var MOIS_COURT_ = ['Janv.', 'Févr.', 'Mars', 'Avr.', 'Mai', 'Juin', 'Juil.', 'Août', 'Sept.', 'Oct.', 'Nov.', 'Déc.'];
var MOIS_LONG_ = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
var JOURS_FR_ = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
var BILAN_MOIS = 6, BILAN_JOURS = 14;

function jourBilan_(iso) { return Utilities.formatDate(new Date(iso), TZ, 'yyyy-MM-dd'); }

/** BL interne (transfert vers le dépôt ou le siège du Lac) : le client est EJEM. */
function blInterne_(client) { return /(^|[^A-Z])E-?J-?E-?M([^A-Z]|$)/i.test(String(client || '')); }

/** Premier jour de pointage (AAAA-MM-JJ), ou '' : les BL validés avant ne pouvaient pas être pointés. */
function debutPointage_(ctl) {
  var d = '';
  Object.keys(ctl).forEach(function (k) { var f = ctl[k].fin; if (f && (!d || f < d)) d = f; });
  return d ? jourBilan_(d) : '';
}

/** 'scan' (tout scanné), 'mixte' ou 'main' (rien de scanné). */
function modeBilan_(lignes) { var m = modeScan_(lignes); return m === 'scanne' ? 'scan' : m === 'mixte' ? 'mixte' : 'main'; }

/** Les mois du graphique : à partir du début du pointage tant qu'il y en a moins de 6, sinon les 6 derniers. */
function moisBilan_(debut, moisCourant) {
  var n = function (m) { return Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1; };
  var fin = n(moisCourant), d = debut ? Math.min(n(debut), fin) : fin, de = Math.max(d, fin - BILAN_MOIS + 1), l = [];
  for (var i = de; i < de + BILAN_MOIS; i++) l.push(Math.floor(i / 12) + '-' + ('0' + (i % 12 + 1)).slice(-2));
  return l;
}

/** Date de création du premier code-barres hors palette de chaque article : {pid: 'AAAA-MM-JJ HH:MM:SS'}. */
function codesCarton_(pids) {
  var r = {};
  if (!pids.length) return r;
  odoo_('product.uom', 'search_read', [[['barcode', '!=', false], ['product_id', 'in', pids]]], { fields: ['product_id', 'uom_id', 'create_date'] }).forEach(function (x) {
    if (/^\s*palette/i.test(Array.isArray(x.uom_id) ? x.uom_id[1] : '')) return;
    var p = m2o_(x.product_id), d = String(x.create_date || '');
    if (r[p] === undefined || d < r[p]) r[p] = d;
  });
  return r;
}

/**
 * Chiffres du bilan (aucun accès à Google ni à Odoo).
 * d = { depuis, now (ISO), debut (AAAA-MM-JJ), valides: [{id, bl, client, date}], controles: [{id, bl, client, nom, fin, statut, motif, lignes}] (dernier par BL), codes: {pid: date} | null,
 *   bloques: [{id, bl, client, nom, date, manque: [{ref, u, upc}]}] (pas terminés) }
 */
function chiffresBilan_(d) {
  var auj = jourBilan_(d.now), moisC = auj.slice(0, 7), listeMois = moisBilan_(d.debut, moisC);
  var vide = function () { return { scan: 0, mixte: 0, main: 0, n: 0, ok: 0, valides: 0, pointes: 0, tapL: 0, tapC: 0, cartons: 0 }; };
  var mois = {}, jours = {}, per = vide(), pointe = {}, main = {}, aCode = { lignes: 0, bls: {} };
  listeMois.forEach(function (m) { mois[m] = vide(); });
  var jour = function (j) { return jours[j] || (jours[j] = { scan: 0, mixte: 0, main: 0, sans: 0 }); };
  d.controles.forEach(function (c) {
    pointe[c.id] = true;
    c.m = modeBilan_(c.lignes);
    var j = jourBilan_(c.fin), dans = c.fin >= d.depuis, cibles = [mois[j.slice(0, 7)]];
    if (dans) cibles.push(per);
    cibles.forEach(function (x) { if (x) { x[c.m]++; x.n++; if (c.statut === 'conforme') x.ok++; } });
    jour(j)[c.m]++;
    c.nMain = 0; c.nTap = 0; c.tapC = 0;
    c.lignes.forEach(function (l) {
      var upc = Number(l.upc || 0), tap = Number(l.tapU || 0);
      if (tap) { c.nTap++; if (upc) c.tapC += tap / upc; }
      cibles.forEach(function (x) { if (!x) return; if (tap) x.tapL++; if (upc) { x.cartons += Number(l.pointeU || 0) / upc; x.tapC += tap / upc; } });
      if (!Number(l.manU)) return;
      c.nMain++;
      if (j.slice(0, 7) === moisC) { var a = main[l.pid] || (main[l.pid] = { pid: l.pid, ref: l.ref, nom: l.nom, fois: 0 }); a.fois++; }
      // Le code devait exister au moment du pointage (Odoo donne l'heure UTC, comme c.fin).
      if (dans && d.codes && d.codes[l.pid] !== undefined && d.codes[l.pid] <= String(c.fin).replace('T', ' ')) { aCode.lignes++; aCode.bls[c.bl] = true; }
    });
  });
  var sans = [], bloque = {}; (d.bloques || []).forEach(function (x) { bloque[x.id] = true; });
  d.valides.forEach(function (v) {
    var j = jourBilan_(v.date), ok = !!pointe[v.id], cibles = v.date >= d.depuis ? [per] : [];
    if (!d.debut || j >= d.debut) {
      if (mois[j.slice(0, 7)]) cibles.push(mois[j.slice(0, 7)]);
      if (!ok) jour(j).sans++;
    }
    cibles.forEach(function (x) { x.valides++; if (ok) x.pointes++; });
    if (v.date >= d.depuis && !ok) sans.push({ bl: v.bl, client: v.client, date: v.date, interne: blInterne_(v.client), bloque: !!bloque[v.id] });
  });
  var periode = d.controles.filter(function (c) { return c.fin >= d.depuis; }).sort(function (a, b) { return a.fin < b.fin ? -1 : 1; });
  var sansCode = d.codes ? Object.keys(main).map(function (k) { return main[k]; }).filter(function (a) { return d.codes[a.pid] === undefined; })
    .sort(function (a, b) { return b.fois - a.fois || String(a.ref).localeCompare(String(b.ref)); }).slice(0, 5) : [];
  var r = { mois: listeMois.map(function (m) { return { mois: m, v: mois[m] }; }), moisCourant: mois[moisC],
    jours: Object.keys(jours).sort().slice(-BILAN_JOURS).map(function (j) { return { jour: j, v: jours[j] }; }),
    periode: per, controles: periode, sans: sans, bloques: d.bloques || [], sansCode: sansCode, avecCode: { lignes: aCode.lignes, bls: Object.keys(aCode.bls).length } };
  r.alertes = alertesBilan_(r);
  return r;
}

/** « REF-A : 8 cartons ; REF-B : 20 u » (en trop si négatif). */
function texteManque_(l) {
  return (l || []).map(function (x) {
    var a = Math.abs(x.u), c = x.upc ? Math.round(a / x.upc * 100) / 100 : 0;
    return x.ref + (x.u < 0 ? ' : en trop ' : ' : manque ') + (c ? nb_(c) + ' carton' + (c > 1 ? 's' : '') : nb_(a) + ' u');
  }).join(' ; ');
}

/** Anomalies du bilan : [{niveau: 'urgent' | 'suivre', titre, detail}], les urgentes d'abord. */
function alertesBilan_(r) {
  var l = [], s = function (n) { return n > 1 ? 's' : ''; };
  var noms = function (t) { return t.slice(0, 5).map(function (x) { return x.bl + ', ' + x.client; }).join(' ; ') + (t.length > 5 ? ' ; et ' + (t.length - 5) + ' autre' + s(t.length - 5) + ' (voir le détail)' : ''); };
  var nc = r.controles.filter(function (c) { return c.statut !== 'conforme'; });
  var ext = r.sans.filter(function (x) { return !x.interne && !x.bloque; }), int = r.sans.filter(function (x) { return x.interne && !x.bloque; }), blo = r.bloques || [];
  if (blo.length) l.push({ niveau: 'urgent', titre: blo.length + ' BL bloqué' + s(blo.length) + ', chargement incomplet', detail: noms(blo) });
  if (nc.length) l.push({ niveau: 'urgent', titre: nc.length + ' BL non conforme' + s(nc.length), detail: nc.map(function (c) { return c.bl + ', ' + c.client + (c.motif ? ' (' + c.motif + ')' : ''); }).join(' ; ') });
  if (ext.length) l.push({ niveau: 'urgent', titre: ext.length + ' BL client sorti' + s(ext.length) + ' sans pointage', detail: noms(ext) });
  if (r.avecCode.lignes) l.push({ niveau: 'suivre', titre: r.avecCode.lignes + ' ligne' + s(r.avecCode.lignes) + ' tapée' + s(r.avecCode.lignes) + ' à la main alors qu\'un code carton existe dans Odoo',
    detail: r.avecCode.bls + ' BL concerné' + s(r.avecCode.bls) + '. Étiquette absente du carton ou scan non fait.' });
  if (int.length) l.push({ niveau: 'suivre', titre: int.length + ' mouvement' + s(int.length) + ' interne' + s(int.length) + ' sans pointage', detail: noms(int) });
  return l;
}

/* ===================== Mise en page ===================== */

// Sans print-color-adjust, le PDF de Google supprime les couleurs de fond : les graphiques disparaissent.
var CSS_PDF_BILAN_ = '*{-webkit-print-color-adjust:exact;print-color-adjust:exact}.bloc{page-break-inside:avoid}h2{page-break-after:avoid}.bl{white-space:nowrap}';
function pcB_(n, t) { return t ? Math.round(n / t * 100) : null; }
function txtPc_(x) { return x === null || x === undefined ? '–' : x + ' %'; }
function tabB_(c, s) { return '<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;' + (s || '') + '">' + c + '</table>'; }
function titreB_(t, aide) { return '<h2 style="font-size:18px;line-height:1.25;margin:28px 0 4px;color:' + COUL_B_.prune + '">' + esc_(t) + '</h2>' + (aide ? '<p style="margin:0 0 8px;color:' + COUL_B_.doux + ';font-size:14px">' + esc_(aide) + '</p>' : ''); }
function carreB_(c) { return '<span style="display:inline-block;width:11px;height:11px;font-size:1px;line-height:11px;vertical-align:middle;background:' + c + '">&nbsp;</span> '; }

/** Tableau de détail. cols : [[titre, fonction → HTML déjà échappé]]. */
function detailB_(cols, lignes) {
  return tabB_('<tr>' + cols.map(function (c) { return '<th align="left" style="border:0;border-bottom:2px solid ' + COUL_B_.prune + ';background:none;padding:6px 8px 6px 0;font-size:13px;color:' + COUL_B_.doux + '">' + c[0] + '</th>'; }).join('') + '</tr>' +
    lignes.map(function (l) { return '<tr>' + cols.map(function (c) { return '<td valign="top" style="border:0;border-bottom:1px solid #e8e2e6;padding:7px 8px 7px 0;font-size:14px">' + c[1](l) + '</td>'; }).join('') + '</tr>'; }).join(''));
}

function alertesHtml_(alertes) {
  if (!alertes.length) return tabB_('<tr><td style="border:0;background:' + COUL_B_.vert + ';color:#fff;font-size:17px;font-weight:bold;padding:10px 12px">Aucune anomalie</td></tr>', 'margin:14px 0 18px');
  var urgent = alertes.some(function (a) { return a.niveau === 'urgent'; }), c = urgent ? COUL_B_.rouge : COUL_B_.orange;
  return tabB_('<tr><td colspan="2" style="border:0;background:' + c + ';color:#fff;font-size:17px;font-weight:bold;padding:10px 12px">' + (urgent ? 'Alerte : ' : 'À suivre : ') + alertes.length + ' point' + (alertes.length > 1 ? 's' : '') + ' à voir</td></tr>' +
    alertes.map(function (a) {
      var u = a.niveau === 'urgent';
      return '<tr><td width="82" valign="top" style="border:0;padding:10px 0 10px 12px;font-size:13px;font-weight:bold;color:' + (u ? COUL_B_.rouge : COUL_B_.orange) + '">' + (u ? '&#9650; Urgent' : '&#9679; À suivre') + '</td>' +
        '<td style="border:0;padding:10px 12px 10px 6px;font-size:15px"><b>' + esc_(a.titre) + '</b><br><span style="color:' + COUL_B_.doux + ';font-size:14px">' + esc_(a.detail) + '</span></td></tr>';
    }).join(''), 'border:2px solid ' + c + ';margin:14px 0 18px');
}

/** Carte d'un indicateur, comparé à la moyenne du mois. sens : 1 = plus haut est mieux, -1 = plus bas est mieux. */
function carteB_(nom, v, detail, moy, sens) {
  var note = '', c = COUL_B_.doux;
  if (v !== null && moy !== null) {
    var e = v - moy;
    if (Math.abs(e) < 2) note = '= au niveau du mois (' + moy + ' %)';
    else { var mieux = e * sens > 0; c = mieux ? COUL_B_.vert : COUL_B_.rouge; note = (e > 0 ? '&#9650; ' : '&#9660; ') + (mieux ? 'mieux' : 'moins bien') + ' que le mois (' + moy + ' %)'; }
  }
  return '<td width="50%" valign="top" style="border:1px solid #ddd6db;padding:12px 14px"><div style="font-size:14px;color:' + COUL_B_.doux + '">' + nom + '</div>' +
    '<div style="font-size:31px;line-height:1.15;font-weight:bold">' + txtPc_(v) + '</div><div style="font-size:14px">' + detail + '</div>' +
    '<div style="font-size:14px;font-weight:bold;color:' + c + '">' + note + '</div></td>';
}

function barreB_(titre, x) {
  var titreH = '<p style="font-size:14px;margin:0;padding:10px 0 4px"><b>' + titre + '</b> <span style="color:' + COUL_B_.doux + '">' + x.n + ' BL</span></p>';
  if (!x.n) return titreH + '<p style="margin:0;font-size:14px">Aucun BL pointé.</p>';
  return titreH + tabB_('<tr>' + MODES_BL_.filter(function (k) { return x[k]; }).map(function (k) {
    return '<td width="' + pcB_(x[k], x.n) + '%" style="border:0;border-right:2px solid #fff;padding:0;height:24px;font-size:1px;background:' + COUL_B_[k] + '">&nbsp;</td>'; }).join('') + '</tr>', 'table-layout:fixed') +
    '<p style="margin:5px 0 0;font-size:14px">' + MODES_BL_.map(function (k) { return '<span style="white-space:nowrap;margin-right:14px">' + carreB_(COUL_B_[k]) + NOM_MODE_[k] + ' <b>' + pcB_(x[k], x.n) + ' %</b></span>'; }).join(' ') + '</p>';
}

/** Colonnes empilées. l : [{nom, haut (texte au-dessus), parts: [[couleur, valeur]]}], max = valeur pleine hauteur. */
function colonnesB_(l, max) {
  var H = 120;
  return tabB_('<tr>' + l.map(function (x) {
    return '<td align="center" valign="bottom" style="text-align:center;border:0;border-bottom:1px solid #b9b2b8;padding:0 2px;height:' + (H + 22) + 'px;vertical-align:bottom">' + (x.parts ? '<div style="font-size:13px;font-weight:bold;padding-bottom:3px;white-space:nowrap">' + x.haut + '</div>' +
      x.parts.filter(function (p) { return p[1]; }).map(function (p) { return '<div style="height:' + Math.max(3, Math.round(p[1] / max * H)) + 'px;background:' + p[0] + ';border-top:2px solid #fff;max-width:46px;margin:0 auto;font-size:1px;line-height:1px">&nbsp;</div>'; }).join('') : '') + '</td>';
  }).join('') + '</tr><tr>' + l.map(function (x) { return '<td align="center" style="text-align:center;border:0;padding:5px 0 0;font-size:13px;color:' + (x.parts ? COUL_B_.encre : '#8d868b') + '">' + x.nom + '</td>'; }).join('') + '</tr>', 'table-layout:fixed');
}

/** « Scan + quantité » : un scan puis le nombre total tapé. Compté comme scanné, montré à part. */
function tapeB_(p, m, nomMois) {
  if (!m.tapL && !p.tapL) return '';
  var t = function (x) { return '<b>' + nb_(Math.round(x.tapC)) + '</b> carton' + (Math.round(x.tapC) > 1 ? 's' : '') + ' sur ' + nb_(Math.round(x.cartons)) + ' (' + txtPc_(pcB_(x.tapC, x.cartons)) + '), ' + x.tapL + ' ligne' + (x.tapL > 1 ? 's' : ''); };
  return '<p style="margin:8px 0 0;font-size:14px">Scan + quantité tapée (compté comme scanné). Aujourd\'hui : ' + t(p) + '. En ' + nomMois + ' : ' + t(m) + '.</p>';
}

function htmlBilan_(b, pdf) {
  var c = b.chiffres, p = c.periode, m = c.moisCourant, auj = jourBilan_(b.jusqua), nomMois = MOIS_LONG_[Number(auj.slice(5, 7)) - 1];
  var part = function (x, k) { return pcB_(x[k], x.n); };
  var titre = 'Bilan pointage BL du ' + JOURS_FR_[Number(Utilities.formatDate(new Date(b.jusqua), TZ, 'u')) - 1] + ' ' + Utilities.formatDate(new Date(b.jusqua), TZ, 'dd/MM/yyyy');
  var nomM = function (x) { return MOIS_COURT_[Number(x.mois.slice(5, 7)) - 1]; };
  var cols = [['', function (l) { return l[0]; }]].concat(c.mois.map(function (x, i) { return [nomM(x), function (l) { return '<b>' + l[1][i] + '</b>'; }]; }));
  var maxJ = Math.max.apply(null, [1].concat(c.jours.map(function (x) { return x.v.scan + x.v.mixte + x.v.main + x.v.sans; })));
  var haut = '<h1 style="font-size:24px;line-height:1.2;margin:0;color:' + COUL_B_.prune + '">' + titre + '</h1><p style="margin:4px 0 0;color:' + COUL_B_.doux + ';font-size:14px">Du ' + dateFr_(b.depuis) + ' au ' + dateFr_(b.jusqua) + '</p>' +
    (b.sansCodes ? '<p style="font-size:14px;color:' + COUL_B_.rouge + '">Les codes carton n\'ont pas pu être lus dans Odoo : l\'alerte « à la main » n\'est pas calculée aujourd\'hui.</p>' : '') +
    alertesHtml_(c.alertes) +
    tabB_('<tr>' + carteB_('BL pointés', pcB_(p.pointes, p.valides), p.pointes + ' sur ' + p.valides + ' BL validés', pcB_(m.pointes, m.valides), 1) +
      carteB_('BL conformes', pcB_(p.ok, p.n), p.ok + ' sur ' + p.n + ' contrôlés', pcB_(m.ok, m.n), 1) + '</tr><tr>' +
      carteB_('Pointage automatique', part(p, 'scan'), p.scan + ' BL entièrement scannés', part(m, 'scan'), 1) +
      carteB_('Pointage manuel', part(p, 'main'), p.main + ' BL sans aucun scan', part(m, 'main'), -1) + '</tr>') +
    titreB_('Comment les BL ont été pointés') + barreB_('Aujourd\'hui', p) + barreB_(nomMois.charAt(0).toUpperCase() + nomMois.slice(1), m) +
    '<p style="margin:8px 0 0;font-size:13px;color:' + COUL_B_.doux + '">Automatique : tout est scanné. Mixte : scan et saisie à la main. Manuel : rien n\'est scanné.</p>' + tapeB_(p, m, nomMois) +
    '<div class="bloc">' + titreB_('Tendance mois par mois', 'Part de chaque mode sur les BL pointés. Le chiffre au-dessus est la part automatique.') +
    colonnesB_(c.mois.map(function (x) { return { nom: nomM(x), haut: txtPc_(part(x.v, 'scan')), parts: x.v.n ? MODES_BL_.map(function (k) { return [COUL_B_[k], x.v[k] / x.v.n * 100]; }) : null }; }), 100) + '<div style="height:14px"></div>' +
    detailB_(cols, [['BL pointés', c.mois.map(function (x) { return txtPc_(pcB_(x.v.pointes, x.v.valides)); })], ['BL conformes', c.mois.map(function (x) { return txtPc_(pcB_(x.v.ok, x.v.n)); })]]) + '</div><div class="bloc">' +
    titreB_('Jour par jour', 'Nombre de BL sur les ' + BILAN_JOURS + ' derniers jours d\'activité') +
    colonnesB_(c.jours.map(function (x) { return { nom: x.jour.slice(8), haut: x.v.scan + x.v.mixte + x.v.main + x.v.sans, parts: ['sans'].concat(MODES_BL_).map(function (k) { return [COUL_B_[k], x.v[k]]; }) }; }), maxJ) +
    '<p style="margin:8px 0 0;font-size:13px;color:' + COUL_B_.doux + '">' + [['sans', 'Pas pointé']].concat(MODES_BL_.map(function (k) { return [k, NOM_MODE_[k]]; })).map(function (x) { return '<span style="white-space:nowrap;margin-right:14px">' + carreB_(COUL_B_[x[0]]) + x[1] + '</span>'; }).join(' ') + '</p></div>' +
    (c.sansCode.length ? titreB_('Codes carton à créer en premier', 'Articles les plus souvent pointés à la main en ' + nomMois + ', sans code carton dans Odoo') +
      detailB_([['Article', function (a) { return '<b style="word-break:break-word">' + esc_(a.ref) + '</b><br><span style="color:' + COUL_B_.doux + ';font-size:13px">' + esc_(String(a.nom).split(/ — | · /)[0]) + '</span>'; }], ['Fois', function (a) { return '<b>' + a.fois + '</b>'; }]], c.sansCode) : '');
  var nonConf = c.controles.some(function (l) { return l.statut !== 'conforme'; });
  var bas = '<div style="border-top:3px solid ' + COUL_B_.prune + ';margin-top:32px"></div>' +
    (c.bloques.length ? titreB_('Détail : BL bloqués (' + c.bloques.length + ')', 'Le magasinier a voulu terminer, le chargement n\'était pas à 100 % du BL') + detailB_([['BL', function (l) { return '<b class="bl">' + esc_(l.bl) + '</b>'; }], ['Client', function (l) { return esc_(l.client); }], ['Par', function (l) { return esc_(String(l.nom).split(' ')[0]) + '<br>' + dateFr_(l.date); }], ['Il manque', function (l) { return esc_(texteManque_(l.manque)); }]], c.bloques) : '') +
    (c.sans.length ? titreB_('Détail : BL sans pointage (' + c.sans.length + ')') + detailB_([['BL', function (l) { return l.interne ? esc_(l.bl) : '<b>' + esc_(l.bl) + '</b>'; }], ['Client', function (l) { return esc_(l.client) + (l.bloque ? ' <b style="color:' + COUL_B_.rouge + '">(bloqué)</b>' : ''); }], ['Validé le', function (l) { return dateFr_(l.date); }]], c.sans) : '') +
    (c.controles.length ? titreB_('Détail : BL pointés (' + c.controles.length + ')', (nonConf ? '' : 'Tous conformes. ') + '« À la main » = lignes tapées sans scan') +
      detailB_([['BL', function (l) { return '<span class="bl">' + esc_(l.bl) + '</span><br><span style="color:' + COUL_B_.doux + ';font-size:13px">' + dateFr_(l.fin).slice(-5) + '</span>'; }], ['Client', function (l) { return esc_(l.client); }], ['Par', function (l) { return esc_(String(l.nom).split(' ')[0]); }],
        ['Mode', function (l) { return '<span style="white-space:nowrap">' + carreB_(COUL_B_[l.m]) + NOM_MODE_[l.m] + '</span>'; }], ['À la main', function (l) { return l.nMain ? l.nMain + ' / ' + l.lignes.length : '–'; }]].concat(c.controles.some(function (l) { return l.nTap; }) ? [['Scan + quantité', function (l) { return l.nTap ? l.nTap + ' ligne' + (l.nTap > 1 ? 's' : '') + (l.tapC ? '<br>' + nb_(Math.round(l.tapC)) + ' cartons' : '') : '–'; }]] : []).concat(nonConf ? [['Résultat', function (l) { return l.statut === 'conforme' ? 'Conforme' : '<b style="color:' + COUL_B_.rouge + '">Non conforme</b><br>' + esc_(l.motif); }]] : []), c.controles) : '') +
    ((b.transferts || []).length ? titreB_('Transferts vers le Lac (' + b.transferts.length + ')', 'À part : ils ne comptent ni dans les indicateurs, ni dans les scores, ni dans la prime') +
      detailB_([['Transfert', function (l) { return '<span class="bl">' + esc_(l.bl) + '</span>'; }], ['Date', function (l) { return dateFr_(l.date); }], ['Par', function (l) { return esc_(String(l.nom).split(' ')[0] || '–'); }],
        ['Pointage', function (l) { return l.statut === 'conforme' ? 'Conforme' : l.statut === 'bloque' ? '<b style="color:' + COUL_B_.rouge + '">Bloqué</b><br>' + esc_(l.motif) : l.statut ? '<b style="color:' + COUL_B_.rouge + '">Non conforme</b><br>' + esc_(l.motif) : 'Pas pointé'; }]], b.transferts) : '') +
    (c.controles.length || c.sans.length ? '' : '<p>Aucun BL validé ni contrôlé sur la période.</p>') +
    (b.stats.top.length ? titreB_('Articles les plus souvent en écart (30 jours)') + detailB_([['Article', function (a) { return '<b>' + esc_(a.ref) + '</b> ' + esc_(a.nom); }], ['Fois', function (a) { return a.fois; }]], b.stats.top) : '') +
    ((b.attente || []).length ? titreB_('Inventaires non terminés (' + b.attente.length + ')') + detailB_([['Emplacement', function (l) { return esc_(l.emp) + (l.mode === 'reel' ? '' : ' (essai)'); }], ['Commencé le', function (l) { return dateFr_(l.debut); }], ['Zones finies', function (l) { return l.finies + ' / ' + l.total; }],
      ['État', function (l) { return l.finies === l.total ? 'En attente d\'envoi (Terminer non fait)' : 'Comptage en cours'; }]], b.attente) : '') +
    htmlKpi_(b.kpi) + alerteCle_();
  return '<html><head><meta charset="utf-8"><style>' + (pdf ? stylePdf_('bilan', '', essai_()) + 'body{color:' + COUL_B_.encre + '}' + CSS_PDF_BILAN_ : '') + '</style></head><body>' +
    '<div style="' + (pdf ? '' : 'max-width:680px;margin:0 auto;') + 'font-family:Arial,sans-serif;line-height:1.45;color:' + COUL_B_.encre + '">' + (pdf ? bandeauEssai_(essai_()) : '') + haut + bas + '</div></body></html>';
}

/** Indicateurs du mois en cours (réalisé / cible). */
function htmlKpi_(k) {
  if (!k || !k.mois || !k.mois.length) return '';
  var m = k.mois[0], pc = function (x) { return x === null || x === undefined ? '–' : String(x).replace('.', ',') + ' %'; };
  return titreB_('Indicateurs du mois et cibles') + detailB_([['Indicateur', function (d) { return esc_(d.nom); }],
    ['Réalisé', function (d) { var x = m[d.k], ok = x.v !== null && x.cible !== null && x.cible !== undefined ? x.v >= x.cible : null; return '<b style="white-space:nowrap;color:' + (ok === null ? COUL_B_.encre : ok ? COUL_B_.vert : COUL_B_.rouge) + '">' + pc(x.v) + '</b>'; }],
    ['Détail', function (d) { return m[d.k].n + ' / ' + m[d.k].t; }], ['Cible', function (d) { return '<span style="white-space:nowrap">' + pc(m[d.k].cible) + '</span>'; }]], k.def);
}

/* ===== Reception.gs ===== */
/**
 * EJEM Stock – réception fournisseur (fiche FOR-LOG-02, procédure PRO-LOG-01).
 * ------------------------------------------------------------------
 * Le magasinier CONSTATE et documente : fournisseur, fiche C / NC / N/A, photos des documents (facture, BL),
 * et pour chaque produit : l'article Odoo (choisi dans la liste), la quantité totale en unités et 3 photos
 * (étiquette, produit, palette avec l'étiquette EJEM si au moins une palette). L'appli calcule cartons et palettes
 * avec les infos Odoo et signale ce qui manque. Score pondéré de la fiche.
 * v5.4 (20/12/2026, choix de Fares) : le magasinier choisit, après le fournisseur, la réception Odoo attendue
 * (liste des réceptions en attente du fournisseur + validées des 7 derniers jours). À la fin, le PDF est joint
 * tout seul à cette réception. Une fiche faite sans réception est rattachée la nuit si une seule réception du
 * fournisseur a été validée à ± 2 jours. Plus de bouton « Rattacher » dans l'admin ; plus de contrôle qualité Odoo.
 *
 * Odoo : lecture des fournisseurs et des réceptions. Seule écriture possible : en mode RÉEL, une pièce jointe
 * (le PDF) sur la réception Odoo (stock.picking).
 */

var TYPE_RECEPTION_DEPOT = 1;   // « Dépôt principal Sidi sofiène: Réceptions »
var PHOTO_MAX_OCTETS = 4 * 1024 * 1024;
var FOURNISSEURS_CACHE_S = 6 * 3600;

/**
 * Questions figées de la fiche (une nouvelle version = mise à jour de l'appli).
 * Ligne : [clé, libellé, poids, options] ; options :
 *   fix      : actions qui CORRIGENT sur place (NC corrigée = moitié des points perdus)
 *   nb       : le magasinier indique le nombre de cartons touchés → points perdus au PRORATA des cartons reçus
 *   parProduit : le magasinier indique, pour chaque produit, les cartons inscrits sur le BL du fournisseur
 *   defaut   : réponse proposée d'office (le magasinier peut la changer)
 *   alim     : N/A d'office si aucun produit de la fiche n'est un article alimentaire (Odoo)
 *   si       : la ligne n'apparaît que si la ligne nommée est C ou NC (sinon N/A d'office)
 *   aide     : précision affichée sous la question
 * Actions communes à toutes les lignes : Informer l'acheteur, Autre (préciser). Plusieurs actions possibles.
 * v09 (28/12/2026, choix de Fares) : un bip carton et un bip palette par produit, contrôlés avec Odoo, dans le tableau des produits.
 * v08 (20/12/2026, choix de Fares) : pas de refus de marchandise (l'acheteuse évalue), acheteur toujours informé par le mail,
 * bloc transport ajouté, ancienne ligne « quantité par carton conforme au système » fusionnée avec le PCB.
 */
var FICHE_RECEPTION = {
  code: 'FOR-LOG-02', version: '09', procedure: 'PRO-LOG-01', titre: 'Fiche de réception & contrôle',
  blocs: [
    { titre: 'Bloc 0 : transport', aide: 'Regarde le camion avant le déchargement.', lignes: [
      ['b0_camion', 'Camion propre, sans odeur, sans trace de nuisibles', 2, { defaut: 'C', fix: [] }]] },
    { titre: 'Bloc 1 : contrôle de l’étiquetage', aide: 'Regarde l’étiquette collée sur les cartons.', lignes: [
      ['b1_code', 'Code produit', 3, { fix: [['etiquette', 'Étiquette EJEM collée']] }],
      ['b1_qte', 'Quantité par carton conforme au PCB Odoo', 3, { fix: [['etiquette', 'Étiquette EJEM collée']], nb: 'Cartons hors PCB' }],
      ['b1_fab', 'Nom du fabricant', 2, { fix: [['etiquette', 'Étiquette EJEM collée']] }],
      ['b1_cb', 'N° code à barres', 3, { fix: [] }],
      ['b1_cert', 'N° d’attestation sanitaire identique à Odoo', 2, { fix: [], alim: true }]] },
    { titre: 'Bloc 2 : contrôle du produit', aide: 'Ouvre un carton de chaque produit.', lignes: [
      ['b2_sleeve', 'Présence du sleeve / sac à l’intérieur du carton', 1, { fix: [], aide: 'N/A si le produit n’a pas de sleeve. NC si le sleeve manque ou n’est pas conforme (quantité par sleeve changée…).' }],
      ['b2_cbsleeve', 'Code à barres sur le sleeve', 1, { fix: [], si: 'b2_sleeve' }],
      ['b2_etat', 'État du carton (pas de déchirure, poussière, humidité, saleté, dommage)', 2, { fix: [['carton', 'Carton changé'], ['recond', 'Produit reconditionné']], nb: 'Cartons endommagés' }],
      ['b2_qte', 'La quantité reçue est conforme à la facture / au BL', 3, { fix: [['bl', 'Écart noté sur le BL fournisseur']], parProduit: true }]] },
    { titre: 'Bloc 3 : palettisation', aide: 'Compare avec les arrivages précédents.', lignes: [
      ['b3_palette', 'Nombre de cartons par palette conforme à l’ancien stock', 1, { fix: [['palette', 'Palette refaite']] }]] }
  ],
  // Score : C = poids ; NC = points perdus (tous, la moitié si corrigé sur place, ou au prorata des cartons) ; N/A ne compte pas.
  // Couleurs : vert >= 90 %, orange >= 70 %, rouge en dessous.
  seuils: { vert: 90, orange: 70 },
  actions: [['acheteur', 'Informer l’acheteur'], ['autre', 'Autre (préciser)']],
  // Axe d'amélioration proposé au fournisseur pour chaque NC (encadré du PDF et du mail, à partager avec lui).
  ameliorations: {
    b0_camion: 'Livrer avec un camion propre, sans odeur ni trace de nuisibles (nettoyage du plateau avant chargement).',
    b1_code: 'Coller sur chaque carton une étiquette avec le code produit.',
    b1_qte: 'Respecter la quantité par carton convenue (PCB), sans carton incomplet ni vrac.',
    b1_fab: 'Indiquer le nom du fabricant sur l’étiquette de chaque carton.',
    b1_cb: 'Imprimer un code-barres lisible sur chaque carton.',
    b1_cert: 'Indiquer sur l’étiquette le n° d’attestation sanitaire, identique à celui transmis à EJEM.',
    b2_sleeve: 'Conditionner le produit en sleeves / sacs comme convenu, avec la quantité habituelle par sleeve.',
    b2_cbsleeve: 'Imprimer un code-barres sur chaque sleeve / sac.',
    b2_etat: 'Mieux protéger les cartons pendant le transport (cartons plus solides, film, cornières, palettes stables).',
    b2_qte: 'Livrer exactement la quantité inscrite sur le BL et la facture.',
    b3_palette: 'Garder le même nombre de cartons par palette que les livraisons précédentes.'
  },
  // Libellés des lignes des anciennes versions (fiches déjà faites).
  anciennes: { b3_carton: 'Quantité par carton conforme au système (anciens arrivages)' },
  anciennesActions: { etiquette: 'Étiquette ajoutée', achat: 'Signalé à l’achat' }
};

/* ===================== Téléphone ===================== */

/** Début d'une fiche : la fiche, les fournisseurs (Odoo, mis en cache 6 h) et le mode. */
var REC_JOURS_VALIDEES = 7, REC_NUIT_JOURS = 2, REC_NUIT_RECUL = 30;

/** Réceptions Odoo du dépôt pour ce fournisseur : en attente, puis validées depuis 7 jours (sans les retours clients).
 *  Chaque article porte ses infos Odoo et la quantité commandée (unités), pour être proposé d'office au magasinier. */
function receptionsOdooFournisseur_(fid) {
  fid = parseInt(fid, 10);
  if (!fid) return [];
  var base = [['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['partner_id', 'child_of', [fid]]];
  var champs = { fields: ['name', 'origin', 'state', 'scheduled_date', 'date_done', 'partner_id'], order: 'scheduled_date asc', limit: 30 };
  var lot = odooLot_([['stock.picking', 'search_read', [base.concat([['state', 'in', ['assigned', 'confirmed', 'waiting']]])], champs],
    ['stock.picking', 'search_read', [base.concat([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(new Date(Date.now() - REC_JOURS_VALIDEES * 86400000))]])], champs]]);
  var l = lu_(lot[0]).concat(lu_(lot[1])).filter(function (p) { return !/^retour/i.test(String(p.origin || '')); });
  var arts = {}, infos = {};
  if (l.length) {
    var mvs = odoo_('stock.move', 'search_read', [[['picking_id', 'in', l.map(function (p) { return p.id; })], ['state', '!=', 'cancel']]], { fields: ['picking_id', 'product_id', 'product_qty'] });
    var pids = mvs.map(function (mv) { return m2o_(mv.product_id); }).filter(function (id, i, x) { return id && x.indexOf(id) === i; });
    if (pids.length) odoo_('product.product', 'read', [pids], { fields: CHAMPS_ARTICLE }).forEach(function (p) { infos[p.id] = article_(p); });
    mvs.forEach(function (mv) {
      var pk = m2o_(mv.picking_id), pid = m2o_(mv.product_id), la = arts[pk] = arts[pk] || [];
      var a = la.filter(function (x) { return x.pid === pid; })[0], i = infos[pid] || {};
      if (!a) la.push(a = { pid: pid, ref: i.ref || '', nom: i.nom || String((mv.product_id || [])[1] || ''), pcb: i.pcb || 0, upp: i.upp || 0, alim: !!i.alim, att: i.att || '', qte: 0 });
      a.qte += Number(mv.product_qty || 0);
    });
  }
  return l.map(function (p) {
    return { id: p.id, name: p.name, origine: p.origin || '', etat: p.state, prevue: isoOdoo_(p.scheduled_date), validee: p.date_done ? isoOdoo_(p.date_done) : '',
      articles: arts[p.id] || [] };
  });
}

/** Appli : liste des réceptions Odoo du fournisseur choisi (étape 1 bis). */
function recOdoo_(m, q) { return { receptions: receptionsOdooFournisseur_(q.fournisseur_id) }; }

/** Vérifie qu'une réception Odoo appartient bien au dépôt et au fournisseur de la fiche. */
function receptionDeFiche_(pickingId, fid) {
  var id = parseInt(pickingId, 10);
  if (!id) return null;
  var dom = [['id', '=', id], ['picking_type_id', '=', TYPE_RECEPTION_DEPOT]];
  if (parseInt(fid, 10)) dom.push(['partner_id', 'child_of', [parseInt(fid, 10)]]);
  var p = odoo_('stock.picking', 'search_read', [dom], { fields: ['name'] })[0];
  if (!p) throw new Error('Cette réception Odoo n\'est pas une réception de ce fournisseur au dépôt');
  return { id: p.id, name: p.name };
}

/** Joint le PDF de la fiche à la réception Odoo (RÉEL) ou note seulement le lien (ESSAI). Renvoie les champs du journal. */
function joindreFiche_(r, p, blob) {
  var etat = 'essai : lien noté';
  if (!essai_()) {
    try { joindreOdoo_('stock.picking', p.id, blob.getName() || (r.id + '.pdf'), Utilities.base64Encode(blob.getBytes())); etat = 'joint à la réception'; }
    catch (e) { return { odoo: 'erreur : ' + e.message }; }
  }
  return { reception: p.name, reception_id: p.id, rattache_le: new Date().toISOString(), odoo: etat };
}

/**
 * Chaque nuit (appelé par haccpQuotidien) : une fiche des 30 derniers jours sans réception Odoo est rattachée
 * s'il existe UNE seule réception validée du même fournisseur à ± 2 jours, pas déjà liée à une autre fiche.
 */
function rattacherNuit_() {
  var fiches = lire_('Receptions'), prises = {}, faits = [];
  fiches.forEach(function (r) { if (r.reception_id) prises[String(r.reception_id)] = 1; });
  var limite = Date.now() - REC_NUIT_RECUL * 86400000;
  fiches.filter(function (r) { return !r.reception_id && r.fournisseur_id && r.pdf_id && new Date(r.fin).getTime() >= limite; }).forEach(function (r) {
    try {
      var fin = new Date(r.fin).getTime(), j = REC_NUIT_JOURS * 86400000;
      var l = odoo_('stock.picking', 'search_read', [[['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['partner_id', 'child_of', [Number(r.fournisseur_id)]], ['state', '=', 'done'],
        ['date_done', '>=', utcOdoo_(new Date(fin - j))], ['date_done', '<', utcOdoo_(new Date(fin + j))]]], { fields: ['name', 'origin'] })
        .filter(function (p) { return !prises[String(p.id)] && !/^retour/i.test(String(p.origin || '')); });
      if (l.length !== 1) return;
      var ch = joindreFiche_(r, l[0], DriveApp.getFileById(r.pdf_id).getBlob());
      if (!ch.reception_id) return;
      ch.odoo += ' (automatique la nuit)';
      majLigne_('Receptions', 'id', r.id, ch); prises[String(l[0].id)] = 1; faits.push(r.id);
    } catch (e) { /* on réessaie la nuit suivante */ }
  });
  return faits;
}

function recDebut_(m) {
  return { fiche: FICHE_RECEPTION, fournisseurs: fournisseurs_(), essai: essai_() };
}

var CHAMPS_ARTICLE = ['default_code', 'name', 'x_studio_pcb', 'x_studio_unites_par_palette', 'x_studio_article_alimentaire', 'description_sale'];
function article_(p) {
  return { id: p.id, ref: p.default_code || '', nom: p.name || '', pcb: Number(p.x_studio_pcb || 0), upp: Number(p.x_studio_unites_par_palette || 0),
    alim: p.x_studio_article_alimentaire === true, att: attestationTexte_(p.description_sale) };
}
/** N° d'attestation sanitaire attendu, lu dans la description de vente (« ATTESTATION SANITAIRE 2024/034 EA/51/2024 »). */
function attestationTexte_(d) {
  return String(d || '').split(/\r?\n/).filter(function (l) { return /attestation/i.test(l); })
    .map(function (l) { return l.trim().replace(/\s+/g, ' '); }).join(' · ').slice(0, 200);
}

/** Articles déjà reçus de ce fournisseur au dépôt (2 dernières années), les plus fréquents d'abord. */
function recProduits_(m, q) {
  var fid = parseInt(q.fournisseur_id, 10);
  if (!fid) return { produits: [] };
  var c = CacheService.getScriptCache(), k = 'recprod_' + fid, x = c.get(k);
  if (x) return { produits: JSON.parse(x) };
  var pk = odoo_('stock.picking', 'search_read', [[['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['state', '=', 'done'], ['partner_id', 'child_of', fid],
    ['date_done', '>=', utcOdoo_(new Date(Date.now() - 730 * 86400000))]]], { fields: ['id'], order: 'id desc', limit: 300 }).map(function (p) { return p.id; });
  var freq = {};
  if (pk.length) odoo_('stock.move', 'search_read', [[['picking_id', 'in', pk], ['state', '=', 'done']]], { fields: ['product_id'] })
    .forEach(function (mv) { var id = m2o_(mv.product_id); if (id) freq[id] = (freq[id] || 0) + 1; });
  var ids = Object.keys(freq).map(Number);
  var l = ids.length ? odoo_('product.product', 'read', [ids], { fields: CHAMPS_ARTICLE }).map(article_)
    .sort(function (a, b) { return (freq[b.id] - freq[a.id]) || (a.ref < b.ref ? -1 : 1); }) : [];
  try { c.put(k, JSON.stringify(l), 3600); } catch (e) { /* trop gros : relu la prochaine fois */ }
  return { produits: l };
}

/** Recherche dans tout le catalogue des articles achetés (code ou nom). */
function recChercher_(m, q) {
  var mots = motsRecherche_(q.t);
  if (!mots.length) return { produits: [] };
  // Chaque mot peut être dans le code ou le nom ; on prend tout ce qui contient au moins un mot,
  // puis on classe par nombre de mots trouvés (fautes de frappe, _ au lieu d'espace, × au lieu de x…).
  var dom = [['purchase_ok', '=', true]], ou = [];
  mots.forEach(function (w) { ou.push(['default_code', 'ilike', w], ['name', 'ilike', w]); });
  for (var i = 1; i < ou.length; i++) dom.push('|');
  dom = dom.concat(ou);
  var l = odoo_('product.product', 'search_read', [dom], { fields: CHAMPS_ARTICLE, limit: 400, order: 'default_code asc' });
  var compact = normRecherche_(q.t).replace(/ /g, '');
  var note = function (p) {
    var t = normRecherche_((p.default_code || '') + ' ' + (p.name || '')), c = normRecherche_(p.default_code || '').replace(/ /g, ''), n = 0;
    mots.forEach(function (w) { if (t.indexOf(w) >= 0) n++; });
    if (c && (c === compact || c === mots.join(''))) n += 10;          // code exact (espaces, _ et - ignorés)
    return n;
  };
  l.forEach(function (p) { p._n = note(p); });
  l = l.filter(function (p) { return p._n > 0; }).sort(function (a, b) { return (b._n - a._n) || String(a.default_code).localeCompare(String(b.default_code)); });
  var max = l.length ? l[0]._n : 0, seuil = max >= 10 ? 10 : Math.min(max, Math.max(1, mots.length - 2));
  return { produits: l.filter(function (p) { return p._n >= seuil; }).slice(0, 30).map(article_) };
}
function normRecherche_(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[×*]/g, 'x').replace(/[^a-z0-9]+/g, ' ').trim();
}
var MOTS_VIDES_ = ['en', 'de', 'du', 'la', 'le', 'les', 'des', 'et', 'avec', 'pour', 'par', 'un', 'une'];
function motsRecherche_(t) {
  var v = [];
  normRecherche_(t).split(' ').forEach(function (w) {
    if (!w || MOTS_VIDES_.indexOf(w) >= 0 || (w.length < 2 && !/\d/.test(w)) || v.indexOf(w) >= 0) return;
    v.push(w);
  });
  return v.slice(0, 8);
}

/** Infos Odoo des articles de la fiche, relues au moment de la valider. */
function infosArticles_(produits) {
  var ids = []; Object.keys(produits || {}).forEach(function (n) { var id = parseInt(produits[n].pid, 10); if (id && ids.indexOf(id) < 0) ids.push(id); });
  var r = {};
  if (!ids.length) return r;
  var lot = odooLot_([['product.product', 'read', [ids], { fields: CHAMPS_ARTICLE }], demCodes_(ids)]), lignes = lu_(lot[1]);
  lu_(lot[0]).forEach(function (p) { r[p.id] = article_(p); r[p.id].codes = { carton: [], palette: [] }; });
  var tous = conditionnementsDe_(lignes, lu_(odooLot_([demUnites_(lignes.map(function (x) { return m2o_(x.uom_id); }))])[0]));
  // Un sac ou un sleeve dans le carton ne prouve pas le code du carton : il doit porter au moins le PCB (fardeau, sac d'expédition).
  Object.keys(tous).forEach(function (code) {
    var x = tous[code], a = r[x.p]; if (!a) return;
    if (x.k === 'palette' || x.g === 'palette') a.codes.palette.push(code);
    else if (/^\s*carton/i.test(x.n) || (x.u > 1 && x.u >= a.pcb)) a.codes.carton.push(code);
  });
  return r;
}
/** Appli : codes-barres Odoo des articles de la fiche, pour contrôler le bip sur le téléphone. */
function recCodes_(m, q) {
  var infos = infosArticles_((q.pids || []).slice(0, 40).map(function (p) { return { pid: p }; })), r = {};
  Object.keys(infos).forEach(function (p) { r[p] = infos[p].codes; });
  return { codes: r };
}

function fournisseurs_() {
  var c = CacheService.getScriptCache(), k = 'fournisseurs_v1', x = c.get(k);
  if (x) return JSON.parse(x);
  var l = odoo_('res.partner', 'search_read', [[['supplier_rank', '>', 0], ['is_company', '=', true]]], { fields: ['name'], order: 'name asc' })
    .map(function (p) { return { id: p.id, nom: p.name }; });
  try { c.put(k, JSON.stringify(l), FOURNISSEURS_CACHE_S); } catch (e) { /* trop gros pour le cache : relu à chaque fois */ }
  return l;
}

function recIdValide_(id) {
  id = String(id || '');
  if (!/^REC-[0-9]{8}-[0-9]{6}-[A-Za-z0-9]{3,8}$/.test(id)) throw new Error('Fiche inconnue');
  return id;
}

/** Dossier Drive des fiches (créé une fois), et sous-dossier des photos d'une fiche en cours. */
function dossierReceptions_() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('REC_FOLDER_ID');
  if (!id) { id = DriveApp.getFolderById(p.getProperty('FOLDER_ID')).createFolder('Réceptions').getId(); p.setProperty('REC_FOLDER_ID', id); }
  return DriveApp.getFolderById(id);
}
function dossierPhotos_(recId) {
  var p = PropertiesService.getScriptProperties(), k = 'RECPH_' + recId, id = p.getProperty(k);
  if (!id) { id = dossierReceptions_().createFolder(recId + ' (photos)').getId(); p.setProperty(k, id); }
  return DriveApp.getFolderById(id);
}

/** Une photo envoyée dès qu'elle est prise (le téléphone garde seulement la miniature). */
function recPhoto_(m, q) {
  var recId = recIdValide_(q.rec_id);
  if (trouver_('Receptions', 'id', recId)) throw new Error('Cette fiche est déjà terminée');
  var data = String(q.data || '').replace(/^data:image\/\w+;base64,/, '');
  if (!data) throw new Error('Photo vide');
  var octets = Utilities.base64Decode(data);
  if (octets.length > PHOTO_MAX_OCTETS) throw new Error('Photo trop lourde');
  var type = ['doc', 'etiquette', 'produit', 'palette'].indexOf(q.type) >= 0 ? q.type : 'doc';
  var f = dossierPhotos_(recId).createFile(Utilities.newBlob(octets, 'image/jpeg', type + '-' + Date.now() + '.jpg'));
  return { id: f.getId() };
}

/**
 * Fin de la fiche : contrôles, PDF unique (fiche + photos), Drive, mail aux deux adresses.
 * q : { rec_id, debut, fournisseur:{id,nom}, reponses:{cle:{v:'C'|'NC'|'NA', action, texte}}, signalement:'ras'|'anomalie',
 *       remarque, photos:[{id, type, produit}] }
 */
function recTerminer_(m, q) {
  var recId = recIdValide_(q.rec_id), deja = trouver_('Receptions', 'id', recId);
  if (deja) return { id: recId, deja: true, score: deja.score === '' ? null : Number(deja.score), couleur: couleurScore_(deja.score, FICHE_RECEPTION.seuils), signale: !!deja.signalement };
  var v = verifierFiche_(FICHE_RECEPTION, q, infosArticles_(q.produits));
  var picking = q.picking_id ? receptionDeFiche_(q.picking_id, v.fournisseur.id) : null;
  var photos = v.photos.map(function (p) {
    var b = DriveApp.getFileById(p.id).getBlob();
    return { type: p.type, produit: p.produit, data: 'data:image/jpeg;base64,' + Utilities.base64Encode(b.getBytes()) };
  });
  var r = { id: recId, fournisseur_id: v.fournisseur.id || '', fournisseur: v.fournisseur.nom, magasinier_id: m.id, nom: m.nom,
    mode: essai_() ? 'essai' : 'reel', debut: q.debut || new Date().toISOString(), fin: new Date().toISOString(),
    signalement: v.signalement, remarque: v.remarque, nc: v.nc, reponses: JSON.stringify(v.reponses),
    produits: v.produits, docs: v.docs, score: v.score.pct === null ? '' : v.score.pct, points: nombreFr_(v.score.points) + '/' + v.score.max, cartons: v.ctx.cartons, version: FICHE_RECEPTION.version,
    detail: JSON.stringify(v.detail), pdf_id: '', reception: picking ? picking.name : '', reception_id: '', controle_id: '', rattache_le: '', odoo: '' };
  var pdf = pdfReception_(r, photos), erreur = '';
  r.pdf_id = dossierReceptions_().createFile(pdf).getId();
  if (picking) { var ch = joindreFiche_(r, picking, pdf); Object.keys(ch).forEach(function (k) { r[k] = ch[k]; }); if (!ch.reception_id) r.reception = ''; }
  try { mailReception_(r, pdf); } catch (e) { erreur = 'mail non envoyé : ' + e.message; }
  ajouter_('Receptions', r);
  // Les photos sont dans le PDF : le dossier temporaire part à la corbeille (récupérable 30 jours).
  try {
    var pp = PropertiesService.getScriptProperties(), dk = 'RECPH_' + recId, did = pp.getProperty(dk);
    if (did) { DriveApp.getFolderById(did).setTrashed(true); pp.deleteProperty(dk); }
  } catch (e) { /* sans gravité */ }
  return { id: recId, score: v.score.pct, points: nombreFr_(v.score.points) + '/' + v.score.max, couleur: couleurScore_(v.score.pct, FICHE_RECEPTION.seuils),
    signale: !!v.signalement, alertes: v.detail.reduce(function (s, d) { return s + d.alertes.length; }, 0), erreur: erreur,
    reception: r.reception_id ? r.reception : '', odoo: r.odoo };
}

function scoreTexte_(r) { return r.score === '' || r.score === undefined || r.score === null ? 'sans score' : String(r.score).replace('.', ',') + ' %'; }
var COULEURS_SCORE = { vert: '#1e8449', orange: '#d68910', rouge: '#c0392b', gris: '#7f8c8d' };

function sujetReception_(r) {
  return (r.mode !== 'reel' ? '[ESSAI] ' : '') + (r.signalement ? 'À SIGNALER – ' : '') + 'Réception fournisseur ' + r.fournisseur +
    ' terminée, faite par ' + r.nom + ' le ' + Utilities.formatDate(new Date(r.fin), TZ, 'dd/MM/yyyy') + ' – score ' + scoreTexte_(r);
}

/** Codes-barres d'un produit dans le PDF et le mail : bipé, pas bipé, ou pas encore créé dans Odoo. */
function codesTexte_(cb) {
  if (!cb) return '–';
  return cb.att.map(function (k) { return cb.ok.indexOf(k) >= 0 ? '<span style="color:#1e8449">' + k + ' : bipé' + (cb.colle.indexOf(k) >= 0 ? ' (étiquette EJEM collée)' : '') + '</span>' : '<span style="color:#c0392b">' + k + ' : pas bipé' + ((cb.sans || {})[k] ? ' (' + esc_(SANS_BIP[cb.sans[k]] || '') + ')' : '') + '</span>'; })
    .concat(cb.manque.map(function (k) { return k + ' : pas de code dans Odoo'; })).join('<br>') || '–';
}

/** Tableau des produits : article, quantité, cartons, palettes, infos à corriger dans Odoo. */
function tableProduits_(detail) {
  return '<table><tr><th>N°</th><th>Article Odoo</th><th>Quantité (unités)</th><th>Cartons / palettes</th><th>Codes-barres bipés</th><th>À corriger dans Odoo</th></tr>' +
    (detail || []).map(function (d) {
      return '<tr><td>' + d.n + '</td><td>' + (d.libre ? '<b style="color:#c0392b">' + esc_(d.ref) + ' (introuvable)</b>' : '<b>' + esc_(d.ref) + '</b> ' + esc_(d.nom)) + '</td>' +
        '<td style="text-align:right">' + String(d.qte).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + '</td><td>' + esc_(texteColisage_(d)) +
        (d.pcb ? '<br><small>PCB ' + d.pcb + (d.upp ? ' · ' + d.upp + ' u/palette' : '') + '</small>' : '') + '</td><td>' + codesTexte_(d.cb) + '</td>' +
        '<td style="color:#c0392b">' + (d.alertes.length ? d.alertes.map(esc_).join('<br>') : '<span style="color:#1e8449">OK</span>') + '</td></tr>';
    }).join('') + '</table>';
}

function mailReception_(r, pdf) {
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT);
  if (!dest) return;
  var rep = JSON.parse(r.reponses || '{}'), nc = [], detail = JSON.parse(r.detail || '[]');
  var coul = COULEURS_SCORE[couleurScore_(r.score, FICHE_RECEPTION.seuils)];
  var ctx = { cartons: Number(r.cartons || 0) };
  FICHE_RECEPTION.blocs.forEach(function (b) { b.lignes.forEach(function (l) { var x = rep[l[0]]; if (x && x.v === 'NC') nc.push(texteNC_(l, x, ctx, detail) + ' (−' + nombreFr_(perteLigne_(l, x, ctx)) + ' pt)'); }); });
  MailApp.sendEmail({
    to: dest, subject: sujetReception_(r), name: 'EJEM Réception',
    htmlBody: '<p>Réception du fournisseur <b>' + esc_(r.fournisseur) + '</b> terminée par <b>' + esc_(r.nom) + '</b> le ' + dateFr_(r.fin) + '.</p>' +
      '<p style="font-size:16px">Score de la fiche : <b style="color:' + coul + '">' + scoreTexte_(r) + '</b> (' + esc_(r.points || '') + ' points)</p>' +
      (r.signalement ? '<p style="color:#c0392b"><b>À signaler à l\'achat :</b> ' + esc_(r.remarque) + '</p>' : (r.remarque ? '<p>Remarque : ' + esc_(r.remarque) + '</p>' : '')) +
      '<p><b>Produits reçus</b></p>' + tableProduits_(detail).replace(/<table>/, '<table border="1" cellpadding="4" style="border-collapse:collapse;font-size:13px">') +
      (nc.length ? '<p>Points non conformes (l\'acheteur est informé par ce mail) :</p><ul>' + nc.map(function (x) { return '<li>' + esc_(x) + '</li>'; }).join('') + '</ul>' : '') +
      '<p>' + r.docs + ' photo(s) de documents, ' + r.produits + ' produit(s). Tout est dans le PDF joint (' + docIso_('reception').code + ' v' + docIso_('reception').version + ').</p>' +
      (r.reception_id ? '<p>Fiche jointe à la réception Odoo <b>' + esc_(r.reception) + '</b>' + (r.mode !== 'reel' ? ' (mode essai : lien seulement noté)' : '') + '.</p>' :
        '<p><b>Aucune réception Odoo choisie par le magasinier.</b> L\'appli la rattachera cette nuit si une seule réception de ce fournisseur est validée à ± 2 jours ; sinon, glisser ce PDF dans la réception Odoo.</p>') +
      '<p><b>Achat :</b> vérifier les produits avec les documents et les photos, compléter dans Odoo les infos signalées en rouge ; toute NC à traiter devient une alerte qualité (PRO-MAN-02).</p>' +
      ameliorationsHtml_(rep) + (r.mode !== 'reel' ? '<p>Mode ESSAI.</p>' : '') + alerteCle_(),
    attachments: [pdf]
  });
}

/** Actions faites sur une NC, en texte (« Carton changé + Informer l’acheteur », « Autre – … »). */
function libelleAction_(x) {
  var lib = {};
  FICHE_RECEPTION.blocs.forEach(function (b) { b.lignes.forEach(function (l) { ((l[3] || {}).fix || []).forEach(function (a) { lib[a[0]] = a[1]; }); }); });
  FICHE_RECEPTION.actions.forEach(function (a) { lib[a[0]] = a[1]; });
  Object.keys(FICHE_RECEPTION.anciennesActions).forEach(function (k) { if (!lib[k]) lib[k] = FICHE_RECEPTION.anciennesActions[k]; });
  return actionsNC_(x).map(function (a) { return a === 'autre' ? 'Autre' + (x.texte ? ' – ' + x.texte : '') : lib[a] || a; }).join(' + ') ||
    (x && x.texte ? x.texte : '');
}
/** Détail d'une NC : cartons touchés, cartons BL / reçus par produit, actions. */
function texteNC_(l, x, ctx, detail) {
  var o = l[3] || {}, t = l[1] + ' : ';
  if (o.nb && x.nb) t += x.nb + ' carton(s) sur ' + (ctx.cartons || '?') + ', ';
  if (o.parProduit && x.bl) t += (detail || []).map(function (d) { return (d.ref || ('produit ' + d.n)) + ' : ' + (d.cartons === null ? '?' : d.cartons) + ' carton(s) reçu(s) / ' + (x.bl[d.n] === undefined ? '?' : x.bl[d.n]) + ' sur le BL'; }).join(' ; ') + ', ';
  return t + libelleAction_(x) + (corrigeSurPlace_(l, x) && !o.nb ? ' (corrigé sur place)' : '');
}
/** Encadré « Axes d'amélioration pour le fournisseur » : une ligne par contrôle non conforme. */
function ameliorationsHtml_(rep) {
  var l = [];
  FICHE_RECEPTION.blocs.forEach(function (b) { b.lignes.forEach(function (x) { if ((rep[x[0]] || {}).v === 'NC' && FICHE_RECEPTION.ameliorations[x[0]]) l.push([x[1], FICHE_RECEPTION.ameliorations[x[0]]]); }); });
  if (!l.length) return '';
  return '<div style="border:2px solid #714B67;padding:6px 10px;margin:8px 0;page-break-inside:avoid"><b>Axes d’amélioration pour le fournisseur</b><ul style="margin:2px 0">' +
    l.map(function (x) { return '<li><b>' + esc_(x[0]) + '</b> : ' + esc_(x[1]) + '</li>'; }).join('') + '</ul></div>';
}
function reglesHtml_() {
  var F = FICHE_RECEPTION, poids = [];
  F.blocs.forEach(function (b) { b.lignes.forEach(function (x) { poids.push(esc_(x[1]) + ' (' + x[2] + ')'); }); });
  return '<div style="border:1px solid #999;padding:6px 10px;margin:8px 0;font-size:11px;page-break-inside:avoid"><b>Règles de calcul du score (FOR-LOG-02 v' + F.version + ')</b><ul style="margin:2px 0">' +
    '<li>Chaque critère vaut un nombre de points (entre parenthèses) : ' + poids.join(' ; ') + '.</li>' +
    '<li>Conforme (C) = tous les points. Non conforme (NC) = tous les points perdus ; la moitié seulement si le défaut a été corrigé sur place à la réception.</li>' +
    '<li>État du carton et quantité par carton (PCB) : les points perdus sont au prorata des cartons concernés (ex. 1 carton abîmé sur 40, critère à 2 points : −0,05 point).</li>' +
    '<li>N/A (non applicable) ne compte pas et ne baisse pas le score. Score = points obtenus ÷ points possibles.</li>' +
    '<li>Vert ≥ ' + F.seuils.vert + ' % ; orange de ' + F.seuils.orange + ' à ' + F.seuils.vert + ' % ; rouge sous ' + F.seuils.orange + ' %. Une réception est conforme si son score est d’au moins ' + SEUIL_RECEPTION_CONFORME + ' %.</li></ul></div>';
}
function nombreFr_(n) { return String(Math.round(Number(n || 0) * 100) / 100).replace('.', ','); }

function pdfReception_(r, photos) {
  var F = FICHE_RECEPTION, rep = JSON.parse(r.reponses || '{}'), essai = r.mode !== 'reel', ctx = { cartons: Number(r.cartons || 0) };
  var detail0 = JSON.parse(r.detail || '[]');
  var coche = function (x, v) { return '<td style="text-align:center;width:38px">' + (x && x.v === v ? '<b>X</b>' : '') + '</td>'; };
  var fiche = F.blocs.map(function (b) {
    return '<tr><th colspan="7" style="background:#e9e2e7">' + esc_(b.titre) + '</th></tr>' + b.lignes.map(function (l) {
      var x = rep[l[0]] || {}, w = l[2] || 1, pts = x.v === 'C' ? w + '/' + w : x.v === 'NC' ? '<b style="color:#c0392b">' + nombreFr_(w - perteLigne_(l, x, ctx)) + '/' + w + '</b>' : '–';
      var info = x.v === 'NC' ? texteNC_(l, x, ctx, detail0).slice(l[1].length + 3) : x.auto === 'alim' ? 'aucun article alimentaire' : x.auto === 'si' ? 'pas de sleeve' : '';
      return '<tr><td>' + esc_(l[1]) + '</td><td style="text-align:center">' + w + '</td>' + coche(x, 'NA') + coche(x, 'C') + coche(x, 'NC') +
        '<td style="text-align:center">' + pts + '</td><td>' + esc_(info) + '</td></tr>';
    }).join('');
  }).join('');
  var img = function (p, larg) { return '<img src="' + p.data + '" style="width:' + larg + ';max-height:230px;object-fit:contain;border:1px solid #ccc">'; };
  var docs = photos.filter(function (p) { return p.type === 'doc'; });
  var nums = {}; photos.forEach(function (p) { if (p.type !== 'doc') nums[p.produit] = true; });
  var detail = JSON.parse(r.detail || '[]'), parN = {}; detail.forEach(function (d) { parN[d.n] = d; });
  var coul = COULEURS_SCORE[couleurScore_(r.score, F.seuils)];
  var produits = Object.keys(nums).map(Number).sort(function (a, b) { return a - b; }).map(function (n) {
    var l = photos.filter(function (p) { return p.type !== 'doc' && p.produit === n; });
    var cell = function (t, lib) { var p = l.filter(function (x) { return x.type === t; })[0]; return '<td style="width:33%;vertical-align:top;border:none">' + lib + '<br>' + (p ? img(p, '100%') : '<i>pas de photo (moins d\'une palette)</i>') + '</td>'; };
    var d = parN[n];
    return '<div style="page-break-inside:avoid"><h2>Produit ' + n + (d ? ' : ' + esc_(d.ref) + ' ' + esc_(d.nom || '') : '') + '</h2>' +
      (d ? '<p>' + String(d.qte) + ' unités · ' + esc_(texteColisage_(d)) + (d.alertes.length ? '<br><span style="color:#c0392b">' + d.alertes.map(esc_).join(' · ') + '</span>' : '') + '</p>' : '') + '<table style="border:none"><tr>' +
      cell('etiquette', 'Étiquette') + cell('produit', 'Produit') + cell('palette', 'Palette (étiquette EJEM)') + '</tr></table></div>';
  }).join('');
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('reception', r.nom, essai) + '</style></head><body>' + bandeauEssai_(essai) +
    '<p><span class="k"><b>Fournisseur :</b> ' + esc_(r.fournisseur) + '</span><span class="k"><b>Magasinier :</b> ' + esc_(r.nom) + '</span>' +
    '<span class="k"><b>Date :</b> ' + dateFr_(r.fin) + '</span><span class="k"><b>Fiche :</b> ' + esc_(r.id) + '</span></p>' +
    '<p style="font-size:15pt;margin:6px 0"><b>Score : <span style="color:' + coul + '">' + scoreTexte_(r) + '</span></b> <small>(' + esc_(r.points || '') +
    ' points ; C = poids ; NC = tous les points perdus, la moitié si corrigé sur place, au prorata des cartons pour l\'état du carton et le PCB ; N/A non compté ; vert ≥ ' + F.seuils.vert + ' %, orange ≥ ' + F.seuils.orange + ' %, rouge en dessous)</small></p>' +
    '<table><thead><tr><th>Contrôles</th><th>Poids</th><th>N/A</th><th>C</th><th>NC</th><th>Points</th><th>Détail et actions (si NC)</th></tr></thead>' + fiche + '</table>' + attestationsPdf_(detail0) + pourquoiScore_(F, rep, r) +
    (r.signalement ? '<p style="color:#c0392b"><b>À signaler à l\'achat :</b> ' + esc_(r.remarque) + '</p>' : (r.remarque ? '<p><b>Remarque :</b> ' + esc_(r.remarque) + '</p>' : '')) +
    '<h2>Produits reçus</h2>' + tableProduits_(detail) +
    '<table><tr><th>Décision de l\'achat (dans Odoo, contrôle qualité de la réception)</th><th>Visa magasinier</th></tr>' +
    '<tr><td style="height:40px">Réussite / Échec et consignes : voir Odoo</td><td>' + esc_(r.nom) + ' (connecté par code personnel)</td></tr></table>' + ameliorationsHtml_(rep) + reglesHtml_() +
    '<div style="page-break-before:always"></div><h2>Documents (facture, BL fournisseur)</h2>' +
    docs.map(function (p) { return '<div style="page-break-inside:avoid;margin-bottom:8px">' + img(p, '90%').replace('max-height:230px', 'max-height:820px') + '</div>'; }).join('') +
    '<div style="page-break-before:always"></div>' + produits + '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'reception.html').getAs('application/pdf')
    .setName('Reception-' + String(r.fournisseur).replace(/[^\w]+/g, '-').slice(0, 40) + '-' + Utilities.formatDate(new Date(r.fin), TZ, 'yyyy-MM-dd') + (essai ? '-ESSAI' : '') + '.pdf');
}

/** N° d'attestation attendus (Odoo) pour les articles alimentaires de la fiche. */
function attestationsPdf_(detail) {
  var l = (detail || []).filter(function (d) { return d.alim; });
  if (!l.length) return '';
  return '<p style="font-size:9pt"><b>N° d’attestation attendus (Odoo) :</b> ' + l.map(function (d) { return esc_(d.ref) + ' : ' + (d.att ? esc_(d.att) : '<span style="color:#c0392b">aucun n° dans Odoo</span>'); }).join(' · ') + '</p>';
}

/** Encadré « Pourquoi ce score » : calcul pas à pas et points perdus. */
function pourquoiScore_(F, rep, r) {
  var ctx = { cartons: Number(r.cartons || 0) }, detail = JSON.parse(r.detail || '[]'), tot = 0, max = 0, perdus = [], na = [];
  F.blocs.forEach(function (b) { b.lignes.forEach(function (l) {
    var x = rep[l[0]] || {}, p = Number(l[2] || 1);
    if (x.v === 'C') { tot += p; max += p; } else if (x.v === 'NC') { var pe = perteLigne_(l, x, ctx); max += p; tot += p - pe; perdus.push([texteNC_(l, x, ctx, detail), pe]); } else na.push(l[1]);
  }); });
  tot = Math.round(tot * 100) / 100;
  if (!max) return '<div style="border:2px solid #999;padding:6px 10px;margin:8px 0"><b>Pourquoi ce score ?</b> Toutes les lignes sont en N/A : pas de score.</div>';
  var pct = Math.round(tot * 1000 / max) / 10;
  return '<div style="border:2px solid ' + COULEURS_SCORE[couleurScore_(pct, F.seuils)] + ';padding:6px 10px;margin:8px 0;page-break-inside:avoid">' +
    '<b>Pourquoi ce score ?</b><br>Points obtenus ' + nombreFr_(tot) + ' sur ' + max + ' points possibles = ' + nombreFr_(tot) + ' ÷ ' + max + ' = <b>' + String(pct).replace('.', ',') + ' %</b>.' +
    (perdus.length ? '<br>Points perdus (' + nombreFr_(max - tot) + ') :<ul style="margin:2px 0">' + perdus.map(function (x) {
      return '<li>' + esc_(x[0]) + ' : −' + nombreFr_(x[1]) + ' point' + (x[1] > 1 ? 's' : '') + '</li>'; }).join('') + '</ul>'
      : '<br>Aucun point perdu : tout est conforme. ') +
    (na.length ? '<small>Non comptés (N/A, ne baissent pas le score) : ' + na.map(esc_).join(', ') + '.</small>' : '') + '</div>';
}

/* ===================== Admin : journal et téléchargement ===================== */

function receptionsListe_() {
  return lire_('Receptions').map(function (r) {
    return { id: r.id, fournisseur: r.fournisseur, fournisseur_id: r.fournisseur_id, nom: r.nom, fin: r.fin, mode: r.mode, signalement: r.signalement,
      nc: Number(r.nc || 0), produits: Number(r.produits || 0), docs: Number(r.docs || 0), remarque: r.remarque,
      score: r.score === '' || r.score === undefined ? null : Number(r.score), points: r.points || '', couleur: couleurScore_(r.score, FICHE_RECEPTION.seuils),
      alertes: (function () { try { return JSON.parse(r.detail || '[]').reduce(function (s, d) { return s + d.alertes.length; }, 0); } catch (e) { return 0; } })(),
      reception: r.reception, rattache_le: r.rattache_le, odoo: r.odoo, ncs: lignesNC_(r.reponses) };
  }).reverse();
}
/** Libellés des contrôles non conformes d'une fiche (pour les points faibles par fournisseur). */
function lignesNC_(reponses) {
  var rep = {}, l = [];
  try { rep = JSON.parse(reponses || '{}'); } catch (e) { return l; }
  FICHE_RECEPTION.blocs.forEach(function (b) { b.lignes.forEach(function (x) { if ((rep[x[0]] || {}).v === 'NC') l.push(x[1]); }); });
  Object.keys(FICHE_RECEPTION.anciennes).forEach(function (k) { if ((rep[k] || {}).v === 'NC') l.push(FICHE_RECEPTION.anciennes[k]); });
  return l;
}

function adminPdfReception(cle, id) {
  admin_(cle);
  var r = trouver_('Receptions', 'id', id);
  if (!r || !r.pdf_id) throw new Error('Fiche introuvable');
  var b = DriveApp.getFileById(r.pdf_id).getBlob();
  return { nom: b.getName() || (id + '.pdf'), base64: Utilities.base64Encode(b.getBytes()) };
}

var ZIP_MAX_OCTETS = 15 * 1024 * 1024;
/**
 * Téléchargement des fiches choisies dans l'admin (filtres Fournisseur, Année, Mois) : ZIP des PDF par parts
 * d'environ 15 Mo. ids = fiches dans l'ordre de l'écran ; debut = première fiche de cette part.
 * Renvoie { nom, base64, n, suivant } (suivant = index de la part suivante, ou null).
 */
function adminZipReceptions(cle, ids, debut, titre) {
  admin_(cle);
  ids = (ids || []).map(String); debut = Math.max(0, parseInt(debut, 10) || 0);
  if (!ids.length) throw new Error('Aucune fiche à télécharger');
  var par = {}; lire_('Receptions').forEach(function (r) { par[r.id] = r; });
  var blobs = [], taille = 0, i = debut, noms = {};
  for (; i < ids.length; i++) {
    var r = par[ids[i]];
    if (!r || !r.pdf_id) continue;
    var b = DriveApp.getFileById(r.pdf_id).getBlob(), n = b.getBytes().length;
    if (blobs.length && taille + n > ZIP_MAX_OCTETS) break;
    var nom = b.getName() || (r.id + '.pdf');
    if (noms[nom]) nom = nom.replace(/\.pdf$/i, '') + '-' + r.id + '.pdf';
    noms[nom] = 1; b.setName(nom); blobs.push(b); taille += n;
  }
  if (!blobs.length) throw new Error('Aucun PDF trouvé pour ces fiches');
  var part = Math.floor(debut) === 0 && i >= ids.length ? '' : '-part' + (debut + 1) + '-' + i;
  var base = String(titre || 'Receptions').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'Receptions';
  var zip = Utilities.zip(blobs, base + part + '.zip');
  return { nom: base + part + '.zip', base64: Utilities.base64Encode(zip.getBytes()), n: blobs.length, suivant: i < ids.length ? i : null };
}

/**
 * Efface complètement une fiche (erreur du magasinier, à refaire) : ligne du journal supprimée (donc hors scores et KPI),
 * PDF et éventuel dossier photos mis à la corbeille Drive. Un PDF déjà joint dans Odoo (mode réel) y reste.
 */
function adminSupprimerReception(cle, id) {
  admin_(cle);
  var r = trouver_('Receptions', 'id', id);
  if (!r) throw new Error('Fiche introuvable');
  try { if (r.pdf_id) DriveApp.getFileById(r.pdf_id).setTrashed(true); } catch (e) { /* déjà supprimé à la main */ }
  try {
    var pp = PropertiesService.getScriptProperties(), dk = 'RECPH_' + id, did = pp.getProperty(dk);
    if (did) { DriveApp.getFolderById(did).setTrashed(true); pp.deleteProperty(dk); }
  } catch (e) { /* sans gravité */ }
  supprimerLigne_('Receptions', 'id', id);
  return adminDonnees(cle);
}


/* ===== Kpi.gs ===== */
/**
 * EJEM Stock – indicateurs (KPI) calculés par l'appli, cibles fixées dans la page admin, journal des pointages.
 * Lecture seule dans Odoo.
 */

function moisDe_(iso) { return Utilities.formatDate(new Date(iso), TZ, 'yyyy-MM'); }

/** Les n derniers mois (le plus récent en premier) : ['2026-12', '2026-11', …] */
function derniersMois_(n, maintenant) {
  var d = maintenant ? new Date(maintenant) : new Date(), l = [];
  var a = Number(Utilities.formatDate(d, TZ, 'yyyy')), m = Number(Utilities.formatDate(d, TZ, 'MM'));
  for (var i = 0; i < n; i++) { l.push(a + '-' + ('0' + m).slice(-2)); m--; if (!m) { m = 12; a--; } }
  return l;
}

function cibles_() { try { return JSON.parse(reglage_('kpi_cibles', '{}')) || {}; } catch (e) { return {}; } }

/** KPI des n derniers mois, avec la cible en vigueur à la fin de chaque mois. */
function kpi_(n, maintenant) {
  var mois = derniersMois_(n || 6, maintenant), debut = utcOdoo_(new Date(mois[mois.length - 1] + '-01T00:00:00Z').getTime() - 86400000);
  var parMois = {}; mois.forEach(function (m) { parMois[m] = { bl: [], rec: 0, fiches: 0, scores: [] }; });
  // Les BL sortis avant le tout premier jour de pointage, et les réceptions d'avant la première fiche réelle, ne comptent pas : l'outil n'existait pas encore.
  var erreurs = [], ctl = derniersControles_(), premier = debutPointage_(ctl), recDepuis = debutReception_();
  try {
    var lot = odooLot_([['stock.picking', 'search_read', [domaineBL_().concat([['state', '=', 'done'], ['date_done', '>=', debut]])], { fields: ['date_done'] }],
      ['stock.picking', 'search_read', [[['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['state', '=', 'done'], ['date_done', '>=', debut]]], { fields: ['date_done'] }]]);
    lu_(lot[0])
      .forEach(function (p) { var iso = isoOdoo_(p.date_done), m = parMois[moisDe_(iso)]; if (m && jourBilan_(iso) >= premier) m.bl.push({ id: p.id }); });
    lu_(lot[1])
      .forEach(function (p) { var iso = isoOdoo_(p.date_done), m = parMois[moisDe_(iso)]; if (m && jour_(iso) >= recDepuis) m.rec++; });
  } catch (e) { erreurs.push('Odoo : ' + e.message); }
  lire_('Receptions').forEach(function (r) { var m = parMois[moisDe_(r.fin)]; if (m) { if (r.fin && jour_(r.fin) >= recDepuis) m.fiches++; if (r.score !== '' && r.score !== undefined) m.scores.push(Number(r.score)); } });
  var controles = Object.keys(ctl).map(function (k) { var c = ctl[k]; return { bl_id: Number(c.bl_id), statut: c.statut, fin: c.fin, lignes: JSON.parse(c.lignes || '[]'), mois: moisDe_(c.fin) }; });
  var couverture = null;
  try { couverture = couvertureInventaire_(); } catch (e) { erreurs.push('Couverture inventaire : ' + e.message); }
  var cib = cibles_();
  var lignes = mois.map(function (m, i) {
    var x = parMois[m];
    var r = kpiMois_({ mois: m, blValides: x.bl, controles: controles.filter(function (c) { return c.mois === m; }), receptionsOdoo: x.rec, fiches: x.fiches, scores: x.scores,
      couverture: i === 0 ? couverture : null });
    var fin = m + '-31';
    KPI_DEF.forEach(function (d) { r[d.k].cible = cibleA_(cib[d.k], fin); });
    return r;
  });
  return { def: KPI_DEF, mois: lignes, cibles: cib, erreurs: erreurs };
}

/** Articles en stock (SS1, SS2, SS2 BIS, SS3) et combien ont été comptés avec l'appli depuis moins de 90 jours. */
function couvertureInventaire_() {
  var ids = {};
  odoo_('stock.quant', 'search_read', [[['location_id', 'in', EMPLACEMENTS.map(function (z) { return z.id; })], ['quantity', '>', 0]]], { fields: ['product_id'] })
    .forEach(function (q) { ids[m2o_(q.product_id)] = true; });
  var lim = Utilities.formatDate(new Date(Date.now() - NON_COMPTE_JOURS * 86400000), TZ, 'yyyy-MM-dd'), vus = {};
  lire_('DernierComptage').forEach(function (d) { if (ids[d.pid] && String(d.date).slice(0, 10) >= lim) vus[d.pid] = true; });
  return { comptes: Object.keys(vus).length, total: Object.keys(ids).length };
}

/** Jauges de l'équipe pour l'accueil du téléphone (mode production seulement), mois en cours, gardées 30 min. */
var JAUGES_EQUIPE = [['k1', 'BL pointés'], ['k3', 'Cartons scannés'], ['k4', 'Réceptions avec fiche'], ['k6', 'Inventaire à jour']];
function jaugesEquipe_() {
  var c = CacheService.getScriptCache(), x = c.get('jauges_v1');
  if (x) return JSON.parse(x);
  var l = null;
  try {
    var m = kpi_(1).mois[0];
    l = JAUGES_EQUIPE.map(function (j) { return { k: j[0], nom: j[1], v: m[j[0]].v, cible: m[j[0]].cible }; });
    c.put('jauges_v1', JSON.stringify(l), 1800);
  } catch (e) { l = null; }
  return l;
}

function adminKpi(cle, n) { admin_(cle); return kpi_(Math.min(12, Number(n) || 6)); }

/** Nouvelle cible pour un KPI (en %), datée d'aujourd'hui : l'historique est gardé pour l'audit. */
function adminCible(cle, k, v) {
  admin_(cle);
  if (!KPI_DEF.filter(function (d) { return d.k === k; }).length) throw new Error('Indicateur inconnu');
  v = Number(String(v).replace(',', '.'));
  if (!isFinite(v) || v < 0 || v > 100) throw new Error('Cible entre 0 et 100 %');
  var c = cibles_(), auj = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  c[k] = (c[k] || []).filter(function (x) { return x.d !== auj; }).concat([{ d: auj, v: v }]);
  setReglage_('kpi_cibles', JSON.stringify(c));
  return kpi_(6);
}

/**
 * Journal des pointages des n derniers jours : chaque BL du dépôt validé dans Odoo (pointé ou non) et chaque contrôle,
 * avec le mode : pas pointé, scanné, à la main, mixte.
 */
function adminJournalBL(cle, jours) {
  admin_(cle);
  jours = Math.min(90, Number(jours) || 7);
  var depuis = new Date(Date.now() - jours * 86400000);
  var ctl = lire_('Controles').filter(function (c) { return c.fin >= depuis.toISOString(); });
  var vus = {}, l = ctl.map(function (c) {
    vus[c.bl_id] = true;
    var lignes = JSON.parse(c.lignes || '[]');
    return { id: c.id, date: c.fin, bl: c.bl, client: c.client, nom: c.nom, mode: modeScan_(lignes), tape: lignes.filter(function (x) { return Number(x.tapU); }).length, statut: c.statut,
      motif: libelleMotif_(c), essai: c.mode !== 'reel', pdf: true };
  });
  var erreur = '', tous = derniersControles_();
  try {
    odoo_('stock.picking', 'search_read', [domaineBL_().concat([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(depuis)]])], { fields: ['name', 'partner_id', 'date_done'] })
      .forEach(function (p) {
        if (vus[p.id] || tous[p.id]) return;
        l.push({ id: '', date: isoOdoo_(p.date_done), bl: p.name, client: Array.isArray(p.partner_id) ? p.partner_id[1] : '', nom: '', mode: 'pas_pointe', statut: '', motif: '', essai: false, pdf: false });
      });
  } catch (e) { erreur = e.message; }
  l.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  return { lignes: l, erreur: erreur, produitsMain: produitsMainAvecCode_() };
}

/** Produits pointés à la main, avec l'état actuel de leur code carton dans Odoo. */
function produitsMainAvecCode_() {
  var l = produitsMain_(lire_('Controles').map(function (c) { return { fin: c.fin, lignes: JSON.parse(c.lignes || '[]') }; }));
  if (!l.length) return l;
  var codes = {};
  try {
    var cond = conditionnements_(l.map(function (x) { return x.pid; }));
    Object.keys(cond).forEach(function (k) { if (cond[k].k === 'carton') (codes[cond[k].p] = codes[cond[k].p] || []).push(k); });
  } catch (e) { return l; }
  l.forEach(function (x) { x.codes = codes[x.pid] || []; });
  return l;
}

/* ===== Verif.gs ===== */
/**
 * EJEM Inventaire – vérificateur de code-barres (lecture seule).
 * Un code scanné → l'article, les unités de ce code, tous ses conditionnements, sa photo
 * et les emplacements (noms seulement) où Odoo le range.
 */

function verifier_(m, q) {
  var code = String(q.code || '').trim();
  if (!code) throw new Error('Scanne un code-barres');
  var type = 'conditionnement', pid = null, scan = null;
  var kw = { fields: ['product_id', 'uom_id', 'barcode'], limit: 1 };
  var lot = odooLot_([['product.uom', 'search_read', [[['barcode', '=', code]]], kw], ['product.uom', 'search_read', [[['barcode', '=ilike', code]]], kw],
    ['product.product', 'search_read', [[['barcode', '=', code]]], { fields: ['id'], limit: 1, context: { active_test: false } }]]);
  var c = lu_(lot[0])[0] || lu_(lot[1])[0];
  if (c) { pid = m2o_(c.product_id); scan = { uom: m2o_(c.uom_id) }; }
  else {
    var p0 = lu_(lot[2])[0];
    if (!p0) return { trouve: false, code: code };
    pid = p0.id; type = 'article';
  }
  // uom_ids : les conditionnements de la fiche produit, lus à travers l'article ; lus à part, sans les unités archivées.
  lot = odooLot_([['product.product', 'read', [[pid]], { fields: ['default_code', 'name', 'x_studio_pcb', 'x_studio_unites_par_palette', 'image_128', 'barcode', 'active'], context: { active_test: false } }],
    ['product.uom', 'search_read', [[['product_id', '=', pid]]], { fields: ['uom_id', 'barcode'] }],
    ['stock.quant', 'search_read', [[['product_id', '=', pid], ['location_id.usage', '=', 'internal'], ['quantity', '>', 0]]], { fields: ['location_id'] }],
    ['product.product', 'read', [[pid]], { fields: ['uom_ids'] }]]);
  var p = lu_(lot[0])[0], codes = lu_(lot[1]), quants = lu_(lot[2]), fiche = lu_(lot[3])[0] || {}, uoms = {};
  lu_(odooLot_([demUnites_((fiche.uom_ids || []).concat(codes.map(function (x) { return m2o_(x.uom_id); })))])[0]).forEach(function (u) { uoms[u.id] = u; });
  var codeDe = {}; codes.forEach(function (x) { if (x.barcode) codeDe[m2o_(x.uom_id)] = x.barcode; });
  var conds = Object.keys(uoms).map(function (id) {
    var u = uoms[id], nom = String(u.name || '');
    return { nom: nom, u: Number(u.factor || 0), code: codeDe[id] || '', palette: /^\s*palette/i.test(nom), scanne: !!(scan && scan.uom === Number(id)) };
  }).sort(function (a, b) { return a.u - b.u; });
  var unites = type === 'article' ? 1 : ((uoms[scan.uom] || {}).factor || 0);
  var nomScan = type === 'article' ? 'Unité (code de l\'article)' : String((uoms[scan.uom] || {}).name || '');
  var emp = [];
  quants.forEach(function (x) {
    var n = Array.isArray(x.location_id) ? String(x.location_id[1]).replace(/^SS\/Stock\//, '') : '';
    if (n && emp.indexOf(n) < 0) emp.push(n);
  });
  emp.sort();
  var pcb = Number(p.x_studio_pcb || 0), manque = [];
  if (!pcb) manque.push('PCB vide sur la fiche article');
  if (!conds.some(function (x) { return x.palette && x.code; })) manque.push('Pas de code-barres palette');
  if (!p.image_128) manque.push('Pas de photo dans Odoo');
  if (pcb && !conds.some(function (x) { return !x.palette && x.u === pcb; })) manque.push('Aucun conditionnement carton de ' + pcb + ' u (PCB)');
  return { trouve: true, code: code, type: type, scan: { nom: nomScan, u: Number(unites) },
    article: { id: pid, ref: p.default_code || '', nom: p.name || '', pcb: pcb, upp: Number(p.x_studio_unites_par_palette || 0), img: p.image_128 || '', archive: p.active === false },
    conditionnements: conds, emplacements: emp, manque: manque };
}

/* ===== Haccp.gs ===== */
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

/* ===== Equipe.gs ===== */
/**
 * EJEM Stock – scores d'équipe par métier, liste « À faire », primes (admin seulement), journal de bord du mois (v4, 17/12/2026).
 * ------------------------------------------------------------------
 * À partir de janvier 2027, les scores se calculent dans Scores.gs. Le barème ci-dessous vaut jusqu'à décembre 2026.
 * Un SCORE D'ÉQUIPE sur 100 par métier, visible par tous sur le téléphone (provisoire pendant le mois) :
 *   Pointage BL, Réception, Inventaire = 45 avancement + 45 exactitude + 10 rapidité (poids réglables dans l'admin) ;
 *   HACCP = barème du registre photo (Haccp.gs).
 * Les magasiniers ne voient jamais la prime ni son calcul. Primes (admin) :
 *   prime stock = (inventaire, réception, pointage BL ; un tiers chacun par défaut, poids réglables) × 4 jours, arrondie au jour supérieur ;
 *   prime HACCP = score HACCP × 4 jours, arrondie au jour supérieur. La même pour tous.
 * Journal de bord du dépôt (FOR-LOG-03), un seul PDF + mail le 1er du mois : scores, comment améliorer, chaque métier, prestataires, KPI. Sans prime.
 * Lecture seule dans Odoo (indicateurs).
 */

var POIDS_SCORE_DEFAUT = { av: 45, ex: 45, rap: 10 };
var PRIME_STOCK_DEFAUT = { inventaire: 33, reception: 33, pointage: 34 };
var PRIME_STOCK_MAX = 4;
var INVENTAIRE_AVANT_LE = 20;
var METIERS = [['pointage', 'Pointage BL'], ['reception', 'Réception'], ['inventaire', 'Inventaire'], ['haccp', 'HACCP']];

function lireJson_(cle, defaut) {
  var x = {}; try { x = JSON.parse(reglage_(cle, '{}')) || {}; } catch (e) { x = {}; }
  var r = {}; Object.keys(defaut).forEach(function (k) { var v = Number(x[k]); r[k] = x[k] !== undefined && x[k] !== '' && isFinite(v) && v >= 0 ? v : defaut[k]; });
  return r;
}
function poidsScore_() { return lireJson_('poids_scores', POIDS_SCORE_DEFAUT); }
function poidsPrimeStock_() { return lireJson_('prime_stock_poids', PRIME_STOCK_DEFAUT); }

/** Score d'un métier : critères en %, un critère sans donnée (rien à faire ce mois) est retiré et les poids restants rapportés à 100. */
function scoreMetier_(av, ex, rap, p) {
  var l = [[av, p.av], [ex, p.ex], [rap, p.rap]].filter(function (x) { return x[0] !== null && x[0] !== undefined && isFinite(x[0]); });
  var w = l.reduce(function (s, x) { return s + x[1]; }, 0);
  if (!l.length || !w) return null;
  return Math.round(l.reduce(function (s, x) { return s + Math.max(0, Math.min(100, Number(x[0]))) * x[1]; }, 0) / w);
}
function pc_(n, t) { return t ? Math.round(n / t * 1000) / 10 : null; }
function arrondiJour_(score, max) { return score === null || score === undefined ? 0 : Math.ceil(Number(score) * max / 100 - 1e-9); }

/** KPI d'un mois (lecture Odoo) : la ligne du mois dans kpi_. */
function kpiDuMois_(mois) {
  var c = moisCourant_(), n = (+c.slice(0, 4) - +mois.slice(0, 4)) * 12 + (+c.slice(5, 7) - +mois.slice(5, 7)) + 1;
  if (n < 1 || n > 12) return null;
  return kpi_(n, hNow_()).mois.filter(function (x) { return x.mois === mois; })[0] || null;
}

/** Indicateurs Odoo du mois, gardés 30 min pour le mois en cours (les parties HACCP et inventaire sont toujours recalculées). */
function kpiGarde_(mois) {
  var cache = CacheService.getScriptCache(), cle = 'kpi_eq_v1_' + mois, x = mois === moisCourant_() ? cache.get(cle) : null;
  if (x) return JSON.parse(x);
  var k = null;
  try { k = kpiDuMois_(mois); } catch (e) { k = null; }
  if (k && mois === moisCourant_()) cache.put(cle, JSON.stringify(k), 1800);
  return k;
}

/** Les 4 scores d'équipe d'un mois, avec le détail et les conseils. */
function scoresEquipe_(mois) {
  mois = mois || moisCourant_();
  if (regle2027_(mois)) return scores2027_(mois);
  var p = poidsScore_(), k = kpiGarde_(mois);
  var v = function (kk) { return k && k[kk] ? k[kk].v : null; };
  // Pointage BL : BL pointés / validés ; BL conformes ; unités scannées (plus rapide que la saisie).
  var pointage = { av: v('k1'), ex: v('k2'), rap: v('k3'),
    lib: { av: 'BL pointés / BL validés', ex: 'BL conformes', rap: 'cartons scannés (pas saisis à la main)' },
    n: k ? { av: k.k1.n + '/' + k.k1.t, ex: k.k2.n + '/' + k.k2.t, rap: k.k3.n + '/' + k.k3.t + ' u.' } : {} };
  // Réception : fiches / réceptions Odoo ; score moyen des fiches ; fiches faites le jour même.
  var fiches = lire_('Receptions').filter(function (r) { return r.fin && moisDe_(r.fin) === mois; });
  var jourMeme = fiches.filter(function (r) { return r.debut && String(r.debut).slice(0, 10) === String(r.fin).slice(0, 10); }).length;
  var reception = { av: v('k4'), ex: v('k7'), rap: pc_(jourMeme, fiches.length),
    lib: { av: 'réceptions avec fiche', ex: 'score moyen des fiches', rap: 'fiches faites le jour même' },
    n: { av: k ? k.k4.n + '/' + k.k4.t : '', ex: k ? k.k7.n + ' fiche(s)' : '', rap: jourMeme + '/' + fiches.length } };
  // Inventaire : zones comptées / 12 ; articles sans écart ; zones comptées avant le 20.
  var ci = compteurInventaire_(mois), conf = 0, ecarts = 0;
  lire_('Inventaires').filter(function (i) { return i.statut === 'termine' && i.fin && !essaiSs3_(i) && moisDe_(i.fin) === mois; }).forEach(function (i) {
    try { var r = JSON.parse(i.recap || '{}'); conf += Number(r.conformes || 0); ecarts += (r.nb ? r.nb.ecarts : (r.ecarts || []).length); } catch (e) { /* récap illisible */ }
  });
  var avant = ci.zones.filter(function (z) { return z.fait && jourDuMois_(z.date) <= INVENTAIRE_AVANT_LE; }).length;
  var inventaire = { av: pc_(ci.faites, ci.total), ex: pc_(conf, conf + ecarts), rap: pc_(avant, ci.total),
    lib: { av: 'zones comptées ce mois', ex: 'articles sans écart', rap: 'zones comptées avant le ' + INVENTAIRE_AVANT_LE },
    n: { av: ci.faites + '/' + ci.total, ex: conf + '/' + (conf + ecarts), rap: avant + '/' + ci.total }, reste: ci.total - ci.faites };
  var h = scoreMois_(mois);
  var res = { mois: mois, libelle: moisFr_(mois), poids: p, calcule_le: hNow_().toISOString(), odoo: !!k, metiers: [] };
  [['pointage', pointage], ['reception', reception], ['inventaire', inventaire]].forEach(function (x) {
    var d = x[1];
    res.metiers.push({ k: x[0], nom: METIERS.filter(function (m) { return m[0] === x[0]; })[0][1], score: scoreMetier_(d.av, d.ex, d.rap, p),
      criteres: ['av', 'ex', 'rap'].map(function (c) { return { c: c, lib: d.lib[c], v: d[c], n: d.n[c] || '', poids: p[c] }; }), conseils: conseils_(x[0], d) });
  });
  res.metiers.push({ k: 'haccp', nom: 'HACCP', score: h.score, criteres: [], conseils: conseilsHaccp_(h), blocs: h.blocs });
  return res;
}

/** Conseils « comment améliorer » : les critères sous 90 %, du plus coûteux au moins coûteux. */
function conseils_(metier, d) {
  var T = {
    pointage: { av: 'Pointez chaque BL avant le départ du camion.', ex: 'Un BL se termine seulement à 100 % : comptez avant de taper le nombre.', rap: 'Scannez les cartons au lieu de les saisir à la main.' },
    reception: { av: 'Faites une fiche pour chaque réception.', ex: 'Vérifiez chaque point de la fiche et prenez toutes les photos.', rap: 'Faites la fiche le jour même de la réception.' },
    inventaire: { av: 'Comptez les ' + (d.reste || 0) + ' zone(s) qui restent ce mois-ci.', ex: 'Recomptez les écarts avant de terminer une zone.', rap: 'Comptez toutes les zones avant le ' + INVENTAIRE_AVANT_LE + ' du mois.' }
  }[metier];
  var p = poidsScore_(), l = ['av', 'ex', 'rap'].filter(function (c) { return d[c] !== null && d[c] !== undefined && d[c] < 90; })
    .sort(function (a, b) { return (100 - d[b]) * p[b] - (100 - d[a]) * p[a]; }).map(function (c) { return T[c]; });
  return l.length ? l : ['Très bon mois : continuez comme ça.'];
}
function conseilsHaccp_(h) {
  var b = h.blocs, l = [];
  if (b.photosValidees < b.pointsIso) l.push('Prenez les ' + (b.pointsIso - b.photosValidees) + ' photo(s) qui manquent avant le ' + HACCP_LIMITE + '.');
  if (b.retards) l.push('Corrigez les anomalies dans les 7 jours : ' + b.retards + ' en retard ce mois-ci.');
  l.push(regle2027_(h.mois) ? 'Corrigez chaque anomalie en 7 jours ou moins, aussi celles que Fares déclare, et signalez les économies : +' + nb_(b.pts.anoE) + ' à chaque fois.'
    : 'Relevez et corrigez des anomalies avant la venue de Fares, signalez les économies : chacune fait monter le score.');
  return l;
}

/** Liste « À faire » de l'accueil : choses du samedi, autres anomalies, photos HACCP, zones d'inventaire, passages prestataires. */
function todoEquipe_(sc) {
  var now = hNow_(), mois = moisCourant_(), l = [];
  var anos = lire_('HaccpAnomalies').filter(function (a) { return a.statut === 'open'; }).map(anoTel_);
  anos.filter(function (a) { return a.source === 'qualite'; }).concat(anos.filter(function (a) { return a.source !== 'qualite'; })).forEach(function (a) {
    l.push({ type: 'anomalie', id: a.id, genre: a.genre, qualite: a.source === 'qualite', titre: (a.genre === 'tache' ? 'À faire : ' : 'Anomalie : ') + a.zone, texte: a.note,
      par: a.signale, date: a.date, retard: a.retard, echeance: a.echeance, avant: a.avant });
  });
  var rec = (sc && sc.afaire) || [];
  if (rec.length) l.push({ type: 'fiche', titre: 'Réception : ' + rec.length + ' fiche' + s_(rec.length) + ' à faire', texte: trois_(rec.map(function (r) { return r.f + ', livraison du ' + dateIso_(jourBilan_(r.d)).slice(0, 5); })), n: rec.length, retard: false });
  var c = campagne_(mois);
  if (c.faites < c.total) l.push({ type: 'photos', titre: 'Photos HACCP : ' + (c.total - c.faites) + ' à prendre', texte: c.faites + '/' + c.total + ' prises, limite le ' + c.fin, n: c.total - c.faites, jours: c.joursRestants, retard: jourDuMois_(now) > HACCP_LIMITE });
  var ci = compteurInventaire_(mois), reste = ci.zones.filter(function (z) { return !z.fait; });
  if (reste.length) l.push({ type: 'inventaire', titre: 'Inventaire : ' + reste.length + ' zone(s) à compter', texte: reste.map(function (z) { return z.code + ' ' + z.zone; }).join(', '), n: reste.length, retard: jourDuMois_(now) > INVENTAIRE_LIMITE });
  Object.keys(HACCP_PRESTA).forEach(function (t) {
    var e = etatPassages_(t);
    if (e.retard || (e.jours !== null && e.jours <= 7)) l.push({ type: 'presta', presta: t, retard: !!e.retard,
      titre: (t === 'nuisibles' ? 'Lutte contre les nuisibles' : 'Contrôle des extincteurs') + (e.jours === null ? ' : aucun passage enregistré' : e.retard ? ' : retard de ' + (-e.jours) + ' j' : ' : J-' + e.jours),
      texte: e.echeance ? 'Prévu le ' + dateIso_(e.echeance) : 'Aucun passage enregistré' });
  });
  return l;
}

/** Bloc « équipe » de l'accueil du téléphone : scores provisoires (sans prime), liste À faire, anomalies ouvertes. */
function equipeAccueil_() {
  var sc = null, todo = [];
  try { sc = scoresEquipe_(); } catch (e) { sc = null; }
  try { todo = todoEquipe_(sc); } catch (e) { todo = []; }
  var presta = {};
  try { Object.keys(HACCP_PRESTA).forEach(function (t) { var e = etatPassages_(t); presta[t] = { jours: e.jours, retard: !!e.retard, echeance: e.echeance }; }); } catch (e) { presta = {}; }
  var campagne = null;
  try { var c = campagne_(moisCourant_()); campagne = { faites: c.faites, total: c.total, ideal: c.ideal, limite: c.limite }; } catch (e) { campagne = null; }
  return { presta: presta, campagne: campagne, scores: sc ? sc.metiers.map(function (m) { return { k: m.k, nom: m.nom, score: m.score, conseils: m.conseils, criteres: m.criteres, res: m.res, lignes: m.lignes, compteurs: m.compteurs }; }) : null, kpi: sc && sc.kpi ? sc.kpi.map(function (k) { return { nom: k.nom, aide: k.aide, v: k.v }; }) : null,
    todo: todo, ouvertes: todo.filter(function (x) { return x.type === 'anomalie'; }).length };
}

/** Primes (admin seulement). */
function primes_(sc) {
  var w = poidsPrimeStock_(), get = function (k) { var m = sc.metiers.filter(function (x) { return x.k === k; })[0]; return m && m.score !== null ? m.score : 0; };
  var tot = w.inventaire + w.reception + w.pointage || 1;
  var combine = Math.round((get('inventaire') * w.inventaire + get('reception') * w.reception + get('pointage') * w.pointage) / tot);
  // Nouvelles règles : inventaire sous 50, la prime stock est limitée à 2 jours.
  var jours = arrondiJour_(combine, PRIME_STOCK_MAX), limite = !!sc.regle && get('inventaire') < PRIME_PLAFOND_SOUS && jours > PRIME_PLAFOND_JOURS;
  return { stock: { poids: w, score: combine, jours: limite ? PRIME_PLAFOND_JOURS : jours, max: PRIME_STOCK_MAX, limite: limite },
    haccp: { score: get('haccp'), jours: arrondiJour_(get('haccp'), HACCP_PRIME_MAX), max: HACCP_PRIME_MAX } };
}

/* ===================== Historiques du téléphone (lecture seule + PDF) ===================== */

function historiqueStock_(m, q) {
  var lim = plusJours_(hNow_().toISOString(), -90);
  if (q.type === 'reception') return { lignes: lire_('Receptions').filter(function (r) { return r.fin && r.fin >= lim; }).sort(function (a, b) { return a.fin < b.fin ? 1 : -1; })
    .map(function (r) { return { id: r.id, titre: r.fournisseur, nom: r.nom, date: r.fin, score: r.score === '' || r.score === undefined ? null : Number(r.score), signale: !!r.signalement, pdf: !!r.pdf_id }; }) };
  if (q.type === 'inventaire') return { lignes: lire_('Inventaires').filter(function (i) { return i.statut === 'termine' && i.fin && i.fin >= lim; }).sort(function (a, b) { return a.fin < b.fin ? 1 : -1; })
    .map(function (i) { var r = {}; try { r = JSON.parse(i.recap || '{}'); } catch (e) { r = {}; }
      return { id: i.id, titre: libelleInv_(i), nom: i.nom, date: i.fin, ecarts: i.emplacement === 'SS3' ? null : (r.ecarts || []).length, conformes: Number(r.conformes || 0), essai: i.mode !== 'reel', bureau: i.emplacement === 'SS3', pdf: !!i.pdf_id && i.emplacement !== 'SS3' }; }) };
  throw new Error('Historique inconnu');
}
/** PDF d'une fiche de réception ou d'un rapport d'inventaire : seulement un PDF connu de l'appli. */
function docPdf_(m, q) {
  var onglet = q.type === 'reception' ? 'Receptions' : q.type === 'inventaire' ? 'Inventaires' : '';
  if (!onglet) throw new Error('Document inconnu');
  var r = trouver_(onglet, 'id', String(q.id || ''));
  if (!r || !r.pdf_id) throw new Error('Pas de PDF pour ce document');
  if (q.type === 'inventaire') rapportOuvert_(r);
  return pdfB64_(DriveApp.getFileById(r.pdf_id).getBlob());
}

/* ===================== Journal de bord du dépôt (FOR-LOG-03) ===================== */

function scoresPrecedents_(mois) {
  var r = trouver_('HaccpRapports', 'mois', moisPrecedent_(mois)), o = {};
  try { (JSON.parse(r && r.scores || '{}').metiers || []).forEach(function (m) { o[m.k] = m.score; }); } catch (e) { o = {}; }
  return o;
}
function couleurScoreEq_(s) { return s === null || s === undefined ? '#777' : s >= 85 ? '#1f8a4c' : s >= 65 ? '#b86410' : '#c0392b'; }

function pdfJournal_(mois, s, sc, par) {
  var essai = hEssai_(), prec = scoresPrecedents_(mois), metiers = sc ? sc.metiers : [{ k: 'haccp', nom: 'HACCP', score: s.score, conseils: conseilsHaccp_(s), criteres: [] }];
  var debut = mois + '-01', fin = finDuMois_(mois);
  var tab = function (t, l) { return '<table><tr>' + t.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr>' + (l.length ? l.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>'; }).join('') : '<tr><td colspan="' + t.length + '">Rien ce mois-ci.</td></tr>') + '</table>'; };
  var cartes = '<table><tr>' + metiers.map(function (m) { return '<td style="text-align:center;width:25%"><small>Score d’équipe</small><br><b style="font-size:22pt;color:' + couleurScoreEq_(m.score) + '">' + (m.score === null ? '–' : m.score) + '</b><br><b>' + esc_(m.nom) + '</b><br><small>' + (prec[m.k] !== undefined && prec[m.k] !== null ? moisFr_(moisPrecedent_(mois)).split(' ')[0] + ' : ' + prec[m.k] : 'mois précédent : –') + '</small></td>'; }).join('') + '</tr></table>';
  var crit = function (m) { return m.lignes && m.k !== 'haccp' ? tableLignes_(tab, m) : m.criteres.length ? tab(['Critère', 'Poids', 'Ce mois'], m.criteres.map(function (c) { return [esc_(c.lib), c.poids, (c.v === null ? '–' : nb_(c.v) + ' %') + (c.n ? ' (' + esc_(c.n) + ')' : '')]; })) : ''; };
  var m_ = function (k) { return metiers.filter(function (x) { return x.k === k; })[0]; };
  // Pointage BL : par magasinier.
  var ctl = lire_('Controles').filter(function (c) { return c.fin && !estTransfert_(c.bl) && moisDe_(c.fin) === mois; }), parMag = {};
  ctl.forEach(function (c) { var x = parMag[c.nom] = parMag[c.nom] || [0, 0]; x[0]++; if (c.statut !== 'conforme') x[1]++; });
  var recs = lire_('Receptions').filter(function (r) { return r.fin && moisDe_(r.fin) === mois; }).sort(function (a, b) { return a.fin < b.fin ? -1 : 1; });
  var ci = compteurInventaire_(mois);
  var invs = lire_('Inventaires').filter(function (i) { return i.statut === 'termine' && i.fin && !essaiSs3_(i) && moisDe_(i.fin) === mois; });
  var k = s.kpi, kp = m_('pointage');
  var errLiv = kp && kp.conformes ? (kp.conformes.t ? pc_(kp.conformes.t - kp.conformes.n, kp.conformes.t) : null) : kp && kp.criteres[1] && kp.criteres[1].v !== null ? Math.round((100 - kp.criteres[1].v) * 10) / 10 : null;
  var kpis = [['Réalisation des contrôles BPH', k.bph, ' %'], ['Conformité hygiène des locaux', k.hyg, ' %'], ['Constats de nuisibles', k.nuis, ''], ['Anomalies corrigées à temps', k.anos, ' %'], ['Passages prestataires à l’heure', k.presta, ' %']];
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('haccp', par, essai) + 'h3{font-size:10.5pt;color:#714B67;margin:10px 0 4px}</style></head><body>' + (essai ? '<p><span class="essai">ESSAI : journal de test</span></p>' : '') +
    '<p><b>Journal de bord du dépôt – ' + esc_(moisFr_(mois)) + '</b><br>Période du ' + dateIso_(debut) + ' au ' + dateIso_(fin) + ' · établi le ' + dateFr_(hNow_().toISOString()) + '</p>' +
    '<h2>1. Scores d’équipe du mois</h2>' + cartes +
    '<h2>2. Comment améliorer vos scores d’équipe</h2><ul>' + metiers.map(function (m) { return '<li><b>' + esc_(m.nom) + '</b> : ' + esc_((m.conseils || []).join(' ')) + '</li>'; }).join('') + '</ul>' +
    '<h2>3. Pointage BL</h2>' + (kp ? crit(kp) : '') + tab(['Magasinier', 'BL pointés', 'Non conformes'], Object.keys(parMag).map(function (n) { return [esc_(n), parMag[n][0], parMag[n][1]]; })) +
    '<h2>4. Réceptions</h2>' + (m_('reception') ? crit(m_('reception')) : '') + tab(['Fournisseur', 'Date', 'Fait par', 'Score de la fiche', 'Signalé à l’achat'], recs.map(function (r) {
      return [esc_(r.fournisseur), dateIso_(r.fin), esc_(r.nom), r.score === '' || r.score === undefined ? '–' : nb_(r.score) + ' %', r.signalement ? '<b style="color:#c0392b">oui</b>' : 'non']; })) +
    '<h2>5. Inventaire</h2>' + (m_('inventaire') ? crit(m_('inventaire')) : '') + tab(['Zone', 'Comptée le', 'Par'], ci.zones.map(function (z) { return [esc_(z.code + ' ' + z.zone), z.fait ? dateIso_(z.date) : '<b style="color:#c0392b">non comptée</b>', esc_(z.nom || '–')]; })) +
    tab(['Inventaire', 'Terminé le', 'Par', 'Articles sans écart', 'Écarts'], invs.map(function (i) { var r = {}; try { r = JSON.parse(i.recap || '{}'); } catch (e) { r = {}; } return [esc_(libelleInv_(i)), dateIso_(i.fin), esc_(i.nom), Number(r.conformes || 0), (r.ecarts || []).length]; })) + (regle2027_(mois) ? journal2027_(tab, mois) : '') +
    '<h2 style="page-break-before:always">6. HACCP : registre photo, anomalies, économies</h2>' + htmlHaccpJournal_(mois, s) +
    '<h2 style="page-break-before:always">7. Prestataires : nuisibles et extincteurs</h2>' + htmlPrestaJournal_(mois) +
    '<h2>8. Indicateurs EN-QUA-05</h2>' + tab(['Indicateur', 'Valeur', 'Calcul', 'Cible du moment'], kpis.map(function (x) { return [x[0], x[1].v === null ? '–' : x[1].v + x[2], esc_(x[1].calc), x[1].cible + x[2]]; })
      .concat([['Taux d’erreur de livraison (BL non conformes)', errLiv === null ? '–' : nb_(errLiv) + ' %', 'BL non conformes / BL pointés', '0 %']])) +
    '<h2>9. Détail des actions HACCP (auteur identifié)</h2>' + tab(['Date', 'Action', 'Auteur'], journalH_(mois).map(function (x) { return [dateFr_(x.d), esc_(x.a), esc_(x.w)]; })) +
    '<h2>10. Validation</h2><table><tr><th>Établi par</th><th>Vérifié par</th><th>Approuvé par</th></tr><tr><td style="height:50px">Appli EJEM Stock, le ' + dateCourte_(hNow_().toISOString()) + '</td><td>Riadh Sassi, pilote PCS-LOG-01<br>Date et visa :</td><td>Fares Maazoun, direction<br>Date et visa :</td></tr></table>' +
    '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'journal.html').getAs('application/pdf').setName('FOR-LOG-03_Journal-de-bord_' + mois + (essai ? '_ESSAI' : '') + '.pdf');
}

function mailJournal_(mois, s, sc, pdf) {
  var metiers = sc ? sc.metiers : [{ nom: 'HACCP', score: s.score, conseils: conseilsHaccp_(s) }];
  mailDepot_('Journal de bord du dépôt – ' + moisFr_(mois) + ' – scores d’équipe : ' + metiers.map(function (m) { return m.nom + ' ' + (m.score === null ? '–' : m.score); }).join(' · '),
    '<p>Le journal de bord du dépôt de <b>' + esc_(moisFr_(mois)) + '</b> est clôturé (FOR-LOG-03, PDF joint).</p><table style="border-collapse:collapse"><tr>' +
    metiers.map(function (m) { return '<td style="padding:6px 12px;border:1px solid #ddd;text-align:center"><small>Score d’équipe</small><br><b style="font-size:20px;color:' + couleurScoreEq_(m.score) + '">' + (m.score === null ? '–' : m.score) + '</b><br>' + esc_(m.nom) + '</td>'; }).join('') +
    '</tr></table><h3 style="color:#714B67">Comment améliorer</h3><ul>' + metiers.map(function (m) { return '<li><b>' + esc_(m.nom) + '</b> : ' + esc_((m.conseils || []).join(' ')) + '</li>'; }).join('') + '</ul>',
    [pdf], 'EJEM Stock');
}

/* ===================== Admin : scores d'équipe et primes ===================== */

function adminEquipe(cle, mois) {
  admin_(cle);
  mois = /^\d{4}-\d{2}$/.test(mois || '') ? mois : moisCourant_();
  var rap = trouver_('HaccpRapports', 'mois', mois), sc = null;
  if (rap && rap.scores) try { sc = JSON.parse(rap.scores); } catch (e) { sc = null; }
  if (!sc || (sc.regle && !sc.odoo)) sc = scoresEquipe_(mois);   // Odoo ne répondait pas à la clôture : refait
  return { mois: mois, libelle: moisFr_(mois), cloture: !!rap, scores: sc, primes: primes_(sc), poidsScore: poidsScore_(), poidsPrime: poidsPrimeStock_(),
    parts: (scoreMois_(mois).parts || []), regles: admin2027_(mois) };
}
/** Poids réglables : critères des scores (avancement, exactitude, rapidité) et parts de la prime stock. */
function adminPoids(cle, x) {
  admin_(cle);
  var verif = function (o, def) { var r = {}; Object.keys(def).forEach(function (k) { var v = Number(o[k]); if (!isFinite(v) || v < 0 || v > 100) throw new Error('Poids entre 0 et 100'); r[k] = v; });
    if (!Object.keys(r).reduce(function (s, k) { return s + r[k]; }, 0)) throw new Error('La somme des poids ne peut pas être 0'); return r; };
  if (x.score) setReglage_('poids_scores', JSON.stringify(verif(x.score, POIDS_SCORE_DEFAUT)));
  if (x.prime) setReglage_('prime_stock_poids', JSON.stringify(verif(x.prime, PRIME_STOCK_DEFAUT)));
  if (x.bareme) setReglage_('bareme_scores', JSON.stringify(verif(Object.assign(bareme_(), x.bareme), BAREME_DEFAUT)));
  return adminEquipe(cle, x.mois);
}

/* ===== Scores.gs ===== */
/**
 * EJEM Stock – scores d'équipe à partir de janvier 2027 (règles choisies par la direction le 28/12/2026).
 * ------------------------------------------------------------------
 * Les 4 scores partent de 0 et se gagnent. Barème réglable dans l'admin.
 *   Pointage BL : trois tiers. Part des BL clients pointés (−5 par oubli), même part moins les erreurs chez le client (−15 par erreur du dépôt),
 *                 part des quantités scannées ;
 *   Réception   : 50 × livraisons avec fiche à temps + 50 × codes-barres bipés sur les codes attendus, −10 par livraison sans fiche à la fin
 *                 du lendemain ouvré. Une livraison = toutes les réceptions Odoo du même fournisseur le même jour. Signaler un défaut ne coûte rien ;
 *   Inventaire  : 100 × zones justes / zones du dépôt. Zone juste = comptée dans l'appli, sans écart. Un écart se rattrape par un recomptage juste
 *                 (liste « À recompter » du téléphone). Après le 27 : −15 par zone pas comptée ou encore en écart, quelle que soit la cause ;
 *   HACCP       : +3 par photo, par anomalie corrigée en 7 jours et par économie, −5 par anomalie en retard, malus (Haccp.gs).
 * La cause d'un écart, choisie par la direction, sert au suivi et ne change pas le score. Avant janvier 2027 : ancien calcul (Equipe.gs).
 * Le stock d'Odoo ne va jamais au téléphone. Lecture seule dans Odoo.
 */

var SCORES_DEPUIS = '2027-01', ECARTS_DEPUIS = '2026-12';
var BAREME_DEFAUT = { zone: 15, bl: 5, client: 15, fiche: 10, photo: 3, ano: 3, eco: 3, retard: 5 };
var PRIME_PLAFOND_SOUS = 50, PRIME_PLAFOND_JOURS = 2, ECART_JOURS = 3;
/** [clé, libellé, coûte des points à l'équipe]. Les écarts se paient par zone, jamais par cause. */
var CAUSES_ECART = [['comptage', 'Dépôt : erreur de comptage', false], ['mouvement', 'Dépôt : mouvement non saisi', false], ['perte', 'Dépôt : casse ou perte', false],
  ['odoo', 'Odoo ou colisage faux', false], ['fournisseur', 'Livraison fournisseur', false], ['autre', 'Autre (à préciser)', false]];
var CAUSES_CLIENT = [['depot', 'Erreur du dépôt', true], ['non', 'Pas une erreur du dépôt', false]];
var ORIGINES_DEPOT = ['Préparation', 'Chargement'];   // champ « Origine de la NC » du ticket d'assistance

function regle2027_(mois) { return mois >= SCORES_DEPUIS; }
function bareme_() { return lireJson_('bareme_scores', BAREME_DEFAUT); }
function moins_(n) { return n ? '−' + nb_(n) : '0'; }
function s_(n) { return n > 1 ? 's' : ''; }
function jour_(iso) { return jourBilan_(iso); }
function ajouteJours_(jour, n) { return plusJours_(jour + 'T12:00:00.000Z', n).slice(0, 10); }
/** Le lendemain ouvré : le samedi est travaillé, le dimanche non. */
function lendemain_(jour) { var j = ajouteJours_(jour, 1); return new Date(j + 'T12:00:00Z').getUTCDay() === 0 ? ajouteJours_(j, 1) : j; }
function trois_(l) { return l.slice(0, 3).join(', ') + (l.length > 3 ? ' et ' + (l.length - 3) + ' autre' + s_(l.length - 3) : ''); }

/* ===================== Lecture d'Odoo ===================== */

/** Premier jour des fiches de réception en mode réel (AAAA-MM-JJ), ou '' : les réceptions d'avant ne pouvaient pas avoir de fiche. */
function debutReception_() {
  var d = '';
  lire_('Receptions').forEach(function (f) { if (f.fin && f.mode === 'reel' && (!d || f.fin < d)) d = f.fin; });
  return d ? jour_(d) : '';
}

/** BL, réceptions et tickets du mois, et ajustements de stock appliqués. Gardé 30 min pour le mois en cours. null si Odoo ne répond pas. */
function odooScores_(mois) {
  var cache = CacheService.getScriptCache(), cle = 'scores27_v1_' + mois, courant = mois === moisCourant_(), x = courant ? cache.get(cle) : null;
  if (x) return JSON.parse(x);
  var de = utcOdoo_(new Date(mois + '-01T00:00:00Z').getTime() - 86400000), a = utcOdoo_(new Date(finDuMois_(mois) + 'T00:00:00Z').getTime() + 2 * 86400000), per = [['date_done', '>=', de], ['date_done', '<', a]];
  var nom = function (v) { return Array.isArray(v) ? String(v[1]) : ''; }, r = { bl: [], rec: [], tickets: [], ajust: [] };
  try {
    var pids = {}; ecartsBruts_().forEach(function (e) { pids[e.pid] = true; }); pids = Object.keys(pids).map(Number);
    var lot = odooLot_([
      ['stock.picking', 'search_read', [domaineBL_().concat([['state', '=', 'done']], per)], { fields: ['name', 'partner_id', 'date_done'] }],
      ['stock.picking', 'search_read', [[['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['state', '=', 'done']].concat(per)], { fields: ['name', 'partner_id', 'date_done', 'origin', 'return_id'] }],
      pids.length ? ['stock.move.line', 'search_read', [[['state', '=', 'done'], ['move_id.is_inventory', '=', true], ['date', '>=', ECARTS_DEPUIS + '-01 00:00:00'], ['product_id', 'in', pids]]], { fields: ['product_id', 'date', 'location_id', 'location_dest_id'] }] : null,
      ['helpdesk.ticket', 'search_read', [[['create_date', '>=', de], ['create_date', '<', a], '|', ['x_studio_origine_de_la_nc', 'in', ORIGINES_DEPOT], ['tag_ids.name', 'in', ETIQUETTES_ERREUR]]],
        { fields: ['name', 'ticket_ref', 'create_date', 'x_studio_origine_de_la_nc', 'x_studio_bl_concerne'] }]]);
    lu_(lot[0]).forEach(function (p) { var d = isoOdoo_(p.date_done); if (moisDe_(d) === mois && !blInterne_(nom(p.partner_id))) r.bl.push({ id: p.id, bl: p.name, c: nom(p.partner_id), d: d }); });
    var retours = {};
    lu_(lot[1]).forEach(function (p) {
      var d = isoOdoo_(p.date_done), f = nom(p.partner_id);
      if (Array.isArray(p.return_id)) { retours[p.return_id[0]] = d; return; }
      if (moisDe_(d) !== mois || /^retour/i.test(String(p.origin || '')) || blInterne_(f)) return;
      r.rec.push({ id: p.id, n: p.name, f: f, fid: m2o_(p.partner_id), d: d });
    });
    // Un BL revenu au dépôt dans les 2 jours (annulé, refait) n'est pas un oubli.
    r.bl = r.bl.filter(function (b) { return !retours[b.id] || joursCal_(b.d, retours[b.id]) > 2; });
    if (pids.length) lu_(lot[2]).forEach(function (m) { r.ajust.push({ p: m2o_(m.product_id), d: isoOdoo_(m.date), l: [m2o_(m.location_id), m2o_(m.location_dest_id)] }); });
  } catch (e) { return null; }
  try {
    r.tickets = lu_(lot[3]).map(function (t) { return { id: t.id, ref: t.ticket_ref || String(t.id), nom: String(t.name || '').slice(0, 120), d: isoOdoo_(String(t.create_date).slice(0, 19)), depot: ORIGINES_DEPOT.indexOf(t.x_studio_origine_de_la_nc) >= 0, bl: nom(t.x_studio_bl_concerne) }; })
      .filter(function (t) { return moisDe_(t.d) === mois; });
  } catch (e) { r.tickets = null; }   // droits ou panne : le reste du score est quand même calculé, et l'admin le dit
  if (courant && r.tickets) try { cache.put(cle, JSON.stringify(r), 1800); } catch (e) { /* trop gros : relu à chaque fois */ }
  return r;
}

/* ===================== Écarts et causes ===================== */

function decisions_() { var d = {}; lire_('EcartsCauses').forEach(function (x) { d[x.cle] = x; }); return d; }
function coute_(liste, cause) { return liste.some(function (c) { return c[0] === cause && c[2]; }); }

/** Tous les écarts confirmés du dépôt depuis décembre 2026 : inventaires terminés et comptages ciblés, du plus ancien au plus récent. */
function ecartsBruts_() {
  var l = [], invs = lire_('Inventaires').filter(function (i) { return i.statut === 'termine' && i.fin && !essaiSs3_(i) && moisDe_(i.fin) >= ECARTS_DEPUIS; });
  var parInv = {};
  invs.forEach(function (i) {
    var r = lacJson_(i.recap, {}), pal = i.emplacement !== 'SS3', vus = parInv[i.id] = {}, bouge = {};
    (r.mouvements || []).forEach(function (x) { bouge[x.pid] = true; });
    var q = function (u, p) { return pal && p !== null && p !== undefined ? nb_(p) + ' palette' + (p >= 2 ? 's' : '') : nb_(u) + ' unité' + (u >= 2 ? 's' : ''); };
    [['ecarts', 'ecart'], ['manquants', 'introuvable'], ['hors', 'hors']].forEach(function (g) {
      (r[g[0]] || []).forEach(function (x) {
        if (g[1] === 'introuvable' && !(Number(x.odooU) > 0)) return;
        vus[x.pid] = true;
        l.push({ cle: i.id + ':' + x.pid, type: g[1], date: i.fin, loc: Number(i.emplacement_id), lieu: i.emplacement, pid: Number(x.pid), ref: x.ref || String(x.pid), nom: x.nom || '', ecart: Math.round((Number(x.compteU || 0) - Number(x.odooU || 0)) * 1000) / 1000,
          texte: g[1] === 'introuvable' ? 'introuvable, ' + q(x.odooU, x.odooPal) + ' dans Odoo' : q(x.compteU, x.comptePal) + ' comptée' + (Number(pal ? x.comptePal : x.compteU) >= 2 ? 's' : '') + ', ' + q(x.odooU, x.odooPal) + ' dans Odoo', bouge: !!bouge[x.pid] });
      });
    });
  });
  // Article compté et trouvé conforme à cet emplacement le même mois, avant le comptage ciblé : la zone était déclarée juste.
  var conforme = function (c) {
    return invs.filter(function (i) { return Number(i.emplacement_id) === Number(c.loc) && i.fin < c.date && moisDe_(i.fin) === moisDe_(c.date); }).sort(function (a, b) { return a.fin < b.fin ? -1 : 1; }).filter(function (i) {
      var a = lacJson_(i.comptes, {})[c.pid], b = lacJson_(i.comptes2, {})[c.pid];
      return (a && Number(a.u) > 0) || (b && Number(b.u) > 0);
    }).slice(-1).some(function (i) { return !parInv[i.id][c.pid]; });
  };
  ciblesDepot_().filter(function (c) { return c.statut === 'ecart' && moisDe_(c.date) >= ECARTS_DEPUIS; }).forEach(function (c) {
    var sur = conforme(c);
    l.push({ cle: 'CC:' + c.id, type: 'cible', surprise: sur, date: c.date, loc: Number(c.loc), lieu: c.lieu, pid: Number(c.pid), ref: c.ref || c.pid, nom: c.nom || '', ecart: Number(c.ecart),
      texte: nb_(c.q) + ' unité' + (Number(c.q) >= 2 ? 's' : '') + ' comptée' + (Number(c.q) >= 2 ? 's' : '') + ', ' + nb_(c.odoo_q) + ' dans Odoo' + (sur ? '. Cet article était conforme à l\'inventaire du mois.' : '') });
  });
  l.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  // Le même écart retrouvé tel quel plus tard, stock pas encore corrigé : une seule perte.
  var deja = {};
  return l.filter(function (e) {
    var k = e.loc + '|' + e.pid, p = deja[k];
    if (p && !e.surprise && Math.abs(p.ecart - e.ecart) < 0.0005) return false;
    deja[k] = e; return true;
  });
}
/** Comptages ciblés terminés du dépôt, en RÉEL. */
function ciblesDepot_() { return lire_('ComptagesCibles').filter(function (c) { return c.site !== 'lac' && c.mode === 'reel' && c.statut !== 'attente' && c.date; }); }

/** Les écarts avec leur cause, le mois où ils comptent et la date où ils sont réglés (cause choisie ET stock corrigé ou recompté juste). */
function ecarts_(odoo) {
  var d = decisions_(), justes = ciblesDepot_().filter(function (c) { return c.statut === 'conforme'; });
  return ecartsBruts_().map(function (e) {
    var x = d[e.cle] || {}, m = moisDe_(e.date);
    e.moisEcart = m; e.cause = x.cause || ''; e.note = x.texte || ''; e.mois = e.cause && x.mois ? x.mois : m;
    var cor = justes.filter(function (c) { return Number(c.loc) === e.loc && Number(c.pid) === e.pid && c.date > e.date; }).map(function (c) { return c.date; })
      .concat(((odoo && odoo.ajust) || []).filter(function (a) { return a.p === e.pid && a.l.indexOf(e.loc) >= 0 && a.d > e.date; }).map(function (a) { return a.d; })).sort()[0];
    e.corrige = cor || ''; e.regle = e.cause && cor ? (x.decide_le > cor ? x.decide_le : cor) : '';
    return e;
  });
}

/** Erreurs chez le client du mois : tickets d'assistance. L'origine Préparation ou Chargement vaut confirmation, sinon la direction tranche. */
function erreursClient_(odoo, mois) {
  if (!odoo || !odoo.tickets) return null;
  var d = decisions_(), vus = {};
  var l = odoo.tickets.map(function (t) {
    var x = d['TK:' + t.id] || {}, cause = x.cause || (t.depot ? 'depot' : ''); vus['TK:' + t.id] = true;
    return { cle: 'TK:' + t.id, ref: t.ref, nom: t.nom, date: t.d, bl: t.bl, cause: cause, compte: coute_(CAUSES_CLIENT, cause) && (x.mois || mois) === mois };
  });
  // Tickets d'un mois déjà clôturé, tranchés ce mois-ci.
  Object.keys(d).forEach(function (k) { var x = d[k]; if (k.indexOf('TK:') === 0 && !vus[k] && x.mois === mois && coute_(CAUSES_CLIENT, x.cause)) l.push({ cle: k, ref: x.ref, nom: '', date: x.decide_le, bl: '', cause: x.cause, compte: true }); });
  return l;
}

/* ===================== Réceptions sans fiche ===================== */

/**
 * Livraisons du mois sans fiche : manque (délai passé) ou à faire. Une livraison = les réceptions Odoo du même fournisseur le même jour ;
 * une seule fiche la couvre, même rattachée à une réception annulée ou pas encore rattachée (à 2 jours près).
 * manque et afaire : la première réception de la livraison, avec ns = tous ses numéros. livraisons : toutes, avec leur situation.
 */
function sansFiche_(odoo) {
  var fiches = lire_('Receptions').filter(function (r) { return r.fin; }).sort(function (a, b) { return a.fin < b.fin ? -1 : 1; }), auj = jour_(hNow_()), prise = {}, depuis = debutReception_();
  var r = { manque: [], afaire: [], faites: 0, livraisons: [] }, groupes = {}, liste = [], connues = {};
  odoo.rec.slice().sort(function (a, b) { return a.d < b.d ? -1 : 1; }).forEach(function (p) {
    connues[String(p.id)] = true;
    var j = jour_(p.d), k = (p.fid || norm_(p.f)) + '|' + j, g = groupes[k];
    if (j < depuis) return;
    if (!g) liste.push(g = groupes[k] = { p: Object.assign({}, p, { ns: [] }), j: j, ids: {} });
    g.p.ns.push(p.n); g.ids[String(p.id)] = true;
  });
  var meme = function (x, p) { return Number(x.fournisseur_id) === p.fid || norm_(x.fournisseur) === norm_(p.f); };
  // D'abord les fiches rattachées (la première compte), puis celles du même fournisseur.
  liste.forEach(function (g) { g.f = fiches.filter(function (x) { return x.reception_id && g.ids[String(x.reception_id)]; })[0]; });
  liste.forEach(function (g) {
    var f = g.f, directe = !!f, limite = lendemain_(g.j);
    if (!f) {
      f = fiches.filter(function (x) {
        if (prise[x.id] || !meme(x, g.p)) return false;
        return x.reception_id ? !connues[String(x.reception_id)] && jour_(x.fin) === g.j : Math.abs(joursCal_(x.fin, g.p.d)) <= 2;
      })[0];
      if (f) prise[f.id] = true;
    }
    var etat = f && jour_(f.fin) <= limite ? 'faite' : limite < auj ? (f ? 'retard' : 'oubli') : 'afaire';
    if (etat === 'faite') r.faites++; else if (etat === 'afaire') r.afaire.push(g.p); else r.manque.push(g.p);
    r.livraisons.push({ f: g.p.f, d: g.p.d, ns: g.p.ns, etat: etat, fiche: !!f, par: f && (!directe || g.p.ns.length > 1) ? String(f.reception || '') || 'autre' : '' });
  });
  return r;
}

/** Codes-barres du mois, d'après les fiches en réel : attendus, bipés, et les articles à compléter dans Odoo. */
function codesMois_(mois) {
  var r = { att: 0, ok: 0, notes: 0, note: null, creer: [] }, vus = {}, somme = 0;
  lire_('Receptions').filter(function (f) { return f.fin && f.mode === 'reel' && moisDe_(f.fin) === mois; }).sort(function (a, b) { return a.fin < b.fin ? 1 : -1; }).forEach(function (f) {
    if (f.score !== '' && f.score !== undefined && f.score !== null) { r.notes++; somme += Number(f.score); }
    lacJson_(f.detail, []).forEach(function (d) {
      if (!d.cb) return;
      r.att += d.cb.att.length; r.ok += d.cb.ok.length;
      var m = manqueOdoo_(d.cb.manque, d.pcb, d.upp);
      if (d.pid && m.length && !vus[d.pid]) { vus[d.pid] = true; r.creer.push({ pid: Number(d.pid), ref: d.ref, nom: d.nom, m: m, d: f.fin }); }
    });
  });
  if (r.notes) r.note = Math.round(somme / r.notes);
  return r;
}
function manqueOdoo_(codes, pcb, upp) {
  return codes.map(function (k) { return 'code ' + k; }).concat(Number(pcb) > 0 ? [] : ['unités par carton'], Number(upp) > 0 ? [] : ['unités par palette']);
}

/* ===================== À recompter ===================== */

/**
 * Articles du dépôt dont le DERNIER comptage est en écart avec Odoo, depuis janvier 2027 ou pour un seul mois.
 * Un inventaire ou un comptage ciblé juste, plus récent, les enlève de la liste. Aucune quantité n'est renvoyée.
 */
function recomptages_(mois) {
  var ev = [], etat = {}, dans = function (d) { var m = moisDe_(d); return mois ? m === mois : m >= SCORES_DEPUIS; };
  lire_('Inventaires').forEach(function (i) {
    if (i.statut !== 'termine' || !i.fin || essaiSs3_(i) || !dans(i.fin)) return;
    var r = lacJson_(i.recap, {}), faux = {}, vus = {};
    ['ecarts', 'manquants', 'hors'].forEach(function (k) { (r[k] || []).forEach(function (x) { if (k !== 'manquants' || Number(x.odooU) > 0) faux[x.pid] = x; }); });
    [lacJson_(i.comptes, {}), lacJson_(i.comptes2, {})].forEach(function (c) { Object.keys(c).forEach(function (p) { if (Number(c[p].u) > 0) vus[p] = true; }); });
    Object.keys(faux).forEach(function (p) { vus[p] = true; });
    Object.keys(vus).forEach(function (p) { ev.push({ d: i.fin, loc: Number(i.emplacement_id), pid: Number(p), x: faux[p] || null, inv: i.id }); });
  });
  ciblesDepot_().filter(function (c) { return dans(c.date); }).forEach(function (c) { ev.push({ d: c.date, loc: Number(c.loc), pid: Number(c.pid), x: c.statut === 'ecart' ? c : null }); });
  ev.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; }).forEach(function (e) {
    var k = e.loc + '|' + e.pid, avant = etat[k];
    if (e.x) etat[k] = { loc: e.loc, pid: e.pid, ref: e.x.ref || String(e.pid), nom: e.x.nom || '', date: e.d, inv: e.inv || (avant && avant.inv) || '' }; else delete etat[k];
  });
  var l = Object.keys(etat).map(function (k) { return etat[k]; }).filter(function (e) { return EMPLACEMENTS.some(function (z) { return z.id === e.loc; }); });
  if (!l.length) return l;
  // Zone de l'article : celle où il a été compté, sinon celle où il est rangé d'habitude (SS3).
  var parts = lire_('Parts').map(function (p) { return { inv: p.inventaire_id, zone: p.zone, c: lacJson_(p.comptes, {}) }; }), memo = {};
  l.forEach(function (e) {
    var z = emplacement_(e.loc), u = 0; e.code = z.code; e.zone = '';
    parts.forEach(function (p) { var n = p.inv === e.inv && p.c[e.pid] ? Number(p.c[e.pid].u) : 0; if (n > u) { u = n; e.zone = p.zone; } });
    if (!e.zone) e.zone = (memo[e.loc] = memo[e.loc] || memoireZones_(e.loc))[e.pid] || '';
  });
  return l.sort(function (a, b) { return a.code + a.zone + a.ref < b.code + b.zone + b.ref ? -1 : 1; });
}
/** Les zones du mois avec leur état : juste (comptée, sans écart), ecart, ou ni l'un ni l'autre. */
function zonesJustes_(ci, mois, fini) {
  recomptages_(mois).forEach(function (e) {
    var l = ci.zones.filter(function (z) { return z.code === e.code && z.fait; }), z = l.filter(function (x) { return x.zone === e.zone; })[0] || l[0];   // introuvable, zone inconnue : une zone de l'emplacement
    if (z) (z.ecart = z.ecart || []).push(e.ref);
  });
  // Un inventaire jamais terminé ne montre pas ses écarts : après la date limite, ses zones ne comptent plus.
  ci.zones.forEach(function (z) { z.juste = !!z.fait && !z.ecart && !(fini && z.ouvert); });
  return ci.zones;
}

/* ===================== Les 4 scores ===================== */

function borne_(v) { return Math.max(0, Math.min(100, Math.round(v))); }
/** ligne du détail : a = quoi, b = règle, p = points, c = perte | bon | moyen | neutre, d = lesquels */
function ligneScore_(a, b, p, c, d) { return { a: a, b: b, p: p, c: c, d: d || '' }; }

function scores2027_(mois) {
  var B = bareme_(), odoo = odooScores_(mois), auj = jour_(hNow_()), res = { mois: mois, libelle: moisFr_(mois), regle: '2027', bareme: B, calcule_le: hNow_().toISOString(), odoo: !!odoo, metiers: [] };
  var perte = function (n) { return n ? 'perte' : 'neutre'; };

  // Inventaire : rien n'est donné d'avance, seule une zone comptée ET sans écart fait monter le score.
  var ci = compteurInventaire_(mois), fini = mois < moisDe_(hNow_()) || (mois === moisDe_(hNow_()) && jourDuMois_(hNow_()) > ci.limite), nomZ = function (z) { return z.code + ' ' + z.zone; };
  var zj = zonesJustes_(ci, mois, fini), justes = zj.filter(function (z) { return z.juste; }), faux = zj.filter(function (z) { return z.fait && z.ecart; }), ouvertes = zj.filter(function (z) { return z.fait && !z.ecart && !z.juste; });
  var libres = zj.filter(function (z) { return !z.fait; }).map(nomZ), ec = ecarts_(odoo), cibles = ciblesDepot_().filter(function (c) { return moisDe_(c.date) === mois; });
  var refs = []; faux.forEach(function (z) { refs = refs.concat(z.ecart); });
  var gz = ci.total ? 100 * justes.length / ci.total : 0, manque = ci.total - justes.length, pz = fini ? B.zone * manque : 0;
  res.metiers.push({ k: 'inventaire', nom: 'Inventaire', score: borne_(gz - pz),
    res: justes.length + ' zone' + s_(justes.length) + ' juste' + s_(justes.length) + ' sur ' + ci.total + (faux.length ? ', ' + refs.length + ' produit' + s_(refs.length) + ' à recompter' : ''),
    lignes: [ligneScore_('Zones justes : ' + justes.length + ' sur ' + ci.total, 'Le score part de 0. Une zone comptée sans écart rapporte ' + Math.round(100 / (ci.total || 1)) + ' points', Math.round(gz) ? '+' + Math.round(gz) : '0', gz >= 85 ? 'bon' : gz >= 50 ? 'moyen' : fini ? 'perte' : 'neutre')]
      .concat(faux.length ? [ligneScore_('Zones avec écart : ' + faux.length, 'Aucun point tant que le recomptage n\'est pas juste', '0', 'perte', trois_(faux.map(nomZ)))] : [],
        libres.length ? [ligneScore_('Zones à compter : ' + libres.length, 'Avec l\'appli, avant le ' + ci.limite, '0', 'neutre', trois_(libres))] : [],
        ouvertes.length ? [ligneScore_('Zones pas clôturées : ' + ouvertes.length, 'L\'inventaire de l\'emplacement n\'est pas terminé', '0', 'perte', trois_(ouvertes.map(nomZ)))] : [],
        manque ? [ligneScore_('Après le ' + ci.limite, 'Chaque zone pas comptée ou avec écart : ' + moins_(B.zone), moins_(pz), perte(pz))] : []),
    conseils: conseils2027_([[100 * libres.length / (ci.total || 1), 'Comptez avec l\'appli les zones qui restent : ' + trois_(libres) + (fini ? '.' : '. Limite : le ' + ci.limite + '.')],
      [100 * faux.length / (ci.total || 1), 'Recomptez les produits en écart : ' + trois_(refs) + '. Touchez « À recompter » sur l\'accueil.'], [100 * ouvertes.length / (ci.total || 1), 'Terminez l\'inventaire commencé.']]) });

  // Pointage BL
  var ctl = resumeControles_(mois), debut = ctl.debut, T = 100 / 3, poi = { k: 'pointage', nom: 'Pointage BL', score: null, res: 'Odoo ne répond pas', lignes: [], conseils: [] }, cli = erreursClient_(odoo, mois);
  var faits = ctl.mois, tot = 0, scan = 0;
  faits.forEach(function (c) { tot += c[1]; scan += c[2]; });
  poi.conformes = { n: faits.filter(function (c) { return c[0]; }).length, t: faits.length };
  if (odoo) {
    // Un BL validé aujourd'hui peut encore être pointé : il compte à partir de demain.
    var oubli = odoo.bl.filter(function (b) { var j = jour_(b.d); return j < auj && debut && j >= debut && !ctl.vus[b.id]; }), err = (cli || []).filter(function (e) { return e.compte; });
    // Rien n'est donné d'avance : les deux premiers tiers se gagnent avec la part des BL pointés, puis viennent les points perdus.
    var pointes = odoo.bl.filter(function (b) { return debut && jour_(b.d) >= debut && ctl.vus[b.id]; }).length, fait = pointes ? pointes / (pointes + oubli.length) : 0;
    var t1 = Math.max(0, T * fait - B.bl * oubli.length), t2 = Math.max(0, T * fait - B.client * err.length), part = tot ? scan / tot : null, t3 = part === null ? 0 : T * part;
    var tiers = function (v) { return Math.round(v) + ' / 33'; }, ton = function (v) { return v >= T * 0.85 ? 'bon' : v >= T * 0.5 ? 'moyen' : 'perte'; }, pct = part === null ? '–' : nb_(Math.round(part * 1000) / 10) + ' %';
    if (odoo.bl.length || faits.length) poi.score = borne_(t1 + t2 + t3);
    poi.res = poi.score === null ? 'Aucun BL pour le moment' : pointes + ' BL pointé' + s_(pointes) + ' sur ' + (pointes + oubli.length) + (err.length ? ', ' + err.length + ' erreur' + s_(err.length) + ' client' : '') + ', ' + pct + ' scanné';
    poi.lignes = [ligneScore_('BL clients pointés : ' + pointes + ' sur ' + (pointes + oubli.length), 'Un tiers du score, ' + moins_(B.bl) + ' par BL oublié', tiers(t1), ton(t1), trois_(oubli.map(function (b) { return b.bl; }))),
      ligneScore_('Erreurs chez le client : ' + (cli ? err.length : '–'), 'Un tiers du score, ' + moins_(B.client) + ' par erreur du dépôt', tiers(t2), ton(t2), trois_(err.map(function (e) { return e.bl || 'ticket ' + e.ref; }))),
      ligneScore_('Quantités scannées : ' + pct, 'Un tiers du score. Un scan puis le nombre tapé compte comme scanné', tiers(t3), ton(t3))];
    poi.conseils = conseils2027_([[T - t1, 'Pointez chaque BL avant le départ du camion.'], [T - t2, 'Vérifiez l\'article et la quantité avant de charger.'], [T - t3, 'Scannez un carton de chaque article avant de taper le nombre.']]);
    poi.oublis = oubli.slice(0, 40);
  }
  res.metiers.unshift(poi);

  // Réception : une moitié pour les fiches à temps, l'autre pour les codes-barres bipés.
  var rec = { k: 'reception', nom: 'Réception', score: null, res: 'Odoo ne répond pas', lignes: [], conseils: [] };
  if (odoo) {
    var sf = sansFiche_(odoo), cm = codesMois_(mois), n = sf.manque.length, du = sf.faites + n, pf = B.fiche * n;
    // Aucun code attendu (articles sans code dans Odoo) : les fiches font tout le score.
    var dem = cm.att ? 50 : 100, g1 = du ? dem * sf.faites / du : 0, g2 = cm.att ? 50 * cm.ok / cm.att : 0, plusR = function (x) { return Math.round(x) ? '+' + Math.round(x) : '0'; }, qual = cm.att ? pc_(cm.ok, cm.att) : null;
    var tonR = function (x, t) { return x >= t * 0.85 ? 'bon' : x >= t * 0.5 ? 'moyen' : 'perte'; };
    if (du) rec.score = borne_(g1 + g2 - pf);
    rec.res = !sf.livraisons.length ? 'Aucune réception pour le moment' : !du ? sf.afaire.length + ' fiche' + s_(sf.afaire.length) + ' à faire' : sf.faites + ' fiche' + s_(sf.faites) + ' sur ' + du + (qual === null ? '' : ', codes-barres ' + nb_(Math.round(qual)) + ' %');
    rec.lignes = [ligneScore_('Fiches faites à temps : ' + sf.faites + ' sur ' + du, (cm.att ? 'La moitié du score' : 'La base du score') + '. Une fiche par livraison', plusR(g1), du ? tonR(g1, dem) : 'neutre'),
      cm.att ? ligneScore_('Codes-barres prouvés : ' + cm.ok + ' sur ' + cm.att, 'L\'autre moitié. Un bip carton et un bip palette par produit', plusR(g2), tonR(g2, 50)) : ligneScore_('Codes-barres : rien à biper pour le moment', 'Un bip carton et un bip palette par produit', '0', 'neutre'),
      ligneScore_('Livraisons sans fiche : ' + n, 'Chaque oubli : ' + moins_(B.fiche), moins_(pf), perte(pf), trois_(sf.manque.map(function (p) { return p.f + ' le ' + dateIso_(jour_(p.d)).slice(0, 5); })))];
    rec.conseils = conseils2027_([[du ? dem - g1 + pf : 0, 'Faites la fiche le jour de la livraison, au plus tard le lendemain.'], [cm.att ? 50 - g2 : 0, 'Bipez un carton et une palette pour chaque produit. Pas de code ? Collez l\'étiquette EJEM et bipez-la.']]);
    rec.compteurs = { n: sf.livraisons.length, avec: sf.livraisons.filter(function (x) { return x.fiche; }).length, ok: cm.ok, att: cm.att, qualite: qual === null ? null : Math.round(qual), note: cm.note, fiches: cm.notes };
    rec.livraisons = sf.livraisons.filter(function (x) { return x.etat !== 'faite' || x.par; }).slice(-60); rec.creer = cm.creer.slice(0, 60);
    rec.manque = sf.manque.slice(0, 40).map(function (p) { return { n: p.n, f: p.f, d: p.d }; }); res.afaire = sf.afaire.slice(0, 20).map(function (p) { return { f: p.f, d: p.d }; });
  }
  res.metiers.splice(1, 0, rec);

  // HACCP : 3 points par photo, anomalie corrigée à temps et économie (barème)
  var h = scoreMois_(mois), b = h.blocs, P = b.pts, plus = function (x) { return x ? '+' + nb_(x) : '0'; }, nAno = b.anoEquipe + b.anoQualite, lh = [ligneScore_('Photos : ' + b.photosValidees + ' sur ' + b.pointsIso, '+' + nb_(P.photo) + ' par photo', plus(P.photo * b.photosValidees), b.photosValidees ? 'bon' : 'neutre'),
    ligneScore_('Anomalies corrigées en 7 jours : ' + nAno, '+' + nb_(P.anoE) + ' chacune, celles de Fares comprises', plus(P.anoE * nAno), nAno ? 'bon' : 'neutre'),
    ligneScore_('Économies signalées : ' + b.economies, '+' + nb_(P.eco) + ' chacune', plus(P.eco * b.economies), b.economies ? 'bon' : 'neutre')];
  if (b.retards) lh.push(ligneScore_('Anomalie' + s_(b.retards) + ' en retard : ' + b.retards, moins_(P.retard) + ' chacune, une seule fois', moins_(P.retard * b.retards), 'perte'));
  if (b.malusPts || h.malusTotal) lh.push(ligneScore_('Malus', '', h.malusTotal ? 'score à 0' : moins_(b.malusPts), 'perte'));
  var bonus = nAno + b.economies;
  res.metiers.push({ k: 'haccp', nom: 'HACCP', score: h.score, res: b.photosValidees + ' photos sur ' + b.pointsIso + (bonus ? ', ' + bonus + ' anomalie' + s_(bonus) + ' ou économie' + s_(bonus) : ''), lignes: lh, conseils: conseilsHaccp_(h), blocs: b });
  res.metiers.forEach(function (m) { m.criteres = []; });

  res.kpi = kpi2027_(mois, ec, cli, cibles);
  return res;
}
/** Les conseils des pertes, de la plus grosse à la plus petite. */
function conseils2027_(l) {
  var r = l.filter(function (x) { return x[0] > 0.5; }).sort(function (a, b) { return b[0] - a[0]; }).map(function (x) { return x[1]; });
  return r.length ? r : ['Très bon mois : continuez comme ça.'];
}

/** Les 4 indicateurs « Nos progrès ». v = texte montré, ou null s'il n'y a encore rien à mesurer. */
function kpi2027_(mois, ec, cli, cibles) {
  var tot = 0, juste = 0;
  lire_('Inventaires').filter(function (i) { return i.statut === 'termine' && i.fin && !essaiSs3_(i) && moisDe_(i.fin) === mois; }).forEach(function (i) {
    var r = lacJson_(i.recap, {}), faux = {}, n = Number(r.conformes || 0);
    ['ecarts', 'manquants', 'hors'].forEach(function (k) { n += r.nb ? r.nb[k] : (r[k] || []).length; (r[k] || []).forEach(function (x) { faux[x.pid] = true; }); });
    Object.keys(lacJson_(i.comptes2, {})).forEach(function (p) { faux[p] = true; });
    tot += n; juste += Math.max(0, n - Object.keys(faux).length);
  });
  cibles.forEach(function (c) { tot++; if (c.statut === 'conforme' && !c.date1) juste++; });
  // Un écart de moins de 3 jours, pas encore réglé, n'est ni bon ni mauvais.
  var ok = 0, ev = 0;
  ec.filter(function (e) { return e.moisEcart === mois; }).forEach(function (e) {
    if (e.regle && joursCal_(e.date, e.regle) <= ECART_JOURS) { ok++; ev++; } else if (e.regle || joursCal_(e.date, hNow_()) > ECART_JOURS) ev++;
  });
  var bons = cibles.filter(function (c) { return c.statut === 'conforme'; }).length;
  return [{ k: 'premier', nom: 'Premier comptage juste', aide: 'Articles justes dès le premier comptage du mois', v: tot ? nb_(pc_(juste, tot)) + ' %' : null, n: juste, t: tot },
    { k: 'regles', nom: 'Écarts réglés en 3 jours', aide: 'Cause choisie et stock corrigé dans Odoo', v: ev ? ok + ' sur ' + ev : null, n: ok, t: ev },
    { k: 'clients', nom: 'Erreurs chez le client', aide: 'Tickets Assistance confirmés comme erreur du dépôt', v: cli ? String(cli.filter(function (e) { return e.compte; }).length) : null, n: cli ? cli.filter(function (e) { return e.compte; }).length : 0, t: cli ? cli.length : 0 },
    { k: 'cibles', nom: 'Comptages ciblés conformes', aide: 'Articles comptés à la demande, égaux au stock d\'Odoo', v: cibles.length ? bons + ' sur ' + cibles.length : null, n: bons, t: cibles.length }];
}

/* ===================== Administration ===================== */

/** Écarts à montrer pour un mois : les siens, et tous ceux qui attendent encore leur cause. */
function ecartsAdmin_(mois, odoo) {
  var fin = finDuMois_(mois);
  return ecarts_(odoo).filter(function (e) { return e.moisEcart === mois || (!e.cause && jour_(e.date) <= fin); }).reverse()
    .sort(function (a, b) { return (a.cause ? 1 : 0) - (b.cause ? 1 : 0); }).map(function (e) {
      return { cle: e.cle, ref: e.ref, nom: e.nom, lieu: e.lieu, date: e.date, texte: e.texte, bouge: !!e.bouge, cible: e.type === 'cible', surprise: !!e.surprise, cause: e.cause, note: e.note, regle: e.regle, corrige: e.corrige };
    });
}
/** Ce que l'admin reçoit en plus à partir de l'écran des nouvelles règles. */
function admin2027_(mois) {
  var odoo = odooScores_(mois);
  return { regle: regle2027_(mois), bareme: bareme_(), causes: CAUSES_ECART.map(function (c) { return [c[0], c[1]]; }), causesClient: CAUSES_CLIENT.map(function (c) { return [c[0], c[1]]; }),
    ecarts: ecartsAdmin_(mois, odoo), creer: regle2027_(mois) ? creerOdoo_(mois) : [], clients: regle2027_(mois) ? erreursClient_(odoo, mois) : [], odoo: !!odoo };
}
/** Articles reçus à compléter dans Odoo, moins ceux complétés depuis. */
function creerOdoo_(mois) {
  var l = codesMois_(mois).creer.slice(0, 60);
  if (!l.length) return l;
  try {
    var infos = infosArticles_(l.map(function (x) { return { pid: x.pid }; }));
    l = l.map(function (x) {
      var i = infos[x.pid]; if (!i) return x;
      var codes = x.m.filter(function (t) { return t === 'code carton' && !i.codes.carton.length || t === 'code palette' && !i.codes.palette.length; }).map(function (t) { return t.slice(5); });
      return Object.assign(x, { m: manqueOdoo_(codes, i.pcb, i.upp) });
    }).filter(function (x) { return x.m.length; });
  } catch (e) { /* Odoo ne répond pas : la liste des fiches telle quelle */ }
  return l;
}
/** La direction choisit la cause d'un écart (ou d'une erreur client). Mois déjà clôturé : la perte compte dans le mois en cours. */
function adminEcart(cle, id, cause, texte, mois) {
  admin_(cle);
  var client = /^TK:\d+$/.test(id), liste = client ? CAUSES_CLIENT : CAUSES_ECART;
  if (cause && !liste.some(function (c) { return c[0] === cause; })) throw new Error('Cause inconnue');
  texte = String(texte || '').trim().slice(0, 200);
  if (cause === 'autre' && !texte) throw new Error('Précise la cause');
  var e = client ? (erreursClient_(odooScores_(mois), mois) || []).filter(function (x) { return x.cle === id; })[0] : ecartsBruts_().filter(function (x) { return x.cle === id; })[0];
  if (!e) throw new Error(client ? 'Ticket introuvable, ou Odoo ne répond pas : réessaie' : 'Écart introuvable');
  var clos = function (m) { return !!trouver_('HaccpRapports', 'mois', m); }, x = trouver_('EcartsCauses', 'cle', id), m = moisDe_(e.date);
  // Déjà compté dans un mois clôturé : son score ne bouge plus, et la perte n'est jamais prise deux fois.
  var avant = x ? x.cause : client ? e.cause : '', moisAvant = x && x.mois ? x.mois : m, compte = (x && x.compte === 'oui') || (coute_(liste, avant) && clos(moisAvant));
  if (compte) m = moisAvant; else if (clos(m)) m = moisCourant_();
  var l = { cause: cause || '', texte: texte, decide_le: hNow_().toISOString(), mois: m, compte: compte ? 'oui' : '' };
  if (x) majLigne_('EcartsCauses', 'cle', id, l); else ajouter_('EcartsCauses', Object.assign({ cle: id, ref: e.ref }, l));
  return adminEquipe(cle, mois);
}
/* ===================== Journal du mois (FOR-LOG-03) ===================== */

function tableLignes_(tab, m) { return tab(['Règle', 'Calcul', 'Points'], m.lignes.map(function (l) { return [esc_(l.a) + (l.d ? '<br><small>' + esc_(l.d) + '</small>' : ''), esc_(l.b), '<b>' + esc_(l.p) + '</b>']; })); }
/** Écarts et causes du mois. Sans prime. */
function journal2027_(tab, mois) {
  var nom = {}; CAUSES_ECART.forEach(function (c) { nom[c[0]] = c[1]; });
  var l = ecarts_(null).filter(function (e) { return e.moisEcart === mois; });
  return '<h3>Écarts confirmés et causes</h3>' + tab(['Article', 'Où et quand', 'Constat', 'Cause'], l.map(function (e) { return [esc_(e.ref), esc_(e.lieu) + ', ' + dateIso_(e.date), e.surprise ? 'Écart après un inventaire conforme' : e.type === 'introuvable' ? 'Article introuvable' : 'Écart confirmé', e.cause ? esc_(nom[e.cause] + (e.note ? ' : ' + e.note : '')) : 'en attente']; }));
}

/* ===== Push.gs ===== */
/**
 * EJEM Stock – notifications sur les téléphones de l'équipe du dépôt (OneSignal, gratuit) et page « Notifications ».
 * Propriétés du script : ONESIGNAL_APP_ID et ONESIGNAL_KEY (même appli OneSignal que Carburant), jamais dans le code.
 * Choix de Fares (20/12/2026) :
 *  - message du bureau et nouvelle version : toujours à tous les utilisateurs actifs, gardés 3 mois dans la page Notifications
 *    (même sans notifications activées), pastille de non lus ; « reçu par X sur Y » dans l'admin ;
 *  - nouvelle version : texte préparé dans VERSION_APPLI / VERSION_NOTES à chaque mise en ligne, relu et envoyé par l'admin ;
 *  - rappels automatiques, et seulement ceux-là : HACCP au profil Contrôle qualité (campagne photo 7 jours avant sa limite, le 18,
 *    passage prestataire 7 jours avant l'échéance et le jour du retard) ; zones d'inventaire pas encore comptées le 18 et le 24
 *    à tous les magasiniers (date limite le 27). Les e-mails au bureau continuent.
 */

var VERSION_APPLI = '7.6';
var VERSION_NOTES = 'Fin d\'inventaire plus rapide : le PDF et le mail partent juste après. Pour entrer dans l\'appli : touche ton visage, puis tape ton numéro de carte d\'identité. La connexion par e-mail n\'existe plus. Téléphone neuf ou changé : demande le lien d\'activation au bureau.';
var PUSH_MAX = 200, VERSION_MAX = 300, NOTIFS_JOURS = 90;
var PUSH_API = 'https://api.onesignal.com/notifications';
var PUSH_APPLI = 'https://faresmaazoun-ejem.github.io/EJEMinventaire/';
var RAPPEL_INV_JOURS = [18, 24], INVENTAIRE_LIMITE = 27;

function pushCles_() {
  var p = PropertiesService.getScriptProperties();
  return { app: p.getProperty('ONESIGNAL_APP_ID') || '', cle: p.getProperty('ONESIGNAL_KEY') || '' };
}
function pushIdValide_(id) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || '')); }
/** Équipe du dépôt seulement : l'équipe du magasin Lac ne reçoit ni messages ni rappels du dépôt. */
function actifsPush_() { return lire_('Magasiniers').filter(function (m) { return m.actif !== 'non' && siteDe_(m) === 'depot'; }); }

/** Ce que l'accueil du téléphone reçoit : l'appli OneSignal, l'abonnement connu et le nombre de non lus. */
function pushAccueil_(m) {
  var vu = String(m.notifs_vu || '');
  return { app: pushCles_().app, id: String(m.push_id || ''), nonLus: notifsDe_(m).filter(function (n) { return n.le > vu; }).length };
}

/** Notifications d'une personne sur 3 mois (plus récente d'abord) : messages et versions pour tous, rappels pour elle seule. */
function notifsDe_(m) {
  var depuis = new Date(Date.now() - NOTIFS_JOURS * 86400000).toISOString();
  return lire_('Messages').filter(function (x) {
    if (String(x.envoye_le) < depuis) return false;
    if (x.type === 'manuel' || x.type === 'version') return true;
    return (x.type === 'haccp' || x.type === 'inventaire' || x.type === 'qualite') && (' ' + x.destinataires + ' ').indexOf(' ' + m.id + ' ') >= 0;
  }).map(function (x) { return { le: String(x.envoye_le), type: x.type === 'manuel' ? 'bureau' : String(x.type), texte: String(x.texte) }; })
    .sort(function (a, b) { return a.le < b.le ? 1 : -1; });
}

/** Ouverture de la page Notifications : la liste, et l'heure de lecture est notée (la pastille disparaît). */
function notifs_(m) {
  var vu = String(m.notifs_vu || ''), liste = notifsDe_(m);
  majLigne_('Magasiniers', 'id', m.id, { notifs_vu: new Date().toISOString() });
  return { notifs: liste, vu: vu };
}

/** Le téléphone signale son abonnement OneSignal (ou sa fin, id vide). Un téléphone ne sert qu'une personne. */
function push_(m, q) {
  var id = String(q.id || '').trim();
  if (id && !pushIdValide_(id)) throw new Error('Abonnement aux notifications invalide');
  if (String(m.push_id || '') !== id) {
    if (id) lire_('Magasiniers').forEach(function (x) { if (x.id !== m.id && String(x.push_id) === id) majLigne_('Magasiniers', 'id', x.id, { push_id: '', push_le: '' }); });
    majLigne_('Magasiniers', 'id', m.id, { push_id: id, push_le: id ? new Date().toISOString() : '' });
  }
  return { id: id };
}

/** Envoie une notification aux abonnements donnés. Renvoie { id, envoyes, erreur } ; les abonnements refusés par OneSignal passent en ✗. */
function envoyerPush_(abos, titre, texte) {
  var k = pushCles_();
  if (!k.app || !k.cle) return { id: '', envoyes: 0, erreur: 'OneSignal non configuré' };
  var ids = abos.filter(pushIdValide_);
  if (!ids.length) return { id: '', envoyes: 0, erreur: 'Aucun téléphone abonné' };
  var rep = UrlFetchApp.fetch(PUSH_API, {
    method: 'post', contentType: 'application/json; charset=utf-8', muteHttpExceptions: true, headers: { Authorization: 'Key ' + k.cle },
    payload: JSON.stringify({ app_id: k.app, target_channel: 'push', include_subscription_ids: ids,
      headings: { en: titre, fr: titre }, contents: { en: texte, fr: texte }, web_url: PUSH_APPLI + '#notifs', chrome_web_icon: PUSH_APPLI + 'icon-192.png' })
  });
  var code = rep.getResponseCode(), r = {};
  try { r = JSON.parse(rep.getContentText() || '{}'); } catch (e) { r = {}; }
  var err = r.errors, invalides = err && !Array.isArray(err) ? (err.invalid_player_ids || err.invalid_subscription_ids || []) : [];
  if (invalides.length) retirerAbos_(invalides);
  else if (Array.isArray(err) && !r.id && /not subscribed/i.test(err.join(' '))) retirerAbos_(ids);
  if (code >= 300 || !r.id) {
    var t = Array.isArray(err) ? err.join(' ; ') : err ? JSON.stringify(err) : 'réponse ' + code;
    return { id: '', envoyes: 0, erreur: t.slice(0, 200) };
  }
  return { id: r.id, envoyes: ids.length - invalides.length, erreur: '' };
}
function retirerAbos_(ids) {
  lire_('Magasiniers').forEach(function (m) { if (m.push_id && ids.indexOf(String(m.push_id)) >= 0) majLigne_('Magasiniers', 'id', m.id, { push_id: '', push_le: '' }); });
}
function coupe_(t, n) { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; }

/** Garde le message pour les personnes données (page Notifications) et l'envoie sur leurs téléphones abonnés. */
function diffuser_(gens, type, par, titre, texte, version) {
  var abos = gens.filter(function (m) { return m.push_id; }).map(function (m) { return String(m.push_id); });
  var r = { id: '', envoyes: 0, erreur: abos.length ? 'OneSignal non configuré' : 'Aucun téléphone abonné' };
  if (abos.length && pushCles_().cle) {
    try { r = envoyerPush_(abos, titre, texte); } catch (e) { r = { id: '', envoyes: 0, erreur: String(e.message || e).slice(0, 200) }; }
  }
  ajouter_('Messages', { id: Utilities.getUuid(), envoye_le: new Date().toISOString(), par: par, type: type, texte: texte,
    destinataires: gens.map(function (m) { return m.id; }).join(' '), nb: gens.length, envoyes: r.envoyes, recus: '', onesignal_id: r.id, erreur: r.erreur, version: version || '' });
  return r;
}

/* ---------- Rappels automatiques (appelés par haccpQuotidien, tous les jours vers 7 h) ---------- */

/** Rappel automatique : ne bloque jamais le reste du contrôle quotidien. */
function rappelPush_(gens, type, texte) {
  try { if (gens.length) diffuser_(gens, type, 'auto', type === 'haccp' ? 'Rappel HACCP' : 'Rappel inventaire', coupe_(texte, PUSH_MAX)); }
  catch (e) { /* le rappel suivant réessaiera ; l'e-mail au bureau part de toute façon */ }
}
function qualitePush_() { return actifsPush_().filter(function (m) { return m.role === 'qualite'; }); }

/** Le 18 et le 24 du mois : zones d'inventaire pas encore comptées → tous les magasiniers. Rien si tout est compté. */
function rappelInventaire_(now) {
  var jour = jourDuMois_(now), cle = 'push_inv_' + moisDe_(now) + '_' + jour;
  if (RAPPEL_INV_JOURS.indexOf(jour) < 0 || reglage_(cle, '')) return false;
  var c = compteurInventaire_(moisDe_(now)), reste = c.zones.filter(function (z) { return !z.fait; });
  setReglage_(cle, 'fait');
  if (!reste.length) return false;
  var liste = reste.map(function (z) { return z.code + ' ' + z.zone; }).join(', ');
  rappelPush_(actifsPush_(), 'inventaire', (jour >= 24 ? 'Plus que ' + (INVENTAIRE_LIMITE - jour) + ' jours : il ' : 'Il ') + 'reste ' + reste.length +
    (reste.length > 1 ? ' zones' : ' zone') + ' à compter avant le ' + INVENTAIRE_LIMITE + ' : ' + liste + '.');
  return true;
}

/** HACCP au profil Contrôle qualité : campagne photo 7 jours avant sa limite (le 18) ; passages prestataires 7 jours avant et le jour du retard. */
function rappelsHaccp_(now) {
  var qui = qualitePush_(), fait = [];
  if (!qui.length) return fait;
  var mois = moisDe_(now), c = campagne_(mois);
  if (HACCP_LIMITE - jourDuMois_(now) === 7 && c.faites < c.total && !reglage_('push_campagne_' + mois, '')) {
    setReglage_('push_campagne_' + mois, 'fait');
    rappelPush_(qui, 'haccp', 'Dans 7 jours : limite de la campagne photo de ' + c.libelle + ' (' + c.faites + ' photos sur ' + c.total + '). Ouvre « HACCP dépôt ».');
    fait.push('campagne');
  }
  Object.keys(HACCP_PRESTA).forEach(function (t) {
    var e = etatPassages_(t), nom = t === 'nuisibles' ? 'Lutte contre les nuisibles' : 'Contrôle des extincteurs';
    if (!e.echeance) return;
    var etape = e.retard ? 'retard' : e.jours !== null && e.jours <= 7 ? 'j7' : '', cle = 'push_presta_' + t + '_' + etape;
    if (!etape || reglage_(cle, '') === e.echeance) return;
    setReglage_(cle, e.echeance);
    rappelPush_(qui, 'haccp', etape === 'retard' ? 'En retard : passage ' + HACCP_PRESTA[t].court.toLowerCase() + ' attendu le ' + dateCourte_(e.echeance) + '. Ouvre « ' + nom + ' » après le passage.'
      : 'Dans ' + e.jours + ' jours : passage ' + HACCP_PRESTA[t].court.toLowerCase() + ' (échéance ' + dateCourte_(e.echeance) + '). Ouvre « ' + nom + ' » pour le noter.');
    fait.push(t + '-' + etape);
  });
  return fait;
}

/* ---------- Administration (onglet Messages) ---------- */

function envoiTous_(type, titre, texte, max, version) {
  texte = String(texte || '').trim();
  if (!texte) throw new Error('Écris d\'abord le message');
  if (texte.length > max) throw new Error('Message trop long : ' + max + ' caractères au maximum');
  var gens = actifsPush_();
  if (!gens.length) throw new Error('Aucun utilisateur actif');
  var r = diffuser_(gens, type, 'admin', titre, texte, version), m = messagesAdmin_();
  if (r.erreur) m.avertissement = 'Gardé dans la page Notifications de l\'équipe, mais aucune notification n\'est partie : ' + r.erreur;
  return m;
}
function adminMessage(cle, texte) { admin_(cle); return envoiTous_('manuel', 'Message du bureau', texte, PUSH_MAX); }
function adminVersion(cle, texte) {
  admin_(cle);
  if (lire_('Messages').some(function (m) { return m.type === 'version' && String(m.version) === VERSION_APPLI; })) throw new Error('La version ' + VERSION_APPLI + ' est déjà annoncée');
  return envoiTous_('version', 'Nouvelle version', texte, VERSION_MAX, VERSION_APPLI);
}
function adminMessages(cle) { admin_(cle); return messagesAdmin_(); }
/** À lancer depuis l'éditeur Apps Script (Exécuter) : annonce VERSION_APPLI à toute l'équipe avec VERSION_NOTES, comme le bouton « Annoncer à tous ». Une seule fois par version. */
function annoncerVersionEditeur() {
  if (lire_('Messages').some(function (m) { return m.type === 'version' && String(m.version) === VERSION_APPLI; })) throw new Error('La version ' + VERSION_APPLI + ' est déjà annoncée');
  var r = envoiTous_('version', 'Nouvelle version', VERSION_NOTES, VERSION_MAX, VERSION_APPLI);
  Logger.log('Version ' + VERSION_APPLI + ' annoncée' + (r.avertissement ? ' : ' + r.avertissement : ''));
  return r;
}

/** Version à annoncer, ✓/✗ par personne et 20 derniers envois (messages et versions) avec « reçu par X sur Y » relu chez OneSignal (3 jours). */
function messagesAdmin_() {
  var k = pushCles_(), tous = lire_('Messages');
  var lignes = tous.filter(function (m) { return m.type === 'manuel' || m.type === 'version'; })
    .sort(function (a, b) { return String(a.envoye_le) < String(b.envoye_le) ? 1 : -1; }).slice(0, 20);
  var limite = new Date(Date.now() - 3 * 86400000).toISOString();
  var arelire = lignes.filter(function (m) { return m.onesignal_id && String(m.envoye_le) > limite && String(m.recus) !== String(m.envoyes); });
  if (k.cle && arelire.length) {
    try {
      UrlFetchApp.fetchAll(arelire.map(function (m) {
        return { url: PUSH_API + '/' + encodeURIComponent(m.onesignal_id) + '?app_id=' + encodeURIComponent(k.app), headers: { Authorization: 'Key ' + k.cle }, muteHttpExceptions: true };
      })).forEach(function (rep, i) {
        if (rep.getResponseCode() !== 200) return;
        var s = {}; try { s = JSON.parse(rep.getContentText() || '{}'); } catch (e) { s = {}; }
        var n = s.successful == null ? '' : String(+s.successful || 0);
        if (n !== '' && n !== String(arelire[i].recus)) { arelire[i].recus = n; majLigne_('Messages', 'id', arelire[i].id, { recus: n }); }
      });
    } catch (e) { /* liste affichée sans mise à jour */ }
  }
  return {
    configure: !!(k.app && k.cle),
    version: { num: VERSION_APPLI, notes: VERSION_NOTES, max: VERSION_MAX, annoncee: tous.some(function (m) { return m.type === 'version' && String(m.version) === VERSION_APPLI; }) },
    equipe: actifsPush_().map(function (m) { return { nom: m.nom, role: m.role === 'qualite' ? 'Contrôle qualité' : 'Magasinier', actif: !!m.push_id, depuis: m.push_le ? String(m.push_le).slice(0, 10) : '' }; }),
    messages: lignes.map(function (m) {
      return { le: String(m.envoye_le), type: m.type === 'version' ? 'version' : 'bureau', texte: String(m.texte), nb: +m.nb || 0, envoyes: +m.envoyes || 0,
        recus: m.recus === '' ? null : +m.recus, erreur: String(m.erreur || '') };
    })
  };
}

/* ===== Fournisseurs.gs ===== */
/**
 * EJEM Stock – évaluation des fournisseurs (PRO-ACH-01, PCS-ACH-01) et KPI n° 1 (EN-QUA-05). Lecture seule dans Odoo.
 *
 * Période = ANNÉE CIVILE choisie (01/01 au 31/12, heure de Tunis) ; seuls les fournisseurs (société mère) qui ont une réception
 * d'achat d'articles en vente validée au dépôt dans l'année apparaissent, triés par nombre de réceptions (décisions du 20/12/2026).
 * Score = réception 50 % + délais 25 % + attestation 25 % :
 *  - réception   : score moyen des fiches FOR-LOG-02 de l'année ;
 *  - délais      : quantité reçue au plus tard le jour prévu ÷ quantité commandée, sur les lignes de commande d'achat prévues dans
 *                  l'année. Un reste non livré puis recommandé compte UNE SEULE FOIS, à sa première date prévue (décision du 25/12/2026) :
 *                  le taux Odoo (12 mois glissants), affiché pour information, le recompte à chaque nouvelle commande ;
 *  - attestation : (articles alimentaires certifiés + articles non alimentaires) ÷ articles livrés dans l'année = taux de conformité
 *                  au certificat sanitaire.
 * Malus NC : 5 points par alerte qualité de l'année de cause fournisseur (Défaut de fabrication, Erreur de conditionnement
 *              fournisseur), 20 points au plus, retirés du score.
 * Critère sans donnée : retiré, son poids va aux autres. Classes : A ≥ 80, B ≥ 60, C en dessous, dès 1 réception.
 * KPI n° 1 (pondéré) = réceptions de l'année venant de fournisseurs classés A ÷ réceptions des fournisseurs notés.
 */
var EVAL_FOURNISSEUR = { poids: { rec: 50, delai: 25, att: 25 }, classes: { A: 80, B: 60 } };
/** Malus NC (décision du 20/12/2026) : 5 points par alerte qualité de l'année dont la cause est chez le fournisseur, 20 au plus. */
var MALUS_NC = { points: 5, max: 20, causes: ['Défaut de fabrication', 'Erreur de conditionnement fournisseur'] };

/** Score final : score des critères moins le malus NC, jamais sous 0. */
function scoreAvecMalus_(base, nNC) {
  if (base === null || base === undefined) return null;
  var m = Math.min(MALUS_NC.max, MALUS_NC.points * (Number(nNC) || 0));
  return Math.max(0, Math.round((base - m) * 10) / 10);
}

/** Alertes qualité de l'année de cause fournisseur, comptées par société fournisseur : { id société: [noms QA…] }. */
function ncFournisseursAnnee_(P, S) {
  var causes = odoo_('quality.reason', 'search_read', [[['name', 'in', MALUS_NC.causes]]], { fields: ['id'] }).map(function (x) { return x.id; });
  if (!causes.length) return {};
  var al = odoo_('quality.alert', 'search_read', [[['reason_id', 'in', causes], ['partner_id', '!=', false],
    ['create_date', '>=', utcOdoo_(P.debut)], ['create_date', '<', utcOdoo_(P.fin)]]], { fields: ['name', 'partner_id'] });
  S.charger(al.map(function (a) { return m2o_(a.partner_id); }));
  var r = {};
  al.forEach(function (a) { var c = S.de(m2o_(a.partner_id)); (r[c] = r[c] || []).push(a.name); });
  return r;
}

function classeFournisseur_(s) {
  if (s === null || s === undefined) return null;
  return s >= EVAL_FOURNISSEUR.classes.A ? 'A' : s >= EVAL_FOURNISSEUR.classes.B ? 'B' : 'C';
}

/** Score combiné : c = {rec, delai, att} en %, null = pas de donnée (poids réparti sur les autres critères). */
function scoreFournisseur_(c) {
  var P = EVAL_FOURNISSEUR.poids, tot = 0, pds = 0;
  Object.keys(P).forEach(function (k) { if (c[k] !== null && c[k] !== undefined && !isNaN(c[k])) { tot += Number(c[k]) * P[k]; pds += P[k]; } });
  return pds ? Math.round(tot / pds * 10) / 10 : null;
}

/** Bornes de l'année civile à l'heure de Tunis (UTC+1, sans heure d'été). */
function anneeFournisseurs_(annee, maintenant) {
  var t0 = maintenant ? new Date(maintenant).getTime() : Date.now();
  var A = Number(annee) || Number(Utilities.formatDate(new Date(t0), TZ, 'yyyy'));
  var debut = Date.UTC(A, 0, 1) - 3600000, fin = Date.UTC(A + 1, 0, 1) - 3600000;
  return { annee: A, debut: debut, fin: fin, jusqua: Math.min(fin, t0), t0: t0 };
}
function jourTunis_(d) { return Utilities.formatDate(new Date(String(d).replace(' ', 'T') + (String(d).indexOf('Z') < 0 && String(d).length <= 19 ? 'Z' : '')), TZ, 'yyyy-MM-dd'); }
function parPaquets_(ids, n, f) { var r = []; for (var i = 0; i < ids.length; i += n) r = r.concat(f(ids.slice(i, i + n))); return r; }
function pct1_(a, b) { return b ? Math.round(a / b * 1000) / 10 : null; }

/** Rattache les contacts à leur société (cache partagé par un calcul). */
function societes_() {
  var nomDe = {}, comDe = {};
  var charger = function (ids) {
    var manque = ids.filter(function (id) { return id && comDe[id] === undefined; });
    if (manque.length) odoo_('res.partner', 'read', [manque], { fields: ['name', 'commercial_partner_id'] }).forEach(function (p) {
      var c = m2o_(p.commercial_partner_id) || p.id; comDe[p.id] = c;
      if (Array.isArray(p.commercial_partner_id)) nomDe[c] = nomDe[c] || p.commercial_partner_id[1];
      if (c === p.id) nomDe[c] = p.name;
    });
  };
  return { charger: charger, de: function (id) { return comDe[id] || id; }, nom: function (c) { return nomDe[c] || ''; } };
}

/** Réceptions d'achat du dépôt validées dans la période (articles en vente), avec leurs lignes. */
function receptionsAnnee_(P, partenaire) {
  var dom = [['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['state', '=', 'done'], ['date_done', '>=', utcOdoo_(P.debut)], ['date_done', '<', utcOdoo_(P.fin)],
    ['move_ids.purchase_line_id', '!=', false], ['move_ids.product_id.sale_ok', '=', true], ['partner_id', '!=', false]];
  if (partenaire) dom.push(['partner_id', 'child_of', [partenaire]]);
  return odoo_('stock.picking', 'search_read', [dom], { fields: ['name', 'partner_id', 'date_done', 'origin'], order: 'date_done desc' });
}
/** Mouvements faits des réceptions, articles en vente, avec le modèle d'article. */
function lignesReceptions_(pickIds) {
  if (!pickIds.length) return [];
  var mv = parPaquets_(pickIds, 300, function (ids) {
    return odoo_('stock.move', 'search_read', [[['picking_id', 'in', ids], ['state', '=', 'done'], ['product_id.sale_ok', '=', true]]],
      { fields: ['picking_id', 'product_id', 'purchase_line_id', 'date', 'quantity'] });
  });
  var pids = {}; mv.forEach(function (m) { pids[m2o_(m.product_id)] = true; });
  var tmpl = {};
  parPaquets_(Object.keys(pids).map(Number), 300, function (ids) { return odoo_('product.product', 'read', [ids], { fields: ['product_tmpl_id', 'default_code', 'name'] }); })
    .forEach(function (p) { tmpl[p.id] = { t: m2o_(p.product_tmpl_id), code: p.default_code || '', nom: p.name || '' }; });
  mv.forEach(function (m) { var x = tmpl[m2o_(m.product_id)] || {}; m.tmpl = x.t || m2o_(m.product_id); m.code = x.code || ''; m.nom = x.nom || ''; });
  return mv;
}
/** Modèles d'articles : alimentaire ? certifié (PDF d'attestation) ? */
function etatAttestations_(tids) {
  var E = {};
  if (!tids.length) return E;
  parPaquets_(tids, 300, function (ids) {
    return odoo_('product.template', 'search_read', [[['id', 'in', ids], ['active', 'in', [true, false]]]], { fields: ['x_studio_article_alimentaire'] });
  }).forEach(function (t) { E[t.id] = { alim: !!t.x_studio_article_alimentaire, cert: false }; });
  parPaquets_(tids, 300, function (ids) {
    return odoo_('product.template', 'search_read', [[['id', 'in', ids], ['active', 'in', [true, false]], ['x_studio_attestation_sanitaire', '!=', false]]], { fields: ['id'] });
  }).forEach(function (t) { if (E[t.id]) E[t.id].cert = true; });
  return E;
}
/**
 * Un reste non livré puis recommandé ne compte qu'une fois, à sa première date prévue. Même fournisseur, même article : la nouvelle commande
 * créée à partir de la dernière livraison de l'ancienne reprend d'abord son reste (déjà compté, donc retiré), et ce qui arrive solde d'abord ce reste.
 * Entrée : lignes avec recu, ouvert (encore attendu), derniere (jour de la dernière livraison) et aLHeure. Ajoute qteComptee et corrige aLHeure.
 */
function resteUneFois_(lignes) {
  var G = {};
  lignes.forEach(function (l) {
    l.qteComptee = Number(l.product_qty);
    if (!l.product_id || !l.create_date) return;
    l.cree = jourTunis_(String(l.create_date).slice(0, 19));
    l.reste = Math.max(0, l.qteComptee - l.recu - l.ouvert);
    var k = m2o_(l.partner_id) + '-' + m2o_(l.product_id); (G[k] = G[k] || []).push(l);
  });
  Object.keys(G).forEach(function (k) {
    var ls = G[k].sort(function (a, b) { return String(a.create_date) < String(b.create_date) ? -1 : String(a.create_date) > String(b.create_date) ? 1 : a.id - b.id; });
    ls.forEach(function (l, i) {
      var repris = 0;
      ls.slice(0, i).forEach(function (p) {
        if (p.repris || !p.reste || m2o_(p.order_id) === m2o_(l.order_id) || l.cree < (p.derniere || p.cree)) return;
        p.repris = true; repris += p.reste;
      });
      repris = Math.min(repris, l.qteComptee);
      l.qteComptee -= repris; l.aLHeure = Math.max(0, l.aLHeure - repris);
    });
  });
  return lignes;
}
/** Lignes de commande d'achat prévues dans la période (jusqu'à aujourd'hui) : quantité comptée et quantité reçue au plus tard le jour prévu. */
function delaisAnnee_(P, partenaires) {
  if (!partenaires.length) return [];
  var lignes = odoo_('purchase.order.line', 'search_read', [[['order_id.state', 'in', ['purchase', 'done']], ['partner_id', 'child_of', partenaires],
    ['date_planned', '>=', utcOdoo_(P.debut)], ['date_planned', '<', utcOdoo_(P.jusqua)], ['display_type', '=', false], ['product_qty', '>', 0],
    ['product_id.type', '!=', 'service']]], { fields: ['partner_id', 'product_qty', 'date_planned', 'move_ids', 'order_id', 'product_id', 'create_date'] });
  var mids = []; lignes.forEach(function (l) { mids = mids.concat(l.move_ids || []); });
  var M = {};
  parPaquets_(mids, 300, function (ids) {
    return odoo_('stock.move', 'search_read', [[['id', 'in', ids], ['state', '!=', 'cancel'], ['picking_code', '=', 'incoming']]], { fields: ['date', 'quantity', 'product_uom_qty', 'state'] });
  }).forEach(function (m) { M[m.id] = m; });
  lignes.forEach(function (l) {
    var j = jourTunis_(l.date_planned), ok = 0;
    l.recu = 0; l.ouvert = 0; l.derniere = '';
    (l.move_ids || []).forEach(function (id) {
      var m = M[id]; if (!m) return;
      if (m.state !== 'done') { l.ouvert += Number(m.product_uom_qty || 0); return; }
      var d = jourTunis_(m.date), q = Number(m.quantity || 0);
      l.recu += q; if (d > l.derniere) l.derniere = d; if (d <= j) ok += q;
    });
    l.aLHeure = Math.min(ok, Number(l.product_qty));
  });
  return resteUneFois_(lignes);
}

function evaluationFournisseurs_(annee, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), erreurs = [], S = societes_(), mois = {};
  // 1. Périmètre : réceptions de l'année, regroupées par société.
  var recs = receptionsAnnee_(P);
  S.charger(recs.map(function (p) { return m2o_(p.partner_id); }));
  var F = {}, pickDe = {};
  recs.forEach(function (p) {
    var c = S.de(m2o_(p.partner_id));
    var f = F[c] || (F[c] = { id: c, nom: S.nom(c), nRec: 0, rec: null, nFiches: 0, delai: null, qOk: 0, qTot: 0, delaiOdoo: null,
      att: null, nAtt: 0, tAtt: 0, alimCert: 0, alimSans: 0, nonAlim: 0 });
    f.nRec++; pickDe[p.id] = c;
  });
  var com = Object.keys(F).map(Number);
  // 2. Attestation : articles livrés dans l'année.
  try {
    var mv = lignesReceptions_(recs.map(function (p) { return p.id; })), vus = {}, tids = {};
    mv.forEach(function (m) { tids[m.tmpl] = true; });
    var E = etatAttestations_(Object.keys(tids).map(Number));
    mv.forEach(function (m) {
      var c = pickDe[m2o_(m.picking_id)], f = F[c], k = c + '-' + m.tmpl, e = E[m.tmpl];
      if (!f || !e || vus[k]) return; vus[k] = true;
      f.tAtt++;
      if (!e.alim) { f.nonAlim++; f.nAtt++; } else if (e.cert) { f.alimCert++; f.nAtt++; } else f.alimSans++;
    });
    com.forEach(function (c) { var f = F[c]; f.att = pct1_(f.nAtt, f.tAtt); });
  } catch (e) { erreurs.push('Attestations illisibles : ' + e.message); }
  // 3. Délais de l'année (calcul de l'appli) + taux Odoo 12 mois glissants pour information.
  try {
    var L = delaisAnnee_(P, com);
    S.charger(L.map(function (l) { return m2o_(l.partner_id); }));
    L.forEach(function (l) { var f = F[S.de(m2o_(l.partner_id))]; if (!f) return; f.qOk += l.aLHeure; f.qTot += l.qteComptee;
      var j = jourTunis_(l.date_planned).slice(0, 7), x = mois[j] || (mois[j] = [0, 0]); x[0] += l.aLHeure; x[1] += l.qteComptee; });
    com.forEach(function (c) { var f = F[c]; f.delai = pct1_(f.qOk, f.qTot); });
  } catch (e) { erreurs.push('Délais de l\'année illisibles : ' + e.message); }
  try {
    if (com.length) odoo_('res.partner', 'read', [com], { fields: ['name', 'on_time_rate'] }).forEach(function (p) {
      var f = F[p.id]; if (!f) return; f.nom = p.name || f.nom;
      var v = Number(p.on_time_rate); if (p.on_time_rate !== false && p.on_time_rate !== null && v >= 0) f.delaiOdoo = Math.round(v * 10) / 10;
    });
  } catch (e) { erreurs.push('Taux Odoo 12 mois illisible avec ce compte : colonne vide (sans effet sur le score).'); }
  // 4. Fiches de réception FOR-LOG-02 de l'année.
  var fiches = lire_('Receptions').filter(function (r) {
    var t = new Date(r.fin).getTime();
    return r.fournisseur_id && r.score !== '' && r.score !== undefined && t >= P.debut && t < P.fin;
  });
  try { S.charger(fiches.map(function (r) { return Number(r.fournisseur_id); })); } catch (e) { erreurs.push('Fiches : ' + e.message); }
  var som = {};
  fiches.forEach(function (r) { var c = S.de(Number(r.fournisseur_id)); if (!F[c]) return; som[c] = (som[c] || 0) + Number(r.score); F[c].nFiches++; });
  com.forEach(function (c) { var f = F[c]; if (f.nFiches) f.rec = Math.round(som[c] / f.nFiches * 10) / 10; });
  // 5. Malus NC (alertes qualité de cause fournisseur), puis score, classe et KPI pondéré par le nombre de réceptions.
  var NC = {};
  try { NC = ncFournisseursAnnee_(P, S); } catch (e) { erreurs.push('Alertes qualité illisibles avec ce compte : malus NC non appliqué (' + e.message + ').'); }
  var l = com.map(function (c) {
    var f = F[c]; f.nc = NC[c] || []; f.nNC = f.nc.length;
    f.scoreBase = scoreFournisseur_(f); f.malus = f.scoreBase === null ? 0 : Math.min(MALUS_NC.max, MALUS_NC.points * f.nNC);
    f.score = scoreAvecMalus_(f.scoreBase, f.nNC); f.classe = classeFournisseur_(f.score); return f;
  })
    .sort(function (a, b) { return b.nRec - a.nRec || String(a.nom).localeCompare(String(b.nom)); });
  var notes = l.filter(function (f) { return f.score !== null; });
  var nb = function (k) { return notes.filter(function (f) { return f.classe === k; }).length; };
  var recA = notes.filter(function (f) { return f.classe === 'A'; }).reduce(function (s, f) { return s + f.nRec; }, 0);
  var recT = notes.reduce(function (s, f) { return s + f.nRec; }, 0);
  return {
    annee: P.annee, fournisseurs: l, mois: mois, erreurs: erreurs, calcule_le: new Date(P.t0).toISOString(), poids: EVAL_FOURNISSEUR.poids, classes: EVAL_FOURNISSEUR.classes,
    kpi: { v: pct1_(recA, recT), recA: recA, recT: recT, receptions: recs.length, a: nb('A'), b: nb('B'), c: nb('C'), t: notes.length, sans: l.length - notes.length }
  };
}

/** Évaluation d'une année, gardée 30 min (forcer = recalculer). mois = { « aaaa-MM » : [quantité à l'heure, quantité commandée] }. */
function evaluationGardee_(annee, forcer, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), cache = CacheService.getScriptCache(), k = 'eval_four_v4_' + P.annee, x = forcer ? null : cache.get(k);
  if (x) return JSON.parse(x);
  var r = evaluationFournisseurs_(P.annee, maintenant);
  try { cache.put(k, JSON.stringify(r), 1800); } catch (e) { /* trop gros pour le cache : sans cache */ }
  return r;
}
function adminFournisseurs(cle, forcer, annee) { admin_(cle); return evaluationGardee_(annee, forcer); }

/** Détail d'un fournisseur pour une année : ses réceptions (à l'heure ?, fiche, NC) et ses articles livrés. */
function detailFournisseur_(id, annee, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), c = Number(id);
  var recs = receptionsAnnee_(P, c), mv = lignesReceptions_(recs.map(function (p) { return p.id; }));
  // À l'heure : chaque ligne reçue au plus tard le jour prévu sur sa ligne de commande.
  var lids = {}; mv.forEach(function (m) { if (m.purchase_line_id) lids[m2o_(m.purchase_line_id)] = true; });
  var prevu = {};
  parPaquets_(Object.keys(lids).map(Number), 300, function (ids) { return odoo_('purchase.order.line', 'read', [ids], { fields: ['date_planned', 'order_id'] }); })
    .forEach(function (l) { prevu[l.id] = { j: jourTunis_(l.date_planned), po: Array.isArray(l.order_id) ? l.order_id[1] : '' }; });
  var parPick = {};
  mv.forEach(function (m) {
    var x = parPick[m2o_(m.picking_id)] || (parPick[m2o_(m.picking_id)] = { retard: null, po: {} }), p = prevu[m2o_(m.purchase_line_id)];
    if (!p) return; if (p.po) x.po[p.po] = true; if (x.retard === null) x.retard = 0;
    var j = jourTunis_(m.date), r = Math.round((new Date(j) - new Date(p.j)) / 86400000);
    if (r > x.retard) x.retard = r;
  });
  var fiches = lire_('Receptions');
  var lignes = recs.map(function (p) {
    var x = parPick[p.id] || { retard: null, po: {} }, f = fiches.filter(function (r) { return String(r.reception_id) === String(p.id); })[0];
    return { id: p.id, date: jourTunis_(p.date_done), nom: p.name, commande: Object.keys(x.po).join(', ') || p.origin || '', retard: x.retard,
      fiche: f ? { id: f.id, score: f.score === '' ? null : Number(f.score), nc: lignesNC_(f.reponses) } : null };
  });
  var tids = {}; mv.forEach(function (m) { tids[m.tmpl] = tids[m.tmpl] || { code: m.code, nom: m.nom, n: 0 }; tids[m.tmpl].n++; });
  var E = etatAttestations_(Object.keys(tids).map(Number));
  var articles = Object.keys(tids).map(function (t) {
    var e = E[t] || {}, a = tids[t];
    return { code: a.code, nom: a.nom, livraisons: a.n, etat: !e.alim ? 'non alimentaire' : e.cert ? 'alimentaire certifié' : 'alimentaire sans attestation' };
  }).sort(function (a, b) { return a.etat === b.etat ? String(a.code).localeCompare(String(b.code)) : a.etat < b.etat ? -1 : 1; });
  var ev = evaluationFournisseurs_(P.annee, maintenant).fournisseurs.filter(function (f) { return f.id === c; })[0] || null;
  return { annee: P.annee, fournisseur: ev, receptions: lignes, articles: articles };
}
function adminFournisseurDetail(cle, id, annee) { admin_(cle); return detailFournisseur_(id, annee); }

/** Bilan annuel PDF à envoyer au fournisseur. */
function adminFournisseurPdf(cle, id, annee) {
  admin_(cle);
  var d = detailFournisseur_(id, annee), f = d.fournisseur || { nom: '?' };
  var v = function (x) { return x === null || x === undefined ? 'pas de donnée' : String(x).replace('.', ',') + ' %'; };
  var coul = { A: '#1e8449', B: '#d68910', C: '#c0392b' }[f.classe] || '#7f8c8d';
  var axes = [];
  if (f.delai !== null && f.delai < 90) axes.push('Respect des délais : ' + v(f.delai) + ' des quantités livrées à la date prévue. Merci de confirmer vos dates de livraison et de nous prévenir en cas de retard.');
  if (f.alimSans) axes.push('Attestation sanitaire : ' + f.alimSans + ' article(s) alimentaire(s) livré(s) sans attestation enregistrée chez nous. Merci de nous envoyer l\'attestation en cours de validité.');
  if (f.nNC) axes.push('Non-conformités : ' + f.nNC + ' alerte(s) qualité de cause fournisseur cette année (' + (f.nc || []).join(', ') + '), soit ' + f.malus + ' points de malus. Merci de nous indiquer les actions prises.');
  var ncs = {}; d.receptions.forEach(function (r) { if (r.fiche) r.fiche.nc.forEach(function (n) { ncs[n] = (ncs[n] || 0) + 1; }); });
  Object.keys(ncs).sort(function (a, b) { return ncs[b] - ncs[a]; }).slice(0, 5).forEach(function (n) { axes.push('Réception : « ' + n + ' » constaté ' + ncs[n] + ' fois.'); });
  var lg = logoPdf_(), logo = lg ? '<img src="' + lg + '">' : '';
  var td = 'style="border:1px solid #ccc;padding:4px 6px"';
  var html = '<html><body style="font-family:Arial;font-size:11px;color:#222">' +
    '<table style="width:100%"><tr><td>' + logo + '</td><td style="text-align:right"><b style="font-size:16px">Bilan annuel fournisseur ' + d.annee + '</b><br>PRO-ACH-01 · évaluation des fournisseurs</td></tr></table>' +
    '<h2 style="margin:10px 0 4px">' + esc_(f.nom) + ' <span style="background:' + coul + ';color:#fff;padding:2px 10px;border-radius:8px">' + (f.classe || '–') + '</span> ' + v(f.score).replace(' %', ' / 100') + '</h2>' +
    '<p>Période : du 01/01/' + d.annee + ' au 31/12/' + d.annee + ' · ' + d.receptions.length + ' réception(s) au dépôt.</p>' +
    '<table style="border-collapse:collapse;width:100%"><tr><th ' + td + '>Critère</th><th ' + td + '>Poids</th><th ' + td + '>Résultat</th><th ' + td + '>Détail</th></tr>' +
    '<tr><td ' + td + '>Fiches de réception FOR-LOG-02</td><td ' + td + '>50 %</td><td ' + td + '>' + v(f.rec) + '</td><td ' + td + '>' + (f.nFiches || 0) + ' fiche(s)</td></tr>' +
    '<tr><td ' + td + '>Délais (quantité livrée à la date prévue)</td><td ' + td + '>25 %</td><td ' + td + '>' + v(f.delai) + '</td><td ' + td + '>Taux Odoo 12 mois glissants : ' + v(f.delaiOdoo) + ' (information)</td></tr>' +
    '<tr><td ' + td + '>Conformité au certificat sanitaire</td><td ' + td + '>25 %</td><td ' + td + '>' + v(f.att) + '</td><td ' + td + '>' + (f.alimCert || 0) + ' alimentaire(s) certifié(s), ' + (f.nonAlim || 0) + ' non alimentaire(s), ' + (f.alimSans || 0) + ' sans attestation, sur ' + (f.tAtt || 0) + ' article(s) livré(s)</td></tr>' +
    '<tr><td ' + td + '>Malus non-conformités</td><td ' + td + '>−5 par NC (20 au plus)</td><td ' + td + '>' + (f.malus ? '−' + f.malus : '0') + '</td><td ' + td + '>' + (f.nNC ? f.nNC + ' alerte(s) qualité de cause fournisseur : ' + esc_((f.nc || []).join(', ')) : 'Aucune alerte qualité de cause fournisseur') + '</td></tr></table>' +
    '<h3>Réceptions</h3><table style="border-collapse:collapse;width:100%"><tr><th ' + td + '>Date</th><th ' + td + '>Réception</th><th ' + td + '>Commande</th><th ' + td + '>À l\'heure</th><th ' + td + '>Score fiche</th><th ' + td + '>Non-conformités</th></tr>' +
    d.receptions.map(function (r) {
      return '<tr><td ' + td + '>' + r.date.split('-').reverse().join('/') + '</td><td ' + td + '>' + esc_(r.nom) + '</td><td ' + td + '>' + esc_(r.commande) + '</td><td ' + td + '>' + (r.retard === null ? '–' : r.retard > 0 ? 'Non (+' + r.retard + ' j)' : 'Oui') +
        '</td><td ' + td + '>' + (r.fiche ? v(r.fiche.score) : '–') + '</td><td ' + td + '>' + (r.fiche && r.fiche.nc.length ? esc_(r.fiche.nc.join(' ; ')) : '–') + '</td></tr>';
    }).join('') + '</table>' +
    '<h3>Axes d\'amélioration</h3>' + (axes.length ? '<ul>' + axes.map(function (a) { return '<li>' + esc_(a) + '</li>'; }).join('') + '</ul>' : '<p>Aucun : merci pour la qualité de vos livraisons.</p>') +
    '<p style="color:#666;font-size:9px">Classes : A ≥ 80, B 60 à 79, C &lt; 60. Critère sans donnée : poids réparti sur les autres. Document établi par EJEM le ' + Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy') + '.</p></body></html>';
  var b = Utilities.newBlob(html, 'text/html', 'bilan.html').getAs('application/pdf');
  var nom = 'Bilan-fournisseur-' + d.annee + '-' + String(f.nom).replace(/[^\w]+/g, '-').slice(0, 40) + '.pdf';
  return { nom: nom, base64: Utilities.base64Encode(b.getBytes()) };
}

/* ===== AlerteQualite.gs ===== */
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
 *  - depuis le 01/01/2027 (direction) : plus de gravité, 15 jours pour toutes les alertes ; l'achat clôture à la prochaine réception de l'article.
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
var AQ_DELAI = 15;   // jours, pour toutes les non-conformités (PRO-MAN-02)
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

function aqEcheance_(a) { return Utilities.formatDate(new Date(new Date(a.date).getTime() + AQ_DELAI * 86400000), TZ, 'dd/MM/yyyy'); }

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
    semblables: semblables === null ? '' : semblables };
  var err = [];
  if (!essai) {
    try { aqOdoo_(a, art, f, v, blobs); } catch (e) { err.push('alerte Odoo non créée : ' + e.message); }
  }
  a.erreur = err.join(' ; ');
  try { aqMail_(a, blobs); } catch (e) { err.push('mail non envoyé : ' + e.message); }
  a.erreur = err.join(' ; ');
  ajouter_('AlertesQualite', a);
  try { aqPush_(a); } catch (e) { /* la notification n'empêche jamais l'alerte */ }
  return { id: a.id, odoo: a.odoo_nom, essai: essai, fournisseur: f.nom, erreur: a.erreur };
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
    '<li>À traiter avant le ' + aqEcheance_(a) + '</li></ul>' +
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
  var id = odoo_('quality.alert', 'create', [vals]);
  id = Array.isArray(id) ? id[0] : id;
  a.odoo_id = id;
  try { a.odoo_nom = odoo_('quality.alert', 'read', [[id]], { fields: ['name'] })[0].name || ''; } catch (e) { a.odoo_nom = ''; }
}

function aqTable_(titre, lignes) {
  return '<table border="1" cellpadding="6" style="border-collapse:collapse;border-color:#cfd3d8;font-size:13px;width:100%;max-width:720px;margin:0 0 16px">' +
    '<caption style="text-align:left;font-weight:bold;font-size:15px;color:#714B67;padding:4px 0">' + titre + '</caption>' +
    lignes.map(function (l) { return '<tr><th style="text-align:left;vertical-align:top;width:33%;background:#f7f5f7">' + esc_(l[0]) + '</th><td>' + esc_(l[1]) + '</td></tr>'; }).join('') + '</table>';
}

/** Mail de l'alerte : signalement, délai, suite à donner (qui, quoi, pour quand), procédure. */
function aqMail_(a, blobs) {
  var dest = reglage_('aq_emails', AQ_EMAIL_DEFAUT);
  if (!dest) return;
  var essai = a.mode !== 'reel', fin = aqEcheance_(a), num = a.odoo_nom || '';
  var suite = [['Achat, dès réception', 'Valider ou rejeter la NC dans Odoo (Qualité › Alertes qualité), envoyer la réclamation écrite au fournisseur'],
    ['Achat, avant le ' + fin, 'Remplir la cause, la décision sur le produit et les actions correctives'],
    ['Achat, à la prochaine réception de l’article (sans nouvelle réception : 30 jours après les actions)', 'Vérifier l’efficacité, puis clôturer']];
  if (a.isole === AQ_ISOLE.non) suite.unshift(['Dépôt, tout de suite', 'Isoler le stock en zone NC']);
  if (!essai && !a.odoo_id) suite.unshift(['Achat, tout de suite', 'Créer l’alerte à la main dans Odoo : elle n’a pas pu être créée (' + (a.erreur || 'erreur') + ')']);
  MailApp.sendEmail({
    to: dest, name: 'EJEM Alerte qualité',
    subject: (essai ? '[ESSAI] ' : '') + 'ALERTE QUALITÉ ' + (num ? num + ' (' + a.id + ')' : a.id) + ' – ' + a.produit + (a.fournisseur ? ' – ' + a.fournisseur : '') + ' (' + a.lieu + ')',
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2328">' +
      '<div style="background:#b0560b;color:#ffffff;padding:10px 12px;max-width:720px;margin:0 0 14px"><b>Non-conformité à traiter en ' + AQ_DELAI + ' jours</b><br>' +
      'Cause, décision et actions correctives avant le <b>' + fin + '</b></div>' +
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
    coupe_('NC. ' + a.produit + ' : ' + a.defauts + ' (' + nombreFr_(a.quantite) + ' u, ' + a.lieu + ')' + (a.fournisseur ? ' – ' + a.fournisseur : '') + '. Signalée par ' + a.nom + '.', PUSH_MAX));
}

/** Liste pour la page admin (300 dernières). */
function aqListe_() {
  return lire_('AlertesQualite').map(function (a) {
    return { id: a.id, date: a.date, nom: a.nom, lieu: a.lieu, produit: a.produit, fournisseur: a.fournisseur, defauts: a.defauts,
      quantite: a.quantite, isole: a.isole, mode: a.mode, odoo: a.odoo_nom, erreur: a.erreur };
  }).reverse().slice(0, 300);
}

/* ===== Lac.gs ===== */
/**
 * EJEM Stock – inventaire du magasin Lac par l'équipe showroom, et connexion par visage (Lac et dépôt).
 * Choix de Fares (21-22/12/2026) :
 *  - l'équipe Lac ne voit que le Lac, le dépôt ne voit pas le Lac ; données dans leurs propres onglets (Lac…) ;
 *  - 5 zones sur LAC/SHOWROOM LAC (A1 et A2 réunies depuis le 01/01/2027) + INSSPA à part ; comptage à l'aveugle, en unités Odoo, portes fermées ;
 *  - un article compté dans 2 zones : les quantités s'additionnent, sans rien demander ;
 *  - article en écart : recompté une fois, sans montrer l'écart, puis la zone part dans Odoo (colonne « Compté » seulement) ;
 *  - jamais de 0 envoyé, sauf « Confirmer 0 » article par article quand les 6 zones sont comptées ;
 *  - mode essai / réel séparé du dépôt ; PDF par zone à emballages@ejem.tn seulement.
 */

var LAC_LOC = 21, LAC_INSSPA = 31, LAC_APP1 = 40;        // emplacements Odoo LAC/SHOWROOM LAC, et ses sous-emplacements INSSPA et APP1
var LAC_EMPLOYES = [2, 4, 9, 10, 11, 15, 16];        // fiches employé Odoo de l'équipe Lac (liste nominative)
var LAC_ZONES_DEFAUT = [
  { k: 'AG', nom: 'Zone A' }, { k: 'BG', nom: 'Zone B1' },
  { k: 'BD', nom: 'Zone B2' }, { k: 'CG', nom: 'Zone C1' }, { k: 'CD', nom: 'Zone C2' }
];
var LAC_DESTINATAIRES = 'emballages@ejem.tn';
var LAC_CELLULE_MAX = 49000;                             // une cellule Google Sheet accepte 50 000 caractères

/* ===================== Connexion par visage (Lac et dépôt) ===================== */

/** Clé des téléphones activés : sans elle, ni les prénoms ni les visages ne sont donnés. */
function cleTel_() {
  var p = PropertiesService.getScriptProperties(), k = p.getProperty('TEL_KEY');
  if (!k) { k = Utilities.getUuid().replace(/-/g, ''); p.setProperty('TEL_KEY', k); }
  return k;
}
function verifierTel_(cle) { if (!cle || String(cle) !== cleTel_()) throw new Error('TELEPHONE'); }
function siteDe_(m) { return m.site === 'lac' ? 'lac' : 'depot'; }
function prenom_(nom) { return String(nom || '').trim().split(/\s+/)[0]; }

/** Prénoms et photos des personnes actives qui ont un code (sans code, le visage ne mènerait nulle part). Photos lues dans Odoo, gardées 6 h ; sans photo, l'appli affiche l'initiale. */
function visages_(q) {
  verifierTel_(q.tel);
  var c = CacheService.getScriptCache(), l = lire_('Magasiniers').filter(function (m) { return m.actif !== 'non' && m.pin_hash; });
  var photos = {}, manque = [];
  l.forEach(function (m) {
    if (!m.employe_id) return;
    var x = c.get('visage_' + m.employe_id);
    if (x === null || x === undefined) manque.push(Number(m.employe_id)); else photos[m.employe_id] = x === '-' ? '' : x;
  });
  if (manque.length) {
    try {
      var lus = employesParId_(manque, ['image_128']);
      lus.forEach(function (e) {
        photos[e.id] = String(e.image_128 || '');
        try { c.put('visage_' + e.id, photos[e.id] || '-', 21600); } catch (x) { /* photo trop lourde pour le cache : relue la prochaine fois */ }
      });
    } catch (e) { /* Odoo injoignable : prénoms sans photo */ }
  }
  // Une personne = un visage, même avec deux accès (dépôt et Lac) : c'est le code tapé qui choisit.
  var gens = personnes_(l), nb = {};
  gens.forEach(function (g) { var p = prenom_(g[0].nom); nb[p] = (nb[p] || 0) + 1; });
  return { gens: gens.map(function (g) {
    var m = g[0], p = prenom_(m.nom), reste = String(m.nom).trim().split(/\s+/)[1] || '';
    var lac = g.some(function (x) { return siteDe_(x) === 'lac'; }), depot = g.some(function (x) { return siteDe_(x) !== 'lac'; });
    return { id: m.id, site: lac && depot ? 'deux' : lac ? 'lac' : 'depot', nom: nb[p] > 1 && reste ? p + ' ' + reste.charAt(0) + '.' : p, photo: g.map(function (x) { return photos[x.employe_id] || ''; }).filter(String)[0] || '' };
  }).sort(function (x, y) { return x.nom.localeCompare(y.nom); }) };
}
/** Regroupe les fiches d'une même personne : même employé Odoo, ou même nom. */
function memePersonne_(a, b) { return a.id === b.id || (a.employe_id && String(a.employe_id) === String(b.employe_id)) || norm_(a.nom) === norm_(b.nom); }
function personnes_(l) {
  var r = [];
  l.forEach(function (m) {
    var g = r.filter(function (x) { return x.some(function (y) { return memePersonne_(y, m); }); })[0];
    if (g) g.push(m); else r.push([m]);
  });
  return r;
}

/** Visage touché + code. Avec deux accès, le code ouvre le dépôt ou le Lac. Le blocage est par personne : une erreur de l'une ne bloque pas les autres. */
function connexionVisage_(q) {
  verifierTel_(q.tel);
  var pin = String(q.pin || '').replace(/\D/g, '');
  var fiches = personnes_(lire_('Magasiniers').filter(function (x) { return x.actif !== 'non'; })).filter(function (g) { return g.some(function (x) { return x.id === String(q.id || ''); }); })[0];
  var m = fiches && fiches[0];
  if (!m) throw new Error('Personne inconnue : demande à l\'administrateur');
  var p = PropertiesService.getScriptProperties(), kb = 'BLOQUE_' + m.id, ke = 'ECHECS_' + m.id, bloque = Number(p.getProperty(kb) || 0);
  if (Date.now() < bloque) throw new Error('Trop d\'essais : réessaie dans ' + Math.ceil((bloque - Date.now()) / 60000) + ' min');
  fiches = fiches.filter(function (x) { return x.pin_hash; });
  if (!fiches.length) throw new Error('Ton code n\'est pas encore enregistré : demande à l\'administrateur');
  var ok = pin && fiches.filter(function (x) { return hash_(x.sel, pin) === x.pin_hash; })[0];
  if (!ok) {
    var n = Number(p.getProperty(ke) || 0) + 1;
    if (n >= ESSAIS_MAX) { p.setProperty(kb, String(Date.now() + BLOCAGE_MIN * 60000)); p.setProperty(ke, '0'); throw new Error('Trop d\'essais : accès bloqué ' + BLOCAGE_MIN + ' minutes'); }
    p.setProperty(ke, String(n));
    throw new Error('Numéro incorrect (' + (ESSAIS_MAX - n) + ' essai' + (ESSAIS_MAX - n > 1 ? 's' : '') + ' restant' + (ESSAIS_MAX - n > 1 ? 's' : '') + ')');
  }
  p.setProperty(ke, '0');
  return ouvrirSession_(ok);
}
function ouvrirSession_(m) {
  var jeton = Utilities.getUuid();
  ajouter_('Sessions', { jeton: jeton, magasinier_id: m.id, expire: new Date(Date.now() + JETON_JOURS * 86400000).toISOString() });
  var r = accueilDe_(m); r.jeton = jeton;
  return r;
}
/** Accueil selon l'équipe. La clé du téléphone suit : un téléphone déjà connecté montre les visages la fois d'après. */
function accueilDe_(m) {
  var r = siteDe_(m) === 'lac' ? accueilLac_(m) : accueil_(m);
  r.tel = cleTel_();
  return r;
}

/** Actions permises à l'équipe Lac ; tout le reste est réservé au dépôt, et inversement. */
function actionLac_(m, a, q) {
  if (a === 'accueil') return accueilDe_(m);
  if (a === 'verifier') return verifier_(m, q);
  if (a === 'photo') return photo_(q.pid);
  if (a === 'photos') return photos_(q.pids);
  if (a === 'lac_ref') { var ref = lacRef_(); return { produits: ref.produits, codes: ref.codes }; }
  if (a === 'lac_ouvrir') return lacOuvrir_(m, q);
  if (a === 'lac_sauver') return lacSauver_(m, q);
  if (a === 'lac_finir') return lacFinir_(m, q);
  if (a === 'lac_envoyer') return lacEnvoyer_(m, q);
  if (a === 'lac_introuvables') return { liste: lacIntrouvables_().map(function (x) { return { pid: x.pid, ref: x.ref, nom: x.nom }; }) };
  if (a === 'lac_introuvable') return lacIntrouvable_(m, q);
  if (a === 'lac_tour') return lacTourVue_();
  if (a === 'lac_tour_compter') return lacTourCompter_(m, q);
  if (a === 'cc_compter') return ccCompter_(m, q);
  throw new Error('Action réservée au dépôt');
}

/** Employés Odoo par identifiant ; fiche publique si le compte n'a pas les droits RH (sans numéro d'identification). */
function employesParId_(ids, champs) {
  var dom = [[['id', 'in', ids]]];
  try { return odoo_('hr.employee', 'search_read', dom, { fields: champs }); }
  catch (e) { return odoo_('hr.employee.public', 'search_read', dom, { fields: champs.filter(function (c) { return c !== 'identification_id'; }) }); }
}

/** Ajoute l'équipe Lac depuis Odoo. Un accès au dépôt n'empêche pas un accès au Lac : ce sont deux fiches, chacune avec son code. Une personne déjà là sans code reçoit le sien s'il est maintenant dans Odoo. */
function importerLac_() {
  var deja = {}, pris = {}, n = 0;
  lire_('Magasiniers').forEach(function (m) { pris[m.id] = true; if (m.employe_id && m.site === 'lac') deja[m.employe_id] = m; });
  employesParId_(LAC_EMPLOYES, ['name', 'identification_id', 'user_id']).forEach(function (e) {
    var code = String(e.identification_id || '').replace(/\D/g, ''), sel = Utilities.getUuid(), m = deja[e.id];
    var c = code ? { sel: sel, pin_hash: hash_(sel, code), pin_source: 'CIN' } : {};
    if (m) {
      c.odoo_user = m2o_(e.user_id) || '';
      if (m.pin_hash) { delete c.sel; delete c.pin_hash; delete c.pin_source; } else if (code) n++;
      majLigne_('Magasiniers', 'id', m.id, c);
      return;
    }
    ajouter_('Magasiniers', { id: (pris['M' + e.id] ? 'L' : 'M') + e.id, employe_id: e.id, nom: titre_(e.name), email: '', sel: c.sel || sel, pin_hash: c.pin_hash || '',
      pin_source: c.pin_source || 'aucun', actif: 'oui', site: 'lac', odoo_user: m2o_(e.user_id) || '' });
    n++;
  });
  return n;
}

/* ===================== Zones et accueil du Lac ===================== */

function lacEssai_() { return reglage_('lac_mode', 'essai') !== 'reel'; }
function lacMode_() { return lacEssai_() ? 'essai' : 'reel'; }
/** Zones du magasin (modifiables dans l'admin), puis INSSPA. */
function lacZones_() {
  var l = null;
  try { l = JSON.parse(reglage_('lac_zones', '') || 'null'); } catch (e) { l = null; }
  l = l && l.length ? l : LAC_ZONES_DEFAUT;
  // A1 (AG) et A2 (AD) sont une seule zone depuis janvier 2027 ; leurs anciens comptages restent dans l'historique.
  if (l.some(function (z) { return z.k === 'AG'; }) && l.some(function (z) { return z.k === 'AD'; })) l = l.filter(function (z) { return z.k !== 'AD'; }).map(function (z) { return z.k === 'AG' ? { k: 'AG', nom: 'Zone A' } : z; });
  return l.map(function (z) { return { k: String(z.k), nom: String(z.nom), loc: LAC_LOC }; })
    .concat([{ k: 'INSSPA', nom: 'INSSPA', loc: LAC_INSSPA }]);
}
function lacZone_(k) {
  var z = lacZones_().filter(function (x) { return x.k === String(k); })[0];
  if (!z) throw new Error('Zone inconnue : reviens à l\'accueil');
  return z;
}
function lacOuverte_(c) { return c.statut === 'en_cours' || c.statut === 'a_recompter'; }
function lacJson_(t, d) { try { return JSON.parse(t || '') || d; } catch (e) { return d; } }
function lacTexte_(o) {
  var t = JSON.stringify(o);
  if (t.length > LAC_CELLULE_MAX) throw new Error('Trop d\'articles dans cette zone : termine-la, puis recommence une zone');
  return t;
}
/** Dernier comptage terminé de chaque zone, dans le mode donné : {zone: ligne}. */
function lacDerniers_(lignes, mode) {
  var d = {};
  lignes.forEach(function (c) { if (c.statut === 'termine' && c.mode === mode && (!d[c.zone] || String(d[c.zone].fin) < String(c.fin))) d[c.zone] = c; });
  return d;
}
/** Tour en cours : numéro, et complet quand chaque zone du magasin (sans INSSPA) y a été comptée. */
function lacTour_(lignes, mode) {
  var n = 0, faites = {}, debut = '';
  lignes.forEach(function (c) { if (c.mode === mode && c.statut !== 'annule' && c.zone !== 'INSSPA') n = Math.max(n, Number(c.tour || 1)); });
  lignes.forEach(function (c) {
    if (c.mode !== mode || c.zone === 'INSSPA' || Number(c.tour || 1) !== n) return;
    if (c.statut === 'termine') { faites[c.zone] = true; if (!debut || String(c.debut) < debut) debut = String(c.debut); }
  });
  var ouverte = lignes.some(function (c) { return c.mode === mode && c.zone !== 'INSSPA' && lacOuverte_(c); });
  return { n: n, debut: debut, complet: n > 0 && !ouverte && lacZones_().every(function (z) { return z.loc !== LAC_LOC || faites[z.k]; }) };
}

function accueilLac_(m) {
  var l = lire_('LacComptages'), mode = lacMode_(), der = lacDerniers_(l, mode), t = lacTour_(l, mode), reste = null;
  if (t.complet) { var x = reglage_('lac_introuvables', '').split(':'); if (x[0] === mode && Number(x[1]) === t.n) reste = Number(x[2]); }
  return {
    site: 'lac', magasinier: { id: m.id, nom: m.nom }, essai: mode === 'essai',
    cible: ccAccueil_(m),
    introuvables: { ouvert: t.complet && reste !== 0, n: reste }, tournant: lacTourAccueil_(), totalAnnee: lacTotalAnnee_(l, mode), produits: lacNbProduits_(),
    zones: lacZones_().map(function (z) {
      var c = l.filter(function (x) { return x.zone === z.k && lacOuverte_(x); })[0], d = der[z.k];
      return { k: z.k, nom: z.nom, apart: z.loc !== LAC_LOC, dernier: d ? String(d.fin).slice(0, 10) : '',
        etat: !c ? 'libre' : c.par_id !== m.id && !enPause_(c) ? 'occupee' : c.statut, par: c ? prenom_(c.par) : '', moi: !!c && c.par_id === m.id,
        n: c ? Object.keys(lacJson_(c.comptes, {})).length : 0 };
    })
  };
}

/** Tous les articles de type Biens et leurs codes : gardés sur le téléphone, la recherche marche sans réseau. */
function lacRef_(locs) {
  var p = {}, codes = {}, champs = ['default_code', 'name', 'barcode', 'uom_id'];
  var poser = function (a) {
    var u = Array.isArray(a.uom_id) && a.uom_id[0] !== 1 ? a.uom_id[1] : '';
    p[a.id] = u ? [a.default_code || '', a.name || '', u] : [a.default_code || '', a.name || ''];
    if (a.barcode) codes[a.barcode] = [a.id, 1];
  };
  var lot = odooLot_([['product.product', 'search_read', [[['type', '=', 'consu']]], { fields: champs }],
    ['stock.quant', 'search_read', [[['location_id', 'in', locs || [LAC_LOC, LAC_INSSPA]], ['quantity', '!=', 0]]], { fields: ['product_id'] }], demCodes_()]);
  var lignes = lu_(lot[2]), arch = {};
  lu_(lot[0]).forEach(poser);
  // Articles archivés mais encore en stock sur place : ils doivent rester comptables.
  lu_(lot[1]).forEach(function (x) { if (!p[m2o_(x.product_id)]) arch[m2o_(x.product_id)] = true; });
  arch = Object.keys(arch).map(Number);
  lot = odooLot_([arch.length ? ['product.product', 'read', [arch], { fields: champs.concat(['type']), context: { active_test: false } }] : null, demUnites_(lignes.map(function (x) { return m2o_(x.uom_id); }))]);
  lu_(lot[0]).forEach(function (a) { if (a.type === 'consu') poser(a); });
  var c = conditionnementsDe_(lignes, lu_(lot[1]));
  Object.keys(c).forEach(function (k) { if (p[c[k].p] && c[k].u > 0) codes[k] = [c[k].p, c[k].u]; });
  return { produits: p, codes: codes, conds: c };
}

/* ===================== Comptage ===================== */

function lacVue_(c) {
  var rec = lacJson_(c.a_recompter, []), faits = lacJson_(c.recomptes, {});
  return { id: c.id, zone: c.zone, nom: c.zone_nom, mode: c.mode, statut: c.statut, comptes: lacJson_(c.comptes, {}), aRecompter: rec, recomptes: faits };
}
function lacOuvrir_(m, q) {
  var z = lacZone_(q.zone), l = lire_('LacComptages'), c = l.filter(function (x) { return x.zone === z.k && lacOuverte_(x); })[0], now = new Date().toISOString();
  if (c) {
    if (c.par_id !== m.id) {
      if (!enPause_(c)) throw new Error(prenom_(c.par) + ' compte cette zone en ce moment');
      var noms = String(c.noms || c.par).split(', '); if (noms.indexOf(m.nom) < 0) noms.push(m.nom);
      majLigne_('LacComptages', 'id', c.id, { par_id: m.id, par: m.nom, noms: noms.join(', '), maj: now });
    } else majLigne_('LacComptages', 'id', c.id, { maj: now });
  } else {
    var mode = lacMode_(), t = lacTour_(l, mode);
    // Un tour commencé il y a plus de 60 jours (inventaire de l'an dernier, même incomplet) ne se mélange pas au nouveau.
    if (t.debut && Date.now() - new Date(t.debut).getTime() > 60 * 86400000) t.complet = true;
    c = { id: 'LAC-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '-' + z.k, zone: z.k, zone_nom: z.nom, loc: z.loc, tour: t.complet && z.loc === LAC_LOC ? t.n + 1 : (t.n || 1),
      statut: 'en_cours', par_id: m.id, par: m.nom, noms: m.nom, debut: now, maj: now, mode: mode, comptes: '{}' };
    ajouter_('LacComptages', c);
    // Deux téléphones au même instant : seul le premier garde la zone.
    var p = lire_('LacComptages').filter(function (x) { return x.zone === z.k && lacOuverte_(x); })[0];
    if (p && p.id !== c.id) { majLigne_('LacComptages', 'id', c.id, { statut: 'annule', fin: now }); throw new Error(prenom_(p.par) + ' vient de prendre cette zone'); }
  }
  var d = lacDerniers_(l, c.mode)[z.k], der = d ? lacJson_(d.comptes, {}) : {};
  return { comptage: lacVue_(c), derniers: Object.keys(der).filter(function (k) { return der[k].q > 0; }).map(Number) };
}

function lacComptage_(m, id) {
  var c = trouver_('LacComptages', 'id', String(id || ''));
  if (!c || c.statut === 'annule') throw new Error('REPRISE:Ce comptage n\'existe plus.');
  if (c.statut !== 'termine' && c.par_id !== m.id) throw new Error('REPRISE:' + prenom_(c.par) + ' a repris cette zone.');
  return c;
}
/** Nettoie ce que le téléphone envoie ; l'heure de comptage de chaque article vient du relais, pas du téléphone. */
function lacPropres_(neuf, ancien) {
  var r = {}, now = Date.now();
  Object.keys(neuf || {}).forEach(function (k) {
    var pid = parseInt(k, 10), x = neuf[k] || {}, q = Math.round(Number(x.q) * 1000) / 1000;
    if (!(pid > 0) || !isFinite(q) || q < 0 || q > 9999999) return;
    var a = (ancien || {})[pid], o = { q: q, t: a && a.q === q && a.t ? a.t : now }, n = String(x.n || '').trim().slice(0, 140);
    if (n) o.n = n;
    r[pid] = o;
  });
  return r;
}
function lacSignaux_(m, c, l) {
  if (!l || !l.length) return;
  var deja = {}; lire_('LacSignaux').forEach(function (s) { deja[s.code + '|' + s.pid] = true; });
  l.slice(0, 50).forEach(function (s) {
    var code = String(s.code || '').trim().slice(0, 80), pid = parseInt(s.pid, 10);
    if (!code || !(pid > 0) || deja[code + '|' + pid]) return;
    deja[code + '|' + pid] = true;
    ajouter_('LacSignaux', { id: Utilities.getUuid(), date: new Date().toISOString(), code: code, pid: pid, ref: String(s.ref || '').slice(0, 120), zone: c.zone_nom, par: m.nom });
  });
}
function lacSauver_(m, q) {
  var c = lacComptage_(m, q.id);
  if (c.statut === 'termine') return { statut: c.statut };
  // Zone ouverte par erreur puis quittée sans rien compter : elle redevient libre.
  if (q.abandon && c.statut === 'en_cours' && c.comptes === '{}') { majLigne_('LacComptages', 'id', c.id, { statut: 'annule', fin: new Date().toISOString() }); return { statut: 'annule' }; }
  var ch = { maj: new Date().toISOString() };
  if (c.statut === 'en_cours' && q.comptes) ch.comptes = lacTexte_(lacPropres_(q.comptes, lacJson_(c.comptes, {})));
  if (c.statut === 'a_recompter' && q.recomptes) ch.recomptes = lacTexte_(lacPropres_(q.recomptes, lacJson_(c.recomptes, {})));
  lacSignaux_(m, c, q.signaux);
  majLigne_('LacComptages', 'id', c.id, ch);
  return { statut: c.statut };
}

/**
 * Total compté d'un article, d'après toutes ses zones. Si des ventes ou des arrivées ont eu lieu entre deux comptages,
 * le total exact est entre « bas » et « haut » : le stock Odoo est gardé s'il tombe dedans, sinon la borne la plus proche.
 * Un comptage d'un tour précédent (v) compte dans « haut » seulement : l'article a pu changer de zone depuis.
 *  parts = [{q, t, v}] ; mvts = [{t, q, sens: 1 entrée | -1 sortie}]
 */
function lacTotal_(parts, mvts, odoo) {
  var somme = 0, sur = 0, t0 = Infinity, sorti = 0, entre = 0, parZone = 0;
  parts.forEach(function (p) { somme += p.q; if (!p.v) sur += p.q; t0 = Math.min(t0, p.t); });
  (mvts || []).forEach(function (v) { if (v.t > t0) { if (v.sens < 0) sorti += v.q; else entre += v.q; } });
  parts.forEach(function (p) {
    if (p.v) return;
    var s = 0; (mvts || []).forEach(function (v) { if (v.sens < 0 && v.t > p.t) s += v.q; });
    parZone += Math.min(p.q, s);
  });
  var r = function (x) { return Math.round(x * 1000) / 1000; };
  var bas = r(sur - Math.min(parZone, sorti)), haut = r(somme + entre);
  return odoo < bas ? bas : odoo > haut ? haut : r(odoo);
}

/** Stock Odoo d'un emplacement : {pid: {q, ids: [lignes de stock]}}. */
function demStock_(loc) { return ['stock.quant', 'search_read', [[['location_id', 'in', [Number(loc)]]]], { fields: ['product_id', 'quantity'], order: 'quantity desc' }]; }
function lacStock_(loc) { return stockDe_(lu_(odooLot_([demStock_(loc)])[0])); }
function stockDe_(lignes) {
  var r = {};
  lignes.forEach(function (x) {
    var p = m2o_(x.product_id), a = r[p] || (r[p] = { q: 0, ids: [] });
    a.q = Math.round((a.q + Number(x.quantity || 0)) * 1000) / 1000; a.ids.push(x.id);
  });
  return r;
}
/** Entrées et sorties validées d'un emplacement depuis une date (ajustements d'inventaire exclus) : {pid: [{t, q, sens}]}. */
function demEntreesSorties_(loc, pids, depuis) {
  return !pids.length || !isFinite(depuis) ? null : ['stock.move.line', 'search_read', [[['state', '=', 'done'], ['move_id.is_inventory', '=', false], ['product_id', 'in', pids],
    ['date', '>=', new Date(depuis).toISOString().replace('T', ' ').slice(0, 19)], '|', ['location_id', '=', Number(loc)], ['location_dest_id', '=', Number(loc)]]],
    { fields: ['product_id', 'quantity_product_uom', 'location_id', 'location_dest_id', 'date'] }];
}
function entreesSortiesDe_(loc, lignes) {
  var r = {};
  lignes.forEach(function (x) {
    var de = m2o_(x.location_id) === Number(loc), vers = m2o_(x.location_dest_id) === Number(loc);
    if (de === vers) return;
    var p = m2o_(x.product_id);
    (r[p] = r[p] || []).push({ t: new Date(String(x.date).replace(' ', 'T') + 'Z').getTime(), q: Number(x.quantity_product_uom || 0), sens: de ? -1 : 1 });
  });
  return r;
}
var LAC_CHAMPS_ARTICLE = ['default_code', 'name', 'type', 'standard_price', 'barcode'];
function demArticles_(pids) { return ['product.product', 'read', [pids], { fields: LAC_CHAMPS_ARTICLE, context: { active_test: false } }]; }
/** Réponse de demArticles_ ; si Odoo l'a refusée (coût interdit au compte), relue comme avant, sans le coût. */
function articlesLus_(x, pids) { return x.e ? lacArticles_(pids) : articlesDe_(x.r); }
/** Nom, référence et coût des articles. */
function lacArticles_(pids) {
  var lire = function (ch) { return pids.length ? odoo_('product.product', 'read', [pids], { fields: ch, context: { active_test: false } }) : []; }, l;
  try { l = lire(LAC_CHAMPS_ARTICLE); } catch (e) { l = lire(['default_code', 'name', 'type', 'barcode']); }
  return articlesDe_(l);
}
function articlesDe_(l) {
  var r = {};
  l.forEach(function (p) { r[p.id] = { ref: p.default_code || '', nom: p.name || '', type: p.type, cout: Number(p.standard_price || 0), code: !!p.barcode }; });
  return r;
}

/** Compare des quantités comptées (zone c) au stock Odoo, avec les autres zones du même emplacement. Rien n'est écrit. */
function lacCalcul_(c, comptes) {
  var pids = Object.keys(comptes).filter(function (k) { return comptes[k].q > 0; }).map(Number);
  var der = lacDerniers_(lire_('LacComptages'), c.mode), autres = [];
  lacZones_().forEach(function (z) { if (z.k !== c.zone && z.loc === Number(c.loc) && der[z.k]) autres.push({ c: lacJson_(der[z.k].comptes, {}), v: Number(der[z.k].tour || 1) < Number(c.tour || 1) }); });
  // Article remis à 0 au 2e comptage mais présent dans une autre zone : son total change aussi.
  Object.keys(comptes).forEach(function (k) { if (!(comptes[k].q > 0) && autres.some(function (a) { return a.c[k] && a.c[k].q > 0; })) pids.push(Number(k)); });
  var parts = {}, t0 = Infinity;
  pids.forEach(function (p) {
    parts[p] = comptes[p].q > 0 ? [{ q: comptes[p].q, t: comptes[p].t }] : [];
    autres.forEach(function (a) { if (a.c[p] && a.c[p].q > 0) parts[p].push({ q: a.c[p].q, t: a.c[p].t, v: a.v }); });
    parts[p].forEach(function (x) { t0 = Math.min(t0, x.t); });
  });
  var lot = odooLot_([demStock_(c.loc), demEntreesSorties_(c.loc, pids, t0)]), stock = stockDe_(lu_(lot[0])), mv = entreesSortiesDe_(c.loc, lu_(lot[1]));
  return pids.map(function (p) {
    var s = stock[p] || { q: 0, ids: [] }, total = lacTotal_(parts[p], mv[p], s.q);
    return { pid: p, zone: comptes[p].q, total: total, odoo: s.q, ids: s.ids, ecart: Math.round((total - s.q) * 1000) / 1000, note: comptes[p].n || '' };
  });
}
function lacEnvoi_(lignes) {
  var e = [];
  lignes.forEach(function (l) {
    // Une seule ligne de stock porte la quantité ; les éventuelles autres lignes du même article passent à 0.
    l.ids.forEach(function (id, i) { e.push({ pid: l.pid, quantId: id, qte: i === 0 ? l.total : 0 }); });
    if (!l.ids.length) e.push({ pid: l.pid, quantId: null, qte: l.total });
  });
  return e;
}
/** Remplit « Compté » dans Odoo, met la vraie personne dans « Assigné à », puis relit. Le stock ne change qu'après « Appliquer ». */
function lacEcrire_(loc, lignes, m, arts) {
  var envoi = lacEnvoi_(lignes);
  if (!envoi.length) return [];
  ecrireComptes_(Number(loc), envoi);
  if (Number(m && m.odoo_user) > 0) {
    try {
      var ids = odoo_('stock.quant', 'search_read', [[['location_id', 'in', [Number(loc)]], ['product_id', 'in', lignes.map(function (l) { return l.pid; })]]], { fields: ['product_id'] }).map(function (x) { return x.id; });
      if (ids.length) odoo_('stock.quant', 'write', [ids, { user_id: Number(m.odoo_user) }]);
    } catch (e) { /* le nom reste dans le PDF et l'admin */ }
  }
  try { return controleEnvoi_(Number(loc), envoi, arts); } catch (e) { return ['contrôle impossible : ' + (e.message || e)]; }
}

/** Fin du 1er comptage : les articles en écart sont à recompter (sans quantité ni écart montrés), sinon la zone part. */
function lacFinir_(m, q) {
  var c = lacComptage_(m, q.id);
  if (c.statut === 'termine') return { fini: true };
  if (c.statut === 'a_recompter') return { comptage: lacVue_(c) };
  var comptes = lacPropres_(q.comptes || {}, lacJson_(c.comptes, {}));
  Object.keys(comptes).forEach(function (k) { if (!(comptes[k].q > 0)) delete comptes[k]; });
  if (!Object.keys(comptes).length) throw new Error('Aucun article compté dans cette zone');
  lacSignaux_(m, c, q.signaux);
  c.comptes = lacTexte_(comptes);
  majLigne_('LacComptages', 'id', c.id, { comptes: c.comptes, maj: new Date().toISOString() });
  var rec = lacCalcul_(c, comptes).filter(function (l) { return Math.abs(l.ecart) > 0.0001; }).map(function (l) { return l.pid; });
  if (!rec.length) return lacTerminer_(m, c, comptes);
  majLigne_('LacComptages', 'id', c.id, { statut: 'a_recompter', a_recompter: JSON.stringify(rec), recomptes: '{}' });
  return { comptage: lacVue_(trouver_('LacComptages', 'id', c.id)) };
}
/** Tous les écarts sont recomptés : le 2e comptage remplace le 1er, la zone part. */
function lacEnvoyer_(m, q) {
  var c = lacComptage_(m, q.id);
  if (c.statut === 'termine') return { fini: true };
  if (c.statut !== 'a_recompter') throw new Error('Termine d\'abord le comptage de la zone');
  var comptes = lacJson_(c.comptes, {}), rec = lacPropres_(q.recomptes || {}, lacJson_(c.recomptes, {})), liste = lacJson_(c.a_recompter, []);
  var reste = liste.filter(function (p) { return !rec[p]; }).length;
  if (reste) throw new Error('Encore ' + reste + ' article' + (reste > 1 ? 's' : '') + ' à recompter');
  liste.forEach(function (p) { var n = (comptes[p] || {}).n; comptes[p] = rec[p]; if (n && !comptes[p].n) comptes[p].n = n; });
  return lacTerminer_(m, c, comptes, liste.length, rec);
}

function lacTerminer_(m, c, comptes, recomptes, rec) {
  var v = verrou_();
  try {
    // Double appui ou deuxième envoi pendant que le premier travaille : on ne fait rien deux fois.
    var act = trouver_('LacComptages', 'id', c.id);
    if (act.statut === 'termine') return { fini: true };
    if (act.envoi && Date.now() - Number(act.envoi) < 300000) throw new Error('Envoi déjà en cours : attends une minute');
    majLigne_('LacComptages', 'id', c.id, { envoi: String(Date.now()) });
  } finally { v.releaseLock(); }
  try {
    var r = lacCloturer_(m, c, comptes, recomptes || 0, rec);
    var l = lire_('LacComptages'), t = lacTour_(l, c.mode), n = null;
    if (Number(c.loc) === LAC_LOC && t.complet) { try { n = lacIntrouvables_(c.mode).length; } catch (e) { n = null; } }
    return { fini: true, odoo: r.odoo, articles: r.n, introuvables: n };
  } catch (e) {
    majLigne_('LacComptages', 'id', c.id, { envoi: '' });
    throw e;
  }
}

/** Calcul final, envoi Odoo (mode réel) et enregistrement ; PDF et mail juste après. Sert aussi à renvoyer depuis l'admin. */
function lacCloturer_(m, c, comptes, nbRec, rec) {
  var lignes = lacCalcul_(c, comptes), arts = lacArticles_(lignes.map(function (l) { return l.pid; }));
  lignes.forEach(function (l) { var a = arts[l.pid] || {}; l.ref = a.ref || String(l.pid); l.nom = a.nom || ''; l.cout = a.cout || 0; });
  // Total nul : jamais envoyé ici, l'article passera par « Articles introuvables ».
  lignes = lignes.filter(function (l) { return l.total > 0; }).sort(function (a, b) { return String(a.ref).localeCompare(String(b.ref)); });
  var odoo = 'essai', erreur = '', controle = [];
  if (c.mode === 'reel') {
    try { controle = lacEcrire_(c.loc, lignes, m, arts); odoo = controle.length ? 'anomalie' : 'envoye'; erreur = controle.join(' ; ').slice(0, 2000); }
    catch (e) { odoo = 'erreur'; erreur = String(e.message || e); }
  }
  var ec = lignes.filter(function (l) { return Math.abs(l.ecart) > 0.0001; }), plus = 0, moins = 0;
  ec.forEach(function (l) { var x = l.ecart * l.cout; if (x > 0) plus += x; else moins += x; });
  var fin = c.fin || new Date().toISOString();
  var recap = { n: lignes.length, ok: lignes.length - ec.length, plus: Math.round(plus * 1000) / 1000, moins: Math.round(moins * 1000) / 1000, rec: nbRec,
    ecarts: ec.map(function (l) { return [l.pid, l.ref, l.nom.slice(0, 60), l.total, l.odoo, Math.round(l.ecart * l.cout * 1000) / 1000]; }),
    notes: lignes.filter(function (l) { return l.note; }).map(function (l) { return [l.ref, l.note]; }) };
  if (JSON.stringify(recap).length > LAC_CELLULE_MAX) recap.ecarts.forEach(function (x) { x[2] = ''; });
  if (JSON.stringify(recap).length > LAC_CELLULE_MAX) recap.ecarts = recap.ecarts.slice(0, 400);
  var ch = { statut: 'termine', fin: fin, maj: new Date().toISOString(), comptes: lacTexte_(comptes), recap: JSON.stringify(recap), odoo: odoo, erreur: erreur, envoi: '' };
  if (rec) ch.recomptes = lacTexte_(rec);
  majLigne_('LacComptages', 'id', c.id, ch);
  apresReponse_('lac', c.id, { lignes: lignes, rec: nbRec, controle: controle });
  return { odoo: odoo, n: lignes.length };
}
/** Le PDF et le mail de la zone, une minute après la réponse au téléphone (Fiabilite.gs). */
function suiteLac_(id, d, pdfDe) {
  var c = trouver_('LacComptages', 'id', id), ec = d.lignes.filter(function (l) { return Math.abs(l.ecart) > 0.0001; });
  lacMail_(c, d.lignes, ec, d.controle, pdfDe(function () { return lacPdf_(c, d.lignes, ec, d.rec, d.controle); }));
}

/* ===================== Articles introuvables ===================== */

/** Articles en stock dans Odoo au magasin, comptés dans aucune des zones du tour terminé, sans arrivée depuis. */
function lacIntrouvables_(mode) {
  mode = mode || lacMode_();
  var l = lire_('LacComptages'), t = lacTour_(l, mode);
  if (!t.complet) return [];
  var vus = {}, der = lacDerniers_(l, mode);
  lacZones_().forEach(function (z) { if (z.loc === LAC_LOC && der[z.k]) { var c = lacJson_(der[z.k].comptes, {}); Object.keys(c).forEach(function (p) { if (c[p].q > 0) vus[p] = true; }); } });
  lire_('LacIntrouvables').forEach(function (x) { if (x.mode === mode && Number(x.tour) === t.n) vus[x.pid] = true; });
  var stock = lacStock_(LAC_LOC), pids = Object.keys(stock).filter(function (p) { return stock[p].q > 0 && !vus[p]; }).map(Number);
  var mv = entreesSortiesDe_(LAC_LOC, lu_(odooLot_([demEntreesSorties_(LAC_LOC, pids, new Date(t.debut).getTime())])[0])), arts = lacArticles_(pids);
  var r = pids.filter(function (p) { return arts[p] && arts[p].type === 'consu' && !(mv[p] || []).some(function (v) { return v.sens > 0; }); })
    .map(function (p) { return { pid: p, ref: arts[p].ref, nom: arts[p].nom, cout: arts[p].cout, q: stock[p].q, ids: stock[p].ids, tour: t.n }; })
    .sort(function (a, b) { return String(a.ref).localeCompare(String(b.ref)); });
  setReglage_('lac_introuvables', mode + ':' + t.n + ':' + r.length);
  return r;
}
/** « Confirmer 0 » (q absent) ou « Je l'ai trouvé » (zone et quantité). Un article à la fois. */
function lacIntrouvable_(m, q) {
  var mode = lacMode_(), liste = lacIntrouvables_(mode), a = liste.filter(function (x) { return x.pid === Number(q.pid); })[0];
  if (!a) return { restants: liste.map(function (x) { return x.pid; }) };
  var trouve = q.zone !== undefined && q.zone !== null && q.zone !== '', total = 0, z = null, c = null, comptes = null;
  if (trouve) {
    z = lacZone_(q.zone); total = Math.round(Number(q.q) * 1000) / 1000;
    if (z.loc !== LAC_LOC) throw new Error('Choisis une zone du magasin');
    if (!(total > 0) || total > 9999999) throw new Error('Tape la quantité trouvée');
    c = lacDerniers_(lire_('LacComptages'), mode)[z.k]; comptes = lacJson_(c.comptes, {});
    comptes[a.pid] = { q: total, t: Date.now() };
  }
  var odoo = 'essai', erreur = '';
  if (mode === 'reel') {
    var arts = {}; arts[a.pid] = a;
    try { var an = lacEcrire_(LAC_LOC, [{ pid: a.pid, total: total, ids: a.ids }], m, arts); odoo = an.length ? 'anomalie' : 'envoye'; erreur = an.join(' ; '); }
    catch (e) { throw new Error('Odoo ne répond pas : rien n\'est confirmé, réessaie (' + (e.message || e) + ')'); }
  }
  if (trouve) majLigne_('LacComptages', 'id', c.id, { comptes: lacTexte_(comptes) });
  ajouter_('LacIntrouvables', { id: Utilities.getUuid(), date: new Date().toISOString(), par: m.nom, tour: a.tour, mode: mode, pid: a.pid, ref: a.ref, nom: a.nom.slice(0, 100),
    type: trouve ? 'trouve' : 'zero', zone: z ? z.nom : '', q: total, odoo_q: a.q, valeur: Math.round((total - a.q) * a.cout * 1000) / 1000, odoo: odoo, erreur: erreur });
  var reste = liste.filter(function (x) { return x.pid !== a.pid; });
  setReglage_('lac_introuvables', mode + ':' + a.tour + ':' + reste.length);
  return { restants: reste.map(function (x) { return x.pid; }) };
}

/* ===================== Inventaire tournant : « Produits à compter » ===================== */

// Choix de Fares (01/01/2027) : une liste par mois, du 1er au 28 ; tout le magasin compté une fois par trimestre (28 mars, juin, septembre, décembre) ;
// les articles qui sortent souvent comptés chaque mois ; en janvier, tout ce qui n'a pas été compté fin décembre ou qui est en écart. Inventaire total les 30 et 31 décembre.
var LAC_TOUR_DEBUT = '2027-01-01', LAC_TOUR_JOUR = 28, LAC_TOTAL = ['-12-30', '-12-31'];
var LAC_SORTIES_MOIS = 3, LAC_SORTIES_MIN = 12;   // « sort souvent » : au moins 12 lignes de bons de livraison en 3 mois
var LAC_ALERTE_FOIS = 5;                          // quantité 5 fois plus grande ou plus petite qu'Odoo : « sacs ou pièces ? »

function lacMoisCle_(an, mois) { while (mois < 1) { mois += 12; an--; } while (mois > 12) { mois -= 12; an++; } return an + '-' + (mois < 10 ? '0' : '') + mois; }
/** Liste du mois : { cle, mois, pos (0 à 2 dans le trimestre), trim (clés des mois du trimestre), debut, limite, reste, ferme (après le 28), finTrim, suite } ; null avant le démarrage. */
function lacPeriodeDe_(cle, j) {
  var an = Number(cle.slice(0, 4)), mois = Number(cle.slice(5, 7)), pos = (mois - 1) % 3, t0 = mois - pos, limite = cle + '-' + LAC_TOUR_JOUR, reste = joursEntre_(j, limite);
  return { cle: cle, mois: mois, pos: pos, trim: [0, 1, 2].map(function (i) { return lacMoisCle_(an, t0 + i); }), debut: cle + '-01', limite: limite, reste: reste, ferme: reste < 0,
    finTrim: lacMoisCle_(an, t0 + 2) + '-' + LAC_TOUR_JOUR, avant: lacMoisCle_(an, mois - 1), suite: lacMoisCle_(an, mois + 1) + '-01' };
}
function lacPeriode_(now) {
  var j = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  return j < LAC_TOUR_DEBUT ? null : lacPeriodeDe_(j.slice(0, 7), j);
}

/**
 * Articles du mois. d = { stock: [pid en stock], sorties: {pid: nombre}, avant: lignes du mois précédent, trim: lignes du trimestre }.
 * Ordre : en retard, en écart le mois précédent, ceux qui sortent souvent, puis une part des autres (le reste du trimestre partagé entre les mois qui restent).
 */
function lacTourChoix_(d, pos) {
  var r = [], vu = {}, compte = {}, poser = function (pid, classe) { pid = Number(pid); if (!vu[pid]) { vu[pid] = true; r.push({ pid: pid, classe: classe }); } };
  d.avant.forEach(function (x) { if (!x.date) poser(x.pid, 'retard'); });
  d.avant.forEach(function (x) { if (lacEnEcart_(x)) poser(x.pid, 'ecart'); });
  d.stock.forEach(function (p) { if ((d.sorties[p] || 0) >= LAC_SORTIES_MIN) poser(p, 'souvent'); });
  d.trim.forEach(function (x) { if (x.date) compte[x.pid] = true; });
  var autres = d.stock.filter(function (p) { return !vu[p] && !compte[p]; }).sort(function (a, b) { return a - b; });
  autres.slice(0, Math.ceil(autres.length / (3 - pos))).forEach(function (p) { poser(p, 'autre'); });
  return r;
}
function lacEnEcart_(x) { return !!x.date && Number(x.q) !== Number(x.odoo_q); }
/** Janvier : articles en écart dans Odoo (quantité comptée pas encore appliquée) et articles en stock pas comptés depuis le 30 décembre. */
function lacTourJanvier_(quants, an) {
  var p = {}, depuis = (an - 1) + LAC_TOTAL[0], r = [];
  quants.forEach(function (x) {
    var k = m2o_(x.product_id), a = p[k] = p[k] || { q: 0, e: 0, mis: false, le: '' };
    a.q += Number(x.quantity || 0); a.le = String(x.last_count_date || '') > a.le ? String(x.last_count_date) : a.le;
    if (x.inventory_quantity_set) { a.mis = true; a.e += Number(x.inventory_diff_quantity || 0); }
  });
  Object.keys(p).map(Number).forEach(function (k) { if (p[k].mis && Math.abs(p[k].e) > 0.0001) r.push({ pid: k, classe: 'ecart' }); });
  Object.keys(p).map(Number).forEach(function (k) { if (!p[k].mis && Math.abs(p[k].q) > 0.0001 && p[k].le.slice(0, 10) < depuis) r.push({ pid: k, classe: 'jamais' }); });
  return r;
}
/** Nombre de lignes de bons de livraison par article, au Lac, sur les 3 mois avant le début de la liste. */
function lacSorties_(p) {
  var d = lacMoisCle_(Number(p.cle.slice(0, 4)), p.mois - LAC_SORTIES_MOIS) + '-01 00:00:00', r = {};
  odoo_('stock.move.line', 'formatted_read_group', [[['state', '=', 'done'], ['location_id', '=', LAC_LOC], ['location_dest_id.usage', '=', 'customer'], ['date', '>=', d], ['product_id', '!=', false]]],
    { groupby: ['product_id'], aggregates: ['__count'] }).forEach(function (x) { r[m2o_(x.product_id)] = Number(x.__count || 0); });
  return r;
}
function lacTourLignes_(p, mode) { return lire_('LacTournant').filter(function (x) { return x.periode === p.cle && x.mode === mode; }); }
/** Liste de la période, choisie une seule fois puis figée. */
function lacTourListe_(p) {
  var mode = lacMode_(), l = lacTourLignes_(p, mode);
  if (l.length) return l;
  // « type consu » : jamais de service dans la liste, même avec un stock dans Odoo.
  var quants = odoo_('stock.quant', 'search_read', [[['location_id', 'in', [LAC_LOC]]]], { fields: ['product_id', 'quantity', 'inventory_quantity_set', 'inventory_diff_quantity', 'last_count_date'] });
  var stock = stockDe_(quants), enStock = Object.keys(stock).filter(function (k) { return stock[k].q !== 0; }).map(Number), toutes = lire_('LacTournant').filter(function (x) { return x.mode === mode; });
  var avant = toutes.filter(function (x) { return x.periode === p.avant; }), vus = {};
  Object.keys(stock).concat(avant.map(function (x) { return x.pid; })).forEach(function (k) { vus[k] = true; });
  var arts = lacArticles_(Object.keys(vus).map(Number)), bien = function (k) { return !!arts[k] && arts[k].type === 'consu'; };
  enStock = enStock.filter(bien);
  var choix = (p.mois === 1 ? lacTourJanvier_(quants, Number(p.cle.slice(0, 4))) :
    lacTourChoix_({ stock: enStock, sorties: lacSorties_(p), avant: avant, trim: toutes.filter(function (x) { return p.trim.indexOf(x.periode) >= 0; }) }, p.pos)).filter(function (x) { return bien(x.pid); });
  // Deux téléphones au même instant : seul le premier écrit la liste.
  if (!lacTourLignes_(p, mode).length) {
    majLot_('LacTournant', 'cle', choix.map(function (x) { return { cle: p.cle + ':' + mode + ':' + x.pid, periode: p.cle, mode: mode, pid: x.pid, classe: x.classe }; }));
    setReglage_('lac_tour_total', p.cle + ':' + enStock.length);
  }
  return lacTourLignes_(p, mode);
}
function lacTourEtat_(p, l) {
  return { faites: l.filter(function (x) { return x.date; }).length, total: l.length, limite: p.limite, reste: p.reste, suite: p.suite };
}
/** Tour du magasin : articles différents comptés pendant le trimestre, sur le total en stock recalculé le 1er du mois. */
function lacTourTrimestre_(p) {
  var x = String(reglage_('lac_tour_total', '')).split(':'), mode = lacMode_(), vus = {}, total = Number(x[1] || 0);
  if (!total) return null;
  lire_('LacTournant').forEach(function (y) { if (y.mode === mode && y.date && p.trim.indexOf(y.periode) >= 0) vus[y.pid] = true; });
  return { faits: Math.min(total, Object.keys(vus).length), total: total, limite: p.finTrim };
}
/** Zone de chaque article et date, d'après le dernier comptage par zone : { pid: { k, le } }. A2 (AD) est dans la zone A (AG). */
function lacZonesArticles_(mode) {
  var d = lacDerniers_(lire_('LacComptages'), mode), noms = {}, r = {};
  lacZones_().forEach(function (z) { if (z.loc === LAC_LOC) noms[z.k] = z.nom; });
  Object.keys(d).forEach(function (k) {
    var z = k === 'AD' && !noms.AD ? 'AG' : k, c;
    if (!noms[z]) return;
    c = lacJson_(d[k].comptes, {});
    Object.keys(c).forEach(function (p) { var le = String(d[k].fin); if (c[p].q > 0 && (!r[p] || r[p].le < le)) r[p] = { k: z, nom: noms[z], le: le }; });
  });
  return r;
}
/** Compteur du bouton de l'accueil ; rien si Odoo ne répond pas (nouvel essai à la prochaine ouverture). */
function lacTourAccueil_() {
  var p = lacPeriode_(hNow_());
  if (!p) return null;
  try {
    // Après le 28, la liste est fermée : ce qui reste passe en tête de la liste suivante.
    var e = lacTourEtat_(p, p.ferme ? lacTourLignes_(p, lacMode_()) : lacTourListe_(p));
    if (p.ferme) e.ferme = true; else if (!e.total) return null;
    e.tour = lacTourTrimestre_(p);
    return e;
  } catch (e) { return null; }
}
/** Nombre de produits en stock au Lac, INSSPA compris (affiché sur « Inventaire »), gardé 6 h ; null si Odoo ne répond pas. */
function lacNbProduits_() {
  var c = CacheService.getScriptCache(), n = Number(c.get('lac_nb_produits') || 0), vus = {};
  if (n) return n;
  try {
    odooLot_([demStock_(LAC_LOC), demStock_(LAC_INSSPA)]).forEach(function (x) { var s = stockDe_(lu_(x)); Object.keys(s).forEach(function (p) { if (s[p].q !== 0) vus[p] = true; }); });
    n = Object.keys(vus).length; c.put('lac_nb_produits', String(n), 21600);
    return n || null;
  } catch (e) { return null; }
}
/** Zones de l'inventaire total d'une année : comptée = un comptage terminé le 30 ou le 31 décembre, dans le mode donné. */
function lacTotalZones_(lignes, mode, an) {
  var d = an + LAC_TOTAL[0], f = an + LAC_TOTAL[1], vu = {};
  lignes.forEach(function (c) {
    if (c.statut !== 'termine' || c.mode !== mode || !c.fin) return;
    var j = Utilities.formatDate(new Date(c.fin), TZ, 'yyyy-MM-dd');
    if (j >= d && j <= f) vu[c.zone] = c;
  });
  return lacZones_().map(function (z) { return { k: z.k, nom: z.nom, fait: !!vu[z.k], par: vu[z.k] ? String(vu[z.k].noms || vu[z.k].par || '') : '' }; });
}
/** Décembre : inventaire total, toutes les zones les 30 et 31. Une zone comptée plus tôt dans le mois ne compte pas. Dès décembre 2026 (Fares, 24/12/2026). */
function lacTotalAnnee_(lignes, mode) {
  var j = Utilities.formatDate(hNow_(), TZ, 'yyyy-MM-dd'), an = j.slice(0, 4);
  if (j.slice(5, 7) !== '12') return null;
  var z = lacTotalZones_(lignes, mode, an);
  return { faites: z.filter(function (x) { return x.fait; }).length, total: z.length, debut: an + LAC_TOTAL[0], limite: an + LAC_TOTAL[1], reste: joursEntre_(j, an + LAC_TOTAL[1]) };
}

/* ===================== Dates du Lac par mail (Fares, 24/12/2026) ===================== */

// À 7 h (haccpQuotidien) : rappel avant chaque date, bilan le lendemain de la limite. Boîte partagée : jamais le lien de la page admin.
var LAC_DATES_A = 'emballages@ejem.tn';   // contact@ en reçoit déjà une copie (Fares, 01/01/2027)
var LAC_DATES_TOTAL = [3, 1];    // inventaire total : jours avant le 30 décembre
var LAC_DATES_LISTE = [7, 2];    // « Produits à compter » : le 21 et le 26, si la liste n'est pas finie
var LAC_DATES_BILAN = 7;         // un bilan manqué (déclencheur en panne) est rattrapé jusqu'à 7 jours après la limite
var LAC_DATES_RESTE = 30;        // articles restants nommés dans les rappels du 21 et du 26
var LAC_DATES_NOMS = 10;         // plus gros écarts nommés dans le bilan d'une liste

function lacJourMois_(j) { var d = Number(j.slice(8, 10)); return (d === 1 ? '1er' : d) + ' ' + MOIS_FR[Number(j.slice(5, 7)) - 1]; }
function lacDansJours_(n) { return n === 1 ? 'demain' : 'dans ' + n + ' jours'; }
/** Étape de rappel du jour : le plus petit seuil pas encore dépassé, donc un matin manqué est rattrapé le lendemain ; 0 hors rappel. */
function lacEtape_(avant, seuils) { var k = 0; seuils.forEach(function (x) { if (avant >= 1 && avant <= x && (!k || x < k)) k = x; }); return k; }
/** Un mail par date et par étape : les mails partis sont notés dans le réglage « lac_dates_faits » (24 derniers). */
function lacDatesEnvoyer_(id, sujet, corps, pdf) {
  var faits = String(reglage_('lac_dates_faits', '')).split(',').filter(Boolean), essai = lacEssai_(), fini = /-fini$/.test(id), perso = reglage_('lac_mail_perso', '');
  if (faits.indexOf(id) >= 0 || (fini && !perso)) return false;
  // Boîte de la direction : dès que tout est compté ; sinon avec le bilan, quand le comptage est fermé.
  var a = fini ? perso : LAC_DATES_A + (perso && /-bilan$/.test(id) && faits.indexOf(id.replace(/bilan$/, 'fini')) < 0 ? ',' + perso : '');
  var x = { to: a, name: 'EJEM Inventaire Lac', subject: (essai ? '[ESSAI] ' : '') + 'Magasin Lac – ' + sujet,
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:720px">' + corps + '</div>' };
  if (pdf) { x.attachments = [pdf]; try { enregistrerPdf_(pdf); } catch (e) { /* gardé au moins dans le mail */ } }
  MailApp.sendEmail(x);
  faits.push(id); setReglage_('lac_dates_faits', faits.slice(-24).join(','));
  return true;
}
/** Inventaire total de l'année a : rappels avant le 30 décembre, bilan à partir du 1er janvier. */
function lacDatesTotal_(j, a) {
  var avant = joursEntre_(j, a + LAC_TOTAL[0]), apres = joursEntre_(a + LAC_TOTAL[1], j), k = lacEtape_(avant, LAC_DATES_TOTAL), mode = lacMode_(), essai = mode === 'essai';
  if (k) {
    var z = lacZones_(), n = lacNbProduits_();
    return lacDatesEnvoyer_('total-' + a + '-r' + k, 'inventaire total les 30 et 31 décembre : ' + lacDansJours_(avant),
      '<p>L\'inventaire total du magasin Lac a lieu les <b>30 et 31 décembre ' + a + '</b>, ' + lacDansJours_(avant) + '.</p>' +
      '<p>À compter : les <b>' + z.length + ' zones</b>' + (n ? ', soit ' + n + ' produits en stock' : '') + '.</p><ul>' + z.map(function (x) { return '<li>' + esc_(x.nom) + '</li>'; }).join('') + '</ul>' +
      '<p>Dans l\'appli EJEM Stock, le bouton « Inventaire » du Lac affiche le compteur. Une zone comptée avant le 30 ne compte pas : elle est à recompter le 30 ou le 31.</p>' +
      (essai ? '<p><b style="color:#c0392b">Le Lac est en mode ESSAI</b> : les quantités comptées ne seront pas envoyées dans Odoo. Pour qu\'elles y soient remplies, passer en RÉEL avant le 30 : page admin › Magasin Lac › Zones et accès › Mode du Lac.</p>' :
        '<p>Le Lac est en mode RÉEL : chaque zone terminée remplit la quantité comptée dans Odoo, à vérifier puis « Appliquer ».</p>') +
      '<p>Le bilan arrivera ici le 1er janvier à 7 h : zones comptées et zones en retard.</p>');
  }
  if (apres < 1 || apres > LAC_DATES_BILAN) return false;
  var zs = lacTotalZones_(lire_('LacComptages'), mode, a), ok = zs.filter(function (x) { return x.fait; }).length, retard = zs.length - ok;
  var compte = ok + (ok > 1 ? ' zones comptées' : ' zone comptée') + ' sur ' + zs.length, td = '<td style="border:1px solid #ccc;padding:4px 8px">', rouge = '<td style="border:1px solid #ccc;padding:4px 8px;color:#c0392b">';
  return lacDatesEnvoyer_('total-' + a + '-bilan', 'bilan de l\'inventaire total des 30 et 31 décembre : ' + compte + (retard ? ', ' + retard + ' en retard' : ''),
    '<p>Inventaire total du magasin Lac des 30 et 31 décembre ' + a + ' : <b>' + compte + '</b>.</p>' +
    '<table style="border-collapse:collapse">' + zs.map(function (x) { return '<tr>' + td + esc_(x.nom) + '</td>' + (x.fait ? td + 'Comptée' : rouge + 'En retard') + '</td>' + td + esc_(x.par) + '</td></tr>'; }).join('') + '</table>' +
    (retard ? '<p>Les articles non comptés sont dans la liste « Produits à compter » de janvier.</p>' : '') +
    (essai ? '<p>Mode ESSAI : rien n\'a été envoyé dans Odoo.</p>' : '<p>Les quantités sont dans Odoo : Inventaire > Opérations > Ajustements > Inventaire physique, à vérifier puis « Appliquer ».</p>'));
}
function lacTableau_(tetes, lignes) {
  var c = function (b, x, i) { return '<' + b + ' style="border-bottom:1px solid #ddd;padding:6px 10px;text-align:' + (i ? 'right' : 'left') + '">' + x + '</' + b + '>'; };
  return '<table style="border-collapse:collapse"><tr>' + tetes.map(function (x, i) { return c('th', x, i); }).join('') + '</tr>' + lignes.map(function (l) { return '<tr>' + l.map(function (x, i) { return c('td', x, i); }).join('') + '</tr>'; }).join('') + '</table>';
}
function lacTnd_(v) { return (v > 0 ? '+\u00a0' : v < 0 ? '−\u00a0' : '') + nb_(Math.round(Math.abs(v))) + '\u00a0TND'; }
/** Par personne : [prénom, produits comptés, écarts trouvés], du plus grand nombre au plus petit. */
function lacParPersonne_(ok) {
  var r = {};
  ok.forEach(function (x) { var n = prenom_(x.par), y = r[x.par] = r[x.par] || [n, 0, 0]; y[1]++; if (lacEnEcart_(x)) y[2]++; });
  var l = Object.keys(r).map(function (k) { if (Object.keys(r).some(function (j) { return j !== k && r[j][0] === r[k][0]; })) return [k].concat(r[k].slice(1)); return r[k]; });
  return l.sort(function (a, b) { return b[1] - a[1]; });
}
/**
 * Rapport d'inventaire FOR-LOG-10 d'une liste du mois, selon PCS-LOG-01 : à l'aveugle, 2e comptage des écarts, cause, nouveau comptage le mois suivant.
 * Le showroom est hors du périmètre de certification : ses écarts restent hors des deux indicateurs de stock du dépôt (EN-QUA-05).
 */
function lacListePdf_(p, l, noms, mode) {
  var essai = mode !== 'reel', avant = {}, ok = l.filter(function (x) { return x.date; }), manque = l.filter(function (x) { return !x.date; }), tour = lacTourTrimestre_(p), dec = p.mois === 12;
  var ec = ok.filter(lacEnEcart_).sort(function (x, y) { return Math.abs(y.valeur) - Math.abs(x.valeur); }), net = ec.reduce(function (t, x) { return t + Number(x.valeur || 0); }, 0), fin = lacJourMois_(p.limite), suite = LAC_TOUR_JOUR + '/' + p.suite.slice(5, 7), sept = new Date(p.suite.slice(0, 8) + '07T12:00:00Z'), semaine = dateIso_(p.suite.slice(0, 8) + (Utilities.formatDate(sept, TZ, 'u') === '7' ? '08' : '07')).slice(0, 5);
  lire_('LacTournant').forEach(function (x) { if (x.mode === mode && x.periode === p.avant && lacEnEcart_(x)) avant[x.pid] = true; });
  var deux = ec.filter(function (x) { return avant[x.pid]; }), ref = function (x) { return esc_((noms[x.pid] || {}).ref || x.pid); }, lus = l.filter(function (x) { return noms[x.pid]; }), sans = lus.filter(function (x) { return !noms[x.pid].code; });
  var art = function (x) { var a = noms[x.pid] || {}; return '<b>' + esc_(a.ref || x.pid) + '</b>' + (a.nom ? '<br>' + esc_(String(a.nom).length > 62 ? String(a.nom).slice(0, 60) + '…' : a.nom) : ''); };
  var tab = function (t, r, w) { return '<table><colgroup>' + w.map(function (x) { return '<col style="width:' + x + '%">'; }).join('') + '</colgroup><thead><tr>' + t.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr></thead>' + r.map(function (x) { return '<tr>' + x.map(function (y) { return '<td>' + y + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>'; };
  var css = '*{-webkit-print-color-adjust:exact}body{font:9.4pt/1.36 Arial,sans-serif;color:#222}h1{font-size:16pt;margin:0 0 6px}h2{font-size:12.5pt;color:#714B67;margin:12px 0 4px;page-break-after:avoid}th,td{border:1px solid #d5ccd2;padding:3.5px 6px;vertical-align:top}th{font-size:9pt}p{margin:5px 0}.t td{border-top-width:4px;width:20%;padding:7px 8px}.t b{font-size:16pt}.t small{color:#555}';
  var tuiles = [[ok.length + ' / ' + l.length, 'articles comptés', 'limite le ' + fin, manque.length ? MENSUEL_ORANGE : MENSUEL_VERT], [ok.length - ec.length, 'sans écart', 'compté = Odoo', MENSUEL_VERT],
    [ec.length, 'en écart', 'après le 2e comptage', ec.length ? MENSUEL_ROUGE : MENSUEL_VERT], [manque.length, 'non comptés', manque.length ? dec ? 'inventaire total' : 'en retard le mois suivant' : 'tout est compté', manque.length ? MENSUEL_ORANGE : MENSUEL_VERT], [lacTnd_(net), 'valeur nette', 'des écarts', ec.length ? MENSUEL_ORANGE : MENSUEL_VERT]];
  var faire = [], a = function (t, qui, quand) { faire.push(['<b>' + (faire.length + 1) + '</b>', t, qui, '<b>' + quand + '</b>']); };
  if (ec.length) a('Chercher la cause de chaque écart (réception, vente, casse, transfert, erreur de saisie) et répondre au mail avec la cause et l’action', 'Responsable du showroom', semaine);
  if (deux.length) a('Décider de l’action : ' + plur_(deux.length, 'article*') + ' en écart deux mois de suite', 'Directeur des opérations', semaine);
  if (ok.length > ec.length && !essai) a('Appliquer dans Odoo les articles sans écart', 'Responsable du showroom', semaine);
  if (essai ? ok.length : ec.length) a(essai ? 'Rien à appliquer dans Odoo : mode ESSAI' : 'Vérifier les quantités des articles en écart, puis les appliquer dans Odoo', 'Directeur des opérations', semaine);
  if (ec.length + manque.length) a(dec ? 'Recompter tout le magasin, INSSPA comprise' : 'Recompter les articles en écart et compter les articles en retard', 'Équipe du showroom', dec ? '30 et 31/12' : suite);
  var html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' + stylePdf_('inventaire', '', essai) + css + '</style></head><body>' + bandeauEssai_(essai) +
    '<h1>Magasin Lac, liste de ' + esc_(moisFr_(p.cle)) + '</h1><p><b>Emplacement Odoo :</b> LAC/SHOWROOM LAC (sans INSSPA ni APP1). <b>Période :</b> du 1er au ' + fin + '. <b>Méthode :</b> comptage dans l’appli sans voir le stock Odoo, second comptage obligatoire en cas d’écart.</p>' +
    '<table class="t"><tr>' + tuiles.map(function (x) { return '<td style="border-top-color:' + x[3] + '">' + gras_(x[0], x[3]) + '<br><strong>' + x[1] + '</strong><br><small>' + x[2] + '</small></td>'; }).join('') + '</tr></table>' +
    (tour ? '<p><b>Tour du showroom :</b> ' + tour.faits + ' articles sur ' + tour.total + ' comptés ce trimestre, à finir le ' + lacJourMois_(tour.limite) + '.</p>' : '') +
    '<h2>1. Résultat par personne</h2>' + (ok.length ? tab(['Personne', 'Produits comptés', 'Écarts trouvés'], lacParPersonne_(ok).map(function (x) { return ['<b>' + esc_(x[0]) + '</b>', x[1], x[2]]; }), [50, 25, 25]) : '<p>Aucun comptage.</p>') +
    '<h2>2. Articles en écart</h2>' + (ec.length ? tab(['Article', 'Odoo', '1er', '2e', 'Écart', 'Valeur', 'Compté par', 'Cause'], ec.map(function (x) { var d = Number(x.q) - Number(x.odoo_q); return [art(x) + (avant[x.pid] ? '<br>' + gras_('2e mois de suite', MENSUEL_ROUGE) : ''), nb_(x.odoo_q), nb_(x.q1), nb_(x.q), (d > 0 ? '+' : '−') + nb_(Math.abs(d)), lacTnd_(Number(x.valeur || 0)), esc_(prenom_(x.par)), 'À chercher']; }), [35, 7, 7, 7, 8, 12, 12, 12]) : '<p>Aucun écart.</p>') +
    '<h2>3. Articles non comptés</h2>' + (manque.length ? '<p>' + (dec ? 'Comptés avec tout le magasin les 30 et 31 décembre' : 'En tête de la liste suivante, marqués « En retard »') + ' : ' + manque.map(ref).join(', ') + '.</p>' : '<p>Tout est compté.</p>') +
    '<h2>4. Codes-barres</h2><p>' + (!lus.length ? 'Pas lus : Odoo ne répond pas.' : '<b>' + (lus.length - sans.length) + ' articles sur ' + lus.length + '</b> ont leur code-barres.' + (sans.length ? ' <b>À faire :</b> ' + sans.map(ref).join(', ') + '.' : '')) + '</p>' +
    '<h2>5. Choses à faire</h2>' + (faire.length ? tab(['', 'Action', 'Qui', 'Pour le'], faire, [4, 58, 24, 14]) : '<p>Rien à faire.</p>') +
    '<p style="color:#555;font-size:8.5pt;margin-top:10px">Règles : PCS-LOG-01. Seul un comptage fait dans l’appli est pris en compte. Le showroom est hors du périmètre de certification (MAN-01) : ses écarts ne comptent pas dans les deux indicateurs de stock d’EN-QUA-05, qui suivent le dépôt. Rapport gardé 5 ans dans Google Drive (MAN-01).</p></body></html>';
  return Utilities.newBlob(html, 'text/html', 'liste-lac.html').getAs('application/pdf').setName('FOR-LOG-10_Inventaire-Lac_' + p.cle + (essai ? '_ESSAI' : '') + '.pdf');
}
/** Liste d'un mois : rappels le 21 et le 26 si elle n'est pas finie, bilan le lendemain du 28. */
function lacDatesListe_(j, cle) {
  var p = lacPeriodeDe_(cle, j), nom = lacJourMois_(p.limite), libelle = moisFr_(cle), k = lacEtape_(p.reste, LAC_DATES_LISTE), mode = lacMode_(), essai = mode === 'essai';
  if (p.debut < LAC_TOUR_DEBUT) return false;
  if (k) {
    var e, lt;
    try { lt = lacTourListe_(p); e = lacTourEtat_(p, lt); } catch (x) { return false; }   // Odoo ne répond pas : nouvel essai demain
    if (!e.total) return false;
    if (e.faites >= e.total) return lacDatesBilan_(p, lt, mode, true);   // déjà parti au dernier comptage, sauf panne de mail
    var n = e.total - e.faites, reste = lt.filter(function (x) { return !x.date; }), vus = reste.slice(0, LAC_DATES_RESTE), noms = {};
    try { noms = lacArticles_(vus.map(function (x) { return Number(x.pid); })); } catch (x) { /* Odoo ne répond pas : le numéro suffit */ }
    return lacDatesEnvoyer_('liste-' + cle + '-r' + k, 'il reste ' + n + (n > 1 ? ' articles' : ' article') + ' à compter avant le ' + nom,
      '<p>Bonjour,</p><p><b>' + e.faites + ' articles sur ' + e.total + '</b> sont comptés. Il en reste <b>' + n + '</b>, à finir avant le <b>' + nom + '</b> (' + lacDansJours_(p.reste) + ').</p>' +
      lacTableau_(['Reste à compter', 'Code-barres'], vus.map(function (x) { var a = noms[x.pid]; return [a ? '<b>' + esc_(a.ref || x.pid) + '</b>' + (a.nom ? '<br>' + esc_(a.nom) : '') : x.pid, a ? a.code ? 'Disponible' : 'À faire' : '–']; })) +
      (n > vus.length ? '<p>Et ' + (n - vus.length) + ' autres dans l\'appli.</p>' : '') +
      '<p>Ouvre EJEM Stock, puis « Produits à compter ».</p>' + (essai ? '<p>Mode ESSAI : rien n\'est envoyé dans Odoo.</p>' : ''));
  }
  if (p.reste > -1 || p.reste < -LAC_DATES_BILAN) return false;
  var l = lacTourLignes_(p, mode);
  return l.length ? lacDatesBilan_(p, l, mode) : false;
}
/** Bilan d'une liste : le lendemain de la limite, ou « fini » dès que le dernier article est compté (boîte de la direction). */
function lacDatesBilan_(p, l, mode, fini) {
  var cle = p.cle, libelle = moisFr_(cle), essai = mode === 'essai';
  var ok = l.filter(function (x) { return x.date; }), manque = l.length - ok.length, ec = ok.filter(lacEnEcart_), plus = 0, moins = 0, suivant = MOIS_FR[p.mois % 12], noms = {};
  ec.forEach(function (x) { var v = Number(x.valeur || 0); if (v > 0) plus += v; else moins += v; });
  ec.sort(function (x, y) { return Math.abs(y.valeur) - Math.abs(x.valeur); });
  var gros = ec.slice(0, LAC_DATES_NOMS), pdf = null;
  try { noms = lacArticles_(l.map(function (x) { return Number(x.pid); })); } catch (x) { /* Odoo ne répond pas : le numéro suffit */ }
  try { pdf = lacListePdf_(p, l, noms, mode); } catch (x) { /* le mail part sans le rapport */ }
  return lacDatesEnvoyer_('liste-' + cle + (fini ? '-fini' : '-bilan'), fini ? 'comptage de ' + libelle + ' terminé : à appliquer dans Odoo' : 'bilan de l\'inventaire de ' + libelle + ' : ' + ok.length + ' comptés sur ' + l.length,
    (fini ? '<p>La liste est finie. Tu peux appliquer les quantités dans Odoo.</p>' : '') +
    '<p><b>' + ok.length + '</b> articles comptés sur ' + l.length + '. <b>' + manque + '</b> ' + (p.mois === 12 ? 'non comptés' : 'reportés en ' + suivant) + '. <b>' + ec.length + '</b> avec un écart' + (ec.length && p.mois !== 12 ? ', à recompter en ' + suivant : '') + '.</p>' +
    lacTableau_(['Écarts', 'Valeur'], [['En plus', lacTnd_(plus)], ['En moins', lacTnd_(moins)], ['<b>Net</b>', '<b>' + lacTnd_(plus + moins) + '</b>']]) +
    (ok.length ? '<p><b>Par personne</b></p>' + lacTableau_(['Personne', 'Produits comptés', 'Écarts trouvés'], lacParPersonne_(ok).map(function (x) { return [esc_(x[0]), x[1], x[2]]; })) : '') +
    (gros.length ? '<p><b>Les plus gros écarts</b></p>' + lacTableau_(['Article', 'Odoo', 'Compté', 'Écart'], gros.map(function (x) { var a = noms[x.pid] || {}; return [esc_((a.ref || x.pid) + (a.nom ? ' – ' + a.nom : '')), nb_(Number(x.odoo_q)), nb_(Number(x.q)), lacTnd_(Number(x.valeur || 0))]; })) : '') +
    (p.mois === 12 ? '<p>Tout le magasin est recompté les 30 et 31 décembre.</p>' : '') +
    (essai ? '<p>Mode ESSAI : rien n\'a été envoyé dans Odoo.</p>' : '<p>Les quantités comptées attendent dans Odoo : Inventaire > Opérations > Ajustements > Inventaire physique, à vérifier puis « Appliquer ».</p>') +
    '<p>' + (pdf ? 'Le rapport d\'inventaire FOR-LOG-10 est joint.' : 'Le rapport n\'a pas pu être créé.') + '</p>', pdf);
}
/** Lancé chaque matin : renvoie les mails partis, [] le plus souvent. */
function lacDatesMail_(now) {
  var j = Utilities.formatDate(now, TZ, 'yyyy-MM-dd'), an = Number(j.slice(0, 4)), fait = [];
  [an, an - 1].forEach(function (a) { if (lacDatesTotal_(j, a)) fait.push('total-' + a); });
  [lacMoisCle_(an, Number(j.slice(5, 7)) - 1), j.slice(0, 7)].forEach(function (cle) { if (lacDatesListe_(j, cle)) fait.push('liste-' + cle); });
  return fait;
}
function lacTourOuverte_() {
  var p = lacPeriode_(hNow_());
  if (!p) throw new Error('Pas de liste de produits en ce moment');
  if (p.ferme) throw new Error('La liste du mois est fermée : la prochaine arrive le ' + lacJourMois_(p.suite));
  return p;
}
/** Scan obligatoire avant de compter : éteint jusqu'à ce que tous les articles aient leur code-barres (Fares, 01/01/2027). */
function lacScan_() { return reglage_('lac_scan', '') === 'oui'; }
function lacTourVue_() {
  var p = lacTourOuverte_(), l = lacTourListe_(p), mode = lacMode_(), der = {}, r = lacTourEtat_(p, l), zs = lacZonesArticles_(mode);
  lire_('LacTournant').forEach(function (x) { if (x.mode === mode && x.date && x.periode !== p.cle && (der[x.pid] || '') < x.date) der[x.pid] = x.date; });
  r.mode = mode; r.mois = p.cle; r.scan = lacScan_();
  r.zones = lacZones_().filter(function (z) { return z.loc === LAC_LOC; }).map(function (z) { return { k: z.k, nom: z.nom }; });
  // c : pourquoi l'article est dans la liste (R en retard, E à vérifier une 2e fois, S sort souvent, N jamais compté). Jamais de stock ni de chiffre d'écart.
  r.produits = l.map(function (x) {
    var z = zs[x.pid], d = der[x.pid] || ''; if (z && z.le > d) d = z.le;
    return { pid: Number(x.pid), q: x.date ? Number(x.q) : null, par: x.date ? prenom_(x.par) : '', der: d.slice(0, 10), z: z ? z.k : '', c: { retard: 'R', ecart: 'E', souvent: 'S', jamais: 'N' }[x.classe] || '' };
  });
  return r;
}
/** Un produit compté dans tout le magasin. En écart : recompté une fois, sans dire pourquoi avec des chiffres ; le 2e comptage est gardé. */
function lacTourCompter_(m, q) {
  var p = lacTourOuverte_(), mode = lacMode_(), pid = parseInt(q.pid, 10), n = Math.round(Number(q.q) * 1000) / 1000;
  var x = lacTourLignes_(p, mode).filter(function (y) { return Number(y.pid) === pid; })[0];
  if (!x) throw new Error('Ce produit n\'est plus dans la liste : reviens à la liste');
  if (q.q === null || q.q === undefined || !isFinite(n) || n < 0 || n > 9999999) throw new Error('Tape la quantité');
  if (n && !q.code && lacScan_()) throw new Error('Scanne d\'abord le code-barres de l\'article. Si l\'écran ne le demande pas, ferme puis rouvre l\'application');
  if (!n && !q.zero) throw new Error('Confirme 0 avant d\'enregistrer');
  var lot = odooLot_([demStock_(LAC_LOC), demArticles_([pid])]), s = stockDe_(lu_(lot[0]))[pid] || { q: 0, ids: [] }, ecart = Math.round((n - s.q) * 1000) / 1000;
  if (ecart && !(q.second && x.q1 !== '')) {
    majLigne_('LacTournant', 'cle', x.cle, { q1: n });
    // Très loin du stock d'Odoo : sans doute des pièces au lieu de sacs (ou l'inverse). On pose la question, jamais le chiffre d'Odoo.
    return n > 0 && s.q > 0 && (n >= s.q * LAC_ALERTE_FOIS || n * LAC_ALERTE_FOIS <= s.q) ? { recompter: true, unite: true } : { recompter: true };
  }
  var arts = articlesLus_(lot[1], [pid]), odoo = 'essai', erreur = '';
  if (mode === 'reel') {
    try { var an = lacEcrire_(LAC_LOC, [{ pid: pid, total: n, ids: s.ids }], m, arts); odoo = an.length ? 'anomalie' : 'envoye'; erreur = an.join(' ; ').slice(0, 2000); }
    catch (e) { throw new Error('Odoo ne répond pas : rien n\'est enregistré, réessaie (' + (e.message || e) + ')'); }
  }
  majLigne_('LacTournant', 'cle', x.cle, { q: n, odoo_q: s.q, valeur: Math.round(ecart * ((arts[pid] || {}).cout || 0) * 1000) / 1000, par: m.nom, date: hNow_().toISOString(), odoo: odoo, erreur: erreur });
  var l = lacTourLignes_(p, mode);
  if (l.every(function (y) { return y.date; })) try { lacDatesBilan_(p, l, mode, true); } catch (e) { /* mail en panne : nouvel essai le 21 et le 26, puis avec le bilan */ }
  return lacTourVue_();
}
/** Page admin : avancement de la liste et derniers écarts. */
function adminLacTour_() {
  var p = lacPeriode_(hNow_()), mode = lacMode_(), r = { periode: null, erreur: '', ecarts: [], sansEcart: 0 };
  if (!p) return r;
  var l = lacTourLignes_(p, mode);
  if (!l.length && !p.ferme) { try { l = lacTourListe_(p); } catch (e) { r.erreur = String(e.message || e); } }
  r.periode = lacTourEtat_(p, l); r.periode.debut = p.debut; r.periode.tour = lacTourTrimestre_(p);
  var ec = l.filter(function (x) { return x.date && (Number(x.q) !== Number(x.odoo_q) || x.erreur); }), arts = {};
  r.sansEcart = r.periode.faites - ec.length;
  try { arts = lacArticles_(ec.map(function (x) { return Number(x.pid); })); } catch (e) { /* références absentes : le numéro suffit */ }
  r.ecarts = ec.sort(function (a, b) { return Math.abs(b.valeur) - Math.abs(a.valeur); }).map(function (x) {
    var a = arts[x.pid] || {}; return { ref: a.ref || x.pid, nom: a.nom || '', q: Number(x.q), odoo: Number(x.odoo_q), valeur: Number(x.valeur || 0), par: x.par, date: x.date, erreur: x.erreur };
  });
  return r;
}

/* ===================== PDF et mail ===================== */

function lacPdf_(c, lignes, ec, nbRec, controle) {
  var essai = c.mode !== 'reel';
  var cols = [['Réf.', function (l) { return l.ref; }], ['Article', function (l) { return l.nom; }], ['Compté dans la zone', function (l) { return nb_(l.zone); }],
    ['Total compté', function (l) { return nb_(l.total); }], ['Stock Odoo', function (l) { return nb_(l.odoo); }],
    ['Écart', function (l) { return (l.ecart > 0 ? '+' : '') + nb_(l.ecart); }], ['Note', function (l) { return l.note; }]];
  var odoo = { essai: 'Mode ESSAI : rien envoyé dans Odoo.', envoye: 'Quantités envoyées dans Odoo (colonne « Compté »), à appliquer par la direction. Contrôle après envoi : conforme.',
    anomalie: 'Quantités envoyées dans Odoo, mais le contrôle après envoi a trouvé des différences (ci-dessous) : ne pas « Appliquer » ces articles avant vérification.',
    erreur: 'ÉCHEC de l\'envoi dans Odoo : ' + (c.erreur || '') }[c.odoo] || '';
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('inventaire', c.par, essai) + '</style></head><body>' + bandeauEssai_(essai) +
    '<h1>Magasin Lac – ' + esc_(c.zone_nom) + '</h1><p>Inventaire n° ' + esc_(c.id) + ' · emplacement Odoo ' + (Number(c.loc) === LAC_INSSPA ? 'LAC/SHOWROOM LAC/INSSPA' : 'LAC/SHOWROOM LAC') + '</p>' +
    '<p><span class="k"><b>Compté par :</b> ' + esc_(c.noms || c.par) + '</span><span class="k"><b>Début :</b> ' + dateFr_(c.debut) + '</span><span class="k"><b>Fin :</b> ' + dateFr_(c.fin) + '</span></p>' +
    '<p><span class="k"><b>Articles comptés :</b> ' + lignes.length + '</span><span class="k"><b>Sans écart :</b> ' + (lignes.length - ec.length) + '</span><span class="k"><b>Recomptés :</b> ' + nbRec + '</span></p>' +
    '<p>' + esc_(odoo) + ' Quantités en unités Odoo. « Total compté » additionne toutes les zones où l\'article a été compté.</p>' +
    (controle.length ? '<h2 style="color:#c0392b">Contrôle Odoo après envoi (' + controle.length + ')</h2><ul>' + controle.map(function (a) { return '<li>' + esc_(a) + '</li>'; }).join('') + '</ul>' : '') +
    tableau_('Écarts', ec, cols, '#c0392b') + (ec.length ? '' : '<h2 style="color:#017E84">Aucun écart.</h2>') +
    tableau_('Tous les articles comptés', lignes, cols, '#714B67') + '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'lac.html').getAs('application/pdf').setName(c.id + (essai ? '-ESSAI' : '') + '.pdf');
}
function lacMail_(c, lignes, ec, controle, pdf) {
  var dest = reglage_('lac_destinataires', LAC_DESTINATAIRES);
  if (!dest) return;
  var essai = c.mode !== 'reel', x = { to: dest, name: 'EJEM Inventaire Lac',
    subject: (essai ? '[ESSAI] ' : controle.length || c.odoo === 'erreur' ? 'ANOMALIE – ' : '') + 'Magasin Lac – ' + c.zone_nom + ' – ' + c.par + ' – ' + lignes.length + ' article(s), ' + ec.length + ' écart(s)',
    htmlBody: '<p><b>' + esc_(c.zone_nom) + '</b> du magasin Lac comptée par <b>' + esc_(c.noms || c.par) + '</b>, terminée le ' + dateFr_(c.fin) + '.</p><p>' + lignes.length + ' article(s) compté(s), ' + ec.length + ' avec un écart.</p><p>' +
      (essai ? 'Mode ESSAI : rien n\'a été envoyé dans Odoo.' : c.odoo === 'erreur' ? '<b style="color:#c0392b">L\'envoi dans Odoo a échoué</b> : ' + esc_(c.erreur) + '. À renvoyer depuis la page admin, onglet Magasin Lac.' :
        'Les quantités sont dans Odoo : Inventaire > Opérations > Ajustements > Inventaire physique, à vérifier puis « Appliquer ».') + '</p>' +
      (controle.length ? '<p><b style="color:#c0392b">Ne pas « Appliquer » avant vérification :</b></p><ul>' + controle.map(function (a) { return '<li>' + esc_(a) + '</li>'; }).join('') + '</ul>' : '') +
      '<p>' + (pdf ? 'Le détail est dans le PDF joint.' : 'Le PDF n\'a pas pu être créé.') + '</p>' + alerteCle_() };
  if (pdf) x.attachments = [pdf];
  MailApp.sendEmail(x);
}

/* ===================== Administration (onglet « Magasin Lac ») ===================== */

function adminLac(cle) {
  admin_(cle);
  var l = lire_('LacComptages'), mode = lacMode_(), der = lacDerniers_(l, mode), mois = {}, regarder = [];
  var cumul = function (iso, zone, n, ok, v) {
    var m = moisDe_(iso), x = mois[m] = mois[m] || {}, z = x[zone] = x[zone] || { n: 0, ok: 0, plus: 0, moins: 0 };
    z.n += n; z.ok += ok; if (v > 0) z.plus += v; else z.moins += v;
  };
  lire_('LacSignaux').forEach(function (s) { if (s.vu !== 'oui') regarder.push({ type: 'code', id: s.id, date: s.date, ref: s.ref, texte: 'Code inconnu : ' + s.code, zone: s.zone, par: s.par }); });
  var invs = l.filter(function (c) { return c.statut !== 'annule'; }).map(function (c) {
    var r = lacJson_(c.recap, null);
    if (c.statut === 'termine' && r) {
      if (c.mode === mode) { cumul(c.fin, c.zone_nom, r.n, r.ok, r.plus); cumul(c.fin, c.zone_nom, 0, 0, r.moins); }
      if (c.notes_vu !== 'oui') (r.notes || []).forEach(function (n) { regarder.push({ type: 'note', id: c.id, date: c.fin, ref: n[0], texte: n[1], zone: c.zone_nom, par: c.par }); });
    }
    return { id: c.id, zone: c.zone_nom, par: c.noms || c.par, debut: c.debut, fin: c.fin, statut: c.statut, mode: c.mode, odoo: c.odoo, erreur: c.erreur, pdf: !!c.pdf_id,
      n: r ? r.n : Object.keys(lacJson_(c.comptes, {})).length, ecarts: r ? r.n - r.ok : null, valeur: r ? r.plus + r.moins : null };
  }).reverse().slice(0, 100);
  var intr = lire_('LacIntrouvables');
  intr.forEach(function (x) { if (x.mode === mode && x.type) cumul(x.date, 'Articles introuvables', 1, 0, Number(x.valeur || 0)); });
  var attente = null;
  try {
    attente = { magasin: 0, insspa: 0 };
    odoo_('stock.quant', 'search_read', [[['location_id', 'in', [LAC_LOC, LAC_INSSPA]], ['inventory_quantity_set', '=', true]]], { fields: ['location_id', 'product_id'] })
      .forEach(function (x) { attente[m2o_(x.location_id) === LAC_INSSPA ? 'insspa' : 'magasin']++; });
  } catch (e) { attente = null; }
  return {
    mode: mode, destinataires: reglage_('lac_destinataires', LAC_DESTINATAIRES), perso: reglage_('lac_mail_perso', ''), scan: lacScan_(), attente: attente, regarder: regarder.sort(function (a, b) { return a.date < b.date ? 1 : -1; }), inventaires: invs,
    mois: Object.keys(mois).sort().reverse().slice(0, 12).map(function (m) { return { mois: m, libelle: moisFr_(m), zones: mois[m] }; }),
    introuvables: intr.reverse().slice(0, 50).map(function (x) { return { date: x.date, par: x.par, ref: x.ref, nom: x.nom, type: x.type, zone: x.zone, q: Number(x.q || 0), odoo: Number(x.odoo_q || 0), valeur: Number(x.valeur || 0), mode: x.mode, erreur: x.erreur }; }),
    zones: lacZones_().map(function (z) {
      var c = l.filter(function (x) { return x.zone === z.k && lacOuverte_(x); })[0];
      return { k: z.k, nom: z.nom, fixe: z.loc !== LAC_LOC, dernier: der[z.k] ? der[z.k].fin : '', enCours: c ? { id: c.id, par: c.par, statut: c.statut, maj: c.maj } : null };
    }),
    tournant: adminLacTour_(),
    lien: PAGE_ADMIN.replace(/admin\.html$/, '') + '#tel=' + cleTel_()
  };
}
function adminLacReglages(cle, x) {
  admin_(cle);
  if (x.mode === 'essai' || x.mode === 'reel') setReglage_('lac_mode', x.mode);
  if (x.destinataires !== undefined) setReglage_('lac_destinataires', String(x.destinataires).trim());
  if (x.scan !== undefined) setReglage_('lac_scan', x.scan ? 'oui' : '');
  if (x.perso !== undefined) setReglage_('lac_mail_perso', String(x.perso).trim());
  if (x.zones) {
    var noms = {}, cles = {}, l = x.zones.map(function (z) { return { k: String(z.k || '').trim(), nom: String(z.nom || '').trim().slice(0, 40) }; }).filter(function (z) { return z.nom; });
    if (!l.length) throw new Error('Il faut au moins une zone');
    l.forEach(function (z) {
      if (noms[norm_(z.nom)] || norm_(z.nom) === 'insspa') throw new Error('Deux zones ont le même nom : ' + z.nom);
      noms[norm_(z.nom)] = true;
      if (!/^[A-Z0-9]{1,12}$/i.test(z.k) || z.k === 'INSSPA') z.k = 'Z' + Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
      cles[z.k] = true;
    });
    lire_('LacComptages').forEach(function (c) { if (lacOuverte_(c) && c.zone !== 'INSSPA' && !cles[c.zone]) throw new Error(c.zone_nom + ' : comptage en cours, zone à supprimer après sa fin'); });
    setReglage_('lac_zones', JSON.stringify(l));
  }
  return adminLac(cle);
}
/** Petites actions de l'onglet : vu, libérer, annuler, renvoyer, importer l'équipe, nouveau lien des téléphones. */
function adminLacAction(cle, quoi, id) {
  admin_(cle);
  var c = id && trouver_('LacComptages', 'id', id);
  if (quoi === 'code') majLigne_('LacSignaux', 'id', id, { vu: 'oui' });
  else if (quoi === 'note') majLigne_('LacComptages', 'id', id, { notes_vu: 'oui' });
  else if (quoi === 'importer') importerLac_();
  else if (quoi === 'lien') PropertiesService.getScriptProperties().deleteProperty('TEL_KEY');
  else if (quoi === 'liberer' || quoi === 'annuler') {
    if (!c || !lacOuverte_(c)) throw new Error('Cette zone n\'est plus en cours');
    if (quoi === 'annuler') majLigne_('LacComptages', 'id', id, { statut: 'annule', fin: new Date().toISOString() });
    else majLigne_('LacComptages', 'id', id, { maj: new Date(Date.now() - (PAUSE_MIN + 1) * 60000).toISOString() });
  } else if (quoi === 'renvoyer') {
    if (!c || c.statut !== 'termine' || c.mode !== 'reel' || c.odoo !== 'erreur') throw new Error('Rien à renvoyer pour cette zone');
    lacCloturer_(trouver_('Magasiniers', 'id', c.par_id), c, lacJson_(c.comptes, {}), Number(lacJson_(c.recap, {}).rec || 0));
  } else throw new Error('Action inconnue');
  return adminLac(cle);
}
function adminLacDetail(cle, id) {
  admin_(cle);
  var c = trouver_('LacComptages', 'id', id);
  if (!c) throw new Error('Inventaire introuvable');
  return { id: c.id, zone: c.zone_nom, recap: lacJson_(c.recap, null) };
}
function adminLacPdf(cle, id) {
  admin_(cle);
  var c = trouver_('LacComptages', 'id', id);
  if (c && suiteDe_('lac', c.id)) throw new Error('Le PDF se prépare : réessaie dans une ou deux minutes');
  if (!c || !c.pdf_id) throw new Error('Pas de PDF pour ce comptage');
  var b = DriveApp.getFileById(c.pdf_id).getBlob();
  return { nom: b.getName() || (c.id + '.pdf'), base64: Utilities.base64Encode(b.getBytes()) };
}

/* ===== Ss3.gs ===== */
/**
 * EJEM Stock – inventaire du SS3 avec le même écran que le magasin Lac (demande de Fares, 22/12/2026).
 *  - scan ou recherche ; quantités gardées et envoyées en UNITÉS ; un carton ou un sac scanné ajoute son contenu ;
 *  - unités par carton = conditionnement Odoo du code-barres, jamais le PCB ; sans conditionnement carton, rien n'est deviné ;
 *  - ni stock Odoo, ni écart envoyés au téléphone ;
 *  - ZONE PAR ZONE (Fares, 01/01/2027) : un inventaire par zone, type « zone ». Zone comptée, écarts recomptés par UNE AUTRE personne, puis
 *    la zone part tout de suite dans Odoo avec son PDF et son mail. Une seule personne par zone ;
 *  - chaque produit a une seule zone (onglet ZonesArticles), apprise au premier inventaire, corrigée quand il est scanné ailleurs ;
 *  - jamais de 0 envoyé : un article introuvable est cherché dans les autres zones, puis confirmé quand les 5 zones sont finies (onglet Ss3Suivi) ;
 *  - mode essai / réel séparé (réglage « ss3_mode »), en ESSAI au départ ; le dépôt en essai met aussi le SS3 en essai.
 * Les inventaires restent dans les onglets Inventaires et Parts : comptes = {pid: {u: unités, n: 1 si compté, c: carton utilisé, nt: note}}.
 */

/** Genre d'un conditionnement d'après son nom dans Odoo (« patette 74000 », « 288 palette », « 9 PALIERS » = palette). */
function genreCond_(nom, u) {
  var n = String(nom || '').trim().toLowerCase();
  if (/pa[lt]{1,2}ette|palier/.test(n)) return 'palette';
  if (!(u > 1)) return 'autre';                        // « CARTON 3450 » enregistré à 1 unité : à corriger dans Odoo
  if (/^cartons?(?![a-z])/.test(n)) return 'carton';
  if (/^(sac|sachet|fardeau|paquet)/.test(n)) return 'sac';
  return 'autre';
}

function ss3_() { return emplacement_('SS3'); }
function enUnites_(z) { return z.unite === 'unite'; }
/** Mode d'un nouvel inventaire : le SS3 a le sien, sauf si tout le dépôt est en essai. */
function modeInv_(z) { return essai_() || (enUnites_(z) && reglage_('ss3_mode', 'essai') !== 'reel') ? 'essai' : 'reel'; }
/** Essai du SS3 pendant que le dépôt est en réel : ne compte ni dans les scores, ni dans « comptées ce mois ». */
function essaiSs3_(i) { return i.emplacement === 'SS3' && i.mode === 'essai' && !essai_(); }

/** {pid: [tailles de carton]} d'après les conditionnements Odoo, la plus grande d'abord. */
function cartonsDe_(conds) {
  var r = {};
  Object.keys(conds).forEach(function (k) { var x = conds[k]; if (x.g !== 'carton') return; var l = r[x.p] = r[x.p] || []; if (l.indexOf(x.u) < 0) l.push(x.u); });
  Object.keys(r).forEach(function (p) { r[p].sort(function (a, b) { return b - a; }); });
  return r;
}

/** Articles et codes gardés sur le téléphone : {code: [article, unités, genre]}. Aucune quantité en stock. */
function ss3Ref_() {
  var r = lacRef_([ss3_().id]), conds = r.conds;
  Object.keys(conds).forEach(function (k) { if (r.codes[k] && r.produits[conds[k].p]) r.codes[k] = [conds[k].p, conds[k].u, conds[k].g]; else if (r.produits[conds[k].p]) r.codes[k] = [conds[k].p, 0, 'autre']; });
  var ca = cartonsDe_(conds), cartons = {};
  Object.keys(ca).forEach(function (p) { if (r.produits[p]) cartons[p] = ca[p]; });
  return { produits: r.produits, codes: r.codes, cartons: cartons };
}

/* ---------- Format du téléphone {q, n: note, c} <-> format des Parts ---------- */
function ss3Vers_(comptes) {
  var r = {};
  Object.keys(comptes || {}).forEach(function (k) { var x = comptes[k], o = { q: Number(x.u || 0) }; if (x.nt) o.n = x.nt; if (x.c) o.c = x.c; if (x.t) o.t = x.t; r[k] = o; });
  return r;
}
/** t : heure du comptage, donnée par le relais au premier comptage (les ventes faites après sont alors retirées, comme au Lac). */
function ss3De_(comptes, second, ancien) {
  var r = {};
  Object.keys(comptes || {}).forEach(function (k) {
    var pid = parseInt(k, 10), x = comptes[k] || {}, q = Math.round(Number(x.q) * 1000) / 1000;
    if (!(pid > 0) || !isFinite(q) || q < 0 || q > 9999999) return;
    // Au second comptage, « pas trouvé » (0) remplace aussi le premier chiffre.
    var o = { u: q, n: second || q > 0 ? 1 : 0 }, nt = String(x.n || '').trim().slice(0, 140);
    if (nt) o.nt = nt;
    if (Number(x.c) > 1) o.c = Number(x.c);
    var av = (ancien || {})[pid];
    o.t = second ? Math.min(Number(x.t) || Date.now(), Date.now()) : av && av.u === q && av.t ? av.t : Date.now();
    r[pid] = o;
  });
  return r;
}

/* ---------- Zones du mois ---------- */
var SS3_SOUVENT_MOIS = 3, SS3_SOUVENT_MIN = 12;   // « sort souvent » : au moins 12 lignes de bons de livraison en 3 mois
var SS3_TROP = 5;                                 // quantité 5 fois plus grande qu'Odoo : « cartons ou pièces ? »

/** Un produit dont la zone n'existe plus dans les réglages n'a plus de zone. */
function ss3Memo_() { var z = zonesDe_(ss3_()), m = memoireZones_(ss3_().id), r = {}; Object.keys(m).forEach(function (p) { if (z.indexOf(m[p]) >= 0) r[p] = m[p]; }); return r; }
/** Zones apprises : chaque zone a au moins un produit. Avant, tout serait « nouveau » : l'appli range sans poser de question. */
function ss3Appris_(memo) { var v = {}; Object.keys(memo).forEach(function (p) { v[memo[p]] = true; }); return zonesDe_(ss3_()).every(function (z) { return v[z]; }); }
/** Comptages de zone qui comptent pour le mois : en cours, ou finis ce mois dans le mode actuel. */
function ss3Invs_() {
  var mois = moisCourant_(), mode = modeInv_(ss3_());
  return lire_('Inventaires').filter(function (i) { return i.emplacement === 'SS3' && i.type === 'zone' && lacJson_(i.zones, []).length === 1 && (i.statut === 'en_cours' || (i.statut === 'termine' && i.fin && i.mode === mode && moisDe_(i.fin) === mois)); });
}
function ss3Zone_(i) { return lacJson_(i.zones, [''])[0]; }
function ss3Premiers_(part) { return String(part.nom).split(' → '); }
/** État des zones pour l'écran « Choisis ta zone ». libre | en_cours | pause | a_recompter | comptee */
function ss3Zones_(m) {
  var invs = ss3Invs_();
  return zonesDe_(ss3_()).map(function (zone) {
    var l = invs.filter(function (i) { return ss3Zone_(i) === zone; }), enc = l.filter(function (i) { return i.statut === 'en_cours'; }).pop(), p = enc && partsDe_(enc.id)[0];
    if (p && p.statut !== 'terminee') return { zone: zone, statut: enPause_(p) ? 'pause' : 'en_cours', nom: prenom_(ss3Premiers_(p).pop()), moi: String(p.magasinier_id) === String(m.id), n: Object.keys(lacJson_(p.comptes, {})).length };
    if (p) {
      var prem = ss3Premiers_(p), autre = enc.second && String(enc.second_id) !== String(m.id) && !enPause_(enc);
      // n = 0 : l'envoi a échoué, n'importe qui peut le relancer.
      var n = ss3Liste_(enc).tous.length;
      return { zone: zone, statut: autre ? 'en_cours' : 'a_recompter', second: true, nom: prenom_(autre ? enc.second : prem[0]), moi: String(enc.second_id || '') === String(m.id), peut: !n || prem.indexOf(m.nom) < 0, n: n };
    }
    var f = l.filter(function (i) { return i.statut === 'termine'; }).pop();
    return f ? { zone: zone, statut: 'comptee', date: String(f.fin).slice(0, 10), n: Number(f.palettes || 0) } : { zone: zone, statut: 'libre' };
  });
}
/** Produits comptés ce mois au SS3, et quand : zones, second comptage, comptages ciblés. */
function ss3Comptes_() {
  var r = {}, mois = moisCourant_(), mode = modeInv_(ss3_()), voir = function (c, d) { Object.keys(c).forEach(function (p) { if (Number(c[p].u) > 0 && (r[p] || '') < d) r[p] = d; }); };
  ss3Invs_().forEach(function (i) {
    partsDe_(i.id).forEach(function (p) { voir(lacJson_(p.comptes, {}), p.fin || p.maj); });
    voir(lacJson_(i.comptes2, {}), i.fin || i.maj);
  });
  lire_('ComptagesCibles').forEach(function (c) { if (Number(c.loc) === ss3_().id && c.statut !== 'attente' && c.date && moisDe_(c.date) === mois) { var x = {}; x[c.pid] = { u: 1 }; voir(x, c.date); } });
  return r;
}
function ss3Suivi_() { var r = {}, mois = moisCourant_(), mode = modeInv_(ss3_()); lire_('Ss3Suivi').forEach(function (x) { if (x.mois === mois && x.mode === mode) r[x.pid] = x; }); return r; }
function ss3Noter_(pids, zone, statut, par) {
  var mois = moisCourant_(), mode = modeInv_(ss3_()), d = new Date().toISOString();
  feuille_('Ss3Suivi');
  majLot_('Ss3Suivi', 'cle', pids.map(function (p) { return { cle: mois + ':' + mode + ':' + p, mois: mois, mode: mode, pid: p, zone: typeof zone === 'function' ? zone(p) : zone, statut: statut, par: par, date: d }; }));
}
/** Produits en stock que personne n'a comptés ce mois : introuvables de leur zone (cherche), ou sans zone (nouveau). */
function ss3Reste_(stock) {
  var memo = ss3Memo_(), cpt = ss3Comptes_(), sv = ss3Suivi_(), r = [];
  Object.keys(stock).forEach(function (p) {
    if (!(stock[p].q > 0)) return;
    var s = sv[p], c = cpt[p];
    if (s) { if (s.statut !== 'introuvable' && !(c && c > s.date)) r.push({ pid: Number(p), zone: s.zone }); }
    else if (!c && !memo[p]) r.push({ pid: Number(p), zone: '', nouveau: true });
  });
  return r;
}
function ss3FiniLe_() { return reglage_('ss3_fini', '') === moisCourant_() + ':' + modeInv_(ss3_()); }
/** Écran « Choisis ta zone » : zones, compteur, produits sans zone. Aucune quantité. */
function ss3Etat_(m) {
  var zs = ss3Zones_(m), ok = zs.filter(function (z) { return z.statut === 'comptee'; }).length, appris = ss3Appris_(ss3Memo_()), toutes = ok === zs.length, r = [];
  var e = { zones: zs, faites: ok, total: zs.length, toutes: toutes, fini: ss3FiniLe_(), limite: INVENTAIRE_LIMITE, essai: modeInv_(ss3_()) === 'essai', reste: [],
    cible: { essai: ccEssai_(), lieu: { id: ss3_().id, nom: 'SS3 Central', dans: 'le SS3 Central' } } };   // « Je l'ai trouvé » à la fin : comptage ciblé du produit
  if (e.fini || !(appris || toutes)) return e;
  try { r = ss3Reste_(lacStock_(ss3_().id)).filter(function (x) { return toutes || x.nouveau; }); } catch (x) { e.reste = null; return e; }
  // Date d'arrivée des nouveaux produits : aide à les trouver. Pas au premier inventaire (tout serait nouveau).
  var neufs = appris ? r.filter(function (x) { return x.nouveau; }).slice(0, 100).map(function (x) { return x.pid; }) : [], le = {};
  if (neufs.length) try {
    odoo_('stock.move.line', 'formatted_read_group', [[['state', '=', 'done'], ['location_dest_id', '=', ss3_().id], ['product_id', 'in', neufs]]], { groupby: ['product_id'], aggregates: ['date:min'] })
      .forEach(function (x) { le[m2o_(x.product_id)] = String(x['date:min'] || '').slice(0, 10); });
  } catch (x) { /* sans date */ }
  e.reste = r.map(function (x) { if (le[x.pid]) x.le = le[x.pid]; return x; });
  return e;
}

/** Nombre de lignes de bons de livraison par produit sur 3 mois, gardé 6 h : ce qui sort souvent est compté d'abord. */
function ss3Sorties_() {
  var c = CacheService.getScriptCache(), r = null;
  try { r = JSON.parse(c.get('ss3_sorties') || 'null'); } catch (e) { r = null; }
  if (r) return r;
  r = {};
  try {
    odoo_('stock.move.line', 'formatted_read_group', [[['state', '=', 'done'], ['location_id', '=', ss3_().id], ['location_dest_id.usage', '=', 'customer'],
      ['date', '>=', plusJours_(hNow_().toISOString(), -30 * SS3_SOUVENT_MOIS).slice(0, 10) + ' 00:00:00'], ['product_id', '!=', false]]], { groupby: ['product_id'], aggregates: ['__count'] })
      .forEach(function (x) { r[m2o_(x.product_id)] = Number(x.__count || 0); });
    c.put('ss3_sorties', JSON.stringify(r), 21600);
  } catch (e) { /* ordre par référence */ }
  return r;
}
/** Stock du SS3 gardé 10 min : sert seulement à l'alerte « cartons ou pièces », jamais envoyé au téléphone. */
function ss3StockGarde_() {
  var c = CacheService.getScriptCache(), r = null;
  try { r = JSON.parse(c.get('ss3_stock') || 'null'); } catch (e) { r = null; }
  if (r) return r;
  var s = lacStock_(ss3_().id); r = {};
  Object.keys(s).forEach(function (p) { if (s[p].q > 0) r[p] = s[p].q; });
  try { c.put('ss3_stock', JSON.stringify(r), 600); } catch (e) { /* relu la prochaine fois */ }
  return r;
}

/** Vue d'une zone pour le téléphone. « derniers » : produits de la zone encore en stock, ce qui sort souvent d'abord. */
function ss3Vue_(inv, part) {
  var memo = ss3Memo_(), st = ss3StockGarde_(), so = ss3Sorties_(), der = Object.keys(memo).filter(function (p) { return memo[p] === part.zone && st[p] > 0; }).map(Number)
    .sort(function (a, b) { return (so[b] || 0) - (so[a] || 0) || a - b; });
  return { derniers: der, comptage: { id: part.id, zone: part.zone, nom: 'SS3 · zone ' + part.zone, mode: inv.mode, statut: 'en_cours', comptes: ss3Vers_(lacJson_(part.comptes, {})), aRecompter: [], recomptes: {},
    memo: memo, appris: ss3Appris_(memo), finies: ss3Invs_().filter(function (i) { return i.statut === 'termine'; }).map(ss3Zone_), souvent: der.filter(function (p) { return so[p] >= SS3_SOUVENT_MIN; }) } };
}
function ss3VueSecond_(inv, part) {
  var l = ss3Liste_(inv);
  return { derniers: [], comptage: { id: inv.id, zone: part.zone, nom: 'SS3 · zone ' + part.zone, mode: inv.mode, statut: 'a_recompter', premier: prenom_(ss3Premiers_(part)[0]), comptes: {}, aRecompter: l.tous, recomptes: ss3Vers_(lacJson_(inv.comptes2, {})) } };
}
/** Prend une zone : premier comptage, reprise après une pause, ou second comptage par une autre personne. */
function ss3Ouvrir_(m, q) {
  var z = ss3_(), zone = String(q.zone || ''), v, inv, part, now = new Date().toISOString();
  if (zonesDe_(z).indexOf(zone) < 0) throw new Error('Choisis une zone du SS3');
  v = verrou_();
  try {
    inv = ss3Invs_().filter(function (i) { return i.statut === 'en_cours' && ss3Zone_(i) === zone; }).pop(); part = inv && partsDe_(inv.id)[0];
    if (!part) {
      if (!inv) {
        inv = { id: 'INV-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '-SS3-' + zone.replace(/\W/g, ''), emplacement_id: z.id, emplacement: z.code, magasinier_id: m.id, nom: m.nom, mode: modeInv_(z), statut: 'en_cours', debut: now, maj: now,
          attendu: 0, palettes: 0, points: '', comptes: '{}', comptes2: '{}', type: 'zone', zones: JSON.stringify([zone]), unite: z.unite };
        ajouter_('Inventaires', inv);
      }
      part = { id: inv.id + '-Z', inventaire_id: inv.id, zone: zone, magasinier_id: m.id, nom: m.nom, statut: 'en_cours', debut: now, maj: now, fin: '', comptes: '{}' };
      ajouter_('Parts', part);
    } else if (part.statut === 'terminee') {
      if (ss3Liste_(inv).tous.length && ss3Premiers_(part).indexOf(m.nom) >= 0) throw new Error('Tu as fait le premier comptage de la zone ' + zone + '. Une autre personne doit faire le deuxième.');
      if (inv.second && String(inv.second_id) !== String(m.id) && !enPause_(inv)) throw new Error('Zone ' + zone + ' : ' + prenom_(inv.second) + ' fait le deuxième comptage');
      majLigne_('Inventaires', 'id', inv.id, { second_id: m.id, second: m.nom, maj: now });
      return ss3VueSecond_(inv, part);
    } else if (String(part.magasinier_id) !== String(m.id)) {
      if (!enPause_(part)) throw new Error('Zone ' + zone + ' : ' + prenom_(ss3Premiers_(part).pop()) + ' la compte. Prends une zone libre.');
      if (!q.reprendre) throw new Error('REPRISE');
      majLigne_('Parts', 'id', part.id, { magasinier_id: m.id, nom: ss3Premiers_(part).indexOf(m.nom) >= 0 ? part.nom : part.nom + ' → ' + m.nom, maj: now });
      part = trouver_('Parts', 'id', part.id);
    }
  } finally { v.releaseLock(); }
  return ss3Vue_(inv, part);
}
/** Réponses « A-t-il changé de place ? ». Oui : nouvelle zone. Non, zone d'origine déjà comptée : à chercher à la fin. */
function ss3Placer_(m, zone, places) {
  var l = (places || []).slice(0, 300).filter(function (x) { return Number(x.pid) > 0; }), loc = ss3_().id, now = new Date().toISOString(), ici = {}, remis = {};
  l.forEach(function (x) { var p = Number(x.pid); delete ici[p]; delete remis[p]; (x.remis ? remis : ici)[p] = true; });
  feuille_('ZonesArticles');
  majLot_('ZonesArticles', 'cle', Object.keys(ici).map(function (p) { return { cle: loc + ':' + p, emplacement_id: loc, pid: p, zone: zone, date: now }; }));
  remis = Object.keys(remis); if (!remis.length) return;
  var memo = ss3Memo_(), finies = ss3Invs_().filter(function (i) { return i.statut === 'termine'; }).map(ss3Zone_);
  ss3Noter_(remis.filter(function (p) { return finies.indexOf(memo[p]) >= 0; }), function (p) { return memo[p]; }, 'cherche', m.nom);
}

function ss3Part_(m, id) {
  var p = trouver_('Parts', 'id', String(id || '')), inv = p && trouver_('Inventaires', 'id', p.inventaire_id);
  if (!p || !inv || inv.statut === 'annule') throw new Error('REPRISE:Ce comptage n\'existe plus.');
  if (p.statut !== 'terminee' && String(p.magasinier_id) !== String(m.id)) throw new Error('REPRISE:' + prenom_(String(p.nom).split(' → ').pop()) + ' a repris cette zone.');
  return p;
}
function ss3Signaux_(m, zone, signaux, notes) {
  var l = (signaux || []).slice(0, 50).map(function (s) { return { type: 'code', code: String(s.code || '').trim().slice(0, 80), pid: parseInt(s.pid, 10), ref: s.ref, texte: '' }; }).filter(function (s) { return s.code && s.pid > 0; });
  Object.keys(notes || {}).forEach(function (p) { if (notes[p].nt) l.push({ type: 'note', code: '', pid: Number(p), ref: '', texte: notes[p].nt }); });
  if (!l.length) return;
  var deja = {}, cle = function (s) { return [s.type, s.code, s.pid, s.texte].join('|'); };
  lire_('Ss3Signaux').forEach(function (s) { deja[cle(s)] = true; });
  l = l.filter(function (s) { var k = cle(s), d = deja[k]; deja[k] = true; return !d; });
  var sansRef = l.filter(function (s) { return !s.ref; }).map(function (s) { return s.pid; }), arts = sansRef.length ? lacArticles_(sansRef) : {};
  l.forEach(function (s) {
    ajouter_('Ss3Signaux', { id: Utilities.getUuid(), date: new Date().toISOString(), type: s.type, code: s.code, pid: s.pid, ref: String(s.ref || (arts[s.pid] || {}).ref || s.pid).slice(0, 120), texte: s.texte, zone: zone, par: m.nom });
  });
}

/** Enregistrement régulier : une zone en cours, ou son second comptage. */
function ss3Sauver_(m, q) {
  if (q.recomptes) return { recomptes: ss3Vers_(ss3Fusion_(m, q)) };
  var p = ss3Part_(m, q.id);
  if (p.statut === 'terminee') return { statut: 'termine' };
  // Zone ouverte par erreur puis quittée sans rien compter : elle redevient libre.
  if (q.abandon && !Object.keys(lacJson_(p.comptes, {})).length) {
    ss3Placer_(m, p.zone, q.places);
    supprimerLigne_('Parts', 'id', p.id);
    if (!partsDe_(p.inventaire_id).length) majLigne_('Inventaires', 'id', p.inventaire_id, { statut: 'annule', fin: new Date().toISOString() });
    return { statut: 'annule' };
  }
  var now = new Date().toISOString(), ch = { maj: now }, c = q.comptes ? ss3De_(q.comptes, false, lacJson_(p.comptes, {})) : null, trop = [];
  if (c) ch.comptes = lacTexte_(c);
  ss3Signaux_(m, p.zone, q.signaux);
  ss3Placer_(m, p.zone, q.places);
  majLigne_('Parts', 'id', p.id, ch);
  majLigne_('Inventaires', 'id', p.inventaire_id, { maj: now });
  // Beaucoup plus que le stock d'Odoo : le téléphone demande « cartons ou pièces ? », sans chiffre. Odoo en panne : pas d'alerte.
  try { var st = c && Object.keys(c).length ? ss3StockGarde_() : {}; trop = Object.keys(c || {}).filter(function (k) { return st[k] > 0 && c[k].u >= st[k] * SS3_TROP; }).map(Number); } catch (e) { trop = []; }
  var memo = ss3Memo_();
  return { statut: 'en_cours', trop: trop, ici: Object.keys(memo).filter(function (k) { return memo[k] === p.zone; }).map(Number) };
}

/** Second comptage : le comptage le plus récent de chaque article est gardé. Une seule personne, et pas celle du premier. */
function ss3Fusion_(m, q) {
  var v = verrou_();
  try {
    var inv = trouver_('Inventaires', 'id', String(q.id || ''));
    if (!inv || inv.statut === 'annule' || (inv.statut === 'en_cours' && !inv.a_recompter)) throw new Error('REPRISE:Ce second comptage n\'est plus ouvert.');
    if (inv.statut === 'en_cours' && String(inv.second_id) !== String(m.id)) throw new Error('REPRISE:' + prenom_(inv.second || 'Quelqu\'un') + ' fait ce second comptage.');
    var tous = lacJson_(inv.comptes2, {}), neuf = ss3De_(q.recomptes, true), l = ss3Liste_(inv), change = false;
    if (inv.statut !== 'en_cours') return tous;
    Object.keys(neuf).forEach(function (p) { if (l.tous.indexOf(Number(p)) >= 0 && (!tous[p] || neuf[p].t > Number(tous[p].t || 0))) { tous[p] = neuf[p]; change = true; } });
    if (change) majLigne_('Inventaires', 'id', inv.id, { comptes2: lacTexte_(tous), maj: new Date().toISOString() });
    return tous;
  } finally { v.releaseLock(); }
}
function ss3Liste_(inv) { var x = lacJson_(inv.a_recompter, { e: [], m: [] }); return { ecarts: x.e, manquants: x.m, tous: x.e.concat(x.m) }; }

/** Premier comptage fini. Des écarts : à recompter par une autre personne. Aucun : la zone part tout de suite. */
function ss3Finir_(m, q) {
  var p = ss3Part_(m, q.id), inv = inventaireDe_(p.inventaire_id);
  if (p.statut !== 'terminee') {
    var comptes = ss3De_(q.comptes || {}, false, lacJson_(p.comptes, {}));
    Object.keys(comptes).forEach(function (k) { if (!(comptes[k].u > 0)) delete comptes[k]; });
    majLigne_('Parts', 'id', p.id, { comptes: lacTexte_(comptes), maj: new Date().toISOString() });
    ss3Signaux_(m, p.zone, q.signaux, comptes);
    ss3Placer_(m, p.zone, q.places);
    // Odoo en panne : la zone reste ouverte, rien n'est perdu.
    var r = calculRecap_(inv), x = r.ecarts.concat(r.hors).map(function (l) { return l.pid; }), now = new Date().toISOString();
    majLigne_('Inventaires', 'id', inv.id, { a_recompter: JSON.stringify({ e: x, m: [] }), comptes2: '{}', second: '', second_id: '', maj: now });
    majLigne_('Parts', 'id', p.id, { statut: 'terminee', fin: now, maj: now });
    inv = inventaireDe_(inv.id);
  }
  var n = ss3Liste_(inv).tous.length;
  if (inv.statut === 'en_cours' && n) return { fini: true, zone: p.zone, recompter: n, n: Object.keys(lacJson_(trouver_('Parts', 'id', p.id).comptes, {})).length, etat: ss3Etat_(m) };
  return ss3Clore_(m, inv, p.zone);
}

/** La zone part : colonne « Compté » d'Odoo en réel, PDF, mail. Dernière zone et rien à chercher : le SS3 est fini aussi. */
function ss3Clore_(m, inv, zone) {
  var t = null;
  if (inv.statut !== 'termine') {
    var v = verrou_();
    try {
      inv = inventaireDe_(inv.id);
      if (inv.statut === 'en_cours') {
        if (inv.envoi && Date.now() - Number(inv.envoi) < 360000) throw new Error('Envoi déjà en cours : attends quelques minutes');
        majLigne_('Inventaires', 'id', inv.id, { envoi: String(Date.now()) });
      }
    } finally { v.releaseLock(); }
    try { t = terminer_(m, { inventaire_id: inv.id, ss3: true }); }
    catch (e) { majLigne_('Inventaires', 'id', inv.id, { envoi: '' }); throw e; }
  }
  inv = inventaireDe_(inv.id);
  var e = ss3Etat_(m);
  if (e.toutes && !e.fini && e.reste && !e.reste.length) { ss3Fin_(); e.fini = true; }
  return { fini: true, zone: zone, n: Number(inv.palettes || 0), odoo: inv.odoo, sansCode: t ? t.sansCode || 0 : 0, etat: e };
}

/** Tout est recompté par la deuxième personne : la zone part. */
function ss3Envoyer_(m, q) {
  var tous = ss3Fusion_(m, { id: q.id, recomptes: q.recomptes || {} }), inv = inventaireDe_(q.id);
  if (inv.statut !== 'termine') {
    var reste = ss3Liste_(inv).tous.filter(function (p) { return !tous[p]; }).length;
    if (reste) throw new Error('Encore ' + reste + ' article' + (reste > 1 ? 's' : '') + ' à recompter');
  }
  return ss3Clore_(m, inv, ss3Zone_(inv));
}

/* ---------- Fin du SS3 : aucun produit oublié ---------- */
/** Produit trouvé (il reçoit sa zone, puis il est compté par un comptage ciblé) ou introuvable pour de bon. */
function ss3Produit_(m, q) {
  var pid = parseInt(q.pid, 10), zone = String(q.zone || '');
  if (!(pid > 0)) throw new Error('Choisis un produit');
  if (q.introuvable) { var s = ss3Suivi_()[pid]; ss3Noter_([pid], s ? s.zone : '', 'introuvable', m.nom); return ss3Etat_(m); }
  if (zonesDe_(ss3_()).indexOf(zone) < 0) throw new Error('Choisis la zone');
  ss3Placer_(m, zone, [{ pid: pid }]);
  return { fait: true };
}
function ss3Terminer_(m) {
  var e = ss3Etat_(m);
  if (e.fini) return e;
  if (!e.toutes) throw new Error('Toutes les zones ne sont pas encore comptées');
  if (!e.reste) throw new Error('Odoo ne répond pas : réessaie dans un moment');
  if (e.reste.length) throw new Error('Encore ' + e.reste.length + ' produit' + (e.reste.length > 1 ? 's' : '') + ' à chercher');
  ss3Fin_(); return ss3Etat_(m);
}
/** Les introuvables deviennent de vrais manquants dans le récap de leur zone (scores, mail du mois), et le bureau reçoit la liste. Rien n'est écrit dans Odoo. */
function ss3Fin_() {
  var v = verrou_();
  try { if (ss3FiniLe_()) return; setReglage_('ss3_fini', moisCourant_() + ':' + modeInv_(ss3_())); } finally { v.releaseLock(); }
  var invs = ss3Invs_().filter(function (i) { return i.statut === 'termine'; }), sv = ss3Suivi_(), cpt = ss3Comptes_(), par = {}, l = [], s = {}, a = {};
  var pids = Object.keys(sv).filter(function (p) { return sv[p].statut === 'introuvable' && !(cpt[p] > sv[p].date); });
  if (pids.length) try { s = lacStock_(ss3_().id); a = lacArticles_(pids.map(Number)); } catch (e) { /* références absentes : le numéro suffit */ }
  pids.forEach(function (p) {
    var q = (s[p] || {}).q || 0, x = a[p] || {}, o = { pid: Number(p), ref: x.ref || p, nom: x.nom || '', odooU: q, compteU: 0, odooPal: null, comptePal: null, zone: sv[p].zone };
    var i = invs.filter(function (k) { return ss3Zone_(k) === sv[p].zone; }).pop() || invs[invs.length - 1];
    if (i) (par[i.id] = par[i.id] || []).push(o);
    l.push(o);
  });
  Object.keys(par).forEach(function (id) {
    var r = lacJson_(inventaireDe_(id).recap, null); if (!r) return;
    r.manquants = (r.manquants || []).concat(par[id]); if (r.nb) r.nb.manquants = r.manquants.length;
    var t = JSON.stringify(r); if (t.length <= LAC_CELLULE_MAX) majLigne_('Inventaires', 'id', id, { recap: t });
  });
  try {
    var noms = invs.map(ss3Zone_).filter(function (z, i, t) { return t.indexOf(z) === i; });
    ss3Envoi_(modeInv_(ss3_()) === 'essai', 'SS3 terminé : ' + noms.length + ' zones comptées, ' + (l.length ? l.length + ' produit' + (l.length > 1 ? 's introuvables' : ' introuvable') : 'aucun produit introuvable'),
      '<p>Toutes les zones du SS3 sont comptées pour ' + esc_(moisFr_(moisCourant_())) + '.</p>' + (l.length ? '<p><b>Ces produits sont dans Odoo, mais personne ne les a trouvés.</b> Rien n\'a été rempli pour eux : à vérifier avant de corriger.</p>' +
        lacTableau_(['Article', 'Zone', 'Odoo'], l.map(function (x) { return [esc_(x.ref) + '<br><small>' + esc_(x.nom) + '</small>', esc_(x.zone || 'sans zone'), nb_(x.odooU) + ' unités']; })) : '<p>Tous les produits ont été trouvés.</p>'));
  } catch (e) { Logger.log('SS3 terminé, mail non envoyé : ' + e.message); }
}

/* ---------- Mail ---------- */
/** Ces mails montrent le stock : le bureau et la boîte de la direction (réglage « lac_mail_perso »), jamais l'adresse commune du dépôt. */
function ss3Envoi_(essai, sujet, corps, pdf) {
  var perso = reglage_('lac_mail_perso', ''), x = { to: LAC_DESTINATAIRES + (perso ? ',' + perso : ''), name: 'EJEM Inventaire', subject: (essai ? '[ESSAI] ' : '') + sujet,
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:720px">' + corps + alerteCle_() + '</div>' };
  if (pdf) x.attachments = [pdf];
  MailApp.sendEmail(x);
}
/** « 13 cartons », « 13 cartons + 30 », ou des unités si le carton n'est pas connu. */
function ss3Qte_(u, upp) {
  if (u === null || u === undefined) return '–';
  var s = u < 0 ? '−' : '', a = Math.abs(u), c = upp > 1 ? Math.floor(a / upp + 1e-9) : 0, r = Math.round((a - c * (upp || 0)) * 1000) / 1000;
  return s + (c ? c + ' carton' + (c > 1 ? 's' : '') + (r ? ' + ' + nb_(r) : '') : nb_(a) + ' unité' + (a >= 2 ? 's' : ''));
}
function ss3Mail_(inv, r, pdf) {
  var part = partsDe_(inv.id)[0] || {}, c1 = lacJson_(part.comptes, {}), c2 = lacJson_(inv.comptes2, {}), zone = ss3Zone_(inv), essai = inv.mode !== 'reel', ec = r.ecarts.concat(r.hors), h = function (d) { return Utilities.formatDate(new Date(d), TZ, 'HH:mm').replace(':', 'h'); };
  var s = function (n) { return n > 1 ? 's' : ''; }, bloc = function (n, t, d) { return '<td style="background:#f2f3f5;border-radius:8px;padding:10px;text-align:center;width:33%"><b style="display:block;font-size:26px;color:#714B67">' + n + '</b>' + t + '<br><b>' + d + '</b></td>'; };
  var art = function (x) { return '<b>' + esc_(x.ref) + '</b><br><small>' + esc_(x.nom) + '</small>'; }, upp = function (x) { return (r.produits[x.pid] || {}).upp || 0; }, u = function (c, p) { return c[p] ? Number(c[p].u) : null; };
  var etat = essai ? '<p><b>Mode ESSAI</b> : rien n\'a été envoyé dans Odoo.</p>' :
    inv.odoo === 'envoye' ? '<p>Les quantités sont dans Odoo : Inventaire > Opérations > Ajustements > Inventaire physique. Contrôle après envoi : conforme.</p>' :
    inv.odoo === 'anomalie' ? '<p><b style="color:#c0392b">Le contrôle après envoi a trouvé ' + (r.controle || []).length + ' différence(s) : ne pas « Appliquer » ces articles avant vérification.</b></p><ul>' + (r.controle || []).map(function (a) { return '<li>' + esc_(a) + '</li>'; }).join('') + '</ul>' :
    '<p><b style="color:#c0392b">L\'envoi dans Odoo a échoué</b> (' + esc_(inv.erreur) + '). Rien à appliquer.</p>';
  ss3Envoi_(essai, (inv.odoo === 'anomalie' || inv.odoo === 'erreur' ? 'ANOMALIE – ' : '') + 'SS3, zone ' + zone + ' terminée : ' + r.conformes + ' article' + s(r.conformes) + ' à appliquer, ' + ec.length + ' avec écart',
    '<p><b>Comptée par</b> ' + esc_(ss3Premiers_(part).join(' puis ')) + ', de ' + h(part.debut) + ' à ' + h(part.fin || inv.fin) + '.' + (inv.second ? ' <b>Recomptée par</b> ' + esc_(inv.second) + '.' : '') + '</p>' + etat +
    '<table style="border-collapse:separate;border-spacing:8px;width:100%"><tr>' + bloc(r.conformes, 'sans écart', '« Appliquer » dans Odoo') + bloc(ec.length, 'avec écart', 'à vérifier par la direction') + bloc(r.mouvements.length, 'sortis ou entrés pendant le comptage', 'déjà pris en compte') + '</tr></table>' +
    '<p>Si Odoo signale un conflit au moment d\'appliquer, l\'article a bougé depuis ce mail : choisir <b>« Garder la différence »</b>.</p>' +
    (ec.length ? '<h3 style="color:#714B67">Les écarts</h3>' + lacTableau_(['Article', 'Odoo', '1er comptage', '2e comptage', 'Écart'], ec.map(function (x) { var k = upp(x); return [art(x) + (x.rangeA ? '<br><small>rangé dans Odoo à ' + esc_(x.rangeA) + '</small>' : ''), ss3Qte_(x.odooU, k), ss3Qte_(u(c1, x.pid), k), ss3Qte_(u(c2, x.pid), k), (x.compteU > x.odooU ? '+' : '') + ss3Qte_(Math.round((x.compteU - x.odooU) * 1000) / 1000, k)]; })) : '') +
    (r.introuvables.length ? '<p style="background:#fbefe0;border-radius:8px;padding:10px;color:#8a4a08"><b>' + r.introuvables.length + ' produit' + s(r.introuvables.length) + ' introuvable' + s(r.introuvables.length) + ' : ' + r.introuvables.map(function (x) { return esc_(x.ref); }).join(', ') + '.</b> Ne rien appliquer pour ' + (r.introuvables.length > 1 ? 'eux' : 'lui') + '. On ' + (r.introuvables.length > 1 ? 'les' : 'le') + ' cherche encore dans les autres zones.</p>' : '') +
    (r.sansCode.length ? '<h3 style="color:#714B67">' + r.sansCode.length + ' article' + s(r.sansCode.length) + ' sans code-barres, pour Asma</h3>' + lacTableau_(['Article', 'Carton'], r.sansCode.map(function (x) { return [art(x), upp(x) ? nb_(upp(x)) + ' unités' : '–']; })) : '') +
    (pdf ? '<p>Le détail est dans le PDF joint.</p>' : ''), pdf);
}

/** Comptages du SS3 corrigés des ventes et arrivées faites après le comptage de chaque article : même règle qu'au Lac. */
function ss3Ajuster_(comptes, mv, attendus) {
  var st = {}; attendus.forEach(function (a) { st[a.pid] = a.qte; });
  Object.keys(comptes).forEach(function (p) { var c = comptes[p]; if (c.u > 0 && mv[p]) { c = Object.assign({}, c); c.u = lacTotal_([{ q: c.u, t: c.t }], mv[p], st[p] || 0); comptes[p] = c; } });
}
/** Premier comptage d'une zone, avec l'heure de chaque article ; le second le remplace. */
function ss3Tous_(inv) { var r = {}; partsDe_(inv.id).forEach(function (p) { var c = lacJson_(p.comptes, {}); Object.keys(c).forEach(function (k) { r[k] = c[k]; }); }); return fusion2e_(r, lacJson_(inv.comptes2, {})); }
/** Récap du SS3 : totaux en articles, « cartons » seulement si l'article a un seul conditionnement carton, introuvables à part (pas encore des manquants). */
function ss3Recap_(r, attendus, comptes, avecCode) {
  var ca = function (u, pid) { var p = r.produits[pid] || {}; return palettes_(u, p.upp); }, memo = ss3Memo_(), zones = r.parZone.map(function (x) { return x.zone; });
  [r.ecarts, r.manquants, r.hors, r.mouvements].forEach(function (l) { l.forEach(function (x) { x.odooPal = ca(x.odooU, x.pid); x.comptePal = ca(x.compteU, x.pid); }); });
  r.introuvables = r.manquants.filter(function (x) { return x.odooU > 0 && (!memo[x.pid] || zones.indexOf(memo[x.pid]) >= 0); });
  r.manquants = []; r.corriges = [];
  r.points = r.ecarts.length + r.hors.length + r.introuvables.length;
  var vus = Object.keys(comptes).filter(function (k) { return Number(comptes[k].u) > 0; });
  r.palettes = vus.length;
  r.attendu = attendus.length;
  r.sansCode = vus.filter(function (k) { return !avecCode[k]; }).map(function (k) { var p = r.produits[k] || {}; return { pid: Number(k), ref: p.ref || k, nom: p.nom || '' }; }).sort(function (a, b) { return String(a.ref).localeCompare(String(b.ref)); });
  return r;
}

/** Notes tapées sur les articles, pour le PDF. */
function ss3Notes_(inv, r) {
  var l = [];
  partsDe_(inv.id).forEach(function (p) { var c = lacJson_(p.comptes, {}); Object.keys(c).forEach(function (k) { if (c[k].nt) { var a = r.produits[k] || {}; l.push({ ref: a.ref || k, nom: a.nom || '', zone: p.zone, note: c[k].nt }); } }); });
  return l;
}

/** Une cellule Google Sheet accepte 50 000 caractères : noms retirés, puis listes coupées (le PDF reste complet, « nb » garde les vrais nombres). */
function recapTexte_(r) {
  var x = { conformes: r.conformes, parZone: r.parZone, unite: r.unite }, l = ['ecarts', 'manquants', 'hors', 'mouvements'], nb = {};
  l.forEach(function (k) { x[k] = r[k]; nb[k] = r[k].length; });
  var t = JSON.stringify(x);
  if (t.length <= LAC_CELLULE_MAX) return t;
  x.nb = nb; x.coupe = true;
  l.forEach(function (k) { x[k] = r[k].map(function (a) { var o = {}; Object.keys(a).forEach(function (c) { if (c !== 'nom') o[c] = a[c]; }); return o; }); });
  for (var max = 400; max > 0 && (t = JSON.stringify(x)).length > LAC_CELLULE_MAX; max -= 50) l.forEach(function (k) { x[k] = x[k].slice(0, max); });
  return t;
}

/* ===================== Administration (onglet « SS3 ») ===================== */

/** Fiches à corriger dans Odoo, pour les articles en stock au SS3. Relu à chaque ouverture : une fiche corrigée disparaît de la liste. */
function ss3Fiches_() {
  var stock = {}, conds = conditionnements_(), par = {}, r = [], sans = 0;
  odoo_('stock.quant', 'search_read', [[['location_id', 'in', [ss3_().id]], ['quantity', '!=', 0]]], { fields: ['product_id'] }).forEach(function (x) { stock[m2o_(x.product_id)] = true; });
  var pids = Object.keys(stock).map(Number), cartons = cartonsDe_(conds);
  Object.keys(conds).forEach(function (k) { var x = conds[k]; if (stock[x.p]) (par[x.p] = par[x.p] || []).push(x); });
  (pids.length ? odoo_('product.product', 'read', [pids], { fields: ['default_code', 'name', 'x_studio_pcb'], context: { active_test: false } }) : []).forEach(function (p) {
    var c = cartons[p.id] || [], pcb = Number(p.x_studio_pcb || 0), dire = function (t) { r.push({ pid: p.id, ref: p.default_code || String(p.id), nom: p.name || '', texte: t }); };
    if (!c.length) sans++;
    if (c.length && pcb > 0 && c.indexOf(pcb) < 0) dire('PCB ' + nb_(pcb) + ' sur la fiche, mais carton de ' + c.map(nb_).join(' ou ') + ' dans les conditionnements. L\'appli compte avec le conditionnement.');
    if (c.length > 1) dire('Plusieurs cartons différents : ' + c.map(nb_).join(', ') + '. Le magasinier choisit si le carton n\'est pas scanné.');
    (par[p.id] || []).forEach(function (x) {
      var n = /^\s*(?:carton|sac|sachet|fardeau|paquet)s?\D{0,4}(\d[\d\s\u00a0\u202f]*)/i.exec(x.n), v = n ? Number(n[1].replace(/\D/g, '')) : 0;
      if (v && v !== x.u) dire('Conditionnement « ' + x.n + ' » enregistré à ' + nb_(x.u) + ' unité(s) dans Odoo' + (x.u > 1 ? '. L\'appli compte ' + nb_(x.u) + '.' : '. Ce code n\'ajoute rien, l\'unité est à corriger.'));
      else if (x.g === 'autre') dire('Conditionnement « ' + x.n + ' » : ni carton, ni sac, ni palette. Ce code n\'ajoute rien.');
    });
  });
  return { liste: r.sort(function (a, b) { return String(a.ref).localeCompare(String(b.ref)); }), total: pids.length, sansCarton: sans };
}
function adminSs3(cle) {
  admin_(cle);
  var f = null, att = null;
  try { f = ss3Fiches_(); att = odoo_('stock.quant', 'search_read', [[['location_id', 'in', [ss3_().id]], ['inventory_quantity_set', '=', true]]], { fields: ['product_id'] }).length; } catch (e) { /* Odoo n'a pas répondu */ }
  return { mode: reglage_('ss3_mode', 'essai') === 'reel' ? 'reel' : 'essai', depot: essai_() ? 'essai' : 'reel', attente: att, fiches: f,
    signaux: lire_('Ss3Signaux').filter(function (s) { return s.vu !== 'oui'; }).reverse().map(function (s) { return { id: s.id, date: s.date, ref: s.ref, texte: s.type === 'code' ? 'Code inconnu : ' + s.code : 'Note : ' + s.texte, zone: s.zone, par: s.par }; }) };
}
function adminSs3Action(cle, quoi, x) {
  admin_(cle);
  if (quoi === 'vu') majLigne_('Ss3Signaux', 'id', x, { vu: 'oui' });
  else if (quoi === 'mode' && (x === 'essai' || x === 'reel')) setReglage_('ss3_mode', x);
  else throw new Error('Action inconnue');
  return adminSs3(cle);
}

/* ===== Personnel.gs ===== */
/**
 * EJEM Stock – arrivées et départs de l'équipe (v6.0). Lecture seule dans Odoo (fiches employé).
 * Départ : une fiche employé archivée dans Odoo coupe l'accès toute seule (chaque matin, et à chaque « Comparer avec Odoo »).
 * Arrivée : une personne présente dans Odoo et absente de l'appli est proposée ; l'administrateur choisit l'équipe et clique « Ajouter ».
 * Code : le numéro d'identification de la fiche Odoo. Corrigé dans Odoo, il est repris ici ; un code personnalisé n'est jamais remplacé.
 */

/** Équipe proposée selon le département Odoo : Logistique & Magasinage, Marketing & Design, VENTE. */
var PERSONNEL_EQUIPES = { 5: 'depot', 7: 'lac', 8: 'lac' };
var PERSONNEL_CAS = { 12: 'depot' };   // employé Odoo dont l'équipe n'est pas celle de son département (choix de Fares, 22/12/2026)

/** Toutes les fiches employé, archivées comprises. rh = false : le compte ne voit pas les numéros d'identification. */
function personnelOdoo_() {
  var dom = [[['active', 'in', [true, false]]]], ch = ['name', 'active', 'department_id', 'user_id'], l, rh = true;
  try { l = odoo_('hr.employee', 'search_read', dom, { fields: ch.concat(['identification_id']) }); }
  catch (e) { rh = false; l = odoo_('hr.employee.public', 'search_read', dom, { fields: ch }); }
  return l.map(function (e) {
    var d = m2o_(e.department_id);
    return { id: e.id, nom: titre_(e.name), actif: e.active !== false, dep: Array.isArray(e.department_id) ? e.department_id[1] : '', equipe: PERSONNEL_CAS[e.id] || PERSONNEL_EQUIPES[d] || '',
      code: String(e.identification_id || '').replace(/\D/g, ''), user: m2o_(e.user_id) || '', rh: rh };
  });
}
function codeOdoo_(e) { var sel = Utilities.getUuid(); return e.code ? { sel: sel, pin_hash: hash_(sel, e.code), pin_source: 'CIN' } : null; }

/** Compare l'appli avec Odoo : coupe les départs, reprend les codes corrigés, renvoie les personnes à ajouter. */
function comparerPersonnel_() {
  var emp = personnelOdoo_(), par = {}, r = { partis: [], codes: [], ajouter: [] };
  emp.forEach(function (e) { par[e.id] = e; });
  // Fiche créée à la main : reliée à l'employé Odoo de même nom, pour suivre son départ et montrer sa photo.
  lire_('Magasiniers').forEach(function (m) {
    if (m.employe_id) return;
    var l = emp.filter(function (e) { return norm_(e.nom) === norm_(m.nom); });
    if (l.length === 1) majLigne_('Magasiniers', 'id', m.id, { employe_id: l[0].id });
  });
  var la = {};
  lire_('Magasiniers').forEach(function (m) {
    var e = par[m.employe_id]; if (!e) return;
    if (m.actif !== 'non') la[e.id] = true;
    if (!e.actif) {
      if (m.actif === 'non') return;
      majLigne_('Magasiniers', 'id', m.id, { actif: 'non', parti: new Date().toISOString() });
      deconnecter_(m.id); r.partis.push(m.nom); return;
    }
    if (m.actif === 'non') { if (!m.parti) la[e.id] = true; return; }   // coupé à la main : on ne le repropose pas
    if (e.code && (!m.pin_hash || (m.pin_source === 'CIN' && hash_(m.sel, e.code) !== m.pin_hash)) && !codePris_(m, e.code)) {
      majLigne_('Magasiniers', 'id', m.id, codeOdoo_(e)); r.codes.push(m.nom);
    }
  });
  r.ajouter = emp.filter(function (e) { return e.actif && !la[e.id]; }).map(function (e) { return { id: e.id, nom: e.nom, dep: e.dep, equipe: e.equipe, code: e.rh ? !!e.code : null }; })
    .sort(function (a, b) { return (b.equipe ? 1 : 0) - (a.equipe ? 1 : 0) || a.nom.localeCompare(b.nom); });
  setReglage_('personnel_le', new Date().toISOString());
  return r;
}
/** Le même code sur les deux accès d'une personne ne permettrait plus de choisir entre le dépôt et le Lac. */
function codePris_(moi, code) {
  return lire_('Magasiniers').some(function (m) { return m.id !== moi.id && m.actif !== 'non' && m.pin_hash && memePersonne_(m, moi) && hash_(m.sel, code) === m.pin_hash; });
}

/** Ajoute une personne lue dans Odoo ; quelqu'un qui revient retrouve sa fiche, avec le numéro actuel d'Odoo. */
function ajouterPersonnel_(id, site) {
  var e = personnelOdoo_().filter(function (x) { return x.id === Number(id); })[0], l = lire_('Magasiniers'), lac = site === 'lac';
  if (!e || !e.actif) throw new Error('Cette personne n\'est plus active dans Odoo');
  if (site !== 'lac' && site !== 'depot') throw new Error('Choisis l\'équipe');
  var c = codeOdoo_(e) || { pin_hash: '', pin_source: 'aucun' };
  var m = l.filter(function (x) { return String(x.employe_id) === String(e.id) && siteDe_(x) === site; })[0];
  if (m) {
    if (m.actif !== 'non') return;
    c.actif = 'oui'; c.parti = '';
    majLigne_('Magasiniers', 'id', m.id, c); return;
  }
  ajouter_('Magasiniers', { id: (l.some(function (x) { return x.id === 'M' + e.id; }) ? (lac ? 'L' : 'D') : 'M') + e.id, employe_id: e.id, nom: e.nom, email: lac ? '' : EMAIL_DEFAUT,
    sel: c.sel || Utilities.getUuid(), pin_hash: c.pin_hash, pin_source: c.pin_source, actif: 'oui', site: lac ? 'lac' : '', odoo_user: e.user });
}

/** Remet le numéro d'Odoo à la place d'un code personnalisé, et déconnecte ses téléphones. */
function reprendreCode_(m) {
  var e = personnelOdoo_().filter(function (x) { return String(x.id) === String(m.employe_id); })[0];
  if (!e || !e.code) throw new Error('Pas de numéro d\'identification sur sa fiche employé dans Odoo');
  if (codePris_(m, e.code)) throw new Error('Ce code ouvre déjà l\'autre accès de cette personne : choisis un code différent');
  majLigne_('Magasiniers', 'id', m.id, codeOdoo_(e)); deconnecter_(m.id);
}

function clesBlocage_(m) {
  var g = personnes_(lire_('Magasiniers').filter(function (x) { return x.actif !== 'non' || x.id === m.id; })).filter(function (x) { return x.some(function (y) { return y.id === m.id; }); })[0];
  return g.map(function (x) { return x.id; });
}

/** Page admin : comparer | ajouter (id employé, équipe) | code (id fiche) | debloquer (id fiche). */
function adminPersonnel(cle, quoi, id, site) {
  admin_(cle);
  var m = quoi === 'code' || quoi === 'debloquer' ? trouver_('Magasiniers', 'id', id) : null, r = null;
  if ((quoi === 'code' || quoi === 'debloquer') && !m) throw new Error('Personne introuvable');
  if (quoi === 'ajouter') ajouterPersonnel_(id, site);
  if (quoi === 'code') reprendreCode_(m);
  if (quoi === 'debloquer') {
    var p = PropertiesService.getScriptProperties();
    clesBlocage_(m).forEach(function (x) { p.setProperty('BLOQUE_' + x, '0'); p.setProperty('ECHECS_' + x, '0'); });
  }
  if (quoi === 'comparer' || quoi === 'ajouter') r = comparerPersonnel_();
  var d = adminDonnees(cle); d.personnel = r;
  return d;
}

/* ===== Qualite.gs ===== */
/**
 * EJEM Stock — KPI pour l'appli EJEM Qualité (pilotage ISO 9001 / HACCP de la direction).
 * EJEM Qualité n'a aucune clé Odoo : elle demande ici les indicateurs, de serveur à serveur, avec la clé QUALITE_KEY
 * (propriété du script, la même dans les deux projets Apps Script). Lecture seule.
 */

/** Refuse tout appel sans la bonne clé. Sans clé définie, la route reste fermée. */
function cleQualite_(cle) {
  var k = PropertiesService.getScriptProperties().getProperty('QUALITE_KEY');
  if (!k || !cle || String(cle) !== k) throw new Error('Accès refusé');
}

/**
 * Articles alimentaires en vente et en stock (dépôt et Lac), sans le stock gardé aux emplacements INSSPA et APP1 (direction, 28/12/2026 et 01/01/2027) ; ok = attestation sanitaire jointe. Le PDF n'est jamais lu.
 * Le stock est lu par emplacement : pour le compte du relais, qty_available ne compte que le dépôt, et l'entrepôt du Lac lui est refusé.
 */
function articlesAttestation_() {
  var art = 'product_id.product_tmpl_id.', stock = {}, a = {};
  odoo_('stock.quant', 'search_read', [[['location_id.usage', '=', 'internal'], ['quantity', '!=', 0], [art + 'x_studio_article_alimentaire', '=', true], [art + 'sale_ok', '=', true]]], { fields: ['product_tmpl_id', 'location_id', 'quantity'] })
    .forEach(function (q) { var id = q.product_tmpl_id && q.product_tmpl_id[0]; if (id && [LAC_INSSPA, LAC_APP1].indexOf(q.location_id[0]) < 0) stock[id] = (stock[id] || 0) + q.quantity; });
  var base = [['id', 'in', Object.keys(stock).filter(function (k) { return stock[k] > 0.001; }).map(Number)], ['x_studio_article_alimentaire', '=', true], ['sale_ok', '=', true]];
  odoo_('product.template', 'search_read', [base.concat([['x_studio_attestation_sanitaire', '!=', false]])], { fields: ['id'] }).forEach(function (x) { a[x.id] = true; });
  return odoo_('product.template', 'search_read', [base], { fields: ['default_code', 'name', 'categ_id', 'description_sale'], order: 'default_code asc' })
    .map(function (x) { return { id: x.id, ref: x.default_code || '', nom: x.name || '', fam: x.categ_id ? x.categ_id[1] : '', num: attestationTexte_(x.description_sale), ok: !!a[x.id] }; });
}
function attestationsEnStock_() {
  var l = articlesAttestation_(), n = l.filter(function (x) { return x.ok; }).length;
  return { v: pct1_(n, l.length), n: n, t: l.length };
}

/** Les 4 indicateurs Achats d'EN-QUA-05 pour une année civile. Une valeur illisible reste à null et l'erreur est notée. */
function kpiAchats_(annee, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), erreurs = [], r = { annee: P.annee, calcule_le: new Date(P.t0).toISOString() };
  var ev = null;
  try { ev = evaluationFournisseurs_(P.annee, maintenant); erreurs = erreurs.concat(ev.erreurs || []); } catch (e) { erreurs.push('Évaluation des fournisseurs : ' + e.message); }
  // 1. Réceptions de fournisseurs classés A (pondéré par les réceptions).
  r.classesA = ev ? { v: ev.kpi.v, n: ev.kpi.recA, t: ev.kpi.recT } : { v: null, n: 0, t: 0 };
  // 2. Conformité des achats à la réception : fiches FOR-LOG-02 de l'année avec un score ≥ 70 %.
  var sc = lire_('Receptions').filter(function (x) { var t = new Date(x.fin).getTime(); return x.score !== '' && x.score !== undefined && t >= P.debut && t < P.fin; })
    .map(function (x) { return Number(x.score); });
  var ok = sc.filter(function (s) { return s >= SEUIL_RECEPTION_CONFORME; }).length;
  r.conformite = { v: pct1_(ok, sc.length), n: ok, t: sc.length };
  // 3. Livraisons fournisseurs à l'heure : quantité reçue au plus tard le jour prévu ÷ quantité commandée, tous fournisseurs ; un reste recommandé compte une fois (resteUneFois_).
  var qOk = 0, qTot = 0;
  if (ev) ev.fournisseurs.forEach(function (f) { qOk += f.qOk; qTot += f.qTot; });
  r.ponctualite = { v: pct1_(qOk, qTot), n: Math.round(qOk), t: Math.round(qTot) };
  // 4. Articles alimentaires en vente et en stock (hors INSSPA) avec attestation sanitaire.
  try { r.attestations = attestationsEnStock_(); } catch (e) { r.attestations = { v: null, n: 0, t: 0 }; erreurs.push('Attestations en stock : ' + e.message); }
  // Alertes sans actions correctives après AQ_DELAI jours (PRO-MAN-02), pour la cloche d'EJEM Qualité. À l'étape de vérification, le délai est tenu.
  try {
    r.alertesAnciennes = Number(odoo_('quality.alert', 'search_count', [[['stage_id.done', '=', false], ['stage_id.name', 'not ilike', 'efficacit'], ['create_date', '<', utcOdoo_(P.t0 - AQ_DELAI * 86400000)]]])) || 0;
  } catch (e) { r.alertesAnciennes = null; erreurs.push('Alertes qualité : ' + e.message); }
  r.erreurs = erreurs;
  return r;
}

/** Alertes et tickets examinés pour « erreurs » (err) et « réclamations » (rec) : chacun avec compte = vrai s'il entre dans le calcul, et pourquoi. */
function casQualite_(P) {
  var per = [['create_date', '>=', utcOdoo_(P.debut)], ['create_date', '<', utcOdoo_(P.fin)]], r = { err: [], rec: [] };
  var al = odoo_('quality.alert', 'search_read', [per], { fields: ['name', 'title', 'create_date', 'x_studio_origine_de_la_nc', 'reason_id', 'x_studio_ticket_assistance'] });
  // Un ticket déjà suivi par une alerte n'est compté qu'une fois ; si l'alerte accuse le fournisseur, il n'est pas une erreur d'EJEM.
  var regle = {};
  al.forEach(function (a) {
    var o = a.x_studio_origine_de_la_nc, k = o === 'Préparation' ? 'err' : o === 'Stockage' || o === 'Chargement' ? 'rec' : '', cause = Array.isArray(a.reason_id) ? a.reason_id[1] : '';
    if (k) r[k].push({ type: 'alerte', id: a.id, nom: a.name || '', objet: a.title || '', date: a.create_date, compte: true, pourquoi: 'Alerte d’origine « ' + o + ' »' });
    if (Array.isArray(a.x_studio_ticket_assistance) && (k || (cause && !CAUSE_EJEM.test(cause)))) regle[a.x_studio_ticket_assistance[0]] = k ? 'Déjà compté avec l’alerte ' + (a.name || '') : 'Cause chez le fournisseur : ' + cause + ' (' + (a.name || '') + ')';
  });
  [['err', ETIQUETTES_ERREUR], ['rec', [ETIQUETTE_TRANSPORT]]].forEach(function (g) {
    odoo_('helpdesk.ticket', 'search_read', [per.concat([['tag_ids.name', 'in', g[1]]])], { fields: ['name', 'ticket_ref', 'create_date'] }).forEach(function (t) {
      r[g[0]].push({ type: 'ticket', id: t.id, nom: 'Ticket ' + (t.ticket_ref || t.id), objet: t.name || '', date: t.create_date, compte: !regle[t.id], pourquoi: regle[t.id] || 'Étiquette du ticket : ' + g[1].join(' ou ') });
    });
  });
  return r;
}
/**
 * Écarts de stock du dépôt depuis le 1er janvier (EN-QUA-05 v09, direction, 30/12/2026) : inventaires terminés et comptages ciblés de l'appli, après le second comptage.
 * Un écart dont la cause est trouvée et écrite n'est pas compté ; sans cause, ou « casse ou perte », il compte. Un article en écart au même endroit deux fois dans le mois : le dernier comptage seulement.
 * null avant 2027, ou si aucun comptage n'est fini dans l'année : à mesurer. Sinon { lignes, n, valeur, stock }, valeurs au coût Odoo du jour.
 */
function ecartsAnnee_(P) {
  var dans = function (d) { var t = new Date(d).getTime(); return t >= P.debut && t < P.fin; };
  if (P.annee < 2027 || !(lire_('Inventaires').some(function (i) { return i.statut === 'termine' && i.fin && !essaiSs3_(i) && dans(i.fin); }) || ciblesDepot_().some(function (c) { return dans(c.date); }))) return null;
  var garde = {}, nom = {}, mois = {}, valeur = 0, stock = 0;
  CAUSES_ECART.forEach(function (c) { nom[c[0]] = c[1]; });
  ecarts_(null).filter(function (e) { return dans(e.date); }).forEach(function (e) { garde[e.moisEcart + '|' + e.loc + '|' + e.pid] = e; });
  var l = Object.keys(garde).map(function (k) { return garde[k]; }), q = {};
  odoo_('stock.quant', 'formatted_read_group', [[['location_id', 'child_of', STOCK_DEPOT]]], { groupby: ['product_id'], aggregates: ['quantity:sum'] }).forEach(function (x) { q[m2o_(x.product_id)] = Number(x['quantity:sum'] || 0); });
  var ids = Object.keys(q).map(Number); l.forEach(function (e) { if (q[e.pid] === undefined && ids.indexOf(e.pid) < 0) ids.push(e.pid); });
  var art = lacArticles_(ids);
  ids.forEach(function (id) { stock += (q[id] || 0) * (art[id] || { cout: 0 }).cout; });
  if (!(stock > 0)) throw new Error('coût des articles illisible dans Odoo');
  var lignes = l.map(function (e) {
    var compte = !e.cause || e.cause === 'perte', v = Math.abs(e.ecart) * (art[e.pid] || { cout: 0 }).cout;
    if (compte) { valeur += v; mois[e.moisEcart + '|' + e.pid] = 1; }
    return { ref: e.ref, nom: e.nom, lieu: e.lieu, le: e.date, ecart: e.ecart, constat: e.texte, cause: e.cause ? nom[e.cause] + (e.note ? ' : ' + e.note : '') : '', compte: compte, valeur: Math.round(v) };
  }).reverse();
  return { lignes: lignes, n: Object.keys(mois).length, valeur: valeur, stock: stock };
}

/**
 * Les 8 indicateurs Logistique d'EN-QUA-05 (Fares, 23/12/2026). Contrôles et hygiène = photos HACCP du mois demandé ;
 * réceptions, nuisibles, erreurs et réclamations = depuis le 1er janvier. Une valeur illisible reste à null et l'erreur est notée.
 */
var ETIQUETTES_ERREUR = ['Mauvais article', 'Quantité manquante'], ETIQUETTE_TRANSPORT = 'Abîmé au transport', CAUSE_EJEM = /^Erreur EJEM/;
function kpiLogistique_(annee, mois, conformite, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), erreurs = [], r = { mois: mois, logReceptions: conformite };
  var vide = function () { return { v: null, n: 0, t: 0 }; };
  try {
    var b = scoreMois_(mois), sansQ = b.kpi.hyg.n;
    r.logBph = { v: pct1_(b.blocs.photosValidees, b.blocs.pointsIso), n: b.blocs.photosValidees, t: b.blocs.pointsIso };
    r.logHygiene = { v: pct1_(sansQ, b.blocs.photosValidees), n: sansQ, t: b.blocs.photosValidees };
  } catch (e) { r.logBph = vide(); r.logHygiene = vide(); erreurs.push('Photos HACCP : ' + e.message); }
  // Un passage enregistré avant la question « Nuisibles constatés ? » n'a pas de réponse : il ne compte pas.
  var pas = passagesActifs_('nuisibles').filter(function (p) { var t = new Date(p.date).getTime(); return p.constat && t >= P.debut && t < P.fin; });
  var oui = pas.filter(function (p) { return p.constat === 'oui'; }).length;
  r.logNuisibles = { v: pas.length ? oui : null, n: oui, t: pas.length };
  try {
    var bl = Number(odoo_('stock.picking', 'search_count', [domaineBL_().concat([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(P.debut)], ['date_done', '<', utcOdoo_(P.fin)]])])) || 0;
    var cas = casQualite_(P), compte = function (k) { return cas[k].filter(function (x) { return x.compte; }).length; };
    var nE = compte('err'), nR = compte('rec'), pct2 = function (n) { return bl ? Math.round(n / bl * 10000) / 100 : null; };
    r.logErreurs = { v: pct2(nE), n: nE, t: bl }; r.logReclamations = { v: pct2(nR), n: nR, t: bl };
  } catch (e) { r.logErreurs = vide(); r.logReclamations = vide(); erreurs.push('Erreurs et réclamations : ' + e.message); }
  r.logEcartValeur = vide(); r.logEcartNombre = vide();
  try {
    var E = ecartsAnnee_(P);
    if (E) {
      r.logEcartValeur = { v: Math.round(E.valeur / E.stock * 100000) / 1000, n: Math.round(E.valeur), t: Math.round(E.stock) };
      r.logEcartNombre = { v: E.n, n: E.n, t: E.lignes.length };
    }
  } catch (e) { erreurs.push('Écarts de stock : ' + e.message); }
  r.erreurs = erreurs;
  return r;
}

/**
 * Date annoncée au client (Fares, 23/12/2026) : la première « Date planifiée » du BL, notée ici le soir de sa création, puis à 7 h, avant qu'elle soit repoussée.
 * Odoo garde l'historique de cette date mais ne le montre qu'aux administrateurs : le compte du relais ne peut pas le lire. Une ligne par BL, jamais modifiée.
 */
ONGLETS.DatesBL = ['bl', 'nom', 'cree', 'annonce', 'note_le'];
function noterDates_(maintenant) {
  var t0 = maintenant ? new Date(maintenant).getTime() : Date.now(), deja = {}, l = lire_('DatesBL');
  l.forEach(function (x) { deja[x.bl] = true; });
  // Au tout premier passage : seulement les BL du jour, les plus anciens ont pu être repoussés. Ensuite 10 jours, pour rattraper une panne.
  var depuis = l.length ? t0 - 10 * 86400000 : new Date(jourTunis_(new Date(t0).toISOString()) + 'T00:00:00+01:00').getTime();
  var neufs = odoo_('stock.picking', 'search_read', [domaineBL_().concat([['sale_id', '!=', false], ['create_date', '>=', utcOdoo_(depuis)]])], { fields: ['name', 'create_date', 'scheduled_date'], order: 'id asc' })
    .filter(function (b) { return !deja[b.id] && b.scheduled_date; });
  neufs.forEach(function (b) {
    var cree = jourTunis_(b.create_date.slice(0, 19)), j = jourTunis_(b.scheduled_date);
    ajouter_('DatesBL', { bl: b.id, nom: b.name, cree: cree, annonce: j < cree ? cree : j, note_le: new Date(t0).toISOString() });
  });
  return neufs.length;
}

/** Commandes du dépôt livrées dans l'année, depuis le premier BL noté : { debut, liste: [{ id, nom, ok, pourquoi, bl: [{ id, nom, annonce, livre }] }] } ; null si aucune date n'est notée. */
function commandesAnnee_(P) {
  var ann = {}, debut = '', par = {}, jour = function (d) { return jourTunis_(d.slice(0, 19)); }, dom = function (l) { return domaineBL_().concat([['sale_id', '!=', false]], l); };
  lire_('DatesBL').forEach(function (x) { ann[x.bl] = x.annonce; if (!debut || x.cree < debut) debut = x.cree; });
  if (!debut) return null;
  odoo_('stock.picking', 'search_read', [dom([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(P.debut)], ['date_done', '<', utcOdoo_(P.fin)]])], { fields: ['name', 'sale_id', 'backorder_id', 'create_date', 'date_done'] }).forEach(function (b) {
    var cree = jour(b.create_date), livre = jour(b.date_done), annonce = ann[b.id] || cree, c = par[b.sale_id[0]] || (par[b.sale_id[0]] = { id: b.sale_id[0], nom: b.sale_id[1], ok: true, pourquoi: '', bl: [] });
    if (cree < debut) { c.avant = true; return; }
    if (c.bl.length || b.backorder_id) { c.ok = false; c.pourquoi = 'Livrée en plusieurs bons de livraison'; }
    else if (livre > annonce) { c.ok = false; c.pourquoi = 'Livrée après la date annoncée'; }
    c.bl.push({ id: b.id, nom: b.name, annonce: annonce, livre: livre });
  });
  odoo_('stock.picking', 'search_read', [dom([['state', '!=', 'done'], ['backorder_id', '!=', false]])], { fields: ['sale_id'] }).forEach(function (b) {
    var c = par[b.sale_id[0]]; if (c && c.ok) { c.ok = false; c.pourquoi = 'Un reste n’est pas encore livré'; }
  });
  return { debut: debut, liste: Object.keys(par).map(function (k) { return par[k]; }).filter(function (c) { return !c.avant; }) };
}

/** Les 3 indicateurs Commercial d'EN-QUA-05 (Fares, 23/12/2026), depuis le 1er janvier. Une valeur illisible reste à null et l'erreur est notée. */
function kpiCommercial_(annee, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), erreurs = [], r = {}, vide = function () { return { v: null, n: 0, t: 0 }; };
  var per = function (c) { return [[c, '>=', utcOdoo_(P.debut)], [c, '<', utcOdoo_(P.fin)]]; }, tk = null;
  try { tk = odoo_('helpdesk.ticket', 'search_read', [[['create_date', '<', utcOdoo_(P.fin)], '|', ['create_date', '>=', utcOdoo_(P.debut)], ['close_date', '=', false]]], { fields: ['create_date', 'close_date'] }); }
  catch (e) { erreurs.push('Réclamations clients : ' + e.message); }
  // 1. Commandes du dépôt : livrées en un seul BL, au plus tard à la date annoncée, moins les réclamations. Compte à partir du premier BL noté.
  // shortcut: un ticket n'est pas relié à sa commande dans Odoo, il est donc retiré du total ; à relier si le champ « Commande client » est un jour rempli.
  r.comConformes = vide();
  if (tk) try {
    var C = commandesAnnee_(P);
    if (C) {
      var rec = tk.filter(function (x) { return x.create_date >= utcOdoo_(P.debut) && jourTunis_(x.create_date.slice(0, 19)) >= C.debut; }).length;
      var n = Math.max(0, C.liste.filter(function (x) { return x.ok; }).length - rec);
      r.comConformes = { v: pct1_(n, C.liste.length), n: n, t: C.liste.length };
    }
  } catch (e) { erreurs.push('Commandes livrées conformes : ' + e.message); }
  // 2. Réclamations résolues : un ticket encore ouvert compte seulement après 30 jours.
  var lim = utcOdoo_(P.jusqua - 30 * 86400000), comptes = (tk || []).filter(function (x) { return x.close_date || x.create_date < lim; }), clos = comptes.filter(function (x) { return x.close_date; }).length;
  r.comResolues = { v: pct1_(clos, comptes.length), n: clos, t: comptes.length };
  // 3. Satisfaction : à mesurer jusqu'à l'enquête annuelle ; les notes après réclamation sont données pour information.
  r.comSatisfaction = vide();
  try {
    var notes = odoo_('rating.rating', 'search_read', [[['res_model', '=', 'helpdesk.ticket']].concat(per('create_date'))], { fields: ['rating', 'consumed'] }), rep = notes.filter(function (x) { return x.consumed; });
    if (rep.length) r.comSatisfaction.note = 'Pour information : ' + rep.length + ' note' + (rep.length > 1 ? 's' : '') + ' après réclamation sur ' + notes.length + ' envoi' + (notes.length > 1 ? 's' : '') + ', moyenne ' +
      String(Math.round(rep.reduce(function (s, x) { return s + Number(x.rating); }, 0) / rep.length * 10) / 10).replace('.', ',') + '/5.';
  } catch (e) { erreurs.push('Notes après réclamation : ' + e.message); }
  r.erreurs = erreurs;
  return r;
}

/** Prénoms des employés actifs : EJEM Qualité en tire le taux d'encadrement (Fares, 23/12/2026). */
function kpiRh_() {
  try { return { prenoms: odoo_('hr.employee.public', 'search_read', [[['active', '=', true]]], { fields: ['name'] }).map(function (e) { return e.name.trim().split(/\s+/)[0]; }), erreurs: [] }; }
  catch (e) { return { erreurs: ['Employés : ' + e.message] }; }
}

/** Route « kpi_qualite » : résultat gardé 30 min. mois (« aaaa-MM ») : mois des photos HACCP, le mois en cours par défaut. */
/** Alertes qualité et réclamations encore ouvertes, quelle que soit l'année (menu « À faire » d'EJEM Qualité, Fares, 01/01/2027). null = illisible, jamais une liste vide. */
function ouvertes_() {
  var nom = function (v) { return Array.isArray(v) ? v[1] : ''; }, lire = function (modele, filtre, num, objet, plus) {   // num = champ du numéro, objet = champ du texte
    try {
      return odoo_(modele, 'search_read', [filtre], { fields: [num, objet, 'create_date', 'stage_id', 'user_id', plus], order: 'id asc' })
        .map(function (x) { return { id: x.id, nom: x[num] || String(x.id), objet: x[objet] || '', le: String(x.create_date).slice(0, 10), etape: nom(x.stage_id), qui: nom(x.user_id), urgent: x.priority === '3', verif: x.activity_date_deadline || '' }; });
    } catch (e) { return null; }
  };
  return { odoo: String(PropertiesService.getScriptProperties().getProperty('ODOO_URL') || '').replace(/\/+$/, ''),
    alertes: lire('quality.alert', [['stage_id.done', '=', false]], 'name', 'title', 'activity_date_deadline'),
    tickets: lire('helpdesk.ticket', [['close_date', '=', false]], 'ticket_ref', 'name', 'priority') };
}
function kpiQualite_(q) {
  cleQualite_(q.cle);
  var P = anneeFournisseurs_(q.annee), cache = CacheService.getScriptCache(), mois = /^\d{4}-\d{2}$/.test(q.mois || '') ? q.mois : moisCourant_(), k = 'kpi_qualite7_' + P.annee + '_' + mois, x = q.forcer ? null : cache.get(k);
  if (x) return JSON.parse(x);
  var r = { achats: kpiAchats_(P.annee) }; r.log = kpiLogistique_(P.annee, mois, r.achats.conformite); r.com = kpiCommercial_(P.annee); r.rh = kpiRh_(); r.ouvertes = ouvertes_();
  try { cache.put(k, JSON.stringify(r), 1800); } catch (e) { /* sans cache */ }
  return r;
}

/**
 * Preuves derrière les indicateurs, pour le parcours de l'auditeur d'EJEM Qualité (Fares, 25/12/2026) : mêmes périmètres que les KPI ci-dessus.
 * Chaque liste est lue à part : une liste illisible vaut null et l'erreur est notée. Dates telles qu'enregistrées (UTC), mises en forme par l'appli.
 */
var PREUVES_CMD_MAX = 300;   // commandes conformes détaillées : les plus récentes ; le total et le compte par jour couvrent toute l'année
function preuves_(annee, mois, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), r = { annee: P.annee, mois: mois, calcule_le: new Date(P.t0).toISOString(), odoo: String(PropertiesService.getScriptProperties().getProperty('ODOO_URL') || '').replace(/\/+$/, ''), erreurs: [] };
  var dans = function (d) { var t = new Date(d).getTime(); return t >= P.debut && t < P.fin; }, m2n = function (v) { return Array.isArray(v) ? v[1] : ''; };
  var lire = function (k, nom, f) { try { r[k] = f(); } catch (e) { r[k] = null; r.erreurs.push(nom + ' : ' + e.message); } };
  lire('fiches', 'Fiches de réception', function () {
    return lire_('Receptions').filter(function (x) { return x.score !== '' && x.score !== undefined && dans(x.fin); }).map(function (x) {
      var arts = []; try { arts = JSON.parse(x.detail || '[]').map(function (d) { return d.ref || d.nom || ''; }).filter(String); } catch (e) { /* ancienne fiche sans détail */ }
      return { id: x.id, f: x.fournisseur, par: x.nom, le: x.fin, bon: x.reception, bon_id: x.reception_id, score: Number(x.score), points: x.points, ok: Number(x.score) >= SEUIL_RECEPTION_CONFORME, nc: lignesNC_(x.reponses), arts: arts, pdf: x.pdf_id };
    }).reverse();
  });
  lire('fournisseurs', 'Évaluation des fournisseurs', function () {
    var ev = evaluationGardee_(P.annee, false, maintenant); r.ponctMois = ev.mois;
    return ev.fournisseurs.map(function (f) { return { nom: f.nom, id: f.id, nRec: f.nRec, rec: f.rec, nFiches: f.nFiches, delai: f.delai, qOk: Math.round(f.qOk), qTot: Math.round(f.qTot), att: f.att, nAtt: f.nAtt, tAtt: f.tAtt, nc: f.nc, malus: f.malus, base: f.scoreBase, score: f.score, classe: f.classe }; });
  });
  lire('articles', 'Attestations sanitaires', articlesAttestation_);
  lire('points', 'Photos HACCP', function () {
    var pp = photosDuMois_(mois, hNow_());
    return pointsIso_().map(function (p) { var e = pp[p[0]], d = e && e.derniere.eff === 'v' ? e.derniere : null; return { nom: p[1] + ', ' + p[2].charAt(0).toLowerCase() + p[2].slice(1), regle: p[3], ok: !!d, par: d ? d.nom : '', le: d ? d.date : '', photo: d ? d.drive_id : '' }; });
  });
  lire('anomalies', 'Anomalies d’hygiène', function () {
    return lire_('HaccpAnomalies').filter(function (a) { return a.mois === mois; }).map(function (a) { return { id: a.id, zone: a.zone, note: a.note, qualite: a.source === 'qualite', par: a.signale_nom, le: a.date, avant: a.avant_id, corrige_par: a.corrige_nom, corrige_le: a.corrige_le, apres: a.apres_id }; }).reverse();
  });
  lire('passages', 'Passages du prestataire', function () {
    return passagesActifs_('nuisibles').filter(function (p) { return dans(p.date); }).map(function (p) { return { le: p.date, technicien: p.technicien || '', constat: p.constat || '', par: p.nom, prochain: echeancePassage_(p), pages: pagesPassage_(p), photos: listeIds_(p.photos), pdf: p.pdf_id || '' }; }).reverse();
  });
  lire('ecarts', 'Écarts de stock', function () { var E = ecartsAnnee_(P); return E && E.lignes; });
  lire('cas', 'Erreurs et réclamations', function () { return casQualite_(P); });
  lire('alertes', 'Alertes qualité', function () {
    return odoo_('quality.alert', 'search_read', [[['create_date', '>=', utcOdoo_(P.debut)], ['create_date', '<', utcOdoo_(P.fin)]]], { fields: ['name', 'title', 'partner_id', 'create_date', 'stage_id', 'reason_id', 'x_studio_origine_de_la_nc', 'x_studio_ticket_assistance', 'date_close'], order: 'id desc' })
      .map(function (a) { return { id: a.id, nom: a.name || '', objet: a.title || '', f: m2n(a.partner_id), le: a.create_date, etape: m2n(a.stage_id), cause: m2n(a.reason_id), origine: a.x_studio_origine_de_la_nc || '', ticket: m2o_(a.x_studio_ticket_assistance), clos: a.date_close || '' }; });
  });
  lire('tickets', 'Réclamations clients', function () {
    var lim = utcOdoo_(P.jusqua - 30 * 86400000);
    return odoo_('helpdesk.ticket', 'search_read', [[['create_date', '<', utcOdoo_(P.fin)], '|', ['create_date', '>=', utcOdoo_(P.debut)], ['close_date', '=', false]]], { fields: ['name', 'ticket_ref', 'create_date', 'close_date', 'stage_id'], order: 'id desc' })
      .map(function (t) { return { id: t.id, ref: t.ticket_ref || String(t.id), objet: t.name || '', le: t.create_date, clos: t.close_date || '', etape: m2n(t.stage_id), compte: !!t.close_date || t.create_date < lim }; });
  });
  lire('commandes', 'Commandes livrées', function () {
    var C = commandesAnnee_(P); if (!C) return null;
    var fin = function (c) { return c.bl[c.bl.length - 1].livre; }, jours = {}, l = C.liste.sort(function (a, b) { return fin(a) < fin(b) ? 1 : fin(a) > fin(b) ? -1 : b.id - a.id; });
    l.forEach(function (c) { var j = jours[fin(c)] || (jours[fin(c)] = [0, 0]); j[c.ok ? 0 : 1]++; });
    return { debut: C.debut, n: l.filter(function (c) { return c.ok; }).length, t: l.length, jours: jours, liste: l.filter(function (c) { return !c.ok; }).concat(l.filter(function (c) { return c.ok; }).slice(0, PREUVES_CMD_MAX)) };
  });
  lire('employes', 'Employés', function () { return odoo_('hr.employee.public', 'search_read', [[['active', '=', true]]], { fields: ['name'] }).map(function (e) { return e.name.trim(); }).sort(); });
  return r;
}

/** Route « preuves_qualite » : gardée 30 min, compressée (100 Ko au plus par entrée de cache). */
function preuvesQualite_(q) {
  cleQualite_(q.cle);
  var annee = anneeFournisseurs_(q.annee).annee, mois = /^\d{4}-\d{2}$/.test(q.mois || '') ? q.mois : moisCourant_(), cache = CacheService.getScriptCache(), k = 'preuves_qualite2_' + annee + '_' + mois, x = q.forcer ? null : cache.get(k);
  if (x) return JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(x), 'application/x-gzip')).getDataAsString('UTF-8'));
  var r = preuves_(annee, mois);
  if (!r.erreurs.length) try { cache.put(k, Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(r), 'application/json')).getBytes()), 1800); } catch (e) { /* trop gros : sans cache */ }
  return r;
}

/** Route « attestation_qualite » : le PDF de l'attestation sanitaire d'un article alimentaire, et rien d'autre. */
function attestationQualite_(q) {
  cleQualite_(q.cle);
  var a = odoo_('product.template', 'search_read', [[['id', '=', Number(q.id) || 0], ['x_studio_article_alimentaire', '=', true]]], { fields: ['default_code', 'x_studio_attestation_sanitaire'] })[0];
  if (!a || !a.x_studio_attestation_sanitaire) throw new Error('Attestation introuvable');
  return { nom: 'Attestation_' + String(a.default_code || a.id).replace(/[^\w.-]+/g, '-') + '.pdf', type: 'application/pdf', base64: a.x_studio_attestation_sanitaire };
}

/** À lancer une fois dans l'éditeur : crée la clé QUALITE_KEY et l'affiche dans le journal, pour la recopier dans les propriétés du projet EJEM Qualité. */
function creerCleQualite() {
  var p = PropertiesService.getScriptProperties(), k = p.getProperty('QUALITE_KEY');
  if (!k) { k = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('QUALITE_KEY', k); }
  Logger.log('QUALITE_KEY = ' + k);
}

/* ===== ComptageCible.gs ===== */
/**
 * Comptage ciblé : la direction appelle un employé, qui ouvre « Comptage ciblé » et compte UN article dans UN emplacement,
 * sans voir le stock d'Odoo.
 *  - comptage égal au stock d'Odoo : « stock confirmé », mail de confirmation ;
 *  - sinon un deuxième comptage est demandé tout de suite, et c'est lui qui est gardé. S'il reste différent : « écart confirmé »,
 *    mail d'alerte avec de quoi enquêter (mouvements depuis le dernier comptage appliqué, documents en cours).
 * En mode RÉEL la quantité comptée est remplie dans Odoo (« Compté ») ; le stock ne change qu'après « Appliquer », fait par la direction.
 * Mode ESSAI (réglage « cc_mode », valeur de départ) : rien n'est écrit dans Odoo et les mails portent [ESSAI].
 */
var CC_DIRECTION = 'contact@ejem.tn';
var CC_MENU_ODOO = 'Inventaire > Opérations > Ajustements > Inventaire physique';

function ccEssai_() { return reglage_('cc_mode', 'essai') !== 'reel'; }
/** Emplacements ouverts au comptage ciblé : le SS3 Central pour le dépôt, le magasin et INSSPA pour le Lac. */
function ccLieux_(m) {
  return siteDe_(m) === 'lac'
    ? [{ id: LAC_LOC, nom: 'Magasin Lac', ou: 'au magasin Lac', dans: 'le magasin Lac, sauf INSSPA', odoo: 'LAC/SHOWROOM LAC' },
      { id: LAC_INSSPA, nom: 'INSSPA', ou: 'à INSSPA', dans: 'le stock INSSPA', odoo: 'LAC/SHOWROOM LAC/INSSPA' }]
    : [{ id: ss3_().id, nom: 'SS3 Central', ou: 'au SS3 Central', dans: 'le SS3 Central', odoo: 'SS/Stock/Stockage (SS3) CENTRAL' }];
}
/** Pour l'accueil du téléphone : les emplacements proposés (« dans » finit la consigne « Compte … dans … ») et le mode. */
function ccAccueil_(m) { return { essai: ccEssai_(), lieux: ccLieux_(m).map(function (l) { return { id: l.id, nom: l.nom, dans: l.dans }; }) }; }
/** Produits en écart à recompter, pour l'accueil du dépôt : ni quantité, ni écart. */
function ccRecompter_() {
  try { return recomptages_().map(function (e) { return { loc: e.loc, lieu: ccLieuDepot_(e.loc), pid: e.pid, ref: e.ref, nom: e.nom, zone: e.zone, le: e.date }; }); } catch (e) { return []; }
}
/** Un emplacement du dépôt, ouvert seulement pour recompter un article en écart. pal = rangé en palettes. */
function ccLieuDepot_(loc) {
  var z = emplacement_(loc), s = ccLieux_({}).filter(function (l) { return l.id === z.id; })[0];
  return s || { id: z.id, nom: z.code, ou: 'au ' + z.code, dans: 'le ' + z.code, odoo: 'SS/Stock (' + z.code + ')', pal: true };
}
/** contact@ et la boîte du site (choix de la direction du 24/12/2026), sans doublon. */
function ccDestinataires_(m) {
  var site = siteDe_(m) === 'lac' ? reglage_('lac_destinataires', LAC_DESTINATAIRES) : reglage_('destinataires', DESTINATAIRES_DEFAUT), vus = {};
  return [CC_DIRECTION].concat(String(site || '').split(/[,;\s]+/)).filter(function (a) { var k = norm_(a); if (!k || vus[k]) return false; return (vus[k] = true); }).join(', ');
}
/** Stock d'un article dans un emplacement : quantité, dont réservée, et lignes de stock (la plus grosse d'abord). */
function demCcStock_(loc, pid) { return ['stock.quant', 'search_read', [[['location_id', 'in', [loc]], ['product_id', 'in', [pid]]]], { fields: ['product_id', 'quantity', 'reserved_quantity'], order: 'quantity desc' }]; }
function ccStockDe_(lignes) {
  var r = { q: 0, reserve: 0, ids: [] }, a = function (x, y) { return Math.round((x + Number(y || 0)) * 1000) / 1000; };
  lignes.forEach(function (x) { r.q = a(r.q, x.quantity); r.reserve = a(r.reserve, x.reserved_quantity); r.ids.push(x.id); });
  return r;
}

/** Premier comptage en écart, du même employé, le même jour, pour cet article à cet emplacement : son comptage suivant est le deuxième. */
function ccAttente_(m, loc, pid, mode, now) {
  var jour = function (d) { return Utilities.formatDate(new Date(d), TZ, 'yyyy-MM-dd'); }, j = jour(now);
  return lire_('ComptagesCibles').filter(function (x) {
    return x.statut === 'attente' && Number(x.loc) === loc && Number(x.pid) === pid && String(x.par_id) === String(m.id) && x.mode === mode && jour(x.date1) === j;
  }).pop();
}

/**
 * q : {loc, pid, q, zero, note, cle}. Le serveur décide seul si c'est le premier ou le deuxième comptage, et ne donne jamais le stock d'Odoo.
 * Réponses : {recompter: true} (premier comptage différent d'Odoo), sinon {conforme, q, q1, essai, odoo, mail},
 * où odoo dit où est la quantité comptée : 'essai', 'envoye', 'rien' (0 compté sans ligne de stock) ou 'anomalie'.
 */
function ccCompter_(m, q) {
  var loc = Number(q.loc), lieu = ccLieux_(m).filter(function (l) { return l.id === loc; })[0];
  if (!lieu && siteDe_(m) !== 'lac' && recomptages_().some(function (e) { return e.loc === loc && e.pid === Number(q.pid); })) lieu = ccLieuDepot_(loc);
  if (!lieu) throw new Error('Cet emplacement n\'est pas ouvert au comptage ciblé');
  var pid = parseInt(q.pid, 10), n = Math.round(Number(q.q) * 1000) / 1000;
  if (!(pid > 0)) throw new Error('Choisis un article');
  if (q.q === null || q.q === undefined || q.q === '' || !isFinite(n) || n < 0 || n > 9999999) throw new Error('Tape la quantité');
  if (!n && !q.zero) throw new Error('Confirme 0 avant d\'enregistrer');
  // Même envoi reçu deux fois (le téléphone n'a pas eu la réponse) : même réponse, sans rien refaire. La clé change à chaque comptage.
  var cle = q.cle ? 'k' + String(q.cle).replace(/[^A-Za-z0-9]/g, '').slice(0, 40) : '';
  var deja = cle ? lire_('ComptagesCibles').filter(function (x) { return String(x.par_id) === String(m.id) && (String(x.cle) === cle || String(x.cle1) === cle); }).pop() : null;
  if (deja) return String(deja.cle) === cle ? ccReponse_(deja) : { recompter: true };
  var arts, s;
  try { var lot = odooLot_([demArticles_([pid]), demCcStock_(loc, pid)]); arts = articlesLus_(lot[0], [pid]); s = ccStockDe_(lu_(lot[1])); } catch (e) { throw new Error('Odoo ne répond pas : rien n\'est enregistré, réessaie (' + (e.message || e) + ')'); }
  var art = arts[pid];
  if (!art) throw new Error('Article introuvable dans Odoo');
  var ecart = Math.round((n - s.q) * 1000) / 1000, mode = ccEssai_() ? 'essai' : 'reel', now = hNow_().toISOString();
  var att = ccAttente_(m, loc, pid, mode, now), note = String(q.note || '').trim().slice(0, 300);
  var qui = { site: siteDe_(m), loc: loc, lieu: lieu.nom, pid: pid, ref: art.ref, nom: art.nom, par_id: m.id, par: m.nom, mode: mode };
  if (ecart && !att) {
    ajouter_('ComptagesCibles', Object.assign({ id: Utilities.getUuid(), date1: now, q1: n, statut: 'attente', note: note, cle1: cle }, qui));
    return { recompter: true };
  }
  // Comptage final. En RÉEL, Odoo d'abord : s'il refuse, rien n'est gardé et le premier comptage reste en attente.
  var odoo = 'essai', anomalies = [];
  if (mode === 'reel') {
    if (!n && !s.ids.length) odoo = 'rien';   // 0 compté, aucune ligne de stock : rien à remplir
    else {
      try { anomalies = lacEcrire_(loc, [{ pid: pid, total: n, ids: s.ids }], m, arts); }
      catch (e) { throw new Error('Odoo ne répond pas : rien n\'est enregistré, réessaie (' + (e.message || e) + ')'); }
      odoo = anomalies.length ? 'anomalie' : 'envoye';
    }
  }
  var c = { lieu: lieu, site: qui.site, pid: pid, art: art, par: m.nom, date1: att ? att.date1 : '', q1: att ? Number(att.q1) : null, date: now, q: n, odoo_q: s.q, reserve: s.reserve,
    ecart: ecart, valeur: Math.round(ecart * (art.cout || 0) * 1000) / 1000, mode: mode, odoo: odoo, anomalies: anomalies, note: note || (att ? att.note : '') };
  var erreur = anomalies.join(' ; '), mail = true;
  try { ccMail_(m, c); } catch (e) { mail = false; erreur = (erreur ? erreur + ' ; ' : '') + 'mail non envoyé : ' + (e.message || e); }
  var fin = { date: now, q: n, odoo_q: s.q, ecart: ecart, valeur: c.valeur, statut: ecart ? 'ecart' : 'conforme', odoo: odoo, erreur: erreur.slice(0, 2000), note: c.note, cle: cle };
  if (att) majLigne_('ComptagesCibles', 'id', att.id, fin);
  else ajouter_('ComptagesCibles', Object.assign({ id: Utilities.getUuid() }, qui, fin));
  return { conforme: !ecart, q: n, q1: c.q1, essai: mode === 'essai', odoo: odoo, mail: mail };
}
/** La réponse d'un comptage final déjà enregistré, relue dans l'historique. */
function ccReponse_(x) {
  return { conforme: x.statut === 'conforme', q: Number(x.q), q1: x.q1 === '' || x.q1 === undefined || x.q1 === null ? null : Number(x.q1), essai: x.mode === 'essai', odoo: String(x.odoo),
    mail: String(x.erreur || '').indexOf('mail non envoyé') < 0 };
}

/* ===================== De quoi enquêter sur un écart ===================== */

var CC_JOURS_SANS_COMPTAGE = 30;   // aucun comptage appliqué connu : mouvements des 30 derniers jours
var CC_MOUVEMENTS_LUS = 300, CC_MOUVEMENTS_MONTRES = 40;

function ccDateOdoo_(d) { return new Date(d).toISOString().replace('T', ' ').slice(0, 19); }   // Odoo stocke en UTC
function ccIsoOdoo_(s) { return String(s).replace(' ', 'T') + 'Z'; }
/**
 * Lit dans Odoo, pour un article à un emplacement : le dernier comptage appliqué, les entrées et sorties validées depuis,
 * et les documents en cours (marchandise réservée ou attendue, pas encore validée). Les quantités portent leur signe vu de l'emplacement.
 */
function ccEnquete_(loc, pid, now) {
  var ici = ['|', ['location_id', '=', loc], ['location_dest_id', '=', loc]], champs = ['date', 'reference', 'quantity_product_uom', 'location_id', 'location_dest_id', 'picking_partner_id'];
  var ligne = function (x) {
    var de = m2o_(x.location_id) === loc, vers = m2o_(x.location_dest_id) === loc;
    if (de === vers) return null;
    var autre = de ? x.location_dest_id : x.location_id;
    return { date: ccIsoOdoo_(x.date), doc: String(x.reference || ''), tiers: Array.isArray(x.picking_partner_id) ? String(x.picking_partner_id[1]) : Array.isArray(autre) ? String(autre[1]) : '',
      partenaire: Array.isArray(x.picking_partner_id), q: (de ? -1 : 1) * Number(x.quantity_product_uom || 0) };
  };
  var dem = function (dom, kw) { return ['stock.move.line', 'search_read', [[['product_id', '=', pid]].concat(dom, ici)], kw]; }, lignes = function (x) { return lu_(x).map(ligne).filter(Boolean); };
  var lot = odooLot_([dem([['state', '=', 'done'], ['move_id.is_inventory', '=', true]], { fields: champs, order: 'date desc', limit: 1 }),
    dem([['state', 'in', ['assigned', 'partially_available']]], { fields: champs, order: 'date asc', limit: 50 })]);
  var der = lignes(lot[0])[0] || null;
  var depuis = der ? ccDateOdoo_(der.date) : ccDateOdoo_(new Date(now).getTime() - CC_JOURS_SANS_COMPTAGE * 86400000);
  var mvts = lignes(odooLot_([dem([['state', '=', 'done'], ['move_id.is_inventory', '=', false], ['date', '>', depuis]], { fields: champs, order: 'date desc', limit: CC_MOUVEMENTS_LUS })])[0]).reverse();
  var enCours = lignes(lot[1]).filter(function (x) { return x.q; });
  return { dernier: der, mouvements: mvts, enCours: enCours };
}
/** L'écart est-il égal à un document en cours, ou au total des documents en cours de même sens ? Renvoie la phrase, ou ''. */
function ccPiste_(e, ecart) {
  var sens = ecart < 0 ? -1 : 1, l = e.enCours.filter(function (x) { return x.q * sens > 0; }), egal = function (a) { return Math.abs(a - ecart) < 0.0005; };
  var un = l.filter(function (x) { return egal(x.q); })[0], total = 0;
  l.forEach(function (x) { total += x.q; });
  var quoi = un ? 'à la quantité de ' + esc_(un.doc) : l.length > 1 && egal(total) ? 'au total des ' + (sens < 0 ? 'sorties' : 'entrées') + ' en cours (' + l.map(function (x) { return esc_(x.doc); }).join(', ') + ')' : '';
  if (!quoi) return '';
  return '<p style="background:#fbefe0;border-radius:8px;padding:8px 10px"><b>Piste :</b> l\'écart est égal ' + quoi + '. Si cette marchandise ' +
    (sens < 0 ? 'a déjà quitté l\'emplacement' : 'est déjà rangée dans l\'emplacement') + ', l\'écart disparaîtra quand ' + (un ? 'ce document sera validé' : 'ces documents seront validés') + '.</p>';
}
function ccEnqueteHtml_(e, ecart) {
  var td = '<td style="border:1px solid #ccc;padding:4px 8px">', tdb = '<td style="border:1px solid #ccc;padding:4px 8px;font-weight:bold;background:#f7f5f8">', tdr = '<td style="border:1px solid #ccc;padding:4px 8px;text-align:right">';
  var n = e.mouvements.length, entrees = 0, sorties = 0;
  e.mouvements.forEach(function (x) { if (x.q > 0) entrees += x.q; else sorties -= x.q; });
  var totaux = n ? n + (n > 1 ? ' mouvements validés' : ' mouvement validé') + ' : ' + [entrees ? ccUnites_(entrees) + ' entrées' : '', sorties ? ccUnites_(sorties) + ' sorties' : ''].filter(Boolean).join(', ') +
    (n > CC_MOUVEMENTS_MONTRES ? ' (les ' + CC_MOUVEMENTS_MONTRES + ' derniers ci-dessous)' : '') + '.' : '';
  var h = '<p style="margin-top:16px"><b>Pour l\'investigation</b></p><p>' + (e.dernier
    ? 'Dernier comptage appliqué dans Odoo : le ' + ccQuand_(e.dernier.date) + (e.dernier.q ? ', avec un écart de ' + ccSigne_(e.dernier.q) : ', sans écart') + '. ' + (n ? 'Depuis, ' + totaux : 'Depuis, aucun mouvement validé.')
    : 'Aucun comptage appliqué trouvé dans Odoo pour cet article à cet emplacement. ' + (n ? 'Sur les ' + CC_JOURS_SANS_COMPTAGE + ' derniers jours, ' + totaux : 'Aucun mouvement validé sur les ' + CC_JOURS_SANS_COMPTAGE + ' derniers jours.')) + '</p>';
  if (n) h += '<table style="border-collapse:collapse"><tr>' + ['Date', 'Document', 'Client, fournisseur ou emplacement', 'Quantité'].map(function (x) { return tdb + x + '</td>'; }).join('') + '</tr>' +
    e.mouvements.slice(-CC_MOUVEMENTS_MONTRES).map(function (x) { return '<tr>' + td + ccQuand_(x.date) + '</td>' + td + esc_(x.doc) + '</td>' + td + esc_(x.tiers) + '</td>' + tdr + ccSigne_(x.q) + '</td></tr>'; }).join('') + '</table>';
  h += e.enCours.length ? '<p>En cours, pas encore validé dans Odoo :</p><ul>' + e.enCours.map(function (x) {
    return '<li><b>' + esc_(x.doc) + '</b>, ' + (x.q < 0 ? (x.partenaire ? 'pour ' : 'vers ') : 'de ') + esc_(x.tiers) + ' : <b>' + ccUnites_(x.q) + '</b> ' + (x.q < 0 ? 'à sortir' : 'à entrer') + ', en préparation depuis le ' + ccQuand_(x.date) + '</li>';
  }).join('') + '</ul>' : '<p>Aucun document en cours sur cet article à cet emplacement.</p>';
  return h + ccPiste_(e, ecart);
}

/* ===================== Mails ===================== */

function ccLigne_(a, v) {
  return '<tr><td style="border:1px solid #ccc;padding:4px 8px;font-weight:bold;background:#f7f5f8">' + a + '</td><td style="border:1px solid #ccc;padding:4px 8px">' + v + '</td></tr>';
}
function ccQuand_(iso) { return dateFr_(iso).replace(' ', ' à '); }
/** « 10 unités », « 1 unité ». */
function ccUnites_(x) { var a = Math.abs(x); return nb_(a) + (a >= 2 ? ' unités' : ' unité'); }
/** Nombre avec son signe : « −10 », « +3 », « 0 ». */
function ccSigne_(x) { return (x < 0 ? '−' : x > 0 ? '+' : '') + nb_(Math.abs(x)); }
function ccTnd_(x) { return (x < 0 ? '−' : x > 0 ? '+' : '') + Math.abs(x).toFixed(3).replace('.', ','); }
/** Phrase de fin : où est la quantité comptée, et ce qui reste à faire par la direction. */
function ccSuite_(c) {
  if (c.mode !== 'reel') return '<p><b>Mode ESSAI : rien n\'a été envoyé dans Odoo.</b> Pour que la quantité comptée y soit remplie, passer le comptage ciblé en RÉEL : page admin, onglet « Comptage ciblé ».</p>';
  if (c.odoo === 'rien') return '<p>Odoo n\'a aucune ligne de stock pour cet article à cet emplacement : rien à remplir.</p>';
  return (c.anomalies.length ? '<p style="color:#c0392b"><b>Anomalie après l\'envoi :</b> l\'appli a relu Odoo et trouvé une différence avec ce qui a été compté. ' +
      c.anomalies.map(esc_).join(' ; ') + '. Ne pas cliquer « Appliquer » sur cet article avant de vérifier.</p>' : '') +
    '<p>La quantité comptée (' + nb_(c.q) + ') est remplie dans Odoo : ' + esc_(CC_MENU_ODOO) + '. Le stock ne change pas tant que la direction n\'a pas cliqué « Appliquer ».</p>';
}
/** L'alerte part même si Odoo ne donne pas l'historique : elle le dit. */
function ccEnqueteDe_(c) {
  try { return ccEnqueteHtml_(ccEnquete_(c.lieu.id, c.pid, c.date), c.ecart); }
  catch (e) { return '<p style="margin-top:16px"><b>Pour l\'investigation</b></p><p>L\'historique des mouvements n\'a pas pu être lu dans Odoo (' + esc_(e.message || e) + ').</p>'; }
}
function ccMail_(m, c) {
  var ref = c.art.ref || c.art.nom, article = (c.art.ref ? '[' + esc_(c.art.ref) + '] ' : '') + esc_(c.art.nom), deux = c.q1 !== null, sens = c.ecart < 0 ? 'en moins' : 'en plus';
  var sujet = c.ecart ? 'Comptage ciblé – ÉCART confirmé : ' + ref + ', ' + ccUnites_(c.ecart) + ' ' + sens + ' ' + c.lieu.ou
    : 'Comptage ciblé – stock confirmé : ' + ref + ', ' + ccUnites_(c.q) + ' ' + c.lieu.ou;
  var titre = c.ecart ? '<p style="font-size:16px;color:#c0392b"><b>Écart confirmé après deux comptages : ' + ccUnites_(c.ecart) + ' ' + sens + '.</b></p>'
    : '<p style="font-size:16px;color:#1f8a4c"><b>Stock confirmé' + (deux ? ' au deuxième comptage' : '') + ' : le comptage est égal au stock d\'Odoo.</b></p>';
  var corps = titre + '<table style="border-collapse:collapse">' + ccLigne_('Article', article) + ccLigne_('Emplacement', esc_(c.lieu.odoo)) +
    ccLigne_('Compté par', esc_(c.par) + ', le ' + ccQuand_(deux ? c.date1 : c.date) + (deux ? ', puis le ' + ccQuand_(c.date) : '')) +
    ccLigne_('Stock Odoo', nb_(c.odoo_q) + (c.reserve ? ' (dont ' + nb_(c.reserve) + ' réservées)' : '')) +
    (deux ? ccLigne_('1er comptage', nb_(c.q1)) + ccLigne_('2e comptage', nb_(c.q)) : ccLigne_('Compté', nb_(c.q))) +
    ccLigne_('Écart', c.ecart ? '<b style="color:#c0392b">' + ccSigne_(c.ecart) + (Math.abs(c.ecart) >= 2 ? ' unités' : ' unité') + '</b>' : '0') +
    (c.ecart ? ccLigne_('Valeur de l\'écart', c.art.cout ? ccTnd_(c.valeur) + ' TND (coût ' + c.art.cout.toFixed(3).replace('.', ',') + ')' : 'coût inconnu') : '') +
    (c.note ? ccLigne_('Note de l\'employé', esc_(c.note)) : '') + '</table>' +
    (c.ecart && deux && c.q1 !== c.q ? '<p><b>Attention :</b> les deux comptages ne donnent pas le même chiffre. Le deuxième est gardé.</p>' : '') +
    (c.ecart ? ccEnqueteDe_(c) : '') + ccSuite_(c);
  MailApp.sendEmail({ to: ccDestinataires_(m), name: c.site === 'lac' ? 'EJEM Inventaire Lac' : 'EJEM Inventaire', subject: (c.mode === 'reel' ? '' : '[ESSAI] ') + sujet,
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">' + corps + '</div>' });
}

/* ===================== Page admin ===================== */

var CC_ADMIN_LIGNES = 100;
/** Mode et derniers comptages ciblés, du plus récent au plus ancien. Un premier comptage resté sans suite garde le statut « attente ». */
function adminCc(cle) {
  admin_(cle);
  var num = function (v) { return v === '' || v === undefined ? null : Number(v); };
  return { mode: ccEssai_() ? 'essai' : 'reel', liste: lire_('ComptagesCibles').slice(-CC_ADMIN_LIGNES).reverse().map(function (x) {
    return { id: x.id, date: x.date || x.date1, lieu: x.lieu, ref: x.ref, nom: x.nom, par: x.par, q1: num(x.q1), q: num(x.q), odoo_q: num(x.odoo_q), ecart: num(x.ecart), valeur: num(x.valeur),
      mode: x.mode, statut: x.statut, odoo: x.odoo, erreur: x.erreur, note: x.note };
  }) };
}
function adminCcAction(cle, quoi, x) {
  admin_(cle);
  if (quoi === 'mode' && (x === 'essai' || x === 'reel')) setReglage_('cc_mode', x);
  else throw new Error('Action inconnue');
  return adminCc(cle);
}

/* ===== Mensuel.gs ===== */
/**
 * Situation mensuelle du dépôt (FOR-LOG-17) : le 27 au soir, un mail et un PDF au dépôt et à emballages@ avec l'inventaire du mois,
 * les BL, les réceptions, le HACCP, les anomalies et les choses à faire (demande de la direction du 28/12/2026).
 *  - Seule l'application compte : un comptage fait à la main est « non compté ».
 *  - Ni prime ni score d'équipe ici : ce mail va à toute l'équipe.
 *  - Lecture seule dans Odoo. Appelé par bilanSecours (17 h 30, tous les jours) ; rattrapé par haccpQuotidien (7 h) si l'envoi a échoué.
 */
var MENSUEL_JOUR = 27;
/** Premier mois envoyé tout seul (réglage « mensuel_debut » pour en choisir un autre). */
var MENSUEL_DEBUT = '2027-01';
var MENSUEL_BUREAU = 'Fares Maazoun', MENSUEL_EQUIPE = 'Équipe dépôt';
var MENSUEL_ROUGE = '#c0392b', MENSUEL_ORANGE = '#b85c00', MENSUEL_VERT = '#1e7d4f';

/* ===================== Envoi ===================== */

/** À partir du 27, une seule fois par mois. Si Odoo ne répond pas le 27, on attend le lendemain ; ensuite le rapport part sans ses chiffres. */
function mensuelAuto_(now) {
  var mois = moisDe_(now), jour = jourDuMois_(now);
  if (jour < MENSUEL_JOUR || mois < reglage_('mensuel_debut', MENSUEL_DEBUT) || reglage_('mensuel_dernier', '') === mois) return false;
  var avant = HACCP_HORLOGE;
  HACCP_HORLOGE = now.toISOString();
  try {
    var d = chiffresMensuel_(mois, now);
    if (d.panne && jour === MENSUEL_JOUR) return false;
    mailMensuel_(d);
  } finally { HACCP_HORLOGE = avant; }
  setReglage_('mensuel_dernier', mois);
  return true;
}

function mailMensuel_(d) {
  var n = d.zones.faites, a = actionsMensuel_(d).length, s = function (x) { return x > 1 ? 's' : ''; };
  mailDepot_('Situation du dépôt, ' + d.libelle + ' : ' + n + ' zone' + s(n) + ' sur ' + d.zones.total + ' comptée' + s(n) + ', ' + a + ' chose' + s(a) + ' à faire', corpsMensuel_(d), [pdfMensuel_(d)], 'EJEM Stock');
}

/* ===================== Chiffres ===================== */

function chiffresMensuel_(mois, now) {
  var iso = now.toISOString(), ctl = derniersControles_(), d = { mois: mois, libelle: moisFr_(mois), now: iso, panne: false };
  var ci = compteurInventaire_(mois);
  d.zones = { faites: ci.faites, total: ci.total };
  d.inventaire = EMPLACEMENTS.map(function (z) { return emplacementMensuel_(z, mois, ci.zones.filter(function (x) { return x.code === z.code; })); });
  d.cibles = ciblesMensuel_(mois);
  d.haccp = haccpMensuel_(mois);
  d.prestataires = Object.keys(HACCP_PRESTA).map(etatPassages_);

  var depuis = utcOdoo_(new Date(mois + '-01T00:00:00Z').getTime() - 86400000), fin = ['date_done', '<', utcOdoo_(iso)], lus;
  try {
    lus = odooLot_([
      ['stock.picking', 'search_read', [domaineBL_().concat([['state', '=', 'done'], ['date_done', '>=', depuis], fin])], { fields: ['name', 'partner_id', 'date_done'], order: 'date_done asc' }],
      ['stock.picking', 'search_read', [[['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['state', '=', 'done'], ['date_done', '>=', depuis], fin]], { fields: ['name', 'partner_id', 'date_done', 'origin', 'return_id'], order: 'date_done asc' }],
      ['stock.quant', 'search_read', [[['location_id', 'in', EMPLACEMENTS.map(function (z) { return z.id; })], ['inventory_quantity_set', '=', true]]], { fields: ['product_id', 'location_id', 'inventory_quantity', 'quantity'] }],
      ['quality.alert', 'search_read', [[['create_date', '<', utcOdoo_(iso)], ['stage_id.done', '=', false]]], { fields: ['name', 'stage_id', 'create_date'], order: 'create_date asc' }]
    ]);
  } catch (e) { lus = null; }
  var lu = function (i) { try { return lu_(lus[i]); } catch (e) { d.panne = true; return null; } };
  var duMois = function (l) { return l && l.filter(function (p) { return moisDe_(isoOdoo_(p.date_done)) === mois; }).sort(function (a, b) { return a.date_done < b.date_done ? -1 : 1; }); };
  var bl = duMois(lu(0)), rec = duMois(lu(1)), quants = lu(2), alertes = lu(3);
  d.bl = blMensuel_(mois, now, ctl, bl, rec);
  d.receptions = receptionsMensuel_(mois, rec);
  d.nonAppliques = (quants || []).map(function (q) {
    var nom = String(q.product_id[1]), ref = nom.match(/^\[([^\]]+)\]/);
    return { pid: q.product_id[0], loc: q.location_id[0], ref: ref ? ref[1] : nom.slice(0, 40), compte: Number(q.inventory_quantity), odoo: Number(q.quantity) };
  });
  d.alertes = (alertes || []).map(function (a) { return { nom: a.name, etape: Array.isArray(a.stage_id) ? a.stage_id[1] : '' }; });
  return d;
}

/** Un emplacement : zones restantes, qui a compté, résultat du dernier inventaire envoyé (jamais un inventaire annulé ou en essai). */
function emplacementMensuel_(z, mois, zones) {
  var reste = zones.filter(function (x) { return !x.fait; }).map(function (x) { return x.zone; });
  var invs = lire_('Inventaires').filter(function (i) { return i.emplacement === z.code && i.statut !== 'annule' && !essaiSs3_(i); });
  var finis = invs.filter(function (i) { return i.statut === 'termine' && i.fin && moisDe_(i.fin) === mois; }).sort(function (a, b) { return a.fin < b.fin ? 1 : -1; }), vus = {}, garde = [];
  // Du plus récent au plus ancien : chaque zone une seule fois, et rien avant le dernier inventaire total.
  var causes = decisions_();   // cause déjà choisie dans l'admin (Scores.gs) : plus rien à expliquer
  finis.some(function (i) {
    if ((i.type || 'total') !== 'zone') { garde.push(i); return true; }
    if (!vus[i.zones]) { vus[i.zones] = true; garde.push(i); }
    return false;
  });
  var ids = {}, par = {}, justes = recomptesJustes_(z.id);
  (garde.length ? garde : invs).forEach(function (i) { ids[i.id] = true; });
  lire_('Parts').filter(function (p) { return ids[p.inventaire_id] && p.statut === 'terminee' && p.fin && moisDe_(p.fin) === mois; })
    .forEach(function (p) { (par[p.zone] = par[p.zone] || []).push(String(p.nom).split(' → ').join(' et ')); });
  var r = { code: z.code, lib: libelleEmp_(z.code), zones: zones.map(function (x) { return x.zone; }), reste: reste, unite: z.unite, palettes: 0, attendu: 0, ecarts: [], manquants: [], nbEcarts: 0, nbManquants: 0, expliques: 0, retrouves: 0, justes: 0,
    date: zones.map(function (x) { return x.date; }).sort().pop() || '',
    par: zones.filter(function (x) { return par[x.zone]; }).map(function (x) { return par[x.zone].filter(function (n, i, l) { return l.indexOf(n) === i; }).join(' et ') + (zones.length > 1 ? ' (' + x.zone + ')' : ''); }).join(', ') };
  garde.forEach(function (i) {
    var c = lacJson_(i.recap, {}), nb = c.nb || {}, n = function (k) { return nb[k] === undefined ? (c[k] || []).length : Number(nb[k]); };
    r.palettes += Number(i.palettes || 0); r.attendu += Number(i.attendu || 0);
    var marque = function (x) { x.explique = !!(causes[i.id + ':' + x.pid] || {}).cause; x.juste = (justes[x.pid] || '') > i.fin; return x; };
    var e = (c.ecarts || []).concat(c.hors || []).map(marque), m = (c.manquants || []).map(marque);
    r.ecarts = r.ecarts.concat(e); r.manquants = r.manquants.concat(m);
    // Recompté juste depuis : un introuvable est retrouvé ; un écart n'attend plus que sa cause.
    r.expliques += e.filter(function (x) { return x.explique; }).length; r.retrouves += m.filter(function (x) { return x.explique || x.juste; }).length;
    r.justes += e.filter(function (x) { return x.juste && !x.explique; }).length;
    r.nbEcarts += n('ecarts') + n('hors'); r.nbManquants += n('manquants');
  });
  r.etat = reste.length === zones.length ? 'non' : reste.length ? 'partiel' : garde.length ? 'compte' : 'a_terminer';
  r.fini = garde.length > 0;
  return r;
}
/** Articles d'un emplacement dont le dernier comptage ciblé est juste : {pid: date}. Le score les a déjà rendus. */
function recomptesJustes_(loc) {
  var der = {}, r = {};
  ciblesDepot_().forEach(function (c) { if (Number(c.loc) === Number(loc) && (!der[c.pid] || der[c.pid].date <= c.date)) der[c.pid] = c; });
  Object.keys(der).forEach(function (p) { if (der[p].statut === 'conforme') r[p] = der[p].date; });
  return r;
}
function libelleEmp_(code) { return code === 'SS2BIS' ? 'SS2 BIS' : code; }

/** Comptages ciblés du dépôt, le dernier de chaque article : un écart recompté conforme est réglé. */
function ciblesMensuel_(mois) {
  var der = {};
  lire_('ComptagesCibles').filter(function (x) { return x.site === 'depot' && x.mode === 'reel' && moisDe_(x.date1 || x.date) === mois; }).forEach(function (x) {
    var k = x.loc + '|' + x.pid, d = x.date || x.date1;
    if (!der[k] || (der[k].date || der[k].date1) <= d) der[k] = x;
  });
  var l = Object.keys(der).map(function (k) { return der[k]; }), de = function (s) { return l.filter(function (x) { return x.statut === s; }); };
  var causes = decisions_();
  return { articles: l.length, conformes: de('conforme').length, ecarts: de('ecart').map(function (x) { return Object.assign({}, x, { explique: !!(causes['CC:' + x.id] || {}).cause }); }), attente: de('attente') };
}

function haccpMensuel_(mois) {
  var pts = campagne_(mois).points.filter(function (p) { return p.iso; }), prises = pts.filter(function (p) { return p.statut === 'a' || p.statut === 'v'; });
  var toutes = lire_('HaccpAnomalies').filter(function (a) { return a.genre !== 'tache'; }), du = toutes.filter(function (a) { return moisDe_(a.date) === mois; });
  var ouverts = lire_('HaccpAnomalies').filter(function (a) { return a.statut === 'open'; }).map(anoTel_), anos = ouverts.filter(function (a) { return a.genre !== 'tache'; });
  return { photos: prises.length, total: pts.length, manque: pts.filter(function (p) { return prises.indexOf(p) < 0; }).map(function (p) { return p.groupe + ' – ' + p.libelle; }),
    signalees: du.length, corrigees: du.filter(function (a) { return a.corrige_le; }).length, ouvertes: anos, retard: anos.filter(function (a) { return a.retard; }).length,
    taches: ouverts.filter(function (a) { return a.genre === 'tache'; }) };
}

function taux_(n, t) { return t ? Math.round(n / t * 1000) / 10 : null; }

/** BL du mois depuis le premier jour de pointage. Mêmes règles que le score (Scores.gs) : un BL du jour peut encore être pointé, un BL revenu dans les 2 jours est annulé. */
function blMensuel_(mois, now, ctl, bl, rec) {
  var debut = debutPointage_(ctl), cib = cibles_(), pointeU = 0, scanU = 0;
  var r = { cible: cibleA_(cib.k1, now.toISOString()), cibleScan: cibleA_(cib.k3, now.toISOString()), depuis: debut > mois + '-01' ? debut : mois + '-01' };
  var c = Object.keys(ctl).map(function (k) { return ctl[k]; }).filter(function (x) { return x.fin && moisDe_(x.fin) === mois; });
  c.forEach(function (x) { lacJson_(x.lignes, []).forEach(function (l) { var u = Number(l.pointeU || 0); pointeU += u; scanU += u - Math.min(u, Number(l.manU || 0)); }); });
  r.controles = c.length; r.scan = taux_(scanU, pointeU);
  r.nonConformes = c.filter(function (x) { return x.statut !== 'conforme'; }).map(function (x) { return x.bl; });
  r.bloques = blBloques_(derniersControles_(true), now).map(function (x) { return x.bl; });
  if (!bl || !rec) return r;
  var rendus = {}, auj = jourBilan_(now); rec.forEach(function (p) { if (m2o_(p.return_id)) rendus[m2o_(p.return_id)] = isoOdoo_(p.date_done); });
  var annule = function (p) { return !!rendus[p.id] && joursCal_(isoOdoo_(p.date_done), rendus[p.id]) <= 2; };
  bl = bl.filter(function (p) { var j = jourBilan_(isoOdoo_(p.date_done)); return debut && j >= debut && (j < auj || ctl[p.id]); });
  var sans = bl.filter(function (p) { return !ctl[p.id]; }), client = function (p) { return Array.isArray(p.partner_id) ? p.partner_id[1] : ''; }, noms = function (f) { return sans.filter(f).map(function (p) { return p.name; }); };
  r.valides = bl.length; r.pointes = bl.length - sans.length; r.taux = taux_(r.pointes, r.valides);
  r.retours = noms(function (p) { return annule(p); });
  r.internes = noms(function (p) { return !annule(p) && blInterne_(client(p)); });
  r.clients = noms(function (p) { return !annule(p) && !blInterne_(client(p)); });
  return r;
}

/** Réceptions fournisseurs du mois (hors retours) depuis la première fiche. */
function receptionsMensuel_(mois, rec) {
  var fiches = lire_('Receptions').filter(function (f) { return f.fin; }), debut = fiches.map(function (f) { return f.fin; }).sort()[0];
  debut = debut ? jourBilan_(debut) : '';
  var du = fiches.filter(function (f) { return moisDe_(f.fin) === mois; }), notes = du.filter(function (f) { return f.score !== '' && f.score !== undefined && f.score !== null; }).map(function (f) { return Number(f.score); });
  var r = { depuis: debut > mois + '-01' ? debut : mois + '-01', fiches: notes.length, ok70: notes.filter(function (n) { return n >= SEUIL_RECEPTION_CONFORME; }).length,
    score: notes.length ? Math.round(notes.reduce(function (a, b) { return a + b; }, 0) / notes.length * 10) / 10 : null };
  if (!rec) return r;
  rec = rec.filter(function (p) { return !m2o_(p.return_id) && debut && jourBilan_(isoOdoo_(p.date_done)) >= debut && !/^retour/i.test(String(p.origin || '')) && !blInterne_(Array.isArray(p.partner_id) ? p.partner_id[1] : ''); });
  var parRec = {};
  fiches.forEach(function (f) { if (f.reception_id) parRec[f.reception_id] = (parRec[f.reception_id] || 0) + 1; });
  // La règle « avec ou sans fiche » est celle du score (sansFiche_, Scores.gs) : le mail et le score donnent la même liste.
  var x = sansFiche_({ rec: rec.map(function (p) { return { id: p.id, n: p.name, f: Array.isArray(p.partner_id) ? String(p.partner_id[1]) : '', fid: m2o_(p.partner_id), d: isoOdoo_(p.date_done) }; }) });
  r.sans = x.manque.concat(x.afaire).sort(function (a, b) { return a.d < b.d ? -1 : 1; }).map(function (p) { return { nom: p.ns.join(', '), fournisseur: p.f, date: p.d, tard: !!parRec[p.id] }; });
  r.total = x.livraisons.length; r.avec = r.total - r.sans.length; r.taux = taux_(r.avec, r.total);
  r.doubles = rec.filter(function (p) { return parRec[p.id] > 1; }).map(function (p) { return { nom: p.name, n: parRec[p.id] }; });
  return r;
}

/* ===================== Anomalies et choses à faire ===================== */

function nbM_(x) { return nb_(x).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0'); }
/** « 3 zones », « 1 zone » : le s suit chaque mot marqué d'un *. */
function plur_(n, t) { return n + ' ' + t.replace(/\*/g, n > 1 ? 's' : ''); }
/** Les premiers, puis « et N autres ». total : le vrai nombre quand la liste a été coupée. */
function liste_(l, max, total) { var n = Math.max(total || 0, l.length), v = l.slice(0, max); return v.join(', ') + (n > v.length ? (v.length ? ' et ' : '') + plur_(n - v.length, 'autre*') : ''); }
function ecartsTexte_(l, max, total) { return liste_(l.map(function (e) { return e.ref + ' : compté ' + nbM_(e.compteU) + ', Odoo ' + nbM_(e.odooU); }), max, total); }

/** Comptages remplis dans Odoo et pas appliqués, avec écart, qui ne sont pas déjà cités avec leur inventaire ou leur comptage ciblé. */
function aRecompterMensuel_(d) {
  var cites = {};
  d.inventaire.forEach(function (e) { var z = EMPLACEMENTS.filter(function (x) { return x.code === e.code; })[0]; e.ecarts.forEach(function (x) { cites[z.id + '|' + x.pid] = true; }); });
  d.cibles.ecarts.forEach(function (x) { cites[x.loc + '|' + x.pid] = true; });
  return d.nonAppliques.filter(function (x) { return x.compte !== x.odoo && !cites[x.loc + '|' + x.pid]; });
}

/** « Recompté juste depuis : … », ou rien. */
function justesMensuel_(l) { var j = l.filter(function (x) { return x.juste; }).map(function (x) { return x.ref; }); return j.length ? ' ' + plur_(j.length, 'recompté* juste*').replace(/^1 r/, 'R').replace(/^(\d+) r/, 'Déjà $1 r') + ' depuis : ' + liste_(j, 5) + '.' : ''; }

/** [{domaine, grave, titre, detail}], l'inventaire en premier. */
function anomaliesMensuel_(d) {
  var l = [], a = function (domaine, grave, titre, detail) { l.push({ domaine: domaine, grave: grave, titre: titre, detail: detail }); };
  d.inventaire.forEach(function (e) {
    if (e.reste.length) a('Inventaire', true, e.lib + ' : ' + plur_(e.reste.length, 'zone* non comptée* dans l’appli'), 'Zone' + (e.reste.length > 1 ? 's ' : ' ') + e.reste.join(', ') + '. Seul un comptage dans l’appli compte.');
    if (e.etat === 'a_terminer') a('Inventaire', true, e.lib + ' : inventaire pas terminé', 'Toutes les zones sont comptées, mais l’inventaire n’a pas été envoyé.');
    if (e.nbEcarts) a('Stock', false, e.lib + ' : ' + plur_(e.nbEcarts, 'écart*') + ' au 2e comptage', ecartsTexte_(e.ecarts, 5, e.nbEcarts) + '.' + justesMensuel_(e.ecarts));
    if (e.nbManquants) a('Stock', false, e.lib + ' : ' + plur_(e.nbManquants, 'article* introuvable*'), liste_(e.manquants.map(function (x) { return x.ref + ' (Odoo ' + nbM_(x.odooU) + ')'; }), 5, e.nbManquants) + '.' + justesMensuel_(e.manquants));
  });
  d.cibles.ecarts.forEach(function (x) { a('Stock', true, x.ref + ' : écart au comptage ciblé', 'Le ' + dateCourte_(x.date) + ', compté ' + nbM_(x.q) + ', Odoo ' + nbM_(x.odoo_q) + '.'); });
  var rec = aRecompterMensuel_(d);
  if (rec.length) a('Stock', true, plur_(rec.length, 'comptage*') + ' avec écart pas appliqué' + (rec.length > 1 ? 's' : '') + ' dans Odoo', ecartsTexte_(rec.map(function (x) { return { ref: x.ref, compteU: x.compte, odooU: x.odoo }; }), 6) + '. Le stock a pu bouger depuis le comptage.');
  var b = d.bl;
  if (b.clients && b.clients.length) a('BL', true, plur_(b.clients.length, 'BL client* sorti*') + ' sans pointage', liste_(b.clients, 12) + '.');
  if (b.nonConformes.length) a('BL', true, plur_(b.nonConformes.length, 'BL non conforme*') + ' au contrôle', liste_(b.nonConformes, 12) + '.');
  if (b.bloques.length) a('BL', false, plur_(b.bloques.length, 'chargement* bloqué*') + ' pour manque', liste_(b.bloques, 12) + '.');
  if (b.scan !== null && b.cibleScan !== null && b.scan < b.cibleScan) a('BL', false, 'Cartons peu scannés', nb_(b.scan) + ' % des unités scannées, le reste tapé à la main. Cible : ' + nb_(b.cibleScan) + ' %.');
  var r = d.receptions;
  if (r.sans && r.sans.length) a('Réception', false, plur_(r.sans.length, 'réception*') + ' fournisseurs sans fiche à temps', liste_(r.sans.map(function (x) { return x.fournisseur + ' (' + x.nom + ')'; }), 10) + '.');
  if (r.doubles && r.doubles.length) a('Réception', false, 'Plusieurs fiches sur la même réception', liste_(r.doubles.map(function (x) { return x.nom + ' (' + x.n + ' fiches)'; }), 8) + '. Rattachement à vérifier.');
  var h = d.haccp;
  if (h.manque.length) a('HACCP', true, plur_(h.manque.length, 'photo* de propreté manquante*'), liste_(h.manque, 8) + '.');
  if (h.ouvertes.length) a('HACCP', h.retard > 0, plur_(h.ouvertes.length, 'anomalie* ouverte*') + (h.retard ? ', dont ' + h.retard + ' en retard' : ''), liste_(h.ouvertes.map(function (x) { return x.zone + ' : ' + x.note; }), 5) + '.');
  d.prestataires.filter(function (p) { return p.retard; }).forEach(function (p) { a('HACCP', true, p.court + ' : passage en retard', p.echeance ? 'Attendu le ' + dateIso_(p.echeance) + '.' : 'Aucun passage enregistré dans l’appli.'); });
  if (d.alertes.length) a('Qualité', false, plur_(d.alertes.length, 'alerte* ouverte*') + ' dans Odoo', liste_(d.alertes.map(function (x) { return x.nom + ' (' + x.etape + ')'; }), 8) + '.');
  var inv = function (x) { return x.domaine === 'Inventaire'; };
  return l.filter(inv).concat(l.filter(function (x) { return !inv(x); }));
}

/** [{action, qui, pour}], de la plus urgente à la règle de tous les jours. */
function actionsMensuel_(d) {
  var l = [], now = new Date(d.now), dimanche = function (x) { return Utilities.formatDate(x, TZ, 'u') === '7'; };
  var dans = function (j) { var x = new Date(now.getTime() + j * 86400000); return dimanche(x) ? new Date(x.getTime() + 86400000) : x; };
  var finMois = new Date(finDuMois_(d.mois) + 'T12:00:00Z'); if (dimanche(finMois)) finMois = new Date(finMois.getTime() - 86400000);
  // Le mois finit dans moins de 2 jours : compter devient l'inventaire du mois suivant.
  var compter = joursCal_(now, finMois) >= 2 ? finMois : new Date(new Date(finDuMois_(d.mois) + 'T12:00:00Z').getTime() + MENSUEL_JOUR * 86400000);
  var a = function (quand, qui, action) { l.push({ ordre: quand === 'Chaque jour' ? '9' : quand === 'En retard' ? '0' : jourBilan_(quand), action: action, qui: qui, pour: typeof quand === 'string' ? quand : dateCourte_(quand).slice(0, 5) }); };
  var h = d.haccp, b = d.bl, r = d.receptions, sansEcart = d.nonAppliques.filter(function (x) { return x.compte === x.odoo; }), rec = aRecompterMensuel_(d);
  if (h.manque.length) a(jourDuMois_(now) > HACCP_LIMITE ? 'En retard' : new Date(d.mois + '-' + HACCP_LIMITE + 'T12:00:00Z'), MENSUEL_EQUIPE, 'Prendre les photos de propreté manquantes (' + h.manque.length + ')');
  if (h.ouvertes.length) a(h.retard ? 'En retard' : new Date(h.ouvertes.map(function (x) { return x.echeance; }).sort()[0]), MENSUEL_EQUIPE, 'Corriger et photographier les anomalies HACCP ouvertes (' + h.ouvertes.length + ')');
  if (h.taches.length) a(h.taches.some(function (x) { return x.retard; }) ? 'En retard' : new Date(h.taches.map(function (x) { return x.echeance; }).sort()[0]), MENSUEL_EQUIPE, 'Faire les choses demandées dans « À faire » (' + h.taches.length + ') : ' + liste_(h.taches.map(function (x) { return x.zone + ', ' + x.note; }), 3));
  d.prestataires.filter(function (p) { return p.retard; }).forEach(function (p) { a('En retard', CHEF_DE_SITE, 'Faire passer le prestataire ' + p.court.toLowerCase() + ' et enregistrer son passage'); });
  if (rec.length) a(dans(2), CHEF_DE_SITE, 'Recompter ' + liste_(rec.map(function (x) { return x.ref; }), 6) + ' : le chiffre compté et celui d’Odoo sont différents');
  d.cibles.ecarts.filter(function (x) { return !x.explique; }).forEach(function (x) { a(dans(2), CHEF_DE_SITE, 'Chercher la cause de l’écart sur ' + x.ref + ' (compté ' + nbM_(x.q) + ', Odoo ' + nbM_(x.odoo_q) + ')'); });
  if (d.cibles.attente.length) a(dans(2), CHEF_DE_SITE, 'Faire le 2e comptage de ' + liste_(d.cibles.attente.map(function (x) { return x.ref; }), 6));
  // Au-delà de 3 jours, la marchandise est rangée : une fiche remplie après coup ne prouve plus rien.
  var recentes = (r.sans || []).filter(function (x) { return !x.tard && joursCal_(x.date, now) <= 3; });
  if (recentes.length) a(dans(2), MENSUEL_EQUIPE, 'Remplir la fiche de réception de ' + liste_(recentes.map(function (x) { return x.fournisseur + ' (' + x.nom + ')'; }), 5));
  if (b.bloques.length) a(dans(2), MENSUEL_EQUIPE, 'Terminer les chargements bloqués : ' + liste_(b.bloques, 6));
  d.inventaire.forEach(function (e) {
    if (e.etat === 'a_terminer') a(dans(1), CHEF_DE_SITE, 'Terminer l’inventaire du ' + e.lib + ' dans l’appli');
    var ne = e.nbEcarts - e.expliques - e.justes, nm = e.nbManquants - e.retrouves, noms = function (l, f) { return l.filter(function (x) { return !x.explique && f(x); }).map(function (x) { return x.ref; }); }, refs = function (l) { return noms(l, function (x) { return !x.juste; }); };
    if (ne) a(dans(3), CHEF_DE_SITE, 'Expliquer ' + (ne > 1 ? 'les ' + ne + ' écarts' : 'l’écart') + ' du ' + e.lib + ' : ' + liste_(refs(e.ecarts), 5, ne));
    if (e.justes) a(dans(3), CHEF_DE_SITE, 'Donner la cause ' + (e.justes > 1 ? 'des ' + e.justes + ' écarts' : 'de l’écart') + ' du ' + e.lib + ', recompté' + s_(e.justes) + ' juste' + s_(e.justes) + ' : ' + liste_(noms(e.ecarts, function (x) { return x.juste; }), 5, e.justes));
    if (nm) a(dans(3), CHEF_DE_SITE, 'Retrouver ' + (nm > 1 ? 'les ' + nm + ' articles introuvables' : 'l’article introuvable') + ' du ' + e.lib + ' : ' + liste_(refs(e.manquants), 5, nm));
    if (e.reste.length) a(compter, MENSUEL_EQUIPE, 'Compter ' + (e.reste.length > 1 ? 'les ' + e.reste.length + ' zones' : 'la zone ' + e.reste[0]) + ' du ' + e.lib + ' dans l’appli, pas sur papier');
  });
  if (sansEcart.length) a(dans(3), MENSUEL_BUREAU, 'Appliquer dans Odoo ' + plur_(sansEcart.length, 'comptage*') + ' sans écart : ' + liste_(sansEcart.map(function (x) { return x.ref; }), 5));
  if (b.clients && b.clients.length) a('Chaque jour', MENSUEL_EQUIPE, 'Pointer chaque BL client avant le départ du camion');
  return l.map(function (x, i) { x.i = i; return x; }).sort(function (x, y) { return x.ordre < y.ordre ? -1 : x.ordre > y.ordre ? 1 : x.i - y.i; });
}

/* ===================== Mail et PDF ===================== */

function gras_(t, c) { return '<b style="color:' + c + '">' + esc_(t) + '</b>'; }
function couleurTaux_(v, cible) { return v === null || v === undefined ? '#666' : v >= (cible === null || cible === undefined ? 100 : cible) ? MENSUEL_VERT : v >= 60 ? MENSUEL_ORANGE : MENSUEL_ROUGE; }
var MENSUEL_PANNE = 'Odoo n’a pas répondu : certains chiffres manquent dans ce rapport.';

/** Les 5 chiffres du haut : [valeur, libellé, précision, couleur]. */
function tuilesMensuel_(d) {
  var b = d.bl, r = d.receptions, h = d.haccp, z = d.zones, manque = d.inventaire.filter(function (e) { return e.reste.length; }).map(function (e) { return e.lib; });
  return [
    [z.faites + ' / ' + z.total, 'zones comptées', manque.length ? 'manque : ' + manque.join(', ') : 'tout est compté', z.faites === z.total ? MENSUEL_VERT : MENSUEL_ROUGE],
    [b.taux === null || b.taux === undefined ? '–' : nb_(b.taux) + ' %', 'BL pointés', b.valides === undefined ? 'Odoo n’a pas répondu' : b.pointes + ' sur ' + b.valides + (b.cible === null ? '' : ', cible ' + nb_(b.cible) + ' %'), couleurTaux_(b.taux, b.cible)],
    [r.taux === null || r.taux === undefined ? '–' : nb_(r.taux) + ' %', 'réceptions avec fiche à temps', r.total === undefined ? 'Odoo n’a pas répondu' : r.avec + ' sur ' + r.total, couleurTaux_(r.taux, null)],
    [h.photos + ' / ' + h.total, 'photos de propreté', 'limite le ' + HACCP_LIMITE, h.photos === h.total ? MENSUEL_VERT : MENSUEL_ROUGE],
    [String(h.ouvertes.length), 'anomalies HACCP ouvertes', h.retard ? h.retard + ' en retard' : 'sur ' + h.signalees + ' ce mois', h.retard ? MENSUEL_ROUGE : h.ouvertes.length ? MENSUEL_ORANGE : MENSUEL_VERT]
  ];
}

function etatEmpMensuel_(e) {
  if (e.etat === 'non') return gras_('Non compté dans l’appli', MENSUEL_ROUGE);
  if (e.etat === 'partiel') return gras_('Reste ' + e.reste.join(', '), MENSUEL_ROUGE);
  if (e.etat === 'a_terminer') return gras_('Compté, à terminer', MENSUEL_ORANGE);
  var ne = e.nbEcarts - e.expliques - e.justes, nm = e.nbManquants - e.retrouves;
  return ne ? gras_('Compté, ' + plur_(ne, 'écart*') + ' à expliquer', MENSUEL_ORANGE) : nm ? gras_('Compté, ' + plur_(nm, 'article*') + ' à retrouver', MENSUEL_ORANGE) : gras_(e.justes ? 'Compté, ' + plur_(e.justes, 'écart* recompté* juste*') : 'Compté', MENSUEL_VERT);
}

function pdfMensuel_(d) {
  var essai = hEssai_(), b = d.bl, r = d.receptions, h = d.haccp, c = d.cibles;
  var tab = function (t, l, w) { return '<table><colgroup>' + w.map(function (x) { return '<col style="width:' + x + '%">'; }).join('') + '</colgroup><thead><tr>' + t.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr></thead>' +
    l.map(function (x) { return '<tr>' + x.map(function (y) { return '<td>' + y + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>'; };
  var dh = function (iso) { return dateFr_(iso).slice(0, 5) + ' à ' + dateFr_(iso).slice(11).replace(':', 'h'); };
  var css = '*{-webkit-print-color-adjust:exact}body{font:9.4pt/1.36 Arial,sans-serif;color:#222}h1{font-size:16pt;color:#714B67;margin:0 0 8px}h2{font-size:12.5pt;color:#714B67;margin:12px 0 4px;page-break-after:avoid}' +
    'table{border-collapse:collapse;width:100%}th,td{border:1px solid #d5ccd2;padding:3.5px 6px;text-align:left;vertical-align:top}th{background:#f2edf1;font-size:9pt;color:#222}p{margin:5px 0}.t td{border-top-width:4px;width:20%;padding:7px 8px}.t b{font-size:17pt}.t small{color:#555}';
  var situation = [
    ['<b>Pointage des BL</b><br>depuis le ' + dateIso_(b.depuis).slice(0, 5), (b.valides === undefined ? 'BL validés : Odoo n’a pas répondu.' :
      plur_(b.pointes, 'BL pointé*') + ' sur ' + plur_(b.valides, 'validé*') + (b.valides - b.pointes ? '. Sans pointage : ' + plur_(b.clients.length, 'BL client*') + ', ' + plur_(b.internes.length, 'BL interne*') + ' et ' + plur_(b.retours.length, 'BL annulé*') + ' par un retour' : '') + '.') +
      '<br>' + plur_(b.controles - b.nonConformes.length, 'BL conforme*') + ' sur ' + plur_(b.controles, 'contrôlé*') + '. ' + (b.bloques.length ? plur_(b.bloques.length, 'chargement* bloqué*') + ' pour manque.' : 'Aucun chargement bloqué en ce moment.')],
    ['<b>Réceptions</b><br>depuis le ' + dateIso_(r.depuis).slice(0, 5), (r.total === undefined ? 'Réceptions validées : Odoo n’a pas répondu.' : plur_(r.total, 'réception*') + ' fournisseurs, ' + r.avec + ' avec fiche à temps.') +
      (r.fiches ? ' Note moyenne des fiches (' + r.fiches + ') : ' + nb_(r.score) + ' %, dont ' + r.ok70 + ' à ' + SEUIL_RECEPTION_CONFORME + ' % ou plus.' : ' Aucune fiche notée ce mois.')],
    ['<b>HACCP</b>', plur_(h.photos, 'photo*') + ' sur ' + h.total + ' (limite le ' + HACCP_LIMITE + '). ' + plur_(h.signalees, 'anomalie* signalée*') + ' ce mois, ' + plur_(h.corrigees, 'corrigée*') + '. Encore ouvertes : ' + h.ouvertes.length + (h.retard ? ', dont ' + h.retard + ' en retard' : '') + '.'],
    ['<b>Prestataires</b>', d.prestataires.map(function (p) { return esc_(p.court) + ' : ' + (p.dernier ? 'dernier passage le ' + dateIso_(p.dernier) + ', prochain le ' + dateIso_(p.echeance) + '.' : 'aucun passage enregistré.'); }).join('<br>')]];
  var anos = anomaliesMensuel_(d), acts = actionsMensuel_(d);
  var html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' + stylePdf_('mensuel', '', essai) + css + '</style></head><body>' + bandeauEssai_(essai) +
    '<h1>Situation du dépôt, ' + esc_(d.libelle) + '</h1>' + (d.panne ? '<p>' + gras_(MENSUEL_PANNE, MENSUEL_ROUGE) + '</p>' : '') +
    '<table class="t"><tr>' + tuilesMensuel_(d).map(function (x) { return '<td style="border-top-color:' + x[3] + '">' + gras_(x[0], x[3]) + '<br><strong>' + esc_(x[1]) + '</strong><br><small>' + esc_(x[2]) + '</small></td>'; }).join('') + '</tr></table>' +
    '<h2>1. Inventaire du mois (limite : le ' + INVENTAIRE_LIMITE + ')</h2>' +
    tab(['Emplacement', 'Dernier comptage', 'Compté par', 'Résultat', 'État'], d.inventaire.map(function (e) {
      return ['<b>' + esc_(e.lib) + '</b><br>' + esc_(e.zones.join(', ')), e.date ? dh(e.date) : '–', esc_(e.par) || '–',
        e.fini ? nbM_(e.palettes) + ' ' + (e.unite === 'unite' ? 'articles' : 'palettes') + ' sur ' + nbM_(e.attendu) + '<br>' + plur_(e.nbEcarts, 'écart*') + (e.nbManquants ? ', ' + plur_(e.nbManquants, 'article* introuvable*') : '') : e.etat === 'non' ? 'Aucun comptage dans l’appli' : 'Inventaire pas encore envoyé',
        etatEmpMensuel_(e)];
    }), [17, 14, 27, 23, 19]) +
    '<p><b>Comptages ciblés au dépôt :</b> ' + (c.articles ? plur_(c.articles, 'article*') + ' : ' + plur_(c.conformes, 'conforme*') + ', ' + plur_(c.ecarts.length, 'écart* confirmé*') + ', ' + plur_(c.attente.length, 'deuxième* comptage*') + ' à faire.' : 'aucun ce mois.') + '</p>' +
    '<h2>2. BL, réceptions et HACCP</h2>' + tab(['Sujet', 'Situation'], situation, [20, 80]) +
    '<h2>3. Anomalies</h2>' + (anos.length ? tab(['Domaine', 'Anomalie', 'Détail'], anos.map(function (x) { return [gras_(x.domaine, x.grave ? MENSUEL_ROUGE : MENSUEL_ORANGE), esc_(x.titre), esc_(x.detail)]; }), [11, 30, 59]) : '<p>Aucune anomalie.</p>') +
    '<h2>4. Choses à faire</h2>' + (acts.length ? tab(['', 'Action', 'Qui', 'Pour le'], acts.map(function (x, i) { return ['<b>' + (i + 1) + '</b>', esc_(x.action), esc_(x.qui), '<b>' + esc_(x.pour) + '</b>']; }), [4, 60, 22, 14]) : '<p>Rien à faire.</p>') +
    '<p style="color:#555;font-size:8.5pt;margin-top:10px">Sources : appli EJEM Stock et Odoo, du 1er du mois au ' + dateFr_(d.now) + '. Un BL, une réception ou un comptage fait hors de l’appli compte comme non fait. Les derniers jours du mois sont dans le journal de bord, envoyé le 1er.</p></body></html>';
  return Utilities.newBlob(html, 'text/html', 'situation.html').getAs('application/pdf').setName('Situation-depot-' + d.mois + (essai ? '-ESSAI' : '') + '.pdf');
}

function corpsMensuel_(d) {
  var anos = anomaliesMensuel_(d), acts = actionsMensuel_(d), t = tuilesMensuel_(d);
  var graves = anos.filter(function (x) { return x.grave; }).concat(anos.filter(function (x) { return !x.grave; }));
  var h3 = function (x) { return '<h3 style="color:#714B67;margin:18px 0 6px">' + x + '</h3>'; }, li = function (x) { return '<li style="margin:5px 0">' + x + '</li>'; };
  var plus = function (n, max) { return n > max ? '<p style="margin:4px 0 0 22px;color:#555">Et ' + plur_(n - max, 'autre*') + ' dans le PDF.</p>' : ''; };
  var lignes = ['Inventaire', 'BL pointés', 'Réceptions', 'Photos HACCP', 'Anomalies HACCP'];
  return '<img src="' + LOGO_URL + '" alt="EJEM" style="height:62px"><p>Bonjour,<br>voici la situation du dépôt pour <b>' + esc_(d.libelle) + '</b>. Le détail est dans le PDF joint.</p>' +
    (d.panne ? '<p>' + gras_(MENSUEL_PANNE, MENSUEL_ROUGE) + '</p>' : '') + h3('Situation') + '<table style="border-collapse:collapse;width:100%">' +
    t.map(function (x, i) { return '<tr><td style="width:150px;padding:7px 0;border-bottom:1px solid #eee"><b>' + lignes[i] + '</b></td><td style="padding:7px 0;border-bottom:1px solid #eee">' + gras_(x[0], x[3]) + ' ' + esc_([x[1], '', 'avec une fiche à temps', 'photos', 'ouvertes'][i]) + ' (' + esc_(x[2]) + ')</td></tr>'; }).join('') + '</table>' +
    h3('Anomalies principales') + (graves.length ? '<ul style="margin:0;padding-left:22px">' + graves.slice(0, 5).map(function (x) { return li(esc_(x.titre)); }).join('') + '</ul>' + plus(graves.length, 5) : '<p>Aucune anomalie.</p>') +
    h3('À faire en premier') + (acts.length ? '<ol style="margin:0;padding-left:22px">' + acts.slice(0, 5).map(function (x) { return li(esc_(x.action) + '. <b>' + esc_(x.qui) + ', ' + esc_(x.pour) + '</b>'); }).join('') + '</ol>' + plus(acts.length, 5) : '<p>Rien à faire.</p>');
}

/* ===== Fiabilite.gs ===== */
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
