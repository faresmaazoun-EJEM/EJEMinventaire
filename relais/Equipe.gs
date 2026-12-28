/**
 * EJEM Stock – scores d'équipe par métier, liste « À faire », primes (admin seulement), journal de bord du mois (v4, 17/12/2026).
 * ------------------------------------------------------------------
 * À partir de janvier 2027, les scores se calculent dans Scores.gs. Le barème ci-dessous vaut jusqu'à décembre 2026.
 * Un SCORE D'ÉQUIPE sur 100 par métier, visible par tous sur le téléphone (provisoire pendant le mois) :
 *   Pointage BL, Réception, Inventaire = 45 avancement + 45 exactitude + 10 rapidité (poids réglables dans l'admin) ;
 *   HACCP = barème du registre photo (Haccp.gs).
 * Les magasiniers ne voient jamais la prime ni son calcul. Primes (admin) :
 *   prime stock = (inventaire, réception, pointage BL ; un tiers chacun par défaut, poids réglables) × 4 jours, arrondie au jour supérieur ;
 *   prime HACCP = score HACCP × 4 jours, arrondie au jour supérieur. La même pour tous.
 * Journal de bord du dépôt (FOR-LOG-03), un seul PDF + mail le 1er du mois : scores, comment améliorer, chaque métier, prestataires, KPI. Sans prime.
 * Lecture seule dans Odoo (indicateurs).
 */

var POIDS_SCORE_DEFAUT = { av: 45, ex: 45, rap: 10 };
var PRIME_STOCK_DEFAUT = { inventaire: 33, reception: 33, pointage: 34 };
var PRIME_STOCK_MAX = 4;
var INVENTAIRE_AVANT_LE = 20;
var METIERS = [['pointage', 'Pointage BL'], ['reception', 'Réception'], ['inventaire', 'Inventaire'], ['haccp', 'HACCP']];

function lireJson_(cle, defaut) {
  var x = {}; try { x = JSON.parse(reglage_(cle, '{}')) || {}; } catch (e) { x = {}; }
  var r = {}; Object.keys(defaut).forEach(function (k) { var v = Number(x[k]); r[k] = x[k] !== undefined && x[k] !== '' && isFinite(v) && v >= 0 ? v : defaut[k]; });
  return r;
}
function poidsScore_() { return lireJson_('poids_scores', POIDS_SCORE_DEFAUT); }
function poidsPrimeStock_() { return lireJson_('prime_stock_poids', PRIME_STOCK_DEFAUT); }

/** Score d'un métier : critères en %, un critère sans donnée (rien à faire ce mois) est retiré et les poids restants rapportés à 100. */
function scoreMetier_(av, ex, rap, p) {
  var l = [[av, p.av], [ex, p.ex], [rap, p.rap]].filter(function (x) { return x[0] !== null && x[0] !== undefined && isFinite(x[0]); });
  var w = l.reduce(function (s, x) { return s + x[1]; }, 0);
  if (!l.length || !w) return null;
  return Math.round(l.reduce(function (s, x) { return s + Math.max(0, Math.min(100, Number(x[0]))) * x[1]; }, 0) / w);
}
function pc_(n, t) { return t ? Math.round(n / t * 1000) / 10 : null; }
function arrondiJour_(score, max) { return score === null || score === undefined ? 0 : Math.ceil(Number(score) * max / 100 - 1e-9); }

/** KPI d'un mois (lecture Odoo) : la ligne du mois dans kpi_. */
function kpiDuMois_(mois) {
  var c = moisCourant_(), n = (+c.slice(0, 4) - +mois.slice(0, 4)) * 12 + (+c.slice(5, 7) - +mois.slice(5, 7)) + 1;
  if (n < 1 || n > 12) return null;
  return kpi_(n, hNow_()).mois.filter(function (x) { return x.mois === mois; })[0] || null;
}

/** Indicateurs Odoo du mois, gardés 30 min pour le mois en cours (les parties HACCP et inventaire sont toujours recalculées). */
function kpiGarde_(mois) {
  var cache = CacheService.getScriptCache(), cle = 'kpi_eq_v1_' + mois, x = mois === moisCourant_() ? cache.get(cle) : null;
  if (x) return JSON.parse(x);
  var k = null;
  try { k = kpiDuMois_(mois); } catch (e) { k = null; }
  if (k && mois === moisCourant_()) cache.put(cle, JSON.stringify(k), 1800);
  return k;
}

