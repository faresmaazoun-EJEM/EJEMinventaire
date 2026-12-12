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
  { id: 5, code: 'SS1', nom: 'Palette RDC' },
  { id: 15, code: 'SS2', nom: 'Palette 1er étage' },
  { id: 16, code: 'SS2BIS', nom: 'SS2 BIS · 1er faible hauteur' }
];
var DEPARTEMENT_DEPOT = 5;              // « Logistique & Magasinage » dans Odoo
var EMAIL_DEFAUT = 'depot.ejem@gmail.com';
var DESTINATAIRES_DEFAUT = 'depot.ejem@gmail.com, emballages@ejem.tn';
var JETON_JOURS = 30, ESSAIS_MAX = 5, BLOCAGE_MIN = 15;
var PAUSE_MIN = 15;                     // sans activité depuis 15 min : comptage en pause, l'emplacement peut être repris
var TZ = 'Africa/Tunis';

var ONGLETS = {
  Magasiniers: ['id', 'employe_id', 'nom', 'email', 'sel', 'pin_hash', 'pin_source', 'actif'],
  Sessions: ['jeton', 'magasinier_id', 'expire'],
  Inventaires: ['id', 'emplacement_id', 'emplacement', 'magasinier_id', 'nom', 'mode', 'statut', 'debut', 'fin',
    'maj', 'attendu', 'palettes', 'points', 'comptes', 'comptes2', 'recap', 'pdf_id', 'odoo', 'erreur'],
  Reglages: ['cle', 'valeur']
};

/* ===================== Points d'entrée ===================== */

