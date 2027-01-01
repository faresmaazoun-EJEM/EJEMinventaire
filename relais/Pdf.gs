/**
 * EJEM Inventaire – récap PDF, enregistrement dans Drive et envoi par mail.
 */

var LOGO_URL = 'https://faresmaazoun-ejem.github.io/EJEMinventaire/logo-ejem.jpg';

function logoData_() {
  try {
    var b = UrlFetchApp.fetch(LOGO_URL, { muteHttpExceptions: true });
    if (b.getResponseCode() === 200) return 'data:image/jpeg;base64,' + Utilities.base64Encode(b.getContent());
  } catch (e) { /* pas de logo : le PDF reste lisible */ }
  return '';
}

function dateFr_(iso) { return iso ? Utilities.formatDate(new Date(iso), TZ, 'dd/MM/yyyy HH:mm') : ''; }
function nb_(x) { return x === null || x === undefined || x === '' ? '–' : String(Math.round(Number(x) * 100) / 100).replace('.', ','); }

function tableau_(titre, lignes, cols, couleur) {
  if (!lignes.length) return '';
  return '<h2 style="color:' + couleur + '">' + esc_(titre) + ' (' + lignes.length + ')</h2><table><tr>' +
    cols.map(function (c) { return '<th>' + c[0] + '</th>'; }).join('') + '</tr>' +
    lignes.map(function (l) { return '<tr>' + cols.map(function (c) { return '<td>' + esc_(c[1](l)) + '</td>'; }).join('') + '</tr>'; }).join('') +
    '</table>';
}

var STYLE_PDF_ = 'body{font-family:Arial,sans-serif;font-size:10pt;color:#222}h1{font-size:16pt;color:#714B67;margin:0}' +
  'h2{font-size:12pt;margin:16px 0 4px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:3px 5px;text-align:left}' +
  'th{background:#f2edf1}.k{display:inline-block;margin-right:18px}.essai{color:#c0392b;font-weight:bold;font-size:14pt;border:2px solid #c0392b;padding:4px 8px;display:inline-block}';

/* ===================== Mise en page « document qualité » (ISO) ===================== */
// Codes PROVISOIRES (sauf réception), modifiables dans admin › Réglages ; à aligner sur le projet ISO.
var DOCS_ISO_DEFAUT = {
  reception: { titre: 'Fiche de réception & contrôle', code: 'FOR-LOG-02', version: '09', procedure: 'PRO-LOG-01', date: '28/12/2026' },
  inventaire: { titre: 'Rapport d\'inventaire', code: 'FOR-LOG-10', version: '02', procedure: 'PCS-LOG-01', date: '02/01/2027' },
  pointage: { titre: 'Pointage du bon de livraison', code: 'FOR-LOG-11', version: '01', procedure: 'PRO-LOG-03', date: '15/12/2026' },
  bilan: { titre: 'Bilan journalier du pointage BL', code: 'FOR-LOG-12', version: '02', procedure: 'PRO-LOG-03', date: '24/12/2026' },
  haccp: { titre: 'Journal de bord du dépôt', code: 'FOR-LOG-03', version: '01', procedure: 'PRO-LOG-02', date: '17/12/2026' },
  nettoyage: { titre: 'Fiche de nettoyage du dépôt', code: 'FOR-LOG-16', version: '01', procedure: 'PRO-LOG-02', date: '01/01/2027' },
  mensuel: { titre: 'Situation mensuelle du dépôt', code: 'FOR-LOG-17', version: '01', procedure: 'PCS-LOG-01', date: '27/01/2027' },
  passage: { titre: 'Fiche de passage prestataire', code: 'FOR-LOG-13', version: '01', procedure: 'PRO-LOG-02', date: '17/12/2026' },
  prestataires: { titre: 'Registre des passages prestataires', code: 'FOR-LOG-14', version: '01', procedure: 'PRO-LOG-02', date: '17/12/2026' }
};
var LOGO_PDF_URL = 'https://faresmaazoun-ejem.github.io/EJEMinventaire/logo-ejem-pdf.jpg';

/** Fiche d'identification d'un document (défaut + réglage « docs_iso » de l'admin). */
function docIso_(cle) {
  var d = {}, def = DOCS_ISO_DEFAUT[cle] || {}, perso = {};
  try { perso = JSON.parse(reglage_('docs_iso', '{}') || '{}')[cle] || {}; } catch (e) { perso = {}; }
  Object.keys(def).forEach(function (k) { d[k] = perso[k] ? String(perso[k]) : def[k]; });
  return d;
}

