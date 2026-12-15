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

function enTetePdf_(logo, titre, sous, essai) {
  return '<table style="border:none"><tr><td style="border:none;width:70px">' + (logo ? '<img src="' + logo + '" width="60">' : '') + '</td>' +
    '<td style="border:none"><h1>' + esc_(titre) + '</h1><div>' + esc_(sous) + '</div></td>' +
    (essai ? '<td style="border:none;text-align:right"><span class="essai">ESSAI</span></td>' : '') + '</tr></table>';
}

function libelleInv_(inv) {
  var zs = inv.zones ? JSON.parse(inv.zones) : [];
  return 'Inventaire ' + inv.emplacement + ((inv.type || 'total') === 'zone' ? ' – zone' + (zs.length > 1 ? 's ' : ' ') + zs.join(', ') : '');
}

/** Construit le PDF du récap (blob). */
function creerPdf_(inv, r) {
  var essai = inv.mode !== 'reel', logo = logoData_(), U = r.unite === 'carton' ? 'Cartons' : 'Palettes';
  var colsEcart = [['Réf.', function (l) { return l.ref; }], ['Article', function (l) { return l.nom; }],
    [U + ' Odoo', function (l) { return nb_(l.odooPal); }], [U + ' comptés', function (l) { return nb_(l.comptePal); }],
    ['Unités Odoo', function (l) { return nb_(l.odooU); }], ['Unités comptées', function (l) { return nb_(l.compteU); }]];
  var colsHors = colsEcart.slice(0, 2).concat([[U, function (l) { return nb_(l.comptePal); }],
    ['Unités', function (l) { return nb_(l.compteU); }], ['Rangé dans Odoo à', function (l) { return l.rangeA || 'nulle part'; }]]);
  var odoo = { envoye: 'Quantités comptées des articles scannés envoyées dans Odoo (à appliquer par un administrateur). Les articles non comptés n\'ont pas été touchés.',
    erreur: 'ÉCHEC de l\'envoi dans Odoo : ' + (inv.erreur || ''), essai: 'Mode ESSAI : rien envoyé dans Odoo.' }[inv.odoo] || '';
  var html = '<html><head><meta charset="utf-8"><style>' + STYLE_PDF_ + '</style></head><body>' +
    enTetePdf_(logo, libelleInv_(inv), inv.id, essai) +
    '<p><span class="k"><b>Magasinier(s) :</b> ' + esc_(inv.nom) + '</span><span class="k"><b>Début :</b> ' + dateFr_(inv.debut) +
    '</span><span class="k"><b>Fin :</b> ' + dateFr_(inv.fin) + '</span><span class="k"><b>Durée :</b> ' + duree_(inv.debut, inv.fin) + '</span></p>' +
    '<p><span class="k"><b>' + U + ' comptés :</b> ' + r.palettes + ' / ' + (r.attendu || '–') + ' attendus</span>' +
    '<span class="k"><b>Articles conformes :</b> ' + r.conformes + '</span><span class="k"><b>Points à voir :</b> ' + r.points + '</span></p>' +
    '<p>' + esc_(odoo) + '</p>' +
    tableau_('Par zone', r.parZone || [], [['Zone', function (l) { return l.zone; }], ['Magasinier', function (l) { return l.nom; }], [U, function (l) { return nb_(l.n); }]], '#714B67') +
    tableau_('Écarts', r.ecarts, colsEcart, '#c0392b') +
    tableau_('Non comptés (rien envoyé dans Odoo, à vérifier)', r.manquants, colsEcart, '#c0392b') +
    tableau_('Scannés ici mais rangés ailleurs dans Odoo', r.hors, colsHors, '#d35400') +
    tableau_('Mouvements Odoo pendant le comptage (à vérifier)', r.mouvements, colsEcart, '#017E84') +
    tableau_('Corrigés à la main par le magasinier (−/+ ou retrait)', r.corriges || [], colsEcart.slice(0, 2).concat([
      [U + ' finaux', function (l) { return nb_(l.comptePal); }], ['Unités finales', function (l) { return nb_(l.compteU); }],
      ['Corrections', function (l) { return nb_(l.corrections); }]]), '#7f6000') +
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
      ' – ' + r.palettes + '/' + (r.attendu || '?') + (r.unite === 'carton' ? ' cartons, ' : ' palettes, ') + r.points + ' point(s) à voir',
    htmlBody: '<p>' + esc_(libelleInv_(inv)) + ' terminé par <b>' + esc_(inv.nom) + '</b> le ' + dateFr_(inv.fin) + '.</p>' +
      '<p>' + (r.unite === 'carton' ? 'Cartons' : 'Palettes') + ' comptés : ' + r.palettes + ' / ' + (r.attendu || '–') + '. Écarts : ' + r.ecarts.length +
      '. Non comptés (rien envoyé) : ' + r.manquants.length + '. Rangés ailleurs : ' + r.hors.length + '.</p>' +
      '<p>' + (essai ? 'Mode ESSAI : rien n\'a été envoyé dans Odoo.' :
        inv.odoo === 'envoye' ? 'Les quantités comptées sont dans Odoo : Inventaire > Opérations > Ajustements > Inventaire physique, à vérifier puis « Appliquer ».' :
        'ATTENTION : l\'envoi dans Odoo a échoué (' + esc_(inv.erreur) + ').') + '</p><p>Le récap détaillé est en pièce jointe.</p>' + alerteCle_(),
    attachments: [pdf], name: 'EJEM Inventaire'
  });
}

