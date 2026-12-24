/**
 * EJEM Stock – bilan du soir du pointage BL : chiffres et mise en page (mail et PDF).
 * En haut : alertes, indicateurs, graphiques. En bas : le détail.
 * Gmail n'affiche ni SVG ni script : les graphiques sont des tableaux colorés, identiques dans le mail et le PDF.
 */

var MODES_BL_ = ['scan', 'mixte', 'main'];
var NOM_MODE_ = { scan: 'Automatique', mixte: 'Mixte', main: 'Manuel' };
var COUL_B_ = { scan: '#009088', mixte: '#e8a317', main: '#8f4a80', sans: '#d9d5d8', rouge: '#b3261e', orange: '#8a5a00', vert: '#1b7a3d', encre: '#26202a', doux: '#5f5863', prune: '#714B67' };
var MOIS_COURT_ = ['Janv.', 'Févr.', 'Mars', 'Avr.', 'Mai', 'Juin', 'Juil.', 'Août', 'Sept.', 'Oct.', 'Nov.', 'Déc.'];
var MOIS_LONG_ = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
var JOURS_FR_ = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
var BILAN_MOIS = 6, BILAN_JOURS = 14;

function jourBilan_(iso) { return Utilities.formatDate(new Date(iso), TZ, 'yyyy-MM-dd'); }

/** BL interne (transfert vers le dépôt ou le siège du Lac) : le client est EJEM. */
function blInterne_(client) { return /(^|[^A-Z])E-?J-?E-?M([^A-Z]|$)/i.test(String(client || '')); }

/** Premier jour de pointage (AAAA-MM-JJ), ou '' : les BL validés avant ne pouvaient pas être pointés. */
function debutPointage_(ctl) {
  var d = '';
  Object.keys(ctl).forEach(function (k) { var f = ctl[k].fin; if (f && (!d || f < d)) d = f; });
  return d ? jourBilan_(d) : '';
}

/** 'scan' (tout scanné), 'mixte' ou 'main' (rien de scanné). */
function modeBilan_(lignes) { var m = modeScan_(lignes); return m === 'scanne' ? 'scan' : m === 'mixte' ? 'mixte' : 'main'; }

/** Les mois du graphique : à partir du début du pointage tant qu'il y en a moins de 6, sinon les 6 derniers. */
function moisBilan_(debut, moisCourant) {
  var n = function (m) { return Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1; };
  var fin = n(moisCourant), d = debut ? Math.min(n(debut), fin) : fin, de = Math.max(d, fin - BILAN_MOIS + 1), l = [];
  for (var i = de; i < de + BILAN_MOIS; i++) l.push(Math.floor(i / 12) + '-' + ('0' + (i % 12 + 1)).slice(-2));
  return l;
}

/** Date de création du premier code-barres hors palette de chaque article : {pid: 'AAAA-MM-JJ HH:MM:SS'}. */
function codesCarton_(pids) {
  var r = {};
  if (!pids.length) return r;
  odoo_('product.uom', 'search_read', [[['barcode', '!=', false], ['product_id', 'in', pids]]], { fields: ['product_id', 'uom_id', 'create_date'] }).forEach(function (x) {
    if (/^\s*palette/i.test(Array.isArray(x.uom_id) ? x.uom_id[1] : '')) return;
    var p = m2o_(x.product_id), d = String(x.create_date || '');
    if (r[p] === undefined || d < r[p]) r[p] = d;
  });
  return r;
}

/**
 * Chiffres du bilan (aucun accès à Google ni à Odoo).
 * d = { depuis, now (ISO), debut (AAAA-MM-JJ), valides: [{id, bl, client, date}], controles: [{id, bl, client, nom, fin, statut, motif, lignes}] (dernier par BL), codes: {pid: date} | null,
 *   bloques: [{id, bl, client, nom, date, manque: [{ref, u, upc}]}] (pas terminés) }
 */
