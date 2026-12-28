/**
 * Situation mensuelle du dépôt (FOR-LOG-17) : le 27 au soir, un mail et un PDF au dépôt et à emballages@ avec l'inventaire du mois,
 * les BL, les réceptions, le HACCP, les anomalies et les choses à faire (demande de la direction du 28/12/2026).
 *  - Seule l'application compte : un comptage fait à la main est « non compté ».
 *  - Ni prime ni score d'équipe ici : ce mail va à toute l'équipe.
 *  - Lecture seule dans Odoo. Appelé par bilanSecours (17 h 30, tous les jours) ; rattrapé par haccpQuotidien (7 h) si l'envoi a échoué.
 */
var MENSUEL_JOUR = 27;
/** Premier mois envoyé tout seul (réglage « mensuel_debut » pour en choisir un autre). */
var MENSUEL_DEBUT = '2027-01';
var MENSUEL_BUREAU = 'Fares Maazoun', MENSUEL_EQUIPE = 'Équipe dépôt';
var MENSUEL_ROUGE = '#c0392b', MENSUEL_ORANGE = '#b85c00', MENSUEL_VERT = '#1e7d4f';

/* ===================== Envoi ===================== */

/** À partir du 27, une seule fois par mois. Si Odoo ne répond pas le 27, on attend le lendemain ; ensuite le rapport part sans ses chiffres. */
function mensuelAuto_(now) {
  var mois = moisDe_(now), jour = jourDuMois_(now);
  if (jour < MENSUEL_JOUR || mois < reglage_('mensuel_debut', MENSUEL_DEBUT) || reglage_('mensuel_dernier', '') === mois) return false;
  var avant = HACCP_HORLOGE;
  HACCP_HORLOGE = now.toISOString();
  try {
    var d = chiffresMensuel_(mois, now);
    if (d.panne && jour === MENSUEL_JOUR) return false;
    mailMensuel_(d);
  } finally { HACCP_HORLOGE = avant; }
  setReglage_('mensuel_dernier', mois);
  return true;
}

function mailMensuel_(d) {
  var n = d.zones.faites, a = actionsMensuel_(d).length, s = function (x) { return x > 1 ? 's' : ''; };
  mailDepot_('Situation du dépôt, ' + d.libelle + ' : ' + n + ' zone' + s(n) + ' sur ' + d.zones.total + ' comptée' + s(n) + ', ' + a + ' chose' + s(a) + ' à faire', corpsMensuel_(d), [pdfMensuel_(d)], 'EJEM Stock');
}

/* ===================== Chiffres ===================== */

