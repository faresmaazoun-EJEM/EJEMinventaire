/**
 * EJEM Stock — KPI pour l'appli EJEM Qualité (pilotage ISO 9001 / HACCP de la direction).
 * EJEM Qualité n'a aucune clé Odoo : elle demande ici les indicateurs, de serveur à serveur, avec la clé QUALITE_KEY
 * (propriété du script, la même dans les deux projets Apps Script). Lecture seule.
 */

/** Refuse tout appel sans la bonne clé. Sans clé définie, la route reste fermée. */
function cleQualite_(cle) {
  var k = PropertiesService.getScriptProperties().getProperty('QUALITE_KEY');
  if (!k || !cle || String(cle) !== k) throw new Error('Accès refusé');
}

/** Articles alimentaires en stock : combien ont leur attestation sanitaire (même périmètre que les filtres Odoo 163 / 164). */
function attestationsEnStock_() {
  var base = [['x_studio_article_alimentaire', '=', true], ['qty_available', '>', 0]];
  var t = Number(odoo_('product.template', 'search_count', [base])) || 0;
  var n = Number(odoo_('product.template', 'search_count', [base.concat([['x_studio_attestation_sanitaire', '!=', false]])])) || 0;
  return { v: pct1_(n, t), n: n, t: t };
}

/** Les 4 indicateurs Achats d'EN-QUA-05 pour une année civile. Une valeur illisible reste à null et l'erreur est notée. */
function kpiAchats_(annee, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), erreurs = [], r = { annee: P.annee, calcule_le: new Date(P.t0).toISOString() };
  var ev = null;
  try { ev = evaluationFournisseurs_(P.annee, maintenant); erreurs = erreurs.concat(ev.erreurs || []); } catch (e) { erreurs.push('Évaluation des fournisseurs : ' + e.message); }
  // 1. Réceptions de fournisseurs classés A (pondéré par les réceptions).
  r.classesA = ev ? { v: ev.kpi.v, n: ev.kpi.recA, t: ev.kpi.recT } : { v: null, n: 0, t: 0 };
  // 2. Conformité des achats à la réception : fiches FOR-LOG-02 de l'année avec un score ≥ 70 %.
  var sc = lire_('Receptions').filter(function (x) { var t = new Date(x.fin).getTime(); return x.score !== '' && x.score !== undefined && t >= P.debut && t < P.fin; })
    .map(function (x) { return Number(x.score); });
  var ok = sc.filter(function (s) { return s >= SEUIL_RECEPTION_CONFORME; }).length;
  r.conformite = { v: pct1_(ok, sc.length), n: ok, t: sc.length };
  // 3. Livraisons fournisseurs à l'heure : quantité reçue au plus tard le jour prévu ÷ quantité commandée, tous fournisseurs.
  var qOk = 0, qTot = 0;
  if (ev) ev.fournisseurs.forEach(function (f) { qOk += f.qOk; qTot += f.qTot; });
  r.ponctualite = { v: pct1_(qOk, qTot), n: Math.round(qOk), t: Math.round(qTot) };
  // 4. Articles alimentaires en stock avec attestation sanitaire.
  try { r.attestations = attestationsEnStock_(); } catch (e) { r.attestations = { v: null, n: 0, t: 0 }; erreurs.push('Attestations en stock : ' + e.message); }
  // Alertes qualité ouvertes depuis plus de 30 jours (pour la cloche d'EJEM Qualité).
  try {
    r.alertesAnciennes = Number(odoo_('quality.alert', 'search_count', [[['stage_id.done', '=', false], ['create_date', '<', utcOdoo_(P.t0 - 30 * 86400000)]]])) || 0;
  } catch (e) { r.alertesAnciennes = null; erreurs.push('Alertes qualité : ' + e.message); }
  r.erreurs = erreurs;
  return r;
}

/**
 * Les 6 indicateurs Logistique d'EN-QUA-05 (Fares, 23/12/2026). Contrôles et hygiène = photos HACCP du mois demandé ;
 * réceptions, nuisibles, erreurs et réclamations = depuis le 1er janvier. Une valeur illisible reste à null et l'erreur est notée.
 */