function chiffresBilan_(d) {
  var auj = jourBilan_(d.now), moisC = auj.slice(0, 7), listeMois = moisBilan_(d.debut, moisC);
  var vide = function () { return { scan: 0, mixte: 0, main: 0, n: 0, ok: 0, valides: 0, pointes: 0, tapL: 0, tapC: 0, cartons: 0 }; };
  var mois = {}, jours = {}, per = vide(), pointe = {}, main = {}, aCode = { lignes: 0, bls: {} };
  listeMois.forEach(function (m) { mois[m] = vide(); });
  var jour = function (j) { return jours[j] || (jours[j] = { scan: 0, mixte: 0, main: 0, sans: 0 }); };
  d.controles.forEach(function (c) {
    pointe[c.id] = true;
    c.m = modeBilan_(c.lignes);
    var j = jourBilan_(c.fin), dans = c.fin >= d.depuis, cibles = [mois[j.slice(0, 7)]];
    if (dans) cibles.push(per);
    cibles.forEach(function (x) { if (x) { x[c.m]++; x.n++; if (c.statut === 'conforme') x.ok++; } });
    jour(j)[c.m]++;
    c.nMain = 0; c.nTap = 0; c.tapC = 0;
    c.lignes.forEach(function (l) {
      var upc = Number(l.upc || 0), tap = Number(l.tapU || 0);
      if (tap) { c.nTap++; if (upc) c.tapC += tap / upc; }
      cibles.forEach(function (x) { if (!x) return; if (tap) x.tapL++; if (upc) { x.cartons += Number(l.pointeU || 0) / upc; x.tapC += tap / upc; } });
      if (!Number(l.manU)) return;
      c.nMain++;
      if (j.slice(0, 7) === moisC) { var a = main[l.pid] || (main[l.pid] = { pid: l.pid, ref: l.ref, nom: l.nom, fois: 0 }); a.fois++; }
      // Le code devait exister au moment du pointage (Odoo donne l'heure UTC, comme c.fin).
      if (dans && d.codes && d.codes[l.pid] !== undefined && d.codes[l.pid] <= String(c.fin).replace('T', ' ')) { aCode.lignes++; aCode.bls[c.bl] = true; }
    });
  });
  var sans = [], bloque = {}; (d.bloques || []).forEach(function (x) { bloque[x.id] = true; });
  d.valides.forEach(function (v) {
    var j = jourBilan_(v.date), ok = !!pointe[v.id], cibles = v.date >= d.depuis ? [per] : [];
    if (!d.debut || j >= d.debut) {
      if (mois[j.slice(0, 7)]) cibles.push(mois[j.slice(0, 7)]);
      if (!ok) jour(j).sans++;
    }
    cibles.forEach(function (x) { x.valides++; if (ok) x.pointes++; });
    if (v.date >= d.depuis && !ok) sans.push({ bl: v.bl, client: v.client, date: v.date, interne: blInterne_(v.client), bloque: !!bloque[v.id] });
  });
  var periode = d.controles.filter(function (c) { return c.fin >= d.depuis; }).sort(function (a, b) { return a.fin < b.fin ? -1 : 1; });
  var sansCode = d.codes ? Object.keys(main).map(function (k) { return main[k]; }).filter(function (a) { return d.codes[a.pid] === undefined; })
    .sort(function (a, b) { return b.fois - a.fois || String(a.ref).localeCompare(String(b.ref)); }).slice(0, 5) : [];
  var r = { mois: listeMois.map(function (m) { return { mois: m, v: mois[m] }; }), moisCourant: mois[moisC],
    jours: Object.keys(jours).sort().slice(-BILAN_JOURS).map(function (j) { return { jour: j, v: jours[j] }; }),
    periode: per, controles: periode, sans: sans, bloques: d.bloques || [], sansCode: sansCode, avecCode: { lignes: aCode.lignes, bls: Object.keys(aCode.bls).length } };
  r.alertes = alertesBilan_(r);
  return r;
}

/** « REF-A : 8 cartons ; REF-B : 20 u » (en trop si négatif). */
function texteManque_(l) {
  return (l || []).map(function (x) {
    var a = Math.abs(x.u), c = x.upc ? Math.round(a / x.upc * 100) / 100 : 0;
    return x.ref + (x.u < 0 ? ' : en trop ' : ' : manque ') + (c ? nb_(c) + ' carton' + (c > 1 ? 's' : '') : nb_(a) + ' u');
  }).join(' ; ');
}

