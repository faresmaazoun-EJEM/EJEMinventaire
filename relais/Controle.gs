/**
 * EJEM Inventaire – pointage des BL à la sortie du dépôt et bilan du soir.
 * Lecture seule dans Odoo : rien n'est écrit, le résultat part par mail (PDF).
 */

var TYPE_BL_DEPOT = 2;        // « Dépôt principal Sidi sofiène: Bons de livraison »
var STOCK_DEPOT = 26;         // SS/Stock (les BL du showroom du Lac sont exclus)
// Motifs des contrôles « non conforme » d'avant la version 6.3 (depuis, un BL ne se termine qu'à 100 %) : gardés pour l'historique.
var MOTIFS = { rupture: 'Rupture de stock', abime: 'Article abîmé', client: 'Client prévenu', autre: 'Autre' };
var BILAN_HEURE = 16, BILAN_MINUTE = 55;

function domaineBL_() { return [['picking_type_id', '=', TYPE_BL_DEPOT], ['location_id', 'child_of', STOCK_DEPOT], ['state', '!=', 'cancel']]; }
/**
 * Transferts internes du dépôt vers le Lac (#02…, robot ou manuels), pointables comme un BL avant le départ.
 * Ils ne comptent NI dans le taux de BL pointés, NI dans les scores, NI dans la prime (choix de Fares, 24/12/2026) :
 * derniersControles_() les ignore, le bilan les montre à part. Dans la feuille Controles, on les reconnaît à leur numéro (#…).
 */
var TYPE_TRANSFERT_DEPOT = 7;   // « Dépôt principal Sidi sofiène: Transferts internes »
function domaineTransfert_() { return [['picking_type_id', '=', TYPE_TRANSFERT_DEPOT], ['location_id', 'child_of', STOCK_DEPOT], ['location_dest_id', 'child_of', LAC_LOC], ['state', 'not in', ['draft', 'cancel']]]; }
function estTransfert_(nom) { return String(nom || '').charAt(0) === '#'; }
function clientBL_(p) { return estTransfert_(p.name) ? 'Transfert vers le Lac' : Array.isArray(p.partner_id) ? p.partner_id[1] : ''; }
function utcOdoo_(d) { return new Date(d).toISOString().replace('T', ' ').slice(0, 19); }
function isoOdoo_(s) { return s ? String(s).replace(' ', 'T') + 'Z' : ''; }

/** Trouve un BL par son code-barres (numéro complet) ou par les derniers chiffres tapés. */
function blChercher_(m, q) {
  var filtre = [], code = String(q.code || '').trim().toUpperCase(), ch = String(q.chiffres || '').replace(/\D/g, '');
  if (code) filtre.push(['name', '=', code]);
  else if (ch.length >= 3) filtre.push(['name', 'ilike', ch], ['date', '>=', utcOdoo_(Date.now() - 15 * 86400000)]);
  else throw new Error('Scanne le BL ou tape au moins 3 chiffres');
  var dem = function (dom) { return ['stock.picking', 'search_read', [dom.concat(filtre)], { fields: ['name', 'partner_id', 'date_done', 'state'], order: 'id desc', limit: 20 }]; };
  var lot = odooLot_([code && estTransfert_(code) ? null : dem(domaineBL_()), !code || estTransfert_(code) ? dem(domaineTransfert_()) : null]);
  var l = lu_(lot[0]).concat(lu_(lot[1]));
  if (ch && !code) l = l.filter(function (p) { return String(p.name).replace(/\D/g, '').slice(-ch.length) === ch; });
  var ctl = derniersControles_(true);
  return { bls: l.map(function (p) {
    var c = ctl[p.id];
    return { id: p.id, name: p.name, client: clientBL_(p), date: isoOdoo_(p.date_done), etat: p.state,
      controle: c ? { nom: c.nom, fin: c.fin, statut: c.statut } : null };
  }) };
}