var ETIQUETTES_ERREUR = ['Mauvais article', 'Quantité manquante'], ETIQUETTE_TRANSPORT = 'Abîmé au transport', CAUSE_EJEM = /^Erreur EJEM/;
function kpiLogistique_(annee, mois, conformite, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), erreurs = [], r = { mois: mois, logReceptions: conformite };
  var vide = function () { return { v: null, n: 0, t: 0 }; };
  try {
    var b = scoreMois_(mois), sansQ = b.kpi.hyg.n;
    r.logBph = { v: pct1_(b.blocs.photosValidees, b.blocs.pointsIso), n: b.blocs.photosValidees, t: b.blocs.pointsIso };
    r.logHygiene = { v: pct1_(sansQ, b.blocs.photosValidees), n: sansQ, t: b.blocs.photosValidees };
  } catch (e) { r.logBph = vide(); r.logHygiene = vide(); erreurs.push('Photos HACCP : ' + e.message); }
  // Un passage enregistré avant la question « Nuisibles constatés ? » n'a pas de réponse : il ne compte pas.
  var pas = passagesActifs_('nuisibles').filter(function (p) { var t = new Date(p.date).getTime(); return p.constat && t >= P.debut && t < P.fin; });
  var oui = pas.filter(function (p) { return p.constat === 'oui'; }).length;
  r.logNuisibles = { v: pas.length ? oui : null, n: oui, t: pas.length };
  try {
    var per = [['create_date', '>=', utcOdoo_(P.debut)], ['create_date', '<', utcOdoo_(P.fin)]];
    var bl = Number(odoo_('stock.picking', 'search_count', [domaineBL_().concat([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(P.debut)], ['date_done', '<', utcOdoo_(P.fin)]])])) || 0;
    var al = odoo_('quality.alert', 'search_read', [per], { fields: ['x_studio_origine_de_la_nc', 'reason_id', 'x_studio_ticket_assistance'] });
    var tickets = function (noms) { return odoo_('helpdesk.ticket', 'search_read', [per.concat([['tag_ids.name', 'in', noms]])], { fields: ['id'] }).map(function (x) { return x.id; }); };
    // Un ticket déjà suivi par une alerte n'est compté qu'une fois ; si l'alerte accuse le fournisseur, il n'est pas une erreur d'EJEM.
    var origine = {}, regle = {};
    al.forEach(function (a) {
      var o = a.x_studio_origine_de_la_nc, k = o === 'Préparation' ? 'err' : o === 'Stockage' || o === 'Chargement' ? 'rec' : '', cause = Array.isArray(a.reason_id) ? a.reason_id[1] : '';
      if (k) origine[k] = (origine[k] || 0) + 1;
      if (Array.isArray(a.x_studio_ticket_assistance) && (k || (cause && !CAUSE_EJEM.test(cause)))) regle[a.x_studio_ticket_assistance[0]] = true;
    });
    var compte = function (k, noms) { return (origine[k] || 0) + tickets(noms).filter(function (id) { return !regle[id]; }).length; };
    var nE = compte('err', ETIQUETTES_ERREUR), nR = compte('rec', [ETIQUETTE_TRANSPORT]), pct2 = function (n) { return bl ? Math.round(n / bl * 10000) / 100 : null; };
    r.logErreurs = { v: pct2(nE), n: nE, t: bl }; r.logReclamations = { v: pct2(nR), n: nR, t: bl };
  } catch (e) { r.logErreurs = vide(); r.logReclamations = vide(); erreurs.push('Erreurs et réclamations : ' + e.message); }
  r.erreurs = erreurs;
  return r;
}

/**
 * Première date annoncée au client, par BL (Fares, 23/12/2026) : « Date planifiée » de la fin de la saisie (10 min après la création, fautes de frappe
 * comprises), sinon le premier changement, sinon le jour de création. bls : BL livrés après leur jour de création. → { id du BL : 'aaaa-MM-jj' }
 */
function premieresDates_(bls) {
  var chg = {}, bl = {}, r = {};
  bls.forEach(function (b) { bl[b.id] = b; });
  parPaquets_(bls.map(function (b) { return b.id; }), 500, function (ids) {
    var msg = odoo_('mail.message', 'search_read', [[['model', '=', 'stock.picking'], ['res_id', 'in', ids], ['tracking_value_ids.field_id.name', '=', 'scheduled_date']]], { fields: ['res_id', 'date'] }), parId = {};
    msg.forEach(function (m) { parId[m.id] = m; });
    parPaquets_(msg.map(function (m) { return m.id; }), 500, function (mids) {
      return odoo_('mail.tracking.value', 'search_read', [[['mail_message_id', 'in', mids], ['field_id.name', '=', 'scheduled_date'], ['new_value_datetime', '!=', false]]], { fields: ['mail_message_id', 'new_value_datetime'] });
    }).forEach(function (v) { var m = parId[v.mail_message_id[0]]; (chg[m.res_id] = chg[m.res_id] || []).push({ id: v.id, le: m.date, date: v.new_value_datetime }); });
    return [];
  });
  bls.forEach(function (b) {
    var l = (chg[b.id] || []).sort(function (x, y) { return x.id - y.id; }), cree = jourTunis_(b.create_date.slice(0, 19)), fin = new Date(isoOdoo_(b.create_date.slice(0, 19))).getTime() + 600000;
    var saisie = l.filter(function (c) { return new Date(isoOdoo_(c.le)).getTime() < fin; }), c = saisie.length ? saisie[saisie.length - 1] : l[0], j = c ? jourTunis_(c.date) : cree;
    r[b.id] = j < cree ? cree : j;
  });
  return r;
}

