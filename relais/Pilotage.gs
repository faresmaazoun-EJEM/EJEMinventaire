/**
 * EJEM Stock – action « pilotage » pour l'outil EJEM Pilotage (tableau de bord de direction).
 * Renvoie les KPI déjà calculés par l'appli (k1 à k4 et articles non comptés depuis 90 jours) avec leurs cibles,
 * et l'état de la clé Odoo. Ne renvoie JAMAIS la clé. Protégé par le secret partagé PILOTAGE_SECRET (propriété du script).
 */
function pilotage_(q) {
  var s = PropertiesService.getScriptProperties().getProperty('PILOTAGE_SECRET');
  if (!s || String(q.secret || '') !== s) throw new Error('Accès Pilotage refusé (secret absent ou différent).');
  var r = { cle: testCle_(!!q.test) };
  if (q.test) return r;
  var courant = Utilities.formatDate(new Date(), TZ, 'yyyy-MM'), n = 1;
  if (/^\d{4}-\d{2}$/.test(q.mois || '') && q.mois < courant) n = (+courant.slice(0, 4) - +q.mois.slice(0, 4)) * 12 + (+courant.slice(5, 7) - +q.mois.slice(5, 7)) + 1;
  var k = kpi_(Math.min(n, 12)), m = k.mois[k.mois.length - 1], cib = cibles_(), fin = m.mois + '-31';
  var cov = null; try { cov = couvertureInventaire_(); } catch (e) { }
  var c6 = cibleA_(cib.k6, fin);
  r.mois = m.mois;
  r.kpi = {};
  ['k1', 'k2', 'k3', 'k4'].forEach(function (x) { r.kpi[x] = { v: m[x].v, cible: m[x].cible }; });
  if (cov) r.kpi.nc = { v: cov.total - cov.comptes, total: cov.total, cible: c6 === null || c6 === undefined ? null : Math.round(cov.total * (1 - c6 / 100)) };
  r.erreurs = k.erreurs;
  return r;
}

/** État de la clé Odoo de l'appli (jours restants) et, si demandé, test réel : connexion + une lecture. */
function testCle_(tester) {
  var e = etatCle_(), r = { jours: e.jours, expire: e.expire, ok: e.presente, texte: e.presente ? 'Clé présente' : 'Aucune clé dans l\'appli' };
  if (!tester || !e.presente) return r;
  try {
    ODOO_UID_ = null;
    odoo_('stock.location', 'search_count', [[['id', 'in', [5, 15, 16]]]]);
    r.ok = true; r.texte = 'Odoo répond, droits Inventaire OK' + (e.jours !== null ? ' (expire dans ' + e.jours + ' j)' : '');
  } catch (x) { r.ok = false; r.texte = x.message; }
  return r;
}