/** Mouvements d'un BL -> lignes en unités de l'article : { lignes: [{pid, ref, nom, qte, upc}], codes: conditionnements de ces articles }. */
function lignesBL_(moves) {
  var pids = {}; moves.forEach(function (x) { pids[m2o_(x.product_id)] = true; });
  pids = Object.keys(pids).map(Number);
  if (!pids.length) return { lignes: [], codes: {} };
  var lot = odooLot_([['product.product', 'read', [pids], { fields: ['default_code', 'name', 'uom_id', 'x_studio_pcb'], context: { active_test: false } }], demCodes_(pids)]);
  var prods = {}, conds = lu_(lot[1]), uomIds = moves.map(function (x) { return m2o_(x.product_uom); }).concat(conds.map(function (x) { return m2o_(x.uom_id); }));
  lu_(lot[0]).forEach(function (p) { prods[p.id] = p; uomIds.push(m2o_(p.uom_id)); });
  var unites = lu_(odooLot_([demUnites_(uomIds)])[0]), f = {}, par = {};
  unites.forEach(function (u) { f[u.id] = Number(u.factor || 1); });
  moves.forEach(function (x) {
    var pid = m2o_(x.product_id), p = prods[pid] || {}, q = Number(x.state === 'done' || x.quantity ? x.quantity : x.product_uom_qty) || 0;
    var fm = f[m2o_(x.product_uom)] || 1, fp = f[m2o_(p.uom_id)] || 1;
    var l = par[pid] || (par[pid] = { pid: pid, ref: p.default_code || '', nom: p.name || '', qte: 0, upc: Number(p.x_studio_pcb || 0) });
    l.qte = Math.round((l.qte + q * fm / fp) * 1000) / 1000;
  });
  var lignes = Object.keys(par).map(function (k) { return par[k]; }).filter(function (l) { return l.qte > 0; })
    .sort(function (a, b) { return String(a.ref).localeCompare(String(b.ref)); });
  return { lignes: lignes, codes: conditionnementsDe_(conds.filter(function (x) { var l = par[m2o_(x.product_id)]; return l && l.qte > 0; }), unites) };
}

function blOuvrir_(m, q) {
  var id = parseInt(q.bl_id, 10);
  var dem = function (dom) { return ['stock.picking', 'search_read', [dom.concat([['id', '=', id]])], { fields: ['name', 'partner_id', 'date_done', 'state'] }]; };
  var lot = odooLot_([dem(domaineBL_()), dem(domaineTransfert_()), ['stock.move', 'search_read', [[['picking_id', '=', id], ['state', '!=', 'cancel']]],
    { fields: ['product_id', 'quantity', 'product_uom_qty', 'product_uom', 'state'] }]]);
  var p = lu_(lot[0])[0] || lu_(lot[1])[0];
  if (!p) throw new Error('BL introuvable (ni un BL du dépôt, ni un transfert vers le Lac)');
  var o = lignesBL_(lu_(lot[2])), lignes = o.lignes, codes = o.codes;
  // Carton = PCB de la fiche article ; sinon le plus GRAND conditionnement hors palette (un sac ou un pack n'est pas un carton).
  var carton = {};
  Object.keys(codes).forEach(function (k) { var c = codes[k]; if (c.k === 'carton' && (!carton[c.p] || c.u > carton[c.p])) carton[c.p] = c.u; });
  lignes.forEach(function (l) { if (!(l.upc > 0) && carton[l.pid]) l.upc = carton[l.pid]; });
  var c = derniersControles_(true)[id];
  return { bl: { id: id, name: p.name, client: clientBL_(p), date: isoOdoo_(p.date_done), etat: p.state },
    lignes: lignes, codes: codes, manuel: manuelAutorise_(), essai: essai_(),
    deja: c ? { nom: c.nom, fin: c.fin, statut: c.statut } : null };
}

function pointesPropres_(x) {
  var r = {};
  Object.keys(x || {}).forEach(function (k) {
    var pid = parseInt(k, 10), v = x[k] || {}, u = Number(v.u), n = parseInt(v.n, 10) || 0, man = Number(v.man) || 0, tape = Number(v.tape) || 0;
    if (pid > 0 && isFinite(u) && u >= 0) r[pid] = { u: u, n: n, man: man >= 0 ? man : 0, tape: tape >= 0 && isFinite(tape) ? tape : 0 };
  });
  return r;
}

/** Lignes du BL relues dans Odoo et comparées au pointage du téléphone. */
function comparerBL_(m, q) {
  var o = blOuvrir_(m, q), pointes = pointesPropres_(q.pointes);
  if (!manuelAutorise_()) Object.keys(pointes).forEach(function (k) {
    if (pointes[k].man) throw new Error('Le pointage à la main est interdit : scanne les cartons');
  });
  return { bl: o.bl, r: conformiteBL_(o.lignes, pointes), vide: !o.lignes.length };
}