/** Les 4 scores d'équipe d'un mois, avec le détail et les conseils. */
function scoresEquipe_(mois) {
  mois = mois || moisCourant_();
  if (regle2027_(mois)) return scores2027_(mois);
  var p = poidsScore_(), k = kpiGarde_(mois);
  var v = function (kk) { return k && k[kk] ? k[kk].v : null; };
  // Pointage BL : BL pointés / validés ; BL conformes ; unités scannées (plus rapide que la saisie).
  var pointage = { av: v('k1'), ex: v('k2'), rap: v('k3'),
    lib: { av: 'BL pointés / BL validés', ex: 'BL conformes', rap: 'cartons scannés (pas saisis à la main)' },
    n: k ? { av: k.k1.n + '/' + k.k1.t, ex: k.k2.n + '/' + k.k2.t, rap: k.k3.n + '/' + k.k3.t + ' u.' } : {} };
  // Réception : fiches / réceptions Odoo ; score moyen des fiches ; fiches faites le jour même.
  var fiches = lire_('Receptions').filter(function (r) { return r.fin && moisDe_(r.fin) === mois; });
  var jourMeme = fiches.filter(function (r) { return r.debut && String(r.debut).slice(0, 10) === String(r.fin).slice(0, 10); }).length;
  var reception = { av: v('k4'), ex: v('k7'), rap: pc_(jourMeme, fiches.length),
    lib: { av: 'réceptions avec fiche', ex: 'score moyen des fiches', rap: 'fiches faites le jour même' },
    n: { av: k ? k.k4.n + '/' + k.k4.t : '', ex: k ? k.k7.n + ' fiche(s)' : '', rap: jourMeme + '/' + fiches.length } };
  // Inventaire : zones comptées / 12 ; articles sans écart ; zones comptées avant le 20.
  var ci = compteurInventaire_(mois), conf = 0, ecarts = 0;
  lire_('Inventaires').filter(function (i) { return i.statut === 'termine' && i.fin && !essaiSs3_(i) && moisDe_(i.fin) === mois; }).forEach(function (i) {
    try { var r = JSON.parse(i.recap || '{}'); conf += Number(r.conformes || 0); ecarts += (r.nb ? r.nb.ecarts : (r.ecarts || []).length); } catch (e) { /* récap illisible */ }
  });
  var avant = ci.zones.filter(function (z) { return z.fait && jourDuMois_(z.date) <= INVENTAIRE_AVANT_LE; }).length;
  var inventaire = { av: pc_(ci.faites, ci.total), ex: pc_(conf, conf + ecarts), rap: pc_(avant, ci.total),
    lib: { av: 'zones comptées ce mois', ex: 'articles sans écart', rap: 'zones comptées avant le ' + INVENTAIRE_AVANT_LE },
    n: { av: ci.faites + '/' + ci.total, ex: conf + '/' + (conf + ecarts), rap: avant + '/' + ci.total }, reste: ci.total - ci.faites };
  var h = scoreMois_(mois);
  var res = { mois: mois, libelle: moisFr_(mois), poids: p, calcule_le: hNow_().toISOString(), odoo: !!k, metiers: [] };
  [['pointage', pointage], ['reception', reception], ['inventaire', inventaire]].forEach(function (x) {
    var d = x[1];
    res.metiers.push({ k: x[0], nom: METIERS.filter(function (m) { return m[0] === x[0]; })[0][1], score: scoreMetier_(d.av, d.ex, d.rap, p),
      criteres: ['av', 'ex', 'rap'].map(function (c) { return { c: c, lib: d.lib[c], v: d[c], n: d.n[c] || '', poids: p[c] }; }), conseils: conseils_(x[0], d) });
  });
  res.metiers.push({ k: 'haccp', nom: 'HACCP', score: h.score, criteres: [], conseils: conseilsHaccp_(h), blocs: h.blocs });
  return res;
}

