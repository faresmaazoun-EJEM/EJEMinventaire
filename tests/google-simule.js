// Services Google et Odoo simulés en mémoire pour tester le relais sans compte Google ni Odoo.
const fs = require('fs');
const vm = require('vm');
const crypto = require('crypto');

/** Filtre simple façon domaine Odoo (=, !=, in, ilike, >=, <, child_of toujours vrai). */
function filtre(o, dom) {
  return (dom || []).every((t) => {
    if (!Array.isArray(t)) return true;
    let v = o[t[0]]; if (Array.isArray(v)) v = v[0];
    switch (t[1]) {
      case '=': return v === t[2]; case '!=': return t[2] === false ? !!v : v !== t[2];
      case 'not in': return !t[2].includes(v); case 'child_of': return t[0] !== 'location_dest_id' || v === undefined || v === t[2];
      case 'in': return t[2].includes(v); case '=ilike': return String(v).toLowerCase() === String(t[2]).toLowerCase(); case 'ilike': return String(v).toLowerCase().includes(String(t[2]).toLowerCase());
      case '>=': return v === undefined || v >= t[2]; case '<': return v === undefined || v < t[2];
      case '>': return v === undefined || v > t[2];
      default: return true;
    }
  });
}

/** Domaine Odoo évalué pour de vrai : notation préfixée (« | », « & »), « et » entre les termes. « move_id.is_inventory » lit le champ « inventaire ». */
function domaine(o, dom) {
  let i = 0;
  const val = (k) => { const v = k === 'move_id.is_inventory' ? !!o.inventaire : o[k]; return Array.isArray(v) ? v[0] : v; };
  const feuille = (t) => {
    const v = val(t[0]);
    switch (t[1]) {
      case '=': return v === t[2]; case '!=': return v !== t[2]; case 'in': return t[2].includes(v);
      case '>': return v > t[2]; case '>=': return v >= t[2]; case '<': return v < t[2]; case '<=': return v <= t[2];
      default: throw new Error('opérateur non simulé : ' + t[1]);
    }
  };
  const terme = () => { const t = dom[i++]; if (t === '|' || t === '&') { const a = terme(), b = terme(); return t === '|' ? a || b : a && b; } return feuille(t); };
  let r = true; while (i < dom.length) r = terme() && r;
  return r;
}

