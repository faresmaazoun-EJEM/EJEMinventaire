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
    if (!c.u) { manquants.push(ligne); if (mvt[a.pid]) bouges.push(ligne); return; }
    if (Math.abs(c.u - a.qte) > 0.0001) ecarts.push(ligne);
    else ok++;
    if (mvt[a.pid]) bouges.push(ligne);
    // Seuls les articles scannés partent dans Odoo (décision du 13/12) : un article non compté n'est jamais mis à 0.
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

/** Additionne les comptages des zones : {pid: {u, n, m}}. */
function sommeComptes_(liste) {
  var r = {};
  (liste || []).forEach(function (c) {
    Object.keys(c || {}).forEach(function (k) {
      var v = c[k] || {}, t = r[k] || (r[k] = { u: 0, n: 0 });
      t.u = Math.round((t.u + Number(v.u || 0)) * 1000) / 1000; t.n += Number(v.n || 0);
      if (v.m) t.m = (t.m || 0) + Number(v.m);
    });
  });
  return r;
}

/** Zone où chaque article a été le plus compté (pour la mémoire des zones). parts : [{zone, comptes}] */
function zonesDominantes_(parts) {
  var best = {};
  (parts || []).forEach(function (p) {
    Object.keys(p.comptes || {}).forEach(function (k) {
      var n = Number((p.comptes[k] || {}).n || 0);
      if (n > 0 && (!best[k] || n > best[k].n)) best[k] = { zone: p.zone, n: n };
    });
  });
  var r = {}; Object.keys(best).forEach(function (k) { r[k] = best[k].zone; });
  return r;
}

/**
 * Contrôle d'un BL : compare ce qui a été pointé à ce que dit Odoo.
 * lignes  : [{pid, ref, nom, qte (unités), upc (unités par carton)}]
 * pointes : {pid: {u (unités pointées), n (scans), man (unités pointées à la main)}}
 */
function conformiteBL_(lignes, pointes) {
  pointes = pointes || {};
  var vus = {}, res = [], manuel = 0;
  lignes.forEach(function (l) {
    vus[l.pid] = true;
    var p = pointes[l.pid] || {}, u = Number(p.u || 0), man = Number(p.man || 0);
    if (man) manuel++;
    var ecart = Math.round((u - l.qte) * 1000) / 1000;
    res.push({ pid: l.pid, ref: l.ref, nom: l.nom, attenduU: l.qte, pointeU: u, ecartU: ecart, upc: l.upc || 0,
      attenduC: l.upc ? Math.round(l.qte / l.upc * 100) / 100 : null, pointeC: l.upc ? Math.round(u / l.upc * 100) / 100 : null,
      manU: man, statut: Math.abs(ecart) < 0.001 ? 'ok' : ecart < 0 ? 'manque' : 'trop' });
  });
  Object.keys(pointes).forEach(function (k) {
    var pid = Number(k), p = pointes[k] || {};
    if (vus[pid] || !Number(p.u)) return;
    res.push({ pid: pid, ref: p.ref || String(pid), nom: p.nom || '', attenduU: 0, pointeU: Number(p.u), ecartU: Number(p.u), upc: 0,
      attenduC: null, pointeC: null, manU: Number(p.man || 0), statut: 'pas_dans_bl' });
  });
  var ko = res.filter(function (x) { return x.statut !== 'ok'; });
  return { conforme: !ko.length, lignes: res, ecarts: ko, manuel: manuel };
}

/**
 * Chiffres du bilan du soir.
 * controles : [{statut: 'conforme'|'non_conforme', fin, lignes: [{ref, nom, statut}]}] (30 derniers jours)
 * jourIso   : début de la journée (ISO) pour le taux du jour
 */
