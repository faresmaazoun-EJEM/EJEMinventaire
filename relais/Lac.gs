/**
 * EJEM Stock – inventaire du magasin Lac par l'équipe showroom, et connexion par visage (Lac et dépôt).
 * Choix de Fares (21-22/12/2026) :
 *  - l'équipe Lac ne voit que le Lac, le dépôt ne voit pas le Lac ; données dans leurs propres onglets (Lac…) ;
 *  - 6 zones sur LAC/SHOWROOM LAC + INSSPA à part ; comptage à l'aveugle, en unités Odoo, portes fermées ;
 *  - un article compté dans 2 zones : les quantités s'additionnent, sans rien demander ;
 *  - article en écart : recompté une fois, sans montrer l'écart, puis la zone part dans Odoo (colonne « Compté » seulement) ;
 *  - jamais de 0 envoyé, sauf « Confirmer 0 » article par article quand les 6 zones sont comptées ;
 *  - mode essai / réel séparé du dépôt ; PDF par zone à emballages@ejem.tn seulement.
 */

var LAC_LOC = 21, LAC_INSSPA = 31;                       // emplacements Odoo LAC/SHOWROOM LAC et LAC/SHOWROOM LAC/INSSPA
var LAC_EMPLOYES = [2, 4, 9, 10, 11, 15, 16];        // fiches employé Odoo de l'équipe Lac (liste nominative)
var LAC_ZONES_DEFAUT = [
  { k: 'AG', nom: 'Zone A1' }, { k: 'AD', nom: 'Zone A2' }, { k: 'BG', nom: 'Zone B1' },
  { k: 'BD', nom: 'Zone B2' }, { k: 'CG', nom: 'Zone C1' }, { k: 'CD', nom: 'Zone C2' }
];
var LAC_DESTINATAIRES = 'emballages@ejem.tn';
var LAC_CELLULE_MAX = 49000;                             // une cellule Google Sheet accepte 50 000 caractères

/* ===================== Connexion par visage (Lac et dépôt) ===================== */

/** Clé des téléphones activés : sans elle, ni les prénoms ni les visages ne sont donnés. */
function cleTel_() {
  var p = PropertiesService.getScriptProperties(), k = p.getProperty('TEL_KEY');
  if (!k) { k = Utilities.getUuid().replace(/-/g, ''); p.setProperty('TEL_KEY', k); }
  return k;
}
function verifierTel_(cle) { if (!cle || String(cle) !== cleTel_()) throw new Error('TELEPHONE'); }
function siteDe_(m) { return m.site === 'lac' ? 'lac' : 'depot'; }
function prenom_(nom) { return String(nom || '').trim().split(/\s+/)[0]; }

/** Prénoms et photos des personnes actives qui ont un code (sans code, le visage ne mènerait nulle part). Photos lues dans Odoo, gardées 6 h ; sans photo, l'appli affiche l'initiale. */
function visages_(q) {
  verifierTel_(q.tel);
  var c = CacheService.getScriptCache(), l = lire_('Magasiniers').filter(function (m) { return m.actif !== 'non' && m.pin_hash; });
  var photos = {}, manque = [];
  l.forEach(function (m) {
    if (!m.employe_id) return;
    var x = c.get('visage_' + m.employe_id);
    if (x === null || x === undefined) manque.push(Number(m.employe_id)); else photos[m.employe_id] = x === '-' ? '' : x;
  });
  if (manque.length) {
    try {
      var lus = employesParId_(manque, ['image_128']);
      lus.forEach(function (e) {
        photos[e.id] = String(e.image_128 || '');
        try { c.put('visage_' + e.id, photos[e.id] || '-', 21600); } catch (x) { /* photo trop lourde pour le cache : relue la prochaine fois */ }
      });
    } catch (e) { /* Odoo injoignable : prénoms sans photo */ }
  }
  // Une personne = un visage, même avec deux accès (dépôt et Lac) : c'est le code tapé qui choisit.
  var gens = personnes_(l), nb = {};
  gens.forEach(function (g) { var p = prenom_(g[0].nom); nb[p] = (nb[p] || 0) + 1; });
  return { gens: gens.map(function (g) {
    var m = g[0], p = prenom_(m.nom), reste = String(m.nom).trim().split(/\s+/)[1] || '';
    var lac = g.some(function (x) { return siteDe_(x) === 'lac'; }), depot = g.some(function (x) { return siteDe_(x) !== 'lac'; });
    return { id: m.id, site: lac && depot ? 'deux' : lac ? 'lac' : 'depot', nom: nb[p] > 1 && reste ? p + ' ' + reste.charAt(0) + '.' : p, photo: g.map(function (x) { return photos[x.employe_id] || ''; }).filter(String)[0] || '' };
  }).sort(function (x, y) { return x.nom.localeCompare(y.nom); }) };
}
/** Regroupe les fiches d'une même personne : même employé Odoo, ou même nom. */
function memePersonne_(a, b) { return a.id === b.id || (a.employe_id && String(a.employe_id) === String(b.employe_id)) || norm_(a.nom) === norm_(b.nom); }
function personnes_(l) {
  var r = [];
  l.forEach(function (m) {
    var g = r.filter(function (x) { return x.some(function (y) { return memePersonne_(y, m); }); })[0];
    if (g) g.push(m); else r.push([m]);
  });
  return r;
}

/** Visage touché + code. Avec deux accès, le code ouvre le dépôt ou le Lac. Le blocage est par personne : une erreur de l'une ne bloque pas les autres. */
function connexionVisage_(q) {
  verifierTel_(q.tel);
  var pin = String(q.pin || '').replace(/\D/g, '');
  var fiches = personnes_(lire_('Magasiniers').filter(function (x) { return x.actif !== 'non'; })).filter(function (g) { return g.some(function (x) { return x.id === String(q.id || ''); }); })[0];
  var m = fiches && fiches[0];
  if (!m) throw new Error('Personne inconnue : demande à l\'administrateur');
  var p = PropertiesService.getScriptProperties(), kb = 'BLOQUE_' + m.id, ke = 'ECHECS_' + m.id, bloque = Number(p.getProperty(kb) || 0);
  if (Date.now() < bloque) throw new Error('Trop d\'essais : réessaie dans ' + Math.ceil((bloque - Date.now()) / 60000) + ' min');
  fiches = fiches.filter(function (x) { return x.pin_hash; });
  if (!fiches.length) throw new Error('Ton code n\'est pas encore enregistré : demande à l\'administrateur');
  var ok = pin && fiches.filter(function (x) { return hash_(x.sel, pin) === x.pin_hash; })[0];
  if (!ok) {
    var n = Number(p.getProperty(ke) || 0) + 1;
    if (n >= ESSAIS_MAX) { p.setProperty(kb, String(Date.now() + BLOCAGE_MIN * 60000)); p.setProperty(ke, '0'); throw new Error('Trop d\'essais : accès bloqué ' + BLOCAGE_MIN + ' minutes'); }
    p.setProperty(ke, String(n));
    throw new Error('Numéro incorrect (' + (ESSAIS_MAX - n) + ' essai' + (ESSAIS_MAX - n > 1 ? 's' : '') + ' restant' + (ESSAIS_MAX - n > 1 ? 's' : '') + ')');
  }
  p.setProperty(ke, '0');
  return ouvrirSession_(ok);
}
function ouvrirSession_(m) {
  var jeton = Utilities.getUuid();
  ajouter_('Sessions', { jeton: jeton, magasinier_id: m.id, expire: new Date(Date.now() + JETON_JOURS * 86400000).toISOString() });
  var r = accueilDe_(m); r.jeton = jeton;
  return r;
}
/** Accueil selon l'équipe. La clé du téléphone suit : un téléphone déjà connecté montre les visages la fois d'après. */
function accueilDe_(m) {
  var r = siteDe_(m) === 'lac' ? accueilLac_(m) : accueil_(m);
  r.tel = cleTel_();
  return r;
}

/** Actions permises à l'équipe Lac ; tout le reste est réservé au dépôt, et inversement. */
function actionLac_(m, a, q) {
  if (a === 'accueil') return accueilDe_(m);
  if (a === 'verifier') return verifier_(m, q);
  if (a === 'photo') return photo_(q.pid);
  if (a === 'photos') return photos_(q.pids);
  if (a === 'lac_ref') { var ref = lacRef_(); return { produits: ref.produits, codes: ref.codes }; }
  if (a === 'lac_ouvrir') return lacOuvrir_(m, q);
  if (a === 'lac_sauver') return lacSauver_(m, q);
  if (a === 'lac_finir') return lacFinir_(m, q);
  if (a === 'lac_envoyer') return lacEnvoyer_(m, q);
  if (a === 'lac_introuvables') return { liste: lacIntrouvables_().map(function (x) { return { pid: x.pid, ref: x.ref, nom: x.nom }; }) };
  if (a === 'lac_introuvable') return lacIntrouvable_(m, q);
  if (a === 'lac_tour') return lacTourVue_();
  if (a === 'lac_tour_compter') return lacTourCompter_(m, q);
  if (a === 'cc_compter') return ccCompter_(m, q);
  throw new Error('Action réservée au dépôt');
}

