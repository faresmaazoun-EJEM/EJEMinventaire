/**
 * EJEM Stock – évaluation des fournisseurs (PRO-ACH-01, PCS-ACH-01) et KPI n° 1 (EN-QUA-05). Lecture seule dans Odoo.
 *
 * Période = ANNÉE CIVILE choisie (01/01 au 31/12, heure de Tunis) ; seuls les fournisseurs (société mère) qui ont une réception
 * d'achat d'articles en vente validée au dépôt dans l'année apparaissent, triés par nombre de réceptions (décisions du 20/12/2026).
 * Score = réception 50 % + délais 25 % + attestation 25 % :
 *  - réception   : score moyen des fiches FOR-LOG-02 de l'année ;
 *  - délais      : quantité reçue au plus tard le jour prévu ÷ quantité commandée, sur les lignes de commande d'achat prévues dans
 *                  l'année. Un reste non livré puis recommandé compte UNE SEULE FOIS, à sa première date prévue (décision du 25/12/2026) :
 *                  le taux Odoo (12 mois glissants), affiché pour information, le recompte à chaque nouvelle commande ;
 *  - attestation : (articles alimentaires certifiés + articles non alimentaires) ÷ articles livrés dans l'année = taux de conformité
 *                  au certificat sanitaire.
 * Malus NC : 5 points par alerte qualité de l'année de cause fournisseur (Défaut de fabrication, Erreur de conditionnement
 *              fournisseur), 20 points au plus, retirés du score.
 * Critère sans donnée : retiré, son poids va aux autres. Classes : A ≥ 80, B ≥ 60, C en dessous, dès 1 réception.
 * KPI n° 1 (pondéré) = réceptions de l'année venant de fournisseurs classés A ÷ réceptions des fournisseurs notés.
 */
var EVAL_FOURNISSEUR = { poids: { rec: 50, delai: 25, att: 25 }, classes: { A: 80, B: 60 } };
/** Malus NC (décision du 20/12/2026) : 5 points par alerte qualité de l'année dont la cause est chez le fournisseur, 20 au plus. */
var MALUS_NC = { points: 5, max: 20, causes: ['Défaut de fabrication', 'Erreur de conditionnement fournisseur'] };

/** Score final : score des critères moins le malus NC, jamais sous 0. */
function scoreAvecMalus_(base, nNC) {
  if (base === null || base === undefined) return null;
  var m = Math.min(MALUS_NC.max, MALUS_NC.points * (Number(nNC) || 0));
  return Math.max(0, Math.round((base - m) * 10) / 10);
}

/** Alertes qualité de l'année de cause fournisseur, comptées par société fournisseur : { id société: [noms QA…] }. */
function ncFournisseursAnnee_(P, S) {
  var causes = odoo_('quality.reason', 'search_read', [[['name', 'in', MALUS_NC.causes]]], { fields: ['id'] }).map(function (x) { return x.id; });
  if (!causes.length) return {};
  var al = odoo_('quality.alert', 'search_read', [[['reason_id', 'in', causes], ['partner_id', '!=', false],
    ['create_date', '>=', utcOdoo_(P.debut)], ['create_date', '<', utcOdoo_(P.fin)]]], { fields: ['name', 'partner_id'] });
  S.charger(al.map(function (a) { return m2o_(a.partner_id); }));
  var r = {};
  al.forEach(function (a) { var c = S.de(m2o_(a.partner_id)); (r[c] = r[c] || []).push(a.name); });
  return r;
}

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

