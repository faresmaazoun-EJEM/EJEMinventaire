/**
 * EJEM Qualité — règles pures (sans Google), testées par tests/logique.test.js.
 * Structure du système qualité : un menu par processus, remplie au fur et à mesure.
 */
var PROCESSUS = [
  { id: 'dir', nom: 'Direction', code: 'PCS-DIR-01', pilote: 'Jamel Maazoun', kpi: [],
    docs: ['MAN-01', 'PCS-DIR-01', 'PRO-MAN-01', 'PRO-MAN-02', 'PRO-MAN-03', 'PRO-MAN-04', 'PRO-MAN-05', 'FOR-MAN-02', 'EN-QUA-05'],
    enr: [['Revue de direction', 'Compte rendu annuel', 'à faire'], ['Audit interne', 'Rapport', 'à faire']] },
  { id: 'ach', nom: 'Achats', code: 'PCS-ACH-01', pilote: 'Mariem et Houda',
    kpi: [
      { k: 'classesA', nom: 'Réceptions de fournisseurs classés A', cible: 51, src: 'EJEM Stock, Évaluation des fournisseurs' },
      { k: 'conformite', nom: 'Conformité des achats à la réception', cible: 75, src: 'EJEM Stock, fiches de réception FOR-LOG-02' },
      { k: 'ponctualite', nom: 'Livraisons fournisseurs à l\'heure', cible: 75, src: 'Odoo, commandes d\'achat de l\'année' },
      { k: 'attestations', nom: 'Articles alimentaires en stock avec attestation sanitaire', cible: 95, src: 'Odoo, fiches articles' }],
    docs: ['PCS-ACH-01', 'PRO-ACH-01'],
    enr: [['Évaluation annuelle des fournisseurs', 'EJEM Stock, admin', 'en service'], ['Bilans annuels envoyés aux fournisseurs', 'PDF par fournisseur', 'janvier 2027'],
      ['Attestations sanitaires par article', 'Odoo, fiche article', 'en service']] },
  { id: 'log', nom: 'Logistique', code: 'PCS-LOG-01', pilote: 'Riadh Sassi', kpi: [],
    docs: ['PCS-LOG-01', 'PRO-LOG-01', 'PRO-LOG-02', 'PRO-LOG-03', 'PRO-LOG-04', 'FOR-LOG-02'],
    enr: [['Fiches de réception', 'EJEM Stock', 'en service'], ['Inventaires', 'EJEM Stock', 'en service']] },
  { id: 'com', nom: 'Commercial', code: 'PCS-COM-01', pilote: 'Asma et Ibtissem', kpi: [],
    docs: ['PCS-COM-01'], enr: [['Réclamations clients', 'Odoo Assistance', 'en service']] },
  { id: 'rh', nom: 'Ressources humaines', code: 'PCS-GRH-01', pilote: 'Houda et Fares', kpi: [], docs: ['PCS-GRH-01'], enr: [] },
  { id: 'haccp', nom: 'HACCP', code: 'PRO-LOG-02', pilote: 'Riadh Sassi', transverse: true, kpi: [],
    docs: ['MAN-HACCP-01', 'FOR-LOG-13', 'FOR-LOG-14'], enr: [['Contrôles HACCP du dépôt', 'EJEM Stock', 'en service'], ['Passages des prestataires', 'EJEM Stock', 'en service']] },
  { id: 'nc', nom: 'Non-conformités', code: 'FOR-MAN-01', pilote: 'Fares Maazoun', transverse: true, kpi: [],
    docs: ['FOR-MAN-01'], enr: [['Alertes qualité', 'Odoo Qualité', 'en service']] }
];

/** « PRO-ACH-01_v01_Selection des fournisseurs.pdf » → { code, version, titre } ; null si le nom ne suit pas la règle. */
function lireNomFichier_(nom) {
  var m = /^([A-Z]{2,4}(?:-[A-Z]{2,5})?-\d{2})_v(\d{2})(?:_(.*?))?\.pdf$/i.exec(String(nom || '').trim());
  if (!m) return null;
  return { code: m[1].toUpperCase(), version: m[2], titre: (m[3] || '').replace(/[_-]+/g, ' ').replace(/\bprojet\b/i, '').trim() };
}

/** État d'un indicateur face à sa cible. */
function etatKpi_(v, cible) { return v === null || v === undefined || v === '' ? 'vide' : Number(v) >= cible ? 'atteint' : 'sous'; }

/** Variation en points entre deux valeurs (null si l'une manque), arrondie à 0,1. */
function variation_(v, avant) {
  if (v === null || v === undefined || v === '' || avant === null || avant === undefined || avant === '') return null;
  return Math.round((Number(v) - Number(avant)) * 10) / 10;
}
function signe_(d) { return d === null ? 'première mesure' : d === 0 ? 'stable' : (d > 0 ? '+' : '−') + String(Math.abs(d)).replace('.', ',') + ' pt'; }
function pc_(v) { return v === null || v === undefined || v === '' ? 'à mesurer' : String(v).replace('.', ',') + ' %'; }

/** Notifications de la cloche : documents en attente, KPI sous la cible, alertes qualité anciennes. */
function notifications_(docs, kpis, alertesAnciennes) {
  var n = [], att = docs.filter(function (d) { return d.statut === 'attente'; });
  if (att.length) n.push({ t: 'appro', txt: att.length + ' document' + (att.length > 1 ? 's attendent' : ' attend') + ' l\'approbation de Jamel : ' + att.map(function (d) { return d.code + ' v' + d.version; }).join(', ') + '.' });
  kpis.forEach(function (k) {
    if (etatKpi_(k.v, k.cible) === 'sous') n.push({ t: 'kpi', txt: k.processus + ' : ' + k.nom + ' à ' + pc_(k.v) + ', sous la cible de ' + k.cible + ' %.' });
  });
  if (alertesAnciennes > 0) n.push({ t: 'nc', txt: 'Non-conformités : ' + alertesAnciennes + ' alerte' + (alertesAnciennes > 1 ? 's' : '') + ' qualité ouverte' + (alertesAnciennes > 1 ? 's' : '') + ' depuis plus de 30 jours.' });
  return n;
}

/** Document le plus récent par code : la version en attente passe devant la version approuvée. */
function docsCourants_(docs) {
  var par = {};
  docs.filter(function (d) { return d.statut === 'attente' || d.statut === 'approuve'; }).forEach(function (d) {
    var a = par[d.code];
    if (!a || Number(d.version) > Number(a.version)) par[d.code] = d;
  });
  return par;
}
