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