/** Bornes de l'année civile à l'heure de Tunis (UTC+1, sans heure d'été). */
function anneeFournisseurs_(annee, maintenant) {
  var t0 = maintenant ? new Date(maintenant).getTime() : Date.now();
  var A = Number(annee) || Number(Utilities.formatDate(new Date(t0), TZ, 'yyyy'));
  var debut = Date.UTC(A, 0, 1) - 3600000, fin = Date.UTC(A + 1, 0, 1) - 3600000;
  return { annee: A, debut: debut, fin: fin, jusqua: Math.min(fin, t0), t0: t0 };
}
function jourTunis_(d) { return Utilities.formatDate(new Date(String(d).replace(' ', 'T') + (String(d).indexOf('Z') < 0 && String(d).length <= 19 ? 'Z' : '')), TZ, 'yyyy-MM-dd'); }
function parPaquets_(ids, n, f) { var r = []; for (var i = 0; i < ids.length; i += n) r = r.concat(f(ids.slice(i, i + n))); return r; }
function pct1_(a, b) { return b ? Math.round(a / b * 1000) / 10 : null; }

/** Rattache les contacts à leur société (cache partagé par un calcul). */
function societes_() {
  var nomDe = {}, comDe = {};
  var charger = function (ids) {
    var manque = ids.filter(function (id) { return id && comDe[id] === undefined; });
    if (manque.length) odoo_('res.partner', 'read', [manque], { fields: ['name', 'commercial_partner_id'] }).forEach(function (p) {
      var c = m2o_(p.commercial_partner_id) || p.id; comDe[p.id] = c;
      if (Array.isArray(p.commercial_partner_id)) nomDe[c] = nomDe[c] || p.commercial_partner_id[1];
      if (c === p.id) nomDe[c] = p.name;
    });
  };
  return { charger: charger, de: function (id) { return comDe[id] || id; }, nom: function (c) { return nomDe[c] || ''; } };
}

