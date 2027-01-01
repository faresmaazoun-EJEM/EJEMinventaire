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

/**
 * Articles alimentaires en vente et en stock (dépôt et Lac), sans le stock gardé aux emplacements INSSPA et APP1 (direction, 28/12/2026 et 01/01/2027) ; ok = attestation sanitaire jointe. Le PDF n'est jamais lu.
 * Le stock est lu par emplacement : pour le compte du relais, qty_available ne compte que le dépôt, et l'entrepôt du Lac lui est refusé.
 */
function articlesAttestation_() {
  var art = 'product_id.product_tmpl_id.', stock = {}, a = {};
  odoo_('stock.quant', 'search_read', [[['location_id.usage', '=', 'internal'], ['quantity', '!=', 0], [art + 'x_studio_article_alimentaire', '=', true], [art + 'sale_ok', '=', true]]], { fields: ['product_tmpl_id', 'location_id', 'quantity'] })
    .forEach(function (q) { var id = q.product_tmpl_id && q.product_tmpl_id[0]; if (id && [LAC_INSSPA, LAC_APP1].indexOf(q.location_id[0]) < 0) stock[id] = (stock[id] || 0) + q.quantity; });
  var base = [['id', 'in', Object.keys(stock).filter(function (k) { return stock[k] > 0.001; }).map(Number)], ['x_studio_article_alimentaire', '=', true], ['sale_ok', '=', true]];
  odoo_('product.template', 'search_read', [base.concat([['x_studio_attestation_sanitaire', '!=', false]])], { fields: ['id'] }).forEach(function (x) { a[x.id] = true; });
  return odoo_('product.template', 'search_read', [base], { fields: ['default_code', 'name', 'categ_id', 'description_sale'], order: 'default_code asc' })
    .map(function (x) { return { id: x.id, ref: x.default_code || '', nom: x.name || '', fam: x.categ_id ? x.categ_id[1] : '', num: attestationTexte_(x.description_sale), ok: !!a[x.id] }; });
}
function attestationsEnStock_() {
  var l = articlesAttestation_(), n = l.filter(function (x) { return x.ok; }).length;
  return { v: pct1_(n, l.length), n: n, t: l.length };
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
  // 3. Livraisons fournisseurs à l'heure : quantité reçue au plus tard le jour prévu ÷ quantité commandée, tous fournisseurs ; un reste recommandé compte une fois (resteUneFois_).
  var qOk = 0, qTot = 0;
  if (ev) ev.fournisseurs.forEach(function (f) { qOk += f.qOk; qTot += f.qTot; });
  r.ponctualite = { v: pct1_(qOk, qTot), n: Math.round(qOk), t: Math.round(qTot) };
  // 4. Articles alimentaires en vente et en stock (hors INSSPA) avec attestation sanitaire.
  try { r.attestations = attestationsEnStock_(); } catch (e) { r.attestations = { v: null, n: 0, t: 0 }; erreurs.push('Attestations en stock : ' + e.message); }
  // Alertes sans actions correctives après AQ_DELAI jours (PRO-MAN-02), pour la cloche d'EJEM Qualité. À l'étape de vérification, le délai est tenu.
  try {
    r.alertesAnciennes = Number(odoo_('quality.alert', 'search_count', [[['stage_id.done', '=', false], ['stage_id.name', 'not ilike', 'efficacit'], ['create_date', '<', utcOdoo_(P.t0 - AQ_DELAI * 86400000)]]])) || 0;
  } catch (e) { r.alertesAnciennes = null; erreurs.push('Alertes qualité : ' + e.message); }
  r.erreurs = erreurs;
  return r;
}

