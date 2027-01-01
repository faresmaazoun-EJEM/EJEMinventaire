/**
 * EJEM Stock – inventaire du SS3 avec le même écran que le magasin Lac (demande de Fares, 22/12/2026).
 *  - scan ou recherche ; quantités gardées et envoyées en UNITÉS ; un carton ou un sac scanné ajoute son contenu ;
 *  - unités par carton = conditionnement Odoo du code-barres, jamais le PCB ; sans conditionnement carton, rien n'est deviné ;
 *  - ni stock Odoo, ni écart envoyés au téléphone ;
 *  - ZONE PAR ZONE (Fares, 01/01/2027) : un inventaire par zone, type « zone ». Zone comptée, écarts recomptés par UNE AUTRE personne, puis
 *    la zone part tout de suite dans Odoo avec son PDF et son mail. Une seule personne par zone ;
 *  - chaque produit a une seule zone (onglet ZonesArticles), apprise au premier inventaire, corrigée quand il est scanné ailleurs ;
 *  - jamais de 0 envoyé : un article introuvable est cherché dans les autres zones, puis confirmé quand les 5 zones sont finies (onglet Ss3Suivi) ;
 *  - mode essai / réel séparé (réglage « ss3_mode »), en ESSAI au départ ; le dépôt en essai met aussi le SS3 en essai.
 * Les inventaires restent dans les onglets Inventaires et Parts : comptes = {pid: {u: unités, n: 1 si compté, c: carton utilisé, nt: note}}.
 */

/** Genre d'un conditionnement d'après son nom dans Odoo (« patette 74000 », « 288 palette », « 9 PALIERS » = palette). */
function genreCond_(nom, u) {
  var n = String(nom || '').trim().toLowerCase();
  if (/pa[lt]{1,2}ette|palier/.test(n)) return 'palette';
  if (!(u > 1)) return 'autre';                        // « CARTON 3450 » enregistré à 1 unité : à corriger dans Odoo
  if (/^cartons?(?![a-z])/.test(n)) return 'carton';
  if (/^(sac|sachet|fardeau|paquet)/.test(n)) return 'sac';
  return 'autre';
}

function ss3_() { return emplacement_('SS3'); }
function enUnites_(z) { return z.unite === 'unite'; }
/** Mode d'un nouvel inventaire : le SS3 a le sien, sauf si tout le dépôt est en essai. */
function modeInv_(z) { return essai_() || (enUnites_(z) && reglage_('ss3_mode', 'essai') !== 'reel') ? 'essai' : 'reel'; }
/** Essai du SS3 pendant que le dépôt est en réel : ne compte ni dans les scores, ni dans « comptées ce mois ». */
function essaiSs3_(i) { return i.emplacement === 'SS3' && i.mode === 'essai' && !essai_(); }

/** {pid: [tailles de carton]} d'après les conditionnements Odoo, la plus grande d'abord. */
function cartonsDe_(conds) {
  var r = {};
  Object.keys(conds).forEach(function (k) { var x = conds[k]; if (x.g !== 'carton') return; var l = r[x.p] = r[x.p] || []; if (l.indexOf(x.u) < 0) l.push(x.u); });
  Object.keys(r).forEach(function (p) { r[p].sort(function (a, b) { return b - a; }); });
  return r;
}

/** Articles et codes gardés sur le téléphone : {code: [article, unités, genre]}. Aucune quantité en stock. */
function ss3Ref_() {
  var r = lacRef_([ss3_().id]), conds = r.conds;
  Object.keys(conds).forEach(function (k) { if (r.codes[k] && r.produits[conds[k].p]) r.codes[k] = [conds[k].p, conds[k].u, conds[k].g]; else if (r.produits[conds[k].p]) r.codes[k] = [conds[k].p, 0, 'autre']; });
  var ca = cartonsDe_(conds), cartons = {};
  Object.keys(ca).forEach(function (p) { if (r.produits[p]) cartons[p] = ca[p]; });
  return { produits: r.produits, codes: r.codes, cartons: cartons };
}

/* ---------- Format du téléphone {q, n: note, c} <-> format des Parts ---------- */
function ss3Vers_(comptes) {
  var r = {};
  Object.keys(comptes || {}).forEach(function (k) { var x = comptes[k], o = { q: Number(x.u || 0) }; if (x.nt) o.n = x.nt; if (x.c) o.c = x.c; if (x.t) o.t = x.t; r[k] = o; });
  return r;
}
/** t : heure du comptage, donnée par le relais au premier comptage (les ventes faites après sont alors retirées, comme au Lac). */
function ss3De_(comptes, second, ancien) {
  var r = {};
  Object.keys(comptes || {}).forEach(function (k) {
    var pid = parseInt(k, 10), x = comptes[k] || {}, q = Math.round(Number(x.q) * 1000) / 1000;
    if (!(pid > 0) || !isFinite(q) || q < 0 || q > 9999999) return;
    // Au second comptage, « pas trouvé » (0) remplace aussi le premier chiffre.
    var o = { u: q, n: second || q > 0 ? 1 : 0 }, nt = String(x.n || '').trim().slice(0, 140);
    if (nt) o.nt = nt;
    if (Number(x.c) > 1) o.c = Number(x.c);
    var av = (ancien || {})[pid];
    o.t = second ? Math.min(Number(x.t) || Date.now(), Date.now()) : av && av.u === q && av.t ? av.t : Date.now();
    r[pid] = o;
  });
  return r;
}

/* ---------- Zones du mois ---------- */
var SS3_SOUVENT_MOIS = 3, SS3_SOUVENT_MIN = 12;   // « sort souvent » : au moins 12 lignes de bons de livraison en 3 mois
var SS3_TROP = 5;                                 // quantité 5 fois plus grande qu'Odoo : « cartons ou pièces ? »