function doPost(e) {
  var r;
  try {
    var q = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var a = q.action;
    if (a === 'connexion') r = connexion_(q);
    else if (a === 'admin') r = adminAppel_(q);
    else {
      var m = session_(q.jeton);
      if (a === 'accueil') r = accueil_(m);
      else if (a === 'demarrer') r = demarrer_(m, q);
      else if (a === 'sauver') r = sauver_(m, q);
      else if (a === 'recap') r = recapInventaire_(m, q);
      else if (a === 'terminer') r = terminer_(m, q);
      else if (a === 'pdf') r = pdfBase64_(inventaireDe_(m, q.inventaire_id));
      else if (a === 'photo') r = photo_(q.pid);
      else throw new Error('Action inconnue');
    }
    r.ok = true;
  } catch (err) {
    r = { ok: false, erreur: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  var k = e && e.parameter && e.parameter.k;
  if (!k || k !== PropertiesService.getScriptProperties().getProperty('ADMIN_KEY')) {
    return HtmlService.createHtmlOutput('<p style="font-family:sans-serif">Lien d\'administration invalide. Utiliser le bouton « Inventaire » dans Odoo.</p>');
  }
  var t = HtmlService.createTemplateFromFile('Admin');
  t.cle = k;
  return t.evaluate().setTitle('EJEM Inventaire – Administration')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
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
  var jeton = Utilities.getUuid();
  ajouter_('Sessions', { jeton: jeton, magasinier_id: m.id, expire: new Date(Date.now() + JETON_JOURS * 86400000).toISOString() });
  var r = accueil_(m); r.jeton = jeton;
  return r;
}

function session_(jeton) {
  var s = jeton && trouver_('Sessions', 'jeton', jeton);
  if (!s || new Date(s.expire) < new Date()) throw new Error('SESSION');
  var m = trouver_('Magasiniers', 'id', s.magasinier_id);
  if (!m || m.actif === 'non') throw new Error('SESSION');
  return m;
}

/* ===================== Emplacements et inventaires ===================== */

function accueil_(m) {
  var invs = lire_('Inventaires'), occ = {};
  try { occ = occupationOdoo_(); } catch (e) { occ = {}; }
  return {
    magasinier: { id: m.id, nom: m.nom }, essai: essai_(),
    emplacements: EMPLACEMENTS.map(function (z) {
      var enCours = invs.filter(function (i) { return Number(i.emplacement_id) === z.id && i.statut === 'en_cours'; })[0];
      var dernier = invs.filter(function (i) { return Number(i.emplacement_id) === z.id && i.statut === 'termine'; }).pop();
      return { id: z.id, code: z.code, nom: z.nom, attendu: occ[z.id] || null,
        enCours: enCours ? { nom: enCours.nom, moi: String(enCours.magasinier_id) === String(m.id), palettes: Number(enCours.palettes || 0), attendu: Number(enCours.attendu || 0),
          pause: enPause_(enCours), inactifMin: inactifMin_(enCours) } : null,
        dernier: dernier ? String(dernier.fin).slice(0, 10) : null };
    })
  };
}

/** Démarre (ou reprend) le comptage d'un emplacement et renvoie la liste des codes palettes. */
function demarrer_(m, q) {
  var z = emplacement_(q.emplacement);
  var verrou = LockService.getScriptLock(); verrou.waitLock(20000);
  var inv;
  try {
    inv = lire_('Inventaires').filter(function (i) { return Number(i.emplacement_id) === z.id && i.statut === 'en_cours'; })[0];
    if (inv && String(inv.magasinier_id) !== String(m.id)) {
      if (!enPause_(inv)) throw new Error(z.code + ' est en cours de comptage par ' + inv.nom + ' (actif il y a ' + inactifMin_(inv) + ' min)');
      if (!q.reprendre) throw new Error('REPRISE');
      // Comptage en pause repris par un autre magasinier : on continue le même comptage.
      var nom = String(inv.nom).indexOf(m.nom) >= 0 ? inv.nom : inv.nom + ' → ' + m.nom;
      majLigne_('Inventaires', 'id', inv.id, { magasinier_id: m.id, nom: nom, maj: new Date().toISOString() });
      inv = trouver_('Inventaires', 'id', inv.id);
    }
    if (!inv) {
      var occ = occupationOdoo_();
      inv = { id: 'INV-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '-' + z.code, emplacement_id: z.id, emplacement: z.code,
        magasinier_id: m.id, nom: m.nom, mode: essai_() ? 'essai' : 'reel', statut: 'en_cours', debut: new Date().toISOString(),
        maj: new Date().toISOString(), attendu: occ[z.id] || 0, palettes: 0, points: '', comptes: '{}', comptes2: '{}' };
      ajouter_('Inventaires', inv);
    }
  } finally { verrou.releaseLock(); }
  var ref = referentielOdoo_(z.id);
  return { inventaire: { id: inv.id, emplacement: z, debut: inv.debut, attendu: Number(inv.attendu || 0), mode: inv.mode,
    comptes: JSON.parse(inv.comptes || '{}'), comptes2: JSON.parse(inv.comptes2 || '{}') },
    codes: ref.codes, cartons: ref.cartons, produits: ref.produits, attendus: ref.attendusIci, ailleurs: ref.ailleurs };
}

function sauver_(m, q) {
  var inv = inventaireDe_(m, q.inventaire_id);
  if (inv.statut !== 'en_cours') throw new Error('Cet inventaire est déjà terminé');
  var c = comptesPropres_(q.comptes), c2 = comptesPropres_(q.comptes2), f = fusion2e_(c, c2), n = 0;
  Object.keys(f).forEach(function (k) { n += f[k].n; });
  majLigne_('Inventaires', 'id', inv.id, { comptes: JSON.stringify(c), comptes2: JSON.stringify(c2), palettes: n, maj: new Date().toISOString() });
  return { sauve: new Date().toISOString() };
}

function recapInventaire_(m, q) {
  var inv = inventaireDe_(m, q.inventaire_id);
  if (q.comptes) sauver_(m, q), inv = inventaireDe_(m, q.inventaire_id);
  return { recap: calculRecap_(inv) };
}

function calculRecap_(inv) {
  var z = emplacement_(inv.emplacement_id), ref = referentielOdoo_(z.id);
  var comptes = fusion2e_(JSON.parse(inv.comptes || '{}'), JSON.parse(inv.comptes2 || '{}'));
  var r = recap_(ref.attendusDetail, comptes, ref.produits, ref.ailleurs, mouvementsOdoo_(z.id, inv.debut));
  r.attendu = Number(inv.attendu || 0);
  return r;
}

/** Fin du comptage : PDF, mail, et en mode réel la quantité comptée dans Odoo. */
function terminer_(m, q) {
  var inv = inventaireDe_(m, q.inventaire_id);
  if (inv.statut === 'termine') return { deja: true, inventaire: resume_(inv) };
  if (q.comptes) { sauver_(m, q); inv = inventaireDe_(m, q.inventaire_id); }
  var r = calculRecap_(inv), fin = new Date().toISOString(), odoo = 'essai', erreur = '';
  inv.fin = fin;
  if (inv.mode === 'reel') {
    try { ecrireComptes_(Number(inv.emplacement_id), r.envoi); odoo = 'envoye'; }
    catch (e) { odoo = 'erreur'; erreur = String(e.message || e); }
  }
  inv.odoo = odoo; inv.erreur = erreur;
  var pdf = creerPdf_(inv, r), pdfId = '';
  try { pdfId = enregistrerPdf_(pdf); } catch (e) { erreur = (erreur ? erreur + ' ; ' : '') + 'PDF non enregistré'; }
  try { envoyerMail_(inv, r, pdf); } catch (e) { erreur = (erreur ? erreur + ' ; ' : '') + 'mail non envoyé : ' + e.message; }
  majLigne_('Inventaires', 'id', inv.id, { statut: 'termine', fin: fin, points: r.points, palettes: r.palettes,
    recap: JSON.stringify({ ecarts: r.ecarts, manquants: r.manquants, hors: r.hors, mouvements: r.mouvements, conformes: r.conformes }),
    pdf_id: pdfId, odoo: odoo, erreur: erreur });
  return { inventaire: resume_(trouver_('Inventaires', 'id', inv.id)), lignes: r.envoi.length };
}

function resume_(i) {
  return { id: i.id, emplacement: i.emplacement, nom: i.nom, debut: i.debut, fin: i.fin, mode: i.mode, statut: i.statut,
    palettes: Number(i.palettes || 0), attendu: Number(i.attendu || 0), points: i.points === '' ? null : Number(i.points),
    odoo: i.odoo || '', erreur: i.erreur || '', duree: i.fin ? duree_(i.debut, i.fin) : duree_(i.debut, new Date().toISOString()), pdf: !!i.pdf_id };
}

function inactifMin_(inv) { return Math.max(0, Math.round((Date.now() - new Date(inv.maj || inv.debut).getTime()) / 60000)); }
function enPause_(inv) { return inactifMin_(inv) >= PAUSE_MIN; }

/** Miniature du produit (image_128 d'Odoo, quelques Ko), chargée au premier scan de l'article. */
function photo_(pid) {
  pid = parseInt(pid, 10);
  if (!(pid > 0)) throw new Error('Article inconnu');
  var r = odoo_('product.product', 'read', [[pid]], { fields: ['image_128'] });
  return { pid: pid, img: (r && r[0] && r[0].image_128) || '' };
}

function inventaireDe_(m, id) {
  var inv = trouver_('Inventaires', 'id', id);
  if (!inv || String(inv.magasinier_id) !== String(m.id)) throw new Error('Inventaire introuvable');
  return inv;
}

function emplacement_(x) {
  var s = String(x || '').toUpperCase().replace(/[\s_-]/g, '');
  var z = EMPLACEMENTS.filter(function (e) { return String(e.id) === s || e.code === s; })[0];
  if (!z) throw new Error('Emplacement inconnu : ' + x);
  return z;
}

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
    reglages: adminReglages, annuler: adminAnnuler, liberer: adminLiberer, cle: adminCleOdoo }[q.fn];
  if (!f) throw new Error('Fonction admin inconnue');
  return { v: f.apply(null, [String(q.k || '')].concat(q.args || [])) };
}

