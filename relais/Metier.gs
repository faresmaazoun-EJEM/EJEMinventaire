/**
 * EJEM Inventaire – règles de calcul (sans appel Google ni Odoo, testées à part).
 */

/** Nombre de palettes que représente une quantité en unités (2 décimales). */
function palettes_(unites, uparPal) {
  if (!uparPal || uparPal <= 0) return null;
  return Math.round(unites / uparPal * 100) / 100;
}

/**
 * Compare le comptage à Odoo pour un emplacement.
 * attendus : [{pid, ref, nom, qte (unités Odoo), upp (unités par palette), quants:[{id, qte}]}]
 * comptes  : {pid: {u: unités comptées, n: palettes scannées}}
 * produits : {pid: {ref, nom, upp}} (pour les articles scannés mais pas attendus ici)
 * ailleurs : {pid: 'SS2'} emplacement où Odoo range l'article
 * mouvements : [pid, ...] articles avec une entrée ou sortie validée depuis le début du comptage
 * Renvoie les listes du récap et les lignes à envoyer dans Odoo.
 */
function recap_(attendus, comptes, produits, ailleurs, mouvements) {
  comptes = comptes || {}; produits = produits || {}; ailleurs = ailleurs || {};
  var mvt = {}; (mouvements || []).forEach(function (p) { mvt[p] = true; });
  var vus = {}, ecarts = [], manquants = [], hors = [], bouges = [], envoi = [], ok = 0;
  attendus.forEach(function (a) {
    vus[a.pid] = true;
    var c = comptes[a.pid] || { u: 0, n: 0 };
    var ligne = { pid: a.pid, ref: a.ref, nom: a.nom, odooU: a.qte, compteU: c.u,
      odooPal: palettes_(a.qte, a.upp), comptePal: c.n || palettes_(c.u, a.upp) || 0 };
    if (!c.u) manquants.push(ligne);
    else if (Math.abs(c.u - a.qte) > 0.0001) ecarts.push(ligne);
    else ok++;
    if (mvt[a.pid]) bouges.push(ligne);
    // Une seule ligne de stock porte la quantité comptée ; les éventuelles autres passent à 0.
    (a.quants || []).forEach(function (q, i) { envoi.push({ pid: a.pid, quantId: q.id, qte: i === 0 ? c.u : 0 }); });
    if (!(a.quants || []).length) envoi.push({ pid: a.pid, quantId: null, qte: c.u });
  });
  Object.keys(comptes).forEach(function (k) {
    var pid = Number(k), c = comptes[k];
    if (vus[pid] || !c || !c.u) return;
    var p = produits[pid] || {};
    var ligne = { pid: pid, ref: p.ref || String(pid), nom: p.nom || '', odooU: 0, compteU: c.u,
      odooPal: 0, comptePal: c.n || palettes_(c.u, p.upp) || 0, rangeA: ailleurs[pid] || '' };
    hors.push(ligne);
    if (mvt[pid]) bouges.push(ligne);
    envoi.push({ pid: pid, quantId: null, qte: c.u });
  });
  var tri = function (a, b) { return String(a.ref).localeCompare(String(b.ref)); };
  [ecarts, manquants, hors, bouges].forEach(function (l) { l.sort(tri); });
  var palettes = 0; Object.keys(comptes).forEach(function (k) { palettes += Number((comptes[k] || {}).n || 0); });
  // Articles corrigés à la main (−/+ ou retrait) : listés pour le responsable, sans compter comme écart.
  var att = {}; attendus.forEach(function (a) { att[a.pid] = a; });
  var corriges = Object.keys(comptes).filter(function (k) { return (comptes[k] || {}).m > 0; }).map(function (k) {
    var pid = Number(k), c = comptes[k], p = att[pid] || produits[pid] || {};
    return { pid: pid, ref: p.ref || String(pid), nom: p.nom || '', comptePal: c.n, compteU: c.u, corrections: c.m };
  }).sort(tri);
  return { ecarts: ecarts, manquants: manquants, hors: hors, mouvements: bouges, envoi: envoi,
    conformes: ok, palettes: palettes, corriges: corriges, points: ecarts.length + manquants.length + hors.length + bouges.length,
    aRecompter: ecarts.concat(manquants).map(function (l) { return l.pid; }) };
}

/** Applique le 2e comptage : pour chaque article recompté (au moins un scan), le 2e chiffre remplace le 1er. */
function fusion2e_(comptes, comptes2) {
  var r = {};
  Object.keys(comptes || {}).forEach(function (k) { r[k] = comptes[k]; });
  Object.keys(comptes2 || {}).forEach(function (k) { if (comptes2[k] && comptes2[k].n > 0) r[k] = comptes2[k]; });
  return r;
}

/** Nettoie un comptage reçu du téléphone : entiers positifs seulement. */
function comptesPropres_(c) {
  var r = {};
  Object.keys(c || {}).forEach(function (k) {
    var pid = parseInt(k, 10), v = c[k] || {};
    var u = Number(v.u), n = parseInt(v.n, 10);
    var m = parseInt(v.m, 10) || 0;
    if (pid > 0 && isFinite(u) && u >= 0 && n >= 0) { r[pid] = { u: u, n: n }; if (m > 0) r[pid].m = m; }
  });
  return r;
}

/** Durée lisible entre deux dates ISO : « 2 h 31 » ou « 31 min ». */
function duree_(debut, fin) {
  var m = Math.max(0, Math.round((new Date(fin) - new Date(debut)) / 60000));
  return m >= 60 ? Math.floor(m / 60) + ' h ' + ('0' + (m % 60)).slice(-2) : m + ' min';
}
