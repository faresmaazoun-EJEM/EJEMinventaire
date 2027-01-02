/**
 * EJEM Stock – inventaire du magasin Lac par l'équipe showroom, et connexion par visage (Lac et dépôt).
 * Choix de Fares (21-22/12/2026) :
 *  - l'équipe Lac ne voit que le Lac, le dépôt ne voit pas le Lac ; données dans leurs propres onglets (Lac…) ;
 *  - 5 zones sur LAC/SHOWROOM LAC (A1 et A2 réunies depuis le 01/01/2027) + INSSPA à part ; comptage à l'aveugle, en unités Odoo, portes fermées ;
 *  - un article compté dans 2 zones : les quantités s'additionnent, sans rien demander ;
 *  - article en écart : recompté une fois, sans montrer l'écart, puis la zone part dans Odoo (colonne « Compté » seulement) ;
 *  - jamais de 0 envoyé, sauf « Confirmer 0 » article par article quand les 6 zones sont comptées ;
 *  - mode essai / réel séparé du dépôt ; PDF par zone à emballages@ejem.tn seulement.
 */

var LAC_LOC = 21, LAC_INSSPA = 31, LAC_APP1 = 40;        // emplacements Odoo LAC/SHOWROOM LAC, et ses sous-emplacements INSSPA et APP1
var LAC_EMPLOYES = [2, 4, 9, 10, 11, 15, 16];        // fiches employé Odoo de l'équipe Lac (liste nominative)
var LAC_ZONES_DEFAUT = [
  { k: 'AG', nom: 'Zone A' }, { k: 'BG', nom: 'Zone B1' },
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
  l = l && l.length ? l : LAC_ZONES_DEFAUT;
  // A1 (AG) et A2 (AD) sont une seule zone depuis janvier 2027 ; leurs anciens comptages restent dans l'historique.
  if (l.some(function (z) { return z.k === 'AG'; }) && l.some(function (z) { return z.k === 'AD'; })) l = l.filter(function (z) { return z.k !== 'AD'; }).map(function (z) { return z.k === 'AG' ? { k: 'AG', nom: 'Zone A' } : z; });
  return l.map(function (z) { return { k: String(z.k), nom: String(z.nom), loc: LAC_LOC }; })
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
    // Un tour commencé il y a plus de 60 jours (inventaire de l'an dernier, même incomplet) ne se mélange pas au nouveau.
    if (t.debut && Date.now() - new Date(t.debut).getTime() > 60 * 86400000) t.complet = true;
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
var LAC_CHAMPS_ARTICLE = ['default_code', 'name', 'type', 'standard_price', 'barcode'];
function demArticles_(pids) { return ['product.product', 'read', [pids], { fields: LAC_CHAMPS_ARTICLE, context: { active_test: false } }]; }
/** Réponse de demArticles_ ; si Odoo l'a refusée (coût interdit au compte), relue comme avant, sans le coût. */
function articlesLus_(x, pids) { return x.e ? lacArticles_(pids) : articlesDe_(x.r); }
/** Nom, référence et coût des articles. */
function lacArticles_(pids) {
  var lire = function (ch) { return pids.length ? odoo_('product.product', 'read', [pids], { fields: ch, context: { active_test: false } }) : []; }, l;
  try { l = lire(LAC_CHAMPS_ARTICLE); } catch (e) { l = lire(['default_code', 'name', 'type', 'barcode']); }
  return articlesDe_(l);
}
function articlesDe_(l) {
  var r = {};
  l.forEach(function (p) { r[p.id] = { ref: p.default_code || '', nom: p.name || '', type: p.type, cout: Number(p.standard_price || 0), code: !!p.barcode }; });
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

/** Calcul final, envoi Odoo (mode réel) et enregistrement ; PDF et mail juste après. Sert aussi à renvoyer depuis l'admin. */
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
  var recap = { n: lignes.length, ok: lignes.length - ec.length, plus: Math.round(plus * 1000) / 1000, moins: Math.round(moins * 1000) / 1000, rec: nbRec,
    ecarts: ec.map(function (l) { return [l.pid, l.ref, l.nom.slice(0, 60), l.total, l.odoo, Math.round(l.ecart * l.cout * 1000) / 1000]; }),
    notes: lignes.filter(function (l) { return l.note; }).map(function (l) { return [l.ref, l.note]; }) };
  if (JSON.stringify(recap).length > LAC_CELLULE_MAX) recap.ecarts.forEach(function (x) { x[2] = ''; });
  if (JSON.stringify(recap).length > LAC_CELLULE_MAX) recap.ecarts = recap.ecarts.slice(0, 400);
  var ch = { statut: 'termine', fin: fin, maj: new Date().toISOString(), comptes: lacTexte_(comptes), recap: JSON.stringify(recap), odoo: odoo, erreur: erreur, envoi: '' };
  if (rec) ch.recomptes = lacTexte_(rec);
  majLigne_('LacComptages', 'id', c.id, ch);
  apresReponse_('lac', c.id, { lignes: lignes, rec: nbRec, controle: controle });
  return { odoo: odoo, n: lignes.length };
}
/** Le PDF et le mail de la zone, une minute après la réponse au téléphone (Fiabilite.gs). */
function suiteLac_(id, d, pdfDe) {
  var c = trouver_('LacComptages', 'id', id), ec = d.lignes.filter(function (l) { return Math.abs(l.ecart) > 0.0001; });
  lacMail_(c, d.lignes, ec, d.controle, pdfDe(function () { return lacPdf_(c, d.lignes, ec, d.rec, d.controle); }));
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

// Choix de Fares (01/01/2027) : une liste par mois, du 1er au 28 ; tout le magasin compté une fois par trimestre (28 mars, juin, septembre, décembre) ;
// les articles qui sortent souvent comptés chaque mois ; en janvier, tout ce qui n'a pas été compté fin décembre ou qui est en écart. Inventaire total les 30 et 31 décembre.
var LAC_TOUR_DEBUT = '2027-01-01', LAC_TOUR_JOUR = 28, LAC_TOTAL = ['-12-30', '-12-31'];
var LAC_SORTIES_MOIS = 3, LAC_SORTIES_MIN = 12;   // « sort souvent » : au moins 12 lignes de bons de livraison en 3 mois
var LAC_ALERTE_FOIS = 5;                          // quantité 5 fois plus grande ou plus petite qu'Odoo : « sacs ou pièces ? »

function lacMoisCle_(an, mois) { while (mois < 1) { mois += 12; an--; } while (mois > 12) { mois -= 12; an++; } return an + '-' + (mois < 10 ? '0' : '') + mois; }
/** Liste du mois : { cle, mois, pos (0 à 2 dans le trimestre), trim (clés des mois du trimestre), debut, limite, reste, ferme (après le 28), finTrim, suite } ; null avant le démarrage. */
function lacPeriodeDe_(cle, j) {
  var an = Number(cle.slice(0, 4)), mois = Number(cle.slice(5, 7)), pos = (mois - 1) % 3, t0 = mois - pos, limite = cle + '-' + LAC_TOUR_JOUR, reste = joursEntre_(j, limite);
  return { cle: cle, mois: mois, pos: pos, trim: [0, 1, 2].map(function (i) { return lacMoisCle_(an, t0 + i); }), debut: cle + '-01', limite: limite, reste: reste, ferme: reste < 0,
    finTrim: lacMoisCle_(an, t0 + 2) + '-' + LAC_TOUR_JOUR, avant: lacMoisCle_(an, mois - 1), suite: lacMoisCle_(an, mois + 1) + '-01' };
}
function lacPeriode_(now) {
  var j = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  return j < LAC_TOUR_DEBUT ? null : lacPeriodeDe_(j.slice(0, 7), j);
}

/**
 * Articles du mois. d = { stock: [pid en stock], sorties: {pid: nombre}, avant: lignes du mois précédent, trim: lignes du trimestre }.
 * Ordre : en retard, en écart le mois précédent, ceux qui sortent souvent, puis une part des autres (le reste du trimestre partagé entre les mois qui restent).
 */
function lacTourChoix_(d, pos) {
  var r = [], vu = {}, compte = {}, poser = function (pid, classe) { pid = Number(pid); if (!vu[pid]) { vu[pid] = true; r.push({ pid: pid, classe: classe }); } };
  d.avant.forEach(function (x) { if (!x.date) poser(x.pid, 'retard'); });
  d.avant.forEach(function (x) { if (lacEnEcart_(x)) poser(x.pid, 'ecart'); });
  d.stock.forEach(function (p) { if ((d.sorties[p] || 0) >= LAC_SORTIES_MIN) poser(p, 'souvent'); });
  d.trim.forEach(function (x) { if (x.date) compte[x.pid] = true; });
  var autres = d.stock.filter(function (p) { return !vu[p] && !compte[p]; }).sort(function (a, b) { return a - b; });
  autres.slice(0, Math.ceil(autres.length / (3 - pos))).forEach(function (p) { poser(p, 'autre'); });
  return r;
}
function lacEnEcart_(x) { return !!x.date && Number(x.q) !== Number(x.odoo_q); }
/** Janvier : articles en écart dans Odoo (quantité comptée pas encore appliquée) et articles en stock pas comptés depuis le 30 décembre. */
function lacTourJanvier_(quants, an) {
  var p = {}, depuis = (an - 1) + LAC_TOTAL[0], r = [];
  quants.forEach(function (x) {
    var k = m2o_(x.product_id), a = p[k] = p[k] || { q: 0, e: 0, mis: false, le: '' };
    a.q += Number(x.quantity || 0); a.le = String(x.last_count_date || '') > a.le ? String(x.last_count_date) : a.le;
    if (x.inventory_quantity_set) { a.mis = true; a.e += Number(x.inventory_diff_quantity || 0); }
  });
  Object.keys(p).map(Number).forEach(function (k) { if (p[k].mis && Math.abs(p[k].e) > 0.0001) r.push({ pid: k, classe: 'ecart' }); });
  Object.keys(p).map(Number).forEach(function (k) { if (!p[k].mis && Math.abs(p[k].q) > 0.0001 && p[k].le.slice(0, 10) < depuis) r.push({ pid: k, classe: 'jamais' }); });
  return r;
}
/** Nombre de lignes de bons de livraison par article, au Lac, sur les 3 mois avant le début de la liste. */
function lacSorties_(p) {
  var d = lacMoisCle_(Number(p.cle.slice(0, 4)), p.mois - LAC_SORTIES_MOIS) + '-01 00:00:00', r = {};
  odoo_('stock.move.line', 'formatted_read_group', [[['state', '=', 'done'], ['location_id', '=', LAC_LOC], ['location_dest_id.usage', '=', 'customer'], ['date', '>=', d], ['product_id', '!=', false]]],
    { groupby: ['product_id'], aggregates: ['__count'] }).forEach(function (x) { r[m2o_(x.product_id)] = Number(x.__count || 0); });
  return r;
}
function lacTourLignes_(p, mode) { return lire_('LacTournant').filter(function (x) { return x.periode === p.cle && x.mode === mode; }); }
/** Liste de la période, choisie une seule fois puis figée. */
function lacTourListe_(p) {
  var mode = lacMode_(), l = lacTourLignes_(p, mode);
  if (l.length) return l;
  // « type consu » : jamais de service dans la liste, même avec un stock dans Odoo.
  var quants = odoo_('stock.quant', 'search_read', [[['location_id', 'in', [LAC_LOC]]]], { fields: ['product_id', 'quantity', 'inventory_quantity_set', 'inventory_diff_quantity', 'last_count_date'] });
  var stock = stockDe_(quants), enStock = Object.keys(stock).filter(function (k) { return stock[k].q !== 0; }).map(Number), toutes = lire_('LacTournant').filter(function (x) { return x.mode === mode; });
  var avant = toutes.filter(function (x) { return x.periode === p.avant; }), vus = {};
  Object.keys(stock).concat(avant.map(function (x) { return x.pid; })).forEach(function (k) { vus[k] = true; });
  var arts = lacArticles_(Object.keys(vus).map(Number)), bien = function (k) { return !!arts[k] && arts[k].type === 'consu'; };
  enStock = enStock.filter(bien);
  var choix = (p.mois === 1 ? lacTourJanvier_(quants, Number(p.cle.slice(0, 4))) :
    lacTourChoix_({ stock: enStock, sorties: lacSorties_(p), avant: avant, trim: toutes.filter(function (x) { return p.trim.indexOf(x.periode) >= 0; }) }, p.pos)).filter(function (x) { return bien(x.pid); });
  // Deux téléphones au même instant : seul le premier écrit la liste.
  if (!lacTourLignes_(p, mode).length) {
    majLot_('LacTournant', 'cle', choix.map(function (x) { return { cle: p.cle + ':' + mode + ':' + x.pid, periode: p.cle, mode: mode, pid: x.pid, classe: x.classe }; }));
    setReglage_('lac_tour_total', p.cle + ':' + enStock.length);
  }
  return lacTourLignes_(p, mode);
}
function lacTourEtat_(p, l) {
  return { faites: l.filter(function (x) { return x.date; }).length, total: l.length, limite: p.limite, reste: p.reste, suite: p.suite };
}
/** Tour du magasin : articles différents comptés pendant le trimestre, sur le total en stock recalculé le 1er du mois. */
function lacTourTrimestre_(p) {
  var x = String(reglage_('lac_tour_total', '')).split(':'), mode = lacMode_(), vus = {}, total = Number(x[1] || 0);
  if (!total) return null;
  lire_('LacTournant').forEach(function (y) { if (y.mode === mode && y.date && p.trim.indexOf(y.periode) >= 0) vus[y.pid] = true; });
  return { faits: Math.min(total, Object.keys(vus).length), total: total, limite: p.finTrim };
}
/** Zone de chaque article et date, d'après le dernier comptage par zone : { pid: { k, le } }. A2 (AD) est dans la zone A (AG). */
function lacZonesArticles_(mode) {
  var d = lacDerniers_(lire_('LacComptages'), mode), noms = {}, r = {};
  lacZones_().forEach(function (z) { if (z.loc === LAC_LOC) noms[z.k] = z.nom; });
  Object.keys(d).forEach(function (k) {
    var z = k === 'AD' && !noms.AD ? 'AG' : k, c;
    if (!noms[z]) return;
    c = lacJson_(d[k].comptes, {});
    Object.keys(c).forEach(function (p) { var le = String(d[k].fin); if (c[p].q > 0 && (!r[p] || r[p].le < le)) r[p] = { k: z, nom: noms[z], le: le }; });
  });
  return r;
}
/** Compteur du bouton de l'accueil ; rien si Odoo ne répond pas (nouvel essai à la prochaine ouverture). */
function lacTourAccueil_() {
  var p = lacPeriode_(hNow_());
  if (!p) return null;
  try {
    // Après le 28, la liste est fermée : ce qui reste passe en tête de la liste suivante.
    var e = lacTourEtat_(p, p.ferme ? lacTourLignes_(p, lacMode_()) : lacTourListe_(p));
    if (p.ferme) e.ferme = true; else if (!e.total) return null;
    e.tour = lacTourTrimestre_(p);
    return e;
  } catch (e) { return null; }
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
var LAC_DATES_A = 'emballages@ejem.tn';   // contact@ en reçoit déjà une copie (Fares, 01/01/2027)
var LAC_DATES_TOTAL = [3, 1];    // inventaire total : jours avant le 30 décembre
var LAC_DATES_LISTE = [7, 2];    // « Produits à compter » : le 21 et le 26, si la liste n'est pas finie
var LAC_DATES_BILAN = 7;         // un bilan manqué (déclencheur en panne) est rattrapé jusqu'à 7 jours après la limite
var LAC_DATES_RESTE = 30;        // articles restants nommés dans les rappels du 21 et du 26
var LAC_DATES_NOMS = 10;         // plus gros écarts nommés dans le bilan d'une liste

function lacJourMois_(j) { var d = Number(j.slice(8, 10)); return (d === 1 ? '1er' : d) + ' ' + MOIS_FR[Number(j.slice(5, 7)) - 1]; }
function lacDansJours_(n) { return n === 1 ? 'demain' : 'dans ' + n + ' jours'; }
/** Étape de rappel du jour : le plus petit seuil pas encore dépassé, donc un matin manqué est rattrapé le lendemain ; 0 hors rappel. */
function lacEtape_(avant, seuils) { var k = 0; seuils.forEach(function (x) { if (avant >= 1 && avant <= x && (!k || x < k)) k = x; }); return k; }
/** Un mail par date et par étape : les mails partis sont notés dans le réglage « lac_dates_faits » (24 derniers). */
function lacDatesEnvoyer_(id, sujet, corps, pdf) {
  var faits = String(reglage_('lac_dates_faits', '')).split(',').filter(Boolean), essai = lacEssai_(), fini = /-fini$/.test(id), perso = reglage_('lac_mail_perso', '');
  if (faits.indexOf(id) >= 0 || (fini && !perso)) return false;
  // Boîte de la direction : dès que tout est compté ; sinon avec le bilan, quand le comptage est fermé.
  var a = fini ? perso : LAC_DATES_A + (perso && /-bilan$/.test(id) && faits.indexOf(id.replace(/bilan$/, 'fini')) < 0 ? ',' + perso : '');
  var x = { to: a, name: 'EJEM Inventaire Lac', subject: (essai ? '[ESSAI] ' : '') + 'Magasin Lac – ' + sujet,
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:720px">' + corps + '</div>' };
  if (pdf) { x.attachments = [pdf]; try { enregistrerPdf_(pdf); } catch (e) { /* gardé au moins dans le mail */ } }
  MailApp.sendEmail(x);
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
    (retard ? '<p>Les articles non comptés sont dans la liste « Produits à compter » de janvier.</p>' : '') +
    (essai ? '<p>Mode ESSAI : rien n\'a été envoyé dans Odoo.</p>' : '<p>Les quantités sont dans Odoo : Inventaire > Opérations > Ajustements > Inventaire physique, à vérifier puis « Appliquer ».</p>'));
}
function lacTableau_(tetes, lignes) {
  var c = function (b, x, i) { return '<' + b + ' style="border-bottom:1px solid #ddd;padding:6px 10px;text-align:' + (i ? 'right' : 'left') + '">' + x + '</' + b + '>'; };
  return '<table style="border-collapse:collapse"><tr>' + tetes.map(function (x, i) { return c('th', x, i); }).join('') + '</tr>' + lignes.map(function (l) { return '<tr>' + l.map(function (x, i) { return c('td', x, i); }).join('') + '</tr>'; }).join('') + '</table>';
}
function lacTnd_(v) { return (v > 0 ? '+\u00a0' : v < 0 ? '−\u00a0' : '') + nb_(Math.round(Math.abs(v))) + '\u00a0TND'; }
/** Par personne : [prénom, produits comptés, écarts trouvés], du plus grand nombre au plus petit. */
function lacParPersonne_(ok) {
  var r = {};
  ok.forEach(function (x) { var n = prenom_(x.par), y = r[x.par] = r[x.par] || [n, 0, 0]; y[1]++; if (lacEnEcart_(x)) y[2]++; });
  var l = Object.keys(r).map(function (k) { if (Object.keys(r).some(function (j) { return j !== k && r[j][0] === r[k][0]; })) return [k].concat(r[k].slice(1)); return r[k]; });
  return l.sort(function (a, b) { return b[1] - a[1]; });
}
/**
 * Rapport d'inventaire FOR-LOG-10 d'une liste du mois, selon PCS-LOG-01 : à l'aveugle, 2e comptage des écarts, cause, nouveau comptage le mois suivant.
 * Le showroom est hors du périmètre de certification : ses écarts restent hors des deux indicateurs de stock du dépôt (EN-QUA-05).
 */
function lacListePdf_(p, l, noms, mode) {
  var essai = mode !== 'reel', avant = {}, ok = l.filter(function (x) { return x.date; }), manque = l.filter(function (x) { return !x.date; }), tour = lacTourTrimestre_(p), dec = p.mois === 12;
  var ec = ok.filter(lacEnEcart_).sort(function (x, y) { return Math.abs(y.valeur) - Math.abs(x.valeur); }), net = ec.reduce(function (t, x) { return t + Number(x.valeur || 0); }, 0), fin = lacJourMois_(p.limite), suite = LAC_TOUR_JOUR + '/' + p.suite.slice(5, 7), sept = new Date(p.suite.slice(0, 8) + '07T12:00:00Z'), semaine = dateIso_(p.suite.slice(0, 8) + (Utilities.formatDate(sept, TZ, 'u') === '7' ? '08' : '07')).slice(0, 5);
  lire_('LacTournant').forEach(function (x) { if (x.mode === mode && x.periode === p.avant && lacEnEcart_(x)) avant[x.pid] = true; });
  var deux = ec.filter(function (x) { return avant[x.pid]; }), ref = function (x) { return esc_((noms[x.pid] || {}).ref || x.pid); }, lus = l.filter(function (x) { return noms[x.pid]; }), sans = lus.filter(function (x) { return !noms[x.pid].code; });
  var art = function (x) { var a = noms[x.pid] || {}; return '<b>' + esc_(a.ref || x.pid) + '</b>' + (a.nom ? '<br>' + esc_(String(a.nom).length > 62 ? String(a.nom).slice(0, 60) + '…' : a.nom) : ''); };
  var tab = function (t, r, w) { return '<table><colgroup>' + w.map(function (x) { return '<col style="width:' + x + '%">'; }).join('') + '</colgroup><thead><tr>' + t.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr></thead>' + r.map(function (x) { return '<tr>' + x.map(function (y) { return '<td>' + y + '</td>'; }).join('') + '</tr>'; }).join('') + '</table>'; };
  var css = '*{-webkit-print-color-adjust:exact}body{font:9.4pt/1.36 Arial,sans-serif;color:#222}h1{font-size:16pt;margin:0 0 6px}h2{font-size:12.5pt;color:#714B67;margin:12px 0 4px;page-break-after:avoid}th,td{border:1px solid #d5ccd2;padding:3.5px 6px;vertical-align:top}th{font-size:9pt}p{margin:5px 0}.t td{border-top-width:4px;width:20%;padding:7px 8px}.t b{font-size:16pt}.t small{color:#555}';
  var tuiles = [[ok.length + ' / ' + l.length, 'articles comptés', 'limite le ' + fin, manque.length ? MENSUEL_ORANGE : MENSUEL_VERT], [ok.length - ec.length, 'sans écart', 'compté = Odoo', MENSUEL_VERT],
    [ec.length, 'en écart', 'après le 2e comptage', ec.length ? MENSUEL_ROUGE : MENSUEL_VERT], [manque.length, 'non comptés', manque.length ? dec ? 'inventaire total' : 'en retard le mois suivant' : 'tout est compté', manque.length ? MENSUEL_ORANGE : MENSUEL_VERT], [lacTnd_(net), 'valeur nette', 'des écarts', ec.length ? MENSUEL_ORANGE : MENSUEL_VERT]];
  var faire = [], a = function (t, qui, quand) { faire.push(['<b>' + (faire.length + 1) + '</b>', t, qui, '<b>' + quand + '</b>']); };
  if (ec.length) a('Chercher la cause de chaque écart (réception, vente, casse, transfert, erreur de saisie) et répondre au mail avec la cause et l’action', 'Responsable du showroom', semaine);
  if (deux.length) a('Décider de l’action : ' + plur_(deux.length, 'article*') + ' en écart deux mois de suite', 'Directeur des opérations', semaine);
  if (ok.length > ec.length && !essai) a('Appliquer dans Odoo les articles sans écart', 'Responsable du showroom', semaine);
  if (essai ? ok.length : ec.length) a(essai ? 'Rien à appliquer dans Odoo : mode ESSAI' : 'Vérifier les quantités des articles en écart, puis les appliquer dans Odoo', 'Directeur des opérations', semaine);
  if (ec.length + manque.length) a(dec ? 'Recompter tout le magasin, INSSPA comprise' : 'Recompter les articles en écart et compter les articles en retard', 'Équipe du showroom', dec ? '30 et 31/12' : suite);
  var html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>' + stylePdf_('inventaire', '', essai) + css + '</style></head><body>' + bandeauEssai_(essai) +
    '<h1>Magasin Lac, liste de ' + esc_(moisFr_(p.cle)) + '</h1><p><b>Emplacement Odoo :</b> LAC/SHOWROOM LAC (sans INSSPA ni APP1). <b>Période :</b> du 1er au ' + fin + '. <b>Méthode :</b> comptage dans l’appli sans voir le stock Odoo, second comptage obligatoire en cas d’écart.</p>' +
    '<table class="t"><tr>' + tuiles.map(function (x) { return '<td style="border-top-color:' + x[3] + '">' + gras_(x[0], x[3]) + '<br><strong>' + x[1] + '</strong><br><small>' + x[2] + '</small></td>'; }).join('') + '</tr></table>' +
    (tour ? '<p><b>Tour du showroom :</b> ' + tour.faits + ' articles sur ' + tour.total + ' comptés ce trimestre, à finir le ' + lacJourMois_(tour.limite) + '.</p>' : '') +
    '<h2>1. Résultat par personne</h2>' + (ok.length ? tab(['Personne', 'Produits comptés', 'Écarts trouvés'], lacParPersonne_(ok).map(function (x) { return ['<b>' + esc_(x[0]) + '</b>', x[1], x[2]]; }), [50, 25, 25]) : '<p>Aucun comptage.</p>') +
    '<h2>2. Articles en écart</h2>' + (ec.length ? tab(['Article', 'Odoo', '1er', '2e', 'Écart', 'Valeur', 'Compté par', 'Cause'], ec.map(function (x) { var d = Number(x.q) - Number(x.odoo_q); return [art(x) + (avant[x.pid] ? '<br>' + gras_('2e mois de suite', MENSUEL_ROUGE) : ''), nb_(x.odoo_q), nb_(x.q1), nb_(x.q), (d > 0 ? '+' : '−') + nb_(Math.abs(d)), lacTnd_(Number(x.valeur || 0)), esc_(prenom_(x.par)), 'À chercher']; }), [35, 7, 7, 7, 8, 12, 12, 12]) : '<p>Aucun écart.</p>') +
    '<h2>3. Articles non comptés</h2>' + (manque.length ? '<p>' + (dec ? 'Comptés avec tout le magasin les 30 et 31 décembre' : 'En tête de la liste suivante, marqués « En retard »') + ' : ' + manque.map(ref).join(', ') + '.</p>' : '<p>Tout est compté.</p>') +
    '<h2>4. Codes-barres</h2><p>' + (!lus.length ? 'Pas lus : Odoo ne répond pas.' : '<b>' + (lus.length - sans.length) + ' articles sur ' + lus.length + '</b> ont leur code-barres.' + (sans.length ? ' <b>À faire :</b> ' + sans.map(ref).join(', ') + '.' : '')) + '</p>' +
    '<h2>5. Choses à faire</h2>' + (faire.length ? tab(['', 'Action', 'Qui', 'Pour le'], faire, [4, 58, 24, 14]) : '<p>Rien à faire.</p>') +
    '<p style="color:#555;font-size:8.5pt;margin-top:10px">Règles : PCS-LOG-01. Seul un comptage fait dans l’appli est pris en compte. Le showroom est hors du périmètre de certification (MAN-01) : ses écarts ne comptent pas dans les deux indicateurs de stock d’EN-QUA-05, qui suivent le dépôt. Rapport gardé 5 ans dans Google Drive (MAN-01).</p></body></html>';
  return Utilities.newBlob(html, 'text/html', 'liste-lac.html').getAs('application/pdf').setName('FOR-LOG-10_Inventaire-Lac_' + p.cle + (essai ? '_ESSAI' : '') + '.pdf');
}
/** Liste d'un mois : rappels le 21 et le 26 si elle n'est pas finie, bilan le lendemain du 28. */
function lacDatesListe_(j, cle) {
  var p = lacPeriodeDe_(cle, j), nom = lacJourMois_(p.limite), libelle = moisFr_(cle), k = lacEtape_(p.reste, LAC_DATES_LISTE), mode = lacMode_(), essai = mode === 'essai';
  if (p.debut < LAC_TOUR_DEBUT) return false;
  if (k) {
    var e, lt;
    try { lt = lacTourListe_(p); e = lacTourEtat_(p, lt); } catch (x) { return false; }   // Odoo ne répond pas : nouvel essai demain
    if (!e.total) return false;
    if (e.faites >= e.total) return lacDatesBilan_(p, lt, mode, true);   // déjà parti au dernier comptage, sauf panne de mail
    var n = e.total - e.faites, reste = lt.filter(function (x) { return !x.date; }), vus = reste.slice(0, LAC_DATES_RESTE), noms = {};
    try { noms = lacArticles_(vus.map(function (x) { return Number(x.pid); })); } catch (x) { /* Odoo ne répond pas : le numéro suffit */ }
    return lacDatesEnvoyer_('liste-' + cle + '-r' + k, 'il reste ' + n + (n > 1 ? ' articles' : ' article') + ' à compter avant le ' + nom,
      '<p>Bonjour,</p><p><b>' + e.faites + ' articles sur ' + e.total + '</b> sont comptés. Il en reste <b>' + n + '</b>, à finir avant le <b>' + nom + '</b> (' + lacDansJours_(p.reste) + ').</p>' +
      lacTableau_(['Reste à compter', 'Code-barres'], vus.map(function (x) { var a = noms[x.pid]; return [a ? '<b>' + esc_(a.ref || x.pid) + '</b>' + (a.nom ? '<br>' + esc_(a.nom) : '') : x.pid, a ? a.code ? 'Disponible' : 'À faire' : '–']; })) +
      (n > vus.length ? '<p>Et ' + (n - vus.length) + ' autres dans l\'appli.</p>' : '') +
      '<p>Ouvre EJEM Stock, puis « Produits à compter ».</p>' + (essai ? '<p>Mode ESSAI : rien n\'est envoyé dans Odoo.</p>' : ''));
  }
  if (p.reste > -1 || p.reste < -LAC_DATES_BILAN) return false;
  var l = lacTourLignes_(p, mode);
  return l.length ? lacDatesBilan_(p, l, mode) : false;
}
/** Bilan d'une liste : le lendemain de la limite, ou « fini » dès que le dernier article est compté (boîte de la direction). */
function lacDatesBilan_(p, l, mode, fini) {
  var cle = p.cle, libelle = moisFr_(cle), essai = mode === 'essai';
  var ok = l.filter(function (x) { return x.date; }), manque = l.length - ok.length, ec = ok.filter(lacEnEcart_), plus = 0, moins = 0, suivant = MOIS_FR[p.mois % 12], noms = {};
  ec.forEach(function (x) { var v = Number(x.valeur || 0); if (v > 0) plus += v; else moins += v; });
  ec.sort(function (x, y) { return Math.abs(y.valeur) - Math.abs(x.valeur); });
  var gros = ec.slice(0, LAC_DATES_NOMS), pdf = null;
  try { noms = lacArticles_(l.map(function (x) { return Number(x.pid); })); } catch (x) { /* Odoo ne répond pas : le numéro suffit */ }
  try { pdf = lacListePdf_(p, l, noms, mode); } catch (x) { /* le mail part sans le rapport */ }
  return lacDatesEnvoyer_('liste-' + cle + (fini ? '-fini' : '-bilan'), fini ? 'comptage de ' + libelle + ' terminé : à appliquer dans Odoo' : 'bilan de l\'inventaire de ' + libelle + ' : ' + ok.length + ' comptés sur ' + l.length,
    (fini ? '<p>La liste est finie. Tu peux appliquer les quantités dans Odoo.</p>' : '') +
    '<p><b>' + ok.length + '</b> articles comptés sur ' + l.length + '. <b>' + manque + '</b> ' + (p.mois === 12 ? 'non comptés' : 'reportés en ' + suivant) + '. <b>' + ec.length + '</b> avec un écart' + (ec.length && p.mois !== 12 ? ', à recompter en ' + suivant : '') + '.</p>' +
    lacTableau_(['Écarts', 'Valeur'], [['En plus', lacTnd_(plus)], ['En moins', lacTnd_(moins)], ['<b>Net</b>', '<b>' + lacTnd_(plus + moins) + '</b>']]) +
    (ok.length ? '<p><b>Par personne</b></p>' + lacTableau_(['Personne', 'Produits comptés', 'Écarts trouvés'], lacParPersonne_(ok).map(function (x) { return [esc_(x[0]), x[1], x[2]]; })) : '') +
    (gros.length ? '<p><b>Les plus gros écarts</b></p>' + lacTableau_(['Article', 'Odoo', 'Compté', 'Écart'], gros.map(function (x) { var a = noms[x.pid] || {}; return [esc_((a.ref || x.pid) + (a.nom ? ' – ' + a.nom : '')), nb_(Number(x.odoo_q)), nb_(Number(x.q)), lacTnd_(Number(x.valeur || 0))]; })) : '') +
    (p.mois === 12 ? '<p>Tout le magasin est recompté les 30 et 31 décembre.</p>' : '') +
    (essai ? '<p>Mode ESSAI : rien n\'a été envoyé dans Odoo.</p>' : '<p>Les quantités comptées attendent dans Odoo : Inventaire > Opérations > Ajustements > Inventaire physique, à vérifier puis « Appliquer ».</p>') +
    '<p>' + (pdf ? 'Le rapport d\'inventaire FOR-LOG-10 est joint.' : 'Le rapport n\'a pas pu être créé.') + '</p>', pdf);
}
/** Lancé chaque matin : renvoie les mails partis, [] le plus souvent. */
function lacDatesMail_(now) {
  var j = Utilities.formatDate(now, TZ, 'yyyy-MM-dd'), an = Number(j.slice(0, 4)), fait = [];
  [an, an - 1].forEach(function (a) { if (lacDatesTotal_(j, a)) fait.push('total-' + a); });
  [lacMoisCle_(an, Number(j.slice(5, 7)) - 1), j.slice(0, 7)].forEach(function (cle) { if (lacDatesListe_(j, cle)) fait.push('liste-' + cle); });
  return fait;
}
function lacTourOuverte_() {
  var p = lacPeriode_(hNow_());
  if (!p) throw new Error('Pas de liste de produits en ce moment');
  if (p.ferme) throw new Error('La liste du mois est fermée : la prochaine arrive le ' + lacJourMois_(p.suite));
  return p;
}
/** Scan obligatoire avant de compter : éteint jusqu'à ce que tous les articles aient leur code-barres (Fares, 01/01/2027). */
function lacScan_() { return reglage_('lac_scan', '') === 'oui'; }
function lacTourVue_() {
  var p = lacTourOuverte_(), l = lacTourListe_(p), mode = lacMode_(), der = {}, r = lacTourEtat_(p, l), zs = lacZonesArticles_(mode);
  lire_('LacTournant').forEach(function (x) { if (x.mode === mode && x.date && x.periode !== p.cle && (der[x.pid] || '') < x.date) der[x.pid] = x.date; });
  r.mode = mode; r.mois = p.cle; r.scan = lacScan_();
  r.zones = lacZones_().filter(function (z) { return z.loc === LAC_LOC; }).map(function (z) { return { k: z.k, nom: z.nom }; });
  // c : pourquoi l'article est dans la liste (R en retard, E à vérifier une 2e fois, S sort souvent, N jamais compté). Jamais de stock ni de chiffre d'écart.
  r.produits = l.map(function (x) {
    var z = zs[x.pid], d = der[x.pid] || ''; if (z && z.le > d) d = z.le;
    return { pid: Number(x.pid), q: x.date ? Number(x.q) : null, par: x.date ? prenom_(x.par) : '', der: d.slice(0, 10), z: z ? z.k : '', c: { retard: 'R', ecart: 'E', souvent: 'S', jamais: 'N' }[x.classe] || '' };
  });
  return r;
}
/** Un produit compté dans tout le magasin. En écart : recompté une fois, sans dire pourquoi avec des chiffres ; le 2e comptage est gardé. */
function lacTourCompter_(m, q) {
  var p = lacTourOuverte_(), mode = lacMode_(), pid = parseInt(q.pid, 10), n = Math.round(Number(q.q) * 1000) / 1000;
  var x = lacTourLignes_(p, mode).filter(function (y) { return Number(y.pid) === pid; })[0];
  if (!x) throw new Error('Ce produit n\'est plus dans la liste : reviens à la liste');
  if (q.q === null || q.q === undefined || !isFinite(n) || n < 0 || n > 9999999) throw new Error('Tape la quantité');
  if (n && !q.code && lacScan_()) throw new Error('Scanne d\'abord le code-barres de l\'article. Si l\'écran ne le demande pas, ferme puis rouvre l\'application');
  if (!n && !q.zero) throw new Error('Confirme 0 avant d\'enregistrer');
  var lot = odooLot_([demStock_(LAC_LOC), demArticles_([pid])]), s = stockDe_(lu_(lot[0]))[pid] || { q: 0, ids: [] }, ecart = Math.round((n - s.q) * 1000) / 1000;
  if (ecart && !(q.second && x.q1 !== '')) {
    majLigne_('LacTournant', 'cle', x.cle, { q1: n });
    // Très loin du stock d'Odoo : sans doute des pièces au lieu de sacs (ou l'inverse). On pose la question, jamais le chiffre d'Odoo.
    return n > 0 && s.q > 0 && (n >= s.q * LAC_ALERTE_FOIS || n * LAC_ALERTE_FOIS <= s.q) ? { recompter: true, unite: true } : { recompter: true };
  }
  var arts = articlesLus_(lot[1], [pid]), odoo = 'essai', erreur = '';
  if (mode === 'reel') {
    try { var an = lacEcrire_(LAC_LOC, [{ pid: pid, total: n, ids: s.ids }], m, arts); odoo = an.length ? 'anomalie' : 'envoye'; erreur = an.join(' ; ').slice(0, 2000); }
    catch (e) { throw new Error('Odoo ne répond pas : rien n\'est enregistré, réessaie (' + (e.message || e) + ')'); }
  }
  majLigne_('LacTournant', 'cle', x.cle, { q: n, odoo_q: s.q, valeur: Math.round(ecart * ((arts[pid] || {}).cout || 0) * 1000) / 1000, par: m.nom, date: hNow_().toISOString(), odoo: odoo, erreur: erreur });
  var l = lacTourLignes_(p, mode);
  if (l.every(function (y) { return y.date; })) try { lacDatesBilan_(p, l, mode, true); } catch (e) { /* mail en panne : nouvel essai le 21 et le 26, puis avec le bilan */ }
  return lacTourVue_();
}
/** Page admin : avancement de la liste et derniers écarts. */
function adminLacTour_() {
  var p = lacPeriode_(hNow_()), mode = lacMode_(), r = { periode: null, erreur: '', ecarts: [], sansEcart: 0 };
  if (!p) return r;
  var l = lacTourLignes_(p, mode);
  if (!l.length && !p.ferme) { try { l = lacTourListe_(p); } catch (e) { r.erreur = String(e.message || e); } }
  r.periode = lacTourEtat_(p, l); r.periode.debut = p.debut; r.periode.tour = lacTourTrimestre_(p);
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
    mode: mode, destinataires: reglage_('lac_destinataires', LAC_DESTINATAIRES), perso: reglage_('lac_mail_perso', ''), scan: lacScan_(), attente: attente, regarder: regarder.sort(function (a, b) { return a.date < b.date ? 1 : -1; }), inventaires: invs,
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
  if (x.scan !== undefined) setReglage_('lac_scan', x.scan ? 'oui' : '');
  if (x.perso !== undefined) setReglage_('lac_mail_perso', String(x.perso).trim());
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
  if (c && suiteDe_('lac', c.id)) throw new Error('Le PDF se prépare : réessaie dans une ou deux minutes');
  if (!c || !c.pdf_id) throw new Error('Pas de PDF pour ce comptage');
  var b = DriveApp.getFileById(c.pdf_id).getBlob();
  return { nom: b.getName() || (c.id + '.pdf'), base64: Utilities.base64Encode(b.getBytes()) };
}