/** Fin du contrôle d'un BL : seulement à 100 % du BL, ni moins ni plus (règle de Fares, 24/12/2026). */
function blTerminer_(m, q) {
  // Même pointage (même début) déjà enregistré : le téléphone n'avait pas reçu la réponse.
  var deja = q.debut && lire_('Controles').filter(function (c) { return String(c.bl_id) === String(parseInt(q.bl_id, 10)) && c.magasinier_id === m.id && c.debut === String(q.debut) && c.statut === 'conforme'; })[0];
  if (deja) { blOublier_(deja.bl_id); return { statut: 'conforme', ecarts: 0, manuel: Number(deja.manuel || 0), deja: true }; }
  var o = comparerBL_(m, q), r = o.r;
  if (o.vide || !r.conforme) throw new Error('BL incomplet : le camion part seulement avec 100 % du BL' + (r.ecarts.length ? ' (à revoir : ' + r.ecarts.slice(0, 5).map(function (l) { return l.ref; }).join(', ') + ')' : ''));
  ajouter_('Controles', { id: 'CTL-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '-' + o.bl.id, bl_id: o.bl.id, bl: o.bl.name, client: o.bl.client,
    magasinier_id: m.id, nom: m.nom, mode: essai_() ? 'essai' : 'reel', debut: q.debut || new Date().toISOString(), fin: new Date().toISOString(),
    statut: 'conforme', motif: '', texte: '', lignes: JSON.stringify(r.lignes), manuel: r.manuel, pdf_id: '' });
  blOublier_(o.bl.id);
  return { statut: 'conforme', ecarts: 0, manuel: r.manuel };
}

/** Le magasinier a voulu terminer un BL incomplet : noté pour le bilan du soir (une ligne par BL, la dernière tentative). */
function blBloquer_(m, q) {
  var o = comparerBL_(m, q);
  if (o.vide || o.r.conforme) return { bloque: false };
  var x = { bl_id: o.bl.id, bl: o.bl.name, client: o.bl.client, magasinier_id: m.id, nom: m.nom, date: new Date().toISOString(),
    manque: JSON.stringify(o.r.ecarts.map(function (l) { return { ref: l.ref, u: Math.round(-l.ecartU * 1000) / 1000, upc: l.upc }; })) };
  if (trouver_('BlocagesBL', 'bl_id', o.bl.id)) majLigne_('BlocagesBL', 'bl_id', o.bl.id, x); else ajouter_('BlocagesBL', x);
  return { bloque: true };
}

/** BL bloqués depuis moins de 7 jours et pas terminés depuis. ctl : derniersControles_(true). */
var BLOCAGE_JOURS = 7;
function blBloques_(ctl, now) {
  var lim = new Date(new Date(now).getTime() - BLOCAGE_JOURS * 86400000).toISOString();
  return lire_('BlocagesBL').filter(function (x) { var c = ctl[x.bl_id]; return x.date >= lim && !(c && c.fin >= x.date); })
    .map(function (x) { return { id: Number(x.bl_id), bl: x.bl, client: x.client, nom: x.nom, date: x.date, manque: JSON.parse(x.manque || '[]') }; })
    .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
}

/** Dernier contrôle de chaque BL : {bl_id: ligne}. Les transferts vers le Lac n'y sont que si on les demande. */
function derniersControles_(avecTransferts) {
  var r = {};
  lire_('Controles').forEach(function (c) { if (!avecTransferts && estTransfert_(c.bl)) return; if (!r[c.bl_id] || c.fin > r[c.bl_id].fin) r[c.bl_id] = c; });
  return r;
}

/**
 * Ce que le score du mois lit dans les pointages, sans relire tout l'onglet à chaque accueil (il grossit chaque mois) :
 * debut = premier jour de pointage, vus = tous les BL pointés {id: true}, mois = derniers contrôles finis ce mois-là, en unités pointées et scannées.
 */
