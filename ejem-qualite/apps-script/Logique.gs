/**
 * EJEM Qualité — règles pures (sans Google), testées par tests/logique.test.js.
 * Structure du système qualité : un menu par processus, remplie au fur et à mesure.
 */
var PROCESSUS = [
  { id: 'dir', nom: 'Direction', code: 'PCS-DIR-01', pilote: 'Fares Maazoun',
    // Règles et dates 2027 : Fares, 24/12/2026.
    kpi: [
      { k: 'dirObjectifs', court: 'Objectifs', nom: 'Objectifs qualité atteints', cible: 90, src: 'EJEM Qualité, indicateurs à la cible ÷ indicateurs mesurés' },
      { k: 'dirActions', court: 'Actions', nom: 'Plan d\'actions tenu', cible: 85, src: 'EJEM Qualité, onglet Plan d\'actions' }],
    docs: ['MAN-01', 'PCS-DIR-01', 'PRO-MAN-02', 'FOR-MAN-02', 'EN-QUA-03', 'EN-QUA-05'],
    enr: [['Plan d\'actions : risques et écarts des audits', 'EJEM Qualité, onglet Plan d\'actions', 'en service'], ['Audits internes', 'Rapport FOR-MAN-03, un par audit', 'à faire'], ['Revue de direction', 'Compte rendu FOR-MAN-04, une fois par an', 'à faire']] },
  { id: 'ach', nom: 'Achats', code: 'PCS-ACH-01', pilote: 'Mariem et Houda',
    kpi: [
      { k: 'classesA', court: 'Fournisseurs A', nom: 'Réceptions de fournisseurs classés A', cible: 51, src: 'EJEM Stock, Évaluation des fournisseurs' },
      { k: 'conformite', court: 'Conformité', nom: 'Conformité des achats à la réception', cible: 90, src: 'EJEM Stock, fiches de réception FOR-LOG-02' },
      { k: 'ponctualite', court: 'À l\'heure', nom: 'Livraisons fournisseurs à l\'heure', cible: 75, src: 'Odoo, commandes d\'achat de l\'année' },
      { k: 'attestations', court: 'Attestations', nom: 'Articles alimentaires en vente et en stock avec attestation sanitaire', cible: 95, src: 'Odoo, fiches articles' }],
    docs: ['PCS-ACH-01', 'PRO-ACH-01'],
    enr: [['Fournisseurs validés', 'Odoo, étiquette « Fournisseur validé »', 'en service'], ['Proformas signées des commandes à l\'étranger', 'Google Drive, dossier d\'importation', 'en service'],
      ['Évaluation annuelle des fournisseurs', 'EJEM Stock, admin', 'en service'], ['Bilans annuels envoyés aux fournisseurs', 'PDF par fournisseur', 'janvier 2027'],
      ['Attestations sanitaires par article', 'Odoo, fiche article', 'en service']] },
  { id: 'log', nom: 'Logistique', code: 'PCS-LOG-01', pilote: 'Riadh Sassi',
    // max : la valeur doit rester sous la cible ; u : unité (« % » par défaut). Cibles 2027 : Fares, 23/12/2026.
    kpi: [
      { k: 'logReceptions', court: 'Réceptions', nom: 'Réceptions conformes', cible: 90, src: 'EJEM Stock, fiches de réception FOR-LOG-02' },
      { k: 'logBph', court: 'Contrôles', nom: 'Contrôles d\'hygiène faits dans le mois', cible: 80, src: 'EJEM Stock, photos HACCP' },
      { k: 'logHygiene', court: 'Hygiène', nom: 'Conformité hygiène du dépôt', cible: 70, src: 'EJEM Stock, photos HACCP sans anomalie' },
      { k: 'logNuisibles', court: 'Nuisibles', nom: 'Constats de nuisibles', cible: 0, max: true, u: '', src: 'EJEM Stock, passages du prestataire' },
      { k: 'logErreurs', court: 'Erreurs', nom: 'Erreurs de préparation et de livraison', cible: 0.5, max: true, src: 'Odoo, alertes qualité et tickets ÷ BL du dépôt' },
      { k: 'logReclamations', court: 'Réclam.', nom: 'Réclamations liées au stockage ou au transport', cible: 1, max: true, src: 'Odoo, alertes qualité et tickets ÷ BL du dépôt' },
      // dec : décimales affichées. Écarts sans explication, cumulés depuis le 1er janvier : 10 % de mieux que 2026 (Fares, 30/12/2026).
      { k: 'logEcartValeur', court: 'Écart valeur', nom: 'Écart de stock en valeur', cible: 0.09, max: true, dec: 3, src: 'EJEM Stock, comptages ; valeur au coût Odoo ÷ valeur du stock du dépôt' },
      { k: 'logEcartNombre', court: 'Écarts', nom: 'Nombre d\'écarts de stock', cible: 9, max: true, u: '', src: 'EJEM Stock, comptages ; écarts sans cause écrite' }],
    docs: ['PCS-LOG-01', 'PRO-LOG-01', 'PRO-LOG-02'],
    enr: [['Fiches de réception', 'EJEM Stock', 'en service'], ['Inventaires', 'EJEM Stock', 'en service'], ['Situation mensuelle du dépôt (FOR-LOG-17)', 'EJEM Stock, mail du 27', 'en service']] },
  { id: 'com', nom: 'Commercial', code: 'PCS-COM-01', pilote: 'Asma et Ibtissem',
    // Règles et cibles 2027 : Fares, 23/12/2026.
    kpi: [
      { k: 'comConformes', court: 'Conformes', nom: 'Commandes livrées conformes', cible: 95, src: 'Odoo, BL du dépôt : 1re date annoncée, une seule livraison, sans réclamation' },
      { k: 'comResolues', court: 'Résolues', nom: 'Réclamations clients résolues', cible: 100, src: 'Odoo Assistance, hors tickets ouverts depuis moins de 30 jours' },
      { k: 'comSatisfaction', court: 'Satisfaction', nom: 'Satisfaction des clients', cible: 75, src: 'Odoo Sondages, enquête annuelle' }],
    docs: ['PCS-COM-01'], enr: [['Réclamations clients', 'Odoo Assistance', 'en service']] },
  { id: 'rh', nom: 'Ressources humaines', code: 'PCS-GRH-01', pilote: 'Houda et Fares',
    kpi: [
      { k: 'rhPlan', court: 'Plan', nom: 'Plan de formation réalisé', cible: 100, src: 'EJEM Qualité, onglet Formations' },
      { k: 'rhEncadrement', court: 'Encadrement', nom: 'Taux d\'encadrement', cible: 35, src: 'Odoo Employés : direction et pilotes des processus' }],
    docs: ['PCS-GRH-01', 'EN-RH-01', 'EN-RH-02'],
    enr: [['Plan de formation', 'EJEM Qualité, onglet Formations', 'en service'], ['Livrets signés de l\'année (EN-RH-02)', 'Dossiers du personnel', 'à compléter'], ['Feuilles de présence et attestations', 'Drive', 'à compléter']] },
  { id: 'haccp', nom: 'HACCP', code: 'PRO-LOG-02', pilote: 'Riadh Sassi', transverse: true, kpi: [],
    docs: ['MAN-HACCP-01'], enr: [['Contrôles HACCP du dépôt', 'EJEM Stock', 'en service'], ['Fiche de nettoyage (FOR-LOG-16)', 'EJEM Stock', 'janvier 2027'], ['Passages des prestataires', 'EJEM Stock', 'en service']] },
  { id: 'nc', nom: 'Non-conformités', code: 'PRO-MAN-02', pilote: 'Fares Maazoun', transverse: true, kpi: [],
    docs: [], enr: [['Alertes qualité', 'Odoo Qualité', 'en service']] }
];

