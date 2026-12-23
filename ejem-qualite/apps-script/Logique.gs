/**
 * EJEM Qualité — règles pures (sans Google), testées par tests/logique.test.js.
 * Structure du système qualité : un menu par processus, remplie au fur et à mesure.
 */
var PROCESSUS = [
  { id: 'dir', nom: 'Direction', code: 'PCS-DIR-01', pilote: 'Jamel Maazoun', kpi: [],
    docs: ['MAN-01', 'PCS-DIR-01', 'PRO-MAN-01', 'PRO-MAN-02', 'PRO-MAN-03', 'PRO-MAN-04', 'PRO-MAN-05', 'FOR-MAN-02', 'EN-QUA-03', 'EN-QUA-05', 'EN-QUA-06'],
    enr: [['Revue de direction', 'Compte rendu annuel', 'à faire'], ['Audit interne', 'Rapport', 'à faire']] },
  { id: 'ach', nom: 'Achats', code: 'PCS-ACH-01', pilote: 'Mariem et Houda',
    kpi: [
      { k: 'classesA', court: 'Fournisseurs A', nom: 'Réceptions de fournisseurs classés A', cible: 51, src: 'EJEM Stock, Évaluation des fournisseurs' },
      { k: 'conformite', court: 'Conformité', nom: 'Conformité des achats à la réception', cible: 75, src: 'EJEM Stock, fiches de réception FOR-LOG-02' },
      { k: 'ponctualite', court: 'À l\'heure', nom: 'Livraisons fournisseurs à l\'heure', cible: 75, src: 'Odoo, commandes d\'achat de l\'année' },
      { k: 'attestations', court: 'Attestations', nom: 'Articles alimentaires en stock avec attestation sanitaire', cible: 95, src: 'Odoo, fiches articles' }],
    docs: ['PCS-ACH-01', 'PRO-ACH-01'],
    enr: [['Évaluation annuelle des fournisseurs', 'EJEM Stock, admin', 'en service'], ['Bilans annuels envoyés aux fournisseurs', 'PDF par fournisseur', 'janvier 2027'],
      ['Attestations sanitaires par article', 'Odoo, fiche article', 'en service']] },
  { id: 'log', nom: 'Logistique', code: 'PCS-LOG-01', pilote: 'Riadh Sassi',
    // max : la valeur doit rester sous la cible ; u : unité (« % » par défaut). Cibles 2027 : Fares, 23/12/2026.
    kpi: [
      { k: 'logReceptions', court: 'Réceptions', nom: 'Réceptions conformes', cible: 75, src: 'EJEM Stock, fiches de réception FOR-LOG-02' },
      { k: 'logBph', court: 'Contrôles', nom: 'Contrôles d\'hygiène faits dans le mois', cible: 80, src: 'EJEM Stock, photos HACCP' },
      { k: 'logHygiene', court: 'Hygiène', nom: 'Conformité hygiène du dépôt', cible: 70, src: 'EJEM Stock, photos HACCP sans anomalie' },
      { k: 'logNuisibles', court: 'Nuisibles', nom: 'Constats de nuisibles', cible: 0, max: true, u: '', src: 'EJEM Stock, passages du prestataire' },
      { k: 'logErreurs', court: 'Erreurs', nom: 'Erreurs de préparation et de livraison', cible: 0.5, max: true, src: 'Odoo, alertes qualité et tickets ÷ BL du dépôt' },
      { k: 'logReclamations', court: 'Réclam.', nom: 'Réclamations liées au stockage ou au transport', cible: 1, max: true, src: 'Odoo, alertes qualité et tickets ÷ BL du dépôt' }],
    docs: ['PCS-LOG-01', 'PRO-LOG-01', 'PRO-LOG-02', 'PRO-LOG-03', 'PRO-LOG-04', 'FOR-LOG-02'],
    enr: [['Fiches de réception', 'EJEM Stock', 'en service'], ['Inventaires', 'EJEM Stock', 'en service']] },
  { id: 'com', nom: 'Commercial', code: 'PCS-COM-01', pilote: 'Asma et Ibtissem',
    // Règles et cibles 2027 : Fares, 23/12/2026.
    kpi: [
      { k: 'comConformes', court: 'Conformes', nom: 'Commandes livrées conformes', cible: 95, src: 'Odoo, BL du dépôt : 1re date annoncée, une seule livraison, sans réclamation' },
      { k: 'comResolues', court: 'Résolues', nom: 'Réclamations clients résolues', cible: 100, src: 'Odoo Assistance, hors tickets ouverts depuis moins de 30 jours' },
      { k: 'comSatisfaction', court: 'Satisfaction', nom: 'Satisfaction des clients', cible: 75, src: 'Odoo Sondages, enquête annuelle' }],
    docs: ['PCS-COM-01'], enr: [['Réclamations clients', 'Odoo Assistance', 'en service']] },
  { id: 'rh', nom: 'Ressources humaines', code: 'PCS-GRH-01', pilote: 'Houda et Fares', kpi: [], docs: ['PCS-GRH-01', 'EN-RH-01'], enr: [] },
  { id: 'haccp', nom: 'HACCP', code: 'PRO-LOG-02', pilote: 'Riadh Sassi', transverse: true, kpi: [],
    docs: ['MAN-HACCP-01', 'FOR-LOG-13', 'FOR-LOG-14'], enr: [['Contrôles HACCP du dépôt', 'EJEM Stock', 'en service'], ['Passages des prestataires', 'EJEM Stock', 'en service']] },
  { id: 'nc', nom: 'Non-conformités', code: 'FOR-MAN-01', pilote: 'Fares Maazoun', transverse: true, kpi: [],
    docs: ['FOR-MAN-01'], enr: [['Alertes qualité', 'Odoo Qualité', 'en service']] }
];