var logoPdfCache_ = null;
/** Petit logo (75 px) pour l'en-tête des pages : le moteur PDF l'affiche à sa taille en pixels. */
function logoPdf_() {
  if (logoPdfCache_ !== null) return logoPdfCache_;
  logoPdfCache_ = '';
  try {
    var b = UrlFetchApp.fetch(LOGO_PDF_URL, { muteHttpExceptions: true });
    if (b.getResponseCode() === 200) logoPdfCache_ = 'data:image/jpeg;base64,' + Utilities.base64Encode(b.getContent());
  } catch (e) { /* sans logo */ }
  return logoPdfCache_;
}

/** Texte entre guillemets pour « content » CSS (\A = retour à la ligne). */
function cssStr_(s) { return '"' + String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\A ') + '"'; }

/**
 * Style complet d'un PDF qualité : en-tête répété sur chaque page (logo, titre, code, version, procédure,
 * date d'application) et pied (émis le, par, pagination « Page X / Y »).
 */
function stylePdf_(cle, emisPar, essai) {
  var d = docIso_(cle), logo = logoPdf_(), bord = 'border-bottom:1.5px solid #714B67;';
  var emis = 'Émis le ' + Utilities.formatDate(new Date(), TZ, 'dd/MM/yyyy à HH:mm') + (emisPar ? ' par ' + emisPar : '') + ' (appli EJEM Stock)' +
    '\nDocument maîtrisé : toute copie imprimée n\'est valable que le jour de son impression.';
  return STYLE_PDF_ + 'thead{display:table-header-group}tr{page-break-inside:avoid}' +
    '@page{size:A4;margin:32mm 12mm 18mm 12mm;' +
    '@top-left{content:' + (logo ? 'url(' + logo + ')' : cssStr_('EJEM')) + ';width:28mm;vertical-align:middle;' + bord + '}' +
    '@top-center{content:' + cssStr_(d.titre + (essai ? ' – ESSAI' : '') + '\nEnregistrement qualité – EJEM') + ';white-space:pre;font-family:Arial,sans-serif;' +
      'font-size:13pt;font-weight:bold;color:' + (essai ? '#c0392b' : '#714B67') + ';vertical-align:middle;' + bord + '}' +
    '@top-right{content:' + cssStr_('Code : ' + d.code + '\nVersion : ' + d.version + '\nProcédure : ' + d.procedure + '\nDate d\'application : ' + d.date) +
      ';white-space:pre;font-family:Arial,sans-serif;font-size:7.5pt;text-align:right;width:48mm;vertical-align:middle;' + bord + '}' +
    '@bottom-left{content:' + cssStr_(emis) + ';white-space:pre;font-family:Arial,sans-serif;font-size:7pt;color:#666;border-top:1px solid #ccc}' +
    '@bottom-right{content:"Page " counter(page) " / " counter(pages);font-family:Arial,sans-serif;font-size:8pt;font-weight:bold;width:25mm;text-align:right;border-top:1px solid #ccc}}';
}

/** Bandeau ESSAI en haut du corps (le titre est déjà dans l'en-tête de page). */
function bandeauEssai_(essai) {
  return essai ? '<p><span class="essai">ESSAI : document de test, rien n\'est enregistré dans Odoo</span></p>' : '';
}

function libelleInv_(inv) {
  var zs = inv.zones ? JSON.parse(inv.zones) : [];
  return 'Inventaire ' + inv.emplacement + ((inv.type || 'total') === 'zone' ? ' – zone' + (zs.length > 1 ? 's ' : ' ') + zs.join(', ') : '');
}

function motUnite_(u) { return u === 'unite' ? 'articles' : u === 'carton' ? 'cartons' : 'palettes'; }

/** Construit le PDF du récap (blob). */
function creerPdf_(inv, r) {
  var essai = inv.mode !== 'reel', ss3 = r.unite === 'unite', U = ss3 || r.unite === 'carton' ? 'Cartons' : 'Palettes', T = ss3 ? 'Articles' : U;
  var colsEcart = [['Réf.', function (l) { return l.ref; }], ['Article', function (l) { return l.nom; }],
    [U + ' Odoo', function (l) { return nb_(l.odooPal); }], [U + ' comptés', function (l) { return nb_(l.comptePal); }],
    ['Unités Odoo', function (l) { return nb_(l.odooU); }], ['Unités comptées', function (l) { return nb_(l.compteU); }]];
  var colsHors = colsEcart.slice(0, 2).concat([[U, function (l) { return nb_(l.comptePal); }],
    ['Unités', function (l) { return nb_(l.compteU); }], ['Rangé dans Odoo à', function (l) { return l.rangeA || 'nulle part'; }]]);
  var odoo = { envoye: 'Quantités comptées des articles scannés envoyées dans Odoo (à appliquer par un administrateur). Les articles non comptés n\'ont pas été touchés.',
    anomalie: 'Quantités comptées envoyées dans Odoo, mais le CONTRÔLE après envoi a trouvé des différences (liste ci-dessous) : ne pas « Appliquer » ces articles avant vérification.',
    erreur: 'ÉCHEC de l\'envoi dans Odoo : ' + (inv.erreur || ''), essai: 'Mode ESSAI : rien envoyé dans Odoo.' }[inv.odoo] || '';
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('inventaire', inv.nom, essai) + '</style></head><body>' + bandeauEssai_(essai) +
    '<h1>' + esc_(libelleInv_(inv)) + '</h1><p>Inventaire n° ' + esc_(inv.id) + '</p>' +
    '<p><span class="k"><b>Magasinier(s) :</b> ' + esc_(inv.nom) + '</span><span class="k"><b>Début :</b> ' + dateFr_(inv.debut) +
    '</span><span class="k"><b>Fin :</b> ' + dateFr_(inv.fin) + '</span><span class="k"><b>Durée :</b> ' + duree_(inv.debut, inv.fin) + '</span></p>' +
    '<p><span class="k"><b>' + T + ' comptés :</b> ' + r.palettes + ' / ' + (r.attendu || '–') + ' attendus</span>' +
    '<span class="k"><b>Articles conformes :</b> ' + r.conformes + '</span><span class="k"><b>Points à voir :</b> ' + r.points + '</span></p>' +
    '<p>' + esc_(odoo) + (inv.odoo === 'envoye' ? ' Contrôle après envoi : Odoo relu, quantités et dates conformes.' : '') + (ss3 ? ' Comptage en unités. La colonne « Cartons » utilise le conditionnement carton d\'Odoo.' : '') + '</p>' +
    (r.controle && r.controle.length ? '<h2 style="color:#c0392b">Anomalies du contrôle Odoo après envoi (' + r.controle.length + ')</h2><ul>' + r.controle.map(function (a) { return '<li>' + esc_(a) + '</li>'; }).join('') + '</ul>' : '') +
    tableau_('Par zone', r.parZone || [], [['Zone', function (l) { return l.zone; }], ['Magasinier', function (l) { return l.nom; }], [T, function (l) { return nb_(l.n); }]], '#714B67') +
    tableau_('Écarts', r.ecarts, colsEcart, '#c0392b') +
    tableau_('Non comptés (rien envoyé dans Odoo, à vérifier)', r.manquants.concat(r.introuvables || []), colsEcart, '#c0392b') +
    tableau_('Scannés ici mais rangés ailleurs dans Odoo', r.hors, colsHors, '#d35400') +
    tableau_('Mouvements Odoo pendant le comptage (à vérifier)', r.mouvements, colsEcart, '#017E84') +
    tableau_('Corrigés à la main par le magasinier (−/+ ou retrait)', r.corriges || [], colsEcart.slice(0, 2).concat([
      [U + ' finaux', function (l) { return nb_(l.comptePal); }], ['Unités finales', function (l) { return nb_(l.compteU); }],
      ['Corrections', function (l) { return nb_(l.corrections); }]]), '#7f6000') +
    tableau_('Notes des magasiniers', r.notes || [], [['Réf.', function (l) { return l.ref; }], ['Article', function (l) { return l.nom; }], ['Zone', function (l) { return l.zone; }], ['Note', function (l) { return l.note; }]], '#714B67') +
    (r.points ? '' : '<h2 style="color:#017E84">Aucun écart : tout est conforme.</h2>') +
    (r.nonComptes90 ? '<p><b>Rappel :</b> ' + r.nonComptes90 + ' article(s) en stock dans ' + esc_(inv.emplacement) + ' n\'ont pas été comptés depuis plus de ' + NON_COMPTE_JOURS + ' jours (liste dans la page admin).</p>' : '') +
    '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'recap.html').getAs('application/pdf')
    .setName(inv.id + (essai ? '-ESSAI' : '') + '.pdf');
}

function enregistrerPdf_(pdf) {
  return DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID')).createFile(pdf).getId();
}

function envoyerMail_(inv, r, pdf) {
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT);
  if (!dest) return;
  var essai = inv.mode !== 'reel';
  MailApp.sendEmail({
    to: dest,
    subject: (essai ? '[ESSAI] ' : '') + libelleInv_(inv) + ' – ' + inv.nom + ' – ' + dateFr_(inv.fin) +
      ' – ' + r.palettes + '/' + (r.attendu || '?') + ' ' + motUnite_(r.unite) + ', ' + r.points + ' point(s) à voir',
    htmlBody: '<p>' + esc_(libelleInv_(inv)) + ' terminé par <b>' + esc_(inv.nom) + '</b> le ' + dateFr_(inv.fin) + '.</p>' +
      '<p>' + titre_(motUnite_(r.unite)) + ' comptés : ' + r.palettes + ' / ' + (r.attendu || '–') + '. Écarts : ' + r.ecarts.length +
      '. Non comptés (rien envoyé) : ' + r.manquants.length + '. Rangés ailleurs : ' + r.hors.length + '.</p>' +
      '<p>' + (essai ? 'Mode ESSAI : rien n\'a été envoyé dans Odoo.' :
        inv.odoo === 'envoye' ? 'Les quantités comptées sont dans Odoo : Inventaire > Opérations > Ajustements > Inventaire physique, à vérifier puis « Appliquer ». Contrôle après envoi : Odoo relu, tout est conforme.' :
        inv.odoo === 'anomalie' ? '<b style="color:#c0392b">ANOMALIE : le contrôle après envoi a trouvé ' + (r.controle || []).length + ' différence(s) avec Odoo</b> (détail dans le mail « ANOMALIE » et le PDF). Ne pas « Appliquer » ces articles avant vérification.' :
        'ATTENTION : l\'envoi dans Odoo a échoué (' + esc_(inv.erreur) + ').') + '</p><p>Le récap détaillé est en pièce jointe.</p>' + alerteCle_(),
    attachments: [pdf], name: 'EJEM Inventaire'
  });
}

