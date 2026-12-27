/**
 * Historique Dolibarr de 2012 à mars 2026 : clients et factures de l'ancien Dolibarr (juin 2012 à mars 2026), en lecture seule.
 * Propriétés du script :
 *   DOSSIER       dossier Drive privé : index.json, clients-00..11.json et les zips des factures PDF
 *   STOCK_SHEET   classeur d'EJEM Stock, onglet Magasiniers : empreintes des CIN et départs (jamais les CIN eux-mêmes)
 *   JOURNAL       classeur du journal des connexions
 *   CODE_ADMIN    code de Fares, saisi par lui puis effacé par preparerCodeAdmin()
 */
var PERSONNES = ['2', '4', '9', '10', '11', '12', '16'];   // fiches employé Odoo autorisées par Fares le 27/12/2026
var NB_FICHIERS = 12, MAX_RESULTATS = 15;
var ESSAIS = 5, ESSAIS_TOUS = 25, BLOCAGE_S = 15 * 60, SESSION_S = 6 * 3600;

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index').setTitle('Historique Dolibarr de 2012 à mars 2026')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// ───────── Accès ─────────
function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }
function cache_() { return CacheService.getScriptCache(); }
function hash_(sel, code) { return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sel + ':' + code)); }

/** Personnes autorisées, relues toutes les 5 minutes dans EJEM Stock : un départ coupe l'accès tout seul. */
function personnes_() {
  var c = cache_(), v = c.get('personnes'), l;
  if (v) return JSON.parse(v);
  var t = SpreadsheetApp.openById(prop_('STOCK_SHEET')).getSheetByName('Magasiniers').getDataRange().getValues(), h = t.shift();
  var i = function (n) { var k = h.indexOf(n); if (k < 0) throw new Error('Colonne absente : ' + n); return k; };
  var e = i('employe_id'), n = i('nom'), s = i('sel'), p = i('pin_hash'), o = i('pin_source'), a = i('actif'), vu = {};
  l = t.filter(function (r) {
    var id = String(r[e]);
    if (PERSONNES.indexOf(id) < 0 || vu[id] || r[a] === 'non' || r[o] !== 'CIN' || !r[p]) return false;
    return (vu[id] = true);
  }).map(function (r) { return { id: 'E' + r[e], nom: String(r[n]), sel: String(r[s]), h: String(r[p]) }; });
  if (prop_('ADMIN_HASH')) l.push({ id: 'ADMIN', nom: 'Fares Maazoun', sel: prop_('ADMIN_SEL'), h: prop_('ADMIN_HASH'), admin: true });
  c.put('personnes', JSON.stringify(l), 300);
  return l;
}

/** À exécuter une fois dans l'éditeur, après avoir écrit CODE_ADMIN dans les propriétés : n'en garde que l'empreinte. */
function preparerCodeAdmin() {
  var p = PropertiesService.getScriptProperties(), code = String(p.getProperty('CODE_ADMIN') || '').replace(/\D/g, '');
  if (code.length < 8) throw new Error('Écrivez d\'abord CODE_ADMIN (8 chiffres) dans les propriétés du script');
  var sel = Utilities.getUuid();
  p.setProperties({ ADMIN_SEL: sel, ADMIN_HASH: hash_(sel, code) });
  p.deleteProperty('CODE_ADMIN'); cache_().remove('personnes');
}

function connecter(code, appareil, navigateur) {
  var poste = poste_(appareil, navigateur);
  code = String(code || '').replace(/\D/g, ''); appareil = String(appareil || '').replace(/[^\w-]/g, '').slice(0, 40) || 'inconnu';
  if (code.length !== 8) return { erreur: 'Le code contient 8 chiffres.' };   // pas un essai : aucun code n'a été testé
  var v = LockService.getScriptLock(); v.waitLock(20000);
  try {
    var c = cache_(), k = 'essais_' + appareil, n = Number(c.get(k) || 0), tous = Number(c.get('essais_tous') || 0);
    if (n >= ESSAIS || tous >= ESSAIS_TOUS) return { erreur: 'Trop d\'essais. Réessayez dans 15 minutes.' };
    var p = personnes_().filter(function (x) { return hash_(x.sel, code) === x.h; })[0];
    if (!p) {
      n++; tous++;
      c.put(k, String(n), BLOCAGE_S); c.put('essais_tous', String(tous), BLOCAGE_S);
      journal_('', n >= ESSAIS ? 'Bloqué 15 minutes après 5 essais' : tous >= ESSAIS_TOUS ? 'Connexions bloquées 15 minutes, 25 essais au total' : 'Code refusé', poste);
      return { erreur: n >= ESSAIS ? 'Trop d\'essais. Réessayez dans 15 minutes.' : 'Code non reconnu. Il reste ' + (ESSAIS - n) + (ESSAIS - n > 1 ? ' essais.' : ' essai.') };
    }
    c.remove(k);
    var j = Utilities.getUuid() + Utilities.getUuid();
    c.put('s_' + j, p.id, SESSION_S);
    journal_(p.nom, p.admin ? 'Connexion avec son code' : 'Connexion avec son CIN', poste);
    return { jeton: j, nom: p.nom, admin: !!p.admin };
  } finally { v.releaseLock(); }
}