/* ===================== Stockage (Google Sheet) ===================== */

function feuille_(nom) {
  var ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID')), f = ss.getSheetByName(nom);
  if (!f) f = ss.insertSheet(nom);
  if (!f.getLastRow()) {
    f.getRange(1, 1, f.getMaxRows(), ONGLETS[nom].length).setNumberFormat('@');
    f.getRange(1, 1, 1, ONGLETS[nom].length).setValues([ONGLETS[nom]]).setFontWeight('bold');
    f.setFrozenRows(1);
  }
  return f;
}
function lire_(nom) {
  var d = feuille_(nom).getDataRange().getValues(), t = (d[0] || []).map(String);
  return d.slice(1).filter(function (l) { return l.some(function (v) { return v !== ''; }); }).map(function (l) {
    var o = {}; t.forEach(function (k, i) { o[k] = l[i] === undefined ? '' : String(l[i]); }); return o;
  });
}
function trouver_(nom, col, val) { return lire_(nom).filter(function (o) { return String(o[col]) === String(val); })[0]; }
function ajouter_(nom, o) {
  var f = feuille_(nom), v = LockService.getScriptLock(); v.waitLock(20000);
  try {
    var t = (f.getDataRange().getValues()[0] || []).map(String);
    ONGLETS[nom].forEach(function (k) { if (t.indexOf(k) < 0) { t.push(k); f.getRange(1, t.length).setNumberFormat('@').setValue(k); } });
    var r = f.getLastRow() + 1;
    f.getRange(r, 1, 1, t.length).setNumberFormat('@').setValues([t.map(function (k) { return o[k] === undefined ? '' : String(o[k]); })]);
  } finally { v.releaseLock(); }
}
function majLigne_(nom, col, val, champs) {
  var f = feuille_(nom), d = f.getDataRange().getValues(), t = d[0].map(String), ic = t.indexOf(col);
  for (var i = 1; i < d.length; i++) if (String(d[i][ic]) === String(val)) {
    Object.keys(champs).forEach(function (k) {
      if (t.indexOf(k) < 0) { t.push(k); f.getRange(1, t.length).setNumberFormat('@').setValue(k); }
      f.getRange(i + 1, t.indexOf(k) + 1).setNumberFormat('@').setValue(champs[k] === undefined || champs[k] === null ? '' : String(champs[k]));
    });
    return true;
  }
  return false;
}

