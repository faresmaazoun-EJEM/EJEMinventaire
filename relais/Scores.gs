/**
 * EJEM Stock – scores d'équipe à partir de janvier 2027 (règles choisies par la direction le 28/12/2026).
 * ------------------------------------------------------------------
 * Chaque score part de 100 et perd des points (barème réglable dans l'admin) :
 *   Inventaire  : −15 par zone non comptée dans l'appli, −10 par écart confirmé dû au dépôt, −25 si un comptage ciblé le trouve
 *                 alors que l'article était déclaré conforme ce mois-ci, −2 par article du contrôle du samedi non compté ;
 *   Pointage BL : trois tiers. BL clients pointés (−5 par oubli), erreurs chez le client (−15 par erreur du dépôt), part scannée ;
 *   Réception   : −10 par réception fournisseur sans fiche à la fin du lendemain ouvré. Signaler un défaut ne coûte rien ;
 *   HACCP       : barème inchangé (Haccp.gs).
 * Un écart ne coûte rien tant que la direction n'a pas choisi sa cause. Avant janvier 2027 : ancien calcul (Equipe.gs).
 * Le stock d'Odoo ne va jamais au téléphone. Lecture seule dans Odoo.
 */

var SCORES_DEPUIS = '2027-01', ECARTS_DEPUIS = '2026-12';
var BAREME_DEFAUT = { zone: 15, ecart: 10, surprise: 25, cible: 2, bl: 5, client: 15, fiche: 10 };
var PRIME_PLAFOND_SOUS = 50, PRIME_PLAFOND_JOURS = 2, ECART_JOURS = 3;
/** [clé, libellé, coûte des points à l'équipe] */
var CAUSES_ECART = [['comptage', 'Dépôt : erreur de comptage', true], ['mouvement', 'Dépôt : mouvement non saisi', true], ['perte', 'Dépôt : casse ou perte', true],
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
  var d = decisions_(), b = bareme_(), justes = ciblesDepot_().filter(function (c) { return c.statut === 'conforme'; });
  return ecartsBruts_().map(function (e) {
    var x = d[e.cle] || {}, m = moisDe_(e.date);
    e.moisEcart = m; e.cause = x.cause || ''; e.note = x.texte || ''; e.mois = e.cause && x.mois ? x.mois : m;
    e.tarif = regle2027_(m) ? (e.surprise ? b.surprise : b.ecart) : 0;
    e.points = coute_(CAUSES_ECART, e.cause) ? e.tarif : 0;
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

/* ===================== Contrôle du samedi : 5 articles tirés par l'appli ===================== */

var SAMEDI_N = 5, SAMEDI_LIMITE = '1500', SAMEDI_SEMAINES = 6;
function samediLieu_(loc) {
  var z = EMPLACEMENTS.filter(function (e) { return e.id === Number(loc); })[0];
  if (!z) return null;
  if (enUnites_(z)) return { id: z.id, nom: 'SS3 Central', ou: 'au SS3 Central', dans: 'le SS3 Central', odoo: 'SS/Stock/Stockage (SS3) CENTRAL' };
  var n = z.code === 'SS2BIS' ? 'SS2 BIS' : z.code;
  return { id: z.id, nom: n, ou: 'au ' + n, dans: 'le ' + n, odoo: n + ' · ' + z.nom, palette: true };
}
/** Tirage du jour : seulement le samedi, une fois, en RÉEL. Un article par emplacement d'abord (le SS3 a plus d'articles que les autres réunis), puis au hasard. */
function tirerSamedi_(tardif) {
  var now = hNow_(), jour = jour_(now);
  if (new Date(jour + 'T12:00:00Z').getUTCDay() !== 6 || !regle2027_(jour.slice(0, 7)) || ccEssai_()) return false;
  if (!tardif && Utilities.formatDate(now, TZ, 'HHmm') > SAMEDI_LIMITE) return false;   // tirage manqué : trop tard pour compter aujourd'hui
  var fait = function () { return lire_('ControlesSamedi').some(function (x) { return x.jour === jour; }); };
  if (fait()) return false;
  var recents = {}, lim = ajouteJours_(jour, -7 * SAMEDI_SEMAINES);
  lire_('ControlesSamedi').forEach(function (x) { if (x.jour >= lim) recents[x.pid] = true; });
  var q = odoo_('stock.quant', 'search_read', [[['location_id', 'in', EMPLACEMENTS.map(function (z) { return z.id; })], ['quantity', '>', 0]]], { fields: ['product_id', 'location_id'] })
    .map(function (x) { return { loc: m2o_(x.location_id), pid: m2o_(x.product_id), h: Math.random() }; }).sort(function (a, b) { return a.h - b.h; });
  var choix = [], pris = {}, prendre = function (x) { if (!x || pris[x.pid] || choix.length >= SAMEDI_N) return; pris[x.pid] = true; choix.push(x); };
  var neuf = q.filter(function (x) { return !recents[x.pid]; });
  EMPLACEMENTS.forEach(function (z) { prendre(neuf.filter(function (x) { return x.loc === z.id && !pris[x.pid]; })[0]); });
  neuf.forEach(prendre); q.forEach(prendre);
  if (!choix.length) return false;
  var arts = articlesLus_(odooLot_([demArticles_(choix.map(function (x) { return x.pid; }))])[0], choix.map(function (x) { return x.pid; })), memo = memoireZones_(ss3_().id);
  var v = verrou_();
  try {
    if (fait()) return false;
    choix.forEach(function (x) {
      var a = arts[x.pid] || {}, l = samediLieu_(x.loc);
      ajouter_('ControlesSamedi', { id: jour + ':' + x.loc + ':' + x.pid, jour: jour, loc: x.loc, lieu: l.nom, zone: x.loc === ss3_().id ? memo[x.pid] || '' : '', pid: x.pid, ref: a.ref || String(x.pid), nom: a.nom || '', annule: '' });
    });
  } finally { v.releaseLock(); }
  return true;
}
/** Articles tirés, avec leur comptage du même jour : etat = a_compter, recompter, conforme, ecart ou oublie (jour passé). */
function samedis_(filtre) {
  var auj = jour_(hNow_()), cc = lire_('ComptagesCibles').filter(function (c) { return c.mode === 'reel' && c.site !== 'lac'; });
  return lire_('ControlesSamedi').filter(function (x) { return x.annule !== 'oui' && filtre(x); }).map(function (x) {
    var l = cc.filter(function (c) { return Number(c.loc) === Number(x.loc) && Number(c.pid) === Number(x.pid) && jour_(c.date || c.date1) === x.jour; });
    var fin = l.filter(function (c) { return c.statut !== 'attente'; }).pop(), att = l.filter(function (c) { return c.statut === 'attente'; }).pop();
    return { jour: x.jour, loc: Number(x.loc), lieu: x.lieu, zone: x.zone, pid: Number(x.pid), ref: x.ref, nom: x.nom, par: fin ? fin.par : att ? att.par : '',
      etat: fin ? fin.statut : x.jour < auj ? 'oublie' : att ? 'recompter' : 'a_compter' };
  });
}
/** Pour le téléphone : les 5 articles du jour, sans aucune quantité d'Odoo. null les autres jours. */
function samediAccueil_() {
  try { tirerSamedi_(); } catch (e) { /* Odoo ne répond pas : nouvel essai au prochain accueil */ }
  var auj = jour_(hNow_()), l = samedis_(function (x) { return x.jour === auj; });
  return l.length ? { essai: ccEssai_(), points: bareme_().cible, articles: l.map(function (x) { var y = samediLieu_(x.loc); return { pid: x.pid, ref: x.ref, nom: x.nom, zone: x.zone, etat: x.etat, par: x.par, lieu: { id: y.id, nom: y.nom, dans: y.dans, palette: !!y.palette } }; }) } : null;
}
/** Emplacement ouvert au comptage pour un article tiré aujourd'hui (Comptage ciblé, ComptageCible.gs). */
function samediOuvert_(loc, pid) {
  var auj = jour_(hNow_());
  return lire_('ControlesSamedi').some(function (x) { return x.jour === auj && x.annule !== 'oui' && Number(x.loc) === Number(loc) && Number(x.pid) === Number(pid); }) ? samediLieu_(loc) : null;
}

/* ===================== Réceptions sans fiche ===================== */

/** Réceptions du mois sans fiche : manque (délai passé) ou à faire. Une fiche pas encore rattachée du même fournisseur, à 2 jours près, compte. */
function sansFiche_(odoo) {
  var fiches = lire_('Receptions').filter(function (r) { return r.fin; }), auj = jour_(hNow_()), prise = {}, r = { manque: [], afaire: [] };
  var liee = {}; fiches.forEach(function (f) { if (f.reception_id) liee[String(f.reception_id)] = f; });
  odoo.rec.slice().sort(function (a, b) { return a.d < b.d ? -1 : 1; }).forEach(function (p) {
    var limite = lendemain_(jour_(p.d)), f = liee[String(p.id)];
    if (!f) {
      f = fiches.filter(function (x) { return !x.reception_id && !prise[x.id] && (Number(x.fournisseur_id) === p.fid || norm_(x.fournisseur) === norm_(p.f)) && Math.abs(joursCal_(x.fin, p.d)) <= 2; })[0];
      if (f) prise[f.id] = true;
    }
    if (f && jour_(f.fin) <= limite) return;
    if (limite < auj) r.manque.push(p); else if (!f) r.afaire.push(p);
  });
  return r;
}

/* ===================== Les 4 scores ===================== */

function borne_(v) { return Math.max(0, Math.min(100, Math.round(v))); }
/** ligne du détail : a = quoi, b = règle, p = points, c = perte | bon | moyen | neutre, d = lesquels */
function ligneScore_(a, b, p, c, d) { return { a: a, b: b, p: p, c: c, d: d || '' }; }

function scores2027_(mois) {
  var B = bareme_(), odoo = odooScores_(mois), auj = jour_(hNow_()), res = { mois: mois, libelle: moisFr_(mois), regle: '2027', bareme: B, calcule_le: hNow_().toISOString(), odoo: !!odoo, metiers: [] };
  var perte = function (n) { return n ? 'perte' : 'neutre'; };

  // Inventaire
  var ci = compteurInventaire_(mois), libres = ci.zones.filter(function (z) { return !z.fait; }).map(function (z) { return z.code + ' ' + z.zone; });
  var ec = ecarts_(odoo), duMois = ec.filter(function (e) { return e.mois === mois && e.points; }), normaux = duMois.filter(function (e) { return !e.surprise; }), surprises = duMois.filter(function (e) { return e.surprise; });
  var attente = ec.filter(function (e) { return e.moisEcart === mois && !e.cause; }).length;
  var sam = samedis_(function (x) { return x.jour.slice(0, 7) === mois; }), oublies = sam.filter(function (x) { return x.etat === 'oublie'; }), comptes = sam.filter(function (x) { return x.etat === 'conforme' || x.etat === 'ecart'; });
  var pz = B.zone * libres.length, pe = B.ecart * normaux.length, ps = B.surprise * surprises.length, pc = B.cible * oublies.length, refs = function (l) { return trois_(l.map(function (x) { return x.ref; })); };
  res.metiers.push({ k: 'inventaire', nom: 'Inventaire', score: borne_(100 - pz - pe - ps - pc),
    res: (libres.length ? libres.length + ' zone' + s_(libres.length) + ' à compter' : 'Toutes les zones comptées') + (duMois.length ? ', ' + duMois.length + ' écart' + s_(duMois.length) : ''),
    lignes: [ligneScore_('Zones non comptées : ' + libres.length, 'Chaque zone : ' + moins_(B.zone), moins_(pz), perte(pz), trois_(libres)),
      ligneScore_('Écarts dus au dépôt : ' + normaux.length, 'Chaque écart : ' + moins_(B.ecart), moins_(pe), perte(pe), refs(normaux)),
      ligneScore_('Écarts trouvés après un inventaire conforme : ' + surprises.length, 'Chaque écart : ' + moins_(B.surprise), moins_(ps), perte(ps), refs(surprises)),
      ligneScore_('Contrôles du samedi : ' + comptes.length + ' sur ' + (comptes.length + oublies.length), 'Chaque article non compté : ' + moins_(B.cible), moins_(pc), perte(pc), refs(oublies))]
      .concat(attente ? [ligneScore_('Écarts en attente de la direction : ' + attente, 'Aucun point perdu pour le moment', '0', 'neutre')] : []),
    conseils: conseils2027_([[pz, 'Comptez avec l\'appli les zones qui restent : ' + trois_(libres) + '. Jusqu\'à ' + Math.min(100, pz) + ' points à gagner.'], [pe + ps, 'Recomptez avant de terminer une zone, et saisissez chaque sortie de marchandise.'],
      [pc, 'Comptez les 5 articles du samedi le jour même.']]) });

  // Pointage BL
  var ctl = derniersControles_(), debut = debutPointage_(ctl), T = 100 / 3, poi = { k: 'pointage', nom: 'Pointage BL', score: null, res: 'Odoo ne répond pas', lignes: [], conseils: [] }, cli = erreursClient_(odoo, mois);
  var faits = Object.keys(ctl).map(function (k) { return ctl[k]; }).filter(function (c) { return moisDe_(c.fin) === mois; }), tot = 0, scan = 0;
  faits.forEach(function (c) { lacJson_(c.lignes, []).forEach(function (l) { var u = Number(l.pointeU || 0); tot += u; scan += Math.max(0, u - Math.min(Number(l.manU || 0), u)); }); });
  poi.conformes = { n: faits.filter(function (c) { return c.statut === 'conforme'; }).length, t: faits.length };
  if (odoo) {
    // Un BL validé aujourd'hui peut encore être pointé : il compte à partir de demain.
    var oubli = odoo.bl.filter(function (b) { var j = jour_(b.d); return j < auj && debut && j >= debut && !ctl[b.id]; }), err = (cli || []).filter(function (e) { return e.compte; });
    var t1 = Math.max(0, T - B.bl * oubli.length), t2 = Math.max(0, T - B.client * err.length), part = tot ? scan / tot : null, t3 = part === null ? T : T * part;
    var tiers = function (v) { return Math.round(v) + ' / 33'; }, ton = function (v) { return v >= T * 0.85 ? 'bon' : v >= T * 0.5 ? 'moyen' : 'perte'; }, pct = part === null ? '–' : nb_(Math.round(part * 1000) / 10) + ' %';
    if (odoo.bl.length || faits.length) poi.score = borne_(t1 + t2 + t3);
    poi.res = poi.score === null ? 'Aucun BL pour le moment' : (oubli.length ? oubli.length + ' BL oublié' + s_(oubli.length) : 'Aucun BL oublié') + ', ' + pct + ' scanné';
    poi.lignes = [ligneScore_('BL clients oubliés : ' + oubli.length, 'Un tiers du score, ' + moins_(B.bl) + ' par BL oublié', tiers(t1), ton(t1), trois_(oubli.map(function (b) { return b.bl; }))),
      ligneScore_('Erreurs chez le client : ' + (cli ? err.length : '–'), 'Un tiers du score, ' + moins_(B.client) + ' par erreur du dépôt', tiers(t2), ton(t2), trois_(err.map(function (e) { return e.bl || 'ticket ' + e.ref; }))),
      ligneScore_('Quantités scannées : ' + pct, 'Un tiers du score. Un scan puis le nombre tapé compte comme scanné', tiers(t3), ton(t3))];
    poi.conseils = conseils2027_([[T - t1, 'Pointez chaque BL avant le départ du camion.'], [T - t2, 'Vérifiez l\'article et la quantité avant de charger.'], [T - t3, 'Scannez un carton de chaque article avant de taper le nombre.']]);
    poi.oublis = oubli.slice(0, 40);
  }
  res.metiers.unshift(poi);

  // Réception
  var rec = { k: 'reception', nom: 'Réception', score: null, res: 'Odoo ne répond pas', lignes: [], conseils: [] };
  if (odoo) {
    var sf = sansFiche_(odoo), n = sf.manque.length, pf = B.fiche * n, sig = lire_('Receptions').filter(function (r) { return r.fin && moisDe_(r.fin) === mois && (r.signalement || Number(r.nc) > 0); }).length;
    if (odoo.rec.length) rec.score = borne_(100 - pf);
    rec.res = !odoo.rec.length ? 'Aucune réception pour le moment' : n ? n + ' réception' + s_(n) + ' sans fiche' : 'Toutes les fiches sont faites';
    rec.lignes = [ligneScore_('Réceptions sans fiche le lendemain : ' + n, 'Chaque réception : ' + moins_(B.fiche), moins_(pf), perte(pf), trois_(sf.manque.map(function (p) { return p.f; }))),
      ligneScore_('Fiches avec un défaut signalé : ' + sig, 'Aucun point perdu', '0', 'bon')];
    rec.conseils = conseils2027_([[pf, 'Faites la fiche le jour de la livraison, au plus tard le lendemain.']]).concat(['Signalez les défauts du fournisseur : cela ne coûte aucun point.']);
    rec.manque = sf.manque.slice(0, 40).map(function (p) { return { n: p.n, f: p.f, d: p.d }; }); res.afaire = sf.afaire.slice(0, 20).map(function (p) { return { f: p.f, d: p.d }; });
  }
  res.metiers.splice(1, 0, rec);

  // HACCP : barème inchangé
  var h = scoreMois_(mois), b = h.blocs, plus = function (x) { return x ? '+' + nb_(x) : '0'; }, lh = [ligneScore_('Photos : ' + b.photosValidees + ' sur ' + b.pointsIso, 'La base du score', plus(Math.round(b.socle)), 'bon')];
  if (b.anoEquipe) lh.push(ligneScore_('Anomalies trouvées et corrigées : ' + b.anoEquipe, '+5 chacune', plus(5 * b.anoEquipe), 'bon'));
  if (b.anoQualite) lh.push(ligneScore_('Anomalies du contrôle corrigées à temps : ' + b.anoQualite, '+2 chacune', plus(2 * b.anoQualite), 'bon'));
  if (b.economies) lh.push(ligneScore_('Économies : ' + b.economies, '+5 chacune', plus(5 * b.economies), 'bon'));
  if (b.retards) lh.push(ligneScore_('Anomalies non corrigées après 7 jours : ' + b.retards, '−5 chacune', moins_(5 * b.retards), 'perte'));
  if (b.malusPts || h.malusTotal) lh.push(ligneScore_('Malus', '', h.malusTotal ? 'score à 0' : moins_(b.malusPts), 'perte'));
  res.metiers.push({ k: 'haccp', nom: 'HACCP', score: h.score, res: b.photosValidees + ' photos sur ' + b.pointsIso, lignes: lh, conseils: conseilsHaccp_(h), blocs: b });
  res.metiers.forEach(function (m) { m.criteres = []; });

  res.kpi = kpi2027_(mois, ec, cli, comptes);
  return res;
}
/** Les conseils des pertes, de la plus grosse à la plus petite. */
function conseils2027_(l) {
  var r = l.filter(function (x) { return x[0] > 0.5; }).sort(function (a, b) { return b[0] - a[0]; }).map(function (x) { return x[1]; });
  return r.length ? r : ['Très bon mois : continuez comme ça.'];
}

/** Les 4 indicateurs « Nos progrès ». v = texte montré, ou null s'il n'y a encore rien à mesurer. */
function kpi2027_(mois, ec, cli, comptes) {
  var tot = 0, juste = 0;
  lire_('Inventaires').filter(function (i) { return i.statut === 'termine' && i.fin && !essaiSs3_(i) && moisDe_(i.fin) === mois; }).forEach(function (i) {
    var r = lacJson_(i.recap, {}), faux = {}, n = Number(r.conformes || 0);
    ['ecarts', 'manquants', 'hors'].forEach(function (k) { n += r.nb ? r.nb[k] : (r[k] || []).length; (r[k] || []).forEach(function (x) { faux[x.pid] = true; }); });
    Object.keys(lacJson_(i.comptes2, {})).forEach(function (p) { faux[p] = true; });
    tot += n; juste += Math.max(0, n - Object.keys(faux).length);
  });
  ciblesDepot_().filter(function (c) { return moisDe_(c.date) === mois; }).forEach(function (c) { tot++; if (c.statut === 'conforme' && !c.date1) juste++; });
  // Un écart de moins de 3 jours, pas encore réglé, n'est ni bon ni mauvais.
  var ok = 0, ev = 0;
  ec.filter(function (e) { return e.moisEcart === mois; }).forEach(function (e) {
    if (e.regle && joursCal_(e.date, e.regle) <= ECART_JOURS) { ok++; ev++; } else if (e.regle || joursCal_(e.date, hNow_()) > ECART_JOURS) ev++;
  });
  var bons = comptes.filter(function (x) { return x.etat === 'conforme'; }).length;
  return [{ k: 'premier', nom: 'Premier comptage juste', aide: 'Articles justes dès le premier comptage du mois', v: tot ? nb_(pc_(juste, tot)) + ' %' : null, n: juste, t: tot },
    { k: 'regles', nom: 'Écarts réglés en 3 jours', aide: 'Cause choisie et stock corrigé dans Odoo', v: ev ? ok + ' sur ' + ev : null, n: ok, t: ev },
    { k: 'clients', nom: 'Erreurs chez le client', aide: 'Tickets Assistance confirmés comme erreur du dépôt', v: cli ? String(cli.filter(function (e) { return e.compte; }).length) : null, n: cli ? cli.filter(function (e) { return e.compte; }).length : 0, t: cli ? cli.length : 0 },
    { k: 'samedi', nom: 'Contrôles du samedi conformes', aide: 'Articles égaux au stock d\'Odoo', v: comptes.length ? bons + ' sur ' + comptes.length : null, n: bons, t: comptes.length }];
}

/* ===================== Administration ===================== */

/** Écarts à montrer pour un mois : les siens, ceux qui y comptent, et tous ceux qui attendent encore leur cause. */
function ecartsAdmin_(mois, odoo) {
  var fin = finDuMois_(mois);
  return ecarts_(odoo).filter(function (e) { return e.moisEcart === mois || e.mois === mois || (!e.cause && jour_(e.date) <= fin); }).reverse()
    .sort(function (a, b) { return (a.cause ? 1 : 0) - (b.cause ? 1 : 0); }).map(function (e) {
      return { cle: e.cle, ref: e.ref, nom: e.nom, lieu: e.lieu, date: e.date, texte: e.texte, bouge: !!e.bouge, cible: e.type === 'cible', surprise: !!e.surprise, cause: e.cause, note: e.note, points: e.points, tarif: e.tarif,
        ailleurs: e.points && e.mois !== mois ? moisFr_(e.mois) : '', regle: e.regle, corrige: e.corrige };
    });
}
/** Ce que l'admin reçoit en plus à partir de l'écran des nouvelles règles. */
function admin2027_(mois) {
  var odoo = odooScores_(mois), jours = {};
  samedis_(function (x) { return x.jour.slice(0, 7) === mois; }).forEach(function (x) { (jours[x.jour] = jours[x.jour] || []).push({ ref: x.ref, nom: x.nom, lieu: x.lieu + (x.zone ? ', zone ' + x.zone : ''), etat: x.etat, par: x.par }); });
  return { regle: regle2027_(mois), bareme: bareme_(), causes: CAUSES_ECART.map(function (c) { return [c[0], c[1]]; }), causesClient: CAUSES_CLIENT.map(function (c) { return [c[0], c[1]]; }),
    ecarts: ecartsAdmin_(mois, odoo), clients: regle2027_(mois) ? erreursClient_(odoo, mois) : [], samedis: Object.keys(jours).sort().reverse().map(function (j) { return { jour: j, articles: jours[j] }; }), odoo: !!odoo };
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
/** Samedi férié ou dépôt fermé : le contrôle du jour est annulé, sans perte. */
function adminSamediAnnuler(cle, jour, mois) {
  admin_(cle);
  var l = lire_('ControlesSamedi').filter(function (x) { return x.jour === jour; });
  if (!l.length) throw new Error('Aucun contrôle ce jour-là');
  l.forEach(function (x) { majLigne_('ControlesSamedi', 'id', x.id, { annule: 'oui' }); });
  return adminEquipe(cle, mois);
}

/* ===================== Journal du mois (FOR-LOG-03) ===================== */

function tableLignes_(tab, m) { return tab(['Règle', 'Calcul', 'Points'], m.lignes.map(function (l) { return [esc_(l.a) + (l.d ? '<br><small>' + esc_(l.d) + '</small>' : ''), esc_(l.b), '<b>' + esc_(l.p) + '</b>']; })); }
/** Écarts, causes et contrôles du samedi du mois. Sans prime. */
function journal2027_(tab, mois) {
  var nom = {}; CAUSES_ECART.forEach(function (c) { nom[c[0]] = c[1]; });
  var l = ecarts_(null).filter(function (e) { return e.moisEcart === mois || (e.mois === mois && e.points); }), etats = { conforme: 'Conforme', ecart: '<b style="color:#c0392b">Écart</b>', oublie: '<b style="color:#c0392b">Non compté</b>', recompter: 'Deuxième comptage à faire', a_compter: 'À compter' };
  return '<h3>Écarts confirmés et causes</h3>' + tab(['Article', 'Où et quand', 'Constat', 'Cause', 'Points'], l.map(function (e) { return [esc_(e.ref), esc_(e.lieu) + ', ' + dateIso_(e.date), e.surprise ? 'Écart après un inventaire conforme' : e.type === 'introuvable' ? 'Article introuvable' : 'Écart confirmé', e.cause ? esc_(nom[e.cause] + (e.note ? ' : ' + e.note : '')) : 'en attente', moins_(e.mois === mois ? e.points : 0)]; })) +
    '<h3>Contrôles du samedi</h3>' + tab(['Date', 'Article', 'Où', 'Compté par', 'Résultat'], samedis_(function (x) { return x.jour.slice(0, 7) === mois; }).map(function (x) { return [dateIso_(x.jour), esc_(x.ref), esc_(x.lieu + (x.zone ? ', zone ' + x.zone : '')), esc_(x.par || '–'), etats[x.etat]]; }));
}