/** Employés Odoo par identifiant ; fiche publique si le compte n'a pas les droits RH (sans numéro d'identification). */
function employesParId_(ids, champs) {
  var dom = [[['id', 'in', ids]]];
  try { return odoo_('hr.employee', 'search_read', dom, { fields: champs }); }
  catch (e) { return odoo_('hr.employee.public', 'search_read', dom, { fields: champs.filter(function (c) { return c !== 'identification_id'; }) }); }
}

/** Ajoute l'équipe Lac depuis Odoo. Un accès au dépôt n'empêche pas un accès au Lac : ce sont deux fiches, chacune avec son code. Une personne déjà là sans code reçoit le sien s'il est maintenant dans Odoo. */
function importerLac_() {
  var deja = {}, pris = {}, n = 0;
  lire_('Magasiniers').forEach(function (m) { pris[m.id] = true; if (m.employe_id && m.site === 'lac') deja[m.employe_id] = m; });
  employesParId_(LAC_EMPLOYES, ['name', 'identification_id', 'user_id']).forEach(function (e) {
    var code = String(e.identification_id || '').replace(/\D/g, ''), sel = Utilities.getUuid(), m = deja[e.id];
    var c = code ? { sel: sel, pin_hash: hash_(sel, code), pin_source: 'CIN' } : {};
    if (m) {
      c.odoo_user = m2o_(e.user_id) || '';
      if (m.pin_hash) { delete c.sel; delete c.pin_hash; delete c.pin_source; } else if (code) n++;
      majLigne_('Magasiniers', 'id', m.id, c);
      return;
    }
    ajouter_('Magasiniers', { id: (pris['M' + e.id] ? 'L' : 'M') + e.id, employe_id: e.id, nom: titre_(e.name), email: '', sel: c.sel || sel, pin_hash: c.pin_hash || '',
      pin_source: c.pin_source || 'aucun', actif: 'oui', site: 'lac', odoo_user: m2o_(e.user_id) || '' });
    n++;
  });
  return n;
}

/* ===================== Zones et accueil du Lac ===================== */

function lacEssai_() { return reglage_('lac_mode', 'essai') !== 'reel'; }
function lacMode_() { return lacEssai_() ? 'essai' : 'reel'; }
/** Zones du magasin (modifiables dans l'admin), puis INSSPA. */
function lacZones_() {
  var l = null;
  try { l = JSON.parse(reglage_('lac_zones', '') || 'null'); } catch (e) { l = null; }
  return (l && l.length ? l : LAC_ZONES_DEFAUT).map(function (z) { return { k: String(z.k), nom: String(z.nom), loc: LAC_LOC }; })
    .concat([{ k: 'INSSPA', nom: 'INSSPA', loc: LAC_INSSPA }]);
}
function lacZone_(k) {
  var z = lacZones_().filter(function (x) { return x.k === String(k); })[0];
  if (!z) throw new Error('Zone inconnue : reviens à l\'accueil');
  return z;
}
function lacOuverte_(c) { return c.statut === 'en_cours' || c.statut === 'a_recompter'; }
function lacJson_(t, d) { try { return JSON.parse(t || '') || d; } catch (e) { return d; } }
function lacTexte_(o) {
  var t = JSON.stringify(o);
  if (t.length > LAC_CELLULE_MAX) throw new Error('Trop d\'articles dans cette zone : termine-la, puis recommence une zone');
  return t;
}
/** Dernier comptage terminé de chaque zone, dans le mode donné : {zone: ligne}. */
function lacDerniers_(lignes, mode) {
  var d = {};
  lignes.forEach(function (c) { if (c.statut === 'termine' && c.mode === mode && (!d[c.zone] || String(d[c.zone].fin) < String(c.fin))) d[c.zone] = c; });
  return d;
}
/** Tour en cours : numéro, et complet quand chaque zone du magasin (sans INSSPA) y a été comptée. */
function lacTour_(lignes, mode) {
  var n = 0, faites = {}, debut = '';
  lignes.forEach(function (c) { if (c.mode === mode && c.statut !== 'annule' && c.zone !== 'INSSPA') n = Math.max(n, Number(c.tour || 1)); });
  lignes.forEach(function (c) {
    if (c.mode !== mode || c.zone === 'INSSPA' || Number(c.tour || 1) !== n) return;
    if (c.statut === 'termine') { faites[c.zone] = true; if (!debut || String(c.debut) < debut) debut = String(c.debut); }
  });
  var ouverte = lignes.some(function (c) { return c.mode === mode && c.zone !== 'INSSPA' && lacOuverte_(c); });
  return { n: n, debut: debut, complet: n > 0 && !ouverte && lacZones_().every(function (z) { return z.loc !== LAC_LOC || faites[z.k]; }) };
}

function accueilLac_(m) {
  var l = lire_('LacComptages'), mode = lacMode_(), der = lacDerniers_(l, mode), t = lacTour_(l, mode), reste = null;
  if (t.complet) { var x = reglage_('lac_introuvables', '').split(':'); if (x[0] === mode && Number(x[1]) === t.n) reste = Number(x[2]); }
  return {
    site: 'lac', magasinier: { id: m.id, nom: m.nom }, essai: mode === 'essai',
    cible: ccAccueil_(m),
    introuvables: { ouvert: t.complet && reste !== 0, n: reste }, tournant: lacTourAccueil_(), totalAnnee: lacTotalAnnee_(l, mode), produits: lacNbProduits_(),
    zones: lacZones_().map(function (z) {
      var c = l.filter(function (x) { return x.zone === z.k && lacOuverte_(x); })[0], d = der[z.k];
      return { k: z.k, nom: z.nom, apart: z.loc !== LAC_LOC, dernier: d ? String(d.fin).slice(0, 10) : '',
        etat: !c ? 'libre' : c.par_id !== m.id && !enPause_(c) ? 'occupee' : c.statut, par: c ? prenom_(c.par) : '', moi: !!c && c.par_id === m.id,
        n: c ? Object.keys(lacJson_(c.comptes, {})).length : 0 };
    })
  };
}

/** Tous les articles de type Biens et leurs codes : gardés sur le téléphone, la recherche marche sans réseau. */
function lacRef_(locs) {
  var p = {}, codes = {}, champs = ['default_code', 'name', 'barcode', 'uom_id'];
  var poser = function (a) {
    var u = Array.isArray(a.uom_id) && a.uom_id[0] !== 1 ? a.uom_id[1] : '';
    p[a.id] = u ? [a.default_code || '', a.name || '', u] : [a.default_code || '', a.name || ''];
    if (a.barcode) codes[a.barcode] = [a.id, 1];
  };
  var lot = odooLot_([['product.product', 'search_read', [[['type', '=', 'consu']]], { fields: champs }],
    ['stock.quant', 'search_read', [[['location_id', 'in', locs || [LAC_LOC, LAC_INSSPA]], ['quantity', '!=', 0]]], { fields: ['product_id'] }], demCodes_()]);
  var lignes = lu_(lot[2]), arch = {};
  lu_(lot[0]).forEach(poser);
  // Articles archivés mais encore en stock sur place : ils doivent rester comptables.
  lu_(lot[1]).forEach(function (x) { if (!p[m2o_(x.product_id)]) arch[m2o_(x.product_id)] = true; });
  arch = Object.keys(arch).map(Number);
  lot = odooLot_([arch.length ? ['product.product', 'read', [arch], { fields: champs.concat(['type']), context: { active_test: false } }] : null, demUnites_(lignes.map(function (x) { return m2o_(x.uom_id); }))]);
  lu_(lot[0]).forEach(function (a) { if (a.type === 'consu') poser(a); });
  var c = conditionnementsDe_(lignes, lu_(lot[1]));
  Object.keys(c).forEach(function (k) { if (p[c[k].p] && c[k].u > 0) codes[k] = [c[k].p, c[k].u]; });
  return { produits: p, codes: codes, conds: c };
}

/* ===================== Comptage ===================== */

function lacVue_(c) {
  var rec = lacJson_(c.a_recompter, []), faits = lacJson_(c.recomptes, {});
  return { id: c.id, zone: c.zone, nom: c.zone_nom, mode: c.mode, statut: c.statut, comptes: lacJson_(c.comptes, {}), aRecompter: rec, recomptes: faits };
}
function lacOuvrir_(m, q) {
  var z = lacZone_(q.zone), l = lire_('LacComptages'), c = l.filter(function (x) { return x.zone === z.k && lacOuverte_(x); })[0], now = new Date().toISOString();
  if (c) {
    if (c.par_id !== m.id) {
      if (!enPause_(c)) throw new Error(prenom_(c.par) + ' compte cette zone en ce moment');
      var noms = String(c.noms || c.par).split(', '); if (noms.indexOf(m.nom) < 0) noms.push(m.nom);
      majLigne_('LacComptages', 'id', c.id, { par_id: m.id, par: m.nom, noms: noms.join(', '), maj: now });
    } else majLigne_('LacComptages', 'id', c.id, { maj: now });
  } else {
    var mode = lacMode_(), t = lacTour_(l, mode);
    c = { id: 'LAC-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '-' + z.k, zone: z.k, zone_nom: z.nom, loc: z.loc, tour: t.complet && z.loc === LAC_LOC ? t.n + 1 : (t.n || 1),
      statut: 'en_cours', par_id: m.id, par: m.nom, noms: m.nom, debut: now, maj: now, mode: mode, comptes: '{}' };
    ajouter_('LacComptages', c);
    // Deux téléphones au même instant : seul le premier garde la zone.
    var p = lire_('LacComptages').filter(function (x) { return x.zone === z.k && lacOuverte_(x); })[0];
    if (p && p.id !== c.id) { majLigne_('LacComptages', 'id', c.id, { statut: 'annule', fin: now }); throw new Error(prenom_(p.par) + ' vient de prendre cette zone'); }
  }
  var d = lacDerniers_(l, c.mode)[z.k], der = d ? lacJson_(d.comptes, {}) : {};
  return { comptage: lacVue_(c), derniers: Object.keys(der).filter(function (k) { return der[k].q > 0; }).map(Number) };
}

