/**
 * EJEM Stock – réception fournisseur (fiche FOR-LOG-02, procédure PRO-LOG-01).
 * ------------------------------------------------------------------
 * Le magasinier CONSTATE et documente : fournisseur, fiche C / NC / N/A, photos des documents (facture, BL),
 * et pour chaque produit : l'article Odoo (choisi dans la liste), la quantité totale en unités et 3 photos
 * (étiquette, produit, palette avec l'étiquette EJEM si au moins une palette). L'appli calcule cartons et palettes
 * avec les infos Odoo et signale ce qui manque. Score pondéré de la fiche. L'achat décide dans Odoo
 * (contrôle qualité Réussite / Échec) et rattache la fiche à la bonne réception depuis la page admin.
 *
 * Odoo : lecture des fournisseurs et des réceptions. Seule écriture possible : en mode RÉEL et au rattachement
 * fait par l'admin, une pièce jointe (le PDF) sur le contrôle qualité de la réception (ou sur la réception).
 */

var TYPE_RECEPTION_DEPOT = 1;   // « Dépôt principal Sidi sofiène: Réceptions »
var PHOTO_MAX_OCTETS = 4 * 1024 * 1024;
var FOURNISSEURS_CACHE_S = 6 * 3600;

/** Questions figées de la fiche (une nouvelle version = mise à jour de l'appli). */
var FICHE_RECEPTION = {
  code: 'FOR-LOG-02', version: '07', procedure: 'PRO-LOG-01', titre: 'Fiche de réception & contrôle',
  blocs: [
    { titre: 'Bloc 1 : contrôle de l\'étiquetage', aide: 'Regarde l\'étiquette collée sur les cartons.', lignes: [
      ['b1_code', 'Code produit', 3], ['b1_qte', 'Quantité par carton', 3], ['b1_fab', 'Nom du fabricant', 2],
      ['b1_cb', 'N° code à barres', 3], ['b1_cert', 'N° du certificat sanitaire', 2]] },
    { titre: 'Bloc 2 : contrôle du produit', aide: 'Ouvre un carton de chaque produit.', lignes: [
      ['b2_sleeve', 'Présence du sleeve / sac à l\'intérieur du carton', 1], ['b2_cbsleeve', 'Code à barres sur le sleeve', 1],
      ['b2_etat', 'État du carton (pas de déchirure, poussière, humidité, saleté, dommage)', 2],
      ['b2_qte', 'La quantité reçue est conforme à la facture / au BL', 3]] },
    { titre: 'Bloc 3 : colisage et palettisation', aide: 'Compare avec les arrivages précédents.', lignes: [
      ['b3_carton', 'Quantité par carton conforme au système (anciens arrivages)', 3],
      ['b3_palette', 'Nombre de cartons par palette conforme à l\'ancien stock', 1]] }
  ],
  // Score : C = poids de la ligne, NC = 0, N/A ne compte pas. Couleurs : vert >= 90 %, orange >= 75 %, rouge en dessous.
  seuils: { vert: 90, orange: 75 },
  actions: [['carton', 'Carton changé'], ['etiquette', 'Étiquette ajoutée'], ['achat', 'Signalé à l\'achat'], ['autre', 'Autre (préciser)']]
};

/* ===================== Téléphone ===================== */

/** Début d'une fiche : la fiche, les fournisseurs (Odoo, mis en cache 6 h) et le mode. */
function recDebut_(m) {
  return { fiche: FICHE_RECEPTION, fournisseurs: fournisseurs_(), essai: essai_() };
}

var CHAMPS_ARTICLE = ['default_code', 'name', 'x_studio_pcb', 'x_studio_unites_par_palette'];
function article_(p) { return { id: p.id, ref: p.default_code || '', nom: p.name || '', pcb: Number(p.x_studio_pcb || 0), upp: Number(p.x_studio_unites_par_palette || 0) }; }