/** Alertes et tickets examinés pour « erreurs » (err) et « réclamations » (rec) : chacun avec compte = vrai s'il entre dans le calcul, et pourquoi. */
function casQualite_(P) {
  var per = [['create_date', '>=', utcOdoo_(P.debut)], ['create_date', '<', utcOdoo_(P.fin)]], r = { err: [], rec: [] };
  var al = odoo_('quality.alert', 'search_read', [per], { fields: ['name', 'title', 'create_date', 'x_studio_origine_de_la_nc', 'reason_id', 'x_studio_ticket_assistance'] });
  // Un ticket déjà suivi par une alerte n'est compté qu'une fois ; si l'alerte accuse le fournisseur, il n'est pas une erreur d'EJEM.
  var regle = {};
  al.forEach(function (a) {
    var o = a.x_studio_origine_de_la_nc, k = o === 'Préparation' ? 'err' : o === 'Stockage' || o === 'Chargement' ? 'rec' : '', cause = Array.isArray(a.reason_id) ? a.reason_id[1] : '';
    if (k) r[k].push({ type: 'alerte', id: a.id, nom: a.name || '', objet: a.title || '', date: a.create_date, compte: true, pourquoi: 'Alerte d’origine « ' + o + ' »' });
    if (Array.isArray(a.x_studio_ticket_assistance) && (k || (cause && !CAUSE_EJEM.test(cause)))) regle[a.x_studio_ticket_assistance[0]] = k ? 'Déjà compté avec l’alerte ' + (a.name || '') : 'Cause chez le fournisseur : ' + cause + ' (' + (a.name || '') + ')';
  });
  [['err', ETIQUETTES_ERREUR], ['rec', [ETIQUETTE_TRANSPORT]]].forEach(function (g) {
    odoo_('helpdesk.ticket', 'search_read', [per.concat([['tag_ids.name', 'in', g[1]]])], { fields: ['name', 'ticket_ref', 'create_date'] }).forEach(function (t) {
      r[g[0]].push({ type: 'ticket', id: t.id, nom: 'Ticket ' + (t.ticket_ref || t.id), objet: t.name || '', date: t.create_date, compte: !regle[t.id], pourquoi: regle[t.id] || 'Étiquette du ticket : ' + g[1].join(' ou ') });
    });
  });
  return r;
}
/**
 * Écarts de stock du dépôt depuis le 1er janvier (EN-QUA-05 v09, direction, 30/12/2026) : inventaires terminés et comptages ciblés de l'appli, après le second comptage.
 * Un écart dont la cause est trouvée et écrite n'est pas compté ; sans cause, ou « casse ou perte », il compte. Un article en écart au même endroit deux fois dans le mois : le dernier comptage seulement.
 * null avant 2027, ou si aucun comptage n'est fini dans l'année : à mesurer. Sinon { lignes, n, valeur, stock }, valeurs au coût Odoo du jour.
 */
function ecartsAnnee_(P) {
  var dans = function (d) { var t = new Date(d).getTime(); return t >= P.debut && t < P.fin; };
  if (P.annee < 2027 || !(lire_('Inventaires').some(function (i) { return i.statut === 'termine' && i.fin && !essaiSs3_(i) && dans(i.fin); }) || ciblesDepot_().some(function (c) { return dans(c.date); }))) return null;
  var garde = {}, nom = {}, mois = {}, valeur = 0, stock = 0;
  CAUSES_ECART.forEach(function (c) { nom[c[0]] = c[1]; });
  ecarts_(null).filter(function (e) { return dans(e.date); }).forEach(function (e) { garde[e.moisEcart + '|' + e.loc + '|' + e.pid] = e; });
  var l = Object.keys(garde).map(function (k) { return garde[k]; }), q = {};
  odoo_('stock.quant', 'formatted_read_group', [[['location_id', 'child_of', STOCK_DEPOT]]], { groupby: ['product_id'], aggregates: ['quantity:sum'] }).forEach(function (x) { q[m2o_(x.product_id)] = Number(x['quantity:sum'] || 0); });
  var ids = Object.keys(q).map(Number); l.forEach(function (e) { if (q[e.pid] === undefined && ids.indexOf(e.pid) < 0) ids.push(e.pid); });
  var art = lacArticles_(ids);
  ids.forEach(function (id) { stock += (q[id] || 0) * (art[id] || { cout: 0 }).cout; });
  if (!(stock > 0)) throw new Error('coût des articles illisible dans Odoo');
  var lignes = l.map(function (e) {
    var compte = !e.cause || e.cause === 'perte', v = Math.abs(e.ecart) * (art[e.pid] || { cout: 0 }).cout;
    if (compte) { valeur += v; mois[e.moisEcart + '|' + e.pid] = 1; }
    return { ref: e.ref, nom: e.nom, lieu: e.lieu, le: e.date, ecart: e.ecart, constat: e.texte, cause: e.cause ? nom[e.cause] + (e.note ? ' : ' + e.note : '') : '', compte: compte, valeur: Math.round(v) };
  }).reverse();
  return { lignes: lignes, n: Object.keys(mois).length, valeur: valeur, stock: stock };
}