/**
 * Documents supprimés (Fares, 31/12/2026 et 01/01/2027) : code → [menu, document qui le remplace, première version qui le remplace].
 * Un document supprimé reste visible tant que cette version n'est pas approuvée, puis il disparaît des écrans et du dossier ZIP. Le registre garde sa ligne.
 */
var RETIRES = {
  'PRO-MAN-01': ['dir', 'MAN-01', 10], 'PRO-MAN-03': ['dir', 'PCS-DIR-01', 7], 'PRO-MAN-04': ['dir', 'PCS-DIR-01', 7], 'PRO-MAN-05': ['dir', 'FOR-MAN-02', 7], 'FOR-MAN-01': ['dir', 'PRO-MAN-02', 9],
  'EN-QUA-01': ['dir', 'EN-QUA-03', 6], 'EN-QUA-02': ['dir', 'EN-QUA-03', 6], 'EN-QUA-04': ['dir', 'EN-QUA-03', 6], 'EN-QUA-06': ['dir', 'EN-QUA-03', 6],
  'PRO-ACH-02': ['ach', 'PRO-ACH-01', 6], 'FOR-ACH-01': ['ach', 'PRO-ACH-01', 6], 'FOR-ACH-07': ['ach', 'PCS-ACH-01', 9], 'PRO-LOG-03': ['log', 'PRO-LOG-01', 6]
};
/** Retire de la liste les documents supprimés dont le remplaçant est approuvé. */
function sansRetires_(docs) {
  return docs.filter(function (d) {
    var r = RETIRES[d.code];
    return !r || !docs.some(function (x) { return x.code === r[1] && x.statut === 'approuve' && Number(x.version) >= r[2]; });
  });
}
/** Codes supprimés encore visibles, par menu : { dir: ['PRO-MAN-01'…], ach: … }. docs : déjà passés par sansRetires_. */
function anciens_(docs) {
  var r = {};
  Object.keys(docsCourants_(docs)).sort().forEach(function (c) { if (RETIRES[c]) (r[RETIRES[c][0]] = r[RETIRES[c][0]] || []).push(c); });
  return r;
}