function qui_(jeton) {
  var id = jeton && cache_().get('s_' + String(jeton)), p = id && personnes_().filter(function (x) { return x.id === id; })[0];
  if (!p) throw new Error('SESSION');
  return p;
}
function reprendre(jeton) { var p = qui_(jeton); return { nom: p.nom, admin: !!p.admin }; }
function quitter(jeton) { cache_().remove('s_' + String(jeton)); }

/** Poste lisible : type d'appareil, navigateur et numéro stable propre à cette session de navigateur. */
function poste_(appareil, navigateur) {
  var u = String(navigateur || ''), a = String(appareil || '').replace(/[^a-z0-9]/gi, '');
  var t = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'PC Windows' : /Macintosh/.test(u) ? 'Mac' : 'Appareil';
  var n = /Edg/.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Firefox|FxiOS/.test(u) ? 'Firefox' : /Chrome|CriOS/.test(u) ? 'Chrome' : /Safari/.test(u) ? 'Safari' : '';
  return t + (n ? ' ' + n : '') + (a ? ', poste ' + hash_('poste', a).replace(/[^a-z0-9]/gi, '').slice(0, 4).toUpperCase() : '');
}
/** Le CIN lui-même n'est jamais écrit : la personne qu'il désigne suffit. */
function journal_(nom, action, poste) {
  try { SpreadsheetApp.openById(prop_('JOURNAL')).getSheets()[0].appendRow([new Date(), nom, action, poste || '']); }
  catch (e) { console.error('journal : ' + e.message); }   // le journal ne doit jamais empêcher de travailler
}
/** Les 100 dernières lignes du journal, pour Fares seulement. */
function journal(jeton) {
  if (!qui_(jeton).admin) throw new Error('Réservé à Fares');
  var f = SpreadsheetApp.openById(prop_('JOURNAL')).getSheets()[0], n = f.getLastRow(), d = Math.max(2, n - 99);
  if (n < 2) return [];
  return f.getRange(d, 1, n - d + 1, 4).getValues().reverse().map(function (r) { return [Utilities.formatDate(new Date(r[0]), 'Africa/Tunis', 'dd/MM/yyyy HH:mm'), r[1], r[2], r[3] || '']; });
}