function lacComptage_(m, id) {
  var c = trouver_('LacComptages', 'id', String(id || ''));
  if (!c || c.statut === 'annule') throw new Error('REPRISE:Ce comptage n\'existe plus.');
  if (c.statut !== 'termine' && c.par_id !== m.id) throw new Error('REPRISE:' + prenom_(c.par) + ' a repris cette zone.');
  return c;
}
/** Nettoie ce que le téléphone envoie ; l'heure de comptage de chaque article vient du relais, pas du téléphone. */
function lacPropres_(neuf, ancien) {
  var r = {}, now = Date.now();
  Object.keys(neuf || {}).forEach(function (k) {
    var pid = parseInt(k, 10), x = neuf[k] || {}, q = Math.round(Number(x.q) * 1000) / 1000;
    if (!(pid > 0) || !isFinite(q) || q < 0 || q > 9999999) return;
    var a = (ancien || {})[pid], o = { q: q, t: a && a.q === q && a.t ? a.t : now }, n = String(x.n || '').trim().slice(0, 140);
    if (n) o.n = n;
    r[pid] = o;
  });
  return r;
}
function lacSignaux_(m, c, l) {
  if (!l || !l.length) return;
  var deja = {}; lire_('LacSignaux').forEach(function (s) { deja[s.code + '|' + s.pid] = true; });
  l.slice(0, 50).forEach(function (s) {
    var code = String(s.code || '').trim().slice(0, 80), pid = parseInt(s.pid, 10);
    if (!code || !(pid > 0) || deja[code + '|' + pid]) return;
    deja[code + '|' + pid] = true;
    ajouter_('LacSignaux', { id: Utilities.getUuid(), date: new Date().toISOString(), code: code, pid: pid, ref: String(s.ref || '').slice(0, 120), zone: c.zone_nom, par: m.nom });
  });
}
function lacSauver_(m, q) {
  var c = lacComptage_(m, q.id);
  if (c.statut === 'termine') return { statut: c.statut };
  // Zone ouverte par erreur puis quittée sans rien compter : elle redevient libre.
  if (q.abandon && c.statut === 'en_cours' && c.comptes === '{}') { majLigne_('LacComptages', 'id', c.id, { statut: 'annule', fin: new Date().toISOString() }); return { statut: 'annule' }; }
  var ch = { maj: new Date().toISOString() };
  if (c.statut === 'en_cours' && q.comptes) ch.comptes = lacTexte_(lacPropres_(q.comptes, lacJson_(c.comptes, {})));
  if (c.statut === 'a_recompter' && q.recomptes) ch.recomptes = lacTexte_(lacPropres_(q.recomptes, lacJson_(c.recomptes, {})));
  lacSignaux_(m, c, q.signaux);
  majLigne_('LacComptages', 'id', c.id, ch);
  return { statut: c.statut };
}

/**
 * Total compté d'un article, d'après toutes ses zones. Si des ventes ou des arrivées ont eu lieu entre deux comptages,
 * le total exact est entre « bas » et « haut » : le stock Odoo est gardé s'il tombe dedans, sinon la borne la plus proche.
 * Un comptage d'un tour précédent (v) compte dans « haut » seulement : l'article a pu changer de zone depuis.
 *  parts = [{q, t, v}] ; mvts = [{t, q, sens: 1 entrée | -1 sortie}]
 */
function lacTotal_(parts, mvts, odoo) {
  var somme = 0, sur = 0, t0 = Infinity, sorti = 0, entre = 0, parZone = 0;
  parts.forEach(function (p) { somme += p.q; if (!p.v) sur += p.q; t0 = Math.min(t0, p.t); });
  (mvts || []).forEach(function (v) { if (v.t > t0) { if (v.sens < 0) sorti += v.q; else entre += v.q; } });
  parts.forEach(function (p) {
    if (p.v) return;
    var s = 0; (mvts || []).forEach(function (v) { if (v.sens < 0 && v.t > p.t) s += v.q; });
    parZone += Math.min(p.q, s);
  });
  var r = function (x) { return Math.round(x * 1000) / 1000; };
  var bas = r(sur - Math.min(parZone, sorti)), haut = r(somme + entre);
  return odoo < bas ? bas : odoo > haut ? haut : r(odoo);
}

/** Stock Odoo d'un emplacement : {pid: {q, ids: [lignes de stock]}}. */
function demStock_(loc) { return ['stock.quant', 'search_read', [[['location_id', 'in', [Number(loc)]]]], { fields: ['product_id', 'quantity'], order: 'quantity desc' }]; }
function lacStock_(loc) { return stockDe_(lu_(odooLot_([demStock_(loc)])[0])); }
function stockDe_(lignes) {
  var r = {};
  lignes.forEach(function (x) {
    var p = m2o_(x.product_id), a = r[p] || (r[p] = { q: 0, ids: [] });
    a.q = Math.round((a.q + Number(x.quantity || 0)) * 1000) / 1000; a.ids.push(x.id);
  });
  return r;
}
/** Entrées et sorties validées d'un emplacement depuis une date (ajustements d'inventaire exclus) : {pid: [{t, q, sens}]}. */
function demEntreesSorties_(loc, pids, depuis) {
  return !pids.length || !isFinite(depuis) ? null : ['stock.move.line', 'search_read', [[['state', '=', 'done'], ['move_id.is_inventory', '=', false], ['product_id', 'in', pids],
    ['date', '>=', new Date(depuis).toISOString().replace('T', ' ').slice(0, 19)], '|', ['location_id', '=', Number(loc)], ['location_dest_id', '=', Number(loc)]]],
    { fields: ['product_id', 'quantity_product_uom', 'location_id', 'location_dest_id', 'date'] }];
}
function entreesSortiesDe_(loc, lignes) {
  var r = {};
  lignes.forEach(function (x) {
    var de = m2o_(x.location_id) === Number(loc), vers = m2o_(x.location_dest_id) === Number(loc);
    if (de === vers) return;
    var p = m2o_(x.product_id);
    (r[p] = r[p] || []).push({ t: new Date(String(x.date).replace(' ', 'T') + 'Z').getTime(), q: Number(x.quantity_product_uom || 0), sens: de ? -1 : 1 });
  });
  return r;
}
var LAC_CHAMPS_ARTICLE = ['default_code', 'name', 'type', 'standard_price'];
function demArticles_(pids) { return ['product.product', 'read', [pids], { fields: LAC_CHAMPS_ARTICLE, context: { active_test: false } }]; }
/** Réponse de demArticles_ ; si Odoo l'a refusée (coût interdit au compte), relue comme avant, sans le coût. */
function articlesLus_(x, pids) { return x.e ? lacArticles_(pids) : articlesDe_(x.r); }
/** Nom, référence et coût des articles. */
function lacArticles_(pids) {
  var lire = function (ch) { return pids.length ? odoo_('product.product', 'read', [pids], { fields: ch, context: { active_test: false } }) : []; }, l;
  try { l = lire(LAC_CHAMPS_ARTICLE); } catch (e) { l = lire(['default_code', 'name', 'type']); }
  return articlesDe_(l);
}
function articlesDe_(l) {
  var r = {};
  l.forEach(function (p) { r[p.id] = { ref: p.default_code || '', nom: p.name || '', type: p.type, cout: Number(p.standard_price || 0) }; });
  return r;
}

