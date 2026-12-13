/**
 * EJEM Stock – indicateurs (KPI) calculés par l'appli, cibles fixées dans la page admin, journal des pointages.
 * Lecture seule dans Odoo.
 */

function moisDe_(iso) { return Utilities.formatDate(new Date(iso), TZ, 'yyyy-MM'); }

/** Les n derniers mois (le plus récent en premier) : ['2026-12', '2026-11', …] */
function derniersMois_(n, maintenant) {
  var d = maintenant ? new Date(maintenant) : new Date(), l = [];
  var a = Number(Utilities.formatDate(d, TZ, 'yyyy')), m = Number(Utilities.formatDate(d, TZ, 'MM'));
  for (var i = 0; i < n; i++) { l.push(a + '-' + ('0' + m).slice(-2)); m--; if (!m) { m = 12; a--; } }
  return l;
}

function cibles_() { try { return JSON.parse(reglage_('kpi_cibles', '{}')) || {}; } catch (e) { return {}; } }

/** KPI des n derniers mois, avec la cible en vigueur à la fin de chaque mois. */
function kpi_(n, maintenant) {
  var mois = derniersMois_(n || 6, maintenant), debut = utcOdoo_(new Date(mois[mois.length - 1] + '-01T00:00:00Z').getTime() - 86400000);
  var parMois = {}; mois.forEach(function (m) { parMois[m] = { bl: [], rec: 0, fiches: 0, scores: [], qualite: { pass: 0, fail: 0 } }; });
  var erreurs = [];
  try {
    odoo_('stock.picking', 'search_read', [domaineBL_().concat([['state', '=', 'done'], ['date_done', '>=', debut]])], { fields: ['date_done'] })
      .forEach(function (p) { var m = parMois[moisDe_(isoOdoo_(p.date_done))]; if (m) m.bl.push({ id: p.id }); });
    odoo_('stock.picking', 'search_read', [[['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['state', '=', 'done'], ['date_done', '>=', debut]]], { fields: ['date_done'] })
      .forEach(function (p) { var m = parMois[moisDe_(isoOdoo_(p.date_done))]; if (m) m.rec++; });
  } catch (e) { erreurs.push('Odoo : ' + e.message); }
  var qualiteOk = true;
  try {
    odoo_('quality.check', 'search_read', [[['picking_id.picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['quality_state', 'in', ['pass', 'fail']], ['control_date', '>=', debut]]],
      { fields: ['quality_state', 'control_date'] })
      .forEach(function (c) { var m = parMois[moisDe_(isoOdoo_(c.control_date))]; if (m) m.qualite[c.quality_state]++; });
  } catch (e) { qualiteOk = false; erreurs.push('Contrôles qualité illisibles avec ce compte Odoo'); }
  lire_('Receptions').forEach(function (r) { var m = parMois[moisDe_(r.fin)]; if (m) { m.fiches++; if (r.score !== '' && r.score !== undefined) m.scores.push(Number(r.score)); } });
  var ctl = derniersControles_();
  var controles = Object.keys(ctl).map(function (k) { var c = ctl[k]; return { bl_id: Number(c.bl_id), statut: c.statut, fin: c.fin, lignes: JSON.parse(c.lignes || '[]'), mois: moisDe_(c.fin) }; });
  var couverture = null;
  try { couverture = couvertureInventaire_(); } catch (e) { erreurs.push('Couverture inventaire : ' + e.message); }
  var cib = cibles_();
  var lignes = mois.map(function (m, i) {
    var x = parMois[m];
    var r = kpiMois_({ mois: m, blValides: x.bl, controles: controles.filter(function (c) { return c.mois === m; }), receptionsOdoo: x.rec, fiches: x.fiches, scores: x.scores,
      qualite: qualiteOk ? x.qualite : null, couverture: i === 0 ? couverture : null });
    var fin = m + '-31';
    KPI_DEF.forEach(function (d) { r[d.k].cible = cibleA_(cib[d.k], fin); });
    return r;
  });
  return { def: KPI_DEF, mois: lignes, cibles: cib, erreurs: erreurs };
}

/** Articles en stock (SS1, SS2, SS2 BIS, SS3) et combien ont été comptés avec l'appli depuis moins de 90 jours. */
function couvertureInventaire_() {
  var ids = {};
  odoo_('stock.quant', 'search_read', [[['location_id', 'in', EMPLACEMENTS.map(function (z) { return z.id; })], ['quantity', '>', 0]]], { fields: ['product_id'] })
    .forEach(function (q) { ids[m2o_(q.product_id)] = true; });
  var lim = Utilities.formatDate(new Date(Date.now() - NON_COMPTE_JOURS * 86400000), TZ, 'yyyy-MM-dd'), vus = {};
  lire_('DernierComptage').forEach(function (d) { if (ids[d.pid] && String(d.date).slice(0, 10) >= lim) vus[d.pid] = true; });
  return { comptes: Object.keys(vus).length, total: Object.keys(ids).length };
}

/** Jauges de l'équipe pour l'accueil du téléphone (mode production seulement), mois en cours, gardées 30 min. */
var JAUGES_EQUIPE = [['k1', 'BL pointés'], ['k3', 'Cartons scannés'], ['k4', 'Réceptions avec fiche'], ['k6', 'Inventaire à jour']];
function jaugesEquipe_() {
  var c = CacheService.getScriptCache(), x = c.get('jauges_v1');
  if (x) return JSON.parse(x);
  var l = null;
  try {
    var m = kpi_(1).mois[0];
    l = JAUGES_EQUIPE.map(function (j) { return { k: j[0], nom: j[1], v: m[j[0]].v, cible: m[j[0]].cible }; });
    c.put('jauges_v1', JSON.stringify(l), 1800);
  } catch (e) { l = null; }
  return l;
}

function adminKpi(cle, n) { admin_(cle); return kpi_(Math.min(12, Number(n) || 6)); }

/** Nouvelle cible pour un KPI (en %), datée d'aujourd'hui : l'historique est gardé pour l'audit. */
function adminCible(cle, k, v) {
  admin_(cle);
  if (!KPI_DEF.filter(function (d) { return d.k === k; }).length) throw new Error('Indicateur inconnu');
  v = Number(String(v).replace(',', '.'));
  if (!isFinite(v) || v < 0 || v > 100) throw new Error('Cible entre 0 et 100 %');
  var c = cibles_(), auj = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  c[k] = (c[k] || []).filter(function (x) { return x.d !== auj; }).concat([{ d: auj, v: v }]);
  setReglage_('kpi_cibles', JSON.stringify(c));
  return kpi_(6);
}

/**
 * Journal des pointages des n derniers jours : chaque BL du dépôt validé dans Odoo (pointé ou non) et chaque contrôle,
 * avec le mode : pas pointé, scanné, à la main, mixte.
 */
function adminJournalBL(cle, jours) {
  admin_(cle);
  jours = Math.min(90, Number(jours) || 7);
  var depuis = new Date(Date.now() - jours * 86400000);
  var ctl = lire_('Controles').filter(function (c) { return c.fin >= depuis.toISOString(); });
  var vus = {}, l = ctl.map(function (c) {
    vus[c.bl_id] = true;
    return { id: c.id, date: c.fin, bl: c.bl, client: c.client, nom: c.nom, mode: modeScan_(JSON.parse(c.lignes || '[]')), statut: c.statut,
      motif: libelleMotif_(c), essai: c.mode !== 'reel', pdf: !!c.pdf_id };
  });
  var erreur = '', tous = derniersControles_();
  try {
    odoo_('stock.picking', 'search_read', [domaineBL_().concat([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(depuis)]])], { fields: ['name', 'partner_id', 'date_done'] })
      .forEach(function (p) {
        if (vus[p.id] || tous[p.id]) return;
        l.push({ id: '', date: isoOdoo_(p.date_done), bl: p.name, client: Array.isArray(p.partner_id) ? p.partner_id[1] : '', nom: '', mode: 'pas_pointe', statut: '', motif: '', essai: false, pdf: false });
      });
  } catch (e) { erreur = e.message; }
  l.sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  return { lignes: l, erreur: erreur, produitsMain: produitsMainAvecCode_() };
}

/** Produits pointés à la main, avec l'état actuel de leur code carton dans Odoo. */
function produitsMainAvecCode_() {
  var l = produitsMain_(lire_('Controles').map(function (c) { return { fin: c.fin, lignes: JSON.parse(c.lignes || '[]') }; }));
  if (!l.length) return l;
  var codes = {};
  try {
    var cond = conditionnements_(l.map(function (x) { return x.pid; }));
    Object.keys(cond).forEach(function (k) { if (cond[k].k === 'carton') (codes[cond[k].p] = codes[cond[k].p] || []).push(k); });
  } catch (e) { return l; }
  l.forEach(function (x) { x.codes = codes[x.pid] || []; });
  return l;
}