/**
 * Les 8 indicateurs Logistique d'EN-QUA-05 (Fares, 23/12/2026). Contrôles et hygiène = photos HACCP du mois demandé ;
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
    var bl = Number(odoo_('stock.picking', 'search_count', [domaineBL_().concat([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(P.debut)], ['date_done', '<', utcOdoo_(P.fin)]])])) || 0;
    var cas = casQualite_(P), compte = function (k) { return cas[k].filter(function (x) { return x.compte; }).length; };
    var nE = compte('err'), nR = compte('rec'), pct2 = function (n) { return bl ? Math.round(n / bl * 10000) / 100 : null; };
    r.logErreurs = { v: pct2(nE), n: nE, t: bl }; r.logReclamations = { v: pct2(nR), n: nR, t: bl };
  } catch (e) { r.logErreurs = vide(); r.logReclamations = vide(); erreurs.push('Erreurs et réclamations : ' + e.message); }
  r.logEcartValeur = vide(); r.logEcartNombre = vide();
  try {
    var E = ecartsAnnee_(P);
    if (E) {
      r.logEcartValeur = { v: Math.round(E.valeur / E.stock * 100000) / 1000, n: Math.round(E.valeur), t: Math.round(E.stock) };
      r.logEcartNombre = { v: E.n, n: E.n, t: E.lignes.length };
    }
  } catch (e) { erreurs.push('Écarts de stock : ' + e.message); }
  r.erreurs = erreurs;
  return r;
}

/**
 * Date annoncée au client (Fares, 23/12/2026) : la première « Date planifiée » du BL, notée ici le soir de sa création, puis à 7 h, avant qu'elle soit repoussée.
 * Odoo garde l'historique de cette date mais ne le montre qu'aux administrateurs : le compte du relais ne peut pas le lire. Une ligne par BL, jamais modifiée.
 */
ONGLETS.DatesBL = ['bl', 'nom', 'cree', 'annonce', 'note_le'];
function noterDates_(maintenant) {
  var t0 = maintenant ? new Date(maintenant).getTime() : Date.now(), deja = {}, l = lire_('DatesBL');
  l.forEach(function (x) { deja[x.bl] = true; });
  // Au tout premier passage : seulement les BL du jour, les plus anciens ont pu être repoussés. Ensuite 10 jours, pour rattraper une panne.
  var depuis = l.length ? t0 - 10 * 86400000 : new Date(jourTunis_(new Date(t0).toISOString()) + 'T00:00:00+01:00').getTime();
  var neufs = odoo_('stock.picking', 'search_read', [domaineBL_().concat([['sale_id', '!=', false], ['create_date', '>=', utcOdoo_(depuis)]])], { fields: ['name', 'create_date', 'scheduled_date'], order: 'id asc' })
    .filter(function (b) { return !deja[b.id] && b.scheduled_date; });
  neufs.forEach(function (b) {
    var cree = jourTunis_(b.create_date.slice(0, 19)), j = jourTunis_(b.scheduled_date);
    ajouter_('DatesBL', { bl: b.id, nom: b.name, cree: cree, annonce: j < cree ? cree : j, note_le: new Date(t0).toISOString() });
  });
  return neufs.length;
}