/** Un produit dont la zone n'existe plus dans les réglages n'a plus de zone. */
function ss3Memo_() { var z = zonesDe_(ss3_()), m = memoireZones_(ss3_().id), r = {}; Object.keys(m).forEach(function (p) { if (z.indexOf(m[p]) >= 0) r[p] = m[p]; }); return r; }
/** Zones apprises : chaque zone a au moins un produit. Avant, tout serait « nouveau » : l'appli range sans poser de question. */
function ss3Appris_(memo) { var v = {}; Object.keys(memo).forEach(function (p) { v[memo[p]] = true; }); return zonesDe_(ss3_()).every(function (z) { return v[z]; }); }
/** Comptages de zone qui comptent pour le mois : en cours, ou finis ce mois dans le mode actuel. */
function ss3Invs_() {
  var mois = moisCourant_(), mode = modeInv_(ss3_());
  return lire_('Inventaires').filter(function (i) { return i.emplacement === 'SS3' && i.type === 'zone' && lacJson_(i.zones, []).length === 1 && (i.statut === 'en_cours' || (i.statut === 'termine' && i.fin && i.mode === mode && moisDe_(i.fin) === mois)); });
}
function ss3Zone_(i) { return lacJson_(i.zones, [''])[0]; }
function ss3Premiers_(part) { return String(part.nom).split(' → '); }
/** État des zones pour l'écran « Choisis ta zone ». libre | en_cours | pause | a_recompter | comptee */
function ss3Zones_(m) {
  var invs = ss3Invs_();
  return zonesDe_(ss3_()).map(function (zone) {
    var l = invs.filter(function (i) { return ss3Zone_(i) === zone; }), enc = l.filter(function (i) { return i.statut === 'en_cours'; }).pop(), p = enc && partsDe_(enc.id)[0];
    if (p && p.statut !== 'terminee') return { zone: zone, statut: enPause_(p) ? 'pause' : 'en_cours', nom: prenom_(ss3Premiers_(p).pop()), moi: String(p.magasinier_id) === String(m.id), n: Object.keys(lacJson_(p.comptes, {})).length };
    if (p) {
      var prem = ss3Premiers_(p), autre = enc.second && String(enc.second_id) !== String(m.id) && !enPause_(enc);
      // n = 0 : l'envoi a échoué, n'importe qui peut le relancer.
      var n = ss3Liste_(enc).tous.length;
      return { zone: zone, statut: autre ? 'en_cours' : 'a_recompter', second: true, nom: prenom_(autre ? enc.second : prem[0]), moi: String(enc.second_id || '') === String(m.id), peut: !n || prem.indexOf(m.nom) < 0, n: n };
    }
    var f = l.filter(function (i) { return i.statut === 'termine'; }).pop();
    return f ? { zone: zone, statut: 'comptee', date: String(f.fin).slice(0, 10), n: Number(f.palettes || 0) } : { zone: zone, statut: 'libre' };
  });
}
/** Produits comptés ce mois au SS3, et quand : zones, second comptage, comptages ciblés. */
function ss3Comptes_() {
  var r = {}, mois = moisCourant_(), mode = modeInv_(ss3_()), voir = function (c, d) { Object.keys(c).forEach(function (p) { if (Number(c[p].u) > 0 && (r[p] || '') < d) r[p] = d; }); };
  ss3Invs_().forEach(function (i) {
    partsDe_(i.id).forEach(function (p) { voir(lacJson_(p.comptes, {}), p.fin || p.maj); });
    voir(lacJson_(i.comptes2, {}), i.fin || i.maj);
  });
  lire_('ComptagesCibles').forEach(function (c) { if (Number(c.loc) === ss3_().id && c.statut !== 'attente' && c.date && moisDe_(c.date) === mois) { var x = {}; x[c.pid] = { u: 1 }; voir(x, c.date); } });
  return r;
}
function ss3Suivi_() { var r = {}, mois = moisCourant_(), mode = modeInv_(ss3_()); lire_('Ss3Suivi').forEach(function (x) { if (x.mois === mois && x.mode === mode) r[x.pid] = x; }); return r; }
function ss3Noter_(pids, zone, statut, par) {
  var mois = moisCourant_(), mode = modeInv_(ss3_()), d = new Date().toISOString();
  feuille_('Ss3Suivi');
  majLot_('Ss3Suivi', 'cle', pids.map(function (p) { return { cle: mois + ':' + mode + ':' + p, mois: mois, mode: mode, pid: p, zone: typeof zone === 'function' ? zone(p) : zone, statut: statut, par: par, date: d }; }));
}
/** Produits en stock que personne n'a comptés ce mois : introuvables de leur zone (cherche), ou sans zone (nouveau). */
function ss3Reste_(stock) {
  var memo = ss3Memo_(), cpt = ss3Comptes_(), sv = ss3Suivi_(), r = [];
  Object.keys(stock).forEach(function (p) {
    if (!(stock[p].q > 0)) return;
    var s = sv[p], c = cpt[p];
    if (s) { if (s.statut !== 'introuvable' && !(c && c > s.date)) r.push({ pid: Number(p), zone: s.zone }); }
    else if (!c && !memo[p]) r.push({ pid: Number(p), zone: '', nouveau: true });
  });
  return r;
}
function ss3FiniLe_() { return reglage_('ss3_fini', '') === moisCourant_() + ':' + modeInv_(ss3_()); }
/** Écran « Choisis ta zone » : zones, compteur, produits sans zone. Aucune quantité. */
function ss3Etat_(m) {
  var zs = ss3Zones_(m), ok = zs.filter(function (z) { return z.statut === 'comptee'; }).length, appris = ss3Appris_(ss3Memo_()), toutes = ok === zs.length, r = [];
  var e = { zones: zs, faites: ok, total: zs.length, toutes: toutes, fini: ss3FiniLe_(), limite: INVENTAIRE_LIMITE, essai: modeInv_(ss3_()) === 'essai', reste: [],
    cible: { essai: ccEssai_(), lieu: { id: ss3_().id, nom: 'SS3 Central', dans: 'le SS3 Central' } } };   // « Je l'ai trouvé » à la fin : comptage ciblé du produit
  if (e.fini || !(appris || toutes)) return e;
  try { r = ss3Reste_(lacStock_(ss3_().id)).filter(function (x) { return toutes || x.nouveau; }); } catch (x) { e.reste = null; return e; }
  // Date d'arrivée des nouveaux produits : aide à les trouver. Pas au premier inventaire (tout serait nouveau).
  var neufs = appris ? r.filter(function (x) { return x.nouveau; }).slice(0, 100).map(function (x) { return x.pid; }) : [], le = {};
  if (neufs.length) try {
    odoo_('stock.move.line', 'formatted_read_group', [[['state', '=', 'done'], ['location_dest_id', '=', ss3_().id], ['product_id', 'in', neufs]]], { groupby: ['product_id'], aggregates: ['date:min'] })
      .forEach(function (x) { le[m2o_(x.product_id)] = String(x['date:min'] || '').slice(0, 10); });
  } catch (x) { /* sans date */ }
  e.reste = r.map(function (x) { if (le[x.pid]) x.le = le[x.pid]; return x; });
  return e;
}