/** Conseils « comment améliorer » : les critères sous 90 %, du plus coûteux au moins coûteux. */
function conseils_(metier, d) {
  var T = {
    pointage: { av: 'Pointez chaque BL avant le départ du camion.', ex: 'Un BL se termine seulement à 100 % : comptez avant de taper le nombre.', rap: 'Scannez les cartons au lieu de les saisir à la main.' },
    reception: { av: 'Faites une fiche pour chaque réception.', ex: 'Vérifiez chaque point de la fiche et prenez toutes les photos.', rap: 'Faites la fiche le jour même de la réception.' },
    inventaire: { av: 'Comptez les ' + (d.reste || 0) + ' zone(s) qui restent ce mois-ci.', ex: 'Recomptez les écarts avant de terminer une zone.', rap: 'Comptez toutes les zones avant le ' + INVENTAIRE_AVANT_LE + ' du mois.' }
  }[metier];
  var p = poidsScore_(), l = ['av', 'ex', 'rap'].filter(function (c) { return d[c] !== null && d[c] !== undefined && d[c] < 90; })
    .sort(function (a, b) { return (100 - d[b]) * p[b] - (100 - d[a]) * p[a]; }).map(function (c) { return T[c]; });
  return l.length ? l : ['Très bon mois : continuez comme ça.'];
}
function conseilsHaccp_(h) {
  var b = h.blocs, l = [];
  if (b.photosValidees < b.pointsIso) l.push('Prenez les ' + (b.pointsIso - b.photosValidees) + ' photo(s) qui manquent avant le ' + HACCP_LIMITE + '.');
  if (b.retards) l.push('Corrigez les anomalies dans les 7 jours : ' + b.retards + ' en retard ce mois-ci.');
  l.push('Relevez et corrigez des anomalies avant la venue de Fares, signalez les économies : chacune fait monter le score.');
  return l;
}

/** Liste « À faire » de l'accueil : choses du samedi, autres anomalies, photos HACCP, zones d'inventaire, passages prestataires. */
function todoEquipe_(sc) {
  var now = hNow_(), mois = moisCourant_(), l = [];
  var auj = jourBilan_(now), sam = samedis_(function (x) { return x.jour === auj; }).filter(function (x) { return x.etat === 'a_compter' || x.etat === 'recompter'; });
  if (sam.length) l.push({ type: 'samedi', titre: 'Contrôle du samedi : ' + sam.length + ' article' + s_(sam.length), texte: 'À compter avant ce soir', n: sam.length, retard: false });
  var anos = lire_('HaccpAnomalies').filter(function (a) { return a.statut === 'open'; }).map(anoTel_);
  anos.filter(function (a) { return a.source === 'qualite'; }).concat(anos.filter(function (a) { return a.source !== 'qualite'; })).forEach(function (a) {
    l.push({ type: 'anomalie', id: a.id, genre: a.genre, qualite: a.source === 'qualite', titre: (a.genre === 'tache' ? 'À faire : ' : 'Anomalie : ') + a.zone, texte: a.note,
      par: a.signale, date: a.date, retard: a.retard, echeance: a.echeance, avant: a.avant });
  });
  var rec = (sc && sc.afaire) || [];
  if (rec.length) l.push({ type: 'fiche', titre: 'Réception : ' + rec.length + ' fiche' + s_(rec.length) + ' à faire', texte: trois_(rec.map(function (r) { return r.f + ', livraison du ' + dateIso_(jourBilan_(r.d)).slice(0, 5); })), n: rec.length, retard: false });
  var c = campagne_(mois);
  if (c.faites < c.total) l.push({ type: 'photos', titre: 'Photos HACCP : ' + (c.total - c.faites) + ' à prendre', texte: c.faites + '/' + c.total + ' prises, limite le ' + c.fin, n: c.total - c.faites, jours: c.joursRestants, retard: jourDuMois_(now) > HACCP_LIMITE });
  var ci = compteurInventaire_(mois), reste = ci.zones.filter(function (z) { return !z.fait; });
  if (reste.length) l.push({ type: 'inventaire', titre: 'Inventaire : ' + reste.length + ' zone(s) à compter', texte: reste.map(function (z) { return z.code + ' ' + z.zone; }).join(', '), n: reste.length, retard: jourDuMois_(now) > INVENTAIRE_LIMITE });
  Object.keys(HACCP_PRESTA).forEach(function (t) {
    var e = etatPassages_(t);
    if (e.retard || (e.jours !== null && e.jours <= 7)) l.push({ type: 'presta', presta: t, retard: !!e.retard,
      titre: (t === 'nuisibles' ? 'Lutte contre les nuisibles' : 'Contrôle des extincteurs') + (e.jours === null ? ' : aucun passage enregistré' : e.retard ? ' : retard de ' + (-e.jours) + ' j' : ' : J-' + e.jours),
      texte: e.echeance ? 'Prévu le ' + dateIso_(e.echeance) : 'Aucun passage enregistré' });
  });
  return l;
}