/** Articles déjà reçus de ce fournisseur au dépôt (2 dernières années), les plus fréquents d'abord. */
function recProduits_(m, q) {
  var fid = parseInt(q.fournisseur_id, 10);
  if (!fid) return { produits: [] };
  var c = CacheService.getScriptCache(), k = 'recprod_' + fid, x = c.get(k);
  if (x) return { produits: JSON.parse(x) };
  var pk = odoo_('stock.picking', 'search_read', [[['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['state', '=', 'done'], ['partner_id', 'child_of', fid],
    ['date_done', '>=', utcOdoo_(new Date(Date.now() - 730 * 86400000))]]], { fields: ['id'], order: 'id desc', limit: 300 }).map(function (p) { return p.id; });
  var freq = {};
  if (pk.length) odoo_('stock.move', 'search_read', [[['picking_id', 'in', pk], ['state', '=', 'done']]], { fields: ['product_id'] })
    .forEach(function (mv) { var id = m2o_(mv.product_id); if (id) freq[id] = (freq[id] || 0) + 1; });
  var ids = Object.keys(freq).map(Number);
  var l = ids.length ? odoo_('product.product', 'read', [ids], { fields: CHAMPS_ARTICLE }).map(article_)
    .sort(function (a, b) { return (freq[b.id] - freq[a.id]) || (a.ref < b.ref ? -1 : 1); }) : [];
  try { c.put(k, JSON.stringify(l), 3600); } catch (e) { /* trop gros : relu la prochaine fois */ }
  return { produits: l };
}

/** Recherche dans tout le catalogue des articles achetés (code ou nom). */
function recChercher_(m, q) {
  var mots = motsRecherche_(q.t);
  if (!mots.length) return { produits: [] };
  // Chaque mot peut être dans le code ou le nom ; on prend tout ce qui contient au moins un mot,
  // puis on classe par nombre de mots trouvés (fautes de frappe, _ au lieu d'espace, × au lieu de x…).
  var dom = [['purchase_ok', '=', true]], ou = [];
  mots.forEach(function (w) { ou.push(['default_code', 'ilike', w], ['name', 'ilike', w]); });
  for (var i = 1; i < ou.length; i++) dom.push('|');
  dom = dom.concat(ou);
  var l = odoo_('product.product', 'search_read', [dom], { fields: CHAMPS_ARTICLE, limit: 400, order: 'default_code asc' });
  var compact = normRecherche_(q.t).replace(/ /g, '');
  var note = function (p) {
    var t = normRecherche_((p.default_code || '') + ' ' + (p.name || '')), c = normRecherche_(p.default_code || '').replace(/ /g, ''), n = 0;
    mots.forEach(function (w) { if (t.indexOf(w) >= 0) n++; });
    if (c && (c === compact || c === mots.join(''))) n += 10;          // code exact (espaces, _ et - ignorés)
    return n;
  };
  l.forEach(function (p) { p._n = note(p); });
  l = l.filter(function (p) { return p._n > 0; }).sort(function (a, b) { return (b._n - a._n) || String(a.default_code).localeCompare(String(b.default_code)); });
  var max = l.length ? l[0]._n : 0, seuil = max >= 10 ? 10 : Math.min(max, Math.max(1, mots.length - 2));
  return { produits: l.filter(function (p) { return p._n >= seuil; }).slice(0, 30).map(article_) };
}
function normRecherche_(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[×*]/g, 'x').replace(/[^a-z0-9]+/g, ' ').trim();
}
var MOTS_VIDES_ = ['en', 'de', 'du', 'la', 'le', 'les', 'des', 'et', 'avec', 'pour', 'par', 'un', 'une'];
function motsRecherche_(t) {
  var v = [];
  normRecherche_(t).split(' ').forEach(function (w) {
    if (!w || MOTS_VIDES_.indexOf(w) >= 0 || (w.length < 2 && !/\d/.test(w)) || v.indexOf(w) >= 0) return;
    v.push(w);
  });
  return v.slice(0, 8);
}