/** Réceptions d'achat du dépôt validées dans la période (articles en vente), avec leurs lignes. */
function receptionsAnnee_(P, partenaire) {
  var dom = [['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['state', '=', 'done'], ['date_done', '>=', utcOdoo_(P.debut)], ['date_done', '<', utcOdoo_(P.fin)],
    ['move_ids.purchase_line_id', '!=', false], ['move_ids.product_id.sale_ok', '=', true], ['partner_id', '!=', false]];
  if (partenaire) dom.push(['partner_id', 'child_of', [partenaire]]);
  return odoo_('stock.picking', 'search_read', [dom], { fields: ['name', 'partner_id', 'date_done', 'origin'], order: 'date_done desc' });
}
/** Mouvements faits des réceptions, articles en vente, avec le modèle d'article. */
function lignesReceptions_(pickIds) {
  if (!pickIds.length) return [];
  var mv = parPaquets_(pickIds, 300, function (ids) {
    return odoo_('stock.move', 'search_read', [[['picking_id', 'in', ids], ['state', '=', 'done'], ['product_id.sale_ok', '=', true]]],
      { fields: ['picking_id', 'product_id', 'purchase_line_id', 'date', 'quantity'] });
  });
  var pids = {}; mv.forEach(function (m) { pids[m2o_(m.product_id)] = true; });
  var tmpl = {};
  parPaquets_(Object.keys(pids).map(Number), 300, function (ids) { return odoo_('product.product', 'read', [ids], { fields: ['product_tmpl_id', 'default_code', 'name'] }); })
    .forEach(function (p) { tmpl[p.id] = { t: m2o_(p.product_tmpl_id), code: p.default_code || '', nom: p.name || '' }; });
  mv.forEach(function (m) { var x = tmpl[m2o_(m.product_id)] || {}; m.tmpl = x.t || m2o_(m.product_id); m.code = x.code || ''; m.nom = x.nom || ''; });
  return mv;
}
/** Modèles d'articles : alimentaire ? certifié (PDF d'attestation) ? */
function etatAttestations_(tids) {
  var E = {};
  if (!tids.length) return E;
  parPaquets_(tids, 300, function (ids) {
    return odoo_('product.template', 'search_read', [[['id', 'in', ids], ['active', 'in', [true, false]]]], { fields: ['x_studio_article_alimentaire'] });
  }).forEach(function (t) { E[t.id] = { alim: !!t.x_studio_article_alimentaire, cert: false }; });
  parPaquets_(tids, 300, function (ids) {
    return odoo_('product.template', 'search_read', [[['id', 'in', ids], ['active', 'in', [true, false]], ['x_studio_attestation_sanitaire', '!=', false]]], { fields: ['id'] });
  }).forEach(function (t) { if (E[t.id]) E[t.id].cert = true; });
  return E;
}
/**
 * Un reste non livré puis recommandé ne compte qu'une fois, à sa première date prévue. Même fournisseur, même article : la nouvelle commande
 * créée à partir de la dernière livraison de l'ancienne reprend d'abord son reste (déjà compté, donc retiré), et ce qui arrive solde d'abord ce reste.
 * Entrée : lignes avec recu, ouvert (encore attendu), derniere (jour de la dernière livraison) et aLHeure. Ajoute qteComptee et corrige aLHeure.
 */
function resteUneFois_(lignes) {
  var G = {};
  lignes.forEach(function (l) {
    l.qteComptee = Number(l.product_qty);
    if (!l.product_id || !l.create_date) return;
    l.cree = jourTunis_(String(l.create_date).slice(0, 19));
    l.reste = Math.max(0, l.qteComptee - l.recu - l.ouvert);
    var k = m2o_(l.partner_id) + '-' + m2o_(l.product_id); (G[k] = G[k] || []).push(l);
  });
  Object.keys(G).forEach(function (k) {
    var ls = G[k].sort(function (a, b) { return String(a.create_date) < String(b.create_date) ? -1 : String(a.create_date) > String(b.create_date) ? 1 : a.id - b.id; });
    ls.forEach(function (l, i) {
      var repris = 0;
      ls.slice(0, i).forEach(function (p) {
        if (p.repris || !p.reste || m2o_(p.order_id) === m2o_(l.order_id) || l.cree < (p.derniere || p.cree)) return;
        p.repris = true; repris += p.reste;
      });
      repris = Math.min(repris, l.qteComptee);
      l.qteComptee -= repris; l.aLHeure = Math.max(0, l.aLHeure - repris);
    });
  });
  return lignes;
}
/** Lignes de commande d'achat prévues dans la période (jusqu'à aujourd'hui) : quantité comptée et quantité reçue au plus tard le jour prévu. */
function delaisAnnee_(P, partenaires) {
  if (!partenaires.length) return [];
  var lignes = odoo_('purchase.order.line', 'search_read', [[['order_id.state', 'in', ['purchase', 'done']], ['partner_id', 'child_of', partenaires],
    ['date_planned', '>=', utcOdoo_(P.debut)], ['date_planned', '<', utcOdoo_(P.jusqua)], ['display_type', '=', false], ['product_qty', '>', 0],
    ['product_id.type', '!=', 'service']]], { fields: ['partner_id', 'product_qty', 'date_planned', 'move_ids', 'order_id', 'product_id', 'create_date'] });
  var mids = []; lignes.forEach(function (l) { mids = mids.concat(l.move_ids || []); });
  var M = {};
  parPaquets_(mids, 300, function (ids) {
    return odoo_('stock.move', 'search_read', [[['id', 'in', ids], ['state', '!=', 'cancel'], ['picking_code', '=', 'incoming']]], { fields: ['date', 'quantity', 'product_uom_qty', 'state'] });
  }).forEach(function (m) { M[m.id] = m; });
  lignes.forEach(function (l) {
    var j = jourTunis_(l.date_planned), ok = 0;
    l.recu = 0; l.ouvert = 0; l.derniere = '';
    (l.move_ids || []).forEach(function (id) {
      var m = M[id]; if (!m) return;
      if (m.state !== 'done') { l.ouvert += Number(m.product_uom_qty || 0); return; }
      var d = jourTunis_(m.date), q = Number(m.quantity || 0);
      l.recu += q; if (d > l.derniere) l.derniere = d; if (d <= j) ok += q;
    });
    l.aLHeure = Math.min(ok, Number(l.product_qty));
  });
  return resteUneFois_(lignes);
}

function evaluationFournisseurs_(annee, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), erreurs = [], S = societes_(), mois = {};
  // 1. Périmètre : réceptions de l'année, regroupées par société.
  var recs = receptionsAnnee_(P);
  S.charger(recs.map(function (p) { return m2o_(p.partner_id); }));
  var F = {}, pickDe = {};
  recs.forEach(function (p) {
    var c = S.de(m2o_(p.partner_id));
    var f = F[c] || (F[c] = { id: c, nom: S.nom(c), nRec: 0, rec: null, nFiches: 0, delai: null, qOk: 0, qTot: 0, delaiOdoo: null,
      att: null, nAtt: 0, tAtt: 0, alimCert: 0, alimSans: 0, nonAlim: 0 });
    f.nRec++; pickDe[p.id] = c;
  });
  var com = Object.keys(F).map(Number);
  // 2. Attestation : articles livrés dans l'année.
  try {
    var mv = lignesReceptions_(recs.map(function (p) { return p.id; })), vus = {}, tids = {};
    mv.forEach(function (m) { tids[m.tmpl] = true; });
    var E = etatAttestations_(Object.keys(tids).map(Number));
    mv.forEach(function (m) {
      var c = pickDe[m2o_(m.picking_id)], f = F[c], k = c + '-' + m.tmpl, e = E[m.tmpl];
      if (!f || !e || vus[k]) return; vus[k] = true;
      f.tAtt++;
      if (!e.alim) { f.nonAlim++; f.nAtt++; } else if (e.cert) { f.alimCert++; f.nAtt++; } else f.alimSans++;
    });
    com.forEach(function (c) { var f = F[c]; f.att = pct1_(f.nAtt, f.tAtt); });
  } catch (e) { erreurs.push('Attestations illisibles : ' + e.message); }
  // 3. Délais de l'année (calcul de l'appli) + taux Odoo 12 mois glissants pour information.
  try {
    var L = delaisAnnee_(P, com);
    S.charger(L.map(function (l) { return m2o_(l.partner_id); }));
    L.forEach(function (l) { var f = F[S.de(m2o_(l.partner_id))]; if (!f) return; f.qOk += l.aLHeure; f.qTot += l.qteComptee;
      var j = jourTunis_(l.date_planned).slice(0, 7), x = mois[j] || (mois[j] = [0, 0]); x[0] += l.aLHeure; x[1] += l.qteComptee; });
    com.forEach(function (c) { var f = F[c]; f.delai = pct1_(f.qOk, f.qTot); });
  } catch (e) { erreurs.push('Délais de l\'année illisibles : ' + e.message); }
  try {
    if (com.length) odoo_('res.partner', 'read', [com], { fields: ['name', 'on_time_rate'] }).forEach(function (p) {
      var f = F[p.id]; if (!f) return; f.nom = p.name || f.nom;
      var v = Number(p.on_time_rate); if (p.on_time_rate !== false && p.on_time_rate !== null && v >= 0) f.delaiOdoo = Math.round(v * 10) / 10;
    });
  } catch (e) { erreurs.push('Taux Odoo 12 mois illisible avec ce compte : colonne vide (sans effet sur le score).'); }
  // 4. Fiches de réception FOR-LOG-02 de l'année.
  var fiches = lire_('Receptions').filter(function (r) {
    var t = new Date(r.fin).getTime();
    return r.fournisseur_id && r.score !== '' && r.score !== undefined && t >= P.debut && t < P.fin;
  });
  try { S.charger(fiches.map(function (r) { return Number(r.fournisseur_id); })); } catch (e) { erreurs.push('Fiches : ' + e.message); }
  var som = {};
  fiches.forEach(function (r) { var c = S.de(Number(r.fournisseur_id)); if (!F[c]) return; som[c] = (som[c] || 0) + Number(r.score); F[c].nFiches++; });
  com.forEach(function (c) { var f = F[c]; if (f.nFiches) f.rec = Math.round(som[c] / f.nFiches * 10) / 10; });
  // 5. Malus NC (alertes qualité de cause fournisseur), puis score, classe et KPI pondéré par le nombre de réceptions.
  var NC = {};
  try { NC = ncFournisseursAnnee_(P, S); } catch (e) { erreurs.push('Alertes qualité illisibles avec ce compte : malus NC non appliqué (' + e.message + ').'); }
  var l = com.map(function (c) {
    var f = F[c]; f.nc = NC[c] || []; f.nNC = f.nc.length;
    f.scoreBase = scoreFournisseur_(f); f.malus = f.scoreBase === null ? 0 : Math.min(MALUS_NC.max, MALUS_NC.points * f.nNC);
    f.score = scoreAvecMalus_(f.scoreBase, f.nNC); f.classe = classeFournisseur_(f.score); return f;
  })
    .sort(function (a, b) { return b.nRec - a.nRec || String(a.nom).localeCompare(String(b.nom)); });
  var notes = l.filter(function (f) { return f.score !== null; });
  var nb = function (k) { return notes.filter(function (f) { return f.classe === k; }).length; };
  var recA = notes.filter(function (f) { return f.classe === 'A'; }).reduce(function (s, f) { return s + f.nRec; }, 0);
  var recT = notes.reduce(function (s, f) { return s + f.nRec; }, 0);
  return {
    annee: P.annee, fournisseurs: l, mois: mois, erreurs: erreurs, calcule_le: new Date(P.t0).toISOString(), poids: EVAL_FOURNISSEUR.poids, classes: EVAL_FOURNISSEUR.classes,
    kpi: { v: pct1_(recA, recT), recA: recA, recT: recT, receptions: recs.length, a: nb('A'), b: nb('B'), c: nb('C'), t: notes.length, sans: l.length - notes.length }
  };
}