/** Petit Odoo de test : 2 emplacements remplis, quelques codes palettes. */
function odooFictif() {
  const o = {
    appels: [], ecritures: [], comptes: {}, crees: [],
    locations: { 5: { id: 5, x_studio_palettes_occupees: 4 }, 15: { id: 15, x_studio_palettes_occupees: 3 }, 16: { id: 16, x_studio_palettes_occupees: 0 }, 19: { id: 19, x_studio_palettes_occupees: 435 } },
    codes: [
      { id: 1, barcode: 'Palette de 48 CARTONS', product_id: [100, 'A'], uom_id: [147, 'PALETTE 48000'] },
      { id: 2, barcode: 'Palette de 20 cartons de 50 PCB', product_id: [101, 'B'], uom_id: [148, 'PALETTE 1000'] },
      { id: 3, barcode: 'Palette de 10 cartons de 100 PCB', product_id: [102, 'C'], uom_id: [148, 'PALETTE 1000'] },
      { id: 4, barcode: 'Palette SS2 article D', product_id: [103, 'D'], uom_id: [149, 'PALETTE 500'] },
      { id: 5, barcode: '6191111111111', product_id: [104, 'E'], uom_id: [35, 'carton 1000'] },
      { id: 6, barcode: 'Carton de 200 F', product_id: [105, 'F'], uom_id: [49, 'carton 200'] },
      { id: 7, barcode: 'Palette de 20 cartons E', product_id: [104, 'E'], uom_id: [38, 'palette 20000'] },
      { id: 8, barcode: 'Sac de 25 F', product_id: [105, 'F'], uom_id: [63, 'sac 25'] }
    ],
    uoms: { 147: [48000, 'PALETTE 48000'], 148: [1000, 'palette 1000'], 149: [500, 'palette 500'], 35: [1000, 'carton 1000'], 49: [200, 'carton 200'], 38: [20000, 'palette 20000'], 63: [25, 'sac 25'], 1: [1, 'Unité(s)'] },
    produits: {
      100: { default_code: 'REF-A', name: 'Article A', barcode: '6191234567890', x_studio_unites_par_palette: 48000 },
      101: { default_code: 'REF-B', name: 'Article B', barcode: false, x_studio_unites_par_palette: 1000 },
      102: { default_code: 'REF-C', name: 'Article C', barcode: false, x_studio_unites_par_palette: 1000 },
      103: { default_code: 'REF-D', name: 'Article D', barcode: false, x_studio_unites_par_palette: 500 },
      104: { default_code: 'REF-E', name: 'Article E', barcode: false, x_studio_unites_par_palette: 20000, x_studio_pcb: 1000, x_studio_article_alimentaire: true, description_sale: 'Barquette\nATTESTATION SANITAIRE 2024/034 EA/51/2024 ' },
      105: { default_code: 'REF-F', name: 'Article F', barcode: false, x_studio_unites_par_palette: 4000, x_studio_pcb: 200 }
    },
    // SS1 : A = 2 palettes (96000), B = 2 palettes (2000) ; SS2 : D = 1 palette
    quants: [
      { id: 900, product_id: [100, 'A'], location_id: [5, 'SS1'], quantity: 96000 },
      { id: 901, product_id: [101, 'B'], location_id: [5, 'SS1'], quantity: 2000 },
      { id: 902, product_id: [103, 'D'], location_id: [15, 'SS2'], quantity: 500 },
      { id: 903, product_id: [104, 'E'], location_id: [19, 'SS3'], quantity: 5000 },
      { id: 904, product_id: [105, 'F'], location_id: [19, 'SS3'], quantity: 2000 }
    ],
    pickings: [
      { id: 500, name: 'SH2612-04305', partner_id: [1, 'CLIENT X'], date_done: '2026-12-12 08:00:00', state: 'done', picking_type_id: 2 },
      { id: 501, name: 'SH2612-04306', partner_id: [2, 'CLIENT Y'], date_done: '2026-12-12 09:00:00', state: 'done', picking_type_id: 2 },
      { id: 502, name: 'SHLAC2612-02664', partner_id: [3, 'LAC'], date_done: '2026-12-12 09:30:00', state: 'done', picking_type_id: 11 },
      { id: 700, name: '#02304', partner_id: [34541, 'Ibtissem Slimeni'], date_done: false, state: 'assigned', picking_type_id: 7, location_id: [26, 'SS/Stock'], location_dest_id: [21, 'LAC/SHOWROOM LAC'] },
      { id: 701, name: '#02306', partner_id: false, date_done: false, state: 'assigned', picking_type_id: 7, location_id: [26, 'SS/Stock'], location_dest_id: [5, 'SS/Stock/(SS1) palette RDC'] },
      { id: 600, name: 'RCP2612-03021', partner_id: [40, 'LARPLAST'], date_done: '2026-12-12 10:00:00', state: 'done', picking_type_id: 1, origin: 'PO123' },
      { id: 601, name: 'RCP2612-03022', partner_id: [41, 'AUTRE FOURNISSEUR'], date_done: '2026-12-12 11:00:00', state: 'done', picking_type_id: 1 }
    ],
    moves: [
      { id: 1, picking_id: 500, product_id: [104, 'E'], quantity: 3000, product_uom_qty: 3000, product_uom: [1, 'Unité(s)'], state: 'done' },
      { id: 2, picking_id: 500, product_id: [105, 'F'], quantity: 400, product_uom_qty: 400, product_uom: [1, 'Unité(s)'], state: 'done' },
      { id: 3, picking_id: 501, product_id: [105, 'F'], quantity: 200, product_uom_qty: 200, product_uom: [1, 'Unité(s)'], state: 'done' },
      { id: 4, picking_id: 600, product_id: [105, 'F'], quantity: 1000, product_uom_qty: 1000, product_uom: [1, 'Unité(s)'], state: 'done' },
      { id: 5, picking_id: 600, product_id: [104, 'E'], quantity: 20000, product_uom_qty: 20000, product_uom: [1, 'Unité(s)'], state: 'done' },
      { id: 6, picking_id: 600, product_id: [105, 'F'], quantity: 800, product_uom_qty: 800, product_uom: [1, 'Unité(s)'], state: 'done' },
      { id: 7, picking_id: 700, product_id: [105, 'F'], quantity: 400, product_uom_qty: 400, product_uom: [1, 'Unité(s)'], state: 'assigned' }
    ],
    mouvements: [],
    fournisseurs: [{ id: 40, name: 'LARPLAST', supplier_rank: 3, is_company: true }, { id: 41, name: 'AUTRE FOURNISSEUR', supplier_rank: 1, is_company: true }, { id: 42, name: 'CLIENT', supplier_rank: 0, is_company: true }],
    qualite: [{ id: 486, name: 'QC00486', picking_id: [600, 'RCP2612-03021'], quality_state: 'pass', control_date: '2026-12-12 12:00:00' },
      { id: 487, name: 'QC00487', picking_id: [601, 'RCP2612-03022'], quality_state: 'fail', control_date: '2026-12-12 12:30:00' }],
    employes: [
      { id: 3, name: 'RIADH SASSI', identification_id: '11111111' },
      { id: 8, name: 'louay ben hareb', identification_id: '22222222' },
      { id: 18, name: 'Ahmed Soussi', identification_id: false }
    ],
    // Équipe du magasin Lac (données inventées) et mouvements de l'emplacement 21.
    employesLac: [
      { id: 2, name: 'HOUDA TEST', identification_id: '33333333', user_id: [6, 'Houda'], image_128: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' },
      { id: 4, name: 'Mariem Test', identification_id: '44444444', user_id: [7, 'Mariem'] },
      { id: 15, name: 'Fares Test', identification_id: false, user_id: [5, 'Fares'] }
    ],
    mouvementsLac: []
  };
  o.execute = (model, method, args, kw) => {
    o.appels.push({ model, method, args, kw });
    if (method === 'write' || method === 'create') {
      o.ecritures.push({ model, method, args, kw });
      if (model === 'stock.quant' && method === 'write') args[0].forEach((id) => { o.comptes[id] = Object.assign({}, o.comptes[id], args[1]); });
      if (model === 'stock.quant' && method === 'create') [].concat(args[0]).forEach((v) => { const id = 5000 + o.crees.length; o.crees.push(Object.assign({ id, quantity: 0 }, v, { product_id: [v.product_id, 'P'], location_id: [v.location_id, 'L'] })); });
      return method === 'create' ? 999 : true;
    }
    const dom = args[0];
    // Contrôle après envoi : Odoo relu avec les quantités comptées écrites (sauf si o.ignorerEcritures).
    if (model === 'stock.quant' && dom.some((t) => t[0] === 'inventory_quantity_set')) {
      const locs = dom.find((t) => t[0] === 'location_id')[2], pids = (dom.find((t) => t[0] === 'product_id') || [])[2];
      if (o.ignorerEcritures) return [];
      return o.quants.concat(o.crees).map((q) => Object.assign({}, q, o.comptes[q.id] || {}))
        .filter((q) => locs.includes(q.location_id[0]) && (!pids || pids.includes(q.product_id[0])) && q.inventory_quantity !== undefined)
        .map((q) => Object.assign({ inventory_quantity_set: true }, q));
    }
    // Lignes de bons de livraison par article au Lac (liste du mois).
    if (model === 'stock.move.line' && method === 'formatted_read_group') { if (o.pasSorties) throw new Error('Accès refusé'); if ((args[1] || kw || {}).aggregates && JSON.stringify(args).includes('"location_dest_id","="')) return (o.arrivees || []); return Object.keys(o.sortiesLac || {}).map((id) => ({ product_id: [Number(id), 'P'], __count: o.sortiesLac[id] })); }
    if (model === 'sale.order.line' && method === 'formatted_read_group') { if (o.pasVentes) throw new Error('Accès refusé'); return Object.keys(o.ventesLac || {}).map((id) => ({ product_id: [Number(id), 'P'], 'price_subtotal:sum': o.ventesLac[id] })); }
    if (model === 'stock.location') return args[0].map((id) => o.locations[id]);
    if (model === 'product.uom') return o.codes.filter((c) => filtre(c, dom));
    if (model === 'uom.uom') return args[0].map((id) => ({ id, factor: o.uoms[id][0], name: o.uoms[id][1] }));
    if (model === 'stock.quant' && dom[0][0] === 'location_id.usage') return o.quants.filter((q) => { const p = o.produits[q.product_id[0]] || {}; return q.quantity && p.x_studio_article_alimentaire && p.sale_ok !== false; }).map((q) => ({ product_tmpl_id: q.product_id, ...q }));
    if (model === 'stock.quant' && method === 'formatted_read_group') { const g = {}; o.quants.filter((q) => ![21, 31, 40].includes(q.location_id[0])).forEach((q) => { g[q.product_id[0]] = (g[q.product_id[0]] || 0) + q.quantity; }); return Object.keys(g).map((id) => ({ product_id: [Number(id), 'P'], 'quantity:sum': g[id] })); }
    if (model === 'stock.quant' && dom[0][0] === 'product_id') return o.quants.filter((q) => q.product_id[0] === dom[0][2] && q.quantity > 0);
    if (model === 'stock.quant') return o.quants.concat(dom[0][2].some((x) => x === 21 || x === 31) ? o.crees : []).filter((q) => dom[0][2].includes(q.location_id[0]) && dom.every((t) => t[0] !== 'product_id' || t[2].includes(q.product_id[0]))).map((q) => ({ product_tmpl_id: q.product_id, ...q }));
    // Comme dans Odoo : pour le compte du relais, qty_available ne compte que le dépôt, et l'entrepôt du Lac (2) lui est refusé.
    if ([].concat((kw && kw.context && kw.context.warehouse_id) || 1).some((w) => w !== 1)) throw new Error("Désolé, Riadh Sassi (id=13) n'a pas d'accès 'lire' à : Entrepôt");
    const enStock = (id) => o.quants.filter((q) => q.product_id[0] === Number(id) && ![21, 31].includes(q.location_id[0])).reduce((s, q) => s + q.quantity, 0);
    if (model === 'quality.alert' && method === 'search_count' && dom[0][0] === 'product_tmpl_id') { o.domSemblables = dom; if (o.pasAlertes) throw new Error('Accès refusé'); return o.ncSemblables || 0; }
    if (model === 'quality.alert' && method === 'search_count') return (o.alertesAnciennes || 0);
    if (model === 'product.template' && method === 'search_read') {
      if (!dom.some((t) => t[0] === 'id' && t[1] === 'in')) { const seul = dom.find((t) => t[0] === 'id'); return Object.keys(o.produits).map(Number).filter((id) => (!seul || id === seul[2]) && o.produits[id].x_studio_article_alimentaire && (!dom.some((t) => t[0] === 'x_studio_attestation_sanitaire') || o.produits[id].x_studio_attestation_sanitaire) && (!dom.some((t) => t[0] === 'sale_ok') || o.produits[id].sale_ok !== false) && (!dom.some((t) => t[0] === 'qty_available') || enStock(id) > 0)).map((id) => ({ id, ...o.produits[id], qty_available: enStock(id) })); }
      const ids = (dom.find((t) => t[0] === 'id') || [])[2] || [], att = dom.some((t) => t[0] === 'x_studio_attestation_sanitaire');
      return ids.filter((id) => o.produits[id] && (!att || o.produits[id].x_studio_attestation_sanitaire))
        .map((id) => ({ id, ...(kw && kw.order ? o.produits[id] : {}), x_studio_article_alimentaire: !!o.produits[id].x_studio_article_alimentaire }));
    }
    if (model === 'product.template') return args[0].map((id) => ({ id, uom_ids: (o.produits[id] || {}).uom_ids || [] }));
    if (model === 'purchase.order.line' && method === 'read') return args[0].map((id) => (o.lignesAchat || []).find((l) => l.id === id)).filter(Boolean);
    if (model === 'purchase.order.line') {
      if (o.pasAchats) throw new Error('Accès refusé');
      const parts = (dom.find((t) => t[0] === 'partner_id') || [])[2] || [];
      const dp = dom.filter((t) => t[0] === 'date_planned');
      return (o.lignesAchat || []).filter((l) => (!parts.length || parts.includes(l.partner_id[0]) || parts.includes((o.fournisseurs.find((f) => f.id === l.partner_id[0]) || {}).parent)) && filtre(l, dp));
    }
    if (model === 'product.product' && method === 'search_read') {
      if (dom.some((x) => x[0] === 'type')) return Object.keys(o.produits).map((id) => ({ id: Number(id), uom_id: [1, 'Unité(s)'], ...o.produits[id] }));
      const bc = dom.find((x) => Array.isArray(x) && x[0] === 'barcode');
      if (bc) return Object.keys(o.produits).filter((id) => o.produits[id].barcode === bc[2]).map((id) => ({ id: Number(id) }));
      const s = String((dom.find((x) => Array.isArray(x) && x[0] === 'default_code') || [])[2] || '').toLowerCase();
      return Object.keys(o.produits).map((id) => ({ id: Number(id), ...o.produits[id] })).filter((p) => !s || (p.default_code + ' ' + p.name).toLowerCase().includes(s));
    }
    if (model === 'product.product') return args[0].filter((id) => o.produits[id]).map((id) => ({ id, uom_id: [1, 'Unité(s)'], product_tmpl_id: [id, 'T'], type: 'consu', ...o.produits[id] }));
    if (model === 'stock.picking' && method === 'search_count') return o.blAnnee === undefined ? 0 : o.blAnnee;
    if (model === 'stock.picking' && dom.some((t) => t[0] === 'sale_id')) return (o.blCommandes || []).filter((x) => filtre(x, dom.filter((t) => ['state', 'date_done', 'backorder_id', 'create_date'].includes(t[0]))));
    if (model === 'stock.picking') {
      const co = dom.find((t) => t[1] === 'child_of' && Array.isArray(t[2]));
      return o.pickings.filter((p) => filtre(p, dom.filter((t) => !String(t[0]).includes('.') && t !== co)) &&
        (!co || co[2].includes(p.partner_id[0]) || co[2].includes((o.fournisseurs.find((f) => f.id === p.partner_id[0]) || {}).parent)));
    }
    if (model === 'stock.move') return o.moves.filter((m) => filtre(m, dom.filter((t) => !String(t[0]).includes('.') && t[0] !== 'picking_code'))).map((m) => ({ product_qty: m.product_uom_qty, ...m }));
    // Alerte qualité : dernières réceptions d'un article (lignes de mouvement tirées des mouvements simulés, de la plus récente à la plus ancienne).
    if (model === 'stock.move.line' && dom.some((t) => t[0] === 'picking_id.picking_type_id')) {
      if (o.pasMouvements) throw new Error('Accès refusé');
      const type = dom.find((t) => t[0] === 'picking_id.picking_type_id')[2], pid = dom.find((t) => t[0] === 'product_id')[2];
      return o.moves.map((mv) => ({ mv, p: o.pickings.find((p) => p.id === mv.picking_id) })).filter((x) => x.p && x.p.picking_type_id === type && x.mv.state === 'done' && x.mv.product_id[0] === pid)
        .map((x) => ({ picking_id: [x.p.id, x.p.name], quantity_product_uom: x.mv.quantity, date: x.p.date_done })).sort((a, b) => (a.date < b.date ? 1 : -1));
    }
    // Comptage ciblé : mouvements d'UN article (« = »), domaine évalué pour de vrai, tri et limite respectés.
    if (model === 'stock.move.line' && dom.some((t) => Array.isArray(t) && t[0] === 'product_id' && t[1] === '=')) {
      if (o.pasMouvements) throw new Error('Accès refusé');
      const sens = /date desc/.test((kw && kw.order) || '') ? -1 : 1;
      const l = (o.lignesCible || []).filter((x) => domaine(x, dom)).sort((x, y) => (x.date < y.date ? -sens : x.date > y.date ? sens : 0));
      return (kw && kw.limit ? l.slice(0, kw.limit) : l).map((x, k) => ({ id: 41000 + k, ...x }));
    }
    if (model === 'stock.move.line' && dom.some((t) => t[0] === 'move_id.is_inventory' && t[2]) && kw.fields.includes('location_dest_id')) return (o.ajustements || []).filter((x) => domaine({ state: 'done', inventaire: true, ...x }, dom));
    if (model === 'stock.move.line' && dom.some((t) => t[0] === 'move_id.is_inventory')) {
      const d = dom.find((t) => t[0] === 'date')[2], pids = dom.find((t) => t[0] === 'product_id')[2];
      return o.mouvementsLac.filter((x) => x.date >= d && pids.includes(x.product_id[0]));
    }
    if (model === 'stock.move.line') return o.mouvements;
    if (model === 'res.partner' && method === 'read') {
      if (o.pasDelais && kw && kw.fields && kw.fields.includes('on_time_rate')) throw new Error('Accès refusé');
      return args[0].map((id) => o.fournisseurs.find((p) => p.id === id)).filter(Boolean).map((p) => ({ commercial_partner_id: [p.parent || p.id, 'X'], on_time_rate: -1, ...p }));
    }
    if (model === 'res.partner') return o.fournisseurs.filter((p) => p.supplier_rank > 0);
    if (model === 'product.supplierinfo') return (o.supplierinfo || []).filter((x) => !dom.some((t) => String(t[0]).includes('attestation')) || x.att);
    if (model === 'quality.check') { if (o.pasQualite) throw new Error('Accès refusé'); return o.qualite.filter((c) => filtre(c, dom.filter((t) => !String(t[0]).includes('.')))); }
    if (model === 'quality.alert' && method === 'search_read' && dom[0][0] === 'stage_id.done') { if (o.pasAlertes) throw new Error('Accès refusé'); return (o.alertesLog || []).filter((a) => !a.date_close); }
    if (model === 'helpdesk.ticket' && dom.length === 1 && dom[0][0] === 'close_date') { if (o.pasTickets) throw new Error('Accès refusé'); return (o.tickets || []).filter((x) => !x.close_date); }
    if (model === 'quality.alert.stage') return (o.etapesAlerte || []).filter((x) => dom[0][2].includes(x.name));
    if (model === 'quality.tag') return (o.etiquettesAlerte || []).filter((x) => dom[0][2].includes(x.name));
    if (model === 'quality.alert.team') return [{ id: 1 }];
    if (model === 'quality.reason') return (o.causesAlerte || []).filter((x) => dom[0][2].includes(x.name));
    if (model === 'quality.alert' && method === 'search_read' && dom[0][0] === 'create_date') { if (o.pasAlertes) throw new Error('Accès refusé'); return (o.alertesLog || []).filter((a) => filtre(a, dom)); }
    if (model === 'helpdesk.ticket' && dom.some((t) => t[0] === 'x_studio_origine_de_la_nc')) { if (o.pasTickets) throw new Error('Accès refusé'); return (o.tickets || []).filter((x) => filtre(x, dom.filter((t) => t[0] === 'create_date')) && (dom[3][2].includes(x.x_studio_origine_de_la_nc) || (x.tags || []).some((t) => dom[4][2].includes(t)))); }
    if (model === 'helpdesk.ticket' && dom.includes('|')) { if (o.pasTickets) throw new Error('Accès refusé'); const deb = dom[2][2]; return (o.tickets || []).filter((x) => x.create_date < dom[0][2] && (x.create_date >= deb || !x.close_date)); }
    if (model === 'rating.rating') return (o.notes || []).filter((x) => filtre(x, dom.filter((t) => t[0] === 'create_date')));
    if (model === 'helpdesk.ticket') return (o.tickets || []).filter((x) => filtre(x, dom.filter((t) => t[0] === 'create_date')) && x.tags.some((t) => dom.find((d) => d[0] === 'tag_ids.name')[2].includes(t)));
    if (model === 'quality.alert' && method === 'search_read') { if (o.pasAlertes) throw new Error('Accès refusé'); return (o.alertesQualite || []).filter((a) => dom[0][2].includes(a.reason_id)); }
    if (model === 'quality.alert') return args[0].map((id) => ({ id, name: 'QA00021' }));
    if (/^hr\.employee/.test(model) && dom[0] && dom[0][0] === 'active') {
      if (o.pasRH && model === 'hr.employee') throw new Error('Accès refusé');
      return o.employes.map((e) => ({ department_id: [5, 'Logistique & Magasinage'], ...e })).concat(o.employesLac.map((e) => ({ department_id: [8, 'VENTE'], ...e }))).map((e) => (model === 'hr.employee' ? e : { ...e, identification_id: undefined }));
    }
    if (/^hr\.employee/.test(model) && dom[0] && dom[0][0] === 'id') {
      if (o.pasRH && model === 'hr.employee') throw new Error('Accès refusé');
      return o.employes.concat(o.employesLac).filter((e) => dom[0][2].includes(e.id));
    }
    if (model === 'hr.employee') { if (o.pasRH) throw new Error('Accès refusé'); return o.employes; }
    if (model === 'hr.employee.public') return o.employes.map((e) => ({ id: e.id, name: e.name }));
    throw new Error('modèle non simulé ' + model);
  };
  return o;
}

function google() {
  const feuilles = {}, props = { ODOO_URL: 'https://odoo.test', ODOO_DB: 'db', ODOO_LOGIN: 'depot', ODOO_KEY: 'k' }, mails = [], fichiers = {};
  const odoo = odooFictif();
  const ecrits = [], compte = { props: 0, allers: 0, ouvertures: 0, lectures: 0 };   // allers : attentes d'Odoo (un lot = une seule)
  const verrou = { pris: false, prises: 0, avantPrise: null };
    // écritures faites dans le classeur et lectures des propriétés : pour les tests de vitesse
  const feuille = (nom) => {
    const d = [];
    const f = {
      d, getName: () => nom,
      getDataRange: () => ({ getValues: () => { compte.lectures++; return d.map((l) => l.slice()); } }),
      getLastRow: () => d.length, getLastColumn: () => Math.max(0, ...d.map((l) => l.length)), getMaxRows: () => 1000, setFrozenRows() {}, deleteRow: (r) => { d.splice(r - 1, 1); }, deleteRows: (r, n) => { d.splice(r - 1, n); },
      getRange: (r, c, nr = 1, nc = 1) => {
        const g = {
          getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => { const v = (d[r - 1 + i] || [])[c - 1 + j]; return v === undefined ? '' : v; })),
          setValue: (v) => { ecrits.push({ nom, r, c, n: 1 }); while (d.length < r) d.push([]); d[r - 1][c - 1] = String(v); return g; },
          setValues: (vals) => { ecrits.push({ nom, r, c, n: (vals[0] || []).length }); vals.forEach((l, i) => l.forEach((v, j) => { while (d.length < r + i) d.push([]); d[r + i - 1][c + j - 1] = String(v); })); return g; },
          setNumberFormat: () => g, setFontWeight: () => g
        };
        return g;
      }
    };
    return f;
  };
  const ss = { getId: () => 'SS', setSpreadsheetTimeZone() {}, getSheetByName: (n) => feuilles[n], insertSheet: (n) => (feuilles[n] = feuille(n)), getSheets: () => Object.values(feuilles), deleteSheet() {} };
  const cache = {}, dossiers = {};
  const dossier = (id) => (dossiers[id] = dossiers[id] || { id, corbeille: false, getId: () => id,
    createFolder: (n) => { const nid = 'DIR' + Object.keys(dossiers).length; dossier(nid).nom = n; return dossiers[nid]; },
    createFile: (b) => { const fid = 'F' + Object.keys(fichiers).length; fichiers[fid] = b; b.dossier = id; return { getId: () => fid }; },
    getFiles: () => { const l = (dossiers[id].copies || []).filter((x) => !x.corbeille); let i = 0; return { hasNext: () => i < l.length, next: () => { const x = l[i++]; return { getName: () => x.nom, setTrashed: (t) => { x.corbeille = t; } }; } }; },
    setTrashed: (t) => { dossiers[id].corbeille = t; } });
  const blob = (bytes, type, name) => { const b = { bytes, type, name, getBytes: () => Buffer.from(bytes), getDataAsString: () => Buffer.from(bytes).toString('utf8'), getAs: (t) => blob(bytes, t, name), setName: (n) => { b.name = n; return b; }, getName: () => b.name }; return b; };
  const ctx = {
    console, JSON, Math, Date, String, Number, Object, Array, parseFloat, parseInt, isNaN, isFinite, Error,
    SpreadsheetApp: { create: () => ss, openById: () => { compte.ouvertures++; return ss; }, flush() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => { compte.props++; return props[k] || null; }, getProperties: () => { compte.props++; return { ...props }; }, setProperty: (k, v) => { props[k] = v; }, deleteProperty: (k) => { delete props[k]; } }) },
    DriveApp: {
      createFolder: () => dossier('D'),
      getFolderById: (id) => dossier(id),
      getFileById: (id) => ({ getBlob: () => fichiers[id], makeCopy: (n, d) => { (d.copies = d.copies || []).push({ nom: n, corbeille: false }); }, setTrashed: (t) => { if (fichiers[id]) fichiers[id].corbeille = t; } })
    },
    CacheService: { getScriptCache: () => ({ get: (k) => cache[k] || null, getAll: (l) => { const r = {}; l.forEach((k) => { if (cache[k]) r[k] = cache[k]; }); return r; }, put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; } }) },
    // Comme Google : reprendre un verrou déjà pris ne fait rien, et un seul releaseLock() le rend.
    LockService: { getScriptLock: () => ({ waitLock() { if (verrou.avantPrise && !verrou.pris) verrou.avantPrise(++verrou.prises); verrou.pris = true; }, releaseLock() { verrou.pris = false; } }) },
    Utilities: {
      sleep: (ms) => { (ctx.pauses = ctx.pauses || []).push(ms); },
      getUuid: () => crypto.randomUUID(), base64Encode: (b) => Buffer.from(b).toString('base64'), base64Decode: (s) => [...Buffer.from(s, 'base64')],
      newBlob: blob, gzip: (b) => blob(require('zlib').gzipSync(Buffer.from(b.getBytes())), 'application/x-gzip'), ungzip: (b) => blob(require('zlib').gunzipSync(Buffer.from(b.getBytes()))), zip: (bs, nom) => blob(Buffer.from(JSON.stringify(bs.map((b) => b.getName()))), 'application/zip', nom), DigestAlgorithm: { SHA_256: 'sha256' }, computeDigest: (a, s) => crypto.createHash(a).update(s).digest(),
      formatDate: (d, tz, f) => f === 'XXX' ? '+01:00' : f === 'HHmm' ? new Date(d.getTime() + 3600000).toISOString().slice(11, 16).replace(':', '') : f === 'yyyy-MM-dd' ? new Date(d.getTime() + 3600000).toISOString().slice(0, 10) : f === 'yyyy-MM' ? d.toISOString().slice(0, 7) : f === 'yyyy' ? d.toISOString().slice(0, 4) : f === 'MM' ? d.toISOString().slice(5, 7) : f === 'u' ? String(d.getUTCDay() || 7) : f === 'dd/MM/yyyy' ? d.toISOString().slice(0, 10).split('-').reverse().join('/') : f === 'yyyyMMdd-HHmmss' ? d.toISOString().replace(/\D/g, '').slice(0, 14).replace(/^(\d{8})/, '$1-') + Math.random().toString().slice(2, 5) : d.toISOString().slice(0, 16)
    },
    MailApp: { sendEmail: (m) => mails.push(m) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (t) => ({ t, setMimeType() { return this; } }) },
    HtmlService: { createHtmlOutput: (h) => ({ html: h }), createTemplateFromFile: (f) => { const t = { fichier: f, evaluate: () => { const o = { t, setTitle: () => o, addMetaTag: () => o }; return o; } }; return t; } },
    UrlFetchApp: {
      fetch: (u, o) => {
        if (u.startsWith('https://api.onesignal.com/')) { if (!ctx.onesignal) throw new Error('OneSignal injoignable'); return ctx.onesignal(u, o); }
        if (!u.endsWith('/jsonrpc')) return { getResponseCode: () => 404, getContent: () => [] };
        if (!ctx.enLot) compte.allers++;
        if (odoo.pannes > 0) { odoo.pannes--; return { getResponseCode: () => 502, getContentText: () => '<html>502 Bad Gateway</html>' }; }
        const p = JSON.parse(o.payload).params; let result, error;
        try {
          // Comme le vrai Odoo (vérifié le 23/12/2026) : la connexion rend l'identifiant du compte (faux si la clé est refusée) ; un appel avec une clé refusée = « Access Denied » ;
          // un appel avec un identifiant qui n'existe pas (ou plus) = « Record does not exist… res.users(<identifiant>,) ».
          if (p.service === 'common') { odoo.connexions = (odoo.connexions || 0) + 1; result = odoo.cleRefusee ? false : (odoo.uid || 13); }
          else {
            const [db, uid, key, model, method, args, kw] = p.args;
            if (uid !== (odoo.uid || 13)) error = { message: 'Odoo Server Error', data: { name: 'odoo.exceptions.MissingError', message: 'Record does not exist or has been deleted.\n(Record: res.users(' + uid + ',), User: ' + uid + ')' } };
            else if (odoo.cleRefusee) error = { message: 'Odoo Server Error', data: { name: 'odoo.exceptions.AccessDenied', message: 'Access Denied' } };
            else result = odoo.execute(model, method, args, kw);
          }
        } catch (e) { error = { message: e.message, data: e.data }; }
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(error ? { error } : { result }) };
      },
      fetchAll: (l) => { compte.allers++; ctx.enLot = true; try { return l.map((r) => ctx.UrlFetchApp.fetch(r.url, r)); } finally { ctx.enLot = false; } }
    },
    ScriptApp: { getService: () => ({ getUrl: () => 'https://script/exec' }), getProjectTriggers: () => (ctx.actifs || []).map((f) => ({ getHandlerFunction: () => f })), deleteTrigger(t) { ctx.actifs = (ctx.actifs || []).filter((f) => f !== t.getHandlerFunction()); }, newTrigger: (f) => { const t = { timeBased: () => t, at: (d) => { ctx.declencheurAt = d; return t; }, atHour: () => t, nearMinute: () => t, everyDays: () => t, inTimezone: () => t, create() { (ctx.declencheurs = ctx.declencheurs || []).push(f); (ctx.actifs = ctx.actifs || []).push(f); ctx.declencheur = f; } }; return t; } },
    Logger: { log() {} }
  };
  vm.createContext(ctx);
  ['Metier.gs', 'Code.gs', 'Odoo.gs', 'Pdf.gs', 'Admin.gs', 'Controle.gs', 'Bilan.gs', 'Reception.gs', 'Kpi.gs', 'Rappel.gs', 'Verif.gs', 'Haccp.gs', 'Equipe.gs', 'Scores.gs', 'Push.gs', 'Fournisseurs.gs', 'AlerteQualite.gs', 'Lac.gs', 'Ss3.gs', 'Personnel.gs', 'Qualite.gs', 'ComptageCible.gs', 'Mensuel.gs', 'Fiabilite.gs'].forEach((f) => vm.runInContext(fs.readFileSync(__dirname + '/../relais/' + f, 'utf8'), ctx));
  // Chaque appel est une exécution Apps Script neuve : la mémoire d'un appel (MEMO_) repart de zéro.
  ctx.neuf = () => { if (ctx.MEMO_) Object.assign(ctx.MEMO_, ctx.memoNeuf_ ? ctx.memoNeuf_() : { ss: null, f: {}, d: {} }); if ('ODOO_UID_' in ctx) ctx.ODOO_UID_ = null; };
  // Le déclencheur du PDF et du mail part après la réponse ; sansSuites le retient, pour regarder ce qui se passe avant.
  ctx.suites = () => { if ((ctx.actifs || []).includes('suitesEnvois')) { ctx.neuf(); ctx.suitesEnvois(); } };
  ctx.appel = (q) => { ctx.neuf(); const r = JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(q) } }).t); if (!ctx.sansSuites) ctx.suites(); return r; };
  /** Entrer comme sur le téléphone : le visage de la personne (retrouvée par l'e-mail de sa fiche et son code), puis son code. */
  ctx.connecter = (email, pin) => {
    const l = ctx.lire_('Magasiniers').filter((m) => m.actif !== 'non' && ctx.norm_(m.email) === ctx.norm_(email)), m = l.find((x) => x.pin_hash && ctx.hash_(x.sel, pin) === x.pin_hash) || l[0];
    return ctx.appel({ action: 'connexion_visage', tel: ctx.cleTel_(), id: m ? m.id : '', pin });
  };
  Object.assign(ctx, { verrou, mails, feuilles, props, odoo, fichiers, dossiers, cache, ecrits, compte });
  return ctx;
}

module.exports = google;