/** Compare des quantités comptées (zone c) au stock Odoo, avec les autres zones du même emplacement. Rien n'est écrit. */
function lacCalcul_(c, comptes) {
  var pids = Object.keys(comptes).filter(function (k) { return comptes[k].q > 0; }).map(Number);
  var der = lacDerniers_(lire_('LacComptages'), c.mode), autres = [];
  lacZones_().forEach(function (z) { if (z.k !== c.zone && z.loc === Number(c.loc) && der[z.k]) autres.push({ c: lacJson_(der[z.k].comptes, {}), v: Number(der[z.k].tour || 1) < Number(c.tour || 1) }); });
  // Article remis à 0 au 2e comptage mais présent dans une autre zone : son total change aussi.
  Object.keys(comptes).forEach(function (k) { if (!(comptes[k].q > 0) && autres.some(function (a) { return a.c[k] && a.c[k].q > 0; })) pids.push(Number(k)); });
  var parts = {}, t0 = Infinity;
  pids.forEach(function (p) {
    parts[p] = comptes[p].q > 0 ? [{ q: comptes[p].q, t: comptes[p].t }] : [];
    autres.forEach(function (a) { if (a.c[p] && a.c[p].q > 0) parts[p].push({ q: a.c[p].q, t: a.c[p].t, v: a.v }); });
    parts[p].forEach(function (x) { t0 = Math.min(t0, x.t); });
  });
  var lot = odooLot_([demStock_(c.loc), demEntreesSorties_(c.loc, pids, t0)]), stock = stockDe_(lu_(lot[0])), mv = entreesSortiesDe_(c.loc, lu_(lot[1]));
  return pids.map(function (p) {
    var s = stock[p] || { q: 0, ids: [] }, total = lacTotal_(parts[p], mv[p], s.q);
    return { pid: p, zone: comptes[p].q, total: total, odoo: s.q, ids: s.ids, ecart: Math.round((total - s.q) * 1000) / 1000, note: comptes[p].n || '' };
  });
}
function lacEnvoi_(lignes) {
  var e = [];
  lignes.forEach(function (l) {
    // Une seule ligne de stock porte la quantité ; les éventuelles autres lignes du même article passent à 0.
    l.ids.forEach(function (id, i) { e.push({ pid: l.pid, quantId: id, qte: i === 0 ? l.total : 0 }); });
    if (!l.ids.length) e.push({ pid: l.pid, quantId: null, qte: l.total });
  });
  return e;
}
/** Remplit « Compté » dans Odoo, met la vraie personne dans « Assigné à », puis relit. Le stock ne change qu'après « Appliquer ». */
function lacEcrire_(loc, lignes, m, arts) {
  var envoi = lacEnvoi_(lignes);
  if (!envoi.length) return [];
  ecrireComptes_(Number(loc), envoi);
  if (Number(m && m.odoo_user) > 0) {
    try {
      var ids = odoo_('stock.quant', 'search_read', [[['location_id', 'in', [Number(loc)]], ['product_id', 'in', lignes.map(function (l) { return l.pid; })]]], { fields: ['product_id'] }).map(function (x) { return x.id; });
      if (ids.length) odoo_('stock.quant', 'write', [ids, { user_id: Number(m.odoo_user) }]);
    } catch (e) { /* le nom reste dans le PDF et l'admin */ }
  }
  try { return controleEnvoi_(Number(loc), envoi, arts); } catch (e) { return ['contrôle impossible : ' + (e.message || e)]; }
}

/** Fin du 1er comptage : les articles en écart sont à recompter (sans quantité ni écart montrés), sinon la zone part. */
function lacFinir_(m, q) {
  var c = lacComptage_(m, q.id);
  if (c.statut === 'termine') return { fini: true };
  if (c.statut === 'a_recompter') return { comptage: lacVue_(c) };
  var comptes = lacPropres_(q.comptes || {}, lacJson_(c.comptes, {}));
  Object.keys(comptes).forEach(function (k) { if (!(comptes[k].q > 0)) delete comptes[k]; });
  if (!Object.keys(comptes).length) throw new Error('Aucun article compté dans cette zone');
  lacSignaux_(m, c, q.signaux);
  c.comptes = lacTexte_(comptes);
  majLigne_('LacComptages', 'id', c.id, { comptes: c.comptes, maj: new Date().toISOString() });
  var rec = lacCalcul_(c, comptes).filter(function (l) { return Math.abs(l.ecart) > 0.0001; }).map(function (l) { return l.pid; });
  if (!rec.length) return lacTerminer_(m, c, comptes);
  majLigne_('LacComptages', 'id', c.id, { statut: 'a_recompter', a_recompter: JSON.stringify(rec), recomptes: '{}' });
  return { comptage: lacVue_(trouver_('LacComptages', 'id', c.id)) };
}
/** Tous les écarts sont recomptés : le 2e comptage remplace le 1er, la zone part. */
function lacEnvoyer_(m, q) {
  var c = lacComptage_(m, q.id);
  if (c.statut === 'termine') return { fini: true };
  if (c.statut !== 'a_recompter') throw new Error('Termine d\'abord le comptage de la zone');
  var comptes = lacJson_(c.comptes, {}), rec = lacPropres_(q.recomptes || {}, lacJson_(c.recomptes, {})), liste = lacJson_(c.a_recompter, []);
  var reste = liste.filter(function (p) { return !rec[p]; }).length;
  if (reste) throw new Error('Encore ' + reste + ' article' + (reste > 1 ? 's' : '') + ' à recompter');
  liste.forEach(function (p) { var n = (comptes[p] || {}).n; comptes[p] = rec[p]; if (n && !comptes[p].n) comptes[p].n = n; });
  return lacTerminer_(m, c, comptes, liste.length, rec);
}

function lacTerminer_(m, c, comptes, recomptes, rec) {
  var v = verrou_();
  try {
    // Double appui ou deuxième envoi pendant que le premier travaille : on ne fait rien deux fois.
    var act = trouver_('LacComptages', 'id', c.id);
    if (act.statut === 'termine') return { fini: true };
    if (act.envoi && Date.now() - Number(act.envoi) < 300000) throw new Error('Envoi déjà en cours : attends une minute');
    majLigne_('LacComptages', 'id', c.id, { envoi: String(Date.now()) });
  } finally { v.releaseLock(); }
  try {
    var r = lacCloturer_(m, c, comptes, recomptes || 0, rec);
    var l = lire_('LacComptages'), t = lacTour_(l, c.mode), n = null;
    if (Number(c.loc) === LAC_LOC && t.complet) { try { n = lacIntrouvables_(c.mode).length; } catch (e) { n = null; } }
    return { fini: true, odoo: r.odoo, articles: r.n, introuvables: n };
  } catch (e) {
    majLigne_('LacComptages', 'id', c.id, { envoi: '' });
    throw e;
  }
}

/** Calcul final, envoi Odoo (mode réel), PDF, mail et enregistrement. Sert aussi à renvoyer depuis l'admin. */
function lacCloturer_(m, c, comptes, nbRec, rec) {
  var lignes = lacCalcul_(c, comptes), arts = lacArticles_(lignes.map(function (l) { return l.pid; }));
  lignes.forEach(function (l) { var a = arts[l.pid] || {}; l.ref = a.ref || String(l.pid); l.nom = a.nom || ''; l.cout = a.cout || 0; });
  // Total nul : jamais envoyé ici, l'article passera par « Articles introuvables ».
  lignes = lignes.filter(function (l) { return l.total > 0; }).sort(function (a, b) { return String(a.ref).localeCompare(String(b.ref)); });
  var odoo = 'essai', erreur = '', controle = [];
  if (c.mode === 'reel') {
    try { controle = lacEcrire_(c.loc, lignes, m, arts); odoo = controle.length ? 'anomalie' : 'envoye'; erreur = controle.join(' ; ').slice(0, 2000); }
    catch (e) { odoo = 'erreur'; erreur = String(e.message || e); }
  }
  var ec = lignes.filter(function (l) { return Math.abs(l.ecart) > 0.0001; }), plus = 0, moins = 0;
  ec.forEach(function (l) { var x = l.ecart * l.cout; if (x > 0) plus += x; else moins += x; });
  var fin = c.fin || new Date().toISOString();
  c.fin = fin; c.odoo = odoo; c.erreur = erreur;
  var pdfId = '', pdf = null;
  try { pdf = lacPdf_(c, lignes, ec, nbRec, controle); pdfId = enregistrerPdf_(pdf); } catch (e) { erreur = (erreur ? erreur + ' ; ' : '') + 'PDF non enregistré'; }
  try { lacMail_(c, lignes, ec, controle, pdf); } catch (e) { erreur = (erreur ? erreur + ' ; ' : '') + 'mail non envoyé : ' + e.message; }
  var recap = { n: lignes.length, ok: lignes.length - ec.length, plus: Math.round(plus * 1000) / 1000, moins: Math.round(moins * 1000) / 1000, rec: nbRec,
    ecarts: ec.map(function (l) { return [l.pid, l.ref, l.nom.slice(0, 60), l.total, l.odoo, Math.round(l.ecart * l.cout * 1000) / 1000]; }),
    notes: lignes.filter(function (l) { return l.note; }).map(function (l) { return [l.ref, l.note]; }) };
  if (JSON.stringify(recap).length > LAC_CELLULE_MAX) recap.ecarts.forEach(function (x) { x[2] = ''; });
  if (JSON.stringify(recap).length > LAC_CELLULE_MAX) recap.ecarts = recap.ecarts.slice(0, 400);
  var ch = { statut: 'termine', fin: fin, maj: new Date().toISOString(), comptes: lacTexte_(comptes), recap: JSON.stringify(recap), odoo: odoo, erreur: erreur, envoi: '' };
  if (pdfId) ch.pdf_id = pdfId;
  if (rec) ch.recomptes = lacTexte_(rec);
  majLigne_('LacComptages', 'id', c.id, ch);
  return { odoo: odoo, n: lignes.length };
}

/* ===================== Articles introuvables ===================== */

