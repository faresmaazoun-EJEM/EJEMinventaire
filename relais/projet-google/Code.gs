/* ===== Code.gs ===== */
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
  { id: 19, code: 'SS3', nom: 'Central · picking (cartons)', unite: 'carton', rangeParZone: true }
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
  Magasiniers: ['id', 'employe_id', 'nom', 'email', 'sel', 'pin_hash', 'pin_source', 'actif'],
  Sessions: ['jeton', 'magasinier_id', 'expire'],
  Inventaires: ['id', 'emplacement_id', 'emplacement', 'magasinier_id', 'nom', 'mode', 'statut', 'debut', 'fin',
    'maj', 'attendu', 'palettes', 'points', 'comptes', 'comptes2', 'recap', 'pdf_id', 'odoo', 'erreur', 'type', 'zones', 'unite'],
  Parts: ['id', 'inventaire_id', 'zone', 'magasinier_id', 'nom', 'statut', 'debut', 'maj', 'fin', 'comptes'],
  ZonesArticles: ['cle', 'emplacement_id', 'pid', 'zone', 'date'],
  DernierComptage: ['cle', 'emplacement_id', 'pid', 'date'],
  Controles: ['id', 'bl_id', 'bl', 'client', 'magasinier_id', 'nom', 'mode', 'debut', 'fin', 'statut', 'motif', 'texte', 'lignes', 'manuel', 'pdf_id'],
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
      else if (a === 'finir_zone') r = finirZone_(m, q);
      else if (a === 'cloturer') r = cloturer_(m, q);
      else if (a === 'recap') r = recapInventaire_(m, q);
      else if (a === 'terminer') r = terminer_(m, q);
      else if (a === 'pdf') r = pdfBase64_(inventaireDe_(q.inventaire_id));
      else if (a === 'photo') r = photo_(q.pid);
      else if (a === 'bl_chercher') r = blChercher_(m, q);
      else if (a === 'bl_ouvrir') r = blOuvrir_(m, q);
      else if (a === 'bl_terminer') r = blTerminer_(m, q);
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
  try { occ = occupationOdoo_(); } catch (e) { occ = {}; }
  return {
    magasinier: { id: m.id, nom: m.nom }, essai: essai_(), manuel: manuelAutorise_(),
    emplacements: EMPLACEMENTS.map(function (z) {
      var enCours = invs.filter(function (i) { return Number(i.emplacement_id) === z.id && i.statut === 'en_cours' && i.zones; })[0];   // les comptages d'avant les zones (sans « zones ») sont ignorés
      var dernier = invs.filter(function (i) { return Number(i.emplacement_id) === z.id && i.statut === 'termine'; }).pop();
      var r = { id: z.id, code: z.code, nom: z.nom, unite: z.unite, zonesRangement: !!z.rangeParZone, zones: zonesDe_(z),
        attendu: z.unite === 'palette' ? (occ[z.id] || null) : null, dernier: dernier ? String(dernier.fin).slice(0, 10) : null, enCours: null };
      if (enCours) {
        var ez = etatZones_(enCours, m), n = 0; ez.forEach(function (x) { n += x.n || 0; });
        r.enCours = { id: enCours.id, type: enCours.type || 'total', zones: ez, n: n, attendu: Number(enCours.attendu || 0),
          toutesFinies: ez.every(function (x) { return x.statut === 'terminee'; }) };
      }
      return r;
    })
  };
}

/**
 * Démarre ou rejoint le comptage d'une zone. q : {emplacement, zone, type ('total'|'zone', SS3 seulement), reprendre}
 * Renvoie le référentiel Odoo du comptage et le comptage déjà fait dans cette zone.
 */