/** Commandes du dépôt livrées dans l'année, depuis le premier BL noté : { debut, liste: [{ id, nom, ok, pourquoi, bl: [{ id, nom, annonce, livre }] }] } ; null si aucune date n'est notée. */
function commandesAnnee_(P) {
  var ann = {}, debut = '', par = {}, jour = function (d) { return jourTunis_(d.slice(0, 19)); }, dom = function (l) { return domaineBL_().concat([['sale_id', '!=', false]], l); };
  lire_('DatesBL').forEach(function (x) { ann[x.bl] = x.annonce; if (!debut || x.cree < debut) debut = x.cree; });
  if (!debut) return null;
  odoo_('stock.picking', 'search_read', [dom([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(P.debut)], ['date_done', '<', utcOdoo_(P.fin)]])], { fields: ['name', 'sale_id', 'backorder_id', 'create_date', 'date_done'] }).forEach(function (b) {
    var cree = jour(b.create_date), livre = jour(b.date_done), annonce = ann[b.id] || cree, c = par[b.sale_id[0]] || (par[b.sale_id[0]] = { id: b.sale_id[0], nom: b.sale_id[1], ok: true, pourquoi: '', bl: [] });
    if (cree < debut) { c.avant = true; return; }
    if (c.bl.length || b.backorder_id) { c.ok = false; c.pourquoi = 'Livrée en plusieurs bons de livraison'; }
    else if (livre > annonce) { c.ok = false; c.pourquoi = 'Livrée après la date annoncée'; }
    c.bl.push({ id: b.id, nom: b.name, annonce: annonce, livre: livre });
  });
  odoo_('stock.picking', 'search_read', [dom([['state', '!=', 'done'], ['backorder_id', '!=', false]])], { fields: ['sale_id'] }).forEach(function (b) {
    var c = par[b.sale_id[0]]; if (c && c.ok) { c.ok = false; c.pourquoi = 'Un reste n’est pas encore livré'; }
  });
  return { debut: debut, liste: Object.keys(par).map(function (k) { return par[k]; }).filter(function (c) { return !c.avant; }) };
}