/** Évaluation d'une année, gardée 30 min (forcer = recalculer). mois = { « aaaa-MM » : [quantité à l'heure, quantité commandée] }. */
function evaluationGardee_(annee, forcer, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), cache = CacheService.getScriptCache(), k = 'eval_four_v4_' + P.annee, x = forcer ? null : cache.get(k);
  if (x) return JSON.parse(x);
  var r = evaluationFournisseurs_(P.annee, maintenant);
  try { cache.put(k, JSON.stringify(r), 1800); } catch (e) { /* trop gros pour le cache : sans cache */ }
  return r;
}
function adminFournisseurs(cle, forcer, annee) { admin_(cle); return evaluationGardee_(annee, forcer); }

/** Détail d'un fournisseur pour une année : ses réceptions (à l'heure ?, fiche, NC) et ses articles livrés. */
function detailFournisseur_(id, annee, maintenant) {
  var P = anneeFournisseurs_(annee, maintenant), c = Number(id);
  var recs = receptionsAnnee_(P, c), mv = lignesReceptions_(recs.map(function (p) { return p.id; }));
  // À l'heure : chaque ligne reçue au plus tard le jour prévu sur sa ligne de commande.
  var lids = {}; mv.forEach(function (m) { if (m.purchase_line_id) lids[m2o_(m.purchase_line_id)] = true; });
  var prevu = {};
  parPaquets_(Object.keys(lids).map(Number), 300, function (ids) { return odoo_('purchase.order.line', 'read', [ids], { fields: ['date_planned', 'order_id'] }); })
    .forEach(function (l) { prevu[l.id] = { j: jourTunis_(l.date_planned), po: Array.isArray(l.order_id) ? l.order_id[1] : '' }; });
  var parPick = {};
  mv.forEach(function (m) {
    var x = parPick[m2o_(m.picking_id)] || (parPick[m2o_(m.picking_id)] = { retard: null, po: {} }), p = prevu[m2o_(m.purchase_line_id)];
    if (!p) return; if (p.po) x.po[p.po] = true; if (x.retard === null) x.retard = 0;
    var j = jourTunis_(m.date), r = Math.round((new Date(j) - new Date(p.j)) / 86400000);
    if (r > x.retard) x.retard = r;
  });
  var fiches = lire_('Receptions');
  var lignes = recs.map(function (p) {
    var x = parPick[p.id] || { retard: null, po: {} }, f = fiches.filter(function (r) { return String(r.reception_id) === String(p.id); })[0];
    return { id: p.id, date: jourTunis_(p.date_done), nom: p.name, commande: Object.keys(x.po).join(', ') || p.origin || '', retard: x.retard,
      fiche: f ? { id: f.id, score: f.score === '' ? null : Number(f.score), nc: lignesNC_(f.reponses) } : null };
  });
  var tids = {}; mv.forEach(function (m) { tids[m.tmpl] = tids[m.tmpl] || { code: m.code, nom: m.nom, n: 0 }; tids[m.tmpl].n++; });
  var E = etatAttestations_(Object.keys(tids).map(Number));
  var articles = Object.keys(tids).map(function (t) {
    var e = E[t] || {}, a = tids[t];
    return { code: a.code, nom: a.nom, livraisons: a.n, etat: !e.alim ? 'non alimentaire' : e.cert ? 'alimentaire certifié' : 'alimentaire sans attestation' };
  }).sort(function (a, b) { return a.etat === b.etat ? String(a.code).localeCompare(String(b.code)) : a.etat < b.etat ? -1 : 1; });
  var ev = evaluationFournisseurs_(P.annee, maintenant).fournisseurs.filter(function (f) { return f.id === c; })[0] || null;
  return { annee: P.annee, fournisseur: ev, receptions: lignes, articles: articles };
}
function adminFournisseurDetail(cle, id, annee) { admin_(cle); return detailFournisseur_(id, annee); }