function norm_(e) { return String(e || '').trim().toLowerCase(); }
function hash_(sel, pin) { return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sel + ':' + pin)); }
function esc_(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function titre_(s) { return String(s || '').toLowerCase().replace(/(^|[\s-])\S/g, function (x) { return x.toUpperCase(); }); }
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
    if (!c.u) manquants.push(ligne);
    else if (Math.abs(c.u - a.qte) > 0.0001) ecarts.push(ligne);
    else ok++;
    if (mvt[a.pid]) bouges.push(ligne);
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

/** Applique le 2e comptage : pour chaque article recompté (au moins un scan), le 2e chiffre remplace le 1er. */
function fusion2e_(comptes, comptes2) {
  var r = {};
  Object.keys(comptes || {}).forEach(function (k) { r[k] = comptes[k]; });
  Object.keys(comptes2 || {}).forEach(function (k) { if (comptes2[k] && comptes2[k].n > 0) r[k] = comptes2[k]; });
  return r;
}

/** Nettoie un comptage reçu du téléphone : entiers positifs seulement. */
function comptesPropres_(c) {
  var r = {};
  Object.keys(c || {}).forEach(function (k) {
    var pid = parseInt(k, 10), v = c[k] || {};
    var u = Number(v.u), n = parseInt(v.n, 10);
    var m = parseInt(v.m, 10) || 0;
    if (pid > 0 && isFinite(u) && u >= 0 && n >= 0) { r[pid] = { u: u, n: n }; if (m > 0) r[pid].m = m; }
  });
  return r;
}

/** Durée lisible entre deux dates ISO : « 2 h 31 » ou « 31 min ». */
function duree_(debut, fin) {
  var m = Math.max(0, Math.round((new Date(fin) - new Date(debut)) / 60000));
  return m >= 60 ? Math.floor(m / 60) + ' h ' + ('0' + (m % 60)).slice(-2) : m + ' min';
}
/**
 * EJEM Inventaire – accès Odoo (JSON-RPC, clé API du compte magasinier).
 * Liste blanche : lecture partout ; écriture UNIQUEMENT sur stock.quant (colonne « Compté »).
 */

var LECTURE = ['search_read', 'read', 'search_count', 'formatted_read_group'];
var ECRITURE_QUANT = ['write', 'create'];
var ZONES_ODOO = { 5: 'SS1', 15: 'SS2', 16: 'SS2BIS', 39: 'ZONE colorant' };

function cfgSans_() {
  var p = PropertiesService.getScriptProperties();
  var c = { url: (p.getProperty('ODOO_URL') || '').replace(/\/+$/, ''), db: p.getProperty('ODOO_DB'),
    login: p.getProperty('ODOO_LOGIN'), key: p.getProperty('ODOO_KEY') };
  if (!c.url || !c.db) throw new Error('Propriétés ODOO_URL ou ODOO_DB manquantes.');
  return c;
}
function cfg_() {
  var c = cfgSans_();
  if (!c.login || !c.key) throw new Error('Clé API Odoo absente : la coller dans la page admin (Réglages).');
  return c;
}

function rpc_(c, service, method, args) {
  var res = UrlFetchApp.fetch(c.url + '/jsonrpc', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ jsonrpc: '2.0', method: 'call', id: 1, params: { service: service, method: method, args: args } })
  });
  var body = JSON.parse(res.getContentText());
  if (body.error) throw new Error('Odoo : ' + ((body.error.data && body.error.data.message) || body.error.message));
  return body.result;
}

