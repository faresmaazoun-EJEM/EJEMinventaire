/**
 * EJEM Stock – scores d'équipe à partir de janvier 2027 (règles choisies par la direction le 28/12/2026).
 * ------------------------------------------------------------------
 * Les 4 scores partent de 0 et se gagnent. Barème réglable dans l'admin.
 *   Pointage BL : trois tiers. Part des BL clients pointés (−5 par oubli), même part moins les erreurs chez le client (−15 par erreur du dépôt),
 *                 part des quantités scannées ;
 *   Réception   : 50 × livraisons avec fiche à temps + 50 × codes-barres bipés sur les codes attendus, −10 par livraison sans fiche à la fin
 *                 du lendemain ouvré. Une livraison = toutes les réceptions Odoo du même fournisseur le même jour. Signaler un défaut ne coûte rien ;
 *   Inventaire  : 100 × zones justes / zones du dépôt. Zone juste = comptée dans l'appli, sans écart. Un écart se rattrape par un recomptage juste
 *                 (liste « À recompter » du téléphone). Après le 27 : −15 par zone pas comptée ou encore en écart, quelle que soit la cause ;
 *   HACCP       : +3 par photo, par anomalie corrigée en 7 jours et par économie, −5 par anomalie en retard, malus (Haccp.gs).
 * La cause d'un écart, choisie par la direction, sert au suivi et ne change pas le score. Avant janvier 2027 : ancien calcul (Equipe.gs).
 * Le stock d'Odoo ne va jamais au téléphone. Lecture seule dans Odoo.
 */

var SCORES_DEPUIS = '2027-01', ECARTS_DEPUIS = '2026-12';
var BAREME_DEFAUT = { zone: 15, bl: 5, client: 15, fiche: 10, photo: 3, ano: 3, eco: 3, retard: 5 };
var PRIME_PLAFOND_SOUS = 50, PRIME_PLAFOND_JOURS = 2, ECART_JOURS = 3;
/** [clé, libellé, coûte des points à l'équipe]. Les écarts se paient par zone, jamais par cause. */
var CAUSES_ECART = [['comptage', 'Dépôt : erreur de comptage', false], ['mouvement', 'Dépôt : mouvement non saisi', false], ['perte', 'Dépôt : casse ou perte', false],
  ['odoo', 'Odoo ou colisage faux', false], ['fournisseur', 'Livraison fournisseur', false], ['autre', 'Autre (à préciser)', false]];
var CAUSES_CLIENT = [['depot', 'Erreur du dépôt', true], ['non', 'Pas une erreur du dépôt', false]];
var ORIGINES_DEPOT = ['Préparation', 'Chargement'];   // champ « Origine de la NC » du ticket d'assistance

function regle2027_(mois) { return mois >= SCORES_DEPUIS; }
function bareme_() { return lireJson_('bareme_scores', BAREME_DEFAUT); }
function moins_(n) { return n ? '−' + nb_(n) : '0'; }
function s_(n) { return n > 1 ? 's' : ''; }
function jour_(iso) { return jourBilan_(iso); }
function ajouteJours_(jour, n) { return plusJours_(jour + 'T12:00:00.000Z', n).slice(0, 10); }
/** Le lendemain ouvré : le samedi est travaillé, le dimanche non. */
function lendemain_(jour) { var j = ajouteJours_(jour, 1); return new Date(j + 'T12:00:00Z').getUTCDay() === 0 ? ajouteJours_(j, 1) : j; }
function trois_(l) { return l.slice(0, 3).join(', ') + (l.length > 3 ? ' et ' + (l.length - 3) + ' autre' + s_(l.length - 3) : ''); }

/* ===================== Lecture d'Odoo ===================== */

/** Premier jour des fiches de réception en mode réel (AAAA-MM-JJ), ou '' : les réceptions d'avant ne pouvaient pas avoir de fiche. */
function debutReception_() {
  var d = '';
  lire_('Receptions').forEach(function (f) { if (f.fin && f.mode === 'reel' && (!d || f.fin < d)) d = f.fin; });
  return d ? jour_(d) : '';
}