/** Infos Odoo des articles de la fiche, relues au moment de la valider. */
function infosArticles_(produits) {
  var ids = []; Object.keys(produits || {}).forEach(function (n) { var id = parseInt(produits[n].pid, 10); if (id && ids.indexOf(id) < 0) ids.push(id); });
  var r = {};
  if (ids.length) odoo_('product.product', 'read', [ids], { fields: CHAMPS_ARTICLE }).forEach(function (p) { r[p.id] = article_(p); });
  return r;
}

function fournisseurs_() {
  var c = CacheService.getScriptCache(), k = 'fournisseurs_v1', x = c.get(k);
  if (x) return JSON.parse(x);
  var l = odoo_('res.partner', 'search_read', [[['supplier_rank', '>', 0], ['is_company', '=', true]]], { fields: ['name'], order: 'name asc' })
    .map(function (p) { return { id: p.id, nom: p.name }; });
  try { c.put(k, JSON.stringify(l), FOURNISSEURS_CACHE_S); } catch (e) { /* trop gros pour le cache : relu à chaque fois */ }
  return l;
}

function recIdValide_(id) {
  id = String(id || '');
  if (!/^REC-[0-9]{8}-[0-9]{6}-[A-Za-z0-9]{3,8}$/.test(id)) throw new Error('Fiche inconnue');
  return id;
}

/** Dossier Drive des fiches (créé une fois), et sous-dossier des photos d'une fiche en cours. */
function dossierReceptions_() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('REC_FOLDER_ID');
  if (!id) { id = DriveApp.getFolderById(p.getProperty('FOLDER_ID')).createFolder('Réceptions').getId(); p.setProperty('REC_FOLDER_ID', id); }
  return DriveApp.getFolderById(id);
}
function dossierPhotos_(recId) {
  var p = PropertiesService.getScriptProperties(), k = 'RECPH_' + recId, id = p.getProperty(k);
  if (!id) { id = dossierReceptions_().createFolder(recId + ' (photos)').getId(); p.setProperty(k, id); }
  return DriveApp.getFolderById(id);
}

/** Une photo envoyée dès qu'elle est prise (le téléphone garde seulement la miniature). */
function recPhoto_(m, q) {
  var recId = recIdValide_(q.rec_id);
  if (trouver_('Receptions', 'id', recId)) throw new Error('Cette fiche est déjà terminée');
  var data = String(q.data || '').replace(/^data:image\/\w+;base64,/, '');
  if (!data) throw new Error('Photo vide');
  var octets = Utilities.base64Decode(data);
  if (octets.length > PHOTO_MAX_OCTETS) throw new Error('Photo trop lourde');
  var type = ['doc', 'etiquette', 'produit', 'palette'].indexOf(q.type) >= 0 ? q.type : 'doc';
  var f = dossierPhotos_(recId).createFile(Utilities.newBlob(octets, 'image/jpeg', type + '-' + Date.now() + '.jpg'));
  return { id: f.getId() };
}

/**
 * Fin de la fiche : contrôles, PDF unique (fiche + photos), Drive, mail aux deux adresses.
 * q : { rec_id, debut, fournisseur:{id,nom}, reponses:{cle:{v:'C'|'NC'|'NA', action, texte}}, signalement:'ras'|'anomalie',
 *       remarque, photos:[{id, type, produit}] }
 */