var ODOO_UID_ = null;
function uid_(c) {
  if (ODOO_UID_) return ODOO_UID_;
  ODOO_UID_ = rpc_(c, 'common', 'login', [c.db, c.login, c.key]);
  if (!ODOO_UID_) throw new Error('Connexion Odoo refusée : vérifier ODOO_LOGIN et ODOO_KEY.');
  return ODOO_UID_;
}

/** Seul point d'appel à Odoo : contrôle la liste blanche avant d'envoyer. */
function odoo_(model, method, args, kwargs) {
  var ok = LECTURE.indexOf(method) >= 0 || (model === 'stock.quant' && ECRITURE_QUANT.indexOf(method) >= 0);
  if (!ok) throw new Error('Opération Odoo interdite : ' + model + '.' + method);
  kwargs = kwargs || {};
  if (ECRITURE_QUANT.indexOf(method) >= 0) {
    kwargs.context = { inventory_mode: true };
  }
  var c = cfg_();
  return rpc_(c, 'object', 'execute_kw', [c.db, uid_(c), c.key, model, method, args, kwargs]);
}

function m2o_(v) { return Array.isArray(v) ? v[0] : (v || null); }

/** Palettes occupées par emplacement (champ Studio de la fiche emplacement). */
function occupationOdoo_() {
  var r = {};
  odoo_('stock.location', 'read', [EMPLACEMENTS.map(function (z) { return z.id; })], { fields: ['x_studio_palettes_occupees'] })
    .forEach(function (l) { r[l.id] = Number(l.x_studio_palettes_occupees || 0); });
  return r;
}

/**
 * Tout ce qu'il faut pour compter un emplacement :
 *  codes      : {texte du code palette: {p: id article, u: unités par palette}}
 *  cartons    : {code-barres article: id article} (pour dire « c'est un carton, scanne la palette »)
 *  produits   : {id: {ref, nom, upp}}
 *  attendusIci: [id article] rangés ici selon Odoo (sans quantités : comptage à l'aveugle)
 *  ailleurs   : {id: 'SS2'} où Odoo range les articles qui ne sont pas ici
 *  attendusDetail : pour le récap, avec quantités et lignes de stock
 */