/** Articles en stock dans Odoo au magasin, comptés dans aucune des zones du tour terminé, sans arrivée depuis. */
function lacIntrouvables_(mode) {
  mode = mode || lacMode_();
  var l = lire_('LacComptages'), t = lacTour_(l, mode);
  if (!t.complet) return [];
  var vus = {}, der = lacDerniers_(l, mode);
  lacZones_().forEach(function (z) { if (z.loc === LAC_LOC && der[z.k]) { var c = lacJson_(der[z.k].comptes, {}); Object.keys(c).forEach(function (p) { if (c[p].q > 0) vus[p] = true; }); } });
  lire_('LacIntrouvables').forEach(function (x) { if (x.mode === mode && Number(x.tour) === t.n) vus[x.pid] = true; });
  var stock = lacStock_(LAC_LOC), pids = Object.keys(stock).filter(function (p) { return stock[p].q > 0 && !vus[p]; }).map(Number);
  var mv = entreesSortiesDe_(LAC_LOC, lu_(odooLot_([demEntreesSorties_(LAC_LOC, pids, new Date(t.debut).getTime())])[0])), arts = lacArticles_(pids);
  var r = pids.filter(function (p) { return arts[p] && arts[p].type === 'consu' && !(mv[p] || []).some(function (v) { return v.sens > 0; }); })
    .map(function (p) { return { pid: p, ref: arts[p].ref, nom: arts[p].nom, cout: arts[p].cout, q: stock[p].q, ids: stock[p].ids, tour: t.n }; })
    .sort(function (a, b) { return String(a.ref).localeCompare(String(b.ref)); });
  setReglage_('lac_introuvables', mode + ':' + t.n + ':' + r.length);
  return r;
}
/** « Confirmer 0 » (q absent) ou « Je l'ai trouvé » (zone et quantité). Un article à la fois. */
function lacIntrouvable_(m, q) {
  var mode = lacMode_(), liste = lacIntrouvables_(mode), a = liste.filter(function (x) { return x.pid === Number(q.pid); })[0];
  if (!a) return { restants: liste.map(function (x) { return x.pid; }) };
  var trouve = q.zone !== undefined && q.zone !== null && q.zone !== '', total = 0, z = null, c = null, comptes = null;
  if (trouve) {
    z = lacZone_(q.zone); total = Math.round(Number(q.q) * 1000) / 1000;
    if (z.loc !== LAC_LOC) throw new Error('Choisis une zone du magasin');
    if (!(total > 0) || total > 9999999) throw new Error('Tape la quantité trouvée');
    c = lacDerniers_(lire_('LacComptages'), mode)[z.k]; comptes = lacJson_(c.comptes, {});
    comptes[a.pid] = { q: total, t: Date.now() };
  }
  var odoo = 'essai', erreur = '';
  if (mode === 'reel') {
    var arts = {}; arts[a.pid] = a;
    try { var an = lacEcrire_(LAC_LOC, [{ pid: a.pid, total: total, ids: a.ids }], m, arts); odoo = an.length ? 'anomalie' : 'envoye'; erreur = an.join(' ; '); }
    catch (e) { throw new Error('Odoo ne répond pas : rien n\'est confirmé, réessaie (' + (e.message || e) + ')'); }
  }
  if (trouve) majLigne_('LacComptages', 'id', c.id, { comptes: lacTexte_(comptes) });
  ajouter_('LacIntrouvables', { id: Utilities.getUuid(), date: new Date().toISOString(), par: m.nom, tour: a.tour, mode: mode, pid: a.pid, ref: a.ref, nom: a.nom.slice(0, 100),
    type: trouve ? 'trouve' : 'zero', zone: z ? z.nom : '', q: total, odoo_q: a.q, valeur: Math.round((total - a.q) * a.cout * 1000) / 1000, odoo: odoo, erreur: erreur });
  var reste = liste.filter(function (x) { return x.pid !== a.pid; });
  setReglage_('lac_introuvables', mode + ':' + a.tour + ':' + reste.length);
  return { restants: reste.map(function (x) { return x.pid; }) };
}

/* ===================== Inventaire tournant : « Produits à compter » ===================== */

// Choix de Fares (22/12/2026) : 4 listes par an à partir de janvier 2027, selon les ventes du Lac ; pas de liste en août (séance unique) ni en décembre (inventaire total les 30 et 31, dès 2026).
var LAC_TOUR_DEBUT = '2027-01-01', LAC_TOUR_MOIS = 3, LAC_TOTAL = ['-12-30', '-12-31'];
var LAC_TOUR_PERIODES = [['01-01', '03-31'], ['04-01', '05-31'], ['06-01', '09-30'], ['10-01', '11-30']];

/** Période en cours : { cle, i, debut, limite, reste, pause } ; null avant le démarrage et en décembre. */
function lacPeriode_(now) {
  var j = Utilities.formatDate(now, TZ, 'yyyy-MM-dd'), an = j.slice(0, 4), md = j.slice(5);
  if (j < LAC_TOUR_DEBUT) return null;
  for (var i = 0; i < 4; i++) {
    var p = LAC_TOUR_PERIODES[i];
    if (md >= p[0] && md <= p[1]) return { cle: an + '-' + (i + 1), i: i, debut: an + '-' + p[0], limite: an + '-' + p[1], reste: joursEntre_(j, an + '-' + p[1]), pause: md.slice(0, 2) === '08' };
  }
  return null;
}

/**
 * Produits à compter : les meilleures ventes (80 % du montant) à chaque liste, les moyennes (15 % suivants) une liste sur 2,
 * les faibles (le reste, y compris sans vente) une liste sur 4. Le groupe vient du numéro de l'article : il ne change pas d'une liste à l'autre.
 */
function lacTourChoix_(pids, ventes, i) {
  var v = function (p) { return Math.max(0, ventes[p] || 0); };
  var l = pids.slice().sort(function (a, b) { return v(b) - v(a) || a - b; }), total = 0, cumul = 0, r = [];
  l.forEach(function (p) { total += v(p); });
  l.forEach(function (p) {
    var c = !v(p) ? 'faible' : cumul < total * 0.8 ? 'fort' : cumul < total * 0.95 ? 'moyen' : 'faible';
    cumul += v(p);
    if (c === 'fort' || p % (c === 'moyen' ? 2 : 4) === i % (c === 'moyen' ? 2 : 4)) r.push({ pid: p, classe: c });
  });
  return r;
}
/** Ventes confirmées du Lac par article, en TND. Lignes de commande : la clé du dépôt n'a pas accès au rapport des ventes. */
function lacVentes_(now) {
  var d = new Date(now); d.setMonth(d.getMonth() - LAC_TOUR_MOIS);
  var r = {};
  odoo_('sale.order.line', 'formatted_read_group', [[['order_id.warehouse_id', '=', 2], ['order_id.state', '=', 'sale'],
    ['order_id.date_order', '>=', d.toISOString().replace('T', ' ').slice(0, 19)], ['product_id', '!=', false]]], { groupby: ['product_id'], aggregates: ['price_subtotal:sum'] })
    .forEach(function (x) { r[m2o_(x.product_id)] = Number(x['price_subtotal:sum'] || 0); });
  return r;
}
function lacTourLignes_(p, mode) { return lire_('LacTournant').filter(function (x) { return x.periode === p.cle && x.mode === mode; }); }
/** Liste de la période, choisie une seule fois puis figée. */
function lacTourListe_(p) {
  var mode = lacMode_(), l = lacTourLignes_(p, mode);
  if (l.length) return l;
  var stock = lacStock_(LAC_LOC), pids = Object.keys(stock).filter(function (k) { return stock[k].q !== 0; }).map(Number), arts = lacArticles_(pids);
  pids = pids.filter(function (k) { return arts[k] && arts[k].type === 'consu'; });
  var choix = lacTourChoix_(pids, lacVentes_(hNow_()), p.i);
  // Deux téléphones au même instant : seul le premier écrit la liste.
  if (!lacTourLignes_(p, mode).length) majLot_('LacTournant', 'cle', choix.map(function (x) { return { cle: p.cle + ':' + mode + ':' + x.pid, periode: p.cle, mode: mode, pid: x.pid, classe: x.classe }; }));
  return lacTourLignes_(p, mode);
}
function lacTourEtat_(p, l) {
  return { faites: l.filter(function (x) { return x.date; }).length, total: l.length, limite: p.limite, reste: p.reste, pause: p.pause };
}
/** Compteur du bouton de l'accueil ; rien si Odoo ne répond pas (nouvel essai à la prochaine ouverture). */
function lacTourAccueil_() {
  var p = lacPeriode_(hNow_());
  if (!p) return null;
  if (p.pause) return { pause: true };
  try { var e = lacTourEtat_(p, lacTourListe_(p)); return e.total ? e : null; } catch (e) { return null; }
}
/** Nombre de produits en stock au Lac, INSSPA compris (affiché sur « Inventaire »), gardé 6 h ; null si Odoo ne répond pas. */
function lacNbProduits_() {
  var c = CacheService.getScriptCache(), n = Number(c.get('lac_nb_produits') || 0), vus = {};
  if (n) return n;
  try {
    odooLot_([demStock_(LAC_LOC), demStock_(LAC_INSSPA)]).forEach(function (x) { var s = stockDe_(lu_(x)); Object.keys(s).forEach(function (p) { if (s[p].q !== 0) vus[p] = true; }); });
    n = Object.keys(vus).length; c.put('lac_nb_produits', String(n), 21600);
    return n || null;
  } catch (e) { return null; }
}
/** Zones de l'inventaire total d'une année : comptée = un comptage terminé le 30 ou le 31 décembre, dans le mode donné. */
function lacTotalZones_(lignes, mode, an) {
  var d = an + LAC_TOTAL[0], f = an + LAC_TOTAL[1], vu = {};
  lignes.forEach(function (c) {
    if (c.statut !== 'termine' || c.mode !== mode || !c.fin) return;
    var j = Utilities.formatDate(new Date(c.fin), TZ, 'yyyy-MM-dd');
    if (j >= d && j <= f) vu[c.zone] = c;
  });
  return lacZones_().map(function (z) { return { k: z.k, nom: z.nom, fait: !!vu[z.k], par: vu[z.k] ? String(vu[z.k].noms || vu[z.k].par || '') : '' }; });
}
/** Décembre : inventaire total, toutes les zones les 30 et 31. Une zone comptée plus tôt dans le mois ne compte pas. Dès décembre 2026 (Fares, 24/12/2026). */
function lacTotalAnnee_(lignes, mode) {
  var j = Utilities.formatDate(hNow_(), TZ, 'yyyy-MM-dd'), an = j.slice(0, 4);
  if (j.slice(5, 7) !== '12') return null;
  var z = lacTotalZones_(lignes, mode, an);
  return { faites: z.filter(function (x) { return x.fait; }).length, total: z.length, debut: an + LAC_TOTAL[0], limite: an + LAC_TOTAL[1], reste: joursEntre_(j, an + LAC_TOTAL[1]) };
}