// ───────── Données ─────────
/** Texte gardé 6 h en cache, compressé et découpé (100 Ko au plus par clé). */
function garder_(cle, faire) {
  var c = cache_(), n = Number(c.get(cle) || 0), i, m = [];
  if (n) {
    for (i = 0; i < n; i++) m.push(cle + '_' + i);
    var g = c.getAll(m), t = m.map(function (k) { return g[k]; });
    if (t.every(Boolean)) return Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(t.join('')), 'application/x-gzip')).getDataAsString('UTF-8');
  }
  var s = faire(), b = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(s, 'text/plain')).getBytes()), o = {};
  for (i = 0; i * 90000 < b.length; i++) o[cle + '_' + i] = b.substr(i * 90000, 90000);
  try { c.putAll(o, 21600); c.put(cle, String(i), 21600); } catch (e) { console.error('cache : ' + e.message); }
  return s;
}
function idFichier_(nom) {
  var c = cache_(), v = c.get('id_' + nom); if (v) return v;
  var f = DriveApp.getFolderById(prop_('DOSSIER')).getFilesByName(nom);
  if (!f.hasNext()) return '';
  v = f.next().getId(); c.put('id_' + nom, v, 21600); return v;
}
function texte_(nom) {
  var id = idFichier_(nom); if (!id) throw new Error('Fichier absent : ' + nom);
  return DriveApp.getFileById(id).getBlob().getDataAsString('UTF-8');
}
function index_() { return JSON.parse(garder_('index', function () { return texte_('index.json'); })); }
function fiche_(id) {
  return JSON.parse(garder_('c' + id, function () {
    var k = id % NB_FICHIERS, f = JSON.parse(texte_('clients-' + (k < 10 ? '0' : '') + k + '.json'))[id];
    if (!f) throw new Error('Client introuvable');
    return JSON.stringify(f);
  }));
}
function plat_(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
function serre_(s) { return plat_(s).replace(/[^a-z0-9]/g, ''); }

/** Recherche par nom, téléphone, e-mail ou matricule. Ligne : [id, nom, autre nom, tél, e-mail, matricule, ville, 1er achat, dernier, CA, factures]. */
function chercher(jeton, q) {
  qui_(jeton);
  var p = plat_(q).trim(), mots = p.split(/\s+/), s = serre_(q), chiffres = /^[\d\s.+()\/-]+$/.test(p);
  if (s.length < 3) return { total: 0, clients: [] };
  if (chiffres && s.length > 8) s = s.replace(/^(00)?216/, '');
  var r = [];
  index_().clients.forEach(function (c) {
    var nom = plat_(c[1] + ' ' + c[2]), n = 0;
    if (mots.every(function (m) { return nom.indexOf(m) >= 0; })) n = nom.indexOf(p) === 0 ? 4 : 3;
    else if (serre_(nom).indexOf(s) >= 0) n = 2;
    else if (serre_(c[3]).indexOf(s) >= 0 || serre_(c[5]).indexOf(s) >= 0 || plat_(c[4]).indexOf(p) >= 0) n = 3;
    if (n) r.push([n + (c[10] ? 10 : 0), c]);   // ceux qui ont acheté d'abord
  });
  r.sort(function (a, b) { return b[0] - a[0] || b[1][9] - a[1][9]; });
  return { total: r.length, clients: r.slice(0, MAX_RESULTATS).map(function (x) { var c = x[1]; return [c[0], c[1], c[6], c[7], c[8]]; }) };
}

function client(jeton, id) {
  qui_(jeton); id = Number(id);
  var c = index_().clients.filter(function (x) { return x[0] === id; })[0];
  if (!c) throw new Error('Client introuvable');
  var f = fiche_(id);
  f.i = c; f.f.forEach(function (x) { x[5] = x[5] ? 1 : 0; });   // l'emplacement des PDF reste côté serveur
  return JSON.stringify(f);
}

/** PDF d'origine, en base64. */
function pdf(jeton, id, ref) { qui_(jeton); return Utilities.base64Encode(lirePdf_(id, ref)); }
/** Seuls les octets de la facture sont lus dans le zip rangé sur Drive. */
function lirePdf_(id, ref) {
  var x = fiche_(Number(id)).f.filter(function (f) { return f[0] === ref; })[0];
  if (!x) throw new Error('Facture introuvable');
  var fichier = x[5] && idFichier_(index_().zips[x[5][0]]);
  if (!fichier) throw new Error('Le PDF de cette facture n\'est pas disponible');
  var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + fichier + '?alt=media&supportsAllDrives=true', {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: 'bytes=' + x[5][1] + '-' + (x[5][1] + x[5][2] - 1) }, muteHttpExceptions: true });
  var b = r.getContent();
  if (r.getResponseCode() !== 206 || b.length !== x[5][2] || b[0] !== 37 || b[1] !== 80) throw new Error('Le PDF n\'a pas pu être lu, réessayez');
  return b;
}

/** À exécuter dans l'éditeur avant la mise en ligne : vérifie les accès et les fichiers, sans rien afficher de secret. */
function verifierInstallation() {
  var i = index_(), l = personnes_();
  console.log('Clients : ' + i.clients.length);
  console.log('Accès : ' + l.map(function (p) { return p.nom; }).join(', '));
  console.log('Zips absents : ' + (i.zips.filter(function (z) { return !idFichier_(z); }).join(', ') || 'aucun'));
  i.zips.forEach(function (z, k) {   // une facture lue dans chaque zip présent
    if (!idFichier_(z)) return;
    for (var n = 0; n < i.clients.length; n++) {
      if (!i.clients[n][10]) continue;
      var f = fiche_(i.clients[n][0]).f.filter(function (x) { return x[5] && x[5][0] === k; })[0];
      if (f) { console.log(z + ' : ' + f[0] + ', ' + lirePdf_(i.clients[n][0], f[0]).length + ' octets lus'); return; }
    }
  });
  journal_('', 'Vérification de l\'installation');
}