/** Les 3 indicateurs Commercial d'EN-QUA-05 (Fares, 23/12/2026), depuis le 1er janvier. Une valeur illisible reste à null et l'erreur est notée. */
function kpiCommercial_(annee, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), erreurs = [], r = {}, vide = function () { return { v: null, n: 0, t: 0 }; };
  var per = function (c) { return [[c, '>=', utcOdoo_(P.debut)], [c, '<', utcOdoo_(P.fin)]]; }, tk = null;
  try { tk = odoo_('helpdesk.ticket', 'search_read', [[['create_date', '<', utcOdoo_(P.fin)], '|', ['create_date', '>=', utcOdoo_(P.debut)], ['close_date', '=', false]]], { fields: ['create_date', 'close_date'] }); }
  catch (e) { erreurs.push('Réclamations clients : ' + e.message); }
  // 1. Commandes du dépôt : livrées en un seul BL, au plus tard à la date annoncée, moins les réclamations. Compte à partir du premier BL noté.
  // shortcut: un ticket n'est pas relié à sa commande dans Odoo, il est donc retiré du total ; à relier si le champ « Commande client » est un jour rempli.
  r.comConformes = vide();
  if (tk) try {
    var C = commandesAnnee_(P);
    if (C) {
      var rec = tk.filter(function (x) { return x.create_date >= utcOdoo_(P.debut) && jourTunis_(x.create_date.slice(0, 19)) >= C.debut; }).length;
      var n = Math.max(0, C.liste.filter(function (x) { return x.ok; }).length - rec);
      r.comConformes = { v: pct1_(n, C.liste.length), n: n, t: C.liste.length };
    }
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

/** Prénoms des employés actifs : EJEM Qualité en tire le taux d'encadrement (Fares, 23/12/2026). */
function kpiRh_() {
  try { return { prenoms: odoo_('hr.employee.public', 'search_read', [[['active', '=', true]]], { fields: ['name'] }).map(function (e) { return e.name.trim().split(/\s+/)[0]; }), erreurs: [] }; }
  catch (e) { return { erreurs: ['Employés : ' + e.message] }; }
}

/** Route « kpi_qualite » : résultat gardé 30 min. mois (« aaaa-MM ») : mois des photos HACCP, le mois en cours par défaut. */
/** Alertes qualité et réclamations encore ouvertes, quelle que soit l'année (menu « À faire » d'EJEM Qualité, Fares, 01/01/2027). null = illisible, jamais une liste vide. */
function ouvertes_() {
  var nom = function (v) { return Array.isArray(v) ? v[1] : ''; }, lire = function (modele, filtre, num, objet, plus) {   // num = champ du numéro, objet = champ du texte
    try {
      return odoo_(modele, 'search_read', [filtre], { fields: [num, objet, 'create_date', 'stage_id', 'user_id', plus], order: 'id asc' })
        .map(function (x) { return { id: x.id, nom: x[num] || String(x.id), objet: x[objet] || '', le: String(x.create_date).slice(0, 10), etape: nom(x.stage_id), qui: nom(x.user_id), urgent: x.priority === '3', verif: x.activity_date_deadline || '' }; });
    } catch (e) { return null; }
  };
  return { odoo: String(PropertiesService.getScriptProperties().getProperty('ODOO_URL') || '').replace(/\/+$/, ''),
    alertes: lire('quality.alert', [['stage_id.done', '=', false]], 'name', 'title', 'activity_date_deadline'),
    tickets: lire('helpdesk.ticket', [['close_date', '=', false]], 'ticket_ref', 'name', 'priority') };
}
function kpiQualite_(q) {
  cleQualite_(q.cle);
  var P = anneeFournisseurs_(q.annee), cache = CacheService.getScriptCache(), mois = /^\d{4}-\d{2}$/.test(q.mois || '') ? q.mois : moisCourant_(), k = 'kpi_qualite7_' + P.annee + '_' + mois, x = q.forcer ? null : cache.get(k);
  if (x) return JSON.parse(x);
  var r = { achats: kpiAchats_(P.annee) }; r.log = kpiLogistique_(P.annee, mois, r.achats.conformite); r.com = kpiCommercial_(P.annee); r.rh = kpiRh_(); r.ouvertes = ouvertes_();
  try { cache.put(k, JSON.stringify(r), 1800); } catch (e) { /* sans cache */ }
  return r;
}

/**
 * Preuves derrière les indicateurs, pour le parcours de l'auditeur d'EJEM Qualité (Fares, 25/12/2026) : mêmes périmètres que les KPI ci-dessus.
 * Chaque liste est lue à part : une liste illisible vaut null et l'erreur est notée. Dates telles qu'enregistrées (UTC), mises en forme par l'appli.
 */
var PREUVES_CMD_MAX = 300;   // commandes conformes détaillées : les plus récentes ; le total et le compte par jour couvrent toute l'année
function preuves_(annee, mois, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), r = { annee: P.annee, mois: mois, calcule_le: new Date(P.t0).toISOString(), odoo: String(PropertiesService.getScriptProperties().getProperty('ODOO_URL') || '').replace(/\/+$/, ''), erreurs: [] };
  var dans = function (d) { var t = new Date(d).getTime(); return t >= P.debut && t < P.fin; }, m2n = function (v) { return Array.isArray(v) ? v[1] : ''; };
  var lire = function (k, nom, f) { try { r[k] = f(); } catch (e) { r[k] = null; r.erreurs.push(nom + ' : ' + e.message); } };
  lire('fiches', 'Fiches de réception', function () {
    return lire_('Receptions').filter(function (x) { return x.score !== '' && x.score !== undefined && dans(x.fin); }).map(function (x) {
      var arts = []; try { arts = JSON.parse(x.detail || '[]').map(function (d) { return d.ref || d.nom || ''; }).filter(String); } catch (e) { /* ancienne fiche sans détail */ }
      return { id: x.id, f: x.fournisseur, par: x.nom, le: x.fin, bon: x.reception, bon_id: x.reception_id, score: Number(x.score), points: x.points, ok: Number(x.score) >= SEUIL_RECEPTION_CONFORME, nc: lignesNC_(x.reponses), arts: arts, pdf: x.pdf_id };
    }).reverse();
  });
  lire('fournisseurs', 'Évaluation des fournisseurs', function () {
    var ev = evaluationGardee_(P.annee, false, maintenant); r.ponctMois = ev.mois;
    return ev.fournisseurs.map(function (f) { return { nom: f.nom, id: f.id, nRec: f.nRec, rec: f.rec, nFiches: f.nFiches, delai: f.delai, qOk: Math.round(f.qOk), qTot: Math.round(f.qTot), att: f.att, nAtt: f.nAtt, tAtt: f.tAtt, nc: f.nc, malus: f.malus, base: f.scoreBase, score: f.score, classe: f.classe }; });
  });
  lire('articles', 'Attestations sanitaires', articlesAttestation_);
  lire('points', 'Photos HACCP', function () {
    var pp = photosDuMois_(mois, hNow_());
    return pointsIso_().map(function (p) { var e = pp[p[0]], d = e && e.derniere.eff === 'v' ? e.derniere : null; return { nom: p[1] + ', ' + p[2].charAt(0).toLowerCase() + p[2].slice(1), regle: p[3], ok: !!d, par: d ? d.nom : '', le: d ? d.date : '', photo: d ? d.drive_id : '' }; });
  });
  lire('anomalies', 'Anomalies d’hygiène', function () {
    return lire_('HaccpAnomalies').filter(function (a) { return a.mois === mois; }).map(function (a) { return { id: a.id, zone: a.zone, note: a.note, qualite: a.source === 'qualite', par: a.signale_nom, le: a.date, avant: a.avant_id, corrige_par: a.corrige_nom, corrige_le: a.corrige_le, apres: a.apres_id }; }).reverse();
  });
  lire('passages', 'Passages du prestataire', function () {
    return passagesActifs_('nuisibles').filter(function (p) { return dans(p.date); }).map(function (p) { return { le: p.date, technicien: p.technicien || '', constat: p.constat || '', par: p.nom, prochain: echeancePassage_(p), pages: pagesPassage_(p), photos: listeIds_(p.photos), pdf: p.pdf_id || '' }; }).reverse();
  });
  lire('ecarts', 'Écarts de stock', function () { var E = ecartsAnnee_(P); return E && E.lignes; });
  lire('cas', 'Erreurs et réclamations', function () { return casQualite_(P); });
  lire('alertes', 'Alertes qualité', function () {
    return odoo_('quality.alert', 'search_read', [[['create_date', '>=', utcOdoo_(P.debut)], ['create_date', '<', utcOdoo_(P.fin)]]], { fields: ['name', 'title', 'partner_id', 'create_date', 'stage_id', 'reason_id', 'x_studio_origine_de_la_nc', 'x_studio_ticket_assistance', 'date_close'], order: 'id desc' })
      .map(function (a) { return { id: a.id, nom: a.name || '', objet: a.title || '', f: m2n(a.partner_id), le: a.create_date, etape: m2n(a.stage_id), cause: m2n(a.reason_id), origine: a.x_studio_origine_de_la_nc || '', ticket: m2o_(a.x_studio_ticket_assistance), clos: a.date_close || '' }; });
  });
  lire('tickets', 'Réclamations clients', function () {
    var lim = utcOdoo_(P.jusqua - 30 * 86400000);
    return odoo_('helpdesk.ticket', 'search_read', [[['create_date', '<', utcOdoo_(P.fin)], '|', ['create_date', '>=', utcOdoo_(P.debut)], ['close_date', '=', false]]], { fields: ['name', 'ticket_ref', 'create_date', 'close_date', 'stage_id'], order: 'id desc' })
      .map(function (t) { return { id: t.id, ref: t.ticket_ref || String(t.id), objet: t.name || '', le: t.create_date, clos: t.close_date || '', etape: m2n(t.stage_id), compte: !!t.close_date || t.create_date < lim }; });
  });
  lire('commandes', 'Commandes livrées', function () {
    var C = commandesAnnee_(P); if (!C) return null;
    var fin = function (c) { return c.bl[c.bl.length - 1].livre; }, jours = {}, l = C.liste.sort(function (a, b) { return fin(a) < fin(b) ? 1 : fin(a) > fin(b) ? -1 : b.id - a.id; });
    l.forEach(function (c) { var j = jours[fin(c)] || (jours[fin(c)] = [0, 0]); j[c.ok ? 0 : 1]++; });
    return { debut: C.debut, n: l.filter(function (c) { return c.ok; }).length, t: l.length, jours: jours, liste: l.filter(function (c) { return !c.ok; }).concat(l.filter(function (c) { return c.ok; }).slice(0, PREUVES_CMD_MAX)) };
  });
  lire('employes', 'Employés', function () { return odoo_('hr.employee.public', 'search_read', [[['active', '=', true]]], { fields: ['name'] }).map(function (e) { return e.name.trim(); }).sort(); });
  return r;
}