function recTerminer_(m, q) {
  var recId = recIdValide_(q.rec_id), deja = trouver_('Receptions', 'id', recId);
  if (deja) return { id: recId, deja: true, score: deja.score === '' ? null : Number(deja.score), couleur: couleurScore_(deja.score, FICHE_RECEPTION.seuils), signale: !!deja.signalement };
  var v = verifierFiche_(FICHE_RECEPTION, q, infosArticles_(q.produits));
  var photos = v.photos.map(function (p) {
    var b = DriveApp.getFileById(p.id).getBlob();
    return { type: p.type, produit: p.produit, data: 'data:image/jpeg;base64,' + Utilities.base64Encode(b.getBytes()) };
  });
  var r = { id: recId, fournisseur_id: v.fournisseur.id || '', fournisseur: v.fournisseur.nom, magasinier_id: m.id, nom: m.nom,
    mode: essai_() ? 'essai' : 'reel', debut: q.debut || new Date().toISOString(), fin: new Date().toISOString(),
    signalement: v.signalement, remarque: v.remarque, nc: v.nc, reponses: JSON.stringify(v.reponses),
    produits: v.produits, docs: v.docs, score: v.score.pct === null ? '' : v.score.pct, points: v.score.points + '/' + v.score.max,
    detail: JSON.stringify(v.detail), pdf_id: '', reception: '', reception_id: '', controle_id: '', rattache_le: '', odoo: '' };
  var pdf = pdfReception_(r, photos), erreur = '';
  r.pdf_id = dossierReceptions_().createFile(pdf).getId();
  try { mailReception_(r, pdf); } catch (e) { erreur = 'mail non envoyé : ' + e.message; }
  ajouter_('Receptions', r);
  // Les photos sont dans le PDF : le dossier temporaire part à la corbeille (récupérable 30 jours).
  try {
    var pp = PropertiesService.getScriptProperties(), dk = 'RECPH_' + recId, did = pp.getProperty(dk);
    if (did) { DriveApp.getFolderById(did).setTrashed(true); pp.deleteProperty(dk); }
  } catch (e) { /* sans gravité */ }
  return { id: recId, score: v.score.pct, points: v.score.points + '/' + v.score.max, couleur: couleurScore_(v.score.pct, FICHE_RECEPTION.seuils),
    signale: !!v.signalement, alertes: v.detail.reduce(function (s, d) { return s + d.alertes.length; }, 0), erreur: erreur };
}

function scoreTexte_(r) { return r.score === '' || r.score === undefined || r.score === null ? 'sans score' : String(r.score).replace('.', ',') + ' %'; }
var COULEURS_SCORE = { vert: '#1e8449', orange: '#d68910', rouge: '#c0392b', gris: '#7f8c8d' };

function sujetReception_(r) {
  return (r.mode !== 'reel' ? '[ESSAI] ' : '') + (r.signalement ? 'À SIGNALER – ' : '') + 'Réception fournisseur ' + r.fournisseur +
    ' terminée, faite par ' + r.nom + ' le ' + Utilities.formatDate(new Date(r.fin), TZ, 'dd/MM/yyyy') + ' – score ' + scoreTexte_(r);
}

/** Tableau des produits : article, quantité, cartons, palettes, infos à corriger dans Odoo. */
function tableProduits_(detail) {
  return '<table><tr><th>N°</th><th>Article Odoo</th><th>Quantité (unités)</th><th>Cartons / palettes</th><th>À corriger dans Odoo</th></tr>' +
    (detail || []).map(function (d) {
      return '<tr><td>' + d.n + '</td><td>' + (d.libre ? '<b style="color:#c0392b">' + esc_(d.ref) + ' (introuvable)</b>' : '<b>' + esc_(d.ref) + '</b> ' + esc_(d.nom)) + '</td>' +
        '<td style="text-align:right">' + String(d.qte).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + '</td><td>' + esc_(texteColisage_(d)) +
        (d.pcb ? '<br><small>PCB ' + d.pcb + (d.upp ? ' · ' + d.upp + ' u/palette' : '') + '</small>' : '') + '</td>' +
        '<td style="color:#c0392b">' + (d.alertes.length ? d.alertes.map(esc_).join('<br>') : '<span style="color:#1e8449">OK</span>') + '</td></tr>';
    }).join('') + '</table>';
}