/** Bloc « équipe » de l'accueil du téléphone : scores provisoires (sans prime), liste À faire, anomalies ouvertes. */
function equipeAccueil_() {
  var sc = null, todo = [];
  try { sc = scoresEquipe_(); } catch (e) { sc = null; }
  try { todo = todoEquipe_(sc); } catch (e) { todo = []; }
  var presta = {};
  try { Object.keys(HACCP_PRESTA).forEach(function (t) { var e = etatPassages_(t); presta[t] = { jours: e.jours, retard: !!e.retard, echeance: e.echeance }; }); } catch (e) { presta = {}; }
  var campagne = null;
  try { var c = campagne_(moisCourant_()); campagne = { faites: c.faites, total: c.total, ideal: c.ideal, limite: c.limite }; } catch (e) { campagne = null; }
  return { presta: presta, campagne: campagne, scores: sc ? sc.metiers.map(function (m) { return { k: m.k, nom: m.nom, score: m.score, conseils: m.conseils, criteres: m.criteres, res: m.res, lignes: m.lignes }; }) : null, kpi: sc && sc.kpi ? sc.kpi.map(function (k) { return { nom: k.nom, aide: k.aide, v: k.v }; }) : null,
    todo: todo, ouvertes: todo.filter(function (x) { return x.type === 'anomalie'; }).length };
}

/** Primes (admin seulement). */
function primes_(sc) {
  var w = poidsPrimeStock_(), get = function (k) { var m = sc.metiers.filter(function (x) { return x.k === k; })[0]; return m && m.score !== null ? m.score : 0; };
  var tot = w.inventaire + w.reception + w.pointage || 1;
  var combine = Math.round((get('inventaire') * w.inventaire + get('reception') * w.reception + get('pointage') * w.pointage) / tot);
  // Nouvelles règles : inventaire sous 50, la prime stock est limitée à 2 jours.
  var jours = arrondiJour_(combine, PRIME_STOCK_MAX), limite = !!sc.regle && get('inventaire') < PRIME_PLAFOND_SOUS && jours > PRIME_PLAFOND_JOURS;
  return { stock: { poids: w, score: combine, jours: limite ? PRIME_PLAFOND_JOURS : jours, max: PRIME_STOCK_MAX, limite: limite },
    haccp: { score: get('haccp'), jours: arrondiJour_(get('haccp'), HACCP_PRIME_MAX), max: HACCP_PRIME_MAX } };
}

/* ===================== Historiques du téléphone (lecture seule + PDF) ===================== */