function referentielOdoo_(locId) {
  var codes = {}, ids = {};
  odoo_('product.uom', 'search_read', [[['barcode', '!=', false]]], { fields: ['barcode', 'product_id', 'uom_id'] })
    .forEach(function (x) { ids[m2o_(x.product_id)] = true; x._uom = m2o_(x.uom_id); codes[x.barcode] = x; });
  var uomIds = {}; Object.keys(codes).forEach(function (k) { uomIds[codes[k]._uom] = true; });
  var facteurs = {};
  odoo_('uom.uom', 'read', [Object.keys(uomIds).map(Number)], { fields: ['factor'] })
    .forEach(function (u) { facteurs[u.id] = Number(u.factor || 0); });
  Object.keys(codes).forEach(function (k) { var x = codes[k]; codes[k] = { p: m2o_(x.product_id), u: facteurs[x._uom] || 0 }; });

  var quants = odoo_('stock.quant', 'search_read',
    [[['location_id', 'in', Object.keys(ZONES_ODOO).map(Number)], ['quantity', '!=', 0]]],
    { fields: ['product_id', 'location_id', 'quantity'], order: 'quantity desc' });
  quants.forEach(function (q) { ids[m2o_(q.product_id)] = true; });

  var produits = {}, cartons = {};
  odoo_('product.product', 'read', [Object.keys(ids).map(Number)],
    { fields: ['default_code', 'name', 'barcode', 'x_studio_unites_par_palette'], context: { active_test: false } })
    .forEach(function (p) {
      produits[p.id] = { ref: p.default_code || '', nom: p.name || '', upp: Number(p.x_studio_unites_par_palette || 0) };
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
  return { codes: codes, cartons: cartons, produits: produits, ailleurs: ailleurs,
    attendusIci: attendusDetail.map(function (a) { return a.pid; }), attendusDetail: attendusDetail };
}

/** Articles avec une entrée ou une sortie validée dans l'emplacement depuis le début du comptage. */
function mouvementsOdoo_(locId, debutIso) {
  var d = new Date(debutIso).toISOString().replace('T', ' ').slice(0, 19); // Odoo stocke en UTC
  var vus = {};
  odoo_('stock.move.line', 'search_read',
    [[['state', '=', 'done'], ['date', '>=', d], '|', ['location_id', '=', locId], ['location_dest_id', '=', locId]]],
    { fields: ['product_id'] })
    .forEach(function (l) { vus[m2o_(l.product_id)] = true; });
  return Object.keys(vus).map(Number);
}

/**
 * Remplit la colonne « Compté » d'Odoo (inventory_quantity). Ne touche PAS au stock :
 * un administrateur doit ensuite cliquer « Appliquer » dans Inventaire physique.
 */
function ecrireComptes_(locId, envoi) {
  var parQte = {};
  envoi.forEach(function (e) {
    if (e.quantId) (parQte[e.qte] = parQte[e.qte] || []).push(e.quantId);
    else odoo_('stock.quant', 'create', [{ product_id: e.pid, location_id: locId, inventory_quantity: e.qte }]);
  });
  Object.keys(parQte).forEach(function (q) {
    odoo_('stock.quant', 'write', [parQte[q], { inventory_quantity: Number(q) }]);
  });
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

/** Construit le PDF du récap (blob). */
function creerPdf_(inv, r) {
  var essai = inv.mode !== 'reel', logo = logoData_();
  var colsEcart = [['Réf.', function (l) { return l.ref; }], ['Article', function (l) { return l.nom; }],
    ['Palettes Odoo', function (l) { return nb_(l.odooPal); }], ['Palettes comptées', function (l) { return nb_(l.comptePal); }],
    ['Unités Odoo', function (l) { return nb_(l.odooU); }], ['Unités comptées', function (l) { return nb_(l.compteU); }]];
  var colsHors = colsEcart.slice(0, 2).concat([['Palettes', function (l) { return nb_(l.comptePal); }],
    ['Unités', function (l) { return nb_(l.compteU); }], ['Rangé dans Odoo à', function (l) { return l.rangeA || 'nulle part'; }]]);
  var odoo = { envoye: 'Quantités comptées envoyées dans Odoo (à appliquer par un administrateur).',
    erreur: 'ÉCHEC de l\'envoi dans Odoo : ' + (inv.erreur || ''), essai: 'Mode ESSAI : rien envoyé dans Odoo.' }[inv.odoo] || '';
  var html = '<html><head><meta charset="utf-8"><style>' +
    'body{font-family:Arial,sans-serif;font-size:10pt;color:#222}h1{font-size:16pt;color:#714B67;margin:0}' +
    'h2{font-size:12pt;margin:16px 0 4px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:3px 5px;text-align:left}' +
    'th{background:#f2edf1}.k{display:inline-block;margin-right:18px}.essai{color:#c0392b;font-weight:bold;font-size:14pt;border:2px solid #c0392b;padding:4px 8px;display:inline-block}' +
    '</style></head><body>' +
    '<table style="border:none"><tr><td style="border:none;width:70px">' + (logo ? '<img src="' + logo + '" width="60">' : '') + '</td>' +
    '<td style="border:none"><h1>Inventaire ' + esc_(inv.emplacement) + '</h1>' +
    '<div>' + esc_(inv.id) + '</div></td>' + (essai ? '<td style="border:none;text-align:right"><span class="essai">ESSAI</span></td>' : '') + '</tr></table>' +
    '<p><span class="k"><b>Magasinier :</b> ' + esc_(inv.nom) + '</span><span class="k"><b>Début :</b> ' + dateFr_(inv.debut) +
    '</span><span class="k"><b>Fin :</b> ' + dateFr_(inv.fin) + '</span><span class="k"><b>Durée :</b> ' + duree_(inv.debut, inv.fin) + '</span></p>' +
    '<p><span class="k"><b>Palettes comptées :</b> ' + r.palettes + ' / ' + (r.attendu || '–') + ' attendues</span>' +
    '<span class="k"><b>Articles conformes :</b> ' + r.conformes + '</span><span class="k"><b>Points à voir :</b> ' + r.points + '</span></p>' +
    '<p>' + esc_(odoo) + '</p>' +
    tableau_('Écarts', r.ecarts, colsEcart, '#c0392b') +
    tableau_('Attendus mais non scannés (envoyés à 0)', r.manquants, colsEcart, '#c0392b') +
    tableau_('Scannés ici mais rangés ailleurs dans Odoo', r.hors, colsHors, '#d35400') +
    tableau_('Mouvements Odoo pendant le comptage (à vérifier)', r.mouvements, colsEcart, '#017E84') +
    tableau_('Corrigés à la main par le magasinier (−/+ ou retrait)', r.corriges || [], colsEcart.slice(0, 2).concat([
      ['Palettes finales', function (l) { return nb_(l.comptePal); }], ['Unités finales', function (l) { return nb_(l.compteU); }],
      ['Corrections', function (l) { return nb_(l.corrections); }]]), '#7f6000') +
    (r.points ? '' : '<h2 style="color:#017E84">Aucun écart : tout est conforme.</h2>') +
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
    subject: (essai ? '[ESSAI] ' : '') + 'Inventaire ' + inv.emplacement + ' – ' + inv.nom + ' – ' + dateFr_(inv.fin) +
      ' – ' + r.palettes + '/' + (r.attendu || '?') + ' palettes, ' + r.points + ' point(s) à voir',
    htmlBody: '<p>Inventaire <b>' + esc_(inv.emplacement) + '</b> terminé par <b>' + esc_(inv.nom) + '</b> le ' + dateFr_(inv.fin) + '.</p>' +
      '<p>Palettes comptées : ' + r.palettes + ' / ' + (r.attendu || '–') + '. Écarts : ' + r.ecarts.length +
      '. Non scannés : ' + r.manquants.length + '. Rangés ailleurs : ' + r.hors.length + '.</p>' +
      '<p>' + (essai ? 'Mode ESSAI : rien n\'a été envoyé dans Odoo.' :
        inv.odoo === 'envoye' ? 'Les quantités comptées sont dans Odoo : Inventaire > Opérations > Ajustements > Inventaire physique, à vérifier puis « Appliquer ».' :
        'ATTENTION : l\'envoi dans Odoo a échoué (' + esc_(inv.erreur) + ').') + '</p><p>Le récap détaillé est en pièce jointe.</p>' + alerteCle_(),
    attachments: [pdf], name: 'EJEM Inventaire'
  });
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
  else { if (!inv.fin) throw new Error('Inventaire non terminé'); blob = creerPdf_(inv, calculRecap_(inv)); }
  return { nom: blob.getName() || (inv.id + '.pdf'), base64: Utilities.base64Encode(blob.getBytes()) };
}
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
    r.nb = d ? { ecarts: d.ecarts.length, manquants: d.manquants.length, hors: d.hors.length, mouvements: d.mouvements.length, conformes: d.conformes } : null;
    return r;
  }).reverse();
  return {
    inventaires: invs,
    magasiniers: lire_('Magasiniers').map(function (m) {
      return { id: m.id, nom: m.nom, email: m.email, pin: m.pin_hash ? (m.pin_source === 'CIN' ? 'CIN (Odoo)' : 'personnalisé') : 'aucun', actif: m.actif !== 'non' };
    }),
    reglages: { mode: essai_() ? 'essai' : 'reel', destinataires: reglage_('destinataires', DESTINATAIRES_DEFAUT) },
    odoo: etatCle_()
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
  ODOO_UID_ = null;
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
  if (!nom || !email) throw new Error('Nom et e-mail obligatoires');
  if (x.pin && pin.length < 4) throw new Error('Le code PIN doit avoir au moins 4 chiffres');
  var autres = lire_('Magasiniers').filter(function (m) { return m.id !== x.id && m.actif !== 'non' && norm_(m.email) === email; });
  if (pin && autres.some(function (m) { return m.pin_hash && hash_(m.sel, pin) === m.pin_hash; }))
    throw new Error('Ce code PIN est déjà utilisé par une autre personne avec le même e-mail');
  if (!x.id) {
    if (!pin) throw new Error('Code PIN obligatoire pour un nouveau magasinier');
    var sel = Utilities.getUuid();
    ajouter_('Magasiniers', { id: 'M' + Date.now(), employe_id: '', nom: nom, email: email, sel: sel, pin_hash: hash_(sel, pin), pin_source: 'perso', actif: 'oui' });
    return adminDonnees(cle);
  }
  var m = trouver_('Magasiniers', 'id', x.id);
  if (!m) throw new Error('Magasinier introuvable');
  var ch = { nom: nom, email: email, actif: x.actif === false ? 'non' : 'oui' };
  if (pin) { ch.sel = Utilities.getUuid(); ch.pin_hash = hash_(ch.sel, pin); ch.pin_source = 'perso'; }
  majLigne_('Magasiniers', 'id', x.id, ch);
  if (pin || email !== norm_(m.email) || ch.actif === 'non') deconnecter_(x.id);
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
  return adminDonnees(cle);
}

/** Met un comptage en pause tout de suite : l'emplacement peut être repris par un autre magasinier, rien n'est perdu. */
function adminLiberer(cle, id) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i || i.statut !== 'en_cours') throw new Error('Seul un inventaire en cours peut être libéré');
  majLigne_('Inventaires', 'id', id, { maj: new Date(Date.now() - (PAUSE_MIN + 1) * 60000).toISOString() });
  return adminDonnees(cle);
}

/** Annule un comptage abandonné (rien n'est envoyé dans Odoo). */
function adminAnnuler(cle, id) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i || i.statut !== 'en_cours') throw new Error('Seul un inventaire en cours peut être annulé');
  majLigne_('Inventaires', 'id', id, { statut: 'annule', fin: new Date().toISOString() });
  return adminDonnees(cle);
}