function mailReception_(r, pdf) {
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT);
  if (!dest) return;
  var rep = JSON.parse(r.reponses || '{}'), nc = [], detail = JSON.parse(r.detail || '[]');
  var coul = COULEURS_SCORE[couleurScore_(r.score, FICHE_RECEPTION.seuils)];
  FICHE_RECEPTION.blocs.forEach(function (b) { b.lignes.forEach(function (l) { var x = rep[l[0]]; if (x && x.v === 'NC') nc.push(l[1] + ' : ' + libelleAction_(x)); }); });
  MailApp.sendEmail({
    to: dest, subject: sujetReception_(r), name: 'EJEM Réception',
    htmlBody: '<p>Réception du fournisseur <b>' + esc_(r.fournisseur) + '</b> terminée par <b>' + esc_(r.nom) + '</b> le ' + dateFr_(r.fin) + '.</p>' +
      '<p style="font-size:16px">Score de la fiche : <b style="color:' + coul + '">' + scoreTexte_(r) + '</b> (' + esc_(r.points || '') + ' points)</p>' +
      (r.signalement ? '<p style="color:#c0392b"><b>À signaler à l\'achat :</b> ' + esc_(r.remarque) + '</p>' : (r.remarque ? '<p>Remarque : ' + esc_(r.remarque) + '</p>' : '')) +
      '<p><b>Produits reçus</b></p>' + tableProduits_(detail).replace(/<table>/, '<table border="1" cellpadding="4" style="border-collapse:collapse;font-size:13px">') +
      (nc.length ? '<p>Points non conformes :</p><ul>' + nc.map(function (x) { return '<li>' + esc_(x) + '</li>'; }).join('') + '</ul>' : '') +
      '<p>' + r.docs + ' photo(s) de documents, ' + r.produits + ' produit(s). Tout est dans le PDF joint (' + docIso_('reception').code + ' v' + docIso_('reception').version + ').</p>' +
      '<p><b>Achat :</b> vérifier les produits avec les documents et les photos, compléter dans Odoo les infos signalées en rouge, décider dans Odoo (contrôle qualité de la réception : Réussite ou Échec, consignes dans la note), puis rattacher cette fiche à la réception dans la page admin.</p>' +
      (r.mode !== 'reel' ? '<p>Mode ESSAI.</p>' : '') + alerteCle_(),
    attachments: [pdf]
  });
}

function libelleAction_(x) {
  var a = FICHE_RECEPTION.actions.filter(function (y) { return y[0] === x.action; })[0];
  return (a ? (x.action === 'autre' ? 'Autre' : a[1]) : '') + (x.texte ? (a ? ' – ' : '') + x.texte : '');
}