/** Anomalies du bilan : [{niveau: 'urgent' | 'suivre', titre, detail}], les urgentes d'abord. */
function alertesBilan_(r) {
  var l = [], s = function (n) { return n > 1 ? 's' : ''; };
  var noms = function (t) { return t.slice(0, 5).map(function (x) { return x.bl + ', ' + x.client; }).join(' ; ') + (t.length > 5 ? ' ; et ' + (t.length - 5) + ' autre' + s(t.length - 5) + ' (voir le détail)' : ''); };
  var nc = r.controles.filter(function (c) { return c.statut !== 'conforme'; });
  var ext = r.sans.filter(function (x) { return !x.interne && !x.bloque; }), int = r.sans.filter(function (x) { return x.interne && !x.bloque; }), blo = r.bloques || [];
  if (blo.length) l.push({ niveau: 'urgent', titre: blo.length + ' BL bloqué' + s(blo.length) + ', chargement incomplet', detail: noms(blo) });
  if (nc.length) l.push({ niveau: 'urgent', titre: nc.length + ' BL non conforme' + s(nc.length), detail: nc.map(function (c) { return c.bl + ', ' + c.client + (c.motif ? ' (' + c.motif + ')' : ''); }).join(' ; ') });
  if (ext.length) l.push({ niveau: 'urgent', titre: ext.length + ' BL client sorti' + s(ext.length) + ' sans pointage', detail: noms(ext) });
  if (r.avecCode.lignes) l.push({ niveau: 'suivre', titre: r.avecCode.lignes + ' ligne' + s(r.avecCode.lignes) + ' tapée' + s(r.avecCode.lignes) + ' à la main alors qu\'un code carton existe dans Odoo',
    detail: r.avecCode.bls + ' BL concerné' + s(r.avecCode.bls) + '. Étiquette absente du carton ou scan non fait.' });
  if (int.length) l.push({ niveau: 'suivre', titre: int.length + ' mouvement' + s(int.length) + ' interne' + s(int.length) + ' sans pointage', detail: noms(int) });
  return l;
}

/* ===================== Mise en page ===================== */

// Sans print-color-adjust, le PDF de Google supprime les couleurs de fond : les graphiques disparaissent.
var CSS_PDF_BILAN_ = '*{-webkit-print-color-adjust:exact;print-color-adjust:exact}.bloc{page-break-inside:avoid}h2{page-break-after:avoid}.bl{white-space:nowrap}';
function pcB_(n, t) { return t ? Math.round(n / t * 100) : null; }
function txtPc_(x) { return x === null || x === undefined ? '–' : x + ' %'; }
function tabB_(c, s) { return '<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;' + (s || '') + '">' + c + '</table>'; }
function titreB_(t, aide) { return '<h2 style="font-size:18px;line-height:1.25;margin:28px 0 4px;color:' + COUL_B_.prune + '">' + esc_(t) + '</h2>' + (aide ? '<p style="margin:0 0 8px;color:' + COUL_B_.doux + ';font-size:14px">' + esc_(aide) + '</p>' : ''); }
function carreB_(c) { return '<span style="display:inline-block;width:11px;height:11px;font-size:1px;line-height:11px;vertical-align:middle;background:' + c + '">&nbsp;</span> '; }

/** Tableau de détail. cols : [[titre, fonction → HTML déjà échappé]]. */
function detailB_(cols, lignes) {
  return tabB_('<tr>' + cols.map(function (c) { return '<th align="left" style="border:0;border-bottom:2px solid ' + COUL_B_.prune + ';background:none;padding:6px 8px 6px 0;font-size:13px;color:' + COUL_B_.doux + '">' + c[0] + '</th>'; }).join('') + '</tr>' +
    lignes.map(function (l) { return '<tr>' + cols.map(function (c) { return '<td valign="top" style="border:0;border-bottom:1px solid #e8e2e6;padding:7px 8px 7px 0;font-size:14px">' + c[1](l) + '</td>'; }).join('') + '</tr>'; }).join(''));
}

