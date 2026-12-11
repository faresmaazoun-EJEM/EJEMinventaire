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