/** Nombre de lignes de bons de livraison par produit sur 3 mois, gardé 6 h : ce qui sort souvent est compté d'abord. */
function ss3Sorties_() {
  var c = CacheService.getScriptCache(), r = null;
  try { r = JSON.parse(c.get('ss3_sorties') || 'null'); } catch (e) { r = null; }
  if (r) return r;
  r = {};
  try {
    odoo_('stock.move.line', 'formatted_read_group', [[['state', '=', 'done'], ['location_id', '=', ss3_().id], ['location_dest_id.usage', '=', 'customer'],
      ['date', '>=', plusJours_(hNow_().toISOString(), -30 * SS3_SOUVENT_MOIS).slice(0, 10) + ' 00:00:00'], ['product_id', '!=', false]]], { groupby: ['product_id'], aggregates: ['__count'] })
      .forEach(function (x) { r[m2o_(x.product_id)] = Number(x.__count || 0); });
    c.put('ss3_sorties', JSON.stringify(r), 21600);
  } catch (e) { /* ordre par référence */ }
  return r;
}
/** Stock du SS3 gardé 10 min : sert seulement à l'alerte « cartons ou pièces », jamais envoyé au téléphone. */
function ss3StockGarde_() {
  var c = CacheService.getScriptCache(), r = null;
  try { r = JSON.parse(c.get('ss3_stock') || 'null'); } catch (e) { r = null; }
  if (r) return r;
  var s = lacStock_(ss3_().id); r = {};
  Object.keys(s).forEach(function (p) { if (s[p].q > 0) r[p] = s[p].q; });
  try { c.put('ss3_stock', JSON.stringify(r), 600); } catch (e) { /* relu la prochaine fois */ }
  return r;
}

/** Vue d'une zone pour le téléphone. « derniers » : produits de la zone encore en stock, ce qui sort souvent d'abord. */
function ss3Vue_(inv, part) {
  var memo = ss3Memo_(), st = ss3StockGarde_(), so = ss3Sorties_(), der = Object.keys(memo).filter(function (p) { return memo[p] === part.zone && st[p] > 0; }).map(Number)
    .sort(function (a, b) { return (so[b] || 0) - (so[a] || 0) || a - b; });
  return { derniers: der, comptage: { id: part.id, zone: part.zone, nom: 'SS3 · zone ' + part.zone, mode: inv.mode, statut: 'en_cours', comptes: ss3Vers_(lacJson_(part.comptes, {})), aRecompter: [], recomptes: {},
    memo: memo, appris: ss3Appris_(memo), finies: ss3Invs_().filter(function (i) { return i.statut === 'termine'; }).map(ss3Zone_), souvent: der.filter(function (p) { return so[p] >= SS3_SOUVENT_MIN; }) } };
}
function ss3VueSecond_(inv, part) {
  var l = ss3Liste_(inv);
  return { derniers: [], comptage: { id: inv.id, zone: part.zone, nom: 'SS3 · zone ' + part.zone, mode: inv.mode, statut: 'a_recompter', premier: prenom_(ss3Premiers_(part)[0]), comptes: {}, aRecompter: l.tous, recomptes: ss3Vers_(lacJson_(inv.comptes2, {})) } };
}
/** Prend une zone : premier comptage, reprise après une pause, ou second comptage par une autre personne. */
function ss3Ouvrir_(m, q) {
  var z = ss3_(), zone = String(q.zone || ''), v, inv, part, now = new Date().toISOString();
  if (zonesDe_(z).indexOf(zone) < 0) throw new Error('Choisis une zone du SS3');
  v = verrou_();
  try {
    inv = ss3Invs_().filter(function (i) { return i.statut === 'en_cours' && ss3Zone_(i) === zone; }).pop(); part = inv && partsDe_(inv.id)[0];
    if (!part) {
      if (!inv) {
        inv = { id: 'INV-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '-SS3-' + zone.replace(/\W/g, ''), emplacement_id: z.id, emplacement: z.code, magasinier_id: m.id, nom: m.nom, mode: modeInv_(z), statut: 'en_cours', debut: now, maj: now,
          attendu: 0, palettes: 0, points: '', comptes: '{}', comptes2: '{}', type: 'zone', zones: JSON.stringify([zone]), unite: z.unite };
        ajouter_('Inventaires', inv);
      }
      part = { id: inv.id + '-Z', inventaire_id: inv.id, zone: zone, magasinier_id: m.id, nom: m.nom, statut: 'en_cours', debut: now, maj: now, fin: '', comptes: '{}' };
      ajouter_('Parts', part);
    } else if (part.statut === 'terminee') {
      if (ss3Liste_(inv).tous.length && ss3Premiers_(part).indexOf(m.nom) >= 0) throw new Error('Tu as fait le premier comptage de la zone ' + zone + '. Une autre personne doit faire le deuxième.');
      if (inv.second && String(inv.second_id) !== String(m.id) && !enPause_(inv)) throw new Error('Zone ' + zone + ' : ' + prenom_(inv.second) + ' fait le deuxième comptage');
      majLigne_('Inventaires', 'id', inv.id, { second_id: m.id, second: m.nom, maj: now });
      return ss3VueSecond_(inv, part);
    } else if (String(part.magasinier_id) !== String(m.id)) {
      if (!enPause_(part)) throw new Error('Zone ' + zone + ' : ' + prenom_(ss3Premiers_(part).pop()) + ' la compte. Prends une zone libre.');
      if (!q.reprendre) throw new Error('REPRISE');
      majLigne_('Parts', 'id', part.id, { magasinier_id: m.id, nom: ss3Premiers_(part).indexOf(m.nom) >= 0 ? part.nom : part.nom + ' → ' + m.nom, maj: now });
      part = trouver_('Parts', 'id', part.id);
    }
  } finally { v.releaseLock(); }
  return ss3Vue_(inv, part);
}
/** Réponses « A-t-il changé de place ? ». Oui : nouvelle zone. Non, zone d'origine déjà comptée : à chercher à la fin. */
function ss3Placer_(m, zone, places) {
  var l = (places || []).slice(0, 300).filter(function (x) { return Number(x.pid) > 0; }), loc = ss3_().id, now = new Date().toISOString(), ici = {}, remis = {};
  l.forEach(function (x) { var p = Number(x.pid); delete ici[p]; delete remis[p]; (x.remis ? remis : ici)[p] = true; });
  feuille_('ZonesArticles');
  majLot_('ZonesArticles', 'cle', Object.keys(ici).map(function (p) { return { cle: loc + ':' + p, emplacement_id: loc, pid: p, zone: zone, date: now }; }));
  remis = Object.keys(remis); if (!remis.length) return;
  var memo = ss3Memo_(), finies = ss3Invs_().filter(function (i) { return i.statut === 'termine'; }).map(ss3Zone_);
  ss3Noter_(remis.filter(function (p) { return finies.indexOf(memo[p]) >= 0; }), function (p) { return memo[p]; }, 'cherche', m.nom);
}