function alertesHtml_(alertes) {
  if (!alertes.length) return tabB_('<tr><td style="border:0;background:' + COUL_B_.vert + ';color:#fff;font-size:17px;font-weight:bold;padding:10px 12px">Aucune anomalie</td></tr>', 'margin:14px 0 18px');
  var urgent = alertes.some(function (a) { return a.niveau === 'urgent'; }), c = urgent ? COUL_B_.rouge : COUL_B_.orange;
  return tabB_('<tr><td colspan="2" style="border:0;background:' + c + ';color:#fff;font-size:17px;font-weight:bold;padding:10px 12px">' + (urgent ? 'Alerte : ' : 'À suivre : ') + alertes.length + ' point' + (alertes.length > 1 ? 's' : '') + ' à voir</td></tr>' +
    alertes.map(function (a) {
      var u = a.niveau === 'urgent';
      return '<tr><td width="82" valign="top" style="border:0;padding:10px 0 10px 12px;font-size:13px;font-weight:bold;color:' + (u ? COUL_B_.rouge : COUL_B_.orange) + '">' + (u ? '&#9650; Urgent' : '&#9679; À suivre') + '</td>' +
        '<td style="border:0;padding:10px 12px 10px 6px;font-size:15px"><b>' + esc_(a.titre) + '</b><br><span style="color:' + COUL_B_.doux + ';font-size:14px">' + esc_(a.detail) + '</span></td></tr>';
    }).join(''), 'border:2px solid ' + c + ';margin:14px 0 18px');
}

/** Carte d'un indicateur, comparé à la moyenne du mois. sens : 1 = plus haut est mieux, -1 = plus bas est mieux. */
function carteB_(nom, v, detail, moy, sens) {
  var note = '', c = COUL_B_.doux;
  if (v !== null && moy !== null) {
    var e = v - moy;
    if (Math.abs(e) < 2) note = '= au niveau du mois (' + moy + ' %)';
    else { var mieux = e * sens > 0; c = mieux ? COUL_B_.vert : COUL_B_.rouge; note = (e > 0 ? '&#9650; ' : '&#9660; ') + (mieux ? 'mieux' : 'moins bien') + ' que le mois (' + moy + ' %)'; }
  }
  return '<td width="50%" valign="top" style="border:1px solid #ddd6db;padding:12px 14px"><div style="font-size:14px;color:' + COUL_B_.doux + '">' + nom + '</div>' +
    '<div style="font-size:31px;line-height:1.15;font-weight:bold">' + txtPc_(v) + '</div><div style="font-size:14px">' + detail + '</div>' +
    '<div style="font-size:14px;font-weight:bold;color:' + c + '">' + note + '</div></td>';
}

function barreB_(titre, x) {
  var titreH = '<p style="font-size:14px;margin:0;padding:10px 0 4px"><b>' + titre + '</b> <span style="color:' + COUL_B_.doux + '">' + x.n + ' BL</span></p>';
  if (!x.n) return titreH + '<p style="margin:0;font-size:14px">Aucun BL pointé.</p>';
  return titreH + tabB_('<tr>' + MODES_BL_.filter(function (k) { return x[k]; }).map(function (k) {
    return '<td width="' + pcB_(x[k], x.n) + '%" style="border:0;border-right:2px solid #fff;padding:0;height:24px;font-size:1px;background:' + COUL_B_[k] + '">&nbsp;</td>'; }).join('') + '</tr>', 'table-layout:fixed') +
    '<p style="margin:5px 0 0;font-size:14px">' + MODES_BL_.map(function (k) { return '<span style="white-space:nowrap;margin-right:14px">' + carreB_(COUL_B_[k]) + NOM_MODE_[k] + ' <b>' + pcB_(x[k], x.n) + ' %</b></span>'; }).join(' ') + '</p>';
}

/** Colonnes empilées. l : [{nom, haut (texte au-dessus), parts: [[couleur, valeur]]}], max = valeur pleine hauteur. */
function colonnesB_(l, max) {
  var H = 120;
  return tabB_('<tr>' + l.map(function (x) {
    return '<td align="center" valign="bottom" style="text-align:center;border:0;border-bottom:1px solid #b9b2b8;padding:0 2px;height:' + (H + 22) + 'px;vertical-align:bottom">' + (x.parts ? '<div style="font-size:13px;font-weight:bold;padding-bottom:3px;white-space:nowrap">' + x.haut + '</div>' +
      x.parts.filter(function (p) { return p[1]; }).map(function (p) { return '<div style="height:' + Math.max(3, Math.round(p[1] / max * H)) + 'px;background:' + p[0] + ';border-top:2px solid #fff;max-width:46px;margin:0 auto;font-size:1px;line-height:1px">&nbsp;</div>'; }).join('') : '') + '</td>';
  }).join('') + '</tr><tr>' + l.map(function (x) { return '<td align="center" style="text-align:center;border:0;padding:5px 0 0;font-size:13px;color:' + (x.parts ? COUL_B_.encre : '#8d868b') + '">' + x.nom + '</td>'; }).join('') + '</tr>', 'table-layout:fixed');
}

