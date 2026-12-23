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

function rpc_(c, service, method, args) {
  var res = UrlFetchApp.fetch(c.url + '/jsonrpc', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ jsonrpc: '2.0', method: 'call', id: 1, params: { service: service, method: method, args: args } })
  });
  var body = JSON.parse(res.getContentText());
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
  try { return appel(); } catch (e) {
    // Identifiant gardé mais refusé par Odoo : rien n'a été fait côté Odoo. On refait une vraie connexion, puis l'appel repart une seule fois.
    // Deux réponses d'Odoo veulent dire cela : « Access Denied » (clé expirée, compte désactivé) et, si le compte de l'identifiant n'existe plus,
    // « Record does not exist… res.users(<identifiant>,) » (vu sur le vrai Odoo le 23/12/2026). Toute autre erreur remonte telle quelle, sans être rejouée.
    var perdu = e.absent && String(e.message).indexOf('res.users(' + MEMO_.uid + ',') >= 0;
    if (!(e.refus || perdu) || !MEMO_.uidGarde) throw e;
    oublierUid_();
    return appel();
  }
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
function referentielOdoo_(locId, unite) {
  unite = unite || 'palette';
  var tous = conditionnements_(), codes = {}, autres = {}, ids = {}, taille = {};
  Object.keys(tous).forEach(function (k) {
    var x = tous[k]; ids[x.p] = true;
    if (x.k === unite) { codes[k] = { p: x.p, u: x.u }; if (!taille[x.p] || x.u > taille[x.p]) taille[x.p] = x.u; }
    else autres[k] = { p: x.p, u: x.u, k: x.k };
  });

  if (unite === 'unite') { var ca = cartonsDe_(tous); Object.keys(ca).forEach(function (p) { if (ca[p].length === 1) taille[p] = ca[p][0]; }); }

  var quants = odoo_('stock.quant', 'search_read',
    [[['location_id', 'in', Object.keys(ZONES_ODOO).map(Number)], ['quantity', '!=', 0]]],
    { fields: ['product_id', 'location_id', 'quantity'], order: 'quantity desc' });
  quants.forEach(function (q) { ids[m2o_(q.product_id)] = true; });

  var produits = {}, cartons = {};
  odoo_('product.product', 'read', [Object.keys(ids).map(Number)],
    { fields: ['default_code', 'name', 'barcode', 'x_studio_unites_par_palette', 'x_studio_pcb'], context: { active_test: false } })
    .forEach(function (p) {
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
  var parQte = {}, jour = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  envoi.forEach(function (e) {
    if (e.quantId) (parQte[e.qte] = parQte[e.qte] || []).push(e.quantId);
    else odoo_('stock.quant', 'create', [{ product_id: e.pid, location_id: locId, inventory_quantity: e.qte, inventory_date: jour }]);
  });
  Object.keys(parQte).forEach(function (q) {
    odoo_('stock.quant', 'write', [parQte[q], { inventory_quantity: Number(q), inventory_date: jour }]);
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

/** Joint un PDF à un enregistrement Odoo (contrôle qualité ou réception). */
function joindreOdoo_(model, id, nom, base64) {
  return odoo_('ir.attachment', 'create', [{ name: nom, datas: base64, res_model: model, res_id: id, mimetype: 'application/pdf' }]);
}