/** BL, réceptions et tickets du mois, et ajustements de stock appliqués. Gardé 30 min pour le mois en cours. null si Odoo ne répond pas. */
function odooScores_(mois) {
  var cache = CacheService.getScriptCache(), cle = 'scores27_v1_' + mois, courant = mois === moisCourant_(), x = courant ? cache.get(cle) : null;
  if (x) return JSON.parse(x);
  var de = utcOdoo_(new Date(mois + '-01T00:00:00Z').getTime() - 86400000), a = utcOdoo_(new Date(finDuMois_(mois) + 'T00:00:00Z').getTime() + 2 * 86400000), per = [['date_done', '>=', de], ['date_done', '<', a]];
  var nom = function (v) { return Array.isArray(v) ? String(v[1]) : ''; }, r = { bl: [], rec: [], tickets: [], ajust: [] };
  try {
    var pids = {}; ecartsBruts_().forEach(function (e) { pids[e.pid] = true; }); pids = Object.keys(pids).map(Number);
    var lot = odooLot_([
      ['stock.picking', 'search_read', [domaineBL_().concat([['state', '=', 'done']], per)], { fields: ['name', 'partner_id', 'date_done'] }],
      ['stock.picking', 'search_read', [[['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['state', '=', 'done']].concat(per)], { fields: ['name', 'partner_id', 'date_done', 'origin', 'return_id'] }],
      pids.length ? ['stock.move.line', 'search_read', [[['state', '=', 'done'], ['move_id.is_inventory', '=', true], ['date', '>=', ECARTS_DEPUIS + '-01 00:00:00'], ['product_id', 'in', pids]]], { fields: ['product_id', 'date', 'location_id', 'location_dest_id'] }] : null]);
    lu_(lot[0]).forEach(function (p) { var d = isoOdoo_(p.date_done); if (moisDe_(d) === mois && !blInterne_(nom(p.partner_id))) r.bl.push({ id: p.id, bl: p.name, c: nom(p.partner_id), d: d }); });
    var retours = {};
    lu_(lot[1]).forEach(function (p) {
      var d = isoOdoo_(p.date_done), f = nom(p.partner_id);
      if (Array.isArray(p.return_id)) { retours[p.return_id[0]] = d; return; }
      if (moisDe_(d) !== mois || /^retour/i.test(String(p.origin || '')) || blInterne_(f)) return;
      r.rec.push({ id: p.id, n: p.name, f: f, fid: m2o_(p.partner_id), d: d });
    });
    // Un BL revenu au dépôt dans les 2 jours (annulé, refait) n'est pas un oubli.
    r.bl = r.bl.filter(function (b) { return !retours[b.id] || joursCal_(b.d, retours[b.id]) > 2; });
    if (pids.length) lu_(lot[2]).forEach(function (m) { r.ajust.push({ p: m2o_(m.product_id), d: isoOdoo_(m.date), l: [m2o_(m.location_id), m2o_(m.location_dest_id)] }); });
  } catch (e) { return null; }
  try {
    r.tickets = odoo_('helpdesk.ticket', 'search_read', [[['create_date', '>=', de], ['create_date', '<', a], '|', ['x_studio_origine_de_la_nc', 'in', ORIGINES_DEPOT], ['tag_ids.name', 'in', ETIQUETTES_ERREUR]]],
      { fields: ['name', 'ticket_ref', 'create_date', 'x_studio_origine_de_la_nc', 'x_studio_bl_concerne'] })
      .map(function (t) { return { id: t.id, ref: t.ticket_ref || String(t.id), nom: String(t.name || '').slice(0, 120), d: isoOdoo_(String(t.create_date).slice(0, 19)), depot: ORIGINES_DEPOT.indexOf(t.x_studio_origine_de_la_nc) >= 0, bl: nom(t.x_studio_bl_concerne) }; })
      .filter(function (t) { return moisDe_(t.d) === mois; });
  } catch (e) { r.tickets = null; }   // droits ou panne : le reste du score est quand même calculé, et l'admin le dit
  if (courant && r.tickets) try { cache.put(cle, JSON.stringify(r), 1800); } catch (e) { /* trop gros : relu à chaque fois */ }
  return r;
}

/* ===================== Écarts et causes ===================== */

function decisions_() { var d = {}; lire_('EcartsCauses').forEach(function (x) { d[x.cle] = x; }); return d; }
function coute_(liste, cause) { return liste.some(function (c) { return c[0] === cause && c[2]; }); }

/** Tous les écarts confirmés du dépôt depuis décembre 2026 : inventaires terminés et comptages ciblés, du plus ancien au plus récent. */
function ecartsBruts_() {
  var l = [], invs = lire_('Inventaires').filter(function (i) { return i.statut === 'termine' && i.fin && !essaiSs3_(i) && moisDe_(i.fin) >= ECARTS_DEPUIS; });
  var parInv = {};
  invs.forEach(function (i) {
    var r = lacJson_(i.recap, {}), pal = i.emplacement !== 'SS3', vus = parInv[i.id] = {}, bouge = {};
    (r.mouvements || []).forEach(function (x) { bouge[x.pid] = true; });
    var q = function (u, p) { return pal && p !== null && p !== undefined ? nb_(p) + ' palette' + (p >= 2 ? 's' : '') : nb_(u) + ' unité' + (u >= 2 ? 's' : ''); };
    [['ecarts', 'ecart'], ['manquants', 'introuvable'], ['hors', 'hors']].forEach(function (g) {
      (r[g[0]] || []).forEach(function (x) {
        if (g[1] === 'introuvable' && !(Number(x.odooU) > 0)) return;
        vus[x.pid] = true;
        l.push({ cle: i.id + ':' + x.pid, type: g[1], date: i.fin, loc: Number(i.emplacement_id), lieu: i.emplacement, pid: Number(x.pid), ref: x.ref || String(x.pid), nom: x.nom || '', ecart: Math.round((Number(x.compteU || 0) - Number(x.odooU || 0)) * 1000) / 1000,
          texte: g[1] === 'introuvable' ? 'introuvable, ' + q(x.odooU, x.odooPal) + ' dans Odoo' : q(x.compteU, x.comptePal) + ' comptée' + (Number(pal ? x.comptePal : x.compteU) >= 2 ? 's' : '') + ', ' + q(x.odooU, x.odooPal) + ' dans Odoo', bouge: !!bouge[x.pid] });
      });
    });
  });
  // Article compté et trouvé conforme à cet emplacement le même mois, avant le comptage ciblé : la zone était déclarée juste.
  var conforme = function (c) {
    return invs.filter(function (i) { return Number(i.emplacement_id) === Number(c.loc) && i.fin < c.date && moisDe_(i.fin) === moisDe_(c.date); }).sort(function (a, b) { return a.fin < b.fin ? -1 : 1; }).filter(function (i) {
      var a = lacJson_(i.comptes, {})[c.pid], b = lacJson_(i.comptes2, {})[c.pid];
      return (a && Number(a.u) > 0) || (b && Number(b.u) > 0);
    }).slice(-1).some(function (i) { return !parInv[i.id][c.pid]; });
  };
  ciblesDepot_().filter(function (c) { return c.statut === 'ecart' && moisDe_(c.date) >= ECARTS_DEPUIS; }).forEach(function (c) {
    var sur = conforme(c);
    l.push({ cle: 'CC:' + c.id, type: 'cible', surprise: sur, date: c.date, loc: Number(c.loc), lieu: c.lieu, pid: Number(c.pid), ref: c.ref || c.pid, nom: c.nom || '', ecart: Number(c.ecart),
      texte: nb_(c.q) + ' unité' + (Number(c.q) >= 2 ? 's' : '') + ' comptée' + (Number(c.q) >= 2 ? 's' : '') + ', ' + nb_(c.odoo_q) + ' dans Odoo' + (sur ? '. Cet article était conforme à l\'inventaire du mois.' : '') });
  });
  l.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  // Le même écart retrouvé tel quel plus tard, stock pas encore corrigé : une seule perte.
  var deja = {};
  return l.filter(function (e) {
    var k = e.loc + '|' + e.pid, p = deja[k];
    if (p && !e.surprise && Math.abs(p.ecart - e.ecart) < 0.0005) return false;
    deja[k] = e; return true;
  });
}
/** Comptages ciblés terminés du dépôt, en RÉEL. */
function ciblesDepot_() { return lire_('ComptagesCibles').filter(function (c) { return c.site !== 'lac' && c.mode === 'reel' && c.statut !== 'attente' && c.date; }); }

/** Les écarts avec leur cause, le mois où ils comptent et la date où ils sont réglés (cause choisie ET stock corrigé ou recompté juste). */
function ecarts_(odoo) {
  var d = decisions_(), justes = ciblesDepot_().filter(function (c) { return c.statut === 'conforme'; });
  return ecartsBruts_().map(function (e) {
    var x = d[e.cle] || {}, m = moisDe_(e.date);
    e.moisEcart = m; e.cause = x.cause || ''; e.note = x.texte || ''; e.mois = e.cause && x.mois ? x.mois : m;
    var cor = justes.filter(function (c) { return Number(c.loc) === e.loc && Number(c.pid) === e.pid && c.date > e.date; }).map(function (c) { return c.date; })
      .concat(((odoo && odoo.ajust) || []).filter(function (a) { return a.p === e.pid && a.l.indexOf(e.loc) >= 0 && a.d > e.date; }).map(function (a) { return a.d; })).sort()[0];
    e.corrige = cor || ''; e.regle = e.cause && cor ? (x.decide_le > cor ? x.decide_le : cor) : '';
    return e;
  });
}

/** Erreurs chez le client du mois : tickets d'assistance. L'origine Préparation ou Chargement vaut confirmation, sinon la direction tranche. */
function erreursClient_(odoo, mois) {
  if (!odoo || !odoo.tickets) return null;
  var d = decisions_(), vus = {};
  var l = odoo.tickets.map(function (t) {
    var x = d['TK:' + t.id] || {}, cause = x.cause || (t.depot ? 'depot' : ''); vus['TK:' + t.id] = true;
    return { cle: 'TK:' + t.id, ref: t.ref, nom: t.nom, date: t.d, bl: t.bl, cause: cause, compte: coute_(CAUSES_CLIENT, cause) && (x.mois || mois) === mois };
  });
  // Tickets d'un mois déjà clôturé, tranchés ce mois-ci.
  Object.keys(d).forEach(function (k) { var x = d[k]; if (k.indexOf('TK:') === 0 && !vus[k] && x.mois === mois && coute_(CAUSES_CLIENT, x.cause)) l.push({ cle: k, ref: x.ref, nom: '', date: x.decide_le, bl: '', cause: x.cause, compte: true }); });
  return l;
}

/* ===================== Réceptions sans fiche ===================== */

/**
 * Livraisons du mois sans fiche : manque (délai passé) ou à faire. Une livraison = les réceptions Odoo du même fournisseur le même jour ;
 * une seule fiche la couvre, même rattachée à une réception annulée ou pas encore rattachée (à 2 jours près).
 * manque et afaire : la première réception de la livraison, avec ns = tous ses numéros. livraisons : toutes, avec leur situation.
 */
function sansFiche_(odoo) {
  var fiches = lire_('Receptions').filter(function (r) { return r.fin; }).sort(function (a, b) { return a.fin < b.fin ? -1 : 1; }), auj = jour_(hNow_()), prise = {}, depuis = debutReception_();
  var r = { manque: [], afaire: [], faites: 0, livraisons: [] }, groupes = {}, liste = [], connues = {};
  odoo.rec.slice().sort(function (a, b) { return a.d < b.d ? -1 : 1; }).forEach(function (p) {
    connues[String(p.id)] = true;
    var j = jour_(p.d), k = (p.fid || norm_(p.f)) + '|' + j, g = groupes[k];
    if (j < depuis) return;
    if (!g) liste.push(g = groupes[k] = { p: Object.assign({}, p, { ns: [] }), j: j, ids: {} });
    g.p.ns.push(p.n); g.ids[String(p.id)] = true;
  });
  var meme = function (x, p) { return Number(x.fournisseur_id) === p.fid || norm_(x.fournisseur) === norm_(p.f); };
  // D'abord les fiches rattachées (la première compte), puis celles du même fournisseur.
  liste.forEach(function (g) { g.f = fiches.filter(function (x) { return x.reception_id && g.ids[String(x.reception_id)]; })[0]; });
  liste.forEach(function (g) {
    var f = g.f, directe = !!f, limite = lendemain_(g.j);
    if (!f) {
      f = fiches.filter(function (x) {
        if (prise[x.id] || !meme(x, g.p)) return false;
        return x.reception_id ? !connues[String(x.reception_id)] && jour_(x.fin) === g.j : Math.abs(joursCal_(x.fin, g.p.d)) <= 2;
      })[0];
      if (f) prise[f.id] = true;
    }
    var etat = f && jour_(f.fin) <= limite ? 'faite' : limite < auj ? (f ? 'retard' : 'oubli') : 'afaire';
    if (etat === 'faite') r.faites++; else if (etat === 'afaire') r.afaire.push(g.p); else r.manque.push(g.p);
    r.livraisons.push({ f: g.p.f, d: g.p.d, ns: g.p.ns, etat: etat, fiche: !!f, par: f && (!directe || g.p.ns.length > 1) ? String(f.reception || '') || 'autre' : '' });
  });
  return r;
}

/** Codes-barres du mois, d'après les fiches en réel : attendus, bipés, et les articles à compléter dans Odoo. */
function codesMois_(mois) {
  var r = { att: 0, ok: 0, notes: 0, note: null, creer: [] }, vus = {}, somme = 0;
  lire_('Receptions').filter(function (f) { return f.fin && f.mode === 'reel' && moisDe_(f.fin) === mois; }).sort(function (a, b) { return a.fin < b.fin ? 1 : -1; }).forEach(function (f) {
    if (f.score !== '' && f.score !== undefined && f.score !== null) { r.notes++; somme += Number(f.score); }
    lacJson_(f.detail, []).forEach(function (d) {
      if (!d.cb) return;
      r.att += d.cb.att.length; r.ok += d.cb.ok.length;
      var m = manqueOdoo_(d.cb.manque, d.pcb, d.upp);
      if (d.pid && m.length && !vus[d.pid]) { vus[d.pid] = true; r.creer.push({ pid: Number(d.pid), ref: d.ref, nom: d.nom, m: m, d: f.fin }); }
    });
  });
  if (r.notes) r.note = Math.round(somme / r.notes);
  return r;
}
function manqueOdoo_(codes, pcb, upp) {
  return codes.map(function (k) { return 'code ' + k; }).concat(Number(pcb) > 0 ? [] : ['unités par carton'], Number(upp) > 0 ? [] : ['unités par palette']);
}

/* ===================== À recompter ===================== */

/**
 * Articles du dépôt dont le DERNIER comptage est en écart avec Odoo, depuis janvier 2027 ou pour un seul mois.
 * Un inventaire ou un comptage ciblé juste, plus récent, les enlève de la liste. Aucune quantité n'est renvoyée.
 */
function recomptages_(mois) {
  var ev = [], etat = {}, dans = function (d) { var m = moisDe_(d); return mois ? m === mois : m >= SCORES_DEPUIS; };
  lire_('Inventaires').forEach(function (i) {
    if (i.statut !== 'termine' || !i.fin || essaiSs3_(i) || !dans(i.fin)) return;
    var r = lacJson_(i.recap, {}), faux = {}, vus = {};
    ['ecarts', 'manquants', 'hors'].forEach(function (k) { (r[k] || []).forEach(function (x) { if (k !== 'manquants' || Number(x.odooU) > 0) faux[x.pid] = x; }); });
    [lacJson_(i.comptes, {}), lacJson_(i.comptes2, {})].forEach(function (c) { Object.keys(c).forEach(function (p) { if (Number(c[p].u) > 0) vus[p] = true; }); });
    Object.keys(faux).forEach(function (p) { vus[p] = true; });
    Object.keys(vus).forEach(function (p) { ev.push({ d: i.fin, loc: Number(i.emplacement_id), pid: Number(p), x: faux[p] || null, inv: i.id }); });
  });
  ciblesDepot_().filter(function (c) { return dans(c.date); }).forEach(function (c) { ev.push({ d: c.date, loc: Number(c.loc), pid: Number(c.pid), x: c.statut === 'ecart' ? c : null }); });
  ev.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : 0; }).forEach(function (e) {
    var k = e.loc + '|' + e.pid, avant = etat[k];
    if (e.x) etat[k] = { loc: e.loc, pid: e.pid, ref: e.x.ref || String(e.pid), nom: e.x.nom || '', date: e.d, inv: e.inv || (avant && avant.inv) || '' }; else delete etat[k];
  });
  var l = Object.keys(etat).map(function (k) { return etat[k]; }).filter(function (e) { return EMPLACEMENTS.some(function (z) { return z.id === e.loc; }); });
  if (!l.length) return l;
  // Zone de l'article : celle où il a été compté, sinon celle où il est rangé d'habitude (SS3).
  var parts = lire_('Parts').map(function (p) { return { inv: p.inventaire_id, zone: p.zone, c: lacJson_(p.comptes, {}) }; }), memo = {};
  l.forEach(function (e) {
    var z = emplacement_(e.loc), u = 0; e.code = z.code; e.zone = '';
    parts.forEach(function (p) { var n = p.inv === e.inv && p.c[e.pid] ? Number(p.c[e.pid].u) : 0; if (n > u) { u = n; e.zone = p.zone; } });
    if (!e.zone) e.zone = (memo[e.loc] = memo[e.loc] || memoireZones_(e.loc))[e.pid] || '';
  });
  return l.sort(function (a, b) { return a.code + a.zone + a.ref < b.code + b.zone + b.ref ? -1 : 1; });
}
/** Les zones du mois avec leur état : juste (comptée, sans écart), ecart, ou ni l'un ni l'autre. */
function zonesJustes_(ci, mois, fini) {
  recomptages_(mois).forEach(function (e) {
    var l = ci.zones.filter(function (z) { return z.code === e.code && z.fait; }), z = l.filter(function (x) { return x.zone === e.zone; })[0] || l[0];   // introuvable, zone inconnue : une zone de l'emplacement
    if (z) (z.ecart = z.ecart || []).push(e.ref);
  });
  // Un inventaire jamais terminé ne montre pas ses écarts : après la date limite, ses zones ne comptent plus.
  ci.zones.forEach(function (z) { z.juste = !!z.fait && !z.ecart && !(fini && z.ouvert); });
  return ci.zones;
}

/* ===================== Les 4 scores ===================== */

function borne_(v) { return Math.max(0, Math.min(100, Math.round(v))); }
/** ligne du détail : a = quoi, b = règle, p = points, c = perte | bon | moyen | neutre, d = lesquels */
function ligneScore_(a, b, p, c, d) { return { a: a, b: b, p: p, c: c, d: d || '' }; }

function scores2027_(mois) {
  var B = bareme_(), odoo = odooScores_(mois), auj = jour_(hNow_()), res = { mois: mois, libelle: moisFr_(mois), regle: '2027', bareme: B, calcule_le: hNow_().toISOString(), odoo: !!odoo, metiers: [] };
  var perte = function (n) { return n ? 'perte' : 'neutre'; };

  // Inventaire : rien n'est donné d'avance, seule une zone comptée ET sans écart fait monter le score.
  var ci = compteurInventaire_(mois), fini = mois < moisDe_(hNow_()) || (mois === moisDe_(hNow_()) && jourDuMois_(hNow_()) > ci.limite), nomZ = function (z) { return z.code + ' ' + z.zone; };
  var zj = zonesJustes_(ci, mois, fini), justes = zj.filter(function (z) { return z.juste; }), faux = zj.filter(function (z) { return z.fait && z.ecart; }), ouvertes = zj.filter(function (z) { return z.fait && !z.ecart && !z.juste; });
  var libres = zj.filter(function (z) { return !z.fait; }).map(nomZ), ec = ecarts_(odoo), cibles = ciblesDepot_().filter(function (c) { return moisDe_(c.date) === mois; });
  var refs = []; faux.forEach(function (z) { refs = refs.concat(z.ecart); });
  var gz = ci.total ? 100 * justes.length / ci.total : 0, manque = ci.total - justes.length, pz = fini ? B.zone * manque : 0;
  res.metiers.push({ k: 'inventaire', nom: 'Inventaire', score: borne_(gz - pz),
    res: justes.length + ' zone' + s_(justes.length) + ' juste' + s_(justes.length) + ' sur ' + ci.total + (faux.length ? ', ' + refs.length + ' produit' + s_(refs.length) + ' à recompter' : ''),
    lignes: [ligneScore_('Zones justes : ' + justes.length + ' sur ' + ci.total, 'Le score part de 0. Une zone comptée sans écart rapporte ' + Math.round(100 / (ci.total || 1)) + ' points', Math.round(gz) ? '+' + Math.round(gz) : '0', gz >= 85 ? 'bon' : gz >= 50 ? 'moyen' : fini ? 'perte' : 'neutre')]
      .concat(faux.length ? [ligneScore_('Zones avec écart : ' + faux.length, 'Aucun point tant que le recomptage n\'est pas juste', '0', 'perte', trois_(faux.map(nomZ)))] : [],
        libres.length ? [ligneScore_('Zones à compter : ' + libres.length, 'Avec l\'appli, avant le ' + ci.limite, '0', 'neutre', trois_(libres))] : [],
        ouvertes.length ? [ligneScore_('Zones pas clôturées : ' + ouvertes.length, 'L\'inventaire de l\'emplacement n\'est pas terminé', '0', 'perte', trois_(ouvertes.map(nomZ)))] : [],
        manque ? [ligneScore_('Après le ' + ci.limite, 'Chaque zone pas comptée ou avec écart : ' + moins_(B.zone), moins_(pz), perte(pz))] : []),
    conseils: conseils2027_([[100 * libres.length / (ci.total || 1), 'Comptez avec l\'appli les zones qui restent : ' + trois_(libres) + (fini ? '.' : '. Limite : le ' + ci.limite + '.')],
      [100 * faux.length / (ci.total || 1), 'Recomptez les produits en écart : ' + trois_(refs) + '. Touchez « À recompter » sur l\'accueil.'], [100 * ouvertes.length / (ci.total || 1), 'Terminez l\'inventaire commencé.']]) });

  // Pointage BL
  var ctl = derniersControles_(), debut = debutPointage_(ctl), T = 100 / 3, poi = { k: 'pointage', nom: 'Pointage BL', score: null, res: 'Odoo ne répond pas', lignes: [], conseils: [] }, cli = erreursClient_(odoo, mois);
  var faits = Object.keys(ctl).map(function (k) { return ctl[k]; }).filter(function (c) { return moisDe_(c.fin) === mois; }), tot = 0, scan = 0;
  faits.forEach(function (c) { lacJson_(c.lignes, []).forEach(function (l) { var u = Number(l.pointeU || 0); tot += u; scan += Math.max(0, u - Math.min(Number(l.manU || 0), u)); }); });
  poi.conformes = { n: faits.filter(function (c) { return c.statut === 'conforme'; }).length, t: faits.length };
  if (odoo) {
    // Un BL validé aujourd'hui peut encore être pointé : il compte à partir de demain.
    var oubli = odoo.bl.filter(function (b) { var j = jour_(b.d); return j < auj && debut && j >= debut && !ctl[b.id]; }), err = (cli || []).filter(function (e) { return e.compte; });
    // Rien n'est donné d'avance : les deux premiers tiers se gagnent avec la part des BL pointés, puis viennent les points perdus.
    var pointes = odoo.bl.filter(function (b) { return debut && jour_(b.d) >= debut && ctl[b.id]; }).length, fait = pointes ? pointes / (pointes + oubli.length) : 0;
    var t1 = Math.max(0, T * fait - B.bl * oubli.length), t2 = Math.max(0, T * fait - B.client * err.length), part = tot ? scan / tot : null, t3 = part === null ? 0 : T * part;
    var tiers = function (v) { return Math.round(v) + ' / 33'; }, ton = function (v) { return v >= T * 0.85 ? 'bon' : v >= T * 0.5 ? 'moyen' : 'perte'; }, pct = part === null ? '–' : nb_(Math.round(part * 1000) / 10) + ' %';
    if (odoo.bl.length || faits.length) poi.score = borne_(t1 + t2 + t3);
    poi.res = poi.score === null ? 'Aucun BL pour le moment' : pointes + ' BL pointé' + s_(pointes) + ' sur ' + (pointes + oubli.length) + (err.length ? ', ' + err.length + ' erreur' + s_(err.length) + ' client' : '') + ', ' + pct + ' scanné';
    poi.lignes = [ligneScore_('BL clients pointés : ' + pointes + ' sur ' + (pointes + oubli.length), 'Un tiers du score, ' + moins_(B.bl) + ' par BL oublié', tiers(t1), ton(t1), trois_(oubli.map(function (b) { return b.bl; }))),
      ligneScore_('Erreurs chez le client : ' + (cli ? err.length : '–'), 'Un tiers du score, ' + moins_(B.client) + ' par erreur du dépôt', tiers(t2), ton(t2), trois_(err.map(function (e) { return e.bl || 'ticket ' + e.ref; }))),
      ligneScore_('Quantités scannées : ' + pct, 'Un tiers du score. Un scan puis le nombre tapé compte comme scanné', tiers(t3), ton(t3))];
    poi.conseils = conseils2027_([[T - t1, 'Pointez chaque BL avant le départ du camion.'], [T - t2, 'Vérifiez l\'article et la quantité avant de charger.'], [T - t3, 'Scannez un carton de chaque article avant de taper le nombre.']]);
    poi.oublis = oubli.slice(0, 40);
  }
  res.metiers.unshift(poi);

  // Réception : une moitié pour les fiches à temps, l'autre pour les codes-barres bipés.
  var rec = { k: 'reception', nom: 'Réception', score: null, res: 'Odoo ne répond pas', lignes: [], conseils: [] };
  if (odoo) {
    var sf = sansFiche_(odoo), cm = codesMois_(mois), n = sf.manque.length, du = sf.faites + n, pf = B.fiche * n;
    // Aucun code attendu (articles sans code dans Odoo) : les fiches font tout le score.
    var dem = cm.att ? 50 : 100, g1 = du ? dem * sf.faites / du : 0, g2 = cm.att ? 50 * cm.ok / cm.att : 0, plusR = function (x) { return Math.round(x) ? '+' + Math.round(x) : '0'; }, qual = cm.att ? pc_(cm.ok, cm.att) : null;
    var tonR = function (x, t) { return x >= t * 0.85 ? 'bon' : x >= t * 0.5 ? 'moyen' : 'perte'; };
    if (du) rec.score = borne_(g1 + g2 - pf);
    rec.res = !sf.livraisons.length ? 'Aucune réception pour le moment' : !du ? sf.afaire.length + ' fiche' + s_(sf.afaire.length) + ' à faire' : sf.faites + ' fiche' + s_(sf.faites) + ' sur ' + du + (qual === null ? '' : ', codes-barres ' + nb_(Math.round(qual)) + ' %');
    rec.lignes = [ligneScore_('Fiches faites à temps : ' + sf.faites + ' sur ' + du, (cm.att ? 'La moitié du score' : 'La base du score') + '. Une fiche par livraison', plusR(g1), du ? tonR(g1, dem) : 'neutre'),
      cm.att ? ligneScore_('Codes-barres prouvés : ' + cm.ok + ' sur ' + cm.att, 'L\'autre moitié. Un bip carton et un bip palette par produit', plusR(g2), tonR(g2, 50)) : ligneScore_('Codes-barres : rien à biper pour le moment', 'Un bip carton et un bip palette par produit', '0', 'neutre'),
      ligneScore_('Livraisons sans fiche : ' + n, 'Chaque oubli : ' + moins_(B.fiche), moins_(pf), perte(pf), trois_(sf.manque.map(function (p) { return p.f + ' le ' + dateIso_(jour_(p.d)).slice(0, 5); })))];
    rec.conseils = conseils2027_([[du ? dem - g1 + pf : 0, 'Faites la fiche le jour de la livraison, au plus tard le lendemain.'], [cm.att ? 50 - g2 : 0, 'Bipez un carton et une palette pour chaque produit. Pas de code ? Collez l\'étiquette EJEM et bipez-la.']]);
    rec.compteurs = { n: sf.livraisons.length, avec: sf.livraisons.filter(function (x) { return x.fiche; }).length, ok: cm.ok, att: cm.att, qualite: qual === null ? null : Math.round(qual), note: cm.note, fiches: cm.notes };
    rec.livraisons = sf.livraisons.filter(function (x) { return x.etat !== 'faite' || x.par; }).slice(-60); rec.creer = cm.creer.slice(0, 60);
    rec.manque = sf.manque.slice(0, 40).map(function (p) { return { n: p.n, f: p.f, d: p.d }; }); res.afaire = sf.afaire.slice(0, 20).map(function (p) { return { f: p.f, d: p.d }; });
  }
  res.metiers.splice(1, 0, rec);

  // HACCP : 3 points par photo, anomalie corrigée à temps et économie (barème)
  var h = scoreMois_(mois), b = h.blocs, P = b.pts, plus = function (x) { return x ? '+' + nb_(x) : '0'; }, nAno = b.anoEquipe + b.anoQualite, lh = [ligneScore_('Photos : ' + b.photosValidees + ' sur ' + b.pointsIso, '+' + nb_(P.photo) + ' par photo', plus(P.photo * b.photosValidees), b.photosValidees ? 'bon' : 'neutre'),
    ligneScore_('Anomalies corrigées en 7 jours : ' + nAno, '+' + nb_(P.anoE) + ' chacune, celles de Fares comprises', plus(P.anoE * nAno), nAno ? 'bon' : 'neutre'),
    ligneScore_('Économies signalées : ' + b.economies, '+' + nb_(P.eco) + ' chacune', plus(P.eco * b.economies), b.economies ? 'bon' : 'neutre')];
  if (b.retards) lh.push(ligneScore_('Anomalie' + s_(b.retards) + ' en retard : ' + b.retards, moins_(P.retard) + ' chacune, une seule fois', moins_(P.retard * b.retards), 'perte'));
  if (b.malusPts || h.malusTotal) lh.push(ligneScore_('Malus', '', h.malusTotal ? 'score à 0' : moins_(b.malusPts), 'perte'));
  var bonus = nAno + b.economies;
  res.metiers.push({ k: 'haccp', nom: 'HACCP', score: h.score, res: b.photosValidees + ' photos sur ' + b.pointsIso + (bonus ? ', ' + bonus + ' anomalie' + s_(bonus) + ' ou économie' + s_(bonus) : ''), lignes: lh, conseils: conseilsHaccp_(h), blocs: b });
  res.metiers.forEach(function (m) { m.criteres = []; });

  res.kpi = kpi2027_(mois, ec, cli, cibles);
  return res;
}
/** Les conseils des pertes, de la plus grosse à la plus petite. */
function conseils2027_(l) {
  var r = l.filter(function (x) { return x[0] > 0.5; }).sort(function (a, b) { return b[0] - a[0]; }).map(function (x) { return x[1]; });
  return r.length ? r : ['Très bon mois : continuez comme ça.'];
}

/** Les 4 indicateurs « Nos progrès ». v = texte montré, ou null s'il n'y a encore rien à mesurer. */
function kpi2027_(mois, ec, cli, cibles) {
  var tot = 0, juste = 0;
  lire_('Inventaires').filter(function (i) { return i.statut === 'termine' && i.fin && !essaiSs3_(i) && moisDe_(i.fin) === mois; }).forEach(function (i) {
    var r = lacJson_(i.recap, {}), faux = {}, n = Number(r.conformes || 0);
    ['ecarts', 'manquants', 'hors'].forEach(function (k) { n += r.nb ? r.nb[k] : (r[k] || []).length; (r[k] || []).forEach(function (x) { faux[x.pid] = true; }); });
    Object.keys(lacJson_(i.comptes2, {})).forEach(function (p) { faux[p] = true; });
    tot += n; juste += Math.max(0, n - Object.keys(faux).length);
  });
  cibles.forEach(function (c) { tot++; if (c.statut === 'conforme' && !c.date1) juste++; });
  // Un écart de moins de 3 jours, pas encore réglé, n'est ni bon ni mauvais.
  var ok = 0, ev = 0;
  ec.filter(function (e) { return e.moisEcart === mois; }).forEach(function (e) {
    if (e.regle && joursCal_(e.date, e.regle) <= ECART_JOURS) { ok++; ev++; } else if (e.regle || joursCal_(e.date, hNow_()) > ECART_JOURS) ev++;
  });
  var bons = cibles.filter(function (c) { return c.statut === 'conforme'; }).length;
  return [{ k: 'premier', nom: 'Premier comptage juste', aide: 'Articles justes dès le premier comptage du mois', v: tot ? nb_(pc_(juste, tot)) + ' %' : null, n: juste, t: tot },
    { k: 'regles', nom: 'Écarts réglés en 3 jours', aide: 'Cause choisie et stock corrigé dans Odoo', v: ev ? ok + ' sur ' + ev : null, n: ok, t: ev },
    { k: 'clients', nom: 'Erreurs chez le client', aide: 'Tickets Assistance confirmés comme erreur du dépôt', v: cli ? String(cli.filter(function (e) { return e.compte; }).length) : null, n: cli ? cli.filter(function (e) { return e.compte; }).length : 0, t: cli ? cli.length : 0 },
    { k: 'cibles', nom: 'Comptages ciblés conformes', aide: 'Articles comptés à la demande, égaux au stock d\'Odoo', v: cibles.length ? bons + ' sur ' + cibles.length : null, n: bons, t: cibles.length }];
}

/* ===================== Administration ===================== */

/** Écarts à montrer pour un mois : les siens, et tous ceux qui attendent encore leur cause. */
function ecartsAdmin_(mois, odoo) {
  var fin = finDuMois_(mois);
  return ecarts_(odoo).filter(function (e) { return e.moisEcart === mois || (!e.cause && jour_(e.date) <= fin); }).reverse()
    .sort(function (a, b) { return (a.cause ? 1 : 0) - (b.cause ? 1 : 0); }).map(function (e) {
      return { cle: e.cle, ref: e.ref, nom: e.nom, lieu: e.lieu, date: e.date, texte: e.texte, bouge: !!e.bouge, cible: e.type === 'cible', surprise: !!e.surprise, cause: e.cause, note: e.note, regle: e.regle, corrige: e.corrige };
    });
}
/** Ce que l'admin reçoit en plus à partir de l'écran des nouvelles règles. */
function admin2027_(mois) {
  var odoo = odooScores_(mois);
  return { regle: regle2027_(mois), bareme: bareme_(), causes: CAUSES_ECART.map(function (c) { return [c[0], c[1]]; }), causesClient: CAUSES_CLIENT.map(function (c) { return [c[0], c[1]]; }),
    ecarts: ecartsAdmin_(mois, odoo), creer: regle2027_(mois) ? creerOdoo_(mois) : [], clients: regle2027_(mois) ? erreursClient_(odoo, mois) : [], odoo: !!odoo };
}
/** Articles reçus à compléter dans Odoo, moins ceux complétés depuis. */
function creerOdoo_(mois) {
  var l = codesMois_(mois).creer.slice(0, 60);
  if (!l.length) return l;
  try {
    var infos = infosArticles_(l.map(function (x) { return { pid: x.pid }; }));
    l = l.map(function (x) {
      var i = infos[x.pid]; if (!i) return x;
      var codes = x.m.filter(function (t) { return t === 'code carton' && !i.codes.carton.length || t === 'code palette' && !i.codes.palette.length; }).map(function (t) { return t.slice(5); });
      return Object.assign(x, { m: manqueOdoo_(codes, i.pcb, i.upp) });
    }).filter(function (x) { return x.m.length; });
  } catch (e) { /* Odoo ne répond pas : la liste des fiches telle quelle */ }
  return l;
}
/** La direction choisit la cause d'un écart (ou d'une erreur client). Mois déjà clôturé : la perte compte dans le mois en cours. */
function adminEcart(cle, id, cause, texte, mois) {
  admin_(cle);
  var client = /^TK:\d+$/.test(id), liste = client ? CAUSES_CLIENT : CAUSES_ECART;
  if (cause && !liste.some(function (c) { return c[0] === cause; })) throw new Error('Cause inconnue');
  texte = String(texte || '').trim().slice(0, 200);
  if (cause === 'autre' && !texte) throw new Error('Précise la cause');
  var e = client ? (erreursClient_(odooScores_(mois), mois) || []).filter(function (x) { return x.cle === id; })[0] : ecartsBruts_().filter(function (x) { return x.cle === id; })[0];
  if (!e) throw new Error(client ? 'Ticket introuvable, ou Odoo ne répond pas : réessaie' : 'Écart introuvable');
  var clos = function (m) { return !!trouver_('HaccpRapports', 'mois', m); }, x = trouver_('EcartsCauses', 'cle', id), m = moisDe_(e.date);
  // Déjà compté dans un mois clôturé : son score ne bouge plus, et la perte n'est jamais prise deux fois.
  var avant = x ? x.cause : client ? e.cause : '', moisAvant = x && x.mois ? x.mois : m, compte = (x && x.compte === 'oui') || (coute_(liste, avant) && clos(moisAvant));
  if (compte) m = moisAvant; else if (clos(m)) m = moisCourant_();
  var l = { cause: cause || '', texte: texte, decide_le: hNow_().toISOString(), mois: m, compte: compte ? 'oui' : '' };
  if (x) majLigne_('EcartsCauses', 'cle', id, l); else ajouter_('EcartsCauses', Object.assign({ cle: id, ref: e.ref }, l));
  return adminEquipe(cle, mois);
}
/* ===================== Journal du mois (FOR-LOG-03) ===================== */

function tableLignes_(tab, m) { return tab(['Règle', 'Calcul', 'Points'], m.lignes.map(function (l) { return [esc_(l.a) + (l.d ? '<br><small>' + esc_(l.d) + '</small>' : ''), esc_(l.b), '<b>' + esc_(l.p) + '</b>']; })); }
/** Écarts et causes du mois. Sans prime. */
function journal2027_(tab, mois) {
  var nom = {}; CAUSES_ECART.forEach(function (c) { nom[c[0]] = c[1]; });
  var l = ecarts_(null).filter(function (e) { return e.moisEcart === mois; });
  return '<h3>Écarts confirmés et causes</h3>' + tab(['Article', 'Où et quand', 'Constat', 'Cause'], l.map(function (e) { return [esc_(e.ref), esc_(e.lieu) + ', ' + dateIso_(e.date), e.surprise ? 'Écart après un inventaire conforme' : e.type === 'introuvable' ? 'Article introuvable' : 'Écart confirmé', e.cause ? esc_(nom[e.cause] + (e.note ? ' : ' + e.note : '')) : 'en attente']; }));
}
