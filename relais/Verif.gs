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