/** Route « preuves_qualite » : gardée 30 min, compressée (100 Ko au plus par entrée de cache). */
function preuvesQualite_(q) {
  cleQualite_(q.cle);
  var annee = anneeFournisseurs_(q.annee).annee, mois = /^\d{4}-\d{2}$/.test(q.mois || '') ? q.mois : moisCourant_(), cache = CacheService.getScriptCache(), k = 'preuves_qualite2_' + annee + '_' + mois, x = q.forcer ? null : cache.get(k);
  if (x) return JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(x), 'application/x-gzip')).getDataAsString('UTF-8'));
  var r = preuves_(annee, mois);
  if (!r.erreurs.length) try { cache.put(k, Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(r), 'application/json')).getBytes()), 1800); } catch (e) { /* trop gros : sans cache */ }
  return r;
}

/** Route « attestation_qualite » : le PDF de l'attestation sanitaire d'un article alimentaire, et rien d'autre. */
function attestationQualite_(q) {
  cleQualite_(q.cle);
  var a = odoo_('product.template', 'search_read', [[['id', '=', Number(q.id) || 0], ['x_studio_article_alimentaire', '=', true]]], { fields: ['default_code', 'x_studio_attestation_sanitaire'] })[0];
  if (!a || !a.x_studio_attestation_sanitaire) throw new Error('Attestation introuvable');
  return { nom: 'Attestation_' + String(a.default_code || a.id).replace(/[^\w.-]+/g, '-') + '.pdf', type: 'application/pdf', base64: a.x_studio_attestation_sanitaire };
}

/** À lancer une fois dans l'éditeur : crée la clé QUALITE_KEY et l'affiche dans le journal, pour la recopier dans les propriétés du projet EJEM Qualité. */
function creerCleQualite() {
  var p = PropertiesService.getScriptProperties(), k = p.getProperty('QUALITE_KEY');
  if (!k) { k = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('QUALITE_KEY', k); }
  Logger.log('QUALITE_KEY = ' + k);
}