/** « Scan + quantité » : un scan puis le nombre total tapé. Compté comme scanné, montré à part. */
function tapeB_(p, m, nomMois) {
  if (!m.tapL && !p.tapL) return '';
  var t = function (x) { return '<b>' + nb_(Math.round(x.tapC)) + '</b> carton' + (Math.round(x.tapC) > 1 ? 's' : '') + ' sur ' + nb_(Math.round(x.cartons)) + ' (' + txtPc_(pcB_(x.tapC, x.cartons)) + '), ' + x.tapL + ' ligne' + (x.tapL > 1 ? 's' : ''); };
  return '<p style="margin:8px 0 0;font-size:14px">Scan + quantité tapée (compté comme scanné). Aujourd\'hui : ' + t(p) + '. En ' + nomMois + ' : ' + t(m) + '.</p>';
}

function htmlBilan_(b, pdf) {
  var c = b.chiffres, p = c.periode, m = c.moisCourant, auj = jourBilan_(b.jusqua), nomMois = MOIS_LONG_[Number(auj.slice(5, 7)) - 1];
  var part = function (x, k) { return pcB_(x[k], x.n); };
  var titre = 'Bilan pointage BL du ' + JOURS_FR_[Number(Utilities.formatDate(new Date(b.jusqua), TZ, 'u')) - 1] + ' ' + Utilities.formatDate(new Date(b.jusqua), TZ, 'dd/MM/yyyy');
  var nomM = function (x) { return MOIS_COURT_[Number(x.mois.slice(5, 7)) - 1]; };
  var cols = [['', function (l) { return l[0]; }]].concat(c.mois.map(function (x, i) { return [nomM(x), function (l) { return '<b>' + l[1][i] + '</b>'; }]; }));
  var maxJ = Math.max.apply(null, [1].concat(c.jours.map(function (x) { return x.v.scan + x.v.mixte + x.v.main + x.v.sans; })));
  var haut = '<h1 style="font-size:24px;line-height:1.2;margin:0;color:' + COUL_B_.prune + '">' + titre + '</h1><p style="margin:4px 0 0;color:' + COUL_B_.doux + ';font-size:14px">Du ' + dateFr_(b.depuis) + ' au ' + dateFr_(b.jusqua) + '</p>' +
    (b.sansCodes ? '<p style="font-size:14px;color:' + COUL_B_.rouge + '">Les codes carton n\'ont pas pu être lus dans Odoo : l\'alerte « à la main » n\'est pas calculée aujourd\'hui.</p>' : '') +
    alertesHtml_(c.alertes) +
    tabB_('<tr>' + carteB_('BL pointés', pcB_(p.pointes, p.valides), p.pointes + ' sur ' + p.valides + ' BL validés', pcB_(m.pointes, m.valides), 1) +
      carteB_('BL conformes', pcB_(p.ok, p.n), p.ok + ' sur ' + p.n + ' contrôlés', pcB_(m.ok, m.n), 1) + '</tr><tr>' +
      carteB_('Pointage automatique', part(p, 'scan'), p.scan + ' BL entièrement scannés', part(m, 'scan'), 1) +
      carteB_('Pointage manuel', part(p, 'main'), p.main + ' BL sans aucun scan', part(m, 'main'), -1) + '</tr>') +
    titreB_('Comment les BL ont été pointés') + barreB_('Aujourd\'hui', p) + barreB_(nomMois.charAt(0).toUpperCase() + nomMois.slice(1), m) +
    '<p style="margin:8px 0 0;font-size:13px;color:' + COUL_B_.doux + '">Automatique : tout est scanné. Mixte : scan et saisie à la main. Manuel : rien n\'est scanné.</p>' + tapeB_(p, m, nomMois) +
    '<div class="bloc">' + titreB_('Tendance mois par mois', 'Part de chaque mode sur les BL pointés. Le chiffre au-dessus est la part automatique.') +
    colonnesB_(c.mois.map(function (x) { return { nom: nomM(x), haut: txtPc_(part(x.v, 'scan')), parts: x.v.n ? MODES_BL_.map(function (k) { return [COUL_B_[k], x.v[k] / x.v.n * 100]; }) : null }; }), 100) + '<div style="height:14px"></div>' +
    detailB_(cols, [['BL pointés', c.mois.map(function (x) { return txtPc_(pcB_(x.v.pointes, x.v.valides)); })], ['BL conformes', c.mois.map(function (x) { return txtPc_(pcB_(x.v.ok, x.v.n)); })]]) + '</div><div class="bloc">' +
    titreB_('Jour par jour', 'Nombre de BL sur les ' + BILAN_JOURS + ' derniers jours d\'activité') +
    colonnesB_(c.jours.map(function (x) { return { nom: x.jour.slice(8), haut: x.v.scan + x.v.mixte + x.v.main + x.v.sans, parts: ['sans'].concat(MODES_BL_).map(function (k) { return [COUL_B_[k], x.v[k]]; }) }; }), maxJ) +
    '<p style="margin:8px 0 0;font-size:13px;color:' + COUL_B_.doux + '">' + [['sans', 'Pas pointé']].concat(MODES_BL_.map(function (k) { return [k, NOM_MODE_[k]]; })).map(function (x) { return '<span style="white-space:nowrap;margin-right:14px">' + carreB_(COUL_B_[x[0]]) + x[1] + '</span>'; }).join(' ') + '</p></div>' +
    (c.sansCode.length ? titreB_('Codes carton à créer en premier', 'Articles les plus souvent pointés à la main en ' + nomMois + ', sans code carton dans Odoo') +
      detailB_([['Article', function (a) { return '<b style="word-break:break-word">' + esc_(a.ref) + '</b><br><span style="color:' + COUL_B_.doux + ';font-size:13px">' + esc_(String(a.nom).split(/ — | · /)[0]) + '</span>'; }], ['Fois', function (a) { return '<b>' + a.fois + '</b>'; }]], c.sansCode) : '');
  var nonConf = c.controles.some(function (l) { return l.statut !== 'conforme'; });
  var bas = '<div style="border-top:3px solid ' + COUL_B_.prune + ';margin-top:32px"></div>' +
    (c.bloques.length ? titreB_('Détail : BL bloqués (' + c.bloques.length + ')', 'Le magasinier a voulu terminer, le chargement n\'était pas à 100 % du BL') + detailB_([['BL', function (l) { return '<b class="bl">' + esc_(l.bl) + '</b>'; }], ['Client', function (l) { return esc_(l.client); }], ['Par', function (l) { return esc_(String(l.nom).split(' ')[0]) + '<br>' + dateFr_(l.date); }], ['Il manque', function (l) { return esc_(texteManque_(l.manque)); }]], c.bloques) : '') +
    (c.sans.length ? titreB_('Détail : BL sans pointage (' + c.sans.length + ')') + detailB_([['BL', function (l) { return l.interne ? esc_(l.bl) : '<b>' + esc_(l.bl) + '</b>'; }], ['Client', function (l) { return esc_(l.client) + (l.bloque ? ' <b style="color:' + COUL_B_.rouge + '">(bloqué)</b>' : ''); }], ['Validé le', function (l) { return dateFr_(l.date); }]], c.sans) : '') +
    (c.controles.length ? titreB_('Détail : BL pointés (' + c.controles.length + ')', (nonConf ? '' : 'Tous conformes. ') + '« À la main » = lignes tapées sans scan') +
      detailB_([['BL', function (l) { return '<span class="bl">' + esc_(l.bl) + '</span><br><span style="color:' + COUL_B_.doux + ';font-size:13px">' + dateFr_(l.fin).slice(-5) + '</span>'; }], ['Client', function (l) { return esc_(l.client); }], ['Par', function (l) { return esc_(String(l.nom).split(' ')[0]); }],
        ['Mode', function (l) { return '<span style="white-space:nowrap">' + carreB_(COUL_B_[l.m]) + NOM_MODE_[l.m] + '</span>'; }], ['À la main', function (l) { return l.nMain ? l.nMain + ' / ' + l.lignes.length : '–'; }]].concat(c.controles.some(function (l) { return l.nTap; }) ? [['Scan + quantité', function (l) { return l.nTap ? l.nTap + ' ligne' + (l.nTap > 1 ? 's' : '') + (l.tapC ? '<br>' + nb_(Math.round(l.tapC)) + ' cartons' : '') : '–'; }]] : []).concat(nonConf ? [['Résultat', function (l) { return l.statut === 'conforme' ? 'Conforme' : '<b style="color:' + COUL_B_.rouge + '">Non conforme</b><br>' + esc_(l.motif); }]] : []), c.controles) : '') +
    ((b.transferts || []).length ? titreB_('Transferts vers le Lac (' + b.transferts.length + ')', 'À part : ils ne comptent ni dans les indicateurs, ni dans les scores, ni dans la prime') +
      detailB_([['Transfert', function (l) { return '<span class="bl">' + esc_(l.bl) + '</span>'; }], ['Date', function (l) { return dateFr_(l.date); }], ['Par', function (l) { return esc_(String(l.nom).split(' ')[0] || '–'); }],
        ['Pointage', function (l) { return l.statut === 'conforme' ? 'Conforme' : l.statut === 'bloque' ? '<b style="color:' + COUL_B_.rouge + '">Bloqué</b><br>' + esc_(l.motif) : l.statut ? '<b style="color:' + COUL_B_.rouge + '">Non conforme</b><br>' + esc_(l.motif) : 'Pas pointé'; }]], b.transferts) : '') +
    (c.controles.length || c.sans.length ? '' : '<p>Aucun BL validé ni contrôlé sur la période.</p>') +
    (b.stats.top.length ? titreB_('Articles les plus souvent en écart (30 jours)') + detailB_([['Article', function (a) { return '<b>' + esc_(a.ref) + '</b> ' + esc_(a.nom); }], ['Fois', function (a) { return a.fois; }]], b.stats.top) : '') +
    ((b.attente || []).length ? titreB_('Inventaires non terminés (' + b.attente.length + ')') + detailB_([['Emplacement', function (l) { return esc_(l.emp) + (l.mode === 'reel' ? '' : ' (essai)'); }], ['Commencé le', function (l) { return dateFr_(l.debut); }], ['Zones finies', function (l) { return l.finies + ' / ' + l.total; }],
      ['État', function (l) { return l.finies === l.total ? 'En attente d\'envoi (Terminer non fait)' : 'Comptage en cours'; }]], b.attente) : '') +
    htmlKpi_(b.kpi) + alerteCle_();
  return '<html><head><meta charset="utf-8"><style>' + (pdf ? stylePdf_('bilan', '', essai_()) + 'body{color:' + COUL_B_.encre + '}' + CSS_PDF_BILAN_ : '') + '</style></head><body>' +
    '<div style="' + (pdf ? '' : 'max-width:680px;margin:0 auto;') + 'font-family:Arial,sans-serif;line-height:1.45;color:' + COUL_B_.encre + '">' + (pdf ? bandeauEssai_(essai_()) : '') + haut + bas + '</div></body></html>';
}

/** Indicateurs du mois en cours (réalisé / cible). */
function htmlKpi_(k) {
  if (!k || !k.mois || !k.mois.length) return '';
  var m = k.mois[0], pc = function (x) { return x === null || x === undefined ? '–' : String(x).replace('.', ',') + ' %'; };
  return titreB_('Indicateurs du mois et cibles') + detailB_([['Indicateur', function (d) { return esc_(d.nom); }],
    ['Réalisé', function (d) { var x = m[d.k], ok = x.v !== null && x.cible !== null && x.cible !== undefined ? x.v >= x.cible : null; return '<b style="white-space:nowrap;color:' + (ok === null ? COUL_B_.encre : ok ? COUL_B_.vert : COUL_B_.rouge) + '">' + pc(x.v) + '</b>'; }],
    ['Détail', function (d) { return m[d.k].n + ' / ' + m[d.k].t; }], ['Cible', function (d) { return '<span style="white-space:nowrap">' + pc(m[d.k].cible) + '</span>'; }]], k.def);
}