/** Actions à date limite : MAN-HACCP-01 (chapitre 9), puis audits et revue (g = famille ; suivis par leurs dates, sans indicateur : Fares, 01/01/2027). Changer une date ici relance ses rappels. Nouvelle année = nouvelles lignes avec un nouveau k. */
var ECHEANCES = [
  { k: 'diagramme', p: 'haccp', txt: 'Vérifier le diagramme sur place et valider les notes de l\'analyse des dangers', qui: 'Équipe HACCP', date: '2027-03-31' },
  { k: 'contrats', p: 'haccp', txt: 'Enregistrer dans EJEM Stock les contrats des prestataires nuisibles et extincteurs', qui: 'Riadh Sassi', date: '2027-03-31' },
  { k: 'pieges', p: 'haccp', txt: 'Obtenir du prestataire le plan numéroté des pièges et les fiches de sécurité', qui: 'Riadh Sassi', date: '2027-03-31' },
  { k: 'rappel', p: 'haccp', txt: 'Faire le test de traçabilité pendant l\'audit interne Logistique', qui: 'Fares Maazoun', date: '2027-06-30' },
  { k: 'formation', p: 'haccp', txt: 'Faire la formation annuelle hygiène et HACCP et garder la feuille de présence', qui: 'Houda Tezi', date: '2027-03-31' },
  { k: 'audit27log', p: 'dir', g: 'dirAudits', txt: 'Audit interne Logistique et HACCP', qui: 'Belkis Ibn Fraj', date: '2027-06-30' },
  { k: 'audit27rh', p: 'dir', g: 'dirAudits', txt: 'Audit interne Ressources humaines', qui: 'Belkis Ibn Fraj', date: '2027-06-30' },
  { k: 'audit27dir', p: 'dir', g: 'dirAudits', txt: 'Audit interne Direction', qui: 'Belkis Ibn Fraj', date: '2027-06-30' },
  { k: 'audit27ach', p: 'dir', g: 'dirAudits', txt: 'Audit interne Achats', qui: 'Fares Maazoun', date: '2027-06-30' },
  { k: 'audit27com', p: 'dir', g: 'dirAudits', txt: 'Audit interne Commercial', qui: 'Fares Maazoun', date: '2027-06-30' },
  { k: 'revue27', p: 'dir', g: 'dirRevue', txt: 'Revue de direction 2027', qui: 'Jamel Maazoun', date: '2027-09-15' }
];
/**
 * Plan de formation (Fares, 23/12/2026). k = celui de l'échéance : « Faite » ici et « Fait » dans le menu HACCP sont le même bouton.
 * n = personnes attendues. Sans k : formation faite avant l'appli, hors calcul. Une nouvelle année = une nouvelle ligne avec un nouveau k.
 */