function pdfReception_(r, photos) {
  var F = FICHE_RECEPTION, rep = JSON.parse(r.reponses || '{}'), essai = r.mode !== 'reel';
  var coche = function (x, v) { return '<td style="text-align:center;width:38px">' + (x && x.v === v ? '<b>X</b>' : '') + '</td>'; };
  var fiche = F.blocs.map(function (b) {
    return '<tr><th colspan="7" style="background:#e9e2e7">' + esc_(b.titre) + '</th></tr>' + b.lignes.map(function (l) {
      var x = rep[l[0]] || {}, pts = x.v === 'C' ? (l[2] || 1) + '/' + (l[2] || 1) : x.v === 'NC' ? '<b style="color:#c0392b">0/' + (l[2] || 1) + '</b>' : '–';
      return '<tr><td>' + esc_(l[1]) + '</td><td style="text-align:center">' + (l[2] || 1) + '</td>' + coche(x, 'NA') + coche(x, 'C') + coche(x, 'NC') +
        '<td style="text-align:center">' + pts + '</td><td>' + esc_(x.v === 'NC' ? libelleAction_(x) : '') + '</td></tr>';
    }).join('');
  }).join('');
  var img = function (p, larg) { return '<img src="' + p.data + '" style="width:' + larg + ';max-height:230px;object-fit:contain;border:1px solid #ccc">'; };
  var docs = photos.filter(function (p) { return p.type === 'doc'; });
  var nums = {}; photos.forEach(function (p) { if (p.type !== 'doc') nums[p.produit] = true; });
  var detail = JSON.parse(r.detail || '[]'), parN = {}; detail.forEach(function (d) { parN[d.n] = d; });
  var coul = COULEURS_SCORE[couleurScore_(r.score, F.seuils)];
  var produits = Object.keys(nums).map(Number).sort(function (a, b) { return a - b; }).map(function (n) {
    var l = photos.filter(function (p) { return p.type !== 'doc' && p.produit === n; });
    var cell = function (t, lib) { var p = l.filter(function (x) { return x.type === t; })[0]; return '<td style="width:33%;vertical-align:top;border:none">' + lib + '<br>' + (p ? img(p, '100%') : '<i>pas de photo (moins d\'une palette)</i>') + '</td>'; };
    var d = parN[n];
    return '<div style="page-break-inside:avoid"><h2>Produit ' + n + (d ? ' : ' + esc_(d.ref) + ' ' + esc_(d.nom || '') : '') + '</h2>' +
      (d ? '<p>' + String(d.qte) + ' unités · ' + esc_(texteColisage_(d)) + (d.alertes.length ? '<br><span style="color:#c0392b">' + d.alertes.map(esc_).join(' · ') + '</span>' : '') + '</p>' : '') + '<table style="border:none"><tr>' +
      cell('etiquette', 'Étiquette') + cell('produit', 'Produit') + cell('palette', 'Palette (étiquette EJEM)') + '</tr></table></div>';
  }).join('');
  var html = '<html><head><meta charset="utf-8"><style>' + stylePdf_('reception', r.nom, essai) + '</style></head><body>' + bandeauEssai_(essai) +
    '<p><span class="k"><b>Fournisseur :</b> ' + esc_(r.fournisseur) + '</span><span class="k"><b>Magasinier :</b> ' + esc_(r.nom) + '</span>' +
    '<span class="k"><b>Date :</b> ' + dateFr_(r.fin) + '</span><span class="k"><b>Fiche :</b> ' + esc_(r.id) + '</span></p>' +
    '<p style="font-size:15pt;margin:6px 0"><b>Score : <span style="color:' + coul + '">' + scoreTexte_(r) + '</span></b> <small>(' + esc_(r.points || '') +
    ' points ; C = poids, NC = 0, N/A non compté ; vert ≥ ' + F.seuils.vert + ' %, orange ≥ ' + F.seuils.orange + ' %, rouge en dessous)</small></p>' +
    '<table><thead><tr><th>Contrôles</th><th>Poids</th><th>N/A</th><th>C</th><th>NC</th><th>Points</th><th>Action faite (si NC)</th></tr></thead>' + fiche + '</table>' + pourquoiScore_(F, rep, r) +
    (r.signalement ? '<p style="color:#c0392b"><b>À signaler à l\'achat :</b> ' + esc_(r.remarque) + '</p>' : (r.remarque ? '<p><b>Remarque :</b> ' + esc_(r.remarque) + '</p>' : '')) +
    '<h2>Produits reçus</h2>' + tableProduits_(detail) +
    '<table><tr><th>Décision de l\'achat (dans Odoo, contrôle qualité de la réception)</th><th>Visa magasinier</th></tr>' +
    '<tr><td style="height:40px">Réussite / Échec et consignes : voir Odoo</td><td>' + esc_(r.nom) + ' (connecté par code personnel)</td></tr></table>' +
    '<div style="page-break-before:always"></div><h2>Documents (facture, BL fournisseur)</h2>' +
    docs.map(function (p) { return '<div style="page-break-inside:avoid;margin-bottom:8px">' + img(p, '90%').replace('max-height:230px', 'max-height:820px') + '</div>'; }).join('') +
    '<div style="page-break-before:always"></div>' + produits + '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'reception.html').getAs('application/pdf')
    .setName('Reception-' + String(r.fournisseur).replace(/[^\w]+/g, '-').slice(0, 40) + '-' + Utilities.formatDate(new Date(r.fin), TZ, 'yyyy-MM-dd') + (essai ? '-ESSAI' : '') + '.pdf');
}