/* ===================== Dates du Lac par mail (Fares, 24/12/2026) ===================== */

// À 7 h (haccpQuotidien) : rappel avant chaque date, bilan le lendemain de la limite. Boîte partagée : jamais le lien de la page admin.
var LAC_DATES_A = 'contact@ejem.tn';
var LAC_DATES_TOTAL = [3, 1];    // inventaire total : jours avant le 30 décembre
var LAC_DATES_LISTE = [14, 3];   // « Produits à compter » : jours avant la date limite, si la liste n'est pas finie
var LAC_DATES_BILAN = 7;         // un bilan manqué (déclencheur en panne) est rattrapé jusqu'à 7 jours après la limite
var LAC_DATES_NOMS = 40;         // produits en retard nommés dans le bilan d'une liste

function lacJourMois_(j) { var d = Number(j.slice(8, 10)); return (d === 1 ? '1er' : d) + ' ' + MOIS_FR[Number(j.slice(5, 7)) - 1]; }
function lacDansJours_(n) { return n === 1 ? 'demain' : 'dans ' + n + ' jours'; }
/** Étape de rappel du jour : le plus petit seuil pas encore dépassé, donc un matin manqué est rattrapé le lendemain ; 0 hors rappel. */
function lacEtape_(avant, seuils) { var k = 0; seuils.forEach(function (x) { if (avant >= 1 && avant <= x && (!k || x < k)) k = x; }); return k; }
/** Un mail par date et par étape : les mails partis sont notés dans le réglage « lac_dates_faits » (24 derniers). */
function lacDatesEnvoyer_(id, sujet, corps) {
  var faits = String(reglage_('lac_dates_faits', '')).split(',').filter(Boolean), essai = lacEssai_();
  if (faits.indexOf(id) >= 0) return false;
  MailApp.sendEmail({ to: LAC_DATES_A, name: 'EJEM Inventaire Lac', subject: (essai ? '[ESSAI] ' : '') + 'Magasin Lac – ' + sujet,
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:720px">' + corps + '</div>' });
  faits.push(id); setReglage_('lac_dates_faits', faits.slice(-24).join(','));
  return true;
}
/** Inventaire total de l'année a : rappels avant le 30 décembre, bilan à partir du 1er janvier. */
function lacDatesTotal_(j, a) {
  var avant = joursEntre_(j, a + LAC_TOTAL[0]), apres = joursEntre_(a + LAC_TOTAL[1], j), k = lacEtape_(avant, LAC_DATES_TOTAL), mode = lacMode_(), essai = mode === 'essai';
  if (k) {
    var z = lacZones_(), n = lacNbProduits_();
    return lacDatesEnvoyer_('total-' + a + '-r' + k, 'inventaire total les 30 et 31 décembre : ' + lacDansJours_(avant),
      '<p>L\'inventaire total du magasin Lac a lieu les <b>30 et 31 décembre ' + a + '</b>, ' + lacDansJours_(avant) + '.</p>' +
      '<p>À compter : les <b>' + z.length + ' zones</b>' + (n ? ', soit ' + n + ' produits en stock' : '') + '.</p><ul>' + z.map(function (x) { return '<li>' + esc_(x.nom) + '</li>'; }).join('') + '</ul>' +
      '<p>Dans l\'appli EJEM Stock, le bouton « Inventaire » du Lac affiche le compteur. Une zone comptée avant le 30 ne compte pas : elle est à recompter le 30 ou le 31.</p>' +
      (essai ? '<p><b style="color:#c0392b">Le Lac est en mode ESSAI</b> : les quantités comptées ne seront pas envoyées dans Odoo. Pour qu\'elles y soient remplies, passer en RÉEL avant le 30 : page admin › Magasin Lac › Zones et accès › Mode du Lac.</p>' :
        '<p>Le Lac est en mode RÉEL : chaque zone terminée remplit la quantité comptée dans Odoo, à vérifier puis « Appliquer ».</p>') +
      '<p>Le bilan arrivera ici le 1er janvier à 7 h : zones comptées et zones en retard.</p>');
  }
  if (apres < 1 || apres > LAC_DATES_BILAN) return false;
  var zs = lacTotalZones_(lire_('LacComptages'), mode, a), ok = zs.filter(function (x) { return x.fait; }).length, retard = zs.length - ok;
  var compte = ok + (ok > 1 ? ' zones comptées' : ' zone comptée') + ' sur ' + zs.length, td = '<td style="border:1px solid #ccc;padding:4px 8px">', rouge = '<td style="border:1px solid #ccc;padding:4px 8px;color:#c0392b">';
  return lacDatesEnvoyer_('total-' + a + '-bilan', 'bilan de l\'inventaire total des 30 et 31 décembre : ' + compte + (retard ? ', ' + retard + ' en retard' : ''),
    '<p>Inventaire total du magasin Lac des 30 et 31 décembre ' + a + ' : <b>' + compte + '</b>.</p>' +
    '<table style="border-collapse:collapse">' + zs.map(function (x) { return '<tr>' + td + esc_(x.nom) + '</td>' + (x.fait ? td + 'Comptée' : rouge + 'En retard') + '</td>' + td + esc_(x.par) + '</td></tr>'; }).join('') + '</table>' +
    (retard ? '<p>Les zones en rouge restent à compter : dans l\'appli EJEM Stock, bouton « Inventaire » du Lac.</p>' : '') +
    (essai ? '<p>Mode ESSAI : rien n\'a été envoyé dans Odoo.</p>' : '<p>Les quantités sont dans Odoo : Inventaire > Opérations > Ajustements > Inventaire physique, à vérifier puis « Appliquer ».</p>'));
}
/** Liste « Produits à compter » i de l'année an : rappels avant sa limite si elle n'est pas finie, bilan le lendemain. */
function lacDatesListe_(now, j, an, i) {
  var limite = an + '-' + LAC_TOUR_PERIODES[i][1], cle = an + '-' + (i + 1), nom = lacJourMois_(limite), avant = joursEntre_(j, limite), k = lacEtape_(avant, LAC_DATES_LISTE), essai = lacEssai_();
  if (limite < LAC_TOUR_DEBUT) return false;
  if (k) {
    var p = lacPeriode_(now), e;
    if (!p || p.cle !== cle || p.pause) return false;
    try { e = lacTourEtat_(p, lacTourListe_(p)); } catch (x) { return false; }   // Odoo ne répond pas : nouvel essai demain
    if (!e.total || e.faites >= e.total) return false;
    return lacDatesEnvoyer_('liste-' + cle + '-r' + k, 'produits à compter avant le ' + nom + ' : reste ' + (e.total - e.faites) + ' sur ' + e.total + ', ' + lacDansJours_(avant),
      '<p>La liste « Produits à compter » du magasin Lac est à finir avant le <b>' + nom + ' ' + an + '</b>, ' + lacDansJours_(avant) + '.</p>' +
      '<p><b>Reste ' + (e.total - e.faites) + ' sur ' + e.total + '</b> (' + e.faites + ' déjà comptés).</p>' +
      '<p>Dans l\'appli EJEM Stock : bouton « Produits à compter » du Lac, qui affiche le compteur.</p>' + (essai ? '<p>Mode ESSAI : rien n\'est envoyé dans Odoo.</p>' : '') +
      '<p>Le bilan arrivera ici le lendemain de la date limite, à 7 h.</p>');
  }
  if (avant > -1 || avant < -LAC_DATES_BILAN) return false;
  var l = lacTourLignes_({ cle: cle }, lacMode_()), rang = { fort: 0, moyen: 1 };
  if (!l.length) return false;
  var manque = l.filter(function (x) { return !x.date; }).sort(function (x, y) { return (rang[x.classe] === undefined ? 2 : rang[x.classe]) - (rang[y.classe] === undefined ? 2 : rang[y.classe]); });
  var ok = l.length - manque.length, noms = {}, vus = manque.slice(0, LAC_DATES_NOMS);
  try { noms = lacArticles_(vus.map(function (x) { return Number(x.pid); })); } catch (x) { /* Odoo ne répond pas : bilan sans les noms */ }
  var liste = vus.map(function (x) { var a = noms[x.pid]; return a ? '<li>' + esc_((a.ref ? a.ref + ' – ' : '') + a.nom) + '</li>' : ''; }).join('');
  return lacDatesEnvoyer_('liste-' + cle + '-bilan', 'bilan des produits à compter avant le ' + nom + ' : ' + ok + (ok > 1 ? ' comptés' : ' compté') + ' sur ' + l.length + (manque.length ? ', ' + manque.length + ' en retard' : ''),
    '<p>Liste « Produits à compter » du magasin Lac, à finir avant le ' + nom + ' ' + an + ' : <b>' + ok + (ok > 1 ? ' produits comptés' : ' produit compté') + ' sur ' + l.length + '</b>.</p>' +
    (manque.length ? '<p><b style="color:#c0392b">' + manque.length + (manque.length > 1 ? ' produits n\'ont pas été comptés' : ' produit n\'a pas été compté') + '</b> avant la date limite' +
      (liste ? ', les meilleures ventes d\'abord :</p><ul>' + liste + '</ul>' + (manque.length > vus.length ? '<p>… et ' + (manque.length - vus.length) + ' autres.</p>' : '') : '. Leurs noms n\'ont pas pu être lus dans Odoo ce matin.</p>') : '') +
    (i < 3 ? '<p>La liste suivante a démarré : elle est à finir avant le ' + lacJourMois_(an + '-' + LAC_TOUR_PERIODES[i + 1][1]) + '.</p>' : '<p>Pas de liste en décembre : inventaire total les 30 et 31 décembre.</p>') +
    (essai ? '<p>Mode ESSAI : rien n\'a été envoyé dans Odoo.</p>' : ''));
}
/** Lancé chaque matin : renvoie les mails partis, [] le plus souvent. */
function lacDatesMail_(now) {
  var j = Utilities.formatDate(now, TZ, 'yyyy-MM-dd'), an = Number(j.slice(0, 4)), fait = [];
  [an, an - 1].forEach(function (a) { if (lacDatesTotal_(j, a)) fait.push('total-' + a); });
  LAC_TOUR_PERIODES.forEach(function (p, i) { if (lacDatesListe_(now, j, an, i)) fait.push('liste-' + an + '-' + (i + 1)); });
  return fait;
}
function lacTourOuverte_() {
  var p = lacPeriode_(hNow_());
  if (!p) throw new Error('Pas de liste de produits en ce moment : utilise « Inventaire »');
  if (p.pause) throw new Error('Pause en août : la liste reprend le 1er septembre');
  return p;
}
function lacTourVue_() {
  var p = lacTourOuverte_(), l = lacTourListe_(p), mode = lacMode_(), der = {}, r = lacTourEtat_(p, l);
  lire_('LacTournant').forEach(function (x) { if (x.mode === mode && x.date && x.periode !== p.cle && (der[x.pid] || '') < x.date) der[x.pid] = x.date; });
  r.mode = mode;
  r.produits = l.map(function (x) { return { pid: Number(x.pid), q: x.date ? Number(x.q) : null, par: x.date ? prenom_(x.par) : '', der: (der[x.pid] || '').slice(0, 10) }; });
  return r;
}
/** Un produit compté dans tout le magasin. En écart : recompté une fois, sans dire pourquoi avec des chiffres ; le 2e comptage est gardé. */
function lacTourCompter_(m, q) {
  var p = lacTourOuverte_(), mode = lacMode_(), pid = parseInt(q.pid, 10), n = Math.round(Number(q.q) * 1000) / 1000;
  var x = lacTourLignes_(p, mode).filter(function (y) { return Number(y.pid) === pid; })[0];
  if (!x) throw new Error('Ce produit n\'est plus dans la liste : reviens à la liste');
  if (q.q === null || q.q === undefined || !isFinite(n) || n < 0 || n > 9999999) throw new Error('Tape la quantité');
  if (!n && !q.zero) throw new Error('Confirme 0 avant d\'enregistrer');
  var lot = odooLot_([demStock_(LAC_LOC), demArticles_([pid])]), s = stockDe_(lu_(lot[0]))[pid] || { q: 0, ids: [] }, ecart = Math.round((n - s.q) * 1000) / 1000;
  if (ecart && !(q.second && x.q1 !== '')) { majLigne_('LacTournant', 'cle', x.cle, { q1: n }); return { recompter: true }; }
  var arts = articlesLus_(lot[1], [pid]), odoo = 'essai', erreur = '';
  if (mode === 'reel') {
    try { var an = lacEcrire_(LAC_LOC, [{ pid: pid, total: n, ids: s.ids }], m, arts); odoo = an.length ? 'anomalie' : 'envoye'; erreur = an.join(' ; ').slice(0, 2000); }
    catch (e) { throw new Error('Odoo ne répond pas : rien n\'est enregistré, réessaie (' + (e.message || e) + ')'); }
  }
  majLigne_('LacTournant', 'cle', x.cle, { q: n, odoo_q: s.q, valeur: Math.round(ecart * ((arts[pid] || {}).cout || 0) * 1000) / 1000, par: m.nom, date: hNow_().toISOString(), odoo: odoo, erreur: erreur });
  return lacTourVue_();
}
/** Page admin : avancement de la liste et derniers écarts. */
function adminLacTour_() {
  var p = lacPeriode_(hNow_()), mode = lacMode_(), r = { periode: null, erreur: '', ecarts: [], sansEcart: 0 };
  if (!p) return r;
  var l = lacTourLignes_(p, mode);
  if (!l.length && !p.pause) { try { l = lacTourListe_(p); } catch (e) { r.erreur = String(e.message || e); } }
  r.periode = lacTourEtat_(p, l); r.periode.debut = p.debut;
  var ec = l.filter(function (x) { return x.date && (Number(x.q) !== Number(x.odoo_q) || x.erreur); }), arts = {};
  r.sansEcart = r.periode.faites - ec.length;
  try { arts = lacArticles_(ec.map(function (x) { return Number(x.pid); })); } catch (e) { /* références absentes : le numéro suffit */ }
  r.ecarts = ec.sort(function (a, b) { return Math.abs(b.valeur) - Math.abs(a.valeur); }).map(function (x) {
    var a = arts[x.pid] || {}; return { ref: a.ref || x.pid, nom: a.nom || '', q: Number(x.q), odoo: Number(x.odoo_q), valeur: Number(x.valeur || 0), par: x.par, date: x.date, erreur: x.erreur };
  });
  return r;
}

/* ===================== PDF et mail ===================== */

function lacPdf_(c, lignes, ec, nbRec, controle) {
  var essai = c.mode !== 'reel';
  var cols = [['Réf.', function (l) { return l.ref; }], ['Article', function (l) { return l.nom; }], ['Compté dans la zone', function (l) { return nb_(l.zone); }],
    ['Total compté', function (l) { return nb_(l.total); }], ['Stock Odoo', function (l) { return nb_(l.odoo); }],
    ['Écart', function (l) { return (l.ecart > 0 ? '+' : '') + nb_(l.ecart); }], ['Note', function (l) { return l.note; }]];
  var odoo = { essai: 'Mode ESSAI : rien envoyé dans Odoo.', envoye: 'Quantités envoyées dans Odoo (colonne « Compté »), à appliquer par la direction. Contrôle après envoi : conforme.',
    anomalie: 'Quantités envoyées dans Odoo, mais le contrôle après envoi a trouvé des différences (ci-dessous) : ne pas « Appliquer » ces articles avant vérification.',
    erreur: 'ÉCHEC de l\'envoi dans Odoo : ' + (c.erreur || '') }[c.odoo] || '';
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('inventaire', c.par, essai) + '</style></head><body>' + bandeauEssai_(essai) +
    '<h1>Magasin Lac – ' + esc_(c.zone_nom) + '</h1><p>Inventaire n° ' + esc_(c.id) + ' · emplacement Odoo ' + (Number(c.loc) === LAC_INSSPA ? 'LAC/SHOWROOM LAC/INSSPA' : 'LAC/SHOWROOM LAC') + '</p>' +
    '<p><span class="k"><b>Compté par :</b> ' + esc_(c.noms || c.par) + '</span><span class="k"><b>Début :</b> ' + dateFr_(c.debut) + '</span><span class="k"><b>Fin :</b> ' + dateFr_(c.fin) + '</span></p>' +
    '<p><span class="k"><b>Articles comptés :</b> ' + lignes.length + '</span><span class="k"><b>Sans écart :</b> ' + (lignes.length - ec.length) + '</span><span class="k"><b>Recomptés :</b> ' + nbRec + '</span></p>' +
    '<p>' + esc_(odoo) + ' Quantités en unités Odoo. « Total compté » additionne toutes les zones où l\'article a été compté.</p>' +
    (controle.length ? '<h2 style="color:#c0392b">Contrôle Odoo après envoi (' + controle.length + ')</h2><ul>' + controle.map(function (a) { return '<li>' + esc_(a) + '</li>'; }).join('') + '</ul>' : '') +
    tableau_('Écarts', ec, cols, '#c0392b') + (ec.length ? '' : '<h2 style="color:#017E84">Aucun écart.</h2>') +
    tableau_('Tous les articles comptés', lignes, cols, '#714B67') + '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'lac.html').getAs('application/pdf').setName(c.id + (essai ? '-ESSAI' : '') + '.pdf');
}
function lacMail_(c, lignes, ec, controle, pdf) {
  var dest = reglage_('lac_destinataires', LAC_DESTINATAIRES);
  if (!dest) return;
  var essai = c.mode !== 'reel', x = { to: dest, name: 'EJEM Inventaire Lac',
    subject: (essai ? '[ESSAI] ' : controle.length || c.odoo === 'erreur' ? 'ANOMALIE – ' : '') + 'Magasin Lac – ' + c.zone_nom + ' – ' + c.par + ' – ' + lignes.length + ' article(s), ' + ec.length + ' écart(s)',
    htmlBody: '<p><b>' + esc_(c.zone_nom) + '</b> du magasin Lac comptée par <b>' + esc_(c.noms || c.par) + '</b>, terminée le ' + dateFr_(c.fin) + '.</p><p>' + lignes.length + ' article(s) compté(s), ' + ec.length + ' avec un écart.</p><p>' +
      (essai ? 'Mode ESSAI : rien n\'a été envoyé dans Odoo.' : c.odoo === 'erreur' ? '<b style="color:#c0392b">L\'envoi dans Odoo a échoué</b> : ' + esc_(c.erreur) + '. À renvoyer depuis la page admin, onglet Magasin Lac.' :
        'Les quantités sont dans Odoo : Inventaire > Opérations > Ajustements > Inventaire physique, à vérifier puis « Appliquer ».') + '</p>' +
      (controle.length ? '<p><b style="color:#c0392b">Ne pas « Appliquer » avant vérification :</b></p><ul>' + controle.map(function (a) { return '<li>' + esc_(a) + '</li>'; }).join('') + '</ul>' : '') +
      '<p>' + (pdf ? 'Le détail est dans le PDF joint.' : 'Le PDF n\'a pas pu être créé.') + '</p>' + alerteCle_() };
  if (pdf) x.attachments = [pdf];
  MailApp.sendEmail(x);
}

/* ===================== Administration (onglet « Magasin Lac ») ===================== */

function adminLac(cle) {
  admin_(cle);
  var l = lire_('LacComptages'), mode = lacMode_(), der = lacDerniers_(l, mode), mois = {}, regarder = [];
  var cumul = function (iso, zone, n, ok, v) {
    var m = moisDe_(iso), x = mois[m] = mois[m] || {}, z = x[zone] = x[zone] || { n: 0, ok: 0, plus: 0, moins: 0 };
    z.n += n; z.ok += ok; if (v > 0) z.plus += v; else z.moins += v;
  };
  lire_('LacSignaux').forEach(function (s) { if (s.vu !== 'oui') regarder.push({ type: 'code', id: s.id, date: s.date, ref: s.ref, texte: 'Code inconnu : ' + s.code, zone: s.zone, par: s.par }); });
  var invs = l.filter(function (c) { return c.statut !== 'annule'; }).map(function (c) {
    var r = lacJson_(c.recap, null);
    if (c.statut === 'termine' && r) {
      if (c.mode === mode) { cumul(c.fin, c.zone_nom, r.n, r.ok, r.plus); cumul(c.fin, c.zone_nom, 0, 0, r.moins); }
      if (c.notes_vu !== 'oui') (r.notes || []).forEach(function (n) { regarder.push({ type: 'note', id: c.id, date: c.fin, ref: n[0], texte: n[1], zone: c.zone_nom, par: c.par }); });
    }
    return { id: c.id, zone: c.zone_nom, par: c.noms || c.par, debut: c.debut, fin: c.fin, statut: c.statut, mode: c.mode, odoo: c.odoo, erreur: c.erreur, pdf: !!c.pdf_id,
      n: r ? r.n : Object.keys(lacJson_(c.comptes, {})).length, ecarts: r ? r.n - r.ok : null, valeur: r ? r.plus + r.moins : null };
  }).reverse().slice(0, 100);
  var intr = lire_('LacIntrouvables');
  intr.forEach(function (x) { if (x.mode === mode && x.type) cumul(x.date, 'Articles introuvables', 1, 0, Number(x.valeur || 0)); });
  var attente = null;
  try {
    attente = { magasin: 0, insspa: 0 };
    odoo_('stock.quant', 'search_read', [[['location_id', 'in', [LAC_LOC, LAC_INSSPA]], ['inventory_quantity_set', '=', true]]], { fields: ['location_id', 'product_id'] })
      .forEach(function (x) { attente[m2o_(x.location_id) === LAC_INSSPA ? 'insspa' : 'magasin']++; });
  } catch (e) { attente = null; }
  return {
    mode: mode, destinataires: reglage_('lac_destinataires', LAC_DESTINATAIRES), attente: attente, regarder: regarder.sort(function (a, b) { return a.date < b.date ? 1 : -1; }), inventaires: invs,
    mois: Object.keys(mois).sort().reverse().slice(0, 12).map(function (m) { return { mois: m, libelle: moisFr_(m), zones: mois[m] }; }),
    introuvables: intr.reverse().slice(0, 50).map(function (x) { return { date: x.date, par: x.par, ref: x.ref, nom: x.nom, type: x.type, zone: x.zone, q: Number(x.q || 0), odoo: Number(x.odoo_q || 0), valeur: Number(x.valeur || 0), mode: x.mode, erreur: x.erreur }; }),
    zones: lacZones_().map(function (z) {
      var c = l.filter(function (x) { return x.zone === z.k && lacOuverte_(x); })[0];
      return { k: z.k, nom: z.nom, fixe: z.loc !== LAC_LOC, dernier: der[z.k] ? der[z.k].fin : '', enCours: c ? { id: c.id, par: c.par, statut: c.statut, maj: c.maj } : null };
    }),
    tournant: adminLacTour_(),
    lien: PAGE_ADMIN.replace(/admin\.html$/, '') + '#tel=' + cleTel_()
  };
}
function adminLacReglages(cle, x) {
  admin_(cle);
  if (x.mode === 'essai' || x.mode === 'reel') setReglage_('lac_mode', x.mode);
  if (x.destinataires !== undefined) setReglage_('lac_destinataires', String(x.destinataires).trim());
  if (x.zones) {
    var noms = {}, cles = {}, l = x.zones.map(function (z) { return { k: String(z.k || '').trim(), nom: String(z.nom || '').trim().slice(0, 40) }; }).filter(function (z) { return z.nom; });
    if (!l.length) throw new Error('Il faut au moins une zone');
    l.forEach(function (z) {
      if (noms[norm_(z.nom)] || norm_(z.nom) === 'insspa') throw new Error('Deux zones ont le même nom : ' + z.nom);
      noms[norm_(z.nom)] = true;
      if (!/^[A-Z0-9]{1,12}$/i.test(z.k) || z.k === 'INSSPA') z.k = 'Z' + Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase();
      cles[z.k] = true;
    });
    lire_('LacComptages').forEach(function (c) { if (lacOuverte_(c) && c.zone !== 'INSSPA' && !cles[c.zone]) throw new Error(c.zone_nom + ' : comptage en cours, zone à supprimer après sa fin'); });
    setReglage_('lac_zones', JSON.stringify(l));
  }
  return adminLac(cle);
}
/** Petites actions de l'onglet : vu, libérer, annuler, renvoyer, importer l'équipe, nouveau lien des téléphones. */
function adminLacAction(cle, quoi, id) {
  admin_(cle);
  var c = id && trouver_('LacComptages', 'id', id);
  if (quoi === 'code') majLigne_('LacSignaux', 'id', id, { vu: 'oui' });
  else if (quoi === 'note') majLigne_('LacComptages', 'id', id, { notes_vu: 'oui' });
  else if (quoi === 'importer') importerLac_();
  else if (quoi === 'lien') PropertiesService.getScriptProperties().deleteProperty('TEL_KEY');
  else if (quoi === 'liberer' || quoi === 'annuler') {
    if (!c || !lacOuverte_(c)) throw new Error('Cette zone n\'est plus en cours');
    if (quoi === 'annuler') majLigne_('LacComptages', 'id', id, { statut: 'annule', fin: new Date().toISOString() });
    else majLigne_('LacComptages', 'id', id, { maj: new Date(Date.now() - (PAUSE_MIN + 1) * 60000).toISOString() });
  } else if (quoi === 'renvoyer') {
    if (!c || c.statut !== 'termine' || c.mode !== 'reel' || c.odoo !== 'erreur') throw new Error('Rien à renvoyer pour cette zone');
    lacCloturer_(trouver_('Magasiniers', 'id', c.par_id), c, lacJson_(c.comptes, {}), Number(lacJson_(c.recap, {}).rec || 0));
  } else throw new Error('Action inconnue');
  return adminLac(cle);
}
function adminLacDetail(cle, id) {
  admin_(cle);
  var c = trouver_('LacComptages', 'id', id);
  if (!c) throw new Error('Inventaire introuvable');
  return { id: c.id, zone: c.zone_nom, recap: lacJson_(c.recap, null) };
}
function adminLacPdf(cle, id) {
  admin_(cle);
  var c = trouver_('LacComptages', 'id', id);
  if (!c || !c.pdf_id) throw new Error('Pas de PDF pour ce comptage');
  var b = DriveApp.getFileById(c.pdf_id).getBlob();
  return { nom: b.getName() || (c.id + '.pdf'), base64: Utilities.base64Encode(b.getBytes()) };
}
