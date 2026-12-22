/**
 * EJEM Stock – inventaire du SS3 avec le même écran que le magasin Lac (demande de Fares, 22/12/2026).
 *  - scan ou recherche ; quantités gardées et envoyées en UNITÉS ; un carton ou un sac scanné ajoute son contenu ;
 *  - unités par carton = conditionnement Odoo du code-barres, jamais le PCB ; sans conditionnement carton, rien n'est deviné ;
 *  - ni stock Odoo, ni écart envoyés au téléphone ; second comptage obligatoire quand toutes les zones sont finies ;
 *  - jamais de 0 envoyé : un article pas trouvé garde sa quantité dans Odoo et figure dans le PDF ;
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
  var conds = conditionnements_(), r = lacRef_([ss3_().id], conds);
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
function ss3De_(comptes, second) {
  var r = {};
  Object.keys(comptes || {}).forEach(function (k) {
    var pid = parseInt(k, 10), x = comptes[k] || {}, q = Math.round(Number(x.q) * 1000) / 1000;
    if (!(pid > 0) || !isFinite(q) || q < 0 || q > 9999999) return;
    // Au second comptage, « pas trouvé » (0) remplace aussi le premier chiffre.
    var o = { u: q, n: second || q > 0 ? 1 : 0 }, nt = String(x.n || '').trim().slice(0, 140);
    if (nt) o.nt = nt;
    if (Number(x.c) > 1) o.c = Number(x.c);
    if (second) o.t = Number(x.t) || Date.now();
    r[pid] = o;
  });
  return r;
}

/** Vue d'une zone pour le téléphone. « derniers » : articles rangés d'habitude dans la zone et encore en stock (peut-être oubliés). */
function ss3Vue_(inv, part) {
  var memo = memoireZones_(inv.emplacement_id), pids = Object.keys(memo).filter(function (p) { return memo[p] === part.zone; }), der = [];
  if (pids.length) { try { var s = lacStock_(inv.emplacement_id); der = pids.filter(function (p) { return s[p] && s[p].q > 0; }).map(Number); } catch (e) { der = []; } }
  return { ss3: true, derniers: der, comptage: { id: part.id, zone: part.zone, nom: 'SS3 · zone ' + part.zone, mode: inv.mode, statut: 'en_cours',
    comptes: ss3Vers_(lacJson_(part.comptes, {})), aRecompter: [], recomptes: {} } };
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

/** Enregistrement régulier : une zone en cours, ou le second comptage (alors fusionné avec celui des collègues). */
function ss3Sauver_(m, q) {
  if (q.recomptes) return { recomptes: ss3Vers_(ss3Fusion_(q)) };
  var p = ss3Part_(m, q.id);
  if (p.statut === 'terminee') return { statut: 'termine' };
  // Zone ouverte par erreur puis quittée sans rien compter : elle redevient libre.
  if (q.abandon && !Object.keys(lacJson_(p.comptes, {})).length) {
    supprimerLigne_('Parts', 'id', p.id);
    if (!partsDe_(p.inventaire_id).length) majLigne_('Inventaires', 'id', p.inventaire_id, { statut: 'annule', fin: new Date().toISOString() });
    return { statut: 'annule' };
  }
  var now = new Date().toISOString(), ch = { maj: now };
  if (q.comptes) ch.comptes = lacTexte_(ss3De_(q.comptes));
  ss3Signaux_(m, p.zone, q.signaux);
  majLigne_('Parts', 'id', p.id, ch);
  majLigne_('Inventaires', 'id', p.inventaire_id, { maj: now });
  return { statut: 'en_cours' };
}

/** Second comptage : plusieurs téléphones peuvent se partager la liste, le comptage le plus récent de chaque article est gardé. */
function ss3Fusion_(q) {
  var v = LockService.getScriptLock(); v.waitLock(20000);
  try {
    var inv = trouver_('Inventaires', 'id', String(q.id || ''));
    if (!inv || inv.statut === 'annule' || (inv.statut === 'en_cours' && !inv.a_recompter)) throw new Error('REPRISE:Ce second comptage n\'est plus ouvert.');
    var tous = lacJson_(inv.comptes2, {}), neuf = ss3De_(q.recomptes, true), l = ss3Liste_(inv), change = false;
    if (inv.statut !== 'en_cours') return tous;
    Object.keys(neuf).forEach(function (p) { if (l.tous.indexOf(Number(p)) >= 0 && (!tous[p] || neuf[p].t > Number(tous[p].t || 0))) { tous[p] = neuf[p]; change = true; } });
    if (change) majLigne_('Inventaires', 'id', inv.id, { comptes2: lacTexte_(tous), maj: new Date().toISOString() });
    return tous;
  } finally { v.releaseLock(); }
}
function ss3Liste_(inv) { var x = lacJson_(inv.a_recompter, { e: [], m: [] }); return { ecarts: x.e, manquants: x.m, tous: x.e.concat(x.m) }; }

/** Zone finie. Le téléphone reçoit l'état des zones, jamais le nombre d'écarts. Une zone vide peut être terminée. */
function ss3Finir_(m, q) {
  var p = ss3Part_(m, q.id), inv = inventaireDe_(p.inventaire_id);
  if (p.statut !== 'terminee') {
    var comptes = ss3De_(q.comptes || {});
    Object.keys(comptes).forEach(function (k) { if (!(comptes[k].u > 0)) delete comptes[k]; });
    majLigne_('Parts', 'id', p.id, { comptes: lacTexte_(comptes), maj: new Date().toISOString() });
    ss3Signaux_(m, p.zone, q.signaux, comptes);
    finirZone_(m, { part_id: p.id });
  }
  var ez = etatZones_(inv, m);
  return { fini: true, inventaire_id: inv.id, essai: inv.mode !== 'reel', zones: ez, toutesFinies: ez.every(function (x) { return x.statut === 'terminee'; }) };
}

/** Toutes les zones finies : la liste à recompter est calculée une fois, puis figée. */
function ss3Cloturer_(inv) {
  if (!inv.a_recompter) {
    var r = calculRecap_(inv), pid = function (l) { return l.pid; };
    var x = { e: r.ecarts.concat(r.hors).map(pid), m: r.manquants.filter(function (l) { return l.odooU > 0; }).map(pid) };
    majLigne_('Inventaires', 'id', inv.id, { a_recompter: JSON.stringify(x), comptes2: '{}' });
    inv = inventaireDe_(inv.id);
  }
  var l = ss3Liste_(inv), ou = {}, memo = memoireZones_(inv.emplacement_id), liste = {};
  l.tous.forEach(function (p) { liste[p] = true; });
  partsDe_(inv.id).forEach(function (p) { var c = lacJson_(p.comptes, {}); Object.keys(c).forEach(function (k) { if (liste[k] && c[k].u > 0) (ou[k] = ou[k] || []).push(p.zone); }); });
  l.manquants.forEach(function (p) { if (memo[p]) ou[p] = [memo[p]]; });
  return { ss3: true, derniers: [], comptage: { id: inv.id, zone: '', nom: libelleInv_(inv).replace('Inventaire ', ''), mode: inv.mode, statut: 'a_recompter', comptes: {},
    aRecompter: l.tous, manquants: l.manquants, ou: ou, recomptes: ss3Vers_(lacJson_(inv.comptes2, {})) } };
}

/** Tout est recompté : PDF, mail et, en réel, la colonne « Compté » d'Odoo. */
function ss3Envoyer_(m, q) {
  var tous = ss3Fusion_({ id: q.id, recomptes: q.recomptes || {} }), inv = inventaireDe_(q.id);
  if (inv.statut !== 'termine') {
    var reste = ss3Liste_(inv).tous.filter(function (p) { return !tous[p]; }).length;
    if (reste) throw new Error('Encore ' + reste + ' article' + (reste > 1 ? 's' : '') + ' à recompter');
    var v = LockService.getScriptLock(); v.waitLock(20000);
    try {
      inv = inventaireDe_(q.id);
      if (inv.statut === 'en_cours') {
        if (inv.envoi && Date.now() - Number(inv.envoi) < 360000) throw new Error('Envoi déjà en cours : attends quelques minutes');
        majLigne_('Inventaires', 'id', inv.id, { envoi: String(Date.now()) });
      }
    } finally { v.releaseLock(); }
    try { terminer_(m, { inventaire_id: q.id, ss3: true }); }
    catch (e) { majLigne_('Inventaires', 'id', q.id, { envoi: '' }); throw e; }
  }
  var r = resume_(inventaireDe_(q.id));
  return { fini: true, inventaire: { emplacement: r.emplacement, nom: r.nom, duree: r.duree, palettes: r.palettes, odoo: r.odoo, unite: 'unite' } };
}

/** Récap du SS3 : totaux en articles, et colonne « cartons » remplie seulement si l'article a un seul conditionnement carton. */
function ss3Recap_(r, attendus, comptes) {
  var ca = function (u, pid) { var p = r.produits[pid] || {}; return palettes_(u, p.upp); };
  [r.ecarts, r.manquants, r.hors, r.mouvements].forEach(function (l) { l.forEach(function (x) { x.odooPal = ca(x.odooU, x.pid); x.comptePal = ca(x.compteU, x.pid); }); });
  r.corriges = [];
  r.palettes = Object.keys(comptes).filter(function (k) { return Number(comptes[k].u) > 0; }).length;
  r.attendu = attendus.length;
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