function ss3Part_(m, id) {
  var p = trouver_('Parts', 'id', String(id || '')), inv = p && trouver_('Inventaires', 'id', p.inventaire_id);
  if (!p || !inv || inv.statut === 'annule') throw new Error('REPRISE:Ce comptage n\'existe plus.');
  if (p.statut !== 'terminee' && String(p.magasinier_id) !== String(m.id)) throw new Error('REPRISE:' + prenom_(String(p.nom).split(' → ').pop()) + ' a repris cette zone.');
  return p;
}
function ss3Signaux_(m, zone, signaux, notes) {
  var l = (signaux || []).slice(0, 50).map(function (s) { return { type: 'code', code: String(s.code || '').trim().slice(0, 80), pid: parseInt(s.pid, 10), ref: s.ref, texte: '' }; }).filter(function (s) { return s.code && s.pid > 0; });
  Object.keys(notes || {}).forEach(function (p) { if (notes[p].nt) l.push({ type: 'note', code: '', pid: Number(p), ref: '', texte: notes[p].nt }); });
  if (!l.length) return;
  var deja = {}, cle = function (s) { return [s.type, s.code, s.pid, s.texte].join('|'); };
  lire_('Ss3Signaux').forEach(function (s) { deja[cle(s)] = true; });
  l = l.filter(function (s) { var k = cle(s), d = deja[k]; deja[k] = true; return !d; });
  var sansRef = l.filter(function (s) { return !s.ref; }).map(function (s) { return s.pid; }), arts = sansRef.length ? lacArticles_(sansRef) : {};
  l.forEach(function (s) {
    ajouter_('Ss3Signaux', { id: Utilities.getUuid(), date: new Date().toISOString(), type: s.type, code: s.code, pid: s.pid, ref: String(s.ref || (arts[s.pid] || {}).ref || s.pid).slice(0, 120), texte: s.texte, zone: zone, par: m.nom });
  });
}

/** Enregistrement régulier : une zone en cours, ou son second comptage. */
function ss3Sauver_(m, q) {
  if (q.recomptes) return { recomptes: ss3Vers_(ss3Fusion_(m, q)) };
  var p = ss3Part_(m, q.id);
  if (p.statut === 'terminee') return { statut: 'termine' };
  // Zone ouverte par erreur puis quittée sans rien compter : elle redevient libre.
  if (q.abandon && !Object.keys(lacJson_(p.comptes, {})).length) {
    ss3Placer_(m, p.zone, q.places);
    supprimerLigne_('Parts', 'id', p.id);
    if (!partsDe_(p.inventaire_id).length) majLigne_('Inventaires', 'id', p.inventaire_id, { statut: 'annule', fin: new Date().toISOString() });
    return { statut: 'annule' };
  }
  var now = new Date().toISOString(), ch = { maj: now }, c = q.comptes ? ss3De_(q.comptes, false, lacJson_(p.comptes, {})) : null, trop = [];
  if (c) ch.comptes = lacTexte_(c);
  ss3Signaux_(m, p.zone, q.signaux);
  ss3Placer_(m, p.zone, q.places);
  majLigne_('Parts', 'id', p.id, ch);
  majLigne_('Inventaires', 'id', p.inventaire_id, { maj: now });
  // Beaucoup plus que le stock d'Odoo : le téléphone demande « cartons ou pièces ? », sans chiffre. Odoo en panne : pas d'alerte.
  try { var st = c && Object.keys(c).length ? ss3StockGarde_() : {}; trop = Object.keys(c || {}).filter(function (k) { return st[k] > 0 && c[k].u >= st[k] * SS3_TROP; }).map(Number); } catch (e) { trop = []; }
  var memo = ss3Memo_();
  return { statut: 'en_cours', trop: trop, ici: Object.keys(memo).filter(function (k) { return memo[k] === p.zone; }).map(Number) };
}