/** Bilan annuel PDF à envoyer au fournisseur. */
function adminFournisseurPdf(cle, id, annee) {
  admin_(cle);
  var d = detailFournisseur_(id, annee), f = d.fournisseur || { nom: '?' };
  var v = function (x) { return x === null || x === undefined ? 'pas de donnée' : String(x).replace('.', ',') + ' %'; };
  var coul = { A: '#1e8449', B: '#d68910', C: '#c0392b' }[f.classe] || '#7f8c8d';
  var axes = [];
  if (f.delai !== null && f.delai < 90) axes.push('Respect des délais : ' + v(f.delai) + ' des quantités livrées à la date prévue. Merci de confirmer vos dates de livraison et de nous prévenir en cas de retard.');
  if (f.alimSans) axes.push('Attestation sanitaire : ' + f.alimSans + ' article(s) alimentaire(s) livré(s) sans attestation enregistrée chez nous. Merci de nous envoyer l\'attestation en cours de validité.');
  if (f.nNC) axes.push('Non-conformités : ' + f.nNC + ' alerte(s) qualité de cause fournisseur cette année (' + (f.nc || []).join(', ') + '), soit ' + f.malus + ' points de malus. Merci de nous indiquer les actions prises.');
  var ncs = {}; d.receptions.forEach(function (r) { if (r.fiche) r.fiche.nc.forEach(function (n) { ncs[n] = (ncs[n] || 0) + 1; }); });
  Object.keys(ncs).sort(function (a, b) { return ncs[b] - ncs[a]; }).slice(0, 5).forEach(function (n) { axes.push('Réception : « ' + n + ' » constaté ' + ncs[n] + ' fois.'); });
  var lg = logoPdf_(), logo = lg ? '<img src="' + lg + '">' : '';
  var td = 'style="border:1px solid #ccc;padding:4px 6px"';
  var html = '<html><body style="font-family:Arial;font-size:11px;color:#222">' +
    '<table style="width:100%"><tr><td>' + logo + '</td><td style="text-align:right"><b style="font-size:16px">Bilan annuel fournisseur ' + d.annee + '</b><br>PRO-ACH-01 · évaluation des fournisseurs</td></tr></table>' +
    '<h2 style="margin:10px 0 4px">' + esc_(f.nom) + ' <span style="background:' + coul + ';color:#fff;padding:2px 10px;border-radius:8px">' + (f.classe || '–') + '</span> ' + v(f.score).replace(' %', ' / 100') + '</h2>' +
    '<p>Période : du 01/01/' + d.annee + ' au 31/12/' + d.annee + ' · ' + d.receptions.length + ' réception(s) au dépôt.</p>' +
    '<table style="border-collapse:collapse;width:100%"><tr><th ' + td + '>Critère</th><th ' + td + '>Poids</th><th ' + td + '>Résultat</th><th ' + td + '>Détail</th></tr>' +
    '<tr><td ' + td + '>Fiches de réception FOR-LOG-02</td><td ' + td + '>50 %</td><td ' + td + '>' + v(f.rec) + '</td><td ' + td + '>' + (f.nFiches || 0) + ' fiche(s)</td></tr>' +
    '<tr><td ' + td + '>Délais (quantité livrée à la date prévue)</td><td ' + td + '>25 %</td><td ' + td + '>' + v(f.delai) + '</td><td ' + td + '>Taux Odoo 12 mois glissants : ' + v(f.delaiOdoo) + ' (information)</td></tr>' +
    '<tr><td ' + td + '>Conformité au certificat sanitaire</td><td ' + td + '>25 %</td><td ' + td + '>' + v(f.att) + '</td><td ' + td + '>' + (f.alimCert || 0) + ' alimentaire(s) certifié(s), ' + (f.nonAlim || 0) + ' non alimentaire(s), ' + (f.alimSans || 0) + ' sans attestation, sur ' + (f.tAtt || 0) + ' article(s) livré(s)</td></tr>' +
    '<tr><td ' + td + '>Malus non-conformités</td><td ' + td + '>−5 par NC (20 au plus)</td><td ' + td + '>' + (f.malus ? '−' + f.malus : '0') + '</td><td ' + td + '>' + (f.nNC ? f.nNC + ' alerte(s) qualité de cause fournisseur : ' + esc_((f.nc || []).join(', ')) : 'Aucune alerte qualité de cause fournisseur') + '</td></tr></table>' +
    '<h3>Réceptions</h3><table style="border-collapse:collapse;width:100%"><tr><th ' + td + '>Date</th><th ' + td + '>Réception</th><th ' + td + '>Commande</th><th ' + td + '>À l\'heure</th><th ' + td + '>Score fiche</th><th ' + td + '>Non-conformités</th></tr>' +
    d.receptions.map(function (r) {
      return '<tr><td ' + td + '>' + r.date.split('-').reverse().join('/') + '</td><td ' + td + '>' + esc_(r.nom) + '</td><td ' + td + '>' + esc_(r.commande) + '</td><td ' + td + '>' + (r.retard === null ? '–' : r.retard > 0 ? 'Non (+' + r.retard + ' j)' : 'Oui') +
        '</td><td ' + td + '>' + (r.fiche ? v(r.fiche.score) : '–') + '</td><td ' + td + '>' + (r.fiche && r.fiche.nc.length ? esc_(r.fiche.nc.join(' ; ')) : '–') + '</td></tr>';
    }).join('') + '</table>' +
    '<h3>Axes d\'amélioration</h3>' + (axes.length ? '<ul>' + axes.map(function (a) { return '<li>' + esc_(a) + '</li>'; }).join('') + '</ul>' : '<p>Aucun : merci pour la qualité de vos livraisons.</p>') +
    '<p style="color:#666;font-size:9px">Classes : A ≥ 80, B 60 à 79, C &lt; 60. Critère sans donnée : poids réparti sur les autres. Document établi par EJEM le ' + Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy') + '.</p></body></html>';
  var b = Utilities.newBlob(html, 'text/html', 'bilan.html').getAs('application/pdf');
  var nom = 'Bilan-fournisseur-' + d.annee + '-' + String(f.nom).replace(/[^\w]+/g, '-').slice(0, 40) + '.pdf';
  return { nom: nom, base64: Utilities.base64Encode(b.getBytes()) };
}