var FORMATIONS = [
  { k: 'formation', n: 6, txt: 'Rappel hygiène et HACCP, et consignes incendie', pers: 'Équipe du dépôt (6 personnes) ; incendie pour les 3 arrivés après 2024', qui: 'Houda Tezi' },
  { txt: 'Méthode HACCP', pers: 'Belkis Ibn Fraj', fait: '28/06/2025' },
  { txt: 'Exigences de la norme ISO 9001', pers: 'Belkis Ibn Fraj', fait: '31/05/2025' },
  { txt: 'Lutte contre l\'incendie', pers: 'Prévention Plus · 11 personnes', fait: '21/04/2024' }
];
var PALIERS = [15, 30, 60];   // e-mails de rappel à J-60, J-30 et J-15 (Fares, 22/12/2026)

/** Échéances avec leur compteur. faits = { k: date du « Fait » } ; jour = « aaaa-MM-jj » à Tunis ; actions = lignes de l'onglet « Actions » du registre. */
function echeances_(faits, jour, actions) {
  return ECHEANCES.concat(actions || []).map(function (e) {
    var j = Math.round((Date.parse(e.date) - Date.parse(jour)) / 86400000);
    return { k: e.k, p: e.p, g: e.g || '', txt: e.txt, qui: e.qui, cause: e.cause || '', audit: !!e.audit, date: e.date.split('-').reverse().join('/'), j: j, fait: faits[e.k] || '' };
  });
}
/** Onglet « Actions » (k, action, responsable, date, cause) → échéances du plan d'actions. Un k déjà dans ECHEANCES partage le même « Fait ». Ligne incomplète ignorée. Un k « ec-… » = écart d'un audit interne. */
function actions_(lignes) {
  return lignes.filter(function (l) { return l[0] && l[1] && /^\d{4}-\d{2}-\d{2}$/.test(l[3]); })
    .map(function (l) { return { k: String(l[0]), p: 'actions', g: 'dirActions', txt: String(l[1]), qui: String(l[2]), date: l[3], cause: String(l[4] || ''), audit: /^ec-/.test(l[0]) }; });
}
/** Une action qui est aussi une échéance HACCP n'est rappelée qu'une fois. */
function sansDoublon_(echeances) { var vus = {}; return echeances.filter(function (e) { var neuf = !vus[e.k]; vus[e.k] = 1; return neuf; }); }
/** Plan de formation avec date limite, compteur et « Faite » pris dans les échéances ; efficaces = { k: 'oui' ou 'non' } ; presents = { k: nombre }. */
function formations_(echeances, efficaces, presents) {
  return FORMATIONS.map(function (f) {
    var e = echeances.filter(function (x) { return x.k === f.k; })[0] || {};
    return { k: f.k || '', txt: f.txt, pers: f.pers, qui: f.qui || '', date: e.date || '', j: e.j, fait: f.fait || e.fait || '', efficace: (f.k && efficaces[f.k]) || '', n: f.n || 0, presents: f.k && presents && presents[f.k] !== undefined ? presents[f.k] : null };
  });
}
function part_(n, t) { return { v: t ? Math.round(n / t * 1000) / 10 : null, n: n, t: t }; }
/** Les 2 KPI RH. Une formation pas encore faite ne compte qu'une fois sa date passée. Encadrement : direction et employés actifs qui pilotent un processus. */
function kpiRh_(formations, prenoms, annee) {
  var plan = formations.filter(function (f) { return f.k && f.date.slice(-4) === String(annee); }), faites = plan.filter(function (f) { return f.fait; });
  var pilotes = { Jamel: 1 }, noms = prenoms || [];   // Jamel : direction, sans être pilote
  PROCESSUS.forEach(function (P) { P.pilote.split(' et ').forEach(function (n) { pilotes[n.split(' ')[0]] = 1; }); });
  return { rhPlan: part_(faites.length, plan.filter(function (f) { return f.fait || f.j < 0; }).length),
    rhEncadrement: part_(noms.filter(function (n) { return pilotes[n]; }).length, noms.length) };
}
/**
 * « Plan d'actions tenu » de l'année. Comme pour les formations : une ligne pas encore faite ne compte qu'une fois sa date passée ;
 * une ligne d'une année précédente jamais faite compte toujours.
 */