/** Second comptage : le comptage le plus récent de chaque article est gardé. Une seule personne, et pas celle du premier. */
function ss3Fusion_(m, q) {
  var v = verrou_();
  try {
    var inv = trouver_('Inventaires', 'id', String(q.id || ''));
    if (!inv || inv.statut === 'annule' || (inv.statut === 'en_cours' && !inv.a_recompter)) throw new Error('REPRISE:Ce second comptage n\'est plus ouvert.');
    if (inv.statut === 'en_cours' && String(inv.second_id) !== String(m.id)) throw new Error('REPRISE:' + prenom_(inv.second || 'Quelqu\'un') + ' fait ce second comptage.');
    var tous = lacJson_(inv.comptes2, {}), neuf = ss3De_(q.recomptes, true), l = ss3Liste_(inv), change = false;
    if (inv.statut !== 'en_cours') return tous;
    Object.keys(neuf).forEach(function (p) { if (l.tous.indexOf(Number(p)) >= 0 && (!tous[p] || neuf[p].t > Number(tous[p].t || 0))) { tous[p] = neuf[p]; change = true; } });
    if (change) majLigne_('Inventaires', 'id', inv.id, { comptes2: lacTexte_(tous), maj: new Date().toISOString() });
    return tous;
  } finally { v.releaseLock(); }
}
function ss3Liste_(inv) { var x = lacJson_(inv.a_recompter, { e: [], m: [] }); return { ecarts: x.e, manquants: x.m, tous: x.e.concat(x.m) }; }

/** Premier comptage fini. Des écarts : à recompter par une autre personne. Aucun : la zone part tout de suite. */
function ss3Finir_(m, q) {
  var p = ss3Part_(m, q.id), inv = inventaireDe_(p.inventaire_id);
  if (p.statut !== 'terminee') {
    var comptes = ss3De_(q.comptes || {}, false, lacJson_(p.comptes, {}));
    Object.keys(comptes).forEach(function (k) { if (!(comptes[k].u > 0)) delete comptes[k]; });
    majLigne_('Parts', 'id', p.id, { comptes: lacTexte_(comptes), maj: new Date().toISOString() });
    ss3Signaux_(m, p.zone, q.signaux, comptes);
    ss3Placer_(m, p.zone, q.places);
    // Odoo en panne : la zone reste ouverte, rien n'est perdu.
    var r = calculRecap_(inv), x = r.ecarts.concat(r.hors).map(function (l) { return l.pid; }), now = new Date().toISOString();
    majLigne_('Inventaires', 'id', inv.id, { a_recompter: JSON.stringify({ e: x, m: [] }), comptes2: '{}', second: '', second_id: '', maj: now });
    majLigne_('Parts', 'id', p.id, { statut: 'terminee', fin: now, maj: now });
    inv = inventaireDe_(inv.id);
  }
  var n = ss3Liste_(inv).tous.length;
  if (inv.statut === 'en_cours' && n) return { fini: true, zone: p.zone, recompter: n, n: Object.keys(lacJson_(trouver_('Parts', 'id', p.id).comptes, {})).length, etat: ss3Etat_(m) };
  return ss3Clore_(m, inv, p.zone);
}

/** La zone part : colonne « Compté » d'Odoo en réel, PDF, mail. Dernière zone et rien à chercher : le SS3 est fini aussi. */
function ss3Clore_(m, inv, zone) {
  var t = null;
  if (inv.statut !== 'termine') {
    var v = verrou_();
    try {
      inv = inventaireDe_(inv.id);
      if (inv.statut === 'en_cours') {
        if (inv.envoi && Date.now() - Number(inv.envoi) < 360000) throw new Error('Envoi déjà en cours : attends quelques minutes');
        majLigne_('Inventaires', 'id', inv.id, { envoi: String(Date.now()) });
      }
    } finally { v.releaseLock(); }
    try { t = terminer_(m, { inventaire_id: inv.id, ss3: true }); }
    catch (e) { majLigne_('Inventaires', 'id', inv.id, { envoi: '' }); throw e; }
  }
  inv = inventaireDe_(inv.id);
  var e = ss3Etat_(m);
  if (e.toutes && !e.fini && e.reste && !e.reste.length) { ss3Fin_(); e.fini = true; }
  return { fini: true, zone: zone, n: Number(inv.palettes || 0), odoo: inv.odoo, sansCode: t ? t.sansCode || 0 : 0, etat: e };
}

/** Tout est recompté par la deuxième personne : la zone part. */
function ss3Envoyer_(m, q) {
  var tous = ss3Fusion_(m, { id: q.id, recomptes: q.recomptes || {} }), inv = inventaireDe_(q.id);
  if (inv.statut !== 'termine') {
    var reste = ss3Liste_(inv).tous.filter(function (p) { return !tous[p]; }).length;
    if (reste) throw new Error('Encore ' + reste + ' article' + (reste > 1 ? 's' : '') + ' à recompter');
  }
  return ss3Clore_(m, inv, ss3Zone_(inv));
}