/** Les 3 indicateurs Commercial d'EN-QUA-05 (Fares, 23/12/2026), depuis le 1er janvier. Une valeur illisible reste à null et l'erreur est notée. */
function kpiCommercial_(annee, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), erreurs = [], r = {}, vide = function () { return { v: null, n: 0, t: 0 }; };
  var per = function (c) { return [[c, '>=', utcOdoo_(P.debut)], [c, '<', utcOdoo_(P.fin)]]; }, tk = null;
  try { tk = odoo_('helpdesk.ticket', 'search_read', [[['create_date', '<', utcOdoo_(P.fin)], '|', ['create_date', '>=', utcOdoo_(P.debut)], ['close_date', '=', false]]], { fields: ['create_date', 'close_date'] }); }
  catch (e) { erreurs.push('Réclamations clients : ' + e.message); }
  // 1. Commandes du dépôt : livrées en un seul BL, au plus tard à la première date annoncée, moins les réclamations de l'année.
  // shortcut: un ticket n'est pas relié à sa commande dans Odoo, il est donc retiré du total ; à relier si le champ « Commande client » est un jour rempli.
  r.comConformes = vide();
  if (tk) try {
    var bls = odoo_('stock.picking', 'search_read', [domaineBL_().concat([['state', '=', 'done'], ['sale_id', '!=', false]], per('date_done'))], { fields: ['sale_id', 'backorder_id', 'create_date', 'date_done'] });
    var reste = odoo_('stock.picking', 'search_read', [domaineBL_().concat([['state', '!=', 'done'], ['sale_id', '!=', false], ['backorder_id', '!=', false]])], { fields: ['sale_id'] });
    var suivis = bls.filter(function (b) { return jourTunis_(b.date_done) > jourTunis_(b.create_date.slice(0, 19)); }), prem = premieresDates_(suivis), cmd = {};
    bls.forEach(function (b) {
      var k = b.sale_id[0], bon = !b.backorder_id && cmd[k] === undefined && !(prem[b.id] && jourTunis_(b.date_done) > prem[b.id]);
      cmd[k] = bon;
    });
    reste.forEach(function (b) { if (cmd[b.sale_id[0]] !== undefined) cmd[b.sale_id[0]] = false; });
    var t = Object.keys(cmd).length, rec = tk.filter(function (x) { return x.create_date >= utcOdoo_(P.debut); }).length;
    var n = Math.max(0, Object.keys(cmd).filter(function (k) { return cmd[k]; }).length - rec);
    r.comConformes = { v: pct1_(n, t), n: n, t: t };
  } catch (e) { erreurs.push('Commandes livrées conformes : ' + e.message); }
  // 2. Réclamations résolues : un ticket encore ouvert compte seulement après 30 jours.
  var lim = utcOdoo_(P.jusqua - 30 * 86400000), comptes = (tk || []).filter(function (x) { return x.close_date || x.create_date < lim; }), clos = comptes.filter(function (x) { return x.close_date; }).length;
  r.comResolues = { v: pct1_(clos, comptes.length), n: clos, t: comptes.length };
  // 3. Satisfaction : à mesurer jusqu'à l'enquête annuelle ; les notes après réclamation sont données pour information.
  r.comSatisfaction = vide();
  try {
    var notes = odoo_('rating.rating', 'search_read', [[['res_model', '=', 'helpdesk.ticket']].concat(per('create_date'))], { fields: ['rating', 'consumed'] }), rep = notes.filter(function (x) { return x.consumed; });
    if (rep.length) r.comSatisfaction.note = 'Pour information : ' + rep.length + ' note' + (rep.length > 1 ? 's' : '') + ' après réclamation sur ' + notes.length + ' envoi' + (notes.length > 1 ? 's' : '') + ', moyenne ' +
      String(Math.round(rep.reduce(function (s, x) { return s + Number(x.rating); }, 0) / rep.length * 10) / 10).replace('.', ',') + '/5.';
  } catch (e) { erreurs.push('Notes après réclamation : ' + e.message); }
  r.erreurs = erreurs;
  return r;
}

/** Route « kpi_qualite » : résultat gardé 30 min. mois (« aaaa-MM ») : mois des photos HACCP, le mois en cours par défaut. */
function kpiQualite_(q) {
  cleQualite_(q.cle);
  var P = anneeFournisseurs_(q.annee), cache = CacheService.getScriptCache(), mois = /^\d{4}-\d{2}$/.test(q.mois || '') ? q.mois : moisCourant_(), k = 'kpi_qualite3_' + P.annee + '_' + mois, x = q.forcer ? null : cache.get(k);
  if (x) return JSON.parse(x);
  var r = { achats: kpiAchats_(P.annee) }; r.log = kpiLogistique_(P.annee, mois, r.achats.conformite); r.com = kpiCommercial_(P.annee);
  try { cache.put(k, JSON.stringify(r), 1800); } catch (e) { /* sans cache */ }
  return r;
}

/** À lancer une fois dans l'éditeur : crée la clé QUALITE_KEY et l'affiche dans le journal, pour la recopier dans les propriétés du projet EJEM Qualité. */
function creerCleQualite() {
  var p = PropertiesService.getScriptProperties(), k = p.getProperty('QUALITE_KEY');
  if (!k) { k = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('QUALITE_KEY', k); }
  Logger.log('QUALITE_KEY = ' + k);
}
