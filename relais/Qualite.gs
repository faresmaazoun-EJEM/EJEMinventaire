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
  // 3. Livraisons fournisseurs à l'heure : quantité reçue au plus tard le jour prévu ÷ quantité commandée, tous fournisseurs ; un reste recommandé compte une fois (resteUneFois_).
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
    var ann = {}, debut = '';
    lire_('DatesBL').forEach(function (x) { ann[x.bl] = x.annonce; if (!debut || x.cree < debut) debut = x.cree; });
    if (debut) {
      var dom = function (l) { return domaineBL_().concat([['sale_id', '!=', false]], l); }, cmd = {}, jour = function (d) { return jourTunis_(d.slice(0, 19)); };
      odoo_('stock.picking', 'search_read', [dom([['state', '=', 'done']].concat(per('date_done')))], { fields: ['sale_id', 'backorder_id', 'create_date', 'date_done'] }).forEach(function (b) {
        var k = b.sale_id[0], cree = jour(b.create_date);
        if (cree < debut) { cmd[k] = null; return; }
        if (cmd[k] === null) return;
        cmd[k] = cmd[k] === undefined && !b.backorder_id && jour(b.date_done) <= (ann[b.id] || cree);
      });
      odoo_('stock.picking', 'search_read', [dom([['state', '!=', 'done'], ['backorder_id', '!=', false]])], { fields: ['sale_id'] }).forEach(function (b) { if (cmd[b.sale_id[0]]) cmd[b.sale_id[0]] = false; });
      var ids = Object.keys(cmd).filter(function (k) { return cmd[k] !== null; }), rec = tk.filter(function (x) { return x.create_date >= utcOdoo_(P.debut) && jour(x.create_date) >= debut; }).length;
      var n = Math.max(0, ids.filter(function (k) { return cmd[k]; }).length - rec);
      r.comConformes = { v: pct1_(n, ids.length), n: n, t: ids.length };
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
function kpiQualite_(q) {
  cleQualite_(q.cle);
  var P = anneeFournisseurs_(q.annee), cache = CacheService.getScriptCache(), mois = /^\d{4}-\d{2}$/.test(q.mois || '') ? q.mois : moisCourant_(), k = 'kpi_qualite5_' + P.annee + '_' + mois, x = q.forcer ? null : cache.get(k);
  if (x) return JSON.parse(x);
  var r = { achats: kpiAchats_(P.annee) }; r.log = kpiLogistique_(P.annee, mois, r.achats.conformite); r.com = kpiCommercial_(P.annee); r.rh = kpiRh_();
  try { cache.put(k, JSON.stringify(r), 1800); } catch (e) { /* sans cache */ }
  return r;
}

/** À lancer une fois dans l'éditeur : crée la clé QUALITE_KEY et l'affiche dans le journal, pour la recopier dans les propriétés du projet EJEM Qualité. */
function creerCleQualite() {
  var p = PropertiesService.getScriptProperties(), k = p.getProperty('QUALITE_KEY');
  if (!k) { k = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('QUALITE_KEY', k); }
  Logger.log('QUALITE_KEY = ' + k);
}