function resumeControles_(mois) {
  var g = garde_('Controles', 'ctl_v1_' + mois, function () {
    var ctl = derniersControles_(), l = [];
    Object.keys(ctl).forEach(function (k) {
      var c = ctl[k], tot = 0, scan = 0;
      if (moisDe_(c.fin) !== mois) return;
      lacJson_(c.lignes, []).forEach(function (x) { var u = Number(x.pointeU || 0); tot += u; scan += Math.max(0, u - Math.min(Number(x.manU || 0), u)); });
      l.push([c.statut === 'conforme' ? 1 : 0, tot, scan]);
    });
    return { debut: debutPointage_(ctl), vus: Object.keys(ctl).join(','), mois: l };
  });
  var vus = {}; g.vus.split(',').forEach(function (k) { if (k) vus[k] = true; });
  return { debut: g.debut, vus: vus, mois: g.mois };
}

function libelleMotif_(c) { return c.motif ? (MOTIFS[c.motif] || c.motif) + (c.texte ? ' : ' + c.texte : '') : ''; }

function pdfControle_(c, r) {
  var essai = c.mode !== 'reel';
  var cols = [['Réf.', function (l) { return l.ref; }], ['Article', function (l) { return l.nom; }],
    ['Attendu (u)', function (l) { return nb_(l.attenduU); }], ['Pointé (u)', function (l) { return nb_(l.pointeU); }],
    ['Écart (u)', function (l) { return nb_(l.ecartU); }], ['Cartons att./pointés', function (l) { return l.upc ? nb_(l.attenduC) + ' / ' + nb_(l.pointeC) : '–'; }],
    ['État', function (l) { return { ok: 'OK', manque: 'MANQUE', trop: 'EN TROP', pas_dans_bl: 'PAS DANS LE BL' }[l.statut] + (l.tapU ? ' (scan + quantité : ' + nb_(l.tapU) + ' u)' : '') + (l.manU ? ' (dont ' + nb_(l.manU) + ' u sans scan)' : ''); }]];
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('pointage', c.nom, essai) + '</style></head><body>' + bandeauEssai_(essai) +
    '<h1>Bon de livraison ' + esc_(c.bl) + '</h1><p>' + (estTransfert_(c.bl) ? '' : 'Client : ') + esc_(c.client) + '</p>' +
    '<p><span class="k"><b>Magasinier :</b> ' + esc_(c.nom) + '</span><span class="k"><b>Contrôlé le :</b> ' + dateFr_(c.fin) + '</span></p>' +
    '<p style="font-size:13pt;color:' + (r.conforme ? '#017E84' : '#c0392b') + '"><b>' + (r.conforme ? 'CONFORME' : 'NON CONFORME') + '</b>' +
    (c.motif ? ' – motif : ' + esc_(libelleMotif_(c)) : '') + '</p>' +
    (r.manuel ? '<p>' + r.manuel + ' ligne(s) pointée(s) à la main (sans scan).</p>' : '') +
    tableau_('Lignes du BL', r.lignes, cols, '#714B67') + '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'bl.html').getAs('application/pdf').setName(c.bl.replace(/\W/g, '-') + (essai ? '-ESSAI' : '') + '.pdf');
}

/* ===================== Bilan du soir (16 h 55, lundi à samedi) ===================== */
/* Heure EXACTE : un déclencheur « à une date précise » est reprogrammé à chaque envoi pour le jour ouvré suivant
   (un déclencheur quotidien Google n'est précis qu'à ± 15 min). Filet : bilanSecours, chaque jour vers 17 h 30,
   envoie le bilan s'il n'est pas parti et refait la chaîne. */

/** Prochain 16 h 55 (heure de Tunis) strictement après « apres », dimanche exclu. */
function prochainBilan_(apres) {
  var d = apres || new Date(), p2 = function (n) { return (n < 10 ? '0' : '') + n; };
  for (var i = 0; i < 9; i++) {
    var j = new Date(d.getTime() + i * 86400000);
    var t = new Date(Utilities.formatDate(j, TZ, 'yyyy-MM-dd') + 'T' + p2(BILAN_HEURE) + ':' + p2(BILAN_MINUTE) + ':00' + Utilities.formatDate(j, TZ, 'XXX'));
    if (t.getTime() > d.getTime() && Utilities.formatDate(t, TZ, 'u') !== '7') return t;
  }
  return null;
}