/** Mail court à chaque zone finie ; à la dernière zone : inventaire complet, en attente d'envoi (écarts à voir). */
function mailZone_(inv, zone, nom, n, zones, rec) {
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT);
  if (!dest) return;
  var essai = inv.mode !== 'reel', un = (inv.unite === 'carton' || (rec && rec.unite === 'carton')) ? 'cartons' : 'palettes';
  var sujet = (essai ? '[ESSAI] ' : '') + inv.emplacement + ' – zone ' + zone + ' terminée par ' + nom + ' – ' + n + ' ' + un +
    (rec ? ' – TOUTES LES ZONES FINIES, ' + rec.ecarts.length + ' écart(s), en attente d\'envoi' : '');
  var html = '<p>Zone <b>' + esc_(zone) + '</b> de <b>' + esc_(inv.emplacement) + '</b> terminée par <b>' + esc_(nom) + '</b> le ' + dateFr_(new Date().toISOString()) + ' : ' + n + ' ' + un + ' scannés.</p>' +
    '<p>Zones : ' + zones.map(function (x) { return esc_(x.zone) + ' ' + (x.statut === 'terminee' ? '✓' : x.statut === 'libre' ? '(pas commencée)' : '(en cours' + (x.nom ? ', ' + esc_(x.nom) : '') + ')'); }).join(' · ') + '</p>' +
    (rec ? '<p><b>Toutes les zones sont finies.</b> ' + rec.palettes + ' / ' + (rec.attendu || '–') + ' ' + un + ' ; ' + rec.ecarts.length + ' écart(s), ' +
      rec.manquants.length + ' non compté(s), ' + rec.hors.length + ' rangé(s) ailleurs. Le magasinier doit maintenant ' +
      (essai ? 'terminer l\'inventaire (mode essai : rien ne part dans Odoo).' : 'valider l\'envoi dans Odoo (ou plus tard) : un mail suivra à l\'envoi.') + '</p>' : '');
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
  else { if (!inv.fin) throw new Error('Inventaire non terminé'); blob = creerPdf_(inv, calculRecap_(inv)); }
  return { nom: blob.getName() || (inv.id + '.pdf'), base64: Utilities.base64Encode(blob.getBytes()) };
}