/* ---------- Fin du SS3 : aucun produit oublié ---------- */
/** Produit trouvé (il reçoit sa zone, puis il est compté par un comptage ciblé) ou introuvable pour de bon. */
function ss3Produit_(m, q) {
  var pid = parseInt(q.pid, 10), zone = String(q.zone || '');
  if (!(pid > 0)) throw new Error('Choisis un produit');
  if (q.introuvable) { var s = ss3Suivi_()[pid]; ss3Noter_([pid], s ? s.zone : '', 'introuvable', m.nom); return ss3Etat_(m); }
  if (zonesDe_(ss3_()).indexOf(zone) < 0) throw new Error('Choisis la zone');
  ss3Placer_(m, zone, [{ pid: pid }]);
  return { fait: true };
}
function ss3Terminer_(m) {
  var e = ss3Etat_(m);
  if (e.fini) return e;
  if (!e.toutes) throw new Error('Toutes les zones ne sont pas encore comptées');
  if (!e.reste) throw new Error('Odoo ne répond pas : réessaie dans un moment');
  if (e.reste.length) throw new Error('Encore ' + e.reste.length + ' produit' + (e.reste.length > 1 ? 's' : '') + ' à chercher');
  ss3Fin_(); return ss3Etat_(m);
}
/** Les introuvables deviennent de vrais manquants dans le récap de leur zone (scores, mail du mois), et le bureau reçoit la liste. Rien n'est écrit dans Odoo. */
function ss3Fin_() {
  var v = verrou_();
  try { if (ss3FiniLe_()) return; setReglage_('ss3_fini', moisCourant_() + ':' + modeInv_(ss3_())); } finally { v.releaseLock(); }
  var invs = ss3Invs_().filter(function (i) { return i.statut === 'termine'; }), sv = ss3Suivi_(), cpt = ss3Comptes_(), par = {}, l = [], s = {}, a = {};
  var pids = Object.keys(sv).filter(function (p) { return sv[p].statut === 'introuvable' && !(cpt[p] > sv[p].date); });
  if (pids.length) try { s = lacStock_(ss3_().id); a = lacArticles_(pids.map(Number)); } catch (e) { /* références absentes : le numéro suffit */ }
  pids.forEach(function (p) {
    var q = (s[p] || {}).q || 0, x = a[p] || {}, o = { pid: Number(p), ref: x.ref || p, nom: x.nom || '', odooU: q, compteU: 0, odooPal: null, comptePal: null, zone: sv[p].zone };
    var i = invs.filter(function (k) { return ss3Zone_(k) === sv[p].zone; }).pop() || invs[invs.length - 1];
    if (i) (par[i.id] = par[i.id] || []).push(o);
    l.push(o);
  });
  Object.keys(par).forEach(function (id) {
    var r = lacJson_(inventaireDe_(id).recap, null); if (!r) return;
    r.manquants = (r.manquants || []).concat(par[id]); if (r.nb) r.nb.manquants = r.manquants.length;
    var t = JSON.stringify(r); if (t.length <= LAC_CELLULE_MAX) majLigne_('Inventaires', 'id', id, { recap: t });
  });
  try {
    var noms = invs.map(ss3Zone_).filter(function (z, i, t) { return t.indexOf(z) === i; });
    ss3Envoi_(modeInv_(ss3_()) === 'essai', 'SS3 terminé : ' + noms.length + ' zones comptées, ' + (l.length ? l.length + ' produit' + (l.length > 1 ? 's introuvables' : ' introuvable') : 'aucun produit introuvable'),
      '<p>Toutes les zones du SS3 sont comptées pour ' + esc_(moisFr_(moisCourant_())) + '.</p>' + (l.length ? '<p><b>Ces produits sont dans Odoo, mais personne ne les a trouvés.</b> Rien n\'a été rempli pour eux : à vérifier avant de corriger.</p>' +
        lacTableau_(['Article', 'Zone', 'Odoo'], l.map(function (x) { return [esc_(x.ref) + '<br><small>' + esc_(x.nom) + '</small>', esc_(x.zone || 'sans zone'), nb_(x.odooU) + ' unités']; })) : '<p>Tous les produits ont été trouvés.</p>'));
  } catch (e) { Logger.log('SS3 terminé, mail non envoyé : ' + e.message); }
}