function demarrer_(m, q) {
  var z = emplacement_(q.emplacement), toutes = zonesDe_(z);
  var zone = toutes.length === 1 ? toutes[0] : String(q.zone || '');
  if (toutes.indexOf(zone) < 0) throw new Error('Choisis une zone de ' + z.code);
  var verrou = LockService.getScriptLock(); verrou.waitLock(20000);
  var inv, part;
  try {
    inv = lire_('Inventaires').filter(function (i) { return Number(i.emplacement_id) === z.id && i.statut === 'en_cours' && i.zones; })[0];   // les comptages d'avant les zones (sans « zones ») sont ignorés
    var type = z.rangeParZone && q.type === 'zone' ? 'zone' : 'total';
    if (inv) {
      var zs = JSON.parse(inv.zones || '[]');
      if (zs.indexOf(zone) < 0) {
        if ((inv.type || 'total') === 'total') throw new Error('Zone inconnue');
        if (type === 'total') throw new Error(z.code + ' : un comptage par zone (' + zs.join(', ') + ') est en cours. Termine-le avant un inventaire total.');
        zs.push(zone); majLigne_('Inventaires', 'id', inv.id, { zones: JSON.stringify(zs) }); inv.zones = JSON.stringify(zs);
      }
    } else {
      inv = { id: 'INV-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '-' + z.code, emplacement_id: z.id, emplacement: z.code,
        magasinier_id: m.id, nom: m.nom, mode: essai_() ? 'essai' : 'reel', statut: 'en_cours', debut: new Date().toISOString(),
        maj: new Date().toISOString(), attendu: 0, palettes: 0, points: '', comptes: '{}', comptes2: '{}',
        type: type, zones: JSON.stringify(type === 'total' ? toutes : [zone]), unite: z.unite };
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
  var ref = referentielOdoo_(z.id, z.unite), memo = z.rangeParZone ? memoireZones_(z.id) : {};
  var att = attendus_(inv, z, ref, memo);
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
function attendus_(inv, z, ref, memo) {
  var parZone = {}, total = 0, zs = JSON.parse(inv.zones || '[]');
  if (z.unite === 'palette') {
    if ((inv.type || 'total') === 'total') { try { total = occupationOdoo_()[z.id] || 0; } catch (e) { total = 0; } }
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
  return { zones: ez, toutesFinies: ez.every(function (x) { return x.statut === 'terminee'; }), inventaire_id: inv.id };
}

/** Ouvre la clôture (récap, 2e comptage, fin) d'un inventaire dont toutes les zones sont terminées. */
function cloturer_(m, q) {
  var inv = inventaireDe_(q.inventaire_id);
  if (inv.statut !== 'en_cours') throw new Error('Cet inventaire est déjà terminé');
  verifierZonesFinies_(inv);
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
  return sommeComptes_(partsDe_(inv.id).map(function (p) { return JSON.parse(p.comptes || '{}'); }));
}

function sauverComptes2_(inv, q) {
  if (q.comptes2) majLigne_('Inventaires', 'id', inv.id, { comptes2: JSON.stringify(comptesPropres_(q.comptes2)), maj: new Date().toISOString() });
  return inventaireDe_(inv.id);
}

function recapInventaire_(m, q) {
  var inv = inventaireDe_(q.inventaire_id);
  verifierZonesFinies_(inv);
  inv = sauverComptes2_(inv, q);
  return { recap: calculRecap_(inv) };
}

/**
 * Articles attendus pour le récap : tous ceux de l'emplacement (inventaire total), ou seulement ceux que la mémoire
 * place dans les zones comptées (comptage par zone de SS3).
 */
function calculRecap_(inv) {
  var z = emplacement_(inv.emplacement_id), ref = referentielOdoo_(z.id, z.unite);
  var comptes = fusion2e_(comptesInventaire_(inv), JSON.parse(inv.comptes2 || '{}'));
  var attendus = ref.attendusDetail;
  if ((inv.type || 'total') === 'zone') {
    var memo = memoireZones_(z.id), zs = JSON.parse(inv.zones || '[]');
    attendus = attendus.filter(function (a) { return zs.indexOf(memo[a.pid]) >= 0 || comptes[a.pid]; });
  }
  var r = recap_(attendus, comptes, ref.produits, ref.ailleurs, mouvementsOdoo_(z.id, inv.debut));
  r.attendu = Number(inv.attendu || 0); r.unite = z.unite;
  r.parZone = etatZones_(inv).map(function (x) { return { zone: x.zone, nom: x.nom || '', n: x.n || 0 }; });
  try { r.nonComptes90 = nonComptes_(z, ref).length; } catch (e) { r.nonComptes90 = null; }
  return r;
}

/** Fin : PDF, mail, et en mode réel la quantité comptée des seuls articles scannés dans Odoo. */
function terminer_(m, q) {
  var inv = inventaireDe_(q.inventaire_id);
  if (inv.statut === 'termine') return { deja: true, inventaire: resume_(inv) };
  verifierZonesFinies_(inv);
  inv = sauverComptes2_(inv, q);
  var r = calculRecap_(inv), fin = new Date().toISOString(), odoo = 'essai', erreur = '';
  inv.fin = fin; inv.nom = nomsInventaire_(inv);
  if (inv.mode === 'reel') {
    try { ecrireComptes_(Number(inv.emplacement_id), r.envoi); odoo = 'envoye'; }
    catch (e) { odoo = 'erreur'; erreur = String(e.message || e); }
  }
  inv.odoo = odoo; inv.erreur = erreur;
  try { memoriserComptage_(inv); } catch (e) { erreur = (erreur ? erreur + ' ; ' : '') + 'mémoire des zones non mise à jour'; }
  var pdf = creerPdf_(inv, r), pdfId = '';
  try { pdfId = enregistrerPdf_(pdf); } catch (e) { erreur = (erreur ? erreur + ' ; ' : '') + 'PDF non enregistré'; }
  try { envoyerMail_(inv, r, pdf); } catch (e) { erreur = (erreur ? erreur + ' ; ' : '') + 'mail non envoyé : ' + e.message; }
  majLigne_('Inventaires', 'id', inv.id, { statut: 'termine', fin: fin, nom: inv.nom, points: r.points, palettes: r.palettes,
    comptes: JSON.stringify(comptesInventaire_(inv)),
    recap: JSON.stringify({ ecarts: r.ecarts, manquants: r.manquants, hors: r.hors, mouvements: r.mouvements, conformes: r.conformes, parZone: r.parZone, unite: r.unite }),
    pdf_id: pdfId, odoo: odoo, erreur: erreur });
  return { inventaire: resume_(trouver_('Inventaires', 'id', inv.id)), lignes: r.envoi.length };
}

function nomsInventaire_(inv) {
  var n = [];
  partsDe_(inv.id).forEach(function (p) { String(p.nom).split(' → ').forEach(function (x) { if (x && n.indexOf(x) < 0) n.push(x); }); });
  return n.join(', ') || inv.nom;
}

/** Mémoire des zones (SS3) et date du dernier comptage de chaque article scanné. */
function memoriserComptage_(inv) {
  var z = emplacement_(inv.emplacement_id), now = new Date().toISOString(), parts = partsDe_(inv.id).map(function (p) {
    return { zone: p.zone, comptes: JSON.parse(p.comptes || '{}') };
  });
  var tous = fusion2e_(comptesInventaire_(inv), JSON.parse(inv.comptes2 || '{}'));
  var dejaD = {}; lire_('DernierComptage').forEach(function (l) { dejaD[l.cle] = true; });
  Object.keys(tous).forEach(function (pid) {
    if (!(Number(tous[pid].u) > 0)) return;
    var cle = z.id + ':' + pid;
    if (dejaD[cle]) majLigne_('DernierComptage', 'cle', cle, { date: now });
    else ajouter_('DernierComptage', { cle: cle, emplacement_id: z.id, pid: pid, date: now });
  });
  if (!z.rangeParZone) return;
  var dom = zonesDominantes_(parts), dejaZ = {};
  lire_('ZonesArticles').forEach(function (l) { dejaZ[l.cle] = true; });
  Object.keys(dom).forEach(function (pid) {
    var cle = z.id + ':' + pid;
    if (dejaZ[cle]) majLigne_('ZonesArticles', 'cle', cle, { zone: dom[pid], date: now });
    else ajouter_('ZonesArticles', { cle: cle, emplacement_id: z.id, pid: pid, zone: dom[pid], date: now });
  });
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
    reglages: adminReglages, annuler: adminAnnuler, liberer: adminLiberer, cle: adminCleOdoo, rouvrir: adminRouvrirZone,
    nonComptes: adminNonComptes, pdfControle: adminPdfControle }[q.fn];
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
 * pointes : {pid: {u (unités pointées), n (scans), man (unités pointées à la main)}}
 */
function conformiteBL_(lignes, pointes) {
  pointes = pointes || {};
  var vus = {}, res = [], manuel = 0;
  lignes.forEach(function (l) {
    vus[l.pid] = true;
    var p = pointes[l.pid] || {}, u = Number(p.u || 0), man = Number(p.man || 0);
    if (man) manuel++;
    var ecart = Math.round((u - l.qte) * 1000) / 1000;
    res.push({ pid: l.pid, ref: l.ref, nom: l.nom, attenduU: l.qte, pointeU: u, ecartU: ecart, upc: l.upc || 0,
      attenduC: l.upc ? Math.round(l.qte / l.upc * 100) / 100 : null, pointeC: l.upc ? Math.round(u / l.upc * 100) / 100 : null,
      manU: man, statut: Math.abs(ecart) < 0.001 ? 'ok' : ecart < 0 ? 'manque' : 'trop' });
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

/* ===== Odoo.gs ===== */
/**
 * EJEM Inventaire – accès Odoo (JSON-RPC, clé API du compte magasinier).
 * Liste blanche : lecture partout ; écriture UNIQUEMENT sur stock.quant (colonne « Compté »).
 */

var LECTURE = ['search_read', 'read', 'search_count', 'formatted_read_group'];
var ECRITURE_QUANT = ['write', 'create'];
var ZONES_ODOO = { 5: 'SS1', 15: 'SS2', 16: 'SS2BIS', 39: 'ZONE colorant', 19: 'SS3', 32: 'SS3 Production' };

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
 * Conditionnements Odoo (product.uom) avec code-barres : {code: {p: id article, u: unités, k: 'palette'|'carton'}}.
 * Le genre vient du nom de l'unité (« palette 48000 » = palette ; « carton 1000 », « sac 100 », « fardeau 500 » = carton).
 */
function conditionnements_(pids) {
  var dom = [['barcode', '!=', false]];
  if (pids) dom.push(['product_id', 'in', pids]);
  var lignes = odoo_('product.uom', 'search_read', [dom], { fields: ['barcode', 'product_id', 'uom_id'] });
  var uomIds = {}; lignes.forEach(function (x) { uomIds[m2o_(x.uom_id)] = true; });
  var uoms = {};
  if (Object.keys(uomIds).length) odoo_('uom.uom', 'read', [Object.keys(uomIds).map(Number)], { fields: ['factor', 'name'] })
    .forEach(function (u) { uoms[u.id] = u; });
  var r = {};
  lignes.forEach(function (x) {
    var u = uoms[m2o_(x.uom_id)] || {}, nom = String(u.name || (Array.isArray(x.uom_id) ? x.uom_id[1] : '') || '');
    r[x.barcode] = { p: m2o_(x.product_id), u: Number(u.factor || 0), k: /^\s*palette/i.test(nom) ? 'palette' : 'carton' };
  });
  return r;
}

/**
 * Tout ce qu'il faut pour compter un emplacement :
 *  codes      : codes de l'unité comptée ici (palettes en SS1/SS2/SS2BIS, cartons en SS3) {code: {p, u}}
 *  autres     : codes de l'autre unité (pour dire « c'est une palette / un carton »)
 *  cartons    : {code-barres de la fiche article: id article}
 *  produits   : {id: {ref, nom, upp}} (upp = unités par palette, ou par carton en SS3)
 *  attendusIci: [id article] rangés ici selon Odoo (sans quantités : comptage à l'aveugle)
 *  ailleurs   : {id: 'SS2'} où Odoo range les articles qui ne sont pas ici
 *  attendusDetail : pour le récap, avec quantités et lignes de stock
 */
function referentielOdoo_(locId, unite) {
  unite = unite || 'palette';
  var tous = conditionnements_(), codes = {}, autres = {}, ids = {}, taille = {};
  Object.keys(tous).forEach(function (k) {
    var x = tous[k]; ids[x.p] = true;
    if (x.k === unite) { codes[k] = { p: x.p, u: x.u }; if (!taille[x.p] || x.u < taille[x.p]) taille[x.p] = x.u; }
    else autres[k] = { p: x.p, u: x.u, k: x.k };
  });

  var quants = odoo_('stock.quant', 'search_read',
    [[['location_id', 'in', Object.keys(ZONES_ODOO).map(Number)], ['quantity', '!=', 0]]],
    { fields: ['product_id', 'location_id', 'quantity'], order: 'quantity desc' });
  quants.forEach(function (q) { ids[m2o_(q.product_id)] = true; });

  var produits = {}, cartons = {};
  odoo_('product.product', 'read', [Object.keys(ids).map(Number)],
    { fields: ['default_code', 'name', 'barcode', 'x_studio_unites_par_palette', 'x_studio_pcb'], context: { active_test: false } })
    .forEach(function (p) {
      var upp = unite === 'carton' ? (taille[p.id] || Number(p.x_studio_pcb || 0)) : Number(p.x_studio_unites_par_palette || 0);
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
  return { codes: codes, autres: autres, cartons: cartons, produits: produits, ailleurs: ailleurs,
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

function enTetePdf_(logo, titre, sous, essai) {
  return '<table style="border:none"><tr><td style="border:none;width:70px">' + (logo ? '<img src="' + logo + '" width="60">' : '') + '</td>' +
    '<td style="border:none"><h1>' + esc_(titre) + '</h1><div>' + esc_(sous) + '</div></td>' +
    (essai ? '<td style="border:none;text-align:right"><span class="essai">ESSAI</span></td>' : '') + '</tr></table>';
}

function libelleInv_(inv) {
  var zs = inv.zones ? JSON.parse(inv.zones) : [];
  return 'Inventaire ' + inv.emplacement + ((inv.type || 'total') === 'zone' ? ' – zone' + (zs.length > 1 ? 's ' : ' ') + zs.join(', ') : '');
}

/** Construit le PDF du récap (blob). */
function creerPdf_(inv, r) {
  var essai = inv.mode !== 'reel', logo = logoData_(), U = r.unite === 'carton' ? 'Cartons' : 'Palettes';
  var colsEcart = [['Réf.', function (l) { return l.ref; }], ['Article', function (l) { return l.nom; }],
    [U + ' Odoo', function (l) { return nb_(l.odooPal); }], [U + ' comptés', function (l) { return nb_(l.comptePal); }],
    ['Unités Odoo', function (l) { return nb_(l.odooU); }], ['Unités comptées', function (l) { return nb_(l.compteU); }]];
  var colsHors = colsEcart.slice(0, 2).concat([[U, function (l) { return nb_(l.comptePal); }],
    ['Unités', function (l) { return nb_(l.compteU); }], ['Rangé dans Odoo à', function (l) { return l.rangeA || 'nulle part'; }]]);
  var odoo = { envoye: 'Quantités comptées des articles scannés envoyées dans Odoo (à appliquer par un administrateur). Les articles non comptés n\'ont pas été touchés.',
    erreur: 'ÉCHEC de l\'envoi dans Odoo : ' + (inv.erreur || ''), essai: 'Mode ESSAI : rien envoyé dans Odoo.' }[inv.odoo] || '';
  var html = '<html><head><meta charset="utf-8"><style>' + STYLE_PDF_ + '</style></head><body>' +
    enTetePdf_(logo, libelleInv_(inv), inv.id, essai) +
    '<p><span class="k"><b>Magasinier(s) :</b> ' + esc_(inv.nom) + '</span><span class="k"><b>Début :</b> ' + dateFr_(inv.debut) +
    '</span><span class="k"><b>Fin :</b> ' + dateFr_(inv.fin) + '</span><span class="k"><b>Durée :</b> ' + duree_(inv.debut, inv.fin) + '</span></p>' +
    '<p><span class="k"><b>' + U + ' comptés :</b> ' + r.palettes + ' / ' + (r.attendu || '–') + ' attendus</span>' +
    '<span class="k"><b>Articles conformes :</b> ' + r.conformes + '</span><span class="k"><b>Points à voir :</b> ' + r.points + '</span></p>' +
    '<p>' + esc_(odoo) + '</p>' +
    tableau_('Par zone', r.parZone || [], [['Zone', function (l) { return l.zone; }], ['Magasinier', function (l) { return l.nom; }], [U, function (l) { return nb_(l.n); }]], '#714B67') +
    tableau_('Écarts', r.ecarts, colsEcart, '#c0392b') +
    tableau_('Non comptés (rien envoyé dans Odoo, à vérifier)', r.manquants, colsEcart, '#c0392b') +
    tableau_('Scannés ici mais rangés ailleurs dans Odoo', r.hors, colsHors, '#d35400') +
    tableau_('Mouvements Odoo pendant le comptage (à vérifier)', r.mouvements, colsEcart, '#017E84') +
    tableau_('Corrigés à la main par le magasinier (−/+ ou retrait)', r.corriges || [], colsEcart.slice(0, 2).concat([
      [U + ' finaux', function (l) { return nb_(l.comptePal); }], ['Unités finales', function (l) { return nb_(l.compteU); }],
      ['Corrections', function (l) { return nb_(l.corrections); }]]), '#7f6000') +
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
      ' – ' + r.palettes + '/' + (r.attendu || '?') + (r.unite === 'carton' ? ' cartons, ' : ' palettes, ') + r.points + ' point(s) à voir',
    htmlBody: '<p>' + esc_(libelleInv_(inv)) + ' terminé par <b>' + esc_(inv.nom) + '</b> le ' + dateFr_(inv.fin) + '.</p>' +
      '<p>' + (r.unite === 'carton' ? 'Cartons' : 'Palettes') + ' comptés : ' + r.palettes + ' / ' + (r.attendu || '–') + '. Écarts : ' + r.ecarts.length +
      '. Non comptés (rien envoyé) : ' + r.manquants.length + '. Rangés ailleurs : ' + r.hors.length + '.</p>' +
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
    r.nb = d ? { ecarts: d.ecarts.length, manquants: d.manquants.length, hors: d.hors.length, mouvements: d.mouvements.length, conformes: d.conformes } : null;
    if (i.statut === 'en_cours') r.zonesEtat = etatZones_(i);
    return r;
  }).reverse();
  var controles = lire_('Controles').map(function (c) {
    return { id: c.id, bl: c.bl, client: c.client, nom: c.nom, fin: c.fin, statut: c.statut, motif: libelleMotif_(c), manuel: Number(c.manuel || 0), mode: c.mode, pdf: !!c.pdf_id };
  }).reverse().slice(0, 300);
  return {
    inventaires: invs, controles: controles,
    zones: EMPLACEMENTS.map(function (z) { return { code: z.code, zones: zonesDe_(z), rangement: !!z.rangeParZone }; }),
    magasiniers: lire_('Magasiniers').map(function (m) {
      return { id: m.id, nom: m.nom, email: m.email, pin: m.pin_hash ? (m.pin_source === 'CIN' ? 'CIN (Odoo)' : 'personnalisé') : 'aucun', actif: m.actif !== 'non' };
    }),
    reglages: { mode: essai_() ? 'essai' : 'reel', destinataires: reglage_('destinataires', DESTINATAIRES_DEFAUT), manuel: manuelAutorise_(),
      bilanDernier: reglage_('bilan_dernier', '') },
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
  if (x.manuel === true || x.manuel === false) setReglage_('pointage_manuel', x.manuel ? 'oui' : 'non');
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
  if (!c || !c.pdf_id) throw new Error('Pas de PDF pour ce contrôle (seuls les BL non conformes en ont un)');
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
var MOTIFS = { rupture: 'Rupture de stock', abime: 'Article abîmé', client: 'Client prévenu', autre: 'Autre' };
var BILAN_HEURE = 16, BILAN_MINUTE = 30;

function domaineBL_() { return [['picking_type_id', '=', TYPE_BL_DEPOT], ['location_id', 'child_of', STOCK_DEPOT], ['state', '!=', 'cancel']]; }
function utcOdoo_(d) { return new Date(d).toISOString().replace('T', ' ').slice(0, 19); }
function isoOdoo_(s) { return s ? String(s).replace(' ', 'T') + 'Z' : ''; }

/** Trouve un BL par son code-barres (numéro complet) ou par les derniers chiffres tapés. */
function blChercher_(m, q) {
  var dom = domaineBL_(), code = String(q.code || '').trim().toUpperCase(), ch = String(q.chiffres || '').replace(/\D/g, '');
  if (code) dom.push(['name', '=', code]);
  else if (ch.length >= 3) dom.push(['name', 'ilike', ch], ['date', '>=', utcOdoo_(Date.now() - 15 * 86400000)]);
  else throw new Error('Scanne le BL ou tape au moins 3 chiffres');
  var l = odoo_('stock.picking', 'search_read', [dom], { fields: ['name', 'partner_id', 'date_done', 'state'], order: 'id desc', limit: 20 });
  if (ch && !code) l = l.filter(function (p) { return String(p.name).replace(/\D/g, '').slice(-ch.length) === ch; });
  var ctl = derniersControles_();
  return { bls: l.map(function (p) {
    var c = ctl[p.id];
    return { id: p.id, name: p.name, client: Array.isArray(p.partner_id) ? p.partner_id[1] : '', date: isoOdoo_(p.date_done), etat: p.state,
      controle: c ? { nom: c.nom, fin: c.fin, statut: c.statut } : null };
  }) };
}

/** Lignes d'un BL en unités de l'article : [{pid, ref, nom, qte, upc}] */
function lignesBL_(blId) {
  var moves = odoo_('stock.move', 'search_read', [[['picking_id', '=', blId], ['state', '!=', 'cancel']]],
    { fields: ['product_id', 'quantity', 'product_uom_qty', 'product_uom', 'state'] });
  var pids = {}; moves.forEach(function (x) { pids[m2o_(x.product_id)] = true; });
  var prods = {}, uomIds = {};
  if (moves.length) odoo_('product.product', 'read', [Object.keys(pids).map(Number)], { fields: ['default_code', 'name', 'uom_id', 'x_studio_pcb'], context: { active_test: false } })
    .forEach(function (p) { prods[p.id] = p; uomIds[m2o_(p.uom_id)] = true; });
  moves.forEach(function (x) { uomIds[m2o_(x.product_uom)] = true; });
  var f = {};
  if (moves.length) odoo_('uom.uom', 'read', [Object.keys(uomIds).map(Number)], { fields: ['factor'] }).forEach(function (u) { f[u.id] = Number(u.factor || 1); });
  var par = {};
  moves.forEach(function (x) {
    var pid = m2o_(x.product_id), p = prods[pid] || {}, q = Number(x.state === 'done' || x.quantity ? x.quantity : x.product_uom_qty) || 0;
    var fm = f[m2o_(x.product_uom)] || 1, fp = f[m2o_(p.uom_id)] || 1;
    var l = par[pid] || (par[pid] = { pid: pid, ref: p.default_code || '', nom: p.name || '', qte: 0, upc: Number(p.x_studio_pcb || 0) });
    l.qte = Math.round((l.qte + q * fm / fp) * 1000) / 1000;
  });
  return Object.keys(par).map(function (k) { return par[k]; }).filter(function (l) { return l.qte > 0; })
    .sort(function (a, b) { return String(a.ref).localeCompare(String(b.ref)); });
}

function blOuvrir_(m, q) {
  var id = parseInt(q.bl_id, 10);
  var p = odoo_('stock.picking', 'search_read', [domaineBL_().concat([['id', '=', id]])], { fields: ['name', 'partner_id', 'date_done', 'state'] })[0];
  if (!p) throw new Error('BL introuvable (ou pas un BL du dépôt)');
  var lignes = lignesBL_(id), codes = lignes.length ? conditionnements_(lignes.map(function (l) { return l.pid; })) : {};
  var carton = {};
  Object.keys(codes).forEach(function (k) { var c = codes[k]; if (c.k === 'carton' && (!carton[c.p] || c.u < carton[c.p])) carton[c.p] = c.u; });
  lignes.forEach(function (l) { if (carton[l.pid]) l.upc = carton[l.pid]; });
  var c = derniersControles_()[id];
  return { bl: { id: id, name: p.name, client: Array.isArray(p.partner_id) ? p.partner_id[1] : '', date: isoOdoo_(p.date_done), etat: p.state },
    lignes: lignes, codes: codes, manuel: manuelAutorise_(), essai: essai_(),
    deja: c ? { nom: c.nom, fin: c.fin, statut: c.statut } : null };
}

function pointesPropres_(x) {
  var r = {};
  Object.keys(x || {}).forEach(function (k) {
    var pid = parseInt(k, 10), v = x[k] || {}, u = Number(v.u), n = parseInt(v.n, 10) || 0, man = Number(v.man) || 0;
    if (pid > 0 && isFinite(u) && u >= 0) r[pid] = { u: u, n: n, man: man >= 0 ? man : 0 };
  });
  return r;
}

/** Fin du contrôle d'un BL. Non conforme : motif obligatoire, PDF par mail tout de suite. */
function blTerminer_(m, q) {
  var o = blOuvrir_(m, q), pointes = pointesPropres_(q.pointes);
  if (!manuelAutorise_()) Object.keys(pointes).forEach(function (k) {
    if (pointes[k].man) throw new Error('Le pointage à la main est interdit : scanne les cartons');
  });
  o.lignes.forEach(function (l) { if (pointes[l.pid]) { pointes[l.pid].ref = l.ref; pointes[l.pid].nom = l.nom; } });
  var r = conformiteBL_(o.lignes, pointes);
  var motif = MOTIFS[q.motif] ? q.motif : '', texte = String(q.texte || '').trim().slice(0, 500);
  if (!r.conforme && !motif) throw new Error('MOTIF');
  if (motif === 'autre' && !texte) throw new Error('Précise le motif « Autre »');
  var c = { id: 'CTL-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '-' + o.bl.id, bl_id: o.bl.id, bl: o.bl.name, client: o.bl.client,
    magasinier_id: m.id, nom: m.nom, mode: essai_() ? 'essai' : 'reel', debut: q.debut || new Date().toISOString(), fin: new Date().toISOString(),
    statut: r.conforme ? 'conforme' : 'non_conforme', motif: r.conforme ? '' : motif, texte: r.conforme ? '' : texte,
    lignes: JSON.stringify(r.lignes), manuel: r.manuel, pdf_id: '' };
  var erreur = '';
  if (!r.conforme) {
    try {
      var pdf = pdfControle_(c, r);
      try { c.pdf_id = enregistrerPdf_(pdf); } catch (e) { /* le mail part quand même */ }
      mailControle_(c, r, pdf);
    } catch (e) { erreur = 'mail non envoyé : ' + e.message; }
  }
  ajouter_('Controles', c);
  return { statut: c.statut, ecarts: r.ecarts.length, manuel: r.manuel, erreur: erreur };
}

/** Dernier contrôle de chaque BL : {bl_id: ligne} */
function derniersControles_() {
  var r = {};
  lire_('Controles').forEach(function (c) { if (!r[c.bl_id] || c.fin > r[c.bl_id].fin) r[c.bl_id] = c; });
  return r;
}

function libelleMotif_(c) { return c.motif ? (MOTIFS[c.motif] || c.motif) + (c.texte ? ' : ' + c.texte : '') : ''; }

function pdfControle_(c, r) {
  var essai = c.mode !== 'reel', logo = logoData_();
  var cols = [['Réf.', function (l) { return l.ref; }], ['Article', function (l) { return l.nom; }],
    ['Attendu (u)', function (l) { return nb_(l.attenduU); }], ['Pointé (u)', function (l) { return nb_(l.pointeU); }],
    ['Écart (u)', function (l) { return nb_(l.ecartU); }], ['Cartons att./pointés', function (l) { return l.upc ? nb_(l.attenduC) + ' / ' + nb_(l.pointeC) : '–'; }],
    ['État', function (l) { return { ok: 'OK', manque: 'MANQUE', trop: 'EN TROP', pas_dans_bl: 'PAS DANS LE BL' }[l.statut] + (l.manU ? ' (dont ' + nb_(l.manU) + ' u sans scan)' : ''); }]];
  var html = '<html><head><meta charset="utf-8"><style>' + STYLE_PDF_ + '</style></head><body>' +
    enTetePdf_(logo, 'Contrôle BL ' + c.bl, c.client, essai) +
    '<p><span class="k"><b>Magasinier :</b> ' + esc_(c.nom) + '</span><span class="k"><b>Contrôlé le :</b> ' + dateFr_(c.fin) + '</span></p>' +
    '<p style="font-size:13pt;color:' + (r.conforme ? '#017E84' : '#c0392b') + '"><b>' + (r.conforme ? 'CONFORME' : 'NON CONFORME') + '</b>' +
    (c.motif ? ' – motif : ' + esc_(libelleMotif_(c)) : '') + '</p>' +
    (r.manuel ? '<p>' + r.manuel + ' ligne(s) pointée(s) à la main (sans scan).</p>' : '') +
    tableau_('Lignes du BL', r.lignes, cols, '#714B67') + '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'bl.html').getAs('application/pdf').setName(c.bl.replace(/\W/g, '-') + (essai ? '-ESSAI' : '') + '.pdf');
}

function mailControle_(c, r, pdf) {
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT);
  if (!dest) return;
  var essai = c.mode !== 'reel';
  MailApp.sendEmail({
    to: dest,
    subject: (essai ? '[ESSAI] ' : '') + 'BL NON CONFORME ' + c.bl + ' – ' + c.client + ' – ' + libelleMotif_(c),
    htmlBody: '<p>Le BL <b>' + esc_(c.bl) + '</b> (' + esc_(c.client) + ') a été contrôlé NON CONFORME par <b>' + esc_(c.nom) + '</b> le ' + dateFr_(c.fin) + '.</p>' +
      '<p>Motif : <b>' + esc_(libelleMotif_(c)) + '</b></p><ul>' +
      r.ecarts.map(function (l) {
        return '<li>' + esc_(l.ref) + ' : attendu ' + nb_(l.attenduU) + ' u, pointé ' + nb_(l.pointeU) + ' u (' +
          { manque: 'manque', trop: 'en trop', pas_dans_bl: 'pas dans le BL' }[l.statut] + ' ' + nb_(Math.abs(l.ecartU)) + ' u)</li>';
      }).join('') + '</ul>' +
      '<p>Le BL est déjà validé dans Odoo : si la marchandise sortie est différente, le stock Odoo est faux et doit être corrigé (retour ou ajustement).</p>' +
      '<p>Le détail est en pièce jointe.</p>' + alerteCle_(),
    attachments: [pdf], name: 'EJEM Pointage BL'
  });
}

/* ===================== Bilan du soir (16 h 30, lundi à samedi) ===================== */

/** À lancer une fois dans l'éditeur : crée le déclencheur quotidien du bilan. */
function activerBilan() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction && t.getHandlerFunction() === 'bilanSoir') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('bilanSoir').timeBased().atHour(BILAN_HEURE).nearMinute(BILAN_MINUTE).everyDays(1).inTimezone(TZ).create();
}

function bilanSoir(maintenant) {
  var now = maintenant ? new Date(maintenant) : new Date();
  if (Utilities.formatDate(now, TZ, 'u') === '7') return null;   // dimanche
  var depuis = reglage_('bilan_dernier', '') || new Date(now.getTime() - 86400000).toISOString();
  var valides = odoo_('stock.picking', 'search_read', [domaineBL_().concat([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(depuis)], ['date_done', '<', utcOdoo_(now)]])],
    { fields: ['name', 'partner_id', 'date_done'], order: 'date_done asc' });
  var ctl = derniersControles_(), lim30 = new Date(now.getTime() - 30 * 86400000).toISOString();
  var tous = Object.keys(ctl).map(function (k) { return ctl[k]; }).filter(function (c) { return c.fin >= lim30; })
    .map(function (c) { return { bl: c.bl, client: c.client, nom: c.nom, fin: c.fin, statut: c.statut, motif: libelleMotif_(c), manuel: Number(c.manuel || 0), mode: c.mode, lignes: JSON.parse(c.lignes || '[]') }; });
  var periode = tous.filter(function (c) { return c.fin >= depuis; }).sort(function (a, b) { return a.fin < b.fin ? -1 : 1; });
  var sans = valides.filter(function (p) { var c = ctl[p.id]; return !c; })
    .map(function (p) { return { bl: p.name, client: Array.isArray(p.partner_id) ? p.partner_id[1] : '', date: isoOdoo_(p.date_done) }; });
  var s = statsBilan_(tous, depuis);
  var b = { depuis: depuis, jusqua: now.toISOString(), stats: s, controles: periode, sansControle: sans, valides: valides.length };
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT), essai = essai_();
  if (dest) MailApp.sendEmail({
    to: dest,
    subject: (essai ? '[ESSAI] ' : '') + 'Bilan pointage BL du ' + Utilities.formatDate(now, TZ, 'dd/MM/yyyy') + ' – ' +
      (s.tauxJour === null ? 'aucun contrôle' : s.tauxJour + ' % conformes') + ', ' + sans.length + ' BL sans contrôle',
    htmlBody: htmlBilan_(b), attachments: [Utilities.newBlob(htmlBilan_(b, true), 'text/html', 'bilan.html').getAs('application/pdf').setName('Bilan-BL-' + Utilities.formatDate(now, TZ, 'yyyy-MM-dd') + '.pdf')],
    name: 'EJEM Pointage BL'
  });
  setReglage_('bilan_dernier', now.toISOString());
  return b;
}

function htmlBilan_(b, pdf) {
  var s = b.stats, pc = function (x) { return x === null ? '–' : String(x).replace('.', ',') + ' %'; };
  return '<html><head><meta charset="utf-8"><style>' + STYLE_PDF_ + '</style></head><body>' +
    (pdf ? enTetePdf_(logoData_(), 'Bilan pointage BL', 'du ' + dateFr_(b.depuis) + ' au ' + dateFr_(b.jusqua), essai_()) : '<h1 style="color:#714B67">Bilan pointage BL</h1><p>Du ' + dateFr_(b.depuis) + ' au ' + dateFr_(b.jusqua) + '</p>') +
    '<table><tr><th>BL conformes (période)</th><th>BL conformes (30 jours)</th><th>BL validés sans contrôle</th><th>Contrôles (période)</th></tr>' +
    '<tr><td><b>' + pc(s.tauxJour) + '</b></td><td><b>' + pc(s.taux30) + '</b> (' + s.nb30 + ' contrôles)</td><td><b style="color:' + (b.sansControle.length ? '#c0392b' : '#017E84') + '">' + b.sansControle.length + '</b> sur ' + b.valides + '</td><td>' + s.nbJour + '</td></tr></table>' +
    (s.top.length ? '<h2>Articles les plus souvent en écart (30 jours)</h2><ol>' + s.top.map(function (a) { return '<li>' + esc_(a.ref) + ' – ' + esc_(a.nom) + ' : ' + a.fois + ' fois</li>'; }).join('') + '</ol>' : '') +
    tableau_('BL validés dans Odoo sans contrôle', b.sansControle, [['BL', function (l) { return l.bl; }], ['Client', function (l) { return l.client; }], ['Validé le', function (l) { return dateFr_(l.date); }]], '#c0392b') +
    tableau_('Contrôles de la période', b.controles, [['BL', function (l) { return l.bl; }], ['Client', function (l) { return l.client; }], ['Magasinier', function (l) { return l.nom; }],
      ['Heure', function (l) { return dateFr_(l.fin); }], ['Résultat', function (l) { return l.statut === 'conforme' ? 'Conforme' : 'NON CONFORME'; }],
      ['Motif', function (l) { return l.motif; }], ['Sans scan', function (l) { return l.manuel ? l.manuel + ' ligne(s)' : ''; }]], '#714B67') +
    (b.controles.length || b.sansControle.length ? '' : '<p>Aucun BL validé ni contrôlé sur la période.</p>') + alerteCle_() + '</body></html>';
}