function historiqueStock_(m, q) {
  var lim = plusJours_(hNow_().toISOString(), -90);
  if (q.type === 'reception') return { lignes: lire_('Receptions').filter(function (r) { return r.fin && r.fin >= lim; }).sort(function (a, b) { return a.fin < b.fin ? 1 : -1; })
    .map(function (r) { return { id: r.id, titre: r.fournisseur, nom: r.nom, date: r.fin, score: r.score === '' || r.score === undefined ? null : Number(r.score), signale: !!r.signalement, pdf: !!r.pdf_id }; }) };
  if (q.type === 'inventaire') return { lignes: lire_('Inventaires').filter(function (i) { return i.statut === 'termine' && i.fin && i.fin >= lim; }).sort(function (a, b) { return a.fin < b.fin ? 1 : -1; })
    .map(function (i) { var r = {}; try { r = JSON.parse(i.recap || '{}'); } catch (e) { r = {}; }
      return { id: i.id, titre: libelleInv_(i), nom: i.nom, date: i.fin, ecarts: i.emplacement === 'SS3' ? null : (r.ecarts || []).length, conformes: Number(r.conformes || 0), essai: i.mode !== 'reel', bureau: i.emplacement === 'SS3', pdf: !!i.pdf_id && i.emplacement !== 'SS3' }; }) };
  throw new Error('Historique inconnu');
}
/** PDF d'une fiche de réception ou d'un rapport d'inventaire : seulement un PDF connu de l'appli. */
function docPdf_(m, q) {
  var onglet = q.type === 'reception' ? 'Receptions' : q.type === 'inventaire' ? 'Inventaires' : '';
  if (!onglet) throw new Error('Document inconnu');
  var r = trouver_(onglet, 'id', String(q.id || ''));
  if (!r || !r.pdf_id) throw new Error('Pas de PDF pour ce document');
  if (q.type === 'inventaire') rapportOuvert_(r);
  return pdfB64_(DriveApp.getFileById(r.pdf_id).getBlob());
}

/* ===================== Journal de bord du dépôt (FOR-LOG-03) ===================== */

function scoresPrecedents_(mois) {
  var r = trouver_('HaccpRapports', 'mois', moisPrecedent_(mois)), o = {};
  try { (JSON.parse(r && r.scores || '{}').metiers || []).forEach(function (m) { o[m.k] = m.score; }); } catch (e) { o = {}; }
  return o;
}
function couleurScoreEq_(s) { return s === null || s === undefined ? '#777' : s >= 85 ? '#1f8a4c' : s >= 65 ? '#b86410' : '#c0392b'; }