/* ---------- Mail ---------- */
/** Ces mails montrent le stock : le bureau et la boîte de la direction (réglage « lac_mail_perso »), jamais l'adresse commune du dépôt. */
function ss3Envoi_(essai, sujet, corps, pdf) {
  var perso = reglage_('lac_mail_perso', ''), x = { to: LAC_DESTINATAIRES + (perso ? ',' + perso : ''), name: 'EJEM Inventaire', subject: (essai ? '[ESSAI] ' : '') + sujet,
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:720px">' + corps + alerteCle_() + '</div>' };
  if (pdf) x.attachments = [pdf];
  MailApp.sendEmail(x);
}
/** « 13 cartons », « 13 cartons + 30 », ou des unités si le carton n'est pas connu. */
function ss3Qte_(u, upp) {
  if (u === null || u === undefined) return '–';
  var s = u < 0 ? '−' : '', a = Math.abs(u), c = upp > 1 ? Math.floor(a / upp + 1e-9) : 0, r = Math.round((a - c * (upp || 0)) * 1000) / 1000;
  return s + (c ? c + ' carton' + (c > 1 ? 's' : '') + (r ? ' + ' + nb_(r) : '') : nb_(a) + ' unité' + (a >= 2 ? 's' : ''));
}
function ss3Mail_(inv, r, pdf) {
  var part = partsDe_(inv.id)[0] || {}, c1 = lacJson_(part.comptes, {}), c2 = lacJson_(inv.comptes2, {}), zone = ss3Zone_(inv), essai = inv.mode !== 'reel', ec = r.ecarts.concat(r.hors), h = function (d) { return Utilities.formatDate(new Date(d), TZ, 'HH:mm').replace(':', 'h'); };
  var s = function (n) { return n > 1 ? 's' : ''; }, bloc = function (n, t, d) { return '<td style="background:#f2f3f5;border-radius:8px;padding:10px;text-align:center;width:33%"><b style="display:block;font-size:26px;color:#714B67">' + n + '</b>' + t + '<br><b>' + d + '</b></td>'; };
  var art = function (x) { return '<b>' + esc_(x.ref) + '</b><br><small>' + esc_(x.nom) + '</small>'; }, upp = function (x) { return (r.produits[x.pid] || {}).upp || 0; }, u = function (c, p) { return c[p] ? Number(c[p].u) : null; };
  var etat = essai ? '<p><b>Mode ESSAI</b> : rien n\'a été envoyé dans Odoo.</p>' :
    inv.odoo === 'envoye' ? '<p>Les quantités sont dans Odoo : Inventaire > Opérations > Ajustements > Inventaire physique. Contrôle après envoi : conforme.</p>' :
    inv.odoo === 'anomalie' ? '<p><b style="color:#c0392b">Le contrôle après envoi a trouvé ' + (r.controle || []).length + ' différence(s) : ne pas « Appliquer » ces articles avant vérification.</b></p><ul>' + (r.controle || []).map(function (a) { return '<li>' + esc_(a) + '</li>'; }).join('') + '</ul>' :
    '<p><b style="color:#c0392b">L\'envoi dans Odoo a échoué</b> (' + esc_(inv.erreur) + '). Rien à appliquer.</p>';
  ss3Envoi_(essai, (inv.odoo === 'anomalie' || inv.odoo === 'erreur' ? 'ANOMALIE – ' : '') + 'SS3, zone ' + zone + ' terminée : ' + r.conformes + ' article' + s(r.conformes) + ' à appliquer, ' + ec.length + ' avec écart',
    '<p><b>Comptée par</b> ' + esc_(ss3Premiers_(part).join(' puis ')) + ', de ' + h(part.debut) + ' à ' + h(part.fin || inv.fin) + '.' + (inv.second ? ' <b>Recomptée par</b> ' + esc_(inv.second) + '.' : '') + '</p>' + etat +
    '<table style="border-collapse:separate;border-spacing:8px;width:100%"><tr>' + bloc(r.conformes, 'sans écart', '« Appliquer » dans Odoo') + bloc(ec.length, 'avec écart', 'à vérifier par la direction') + bloc(r.mouvements.length, 'sortis ou entrés pendant le comptage', 'déjà pris en compte') + '</tr></table>' +
    '<p>Si Odoo signale un conflit au moment d\'appliquer, l\'article a bougé depuis ce mail : choisir <b>« Garder la différence »</b>.</p>' +
    (ec.length ? '<h3 style="color:#714B67">Les écarts</h3>' + lacTableau_(['Article', 'Odoo', '1er comptage', '2e comptage', 'Écart'], ec.map(function (x) { var k = upp(x); return [art(x) + (x.rangeA ? '<br><small>rangé dans Odoo à ' + esc_(x.rangeA) + '</small>' : ''), ss3Qte_(x.odooU, k), ss3Qte_(u(c1, x.pid), k), ss3Qte_(u(c2, x.pid), k), (x.compteU > x.odooU ? '+' : '') + ss3Qte_(Math.round((x.compteU - x.odooU) * 1000) / 1000, k)]; })) : '') +
    (r.introuvables.length ? '<p style="background:#fbefe0;border-radius:8px;padding:10px;color:#8a4a08"><b>' + r.introuvables.length + ' produit' + s(r.introuvables.length) + ' introuvable' + s(r.introuvables.length) + ' : ' + r.introuvables.map(function (x) { return esc_(x.ref); }).join(', ') + '.</b> Ne rien appliquer pour ' + (r.introuvables.length > 1 ? 'eux' : 'lui') + '. On ' + (r.introuvables.length > 1 ? 'les' : 'le') + ' cherche encore dans les autres zones.</p>' : '') +
    (r.sansCode.length ? '<h3 style="color:#714B67">' + r.sansCode.length + ' article' + s(r.sansCode.length) + ' sans code-barres, pour Asma</h3>' + lacTableau_(['Article', 'Carton'], r.sansCode.map(function (x) { return [art(x), upp(x) ? nb_(upp(x)) + ' unités' : '–']; })) : '') +
    (pdf ? '<p>Le détail est dans le PDF joint.</p>' : ''), pdf);
}

/** Comptages du SS3 corrigés des ventes et arrivées faites après le comptage de chaque article : même règle qu'au Lac. */
function ss3Ajuster_(comptes, mv, attendus) {
  var st = {}; attendus.forEach(function (a) { st[a.pid] = a.qte; });
  Object.keys(comptes).forEach(function (p) { var c = comptes[p]; if (c.u > 0 && mv[p]) { c = Object.assign({}, c); c.u = lacTotal_([{ q: c.u, t: c.t }], mv[p], st[p] || 0); comptes[p] = c; } });
}
/** Premier comptage d'une zone, avec l'heure de chaque article ; le second le remplace. */
function ss3Tous_(inv) { var r = {}; partsDe_(inv.id).forEach(function (p) { var c = lacJson_(p.comptes, {}); Object.keys(c).forEach(function (k) { r[k] = c[k]; }); }); return fusion2e_(r, lacJson_(inv.comptes2, {})); }
/** Récap du SS3 : totaux en articles, « cartons » seulement si l'article a un seul conditionnement carton, introuvables à part (pas encore des manquants). */
function ss3Recap_(r, attendus, comptes, avecCode) {
  var ca = function (u, pid) { var p = r.produits[pid] || {}; return palettes_(u, p.upp); }, memo = ss3Memo_(), zones = r.parZone.map(function (x) { return x.zone; });
  [r.ecarts, r.manquants, r.hors, r.mouvements].forEach(function (l) { l.forEach(function (x) { x.odooPal = ca(x.odooU, x.pid); x.comptePal = ca(x.compteU, x.pid); }); });
  r.introuvables = r.manquants.filter(function (x) { return x.odooU > 0 && (!memo[x.pid] || zones.indexOf(memo[x.pid]) >= 0); });
  r.manquants = []; r.corriges = [];
  r.points = r.ecarts.length + r.hors.length + r.introuvables.length;
  var vus = Object.keys(comptes).filter(function (k) { return Number(comptes[k].u) > 0; });
  r.palettes = vus.length;
  r.attendu = attendus.length;
  r.sansCode = vus.filter(function (k) { return !avecCode[k]; }).map(function (k) { var p = r.produits[k] || {}; return { pid: Number(k), ref: p.ref || k, nom: p.nom || '' }; }).sort(function (a, b) { return String(a.ref).localeCompare(String(b.ref)); });
  return r;
}

/** Notes tapées sur les articles, pour le PDF. */
function ss3Notes_(inv, r) {
  var l = [];
  partsDe_(inv.id).forEach(function (p) { var c = lacJson_(p.comptes, {}); Object.keys(c).forEach(function (k) { if (c[k].nt) { var a = r.produits[k] || {}; l.push({ ref: a.ref || k, nom: a.nom || '', zone: p.zone, note: c[k].nt }); } }); });
  return l;
}

/** Une cellule Google Sheet accepte 50 000 caractères : noms retirés, puis listes coupées (le PDF reste complet, « nb » garde les vrais nombres). */
function recapTexte_(r) {
  var x = { conformes: r.conformes, parZone: r.parZone, unite: r.unite }, l = ['ecarts', 'manquants', 'hors', 'mouvements'], nb = {};
  l.forEach(function (k) { x[k] = r[k]; nb[k] = r[k].length; });
  var t = JSON.stringify(x);
  if (t.length <= LAC_CELLULE_MAX) return t;
  x.nb = nb; x.coupe = true;
  l.forEach(function (k) { x[k] = r[k].map(function (a) { var o = {}; Object.keys(a).forEach(function (c) { if (c !== 'nom') o[c] = a[c]; }); return o; }); });
  for (var max = 400; max > 0 && (t = JSON.stringify(x)).length > LAC_CELLULE_MAX; max -= 50) l.forEach(function (k) { x[k] = x[k].slice(0, max); });
  return t;
}

/* ===================== Administration (onglet « SS3 ») ===================== */

/** Fiches à corriger dans Odoo, pour les articles en stock au SS3. Relu à chaque ouverture : une fiche corrigée disparaît de la liste. */
function ss3Fiches_() {
  var stock = {}, conds = conditionnements_(), par = {}, r = [], sans = 0;
  odoo_('stock.quant', 'search_read', [[['location_id', 'in', [ss3_().id]], ['quantity', '!=', 0]]], { fields: ['product_id'] }).forEach(function (x) { stock[m2o_(x.product_id)] = true; });
  var pids = Object.keys(stock).map(Number), cartons = cartonsDe_(conds);
  Object.keys(conds).forEach(function (k) { var x = conds[k]; if (stock[x.p]) (par[x.p] = par[x.p] || []).push(x); });
  (pids.length ? odoo_('product.product', 'read', [pids], { fields: ['default_code', 'name', 'x_studio_pcb'], context: { active_test: false } }) : []).forEach(function (p) {
    var c = cartons[p.id] || [], pcb = Number(p.x_studio_pcb || 0), dire = function (t) { r.push({ pid: p.id, ref: p.default_code || String(p.id), nom: p.name || '', texte: t }); };
    if (!c.length) sans++;
    if (c.length && pcb > 0 && c.indexOf(pcb) < 0) dire('PCB ' + nb_(pcb) + ' sur la fiche, mais carton de ' + c.map(nb_).join(' ou ') + ' dans les conditionnements. L\'appli compte avec le conditionnement.');
    if (c.length > 1) dire('Plusieurs cartons différents : ' + c.map(nb_).join(', ') + '. Le magasinier choisit si le carton n\'est pas scanné.');
    (par[p.id] || []).forEach(function (x) {
      var n = /^\s*(?:carton|sac|sachet|fardeau|paquet)s?\D{0,4}(\d[\d\s\u00a0\u202f]*)/i.exec(x.n), v = n ? Number(n[1].replace(/\D/g, '')) : 0;
      if (v && v !== x.u) dire('Conditionnement « ' + x.n + ' » enregistré à ' + nb_(x.u) + ' unité(s) dans Odoo' + (x.u > 1 ? '. L\'appli compte ' + nb_(x.u) + '.' : '. Ce code n\'ajoute rien, l\'unité est à corriger.'));
      else if (x.g === 'autre') dire('Conditionnement « ' + x.n + ' » : ni carton, ni sac, ni palette. Ce code n\'ajoute rien.');
    });
  });
  return { liste: r.sort(function (a, b) { return String(a.ref).localeCompare(String(b.ref)); }), total: pids.length, sansCarton: sans };
}
function adminSs3(cle) {
  admin_(cle);
  var f = null, att = null;
  try { f = ss3Fiches_(); att = odoo_('stock.quant', 'search_read', [[['location_id', 'in', [ss3_().id]], ['inventory_quantity_set', '=', true]]], { fields: ['product_id'] }).length; } catch (e) { /* Odoo n'a pas répondu */ }
  return { mode: reglage_('ss3_mode', 'essai') === 'reel' ? 'reel' : 'essai', depot: essai_() ? 'essai' : 'reel', attente: att, fiches: f,
    signaux: lire_('Ss3Signaux').filter(function (s) { return s.vu !== 'oui'; }).reverse().map(function (s) { return { id: s.id, date: s.date, ref: s.ref, texte: s.type === 'code' ? 'Code inconnu : ' + s.code : 'Note : ' + s.texte, zone: s.zone, par: s.par }; }) };
}
function adminSs3Action(cle, quoi, x) {
  admin_(cle);
  if (quoi === 'vu') majLigne_('Ss3Signaux', 'id', x, { vu: 'oui' });
  else if (quoi === 'mode' && (x === 'essai' || x === 'reel')) setReglage_('ss3_mode', x);
  else throw new Error('Action inconnue');
  return adminSs3(cle);
}