function statsBilan_(controles, jourIso) {
  var jour = controles.filter(function (c) { return c.fin >= jourIso; });
  var taux = function (l) { return l.length ? Math.round(l.filter(function (c) { return c.statut === 'conforme'; }).length / l.length * 1000) / 10 : null; };
  var parArticle = {};
  controles.forEach(function (c) {
    (c.lignes || []).forEach(function (l) {
      if (l.statut === 'ok') return;
      var a = parArticle[l.ref] || (parArticle[l.ref] = { ref: l.ref, nom: l.nom, fois: 0 });
      a.fois++;
    });
  });
  var top = Object.keys(parArticle).map(function (k) { return parArticle[k]; })
    .sort(function (a, b) { return b.fois - a.fois || String(a.ref).localeCompare(String(b.ref)); }).slice(0, 3);
  return { tauxJour: taux(jour), taux30: taux(controles), nbJour: jour.length, nb30: controles.length, top: top };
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

/* ===================== Réception, journal des pointages, KPI ===================== */

/**
 * Vérifie et nettoie une fiche de réception envoyée par le téléphone. Lève une erreur lisible par le magasinier.
 * Règles : fournisseur choisi ; chaque ligne C / NC / N/A ; NC = action faite (« Autre » = texte) ; au moins une photo
 * de document ; au moins un produit, chacun avec une photo de l'étiquette et une du produit (palette facultative) ;
 * signalement RAS ou anomalie (anomalie = remarque obligatoire).
 */
function verifierFiche_(F, q) {
  var f = q.fournisseur || {}, nom = String(f.nom || '').trim();
  if (!nom) throw new Error('Choisis le fournisseur');
  var rep = {}, nc = 0, actions = {};
  F.actions.forEach(function (a) { actions[a[0]] = true; });
  F.blocs.forEach(function (b) {
    b.lignes.forEach(function (l) {
      var x = (q.reponses || {})[l[0]] || {}, v = x.v;
      if (['C', 'NC', 'NA'].indexOf(v) < 0) throw new Error('Réponds à : ' + l[1]);
      var o = { v: v };
      if (v === 'NC') {
        nc++;
        if (!actions[x.action]) throw new Error('Choisis l\'action faite pour : ' + l[1]);
        o.action = x.action; o.texte = String(x.texte || '').trim().slice(0, 300);
        if (x.action === 'autre' && !o.texte) throw new Error('Écris l\'action faite pour : ' + l[1]);
      }
      rep[l[0]] = o;
    });
  });
  var photos = (q.photos || []).filter(function (p) { return p && p.id && ['doc', 'etiquette', 'produit', 'palette'].indexOf(p.type) >= 0; })
    .map(function (p) { return { id: String(p.id), type: p.type, produit: p.type === 'doc' ? 0 : parseInt(p.produit, 10) || 0 }; });
  var docs = photos.filter(function (p) { return p.type === 'doc'; }).length;
  if (!docs) throw new Error('Prends en photo la facture et le BL du fournisseur');
  var prods = {};
  photos.forEach(function (p) { if (p.type !== 'doc') (prods[p.produit] = prods[p.produit] || {})[p.type] = true; });
  var nums = Object.keys(prods);
  if (!nums.length) throw new Error('Ajoute au moins un produit avec ses photos');
  nums.forEach(function (n) {
    if (!prods[n].etiquette) throw new Error('Produit ' + n + ' : il manque la photo de l\'étiquette');
    if (!prods[n].produit) throw new Error('Produit ' + n + ' : il manque la photo du produit');
  });
  var sig = q.signalement === 'anomalie' ? 'anomalie' : q.signalement === 'ras' ? 'ras' : '';
  if (!sig) throw new Error('Choisis : RAS ou anomalie à signaler à l\'achat');
  var remarque = String(q.remarque || '').trim().slice(0, 1000);
  if (sig === 'anomalie' && !remarque) throw new Error('Décris l\'anomalie pour l\'achat');
  return { fournisseur: { id: parseInt(f.id, 10) || '', nom: nom }, reponses: rep, nc: nc, photos: photos, docs: docs, produits: nums.length,
    signalement: sig, remarque: remarque, anomalie: sig === 'anomalie' || nc > 0 };
}

/** Mode de pointage d'un BL d'après ses lignes : 'scanne', 'main', 'mixte' ou 'vide' (rien de pointé). */
function modeScan_(lignes) {
  var total = 0, main = 0;
  (lignes || []).forEach(function (l) { total += Number(l.pointeU || 0); main += Math.min(Number(l.manU || 0), Number(l.pointeU || 0)); });
  if (!total) return 'vide';
  if (!main) return 'scanne';
  return main >= total ? 'main' : 'mixte';
}

/** Produits pointés à la main (sans scan), à rattacher à un code-barres : [{pid, ref, nom, fois, unites, dernier}]. */
function produitsMain_(controles) {
  var r = {};
  controles.forEach(function (c) {
    (c.lignes || []).forEach(function (l) {
      if (!Number(l.manU)) return;
      var a = r[l.pid] || (r[l.pid] = { pid: l.pid, ref: l.ref, nom: l.nom, fois: 0, unites: 0, dernier: '' });
      a.fois++; a.unites += Number(l.manU); if (c.fin > a.dernier) a.dernier = c.fin;
    });
  });
  return Object.keys(r).map(function (k) { return r[k]; }).sort(function (a, b) { return b.fois - a.fois || (a.dernier < b.dernier ? 1 : -1); });
}

/** Cible en vigueur à une date (ISO) : la dernière fixée avant cette date. hist = [{d:'AAAA-MM-JJ', v:nombre}] */
function cibleA_(hist, dateIso) {
  var c = null;
  (hist || []).slice().sort(function (a, b) { return a.d < b.d ? -1 : 1; }).forEach(function (x) { if (x.d <= String(dateIso).slice(0, 10)) c = x.v; });
  return c;
}

var KPI_DEF = [
  { k: 'k1', nom: 'Taux de BL pointés', calcul: 'BL contrôlés ÷ BL du dépôt validés dans Odoo', iso: 'Couverture du contrôle à la sortie (PCS-LOG-01)' },
  { k: 'k2', nom: 'Taux de BL conformes', calcul: 'BL conformes ÷ BL contrôlés', iso: 'Taux d\'erreur de préparation / livraison = 100 % − ce taux (EN-QUA-05, LOG)' },
  { k: 'k3', nom: 'Taux de scan', calcul: 'Unités scannées ÷ unités pointées (scan + à la main)', iso: 'Avancement de la pose des codes-barres' },
  { k: 'k4', nom: 'Taux de réceptions avec fiche', calcul: 'Fiches de réception ÷ réceptions du dépôt validées dans Odoo', iso: 'Couverture PRO-LOG-01' },
  { k: 'k5', nom: 'Taux de réceptions conformes', calcul: 'Contrôles qualité Réussite ÷ contrôles décidés (Réussite + Échec) dans Odoo', iso: 'Taux de conformité des réceptions (LOG) et des achats à la réception (ACH), EN-QUA-05' },
  { k: 'k6', nom: 'Couverture inventaire', calcul: 'Articles en stock comptés depuis moins de 90 jours ÷ articles en stock', iso: 'Exactitude du stock (PRO-LOG-03)' }
];

/**
 * KPI d'un mois. d = { mois:'AAAA-MM', blValides:[{id}], controles:[{bl_id, statut, lignes, fin}] (dernier contrôle par BL),
 *   receptionsOdoo:n, fiches:n, qualite:{pass, fail} | null, couverture:{comptes, total} | null }
 */
function kpiMois_(d) {
  var pc = function (n, t) { return t ? Math.round(n / t * 1000) / 10 : null; };
  var ids = {}; d.blValides.forEach(function (b) { ids[b.id] = true; });
  var ctlMois = d.controles.filter(function (c) { return String(c.fin).slice(0, 7) === d.mois; });
  var pointes = d.controles.filter(function (c) { return ids[c.bl_id]; }).length;
  var tot = 0, scan = 0;
  ctlMois.forEach(function (c) { (c.lignes || []).forEach(function (l) { var u = Number(l.pointeU || 0); tot += u; scan += Math.max(0, u - Math.min(Number(l.manU || 0), u)); }); });
  return {
    mois: d.mois,
    k1: { v: pc(pointes, d.blValides.length), n: pointes, t: d.blValides.length },
    k2: { v: pc(ctlMois.filter(function (c) { return c.statut === 'conforme'; }).length, ctlMois.length), n: ctlMois.filter(function (c) { return c.statut === 'conforme'; }).length, t: ctlMois.length },
    k3: { v: pc(scan, tot), n: Math.round(scan), t: Math.round(tot) },
    k4: { v: pc(Math.min(d.fiches, d.receptionsOdoo), d.receptionsOdoo), n: d.fiches, t: d.receptionsOdoo },
    k5: d.qualite ? { v: pc(d.qualite.pass, d.qualite.pass + d.qualite.fail), n: d.qualite.pass, t: d.qualite.pass + d.qualite.fail } : { v: null, n: 0, t: 0 },
    k6: d.couverture ? { v: pc(d.couverture.comptes, d.couverture.total), n: d.couverture.comptes, t: d.couverture.total } : { v: null, n: 0, t: 0 }
  };
}