/** Mail court à chaque zone finie ; à la dernière zone : inventaire complet, en attente d'envoi (écarts à voir). */
function mailZone_(inv, zone, nom, n, zones, rec) {
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT);
  if (!dest) return;
  var essai = inv.mode !== 'reel', ss3 = enUnites_(emplacement_(inv.emplacement_id)), un = ss3 ? 'articles' : motUnite_(inv.unite);
  var sujet = (essai ? '[ESSAI] ' : '') + inv.emplacement + ' – zone ' + zone + ' terminée par ' + nom + ' – ' + n + ' ' + un +
    (rec ? ' – TOUTES LES ZONES FINIES, ' + rec.ecarts.length + ' écart(s), en attente d\'envoi' : '');
  var html = '<p>Zone <b>' + esc_(zone) + '</b> de <b>' + esc_(inv.emplacement) + '</b> terminée par <b>' + esc_(nom) + '</b> le ' + dateFr_(new Date().toISOString()) + ' : ' + n + ' ' + un + (ss3 ? ' comptés.</p>' : ' scannés.</p>') +
    '<p>Zones : ' + zones.map(function (x) { return esc_(x.zone) + ' ' + (x.statut === 'terminee' ? '✓' : x.statut === 'libre' ? '(pas commencée)' : '(en cours' + (x.nom ? ', ' + esc_(x.nom) : '') + ')'); }).join(' · ') + '</p>' +
    (rec ? '<p><b>Toutes les zones sont finies.</b> ' + rec.palettes + ' / ' + (rec.attendu || '–') + ' ' + un + ' ; ' + rec.ecarts.length + ' écart(s), ' +
      rec.manquants.length + ' non compté(s), ' + rec.hors.length + ' rangé(s) ailleurs. Le magasinier doit maintenant ' +
      (ss3 ? 'faire le second comptage des écarts : un mail suivra à la fin' + (essai ? ' (mode essai : rien ne part dans Odoo).' : '.') : essai ? 'terminer l\'inventaire (mode essai : rien ne part dans Odoo).' : 'valider l\'envoi dans Odoo (ou plus tard) : un mail suivra à l\'envoi.') + '</p>' : '');
  MailApp.sendEmail({ to: dest, subject: sujet, htmlBody: html + alerteCle_(), name: 'EJEM Inventaire' });
}

/** Rappel dans chaque mail quand la clé API Odoo expire dans 7 jours ou moins. */
function alerteCle_() {
  var e = etatCle_();
  if (e.jours === null || e.jours > 7) return '';
  return '<p style="color:#c0392b"><b>Clé API Odoo de l\'appli inventaire : ' + (e.jours > 0 ? 'expire dans ' + e.jours + ' jour(s)' : 'EXPIRÉE') +
    '.</b> Créer une nouvelle clé dans Odoo (compte ' + esc_(e.login) + ') et la coller dans la page admin, onglet Réglages.</p>';
}

/** PDF d'un inventaire terminé, en base64 pour le téléchargement depuis le téléphone ou l'admin. */
function pdfBase64_(inv) {
  var blob;
  if (inv.pdf_id) blob = DriveApp.getFileById(inv.pdf_id).getBlob();
  else {
    if (!inv.fin) throw new Error('Inventaire non terminé');
    var d = suiteDe_('inventaire', inv.id);   // le PDF se prépare encore : le même, tout de suite
    blob = creerPdf_(inv, d ? d.r : calculRecap_(inv));
  }
  return { nom: blob.getName() || (inv.id + '.pdf'), base64: Utilities.base64Encode(blob.getBytes()) };
}