/** Actions à date limite (MAN-HACCP-01, chapitre 9). Changer une date ici relance ses rappels. */
var ECHEANCES = [
  { k: 'diagramme', p: 'haccp', txt: 'Vérifier le diagramme sur place et valider les notes de l\'analyse des dangers', qui: 'Équipe HACCP', date: '2027-03-31' },
  { k: 'contrats', p: 'haccp', txt: 'Enregistrer dans EJEM Stock les contrats des prestataires nuisibles et extincteurs', qui: 'Riadh Sassi', date: '2027-03-31' },
  { k: 'pieges', p: 'haccp', txt: 'Obtenir du prestataire le plan numéroté des pièges et les fiches de sécurité', qui: 'Riadh Sassi', date: '2027-03-31' },
  { k: 'rappel', p: 'haccp', txt: 'Faire le premier exercice de rappel de produit', qui: 'Fares Maazoun', date: '2027-03-31' },
  { k: 'formation', p: 'haccp', txt: 'Faire la formation annuelle hygiène et HACCP et garder la feuille de présence', qui: 'Houda Tezi', date: '2027-03-31' }
];
var PALIERS = [15, 30, 60];   // e-mails de rappel à J-60, J-30 et J-15 (Fares, 22/12/2026)

/** Échéances avec leur compteur. faits = { k: date du « Fait » } ; jour = « aaaa-MM-jj » à Tunis. */
function echeances_(faits, jour) {
  return ECHEANCES.map(function (e) {
    var j = Math.round((Date.parse(e.date) - Date.parse(jour)) / 86400000);
    return { k: e.k, p: e.p, txt: e.txt, qui: e.qui, date: e.date.split('-').reverse().join('/'), j: j, fait: faits[e.k] || '' };
  });
}
function compteur_(j) { return j < 0 ? 'Retard de ' + -j + ' j' : j === 0 ? 'Aujourd\'hui' : 'J-' + j; }
/** Palier de rappel atteint (60, 30 ou 15), 0 si trop tôt ou si la date est passée. Un jour manqué est rattrapé le lendemain. */
function palier_(j) { return j < 0 ? 0 : PALIERS.filter(function (p) { return j <= p; })[0] || 0; }

/** « PRO-ACH-01_v01_Selection des fournisseurs.pdf » → { code, version, titre } ; null si le nom ne suit pas la règle. */
function lireNomFichier_(nom) {
  var m = /^([A-Z]{2,4}(?:-[A-Z]{2,5})?-\d{2})_v(\d{2})(?:_(.*?))?\.pdf$/i.exec(String(nom || '').trim());
  if (!m) return null;
  return { code: m[1].toUpperCase(), version: m[2], titre: (m[3] || '').replace(/[_-]+/g, ' ').replace(/\bprojet\b/i, '').trim() };
}

/** État d'un indicateur face à sa cible. */
function etatKpi_(v, cible, max) { return v === null || v === undefined || v === '' ? 'vide' : (max ? Number(v) <= cible : Number(v) >= cible) ? 'atteint' : 'sous'; }

/** Variation en points entre deux valeurs (null si l'une manque), arrondie à 0,1. */
function variation_(v, avant) {
  if (v === null || v === undefined || v === '' || avant === null || avant === undefined || avant === '') return null;
  return Math.round((Number(v) - Number(avant)) * 10) / 10;
}
function signe_(d) { return d === null ? 'première mesure' : d === 0 ? 'stable' : (d > 0 ? '+' : '−') + String(Math.abs(d)).replace('.', ',') + ' pt'; }
function pc_(v) { return v === null || v === undefined || v === '' ? 'à mesurer' : String(v).replace('.', ',') + ' %'; }

/** Valeur d'un indicateur avec son unité (« % » par défaut, u = '' pour un nombre). */
function unite_(k, v) { return k.u === '' && v !== null && v !== undefined ? String(v) : pc_(v); }

/** Notifications de la cloche : documents en attente, KPI sous la cible, alertes qualité anciennes, échéances à 60 jours ou moins. */
function notifications_(docs, kpis, alertesAnciennes, echeances) {
  var n = [], att = docs.filter(function (d) { return d.statut === 'attente'; });
  if (att.length) n.push({ t: 'appro', txt: att.length + ' document' + (att.length > 1 ? 's attendent' : ' attend') + ' l\'approbation de Jamel : ' + att.map(function (d) { return d.code + ' v' + d.version; }).join(', ') + '.' });
  kpis.forEach(function (k) {
    if (etatKpi_(k.v, k.cible, k.max) === 'sous') n.push({ t: 'kpi', txt: k.processus + ' : ' + k.nom + ' à ' + unite_(k, k.v) + (k.max ? ', au-dessus du maximum de ' : ', sous la cible de ') + unite_(k, k.cible) + '.' });
  });
  if (alertesAnciennes > 0) n.push({ t: 'nc', txt: 'Non-conformités : ' + alertesAnciennes + ' alerte' + (alertesAnciennes > 1 ? 's' : '') + ' qualité ouverte' + (alertesAnciennes > 1 ? 's' : '') + ' depuis plus de 30 jours.' });
  (echeances || []).forEach(function (e) { if (!e.fait && e.j <= 60) n.push({ t: 'ech', txt: compteur_(e.j) + ' : ' + e.txt + ' (' + e.qui + ', ' + e.date + ').' }); });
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