function pdfJournal_(mois, s, sc, par) {
  var essai = hEssai_(), prec = scoresPrecedents_(mois), metiers = sc ? sc.metiers : [{ k: 'haccp', nom: 'HACCP', score: s.score, conseils: conseilsHaccp_(s), criteres: [] }];
  var debut = mois + '-01', fin = finDuMois_(mois);
  var tab = function (t, l) { return '<table><tr>' + t.map(function (x) { return '<th>' + x + '</th>'; }).join('') + '</tr>' + (l.length ? l.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>'; }).join('') : '<tr><td colspan="' + t.length + '">Rien ce mois-ci.</td></tr>') + '</table>'; };
  var cartes = '<table><tr>' + metiers.map(function (m) { return '<td style="text-align:center;width:25%"><small>Score d’équipe</small><br><b style="font-size:22pt;color:' + couleurScoreEq_(m.score) + '">' + (m.score === null ? '–' : m.score) + '</b><br><b>' + esc_(m.nom) + '</b><br><small>' + (prec[m.k] !== undefined && prec[m.k] !== null ? moisFr_(moisPrecedent_(mois)).split(' ')[0] + ' : ' + prec[m.k] : 'mois précédent : –') + '</small></td>'; }).join('') + '</tr></table>';
  var crit = function (m) { return m.lignes && m.k !== 'haccp' ? tableLignes_(tab, m) : m.criteres.length ? tab(['Critère', 'Poids', 'Ce mois'], m.criteres.map(function (c) { return [esc_(c.lib), c.poids, (c.v === null ? '–' : nb_(c.v) + ' %') + (c.n ? ' (' + esc_(c.n) + ')' : '')]; })) : ''; };
  var m_ = function (k) { return metiers.filter(function (x) { return x.k === k; })[0]; };
  // Pointage BL : par magasinier.
  var ctl = lire_('Controles').filter(function (c) { return c.fin && !estTransfert_(c.bl) && moisDe_(c.fin) === mois; }), parMag = {};
  ctl.forEach(function (c) { var x = parMag[c.nom] = parMag[c.nom] || [0, 0]; x[0]++; if (c.statut !== 'conforme') x[1]++; });
  var recs = lire_('Receptions').filter(function (r) { return r.fin && moisDe_(r.fin) === mois; }).sort(function (a, b) { return a.fin < b.fin ? -1 : 1; });
  var ci = compteurInventaire_(mois);
  var invs = lire_('Inventaires').filter(function (i) { return i.statut === 'termine' && i.fin && !essaiSs3_(i) && moisDe_(i.fin) === mois; });
  var k = s.kpi, kp = m_('pointage');
  var errLiv = kp && kp.conformes ? (kp.conformes.t ? pc_(kp.conformes.t - kp.conformes.n, kp.conformes.t) : null) : kp && kp.criteres[1] && kp.criteres[1].v !== null ? Math.round((100 - kp.criteres[1].v) * 10) / 10 : null;
  var kpis = [['Réalisation des contrôles BPH', k.bph, ' %'], ['Conformité hygiène des locaux', k.hyg, ' %'], ['Constats de nuisibles', k.nuis, ''], ['Anomalies corrigées à temps', k.anos, ' %'], ['Passages prestataires à l’heure', k.presta, ' %']];
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('haccp', par, essai) + 'h3{font-size:10.5pt;color:#714B67;margin:10px 0 4px}</style></head><body>' + (essai ? '<p><span class="essai">ESSAI : journal de test</span></p>' : '') +
    '<p><b>Journal de bord du dépôt – ' + esc_(moisFr_(mois)) + '</b><br>Période du ' + dateIso_(debut) + ' au ' + dateIso_(fin) + ' · établi le ' + dateFr_(hNow_().toISOString()) + '</p>' +
    '<h2>1. Scores d’équipe du mois</h2>' + cartes +
    '<h2>2. Comment améliorer vos scores d’équipe</h2><ul>' + metiers.map(function (m) { return '<li><b>' + esc_(m.nom) + '</b> : ' + esc_((m.conseils || []).join(' ')) + '</li>'; }).join('') + '</ul>' +
    '<h2>3. Pointage BL</h2>' + (kp ? crit(kp) : '') + tab(['Magasinier', 'BL pointés', 'Non conformes'], Object.keys(parMag).map(function (n) { return [esc_(n), parMag[n][0], parMag[n][1]]; })) +
    '<h2>4. Réceptions</h2>' + (m_('reception') ? crit(m_('reception')) : '') + tab(['Fournisseur', 'Date', 'Fait par', 'Score de la fiche', 'Signalé à l’achat'], recs.map(function (r) {
      return [esc_(r.fournisseur), dateIso_(r.fin), esc_(r.nom), r.score === '' || r.score === undefined ? '–' : nb_(r.score) + ' %', r.signalement ? '<b style="color:#c0392b">oui</b>' : 'non']; })) +
    '<h2>5. Inventaire</h2>' + (m_('inventaire') ? crit(m_('inventaire')) : '') + tab(['Zone', 'Comptée le', 'Par'], ci.zones.map(function (z) { return [esc_(z.code + ' ' + z.zone), z.fait ? dateIso_(z.date) : '<b style="color:#c0392b">non comptée</b>', esc_(z.nom || '–')]; })) +
    tab(['Inventaire', 'Terminé le', 'Par', 'Articles sans écart', 'Écarts'], invs.map(function (i) { var r = {}; try { r = JSON.parse(i.recap || '{}'); } catch (e) { r = {}; } return [esc_(libelleInv_(i)), dateIso_(i.fin), esc_(i.nom), Number(r.conformes || 0), (r.ecarts || []).length]; })) + (regle2027_(mois) ? journal2027_(tab, mois) : '') +
    '<h2 style="page-break-before:always">6. HACCP : registre photo, anomalies, économies</h2>' + htmlHaccpJournal_(mois, s) +
    '<h2 style="page-break-before:always">7. Prestataires : nuisibles et extincteurs</h2>' + htmlPrestaJournal_(mois) +
    '<h2>8. Indicateurs EN-QUA-05</h2>' + tab(['Indicateur', 'Valeur', 'Calcul', 'Cible du moment'], kpis.map(function (x) { return [x[0], x[1].v === null ? '–' : x[1].v + x[2], esc_(x[1].calc), x[1].cible + x[2]]; })
      .concat([['Taux d’erreur de livraison (BL non conformes)', errLiv === null ? '–' : nb_(errLiv) + ' %', 'BL non conformes / BL pointés', '0 %']])) +
    '<h2>9. Détail des actions HACCP (auteur identifié)</h2>' + tab(['Date', 'Action', 'Auteur'], journalH_(mois).map(function (x) { return [dateFr_(x.d), esc_(x.a), esc_(x.w)]; })) +
    '<h2>10. Validation</h2><table><tr><th>Établi par</th><th>Vérifié par</th><th>Approuvé par</th></tr><tr><td style="height:50px">Appli EJEM Stock, le ' + dateCourte_(hNow_().toISOString()) + '</td><td>Riadh Sassi, pilote PCS-LOG-01<br>Date et visa :</td><td>Fares Maazoun, direction<br>Date et visa :</td></tr></table>' +
    '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'journal.html').getAs('application/pdf').setName('FOR-LOG-03_Journal-de-bord_' + mois + (essai ? '_ESSAI' : '') + '.pdf');
}

function mailJournal_(mois, s, sc, pdf) {
  var metiers = sc ? sc.metiers : [{ nom: 'HACCP', score: s.score, conseils: conseilsHaccp_(s) }];
  mailDepot_('Journal de bord du dépôt – ' + moisFr_(mois) + ' – scores d’équipe : ' + metiers.map(function (m) { return m.nom + ' ' + (m.score === null ? '–' : m.score); }).join(' · '),
    '<p>Le journal de bord du dépôt de <b>' + esc_(moisFr_(mois)) + '</b> est clôturé (FOR-LOG-03, PDF joint).</p><table style="border-collapse:collapse"><tr>' +
    metiers.map(function (m) { return '<td style="padding:6px 12px;border:1px solid #ddd;text-align:center"><small>Score d’équipe</small><br><b style="font-size:20px;color:' + couleurScoreEq_(m.score) + '">' + (m.score === null ? '–' : m.score) + '</b><br>' + esc_(m.nom) + '</td>'; }).join('') +
    '</tr></table><h3 style="color:#714B67">Comment améliorer</h3><ul>' + metiers.map(function (m) { return '<li><b>' + esc_(m.nom) + '</b> : ' + esc_((m.conseils || []).join(' ')) + '</li>'; }).join('') + '</ul>',
    [pdf], 'EJEM Stock');
}

/* ===================== Admin : scores d'équipe et primes ===================== */

function adminEquipe(cle, mois) {
  admin_(cle);
  mois = /^\d{4}-\d{2}$/.test(mois || '') ? mois : moisCourant_();
  var rap = trouver_('HaccpRapports', 'mois', mois), sc = null;
  if (rap && rap.scores) try { sc = JSON.parse(rap.scores); } catch (e) { sc = null; }
  if (!sc || (sc.regle && !sc.odoo)) sc = scoresEquipe_(mois);   // Odoo ne répondait pas à la clôture : refait
  return { mois: mois, libelle: moisFr_(mois), cloture: !!rap, scores: sc, primes: primes_(sc), poidsScore: poidsScore_(), poidsPrime: poidsPrimeStock_(),
    parts: (scoreMois_(mois).parts || []), regles: admin2027_(mois) };
}
/** Poids réglables : critères des scores (avancement, exactitude, rapidité) et parts de la prime stock. */
function adminPoids(cle, x) {
  admin_(cle);
  var verif = function (o, def) { var r = {}; Object.keys(def).forEach(function (k) { var v = Number(o[k]); if (!isFinite(v) || v < 0 || v > 100) throw new Error('Poids entre 0 et 100'); r[k] = v; });
    if (!Object.keys(r).reduce(function (s, k) { return s + r[k]; }, 0)) throw new Error('La somme des poids ne peut pas être 0'); return r; };
  if (x.score) setReglage_('poids_scores', JSON.stringify(verif(x.score, POIDS_SCORE_DEFAUT)));
  if (x.prime) setReglage_('prime_stock_poids', JSON.stringify(verif(x.prime, PRIME_STOCK_DEFAUT)));
  if (x.bareme) setReglage_('bareme_scores', JSON.stringify(verif(x.bareme, BAREME_DEFAUT)));
  return adminEquipe(cle, x.mois);
}