function kpiDir_(echeances, annee) {
  var an = function (d) { return Number(d.slice(-4)); };
  var l = echeances.filter(function (e) { return e.g === 'dirActions' && (an(e.date) === annee || an(e.date) < annee && !e.fait) && (e.fait || e.j < 0); });
  return { dirActions: part_(l.filter(function (e) { return e.fait; }).length, l.length) };
}
/** Valeur d'un indicateur dans la réponse d'EJEM Stock complétée ({ achats, log, com, rh, dir }). */
function valeurKpi_(s, P, d) { return (s[P.id === 'ach' ? 'achats' : P.id] || {})[d.k] || {}; }
/** « Objectifs qualité atteints » : indicateurs à la cible ÷ indicateurs mesurés, sans se compter lui-même. */
function objectifs_(s) {
  var e = [];
  PROCESSUS.forEach(function (P) { P.kpi.forEach(function (d) { if (d.k !== 'dirObjectifs') e.push(etatKpi_(valeurKpi_(s, P, d).v, d.cible, d.max)); }); });
  return part_(e.filter(function (x) { return x === 'atteint'; }).length, e.filter(function (x) { return x !== 'vide'; }).length);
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

/** Variation en points entre deux valeurs (null si l'une manque), arrondie à 0,1 ou à dec décimales. */
function variation_(v, avant, dec) {
  if (v === null || v === undefined || v === '' || avant === null || avant === undefined || avant === '') return null;
  var m = Math.pow(10, dec || 1); return Math.round((Number(v) - Number(avant)) * m) / m;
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
  if (alertesAnciennes > 0) n.push({ t: 'nc', txt: 'Non-conformités : ' + alertesAnciennes + ' alerte' + (alertesAnciennes > 1 ? 's' : '') + ' qualité sans actions correctives après 15 jours.' });
  sansDoublon_(echeances || []).forEach(function (e) { if (!e.fait && e.j <= 60) n.push({ t: 'ech', txt: compteur_(e.j) + ' : ' + e.txt + ' (' + e.qui + ', ' + e.date + ').' }); });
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

/* ---------- Menu « À faire » (Fares, 01/01/2027) : une seule liste, chaque tâche une fois ---------- */
var PRENOMS = ['Fares', 'Jamel', 'Mariem', 'Houda', 'Riadh', 'Asma', 'Ibtissem', 'Belkis'];
var ROLES = [[/DO & Qualité/i, ['Fares']], [/Direction/i, ['Jamel']], [/Achats/i, ['Mariem', 'Houda']], [/Commercia/i, ['Asma', 'Ibtissem']], [/Logistique|HACCP/i, ['Riadh']], [/\bRH\b|Ressources/i, ['Houda']]];
/** Personnes d'un texte libre : prénoms connus, sinon fonctions, sinon le texte tel quel. */
function personnes_(txt) {
  var t = String(txt || ''), l = PRENOMS.filter(function (p) { return new RegExp('\\b' + p + '\\b', 'i').test(t); });
  if (!l.length) ROLES.forEach(function (r) { if (r[0].test(t)) l = l.concat(r[1].filter(function (p) { return l.indexOf(p) < 0; })); });
  return l.length ? l : t ? [t] : [];
}
function pilotes_(id) { return personnes_(PROCESSUS.filter(function (P) { return P.id === id; })[0].pilote); }

/** Onglet « Taches ». etapes : une par « | ». attend : k à finir avant que la ligne apparaisse. couvre : indicateurs déjà traités par cette ligne. */
var COL_TACHES = ['k', 'titre', 'qui', 'date', 'source', 'pourquoi', 'etapes', 'preuve', 'ou', 'des', 'attend', 'couvre'];
function fichesTaches_(lignes) {
  var liste = function (t, sep) { return String(t || '').split(sep).map(function (x) { return x.trim(); }).filter(String); }, jour = function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : ''; };
  return lignes.filter(function (l) { return l[0]; }).map(function (l) {
    return { k: String(l[0]), t: l[1] || '', qui: l[2] || '', date: jour(l[3]), src: l[4] || '', w: l[5] || '', e: liste(l[6], '|'), p: l[7] || '', ou: l[8] || '', des: jour(l[9]), attend: liste(l[10], ','), couvre: liste(l[11], ','), libre: /^(ta|tq)-/.test(l[0]) };
  });
}

/** Que faire quand un indicateur n'est pas à la cible : étapes, preuve. */
var AGIR = {
  classesA: [['Ouvrir l\'évaluation des fournisseurs dans EJEM Stock, admin', 'Envoyer leur bilan aux fournisseurs B et C', 'Demander un engagement sur les délais'], 'Bilans envoyés'],
  conformite: [['Ouvrir les fiches de réception sous 70 %', 'Envoyer la fiche au fournisseur', 'Demander la correction'], 'Fiches envoyées'],
  ponctualite: [['Trouver les fournisseurs les plus en retard', 'Les relancer et convenir d\'un délai réel', 'Corriger le délai dans Odoo s\'il est faux'], 'Délais confirmés par écrit'],
  attestations: [['Prendre la liste des articles sans attestation', 'Demander le PDF au fournisseur', 'Le joindre à la fiche article dans Odoo'], 'PDF sur la fiche article'],
  logReceptions: [['Ouvrir les fiches de réception sous 70 %', 'Prévenir les Achats'], 'Fiches de réception'],
  logBph: [['Prendre dans EJEM Stock les photos d\'hygiène qui manquent ce mois-ci'], 'Photos du mois'],
  logHygiene: [['Regarder les anomalies photographiées', 'Corriger et prendre la photo « après »'], 'Photos avant et après'],
  logNuisibles: [['Appeler le prestataire', 'Noter l\'action et le prochain passage'], 'Rapport de passage'],
  logErreurs: [['Lire chaque erreur de l\'année', 'Chercher la cause avec le préparateur'], 'Cause écrite dans l\'alerte'],
  logReclamations: [['Lire chaque réclamation de stockage ou de transport', 'Corriger la cause'], 'Cause écrite dans l\'alerte'],
  logEcartValeur: [['Ouvrir les écarts sans cause', 'Chercher et écrire la cause de chacun'], 'Cause écrite dans EJEM Stock'],
  logEcartNombre: [['Ouvrir les écarts sans cause', 'Chercher et écrire la cause de chacun'], 'Cause écrite dans EJEM Stock'],
  comConformes: [['Lire les commandes non conformes', 'Corriger la cause la plus fréquente'], 'Cause et action notées'],
  comResolues: [['Fermer les réclamations encore ouvertes'], 'Tickets fermés dans Odoo'],
  comSatisfaction: [['Appeler les clients mécontents', 'Noter l\'action décidée'], 'Résultat de l\'enquête et actions'],
  rhEncadrement: [['Revoir l\'organisation avec la direction'], 'Organigramme à jour']
};
var KPI_SANS_TACHE = ['dirObjectifs', 'dirActions', 'rhPlan'];   // conséquences d'autres lignes de la liste

/**
 * Tout ce qui reste à faire. d = { jour, docs, echeances, formations, kpis, ouvertes, anciennes, fiches, faits }.
 * auto : la ligne disparaît seule quand le travail est fait, elle n'a pas de bouton « Fait ».
 */
function taches_(d) {
  var l = [], iso = function (x) { return x.split('/').reverse().join('-'); }, jours = function (x) { return Math.round((Date.parse(x) - Date.parse(d.jour)) / 86400000); };
  var plus = function (x, n) { return new Date(Date.parse(x) + n * 86400000).toISOString().slice(0, 10); };
  var par = {}; (d.fiches || []).forEach(function (f) { par[f.k] = f; });
  var finMois = new Date(Date.UTC(+d.jour.slice(0, 4), +d.jour.slice(5, 7), 0)).toISOString().slice(0, 10);

  var att = d.docs.filter(function (x) { return x.statut === 'attente'; });
  if (att.length) l.push({ k: 'docs', t: 'Approuver ' + (att.length > 1 ? att.length + ' documents' : 'un document'), qui: personnes_('Jamel'), date: '', src: 'Approbations', w: 'En attente : ' + att.map(function (x) { return x.code + ' v' + x.version; }).join(', ') + '.', e: ['Ouvrir Approbations', 'Lire, cocher, puis « Tout approuver »'], p: 'Mention d\'approbation sur le PDF', menu: 'appro', auto: true });

  sansDoublon_(d.echeances).forEach(function (x) {
    var f = par[x.k] || {}, date = iso(x.date), form = FORMATIONS.some(function (y) { return y.k === x.k; });
    l.push({ k: x.k, t: f.t || x.txt, qui: personnes_(f.qui || x.qui), date: f.date && f.date < date ? f.date : date, src: f.src || (x.audit ? 'Écart d\'audit interne' : x.p === 'actions' ? 'Plan d\'actions' : x.g === 'dirAudits' ? 'Audits internes' : x.g === 'dirRevue' ? 'Revue de direction' : form ? 'Formations' : 'HACCP'),
      w: f.w || (x.cause ? 'Cause : ' + x.cause : ''), e: f.e, p: f.p, menu: form ? 'rh' : x.p === 'actions' ? 'dir' : x.p, onglet: form ? 'form' : x.p === 'actions' ? 'act' : 'ech', fait: x.fait, attend: f.attend, couvre: f.couvre });
  });
  (d.fiches || []).filter(function (f) { return f.libre; }).forEach(function (f) {
    l.push({ k: f.k, t: f.t, qui: personnes_(f.qui), date: f.date, des: f.des, src: f.src || 'Ajoutée à la main', w: f.w, e: f.e, p: f.p, ou: f.ou, fait: d.faits[f.k] || '', attend: f.attend, couvre: f.couvre, sup: /^ta-/.test(f.k) });
  });
  d.formations.forEach(function (f) {
    if (!f.k || !f.fait || (f.efficace && (!f.n || f.presents !== null))) return;
    l.push({ k: 'suite-' + f.k, t: 'Noter les présents et l\'efficacité : ' + f.txt, qui: personnes_(f.qui), date: '', src: 'Formations', w: 'La formation est faite, il manque sa vérification.', e: ['Noter le nombre de présents', 'Vérifier au poste, quelques semaines après, puis répondre Oui ou Non'], p: 'Feuille de présence signée', menu: 'rh', onglet: 'form', auto: true });
  });

  // Délais de PRO-MAN-02 v09 : alerte 15 jours jusqu'aux actions correctives, puis vérification (date de l'activité Odoo) ;
  // réclamation 30 jours ; ticket urgent (3 étoiles) 72 heures de travail, soit 9 jours ouvrés.
  var ouvres = function (x, n) { var j = x; while (n > 0) { j = plus(j, 1); if (new Date(j).getUTCDay() !== 0) n--; } return j; };
  var o = d.ouvertes || {}, ouverte = function (x, type) {
    var al = type === 'alerte', ver = al && /efficacit/i.test(x.etape), q = personnes_(x.qui).filter(function (p) { return PRENOMS.indexOf(p) >= 0; }), n = -jours(x.le);
    var regle = ver ? 'Le défaut ne doit pas revenir à la prochaine réception de l\'article ; sans réception, 30 jours après les actions.' : al ? 'Délai : 15 jours pour les actions correctives (PRO-MAN-02).' : x.urgent ? 'Ticket urgent, 3 étoiles : 72 heures de travail, environ 9 jours ouvrés (PRO-MAN-02).' : 'Délai : 30 jours au plus (PRO-MAN-02).';
    l.push({ k: type + '-' + x.id, t: (ver ? 'Vérifier l\'efficacité de l\'alerte qualité ' : al ? 'Traiter l\'alerte qualité ' : 'Résoudre la réclamation client n° ') + x.nom + (x.objet ? ' : ' + x.objet : ''), qui: q.length ? q : pilotes_(al ? 'ach' : 'com'),
      date: ver ? x.verif || '' : al ? plus(x.le, 15) : x.urgent ? ouvres(x.le, 9) : plus(x.le, 30), src: (al ? 'Odoo Qualité' : 'Odoo Assistance') + (x.etape ? ' · ' + x.etape : ''),
      w: 'Ouverte depuis ' + n + ' jour' + (n > 1 ? 's' : '') + '. ' + regle,
      e: ver ? ['Contrôler la prochaine réception de l\'article', 'Noter « Efficace » ou « Non efficace »', 'Clôturer l\'alerte'] : al ? ['Noter la cause et la décision', 'Noter les actions correctives, avec le fournisseur s\'il est en cause', 'Passer l\'alerte à « Vérification de l\'efficacité »'] : ['Confirmer la solution avec le client', 'Remplir « Solution apportée »', 'Passer le ticket à « Résolu »'],
      p: ver ? 'Alerte clôturée avec son efficacité' : al ? 'Cause, décision et actions correctives dans l\'alerte' : 'Date de création et date de clôture du ticket', url: o.odoo ? o.odoo + '/odoo/' + (al ? 'quality.alert' : 'helpdesk.ticket') + '/' + x.id : '', auto: true });
  };
  (o.alertes || []).forEach(function (x) { ouverte(x, 'alerte'); });
  (o.tickets || []).forEach(function (x) { ouverte(x, 'ticket'); });
  if (!o.alertes && d.anciennes > 0) l.push({ k: 'anciennes', t: 'Traiter ' + d.anciennes + ' alerte' + (d.anciennes > 1 ? 's' : '') + ' qualité de plus de 15 jours', qui: pilotes_('ach'), date: '', src: 'Odoo Qualité', w: '', e: ['Ouvrir Odoo, Qualité', 'Noter la cause, la décision et les actions correctives'], p: 'Cause, décision et actions correctives dans chaque alerte', auto: true });

  var ouvert = {}; l.forEach(function (x) { if (!x.fait) ouvert[x.k] = 1; });
  // Une ligne qui regroupe d'autres lignes n'apparaît qu'une fois celles-ci faites.
  l = l.filter(function (x) { return x.fait || !(x.attend || []).some(function (k) { return ouvert[k]; }); });
  var couverts = KPI_SANS_TACHE.concat((o.tickets || []).length ? ['comResolues'] : []);
  l.forEach(function (x) { if (!x.fait) couverts = couverts.concat(x.couvre || []); });
  d.kpis.forEach(function (k) {
    if (etatKpi_(k.v, k.cible, k.max) !== 'sous' || couverts.indexOf(k.k) >= 0) return;
    var a = AGIR[k.k] || [[], ''];
    l.push({ k: 'kpi-' + k.k, t: 'Ramener à la cible : ' + k.nom.charAt(0).toLowerCase() + k.nom.slice(1), qui: pilotes_(k.p), date: finMois, src: k.processus + ' · indicateur', w: unite_(k, k.v) + (k.max ? ', maximum ' : ', cible ') + unite_(k, k.cible) + (k.t ? ' (' + k.n + ' sur ' + k.t + ')' : '') + '.', e: a[0], p: a[1], menu: k.p, onglet: 'kpi', auto: true });
  });
  return l.map(function (x) {
    return { k: x.k, t: x.t, qui: x.qui, date: x.date, j: x.date ? jours(x.date) : null, des: x.des && x.des > d.jour ? x.des : '', src: x.src, w: x.w || '', e: x.e || [], p: x.p || '', ou: x.ou || '', menu: x.menu || '', onglet: x.onglet || '', url: x.url || '', fait: x.fait || '', auto: !!x.auto, sup: !!x.sup };
  }).sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
}
