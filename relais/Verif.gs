/**
 * EJEM Inventaire – vérificateur de code-barres (lecture seule).
 * Un code scanné → l'article, les unités de ce code, tous ses conditionnements, sa photo
 * et les emplacements (noms seulement) où Odoo le range.
 */

function verifier_(m, q) {
  var code = String(q.code || '').trim();
  if (!code) throw new Error('Scanne un code-barres');
  var type = 'conditionnement', pid = null, scan = null;
  var c = odoo_('product.uom', 'search_read', [[['barcode', '=', code]]], { fields: ['product_id', 'uom_id', 'barcode'], limit: 1 })[0];
  if (!c) c = odoo_('product.uom', 'search_read', [[['barcode', '=ilike', code]]], { fields: ['product_id', 'uom_id', 'barcode'], limit: 1 })[0];
  if (c) { pid = m2o_(c.product_id); scan = { uom: m2o_(c.uom_id) }; }
  else {
    var p0 = odoo_('product.product', 'search_read', [[['barcode', '=', code]]], { fields: ['id'], limit: 1, context: { active_test: false } })[0];
    if (!p0) return { trouve: false, code: code };
    pid = p0.id; type = 'article';
  }
  var p = odoo_('product.product', 'read', [[pid]], { fields: ['default_code', 'name', 'x_studio_pcb', 'x_studio_unites_par_palette', 'product_tmpl_id', 'image_128', 'barcode', 'active'], context: { active_test: false } })[0];
  var tmpl = odoo_('product.template', 'read', [[m2o_(p.product_tmpl_id)]], { fields: ['uom_ids'] })[0] || {};
  var codes = odoo_('product.uom', 'search_read', [[['product_id', '=', pid]]], { fields: ['uom_id', 'barcode'] });
  var uomIds = {};
  (tmpl.uom_ids || []).forEach(function (id) { uomIds[id] = true; });
  codes.forEach(function (x) { uomIds[m2o_(x.uom_id)] = true; });
  var uoms = {};
  if (Object.keys(uomIds).length) odoo_('uom.uom', 'read', [Object.keys(uomIds).map(Number)], { fields: ['name', 'factor'] })
    .forEach(function (u) { uoms[u.id] = u; });
  var codeDe = {}; codes.forEach(function (x) { if (x.barcode) codeDe[m2o_(x.uom_id)] = x.barcode; });
  var conds = Object.keys(uoms).map(function (id) {
    var u = uoms[id], nom = String(u.name || '');
    return { nom: nom, u: Number(u.factor || 0), code: codeDe[id] || '', palette: /^\s*palette/i.test(nom), scanne: !!(scan && scan.uom === Number(id)) };
  }).sort(function (a, b) { return a.u - b.u; });
  var unites = type === 'article' ? 1 : ((uoms[scan.uom] || {}).factor || 0);
  var nomScan = type === 'article' ? 'Unité (code de l\'article)' : String((uoms[scan.uom] || {}).name || '');
  var quants = odoo_('stock.quant', 'search_read', [[['product_id', '=', pid], ['location_id.usage', '=', 'internal'], ['quantity', '>', 0]]],
    { fields: ['location_id'] });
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
