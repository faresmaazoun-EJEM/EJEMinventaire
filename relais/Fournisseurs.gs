/**
 * EJEM Stock – évaluation des fournisseurs (PRO-ACH-01, PCS-ACH-01) et KPI n° 1 « Taux de fournisseurs classés A » (EN-QUA-05).
 * Lecture seule dans Odoo.
 *
 * Score sur 12 mois glissants = réception 50 % + délais 25 % + attestations 25 % (décision de la direction du 20/12/2026) :
 *  - réception   : score moyen des fiches FOR-LOG-02 de ce fournisseur (appli EJEM Stock) ;
 *  - délais      : « Taux de livraisons dans les temps » de la fiche fournisseur Odoo (365 jours, délais 20 j local / 90 j import) ;
 *  - attestations: % des articles alimentaires actifs, en vente et en stock de ce fournisseur (onglet Achats) qui ont leur PDF d'attestation.
 * Un critère sans donnée est retiré et son poids réparti sur les autres. Classes : A ≥ 80, B ≥ 60, C en dessous.
 * Périmètre : fournisseurs dont une réception d'achat d'articles en vente a été validée au dépôt dans les 12 derniers mois
 * (les services et les achats hors articles vendus sortent d'office).
 */
var EVAL_FOURNISSEUR = { poids: { rec: 50, delai: 25, att: 25 }, classes: { A: 80, B: 60 }, mois: 12 };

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

function evaluationFournisseurs_(maintenant) {
  var t0 = maintenant ? new Date(maintenant).getTime() : Date.now(), debut = t0 - 365 * 86400000, erreurs = [];
  var nomDe = {}, comDe = {};
  var commercial = function (ids) {
    var manque = ids.filter(function (id) { return id && comDe[id] === undefined; });
    if (manque.length) odoo_('res.partner', 'read', [manque], { fields: ['name', 'commercial_partner_id'] }).forEach(function (p) {
      var c = m2o_(p.commercial_partner_id) || p.id; comDe[p.id] = c;
      if (Array.isArray(p.commercial_partner_id)) nomDe[c] = nomDe[c] || p.commercial_partner_id[1];
      if (c === p.id) nomDe[c] = p.name;
    });
  };
  // 1. Périmètre : réceptions d'achat validées au dépôt sur 12 mois, avec au moins un article en vente.
  var perimetre = {};
  odoo_('stock.picking', 'search_read', [[['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['state', '=', 'done'], ['date_done', '>=', utcOdoo_(debut)],
    ['move_ids.purchase_line_id', '!=', false], ['move_ids.product_id.sale_ok', '=', true], ['partner_id', '!=', false]]], { fields: ['partner_id'] })
    .forEach(function (p) { perimetre[m2o_(p.partner_id)] = true; });
  var ids = Object.keys(perimetre).map(Number);
  commercial(ids);
  var F = {};
  ids.forEach(function (id) { var c = comDe[id] || id; F[c] = F[c] || { id: c, nom: nomDe[c] || '', rec: null, nRec: 0, delai: null, att: null, nAtt: 0, tAtt: 0 }; });
  var com = Object.keys(F).map(Number);
  // 2. Délais : taux Odoo de la fiche fournisseur (−1 ou vide = pas de commande à évaluer).
  try {
    odoo_('res.partner', 'read', [com], { fields: ['name', 'on_time_rate'] }).forEach(function (p) {
      var f = F[p.id]; if (!f) return; f.nom = p.name || f.nom;
      var v = Number(p.on_time_rate); if (p.on_time_rate !== false && p.on_time_rate !== null && v >= 0) f.delai = Math.round(v * 10) / 10;
    });
  } catch (e) { erreurs.push('Délais fournisseurs illisibles avec ce compte Odoo : critère retiré.'); }
  // 3. Attestations : articles alimentaires actifs, en vente et en stock (onglet Achats de l'article).
  try {
    var dom = [['product_tmpl_id.active', '=', true], ['product_tmpl_id.sale_ok', '=', true], ['product_tmpl_id.x_studio_article_alimentaire', '=', true],
      ['product_tmpl_id.qty_available', '>', 0]];
    var tous = odoo_('product.supplierinfo', 'search_read', [dom], { fields: ['partner_id', 'product_tmpl_id'] });
    var certif = {};
    odoo_('product.supplierinfo', 'search_read', [dom.concat([['product_tmpl_id.x_studio_attestation_sanitaire', '!=', false]])], { fields: ['product_tmpl_id'] })
      .forEach(function (s) { certif[m2o_(s.product_tmpl_id)] = true; });
    commercial(tous.map(function (s) { return m2o_(s.partner_id); }));
    var vus = {};
    tous.forEach(function (s) {
      var c = comDe[m2o_(s.partner_id)] || m2o_(s.partner_id), t = m2o_(s.product_tmpl_id), f = F[c];
      if (!f || vus[c + '-' + t]) return; vus[c + '-' + t] = true;
      f.tAtt++; if (certif[t]) f.nAtt++;
    });
    com.forEach(function (c) { var f = F[c]; if (f.tAtt) f.att = Math.round(f.nAtt / f.tAtt * 1000) / 10; });
  } catch (e) { erreurs.push('Attestations illisibles : ' + e.message); }
  // 4. Réception : fiches FOR-LOG-02 des 12 derniers mois.
  var fiches = lire_('Receptions').filter(function (r) { return r.fournisseur_id && r.score !== '' && r.score !== undefined && new Date(r.fin).getTime() >= debut; });
  try { commercial(fiches.map(function (r) { return Number(r.fournisseur_id); })); } catch (e) { erreurs.push('Fiches : ' + e.message); }
  var som = {};
  fiches.forEach(function (r) { var c = comDe[Number(r.fournisseur_id)] || Number(r.fournisseur_id); if (!F[c]) return; som[c] = (som[c] || 0) + Number(r.score); F[c].nRec++; });
  com.forEach(function (c) { var f = F[c]; if (f.nRec) f.rec = Math.round(som[c] / f.nRec * 10) / 10; });
  // 5. Score, classe et KPI.
  var l = com.map(function (c) { var f = F[c]; f.score = scoreFournisseur_(f); f.classe = classeFournisseur_(f.score); return f; })
    .sort(function (a, b) { return (a.score === null) - (b.score === null) || (a.score - b.score) || String(a.nom).localeCompare(String(b.nom)); });
  var notes = l.filter(function (f) { return f.score !== null; }), nA = notes.filter(function (f) { return f.classe === 'A'; }).length;
  return {
    fournisseurs: l, erreurs: erreurs, calcule_le: new Date(t0).toISOString(), poids: EVAL_FOURNISSEUR.poids, classes: EVAL_FOURNISSEUR.classes,
    kpi: { v: notes.length ? Math.round(nA / notes.length * 1000) / 10 : null, n: nA, t: notes.length,
      b: notes.filter(function (f) { return f.classe === 'B'; }).length, c: notes.filter(function (f) { return f.classe === 'C'; }).length, sans: l.length - notes.length }
  };
}

/** Admin : évaluation gardée 30 min (forcer = recalculer). */
function adminFournisseurs(cle, forcer) {
  admin_(cle);
  var cache = CacheService.getScriptCache(), k = 'eval_four_v1', x = forcer ? null : cache.get(k);
  if (x) return JSON.parse(x);
  var r = evaluationFournisseurs_();
  try { cache.put(k, JSON.stringify(r), 1800); } catch (e) { /* trop gros pour le cache : sans cache */ }
  return r;
}