function chiffresMensuel_(mois, now) {
  var iso = now.toISOString(), ctl = derniersControles_(), d = { mois: mois, libelle: moisFr_(mois), now: iso, panne: false };
  var ci = compteurInventaire_(mois);
  d.zones = { faites: ci.faites, total: ci.total };
  d.inventaire = EMPLACEMENTS.map(function (z) { return emplacementMensuel_(z, mois, ci.zones.filter(function (x) { return x.code === z.code; })); });
  d.cibles = ciblesMensuel_(mois);
  d.haccp = haccpMensuel_(mois);
  d.prestataires = Object.keys(HACCP_PRESTA).map(etatPassages_);

  var depuis = utcOdoo_(new Date(mois + '-01T00:00:00Z').getTime() - 86400000), fin = ['date_done', '<', utcOdoo_(iso)], lus;
  try {
    lus = odooLot_([
      ['stock.picking', 'search_read', [domaineBL_().concat([['state', '=', 'done'], ['date_done', '>=', depuis], fin])], { fields: ['name', 'partner_id', 'date_done'], order: 'date_done asc' }],
      ['stock.picking', 'search_read', [[['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['state', '=', 'done'], ['date_done', '>=', depuis], fin]], { fields: ['name', 'partner_id', 'date_done', 'origin', 'return_id'], order: 'date_done asc' }],
      ['stock.quant', 'search_read', [[['location_id', 'in', EMPLACEMENTS.map(function (z) { return z.id; })], ['inventory_quantity_set', '=', true]]], { fields: ['product_id', 'location_id', 'inventory_quantity', 'quantity'] }],
      ['quality.alert', 'search_read', [[['create_date', '<', utcOdoo_(iso)], ['stage_id.done', '=', false]]], { fields: ['name', 'stage_id', 'create_date'], order: 'create_date asc' }]
    ]);
  } catch (e) { lus = null; }
  var lu = function (i) { try { return lu_(lus[i]); } catch (e) { d.panne = true; return null; } };
  var duMois = function (l) { return l && l.filter(function (p) { return moisDe_(isoOdoo_(p.date_done)) === mois; }).sort(function (a, b) { return a.date_done < b.date_done ? -1 : 1; }); };
  var bl = duMois(lu(0)), rec = duMois(lu(1)), quants = lu(2), alertes = lu(3);
  d.bl = blMensuel_(mois, now, ctl, bl, rec);
  d.receptions = receptionsMensuel_(mois, rec);
  d.nonAppliques = (quants || []).map(function (q) {
    var nom = String(q.product_id[1]), ref = nom.match(/^\[([^\]]+)\]/);
    return { pid: q.product_id[0], loc: q.location_id[0], ref: ref ? ref[1] : nom.slice(0, 40), compte: Number(q.inventory_quantity), odoo: Number(q.quantity) };
  });
  d.alertes = (alertes || []).map(function (a) { return { nom: a.name, etape: Array.isArray(a.stage_id) ? a.stage_id[1] : '' }; });
  return d;
}

/** Un emplacement : zones restantes, qui a compté, résultat du dernier inventaire envoyé (jamais un inventaire annulé ou en essai). */
function emplacementMensuel_(z, mois, zones) {
  var reste = zones.filter(function (x) { return !x.fait; }).map(function (x) { return x.zone; });
  var invs = lire_('Inventaires').filter(function (i) { return i.emplacement === z.code && i.statut !== 'annule' && !essaiSs3_(i); });
  var finis = invs.filter(function (i) { return i.statut === 'termine' && i.fin && moisDe_(i.fin) === mois; }).sort(function (a, b) { return a.fin < b.fin ? 1 : -1; }), vus = {}, garde = [];
  // Du plus récent au plus ancien : chaque zone une seule fois, et rien avant le dernier inventaire total.
  var causes = decisions_();   // cause déjà choisie dans l'admin (Scores.gs) : plus rien à expliquer
  finis.some(function (i) {
    if ((i.type || 'total') !== 'zone') { garde.push(i); return true; }
    if (!vus[i.zones]) { vus[i.zones] = true; garde.push(i); }
    return false;
  });
  var ids = {}, par = {}, justes = recomptesJustes_(z.id);
  (garde.length ? garde : invs).forEach(function (i) { ids[i.id] = true; });
  lire_('Parts').filter(function (p) { return ids[p.inventaire_id] && p.statut === 'terminee' && p.fin && moisDe_(p.fin) === mois; })
    .forEach(function (p) { (par[p.zone] = par[p.zone] || []).push(String(p.nom).split(' → ').join(' et ')); });
  var r = { code: z.code, lib: libelleEmp_(z.code), zones: zones.map(function (x) { return x.zone; }), reste: reste, unite: z.unite, palettes: 0, attendu: 0, ecarts: [], manquants: [], nbEcarts: 0, nbManquants: 0, expliques: 0, retrouves: 0, justes: 0,
    date: zones.map(function (x) { return x.date; }).sort().pop() || '',
    par: zones.filter(function (x) { return par[x.zone]; }).map(function (x) { return par[x.zone].filter(function (n, i, l) { return l.indexOf(n) === i; }).join(' et ') + (zones.length > 1 ? ' (' + x.zone + ')' : ''); }).join(', ') };
  garde.forEach(function (i) {
    var c = lacJson_(i.recap, {}), nb = c.nb || {}, n = function (k) { return nb[k] === undefined ? (c[k] || []).length : Number(nb[k]); };
    r.palettes += Number(i.palettes || 0); r.attendu += Number(i.attendu || 0);
    var marque = function (x) { x.explique = !!(causes[i.id + ':' + x.pid] || {}).cause; x.juste = (justes[x.pid] || '') > i.fin; return x; };
    var e = (c.ecarts || []).concat(c.hors || []).map(marque), m = (c.manquants || []).map(marque);
    r.ecarts = r.ecarts.concat(e); r.manquants = r.manquants.concat(m);
    // Recompté juste depuis : un introuvable est retrouvé ; un écart n'attend plus que sa cause.
    r.expliques += e.filter(function (x) { return x.explique; }).length; r.retrouves += m.filter(function (x) { return x.explique || x.juste; }).length;
    r.justes += e.filter(function (x) { return x.juste && !x.explique; }).length;
    r.nbEcarts += n('ecarts') + n('hors'); r.nbManquants += n('manquants');
  });
  r.etat = reste.length === zones.length ? 'non' : reste.length ? 'partiel' : garde.length ? 'compte' : 'a_terminer';
  r.fini = garde.length > 0;
  return r;
}
/** Articles d'un emplacement dont le dernier comptage ciblé est juste : {pid: date}. Le score les a déjà rendus. */
function recomptesJustes_(loc) {
  var der = {}, r = {};
  ciblesDepot_().forEach(function (c) { if (Number(c.loc) === Number(loc) && (!der[c.pid] || der[c.pid].date <= c.date)) der[c.pid] = c; });
  Object.keys(der).forEach(function (p) { if (der[p].statut === 'conforme') r[p] = der[p].date; });
  return r;
}
function libelleEmp_(code) { return code === 'SS2BIS' ? 'SS2 BIS' : code; }

/** Comptages ciblés du dépôt, le dernier de chaque article : un écart recompté conforme est réglé. */
function ciblesMensuel_(mois) {
  var der = {};
  lire_('ComptagesCibles').filter(function (x) { return x.site === 'depot' && x.mode === 'reel' && moisDe_(x.date1 || x.date) === mois; }).forEach(function (x) {
    var k = x.loc + '|' + x.pid, d = x.date || x.date1;
    if (!der[k] || (der[k].date || der[k].date1) <= d) der[k] = x;
  });
  var l = Object.keys(der).map(function (k) { return der[k]; }), de = function (s) { return l.filter(function (x) { return x.statut === s; }); };
  var causes = decisions_();
  return { articles: l.length, conformes: de('conforme').length, ecarts: de('ecart').map(function (x) { return Object.assign({}, x, { explique: !!(causes['CC:' + x.id] || {}).cause }); }), attente: de('attente') };
}

function haccpMensuel_(mois) {
  var pts = campagne_(mois).points.filter(function (p) { return p.iso; }), prises = pts.filter(function (p) { return p.statut === 'a' || p.statut === 'v'; });
  var toutes = lire_('HaccpAnomalies').filter(function (a) { return a.genre !== 'tache'; }), du = toutes.filter(function (a) { return moisDe_(a.date) === mois; });
  var ouverts = lire_('HaccpAnomalies').filter(function (a) { return a.statut === 'open'; }).map(anoTel_), anos = ouverts.filter(function (a) { return a.genre !== 'tache'; });
  return { photos: prises.length, total: pts.length, manque: pts.filter(function (p) { return prises.indexOf(p) < 0; }).map(function (p) { return p.groupe + ' – ' + p.libelle; }),
    signalees: du.length, corrigees: du.filter(function (a) { return a.corrige_le; }).length, ouvertes: anos, retard: anos.filter(function (a) { return a.retard; }).length,
    taches: ouverts.filter(function (a) { return a.genre === 'tache'; }) };
}

function taux_(n, t) { return t ? Math.round(n / t * 1000) / 10 : null; }

/** BL du mois depuis le premier jour de pointage. Mêmes règles que le score (Scores.gs) : un BL du jour peut encore être pointé, un BL revenu dans les 2 jours est annulé. */
function blMensuel_(mois, now, ctl, bl, rec) {
  var debut = debutPointage_(ctl), cib = cibles_(), pointeU = 0, scanU = 0;
  var r = { cible: cibleA_(cib.k1, now.toISOString()), cibleScan: cibleA_(cib.k3, now.toISOString()), depuis: debut > mois + '-01' ? debut : mois + '-01' };
  var c = Object.keys(ctl).map(function (k) { return ctl[k]; }).filter(function (x) { return x.fin && moisDe_(x.fin) === mois; });
  c.forEach(function (x) { lacJson_(x.lignes, []).forEach(function (l) { var u = Number(l.pointeU || 0); pointeU += u; scanU += u - Math.min(u, Number(l.manU || 0)); }); });
  r.controles = c.length; r.scan = taux_(scanU, pointeU);
  r.nonConformes = c.filter(function (x) { return x.statut !== 'conforme'; }).map(function (x) { return x.bl; });
  r.bloques = blBloques_(derniersControles_(true), now).map(function (x) { return x.bl; });
  if (!bl || !rec) return r;
  var rendus = {}, auj = jourBilan_(now); rec.forEach(function (p) { if (m2o_(p.return_id)) rendus[m2o_(p.return_id)] = isoOdoo_(p.date_done); });
  var annule = function (p) { return !!rendus[p.id] && joursCal_(isoOdoo_(p.date_done), rendus[p.id]) <= 2; };
  bl = bl.filter(function (p) { var j = jourBilan_(isoOdoo_(p.date_done)); return debut && j >= debut && (j < auj || ctl[p.id]); });
  var sans = bl.filter(function (p) { return !ctl[p.id]; }), client = function (p) { return Array.isArray(p.partner_id) ? p.partner_id[1] : ''; }, noms = function (f) { return sans.filter(f).map(function (p) { return p.name; }); };
  r.valides = bl.length; r.pointes = bl.length - sans.length; r.taux = taux_(r.pointes, r.valides);
  r.retours = noms(function (p) { return annule(p); });
  r.internes = noms(function (p) { return !annule(p) && blInterne_(client(p)); });
  r.clients = noms(function (p) { return !annule(p) && !blInterne_(client(p)); });
  return r;
}

/** Réceptions fournisseurs du mois (hors retours) depuis la première fiche. */
function receptionsMensuel_(mois, rec) {
  var fiches = lire_('Receptions').filter(function (f) { return f.fin; }), debut = fiches.map(function (f) { return f.fin; }).sort()[0];
  debut = debut ? jourBilan_(debut) : '';
  var du = fiches.filter(function (f) { return moisDe_(f.fin) === mois; }), notes = du.filter(function (f) { return f.score !== '' && f.score !== undefined && f.score !== null; }).map(function (f) { return Number(f.score); });
  var r = { depuis: debut > mois + '-01' ? debut : mois + '-01', fiches: notes.length, ok70: notes.filter(function (n) { return n >= SEUIL_RECEPTION_CONFORME; }).length,
    score: notes.length ? Math.round(notes.reduce(function (a, b) { return a + b; }, 0) / notes.length * 10) / 10 : null };
  if (!rec) return r;
  rec = rec.filter(function (p) { return !m2o_(p.return_id) && debut && jourBilan_(isoOdoo_(p.date_done)) >= debut && !/^retour/i.test(String(p.origin || '')) && !blInterne_(Array.isArray(p.partner_id) ? p.partner_id[1] : ''); });
  var parRec = {};
  fiches.forEach(function (f) { if (f.reception_id) parRec[f.reception_id] = (parRec[f.reception_id] || 0) + 1; });
  // La règle « avec ou sans fiche » est celle du score (sansFiche_, Scores.gs) : le mail et le score donnent la même liste.
  var x = sansFiche_({ rec: rec.map(function (p) { return { id: p.id, n: p.name, f: Array.isArray(p.partner_id) ? String(p.partner_id[1]) : '', fid: m2o_(p.partner_id), d: isoOdoo_(p.date_done) }; }) });
  r.sans = x.manque.concat(x.afaire).sort(function (a, b) { return a.d < b.d ? -1 : 1; }).map(function (p) { return { nom: p.ns.join(', '), fournisseur: p.f, date: p.d, tard: !!parRec[p.id] }; });
  r.total = x.livraisons.length; r.avec = r.total - r.sans.length; r.taux = taux_(r.avec, r.total);
  r.doubles = rec.filter(function (p) { return parRec[p.id] > 1; }).map(function (p) { return { nom: p.name, n: parRec[p.id] }; });
  return r;
}

/* ===================== Anomalies et choses à faire ===================== */

function nbM_(x) { return nb_(x).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0'); }
/** « 3 zones », « 1 zone » : le s suit chaque mot marqué d'un *. */
function plur_(n, t) { return n + ' ' + t.replace(/\*/g, n > 1 ? 's' : ''); }
/** Les premiers, puis « et N autres ». total : le vrai nombre quand la liste a été coupée. */
function liste_(l, max, total) { var n = Math.max(total || 0, l.length), v = l.slice(0, max); return v.join(', ') + (n > v.length ? (v.length ? ' et ' : '') + plur_(n - v.length, 'autre*') : ''); }
function ecartsTexte_(l, max, total) { return liste_(l.map(function (e) { return e.ref + ' : compté ' + nbM_(e.compteU) + ', Odoo ' + nbM_(e.odooU); }), max, total); }

/** Comptages remplis dans Odoo et pas appliqués, avec écart, qui ne sont pas déjà cités avec leur inventaire ou leur comptage ciblé. */
function aRecompterMensuel_(d) {
  var cites = {};
  d.inventaire.forEach(function (e) { var z = EMPLACEMENTS.filter(function (x) { return x.code === e.code; })[0]; e.ecarts.forEach(function (x) { cites[z.id + '|' + x.pid] = true; }); });
  d.cibles.ecarts.forEach(function (x) { cites[x.loc + '|' + x.pid] = true; });
  return d.nonAppliques.filter(function (x) { return x.compte !== x.odoo && !cites[x.loc + '|' + x.pid]; });
}

/** « Recompté juste depuis : … », ou rien. */
function justesMensuel_(l) { var j = l.filter(function (x) { return x.juste; }).map(function (x) { return x.ref; }); return j.length ? ' ' + plur_(j.length, 'recompté* juste*').replace(/^1 r/, 'R').replace(/^(\d+) r/, 'Déjà $1 r') + ' depuis : ' + liste_(j, 5) + '.' : ''; }

/** [{domaine, grave, titre, detail}], l'inventaire en premier. */
function anomaliesMensuel_(d) {
  var l = [], a = function (domaine, grave, titre, detail) { l.push({ domaine: domaine, grave: grave, titre: titre, detail: detail }); };
  d.inventaire.forEach(function (e) {
    if (e.reste.length) a('Inventaire', true, e.lib + ' : ' + plur_(e.reste.length, 'zone* non comptée* dans l’appli'), 'Zone' + (e.reste.length > 1 ? 's ' : ' ') + e.reste.join(', ') + '. Seul un comptage dans l’appli compte.');
    if (e.etat === 'a_terminer') a('Inventaire', true, e.lib + ' : inventaire pas terminé', 'Toutes les zones sont comptées, mais l’inventaire n’a pas été envoyé.');
    if (e.nbEcarts) a('Stock', false, e.lib + ' : ' + plur_(e.nbEcarts, 'écart*') + ' au 2e comptage', ecartsTexte_(e.ecarts, 5, e.nbEcarts) + '.' + justesMensuel_(e.ecarts));
    if (e.nbManquants) a('Stock', false, e.lib + ' : ' + plur_(e.nbManquants, 'article* introuvable*'), liste_(e.manquants.map(function (x) { return x.ref + ' (Odoo ' + nbM_(x.odooU) + ')'; }), 5, e.nbManquants) + '.' + justesMensuel_(e.manquants));
  });
  d.cibles.ecarts.forEach(function (x) { a('Stock', true, x.ref + ' : écart au comptage ciblé', 'Le ' + dateCourte_(x.date) + ', compté ' + nbM_(x.q) + ', Odoo ' + nbM_(x.odoo_q) + '.'); });
  var rec = aRecompterMensuel_(d);
  if (rec.length) a('Stock', true, plur_(rec.length, 'comptage*') + ' avec écart pas appliqué' + (rec.length > 1 ? 's' : '') + ' dans Odoo', ecartsTexte_(rec.map(function (x) { return { ref: x.ref, compteU: x.compte, odooU: x.odoo }; }), 6) + '. Le stock a pu bouger depuis le comptage.');
  var b = d.bl;
  if (b.clients && b.clients.length) a('BL', true, plur_(b.clients.length, 'BL client* sorti*') + ' sans pointage', liste_(b.clients, 12) + '.');
  if (b.nonConformes.length) a('BL', true, plur_(b.nonConformes.length, 'BL non conforme*') + ' au contrôle', liste_(b.nonConformes, 12) + '.');
  if (b.bloques.length) a('BL', false, plur_(b.bloques.length, 'chargement* bloqué*') + ' pour manque', liste_(b.bloques, 12) + '.');
  if (b.scan !== null && b.cibleScan !== null && b.scan < b.cibleScan) a('BL', false, 'Cartons peu scannés', nb_(b.scan) + ' % des unités scannées, le reste tapé à la main. Cible : ' + nb_(b.cibleScan) + ' %.');
  var r = d.receptions;
  if (r.sans && r.sans.length) a('Réception', false, plur_(r.sans.length, 'réception*') + ' fournisseurs sans fiche à temps', liste_(r.sans.map(function (x) { return x.fournisseur + ' (' + x.nom + ')'; }), 10) + '.');
  if (r.doubles && r.doubles.length) a('Réception', false, 'Plusieurs fiches sur la même réception', liste_(r.doubles.map(function (x) { return x.nom + ' (' + x.n + ' fiches)'; }), 8) + '. Rattachement à vérifier.');
  var h = d.haccp;
  if (h.manque.length) a('HACCP', true, plur_(h.manque.length, 'photo* de propreté manquante*'), liste_(h.manque, 8) + '.');
  if (h.ouvertes.length) a('HACCP', h.retard > 0, plur_(h.ouvertes.length, 'anomalie* ouverte*') + (h.retard ? ', dont ' + h.retard + ' en retard' : ''), liste_(h.ouvertes.map(function (x) { return x.zone + ' : ' + x.note; }), 5) + '.');
  d.prestataires.filter(function (p) { return p.retard; }).forEach(function (p) { a('HACCP', true, p.court + ' : passage en retard', p.echeance ? 'Attendu le ' + dateIso_(p.echeance) + '.' : 'Aucun passage enregistré dans l’appli.'); });
  if (d.alertes.length) a('Qualité', false, plur_(d.alertes.length, 'alerte* ouverte*') + ' dans Odoo', liste_(d.alertes.map(function (x) { return x.nom + ' (' + x.etape + ')'; }), 8) + '.');
  var inv = function (x) { return x.domaine === 'Inventaire'; };
  return l.filter(inv).concat(l.filter(function (x) { return !inv(x); }));
}

/** [{action, qui, pour}], de la plus urgente à la règle de tous les jours. */
function actionsMensuel_(d) {
  var l = [], now = new Date(d.now), dimanche = function (x) { return Utilities.formatDate(x, TZ, 'u') === '7'; };
  var dans = function (j) { var x = new Date(now.getTime() + j * 86400000); return dimanche(x) ? new Date(x.getTime() + 86400000) : x; };
  var finMois = new Date(finDuMois_(d.mois) + 'T12:00:00Z'); if (dimanche(finMois)) finMois = new Date(finMois.getTime() - 86400000);
  // Le mois finit dans moins de 2 jours : compter devient l'inventaire du mois suivant.
  var compter = joursCal_(now, finMois) >= 2 ? finMois : new Date(new Date(finDuMois_(d.mois) + 'T12:00:00Z').getTime() + MENSUEL_JOUR * 86400000);
  var a = function (quand, qui, action) { l.push({ ordre: quand === 'Chaque jour' ? '9' : quand === 'En retard' ? '0' : jourBilan_(quand), action: action, qui: qui, pour: typeof quand === 'string' ? quand : dateCourte_(quand).slice(0, 5) }); };
  var h = d.haccp, b = d.bl, r = d.receptions, sansEcart = d.nonAppliques.filter(function (x) { return x.compte === x.odoo; }), rec = aRecompterMensuel_(d);
  if (h.manque.length) a(jourDuMois_(now) > HACCP_LIMITE ? 'En retard' : new Date(d.mois + '-' + HACCP_LIMITE + 'T12:00:00Z'), MENSUEL_EQUIPE, 'Prendre les photos de propreté manquantes (' + h.manque.length + ')');
  if (h.ouvertes.length) a(h.retard ? 'En retard' : new Date(h.ouvertes.map(function (x) { return x.echeance; }).sort()[0]), MENSUEL_EQUIPE, 'Corriger et photographier les anomalies HACCP ouvertes (' + h.ouvertes.length + ')');
  if (h.taches.length) a(h.taches.some(function (x) { return x.retard; }) ? 'En retard' : new Date(h.taches.map(function (x) { return x.echeance; }).sort()[0]), MENSUEL_EQUIPE, 'Faire les choses demandées dans « À faire » (' + h.taches.length + ') : ' + liste_(h.taches.map(function (x) { return x.zone + ', ' + x.note; }), 3));
  d.prestataires.filter(function (p) { return p.retard; }).forEach(function (p) { a('En retard', CHEF_DE_SITE, 'Faire passer le prestataire ' + p.court.toLowerCase() + ' et enregistrer son passage'); });
  if (rec.length) a(dans(2), CHEF_DE_SITE, 'Recompter ' + liste_(rec.map(function (x) { return x.ref; }), 6) + ' : le chiffre compté et celui d’Odoo sont différents');
  d.cibles.ecarts.filter(function (x) { return !x.explique; }).forEach(function (x) { a(dans(2), CHEF_DE_SITE, 'Chercher la cause de l’écart sur ' + x.ref + ' (compté ' + nbM_(x.q) + ', Odoo ' + nbM_(x.odoo_q) + ')'); });
  if (d.cibles.attente.length) a(dans(2), CHEF_DE_SITE, 'Faire le 2e comptage de ' + liste_(d.cibles.attente.map(function (x) { return x.ref; }), 6));
  // Au-delà de 3 jours, la marchandise est rangée : une fiche remplie après coup ne prouve plus rien.
  var recentes = (r.sans || []).filter(function (x) { return !x.tard && joursCal_(x.date, now) <= 3; });
  if (recentes.length) a(dans(2), MENSUEL_EQUIPE, 'Remplir la fiche de réception de ' + liste_(recentes.map(function (x) { return x.fournisseur + ' (' + x.nom + ')'; }), 5));
  if (b.bloques.length) a(dans(2), MENSUEL_EQUIPE, 'Terminer les chargements bloqués : ' + liste_(b.bloques, 6));
  d.inventaire.forEach(function (e) {
    if (e.etat === 'a_terminer') a(dans(1), CHEF_DE_SITE, 'Terminer l’inventaire du ' + e.lib + ' dans l’appli');
    var ne = e.nbEcarts - e.expliques - e.justes, nm = e.nbManquants - e.retrouves, noms = function (l, f) { return l.filter(function (x) { return !x.explique && f(x); }).map(function (x) { return x.ref; }); }, refs = function (l) { return noms(l, function (x) { return !x.juste; }); };
    if (ne) a(dans(3), CHEF_DE_SITE, 'Expliquer ' + (ne > 1 ? 'les ' + ne + ' écarts' : 'l’écart') + ' du ' + e.lib + ' : ' + liste_(refs(e.ecarts), 5, ne));
    if (e.justes) a(dans(3), CHEF_DE_SITE, 'Donner la cause ' + (e.justes > 1 ? 'des ' + e.justes + ' écarts' : 'de l’écart') + ' du ' + e.lib + ', recompté' + s_(e.justes) + ' juste' + s_(e.justes) + ' : ' + liste_(noms(e.ecarts, function (x) { return x.juste; }), 5, e.justes));
    if (nm) a(dans(3), CHEF_DE_SITE, 'Retrouver ' + (nm > 1 ? 'les ' + nm + ' articles introuvables' : 'l’article introuvable') + ' du ' + e.lib + ' : ' + liste_(refs(e.manquants), 5, nm));
    if (e.reste.length) a(compter, MENSUEL_EQUIPE, 'Compter ' + (e.reste.length > 1 ? 'les ' + e.reste.length + ' zones' : 'la zone ' + e.reste[0]) + ' du ' + e.lib + ' dans l’appli, pas sur papier');
  });
  if (sansEcart.length) a(dans(3), MENSUEL_BUREAU, 'Appliquer dans Odoo ' + plur_(sansEcart.length, 'comptage*') + ' sans écart : ' + liste_(sansEcart.map(function (x) { return x.ref; }), 5));
  if (b.clients && b.clients.length) a('Chaque jour', MENSUEL_EQUIPE, 'Pointer chaque BL client avant le départ du camion');
  return l.map(function (x, i) { x.i = i; return x; }).sort(function (x, y) { return x.ordre < y.ordre ? -1 : x.ordre > y.ordre ? 1 : x.i - y.i; });
}

/* ===================== Mail et PDF ===================== */

function gras_(t, c) { return '<b style="color:' + c + '">' + esc_(t) + '</b>'; }
function couleurTaux_(v, cible) { return v === null || v === undefined ? '#666' : v >= (cible === null || cible === undefined ? 100 : cible) ? MENSUEL_VERT : v >= 60 ? MENSUEL_ORANGE : MENSUEL_ROUGE; }
var MENSUEL_PANNE = 'Odoo n’a pas répondu : certains chiffres manquent dans ce rapport.';

/** Les 5 chiffres du haut : [valeur, libellé, précision, couleur]. */
function tuilesMensuel_(d) {
  var b = d.bl, r = d.receptions, h = d.haccp, z = d.zones, manque = d.inventaire.filter(function (e) { return e.reste.length; }).map(function (e) { return e.lib; });
  return [
    [z.faites + ' / ' + z.total, 'zones comptées', manque.length ? 'manque : ' + manque.join(', ') : 'tout est compté', z.faites === z.total ? MENSUEL_VERT : MENSUEL_ROUGE],
    [b.taux === null || b.taux === undefined ? '–' : nb_(b.taux) + ' %', 'BL pointés', b.valides === undefined ? 'Odoo n’a pas répondu' : b.pointes + ' sur ' + b.valides + (b.cible === null ? '' : ', cible ' + nb_(b.cible) + ' %'), couleurTaux_(b.taux, b.cible)],
    [r.taux === null || r.taux === undefined ? '–' : nb_(r.taux) + ' %', 'réceptions avec fiche à temps', r.total === undefined ? 'Odoo n’a pas répondu' : r.avec + ' sur ' + r.total, couleurTaux_(r.taux, null)],
    [h.photos + ' / ' + h.total, 'photos de propreté', 'limite le ' + HACCP_LIMITE, h.photos === h.total ? MENSUEL_VERT : MENSUEL_ROUGE],
    [String(h.ouvertes.length), 'anomalies HACCP ouvertes', h.retard ? h.retard + ' en retard' : 'sur ' + h.signalees + ' ce mois', h.retard ? MENSUEL_ROUGE : h.ouvertes.length ? MENSUEL_ORANGE : MENSUEL_VERT]
  ];
}

function etatEmpMensuel_(e) {
  if (e.etat === 'non') return gras_('Non compté dans l’appli', MENSUEL_ROUGE);
  if (e.etat === 'partiel') return gras_('Reste ' + e.reste.join(', '), MENSUEL_ROUGE);
  if (e.etat === 'a_terminer') return gras_('Compté, à terminer', MENSUEL_ORANGE);
  var ne = e.nbEcarts - e.expliques - e.justes, nm = e.nbManquants - e.retrouves;
  return ne ? gras_('Compté, ' + plur_(ne, 'écart*') + ' à expliquer', MENSUEL_ORANGE) : nm ? gras_('Compté, ' + plur_(nm, 'article*') + ' à retrouver', MENSUEL_ORANGE) : gras_(e.justes ? 'Compté, ' + plur_(e.justes, 'écart* recompté* juste*') : 'Compté', MENSUEL_VERT);
}

function pdfMensuel_(d) {
  var essai = hEssai_(), b = d.bl, r = d.receptions, h = d.haccp, c = d.cibles;
  var tab = function (t, l, w) { return '<table><colgroup>' + w.map(function (x) { return '<col style="width:' + x + '%">'; }).join('') + '</colgroup><thead><tr>' + t.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr></thead>' +
    l.map(function (x) { return '<tr>' + x.map(function (y) { return '<td>' + y + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>'; };
  var dh = function (iso) { return dateFr_(iso).slice(0, 5) + ' à ' + dateFr_(iso).slice(11).replace(':', 'h'); };
  var css = '*{-webkit-print-color-adjust:exact}body{font:9.4pt/1.36 Arial,sans-serif;color:#222}h1{font-size:16pt;color:#714B67;margin:0 0 8px}h2{font-size:12.5pt;color:#714B67;margin:12px 0 4px;page-break-after:avoid}' +
    'table{border-collapse:collapse;width:100%}th,td{border:1px solid #d5ccd2;padding:3.5px 6px;text-align:left;vertical-align:top}th{background:#f2edf1;font-size:9pt;color:#222}p{margin:5px 0}.t td{border-top-width:4px;width:20%;padding:7px 8px}.t b{font-size:17pt}.t small{color:#555}';
  var situation = [
    ['<b>Pointage des BL</b><br>depuis le ' + dateIso_(b.depuis).slice(0, 5), (b.valides === undefined ? 'BL validés : Odoo n’a pas répondu.' :
      plur_(b.pointes, 'BL pointé*') + ' sur ' + plur_(b.valides, 'validé*') + (b.valides - b.pointes ? '. Sans pointage : ' + plur_(b.clients.length, 'BL client*') + ', ' + plur_(b.internes.length, 'BL interne*') + ' et ' + plur_(b.retours.length, 'BL annulé*') + ' par un retour' : '') + '.') +
      '<br>' + plur_(b.controles - b.nonConformes.length, 'BL conforme*') + ' sur ' + plur_(b.controles, 'contrôlé*') + '. ' + (b.bloques.length ? plur_(b.bloques.length, 'chargement* bloqué*') + ' pour manque.' : 'Aucun chargement bloqué en ce moment.')],
    ['<b>Réceptions</b><br>depuis le ' + dateIso_(r.depuis).slice(0, 5), (r.total === undefined ? 'Réceptions validées : Odoo n’a pas répondu.' : plur_(r.total, 'réception*') + ' fournisseurs, ' + r.avec + ' avec fiche à temps.') +
      (r.fiches ? ' Note moyenne des fiches (' + r.fiches + ') : ' + nb_(r.score) + ' %, dont ' + r.ok70 + ' à ' + SEUIL_RECEPTION_CONFORME + ' % ou plus.' : ' Aucune fiche notée ce mois.')],
    ['<b>HACCP</b>', plur_(h.photos, 'photo*') + ' sur ' + h.total + ' (limite le ' + HACCP_LIMITE + '). ' + plur_(h.signalees, 'anomalie* signalée*') + ' ce mois, ' + plur_(h.corrigees, 'corrigée*') + '. Encore ouvertes : ' + h.ouvertes.length + (h.retard ? ', dont ' + h.retard + ' en retard' : '') + '.'],
    ['<b>Prestataires</b>', d.prestataires.map(function (p) { return esc_(p.court) + ' : ' + (p.dernier ? 'dernier passage le ' + dateIso_(p.dernier) + ', prochain le ' + dateIso_(p.echeance) + '.' : 'aucun passage enregistré.'); }).join('<br>')]];
  var anos = anomaliesMensuel_(d), acts = actionsMensuel_(d);
  var html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' + stylePdf_('mensuel', '', essai) + css + '</style></head><body>' + bandeauEssai_(essai) +
    '<h1>Situation du dépôt, ' + esc_(d.libelle) + '</h1>' + (d.panne ? '<p>' + gras_(MENSUEL_PANNE, MENSUEL_ROUGE) + '</p>' : '') +
    '<table class="t"><tr>' + tuilesMensuel_(d).map(function (x) { return '<td style="border-top-color:' + x[3] + '">' + gras_(x[0], x[3]) + '<br><strong>' + esc_(x[1]) + '</strong><br><small>' + esc_(x[2]) + '</small></td>'; }).join('') + '</tr></table>' +
    '<h2>1. Inventaire du mois (limite : le ' + INVENTAIRE_LIMITE + ')</h2>' +
    tab(['Emplacement', 'Dernier comptage', 'Compté par', 'Résultat', 'État'], d.inventaire.map(function (e) {
      return ['<b>' + esc_(e.lib) + '</b><br>' + esc_(e.zones.join(', ')), e.date ? dh(e.date) : '–', esc_(e.par) || '–',
        e.fini ? nbM_(e.palettes) + ' ' + (e.unite === 'unite' ? 'articles' : 'palettes') + ' sur ' + nbM_(e.attendu) + '<br>' + plur_(e.nbEcarts, 'écart*') + (e.nbManquants ? ', ' + plur_(e.nbManquants, 'article* introuvable*') : '') : e.etat === 'non' ? 'Aucun comptage dans l’appli' : 'Inventaire pas encore envoyé',
        etatEmpMensuel_(e)];
    }), [17, 14, 27, 23, 19]) +
    '<p><b>Comptages ciblés au dépôt :</b> ' + (c.articles ? plur_(c.articles, 'article*') + ' : ' + plur_(c.conformes, 'conforme*') + ', ' + plur_(c.ecarts.length, 'écart* confirmé*') + ', ' + plur_(c.attente.length, 'deuxième* comptage*') + ' à faire.' : 'aucun ce mois.') + '</p>' +
    '<h2>2. BL, réceptions et HACCP</h2>' + tab(['Sujet', 'Situation'], situation, [20, 80]) +
    '<h2>3. Anomalies</h2>' + (anos.length ? tab(['Domaine', 'Anomalie', 'Détail'], anos.map(function (x) { return [gras_(x.domaine, x.grave ? MENSUEL_ROUGE : MENSUEL_ORANGE), esc_(x.titre), esc_(x.detail)]; }), [11, 30, 59]) : '<p>Aucune anomalie.</p>') +
    '<h2>4. Choses à faire</h2>' + (acts.length ? tab(['', 'Action', 'Qui', 'Pour le'], acts.map(function (x, i) { return ['<b>' + (i + 1) + '</b>', esc_(x.action), esc_(x.qui), '<b>' + esc_(x.pour) + '</b>']; }), [4, 60, 22, 14]) : '<p>Rien à faire.</p>') +
    '<p style="color:#555;font-size:8.5pt;margin-top:10px">Sources : appli EJEM Stock et Odoo, du 1er du mois au ' + dateFr_(d.now) + '. Un BL, une réception ou un comptage fait hors de l’appli compte comme non fait. Les derniers jours du mois sont dans le journal de bord, envoyé le 1er.</p></body></html>';
  return Utilities.newBlob(html, 'text/html', 'situation.html').getAs('application/pdf').setName('Situation-depot-' + d.mois + (essai ? '-ESSAI' : '') + '.pdf');
}

function corpsMensuel_(d) {
  var anos = anomaliesMensuel_(d), acts = actionsMensuel_(d), t = tuilesMensuel_(d);
  var graves = anos.filter(function (x) { return x.grave; }).concat(anos.filter(function (x) { return !x.grave; }));
  var h3 = function (x) { return '<h3 style="color:#714B67;margin:18px 0 6px">' + x + '</h3>'; }, li = function (x) { return '<li style="margin:5px 0">' + x + '</li>'; };
  var plus = function (n, max) { return n > max ? '<p style="margin:4px 0 0 22px;color:#555">Et ' + plur_(n - max, 'autre*') + ' dans le PDF.</p>' : ''; };
  var lignes = ['Inventaire', 'BL pointés', 'Réceptions', 'Photos HACCP', 'Anomalies HACCP'];
  return '<img src="' + LOGO_URL + '" alt="EJEM" style="height:62px"><p>Bonjour,<br>voici la situation du dépôt pour <b>' + esc_(d.libelle) + '</b>. Le détail est dans le PDF joint.</p>' +
    (d.panne ? '<p>' + gras_(MENSUEL_PANNE, MENSUEL_ROUGE) + '</p>' : '') + h3('Situation') + '<table style="border-collapse:collapse;width:100%">' +
    t.map(function (x, i) { return '<tr><td style="width:150px;padding:7px 0;border-bottom:1px solid #eee"><b>' + lignes[i] + '</b></td><td style="padding:7px 0;border-bottom:1px solid #eee">' + gras_(x[0], x[3]) + ' ' + esc_([x[1], '', 'avec une fiche à temps', 'photos', 'ouvertes'][i]) + ' (' + esc_(x[2]) + ')</td></tr>'; }).join('') + '</table>' +
    h3('Anomalies principales') + (graves.length ? '<ul style="margin:0;padding-left:22px">' + graves.slice(0, 5).map(function (x) { return li(esc_(x.titre)); }).join('') + '</ul>' + plus(graves.length, 5) : '<p>Aucune anomalie.</p>') +
    h3('À faire en premier') + (acts.length ? '<ol style="margin:0;padding-left:22px">' + acts.slice(0, 5).map(function (x) { return li(esc_(x.action) + '. <b>' + esc_(x.qui) + ', ' + esc_(x.pour) + '</b>'); }).join('') + '</ol>' + plus(acts.length, 5) : '<p>Rien à faire.</p>');
}