/** Encadré « Pourquoi ce score » : calcul pas à pas et points perdus. */
function pourquoiScore_(F, rep, r) {
  var tot = 0, max = 0, perdus = [], na = [];
  F.blocs.forEach(function (b) { b.lignes.forEach(function (l) {
    var x = rep[l[0]] || {}, p = l[2] || 1;
    if (x.v === 'C') { tot += p; max += p; } else if (x.v === 'NC') { max += p; perdus.push([l[1], p, libelleAction_(x)]); } else na.push(l[1]);
  }); });
  if (!max) return '<div style="border:2px solid #999;padding:6px 10px;margin:8px 0"><b>Pourquoi ce score ?</b> Toutes les lignes sont en N/A : pas de score.</div>';
  var pct = Math.round(tot * 1000 / max) / 10;
  return '<div style="border:2px solid ' + COULEURS_SCORE[couleurScore_(pct, F.seuils)] + ';padding:6px 10px;margin:8px 0;page-break-inside:avoid">' +
    '<b>Pourquoi ce score ?</b><br>Points obtenus ' + tot + ' sur ' + max + ' points possibles = ' + tot + ' ÷ ' + max + ' = <b>' + String(pct).replace('.', ',') + ' %</b>.' +
    (perdus.length ? '<br>Points perdus (' + (max - tot) + ') :<ul style="margin:2px 0">' + perdus.map(function (x) {
      return '<li>' + esc_(x[0]) + ' : non conforme, −' + x[1] + ' point' + (x[1] > 1 ? 's' : '') + (x[2] ? ' (action : ' + esc_(x[2]) + ')' : '') + '</li>'; }).join('') + '</ul>'
      : '<br>Aucun point perdu : tout est conforme. ') +
    (na.length ? '<small>Non comptés (N/A, ne baissent pas le score) : ' + na.map(esc_).join(', ') + '.</small>' : '') + '</div>';
}

/* ===================== Admin : journal et rattachement ===================== */

function receptionsListe_() {
  return lire_('Receptions').map(function (r) {
    return { id: r.id, fournisseur: r.fournisseur, fournisseur_id: r.fournisseur_id, nom: r.nom, fin: r.fin, mode: r.mode, signalement: r.signalement,
      nc: Number(r.nc || 0), produits: Number(r.produits || 0), docs: Number(r.docs || 0), remarque: r.remarque,
      score: r.score === '' || r.score === undefined ? null : Number(r.score), points: r.points || '', couleur: couleurScore_(r.score, FICHE_RECEPTION.seuils),
      alertes: (function () { try { return JSON.parse(r.detail || '[]').reduce(function (s, d) { return s + d.alertes.length; }, 0); } catch (e) { return 0; } })(),
      reception: r.reception, rattache_le: r.rattache_le, odoo: r.odoo, ncs: lignesNC_(r.reponses) };
  }).reverse();
}
/** Libellés des contrôles non conformes d'une fiche (pour les points faibles par fournisseur). */
function lignesNC_(reponses) {
  var rep = {}, l = [];
  try { rep = JSON.parse(reponses || '{}'); } catch (e) { return l; }
  FICHE_RECEPTION.blocs.forEach(function (b) { b.lignes.forEach(function (x) { if ((rep[x[0]] || {}).v === 'NC') l.push(x[1]); }); });
  return l;
}