function supprimerDeclencheurs_(noms) {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction && noms.indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
}

/** Programme le prochain bilan à l'heure exacte (remplace l'ancien déclencheur bilanSoir). */
function programmerBilan_(apres) {
  supprimerDeclencheurs_(['bilanSoir']);
  var t = prochainBilan_(apres);
  ScriptApp.newTrigger('bilanSoir').timeBased().at(t).create();
  setReglage_('bilan_prochain', t.toISOString());
  return t;
}

/** À lancer une fois dans l'éditeur (et après tout changement d'heure) : bilan à 16 h 55 exactes + filet de 17 h 30. */
function activerBilan() {
  supprimerDeclencheurs_(['bilanSoir', 'bilanSecours']);
  var t = programmerBilan_();
  ScriptApp.newTrigger('bilanSecours').timeBased().atHour(17).nearMinute(30).everyDays(1).inTimezone(TZ).create();
  Logger.log('Prochain bilan : ' + Utilities.formatDate(t, TZ, 'EEEE dd/MM/yyyy HH:mm'));
  return t;
}

/** Filet de sécurité : si le bilan du jour n'est pas parti (déclencheur perdu), l'envoie et refait la chaîne. */
function bilanSecours(maintenant) {
  var now = maintenant instanceof Date ? maintenant : new Date(), jour = Utilities.formatDate(now, TZ, 'yyyy-MM-dd');
  try { mensuelAuto_(now); } catch (e) { Logger.log('Situation mensuelle : ' + e); }   // le 27 au soir (Mensuel.gs), avant le bilan : une panne du bilan ne le bloque pas
  var dernier = reglage_('bilan_dernier', ''), res = null;
  if (Utilities.formatDate(now, TZ, 'u') !== '7' && Utilities.formatDate(now, TZ, 'HHmm') >= ('' + BILAN_HEURE + BILAN_MINUTE) &&
      (!dernier || Utilities.formatDate(new Date(dernier), TZ, 'yyyy-MM-dd') !== jour)) res = bilanSoir(now);
  programmerBilan_(now);
  try { noterDates_(now); } catch (e) { /* EJEM Qualité : rattrapé demain à 7 h */ }
  return res;
}