function adminPdfReception(cle, id) {
  admin_(cle);
  var r = trouver_('Receptions', 'id', id);
  if (!r || !r.pdf_id) throw new Error('Fiche introuvable');
  var b = DriveApp.getFileById(r.pdf_id).getBlob();
  return { nom: b.getName() || (id + '.pdf'), base64: Utilities.base64Encode(b.getBytes()) };
}

/**
 * Efface complètement une fiche (erreur du magasinier, à refaire) : ligne du journal supprimée (donc hors scores et KPI),
 * PDF et éventuel dossier photos mis à la corbeille Drive. Un PDF déjà joint dans Odoo (mode réel) y reste.
 */
function adminSupprimerReception(cle, id) {
  admin_(cle);
  var r = trouver_('Receptions', 'id', id);
  if (!r) throw new Error('Fiche introuvable');
  try { if (r.pdf_id) DriveApp.getFileById(r.pdf_id).setTrashed(true); } catch (e) { /* déjà supprimé à la main */ }
  try {
    var pp = PropertiesService.getScriptProperties(), dk = 'RECPH_' + id, did = pp.getProperty(dk);
    if (did) { DriveApp.getFolderById(did).setTrashed(true); pp.deleteProperty(dk); }
  } catch (e) { /* sans gravité */ }
  supprimerLigne_('Receptions', 'id', id);
  return adminDonnees(cle);
}

/** Réceptions Odoo du dépôt pour ce fournisseur (120 derniers jours), pour choisir où rattacher la fiche. */
function adminReceptionsOdoo(cle, id) {
  admin_(cle);
  var r = trouver_('Receptions', 'id', id);
  if (!r) throw new Error('Fiche introuvable');
  var dom = [['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['state', '!=', 'cancel'], ['create_date', '>=', utcOdoo_(new Date(Date.now() - 120 * 86400000))]];
  if (r.fournisseur_id) dom.push(['partner_id', 'child_of', Number(r.fournisseur_id)]);
  return odoo_('stock.picking', 'search_read', [dom], { fields: ['name', 'partner_id', 'origin', 'state', 'scheduled_date', 'date_done'], order: 'id desc', limit: 60 })
    .map(function (p) { return { id: p.id, name: p.name, fournisseur: Array.isArray(p.partner_id) ? p.partner_id[1] : '', origine: p.origin || '', etat: p.state, date: isoOdoo_(p.date_done || p.scheduled_date) }; });
}

/**
 * Rattache une fiche à une réception Odoo. ESSAI : le lien est seulement noté ici. RÉEL : le PDF est joint
 * au contrôle qualité de la réception (à défaut, à la réception elle-même).
 */
function adminRattacher(cle, id, pickingId) {
  admin_(cle);
  var r = trouver_('Receptions', 'id', id);
  if (!r) throw new Error('Fiche introuvable');
  var p = odoo_('stock.picking', 'search_read', [[['id', '=', parseInt(pickingId, 10)], ['picking_type_id', '=', TYPE_RECEPTION_DEPOT]]], { fields: ['name'] })[0];
  if (!p) throw new Error('Réception Odoo introuvable');
  var qc = null;
  try { qc = odoo_('quality.check', 'search_read', [[['picking_id', '=', p.id]]], { fields: ['name'], order: 'id desc', limit: 1 })[0] || null; } catch (e) { qc = null; }
  var etat = 'essai';
  if (!essai_()) {
    try {
      var b = DriveApp.getFileById(r.pdf_id).getBlob();
      joindreOdoo_(qc ? 'quality.check' : 'stock.picking', qc ? qc.id : p.id, b.getName() || (id + '.pdf'), Utilities.base64Encode(b.getBytes()));
      etat = qc ? 'joint au contrôle ' + qc.name : 'joint à la réception';
    } catch (e) { etat = 'erreur : ' + e.message; }
  }
  majLigne_('Receptions', 'id', id, { reception: p.name, reception_id: p.id, controle_id: qc ? qc.id : '', rattache_le: new Date().toISOString(), odoo: etat });
  return adminDonnees(cle);
}