function bilanSoir(maintenant) { return tache_('bilanSoir', function () { return bilanSoir_(maintenant); }); }
function bilanSoir_(maintenant) {
  // Le déclencheur horaire passe un objet « événement » en argument : seule une vraie date (tests) est prise en compte.
  var parDeclencheur = !(maintenant instanceof Date || typeof maintenant === 'string');
  var now = parDeclencheur ? new Date() : new Date(maintenant);
  if (parDeclencheur) { try { programmerBilan_(now); } catch (e) { Logger.log('Reprogrammation du bilan : ' + e); } }
  if (Utilities.formatDate(now, TZ, 'u') === '7') return null;   // dimanche
  var depuis = reglage_('bilan_dernier', '') || new Date(now.getTime() - 86400000).toISOString();
  var ctl = derniersControles_(), debut = debutPointage_(ctl), moisDebut = moisBilan_(debut, jourBilan_(now).slice(0, 7))[0];
  // Une seule lecture d'Odoo : les BL validés depuis le début du graphique mensuel (ou depuis le dernier bilan).
  var lim = new Date(new Date(moisDebut + '-01T00:00:00Z').getTime() - 86400000).toISOString(); if (depuis < lim) lim = depuis;
  var valides = odoo_('stock.picking', 'search_read', [domaineBL_().concat([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(lim)], ['date_done', '<', utcOdoo_(now)]])],
    { fields: ['name', 'partner_id', 'date_done'], order: 'date_done asc' })
    .map(function (p) { return { id: p.id, bl: p.name, client: Array.isArray(p.partner_id) ? p.partner_id[1] : '', date: new Date(isoOdoo_(p.date_done)).toISOString() }; });
  var tous = Object.keys(ctl).map(function (k) { return ctl[k]; }).filter(function (c) { return c.fin >= lim; })
    .map(function (c) { return { id: Number(c.bl_id), bl: c.bl, client: c.client, nom: c.nom, fin: c.fin, statut: c.statut, motif: libelleMotif_(c), lignes: JSON.parse(c.lignes || '[]') }; });
  var mois0 = jourBilan_(now).slice(0, 7), pids = {}, codes = null;
  tous.forEach(function (c) { if (c.fin >= depuis || jourBilan_(c.fin).slice(0, 7) === mois0) c.lignes.forEach(function (l) { if (Number(l.manU)) pids[l.pid] = true; }); });
  try { codes = codesCarton_(Object.keys(pids).map(Number)); } catch (e) { Logger.log('Codes carton du bilan : ' + e); }
  var bloques = [];
  try { bloques = blBloques_(derniersControles_(true), now); } catch (e) { Logger.log('BL bloqués du bilan : ' + e); }
  var chiffres = chiffresBilan_({ depuis: depuis, now: now.toISOString(), debut: debut, valides: valides, controles: tous, codes: codes, bloques: bloques.filter(function (x) { return !estTransfert_(x.bl); }) });
  var lim30 = new Date(now.getTime() - 30 * 86400000).toISOString(), sans = chiffres.sans;
  var s = statsBilan_(tous.filter(function (c) { return c.fin >= lim30; }), depuis);
  var b = { depuis: depuis, jusqua: now.toISOString(), stats: s, chiffres: chiffres, controles: chiffres.controles, sansControle: sans, valides: chiffres.periode.valides, sansCodes: !codes };
  try {
    b.kpi = kpi_(1, now);
  } catch (e) { b.kpi = null; }
  try {
    b.attente = lire_('Inventaires').filter(function (i) { return i.statut === 'en_cours'; }).map(function (i) {
      var ez = etatZones_(i), finies = ez.filter(function (x) { return x.statut === 'terminee'; }).length;
      return { emp: i.emplacement, debut: i.debut, finies: finies, total: ez.length, nom: i.nom, mode: i.mode };
    });
  } catch (e) { b.attente = []; }
  try { b.transferts = transfertsBilan_(depuis, now, bloques.filter(function (x) { return estTransfert_(x.bl); })); } catch (e) { b.transferts = null; Logger.log('Transferts du bilan : ' + e); }
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT), essai = essai_();
  if (dest) MailApp.sendEmail({
    to: dest,
    subject: (essai ? '[ESSAI] ' : '') + (chiffres.alertes.some(function (a) { return a.niveau === 'urgent'; }) ? 'ALERTE – ' : '') + 'Bilan pointage BL du ' + Utilities.formatDate(now, TZ, 'dd/MM/yyyy') + ' – ' +
      (s.tauxJour === null ? 'aucun contrôle' : s.tauxJour + ' % conformes') + ', ' + sans.length + ' BL sans contrôle',
    htmlBody: htmlBilan_(b), attachments: [Utilities.newBlob(htmlBilan_(b, true), 'text/html', 'bilan.html').getAs('application/pdf').setName('Bilan-BL-' + Utilities.formatDate(now, TZ, 'yyyy-MM-dd') + '.pdf')],
    name: 'EJEM Pointage BL'
  });
  setReglage_('bilan_dernier', now.toISOString());
  return b;
}

/** Transferts dépôt → Lac de la période, pour le bilan : pointés, et validés dans Odoo sans pointage. Informatif, hors KPI. */
function transfertsBilan_(depuis, now, bloques) {
  var ctl = derniersControles_(true), vus = {};
  (bloques || []).forEach(function (x) { vus[x.id] = true; });
  var faits = Object.keys(ctl).map(function (k) { return ctl[k]; }).filter(function (c) { return estTransfert_(c.bl) && c.fin >= depuis; })
    .map(function (c) { return { bl: c.bl, date: c.fin, nom: c.nom, statut: c.statut, motif: libelleMotif_(c) }; });
  var sans = odoo_('stock.picking', 'search_read', [domaineTransfert_().concat([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(depuis)], ['date_done', '<', utcOdoo_(now)]])],
    { fields: ['name', 'date_done'], order: 'date_done asc' }).filter(function (p) { return !ctl[p.id] && !vus[p.id]; })
    .map(function (p) { return { bl: p.name, date: isoOdoo_(p.date_done), nom: '', statut: '', motif: '' }; });
  return faits.concat((bloques || []).map(function (x) { return { bl: x.bl, date: x.date, nom: x.nom, statut: 'bloque', motif: texteManque_(x.manque) }; }), sans);
}
