/**
 * EJEM Stock – réception fournisseur (fiche FOR-LOG-02, procédure PRO-LOG-01).
 * ------------------------------------------------------------------
 * Le magasinier CONSTATE et documente : fournisseur, fiche C / NC / N/A, photos des documents (facture, BL),
 * et pour chaque produit : l'article Odoo (choisi dans la liste), la quantité totale en unités et 3 photos
 * (étiquette, produit, palette avec l'étiquette EJEM si au moins une palette). L'appli calcule cartons et palettes
 * avec les infos Odoo et signale ce qui manque. Score pondéré de la fiche.
 * v5.4 (20/12/2026, choix de Fares) : le magasinier choisit, après le fournisseur, la réception Odoo attendue
 * (liste des réceptions en attente du fournisseur + validées des 7 derniers jours). À la fin, le PDF est joint
 * tout seul à cette réception. Une fiche faite sans réception est rattachée la nuit si une seule réception du
 * fournisseur a été validée à ± 2 jours. Plus de bouton « Rattacher » dans l'admin ; plus de contrôle qualité Odoo.
 *
 * Odoo : lecture des fournisseurs et des réceptions. Seule écriture possible : en mode RÉEL, une pièce jointe
 * (le PDF) sur la réception Odoo (stock.picking).
 */

var TYPE_RECEPTION_DEPOT = 1;   // « Dépôt principal Sidi sofiène: Réceptions »
var PHOTO_MAX_OCTETS = 4 * 1024 * 1024;
var FOURNISSEURS_CACHE_S = 6 * 3600;

/**
 * Questions figées de la fiche (une nouvelle version = mise à jour de l'appli).
 * Ligne : [clé, libellé, poids, options] ; options :
 *   fix      : actions qui CORRIGENT sur place (NC corrigée = moitié des points perdus)
 *   nb       : le magasinier indique le nombre de cartons touchés → points perdus au PRORATA des cartons reçus
 *   parProduit : le magasinier indique, pour chaque produit, les cartons inscrits sur le BL du fournisseur
 *   defaut   : réponse proposée d'office (le magasinier peut la changer)
 *   alim     : N/A d'office si aucun produit de la fiche n'est un article alimentaire (Odoo)
 *   si       : la ligne n'apparaît que si la ligne nommée est C ou NC (sinon N/A d'office)
 *   aide     : précision affichée sous la question
 * Actions communes à toutes les lignes : Informer l'acheteur, Autre (préciser). Plusieurs actions possibles.
 * v09 (28/12/2026, choix de Fares) : un bip carton et un bip palette par produit, contrôlés avec Odoo, dans le tableau des produits.
 * v08 (20/12/2026, choix de Fares) : pas de refus de marchandise (l'acheteuse évalue), acheteur toujours informé par le mail,
 * bloc transport ajouté, ancienne ligne « quantité par carton conforme au système » fusionnée avec le PCB.
 */
var FICHE_RECEPTION = {
  code: 'FOR-LOG-02', version: '09', procedure: 'PRO-LOG-01', titre: 'Fiche de réception & contrôle',
  blocs: [
    { titre: 'Bloc 0 : transport', aide: 'Regarde le camion avant le déchargement.', lignes: [
      ['b0_camion', 'Camion propre, sans odeur, sans trace de nuisibles', 2, { defaut: 'C', fix: [] }]] },
    { titre: 'Bloc 1 : contrôle de l’étiquetage', aide: 'Regarde l’étiquette collée sur les cartons.', lignes: [
      ['b1_code', 'Code produit', 3, { fix: [['etiquette', 'Étiquette EJEM collée']] }],
      ['b1_qte', 'Quantité par carton conforme au PCB Odoo', 3, { fix: [['etiquette', 'Étiquette EJEM collée']], nb: 'Cartons hors PCB' }],
      ['b1_fab', 'Nom du fabricant', 2, { fix: [['etiquette', 'Étiquette EJEM collée']] }],
      ['b1_cb', 'N° code à barres', 3, { fix: [] }],
      ['b1_cert', 'N° d’attestation sanitaire identique à Odoo', 2, { fix: [], alim: true }]] },
    { titre: 'Bloc 2 : contrôle du produit', aide: 'Ouvre un carton de chaque produit.', lignes: [
      ['b2_sleeve', 'Présence du sleeve / sac à l’intérieur du carton', 1, { fix: [], aide: 'N/A si le produit n’a pas de sleeve. NC si le sleeve manque ou n’est pas conforme (quantité par sleeve changée…).' }],
      ['b2_cbsleeve', 'Code à barres sur le sleeve', 1, { fix: [], si: 'b2_sleeve' }],
      ['b2_etat', 'État du carton (pas de déchirure, poussière, humidité, saleté, dommage)', 2, { fix: [['carton', 'Carton changé'], ['recond', 'Produit reconditionné']], nb: 'Cartons endommagés' }],
      ['b2_qte', 'La quantité reçue est conforme à la facture / au BL', 3, { fix: [['bl', 'Écart noté sur le BL fournisseur']], parProduit: true }]] },
    { titre: 'Bloc 3 : palettisation', aide: 'Compare avec les arrivages précédents.', lignes: [
      ['b3_palette', 'Nombre de cartons par palette conforme à l’ancien stock', 1, { fix: [['palette', 'Palette refaite']] }]] }
  ],
  // Score : C = poids ; NC = points perdus (tous, la moitié si corrigé sur place, ou au prorata des cartons) ; N/A ne compte pas.
  // Couleurs : vert >= 90 %, orange >= 70 %, rouge en dessous.
  seuils: { vert: 90, orange: 70 },
  actions: [['acheteur', 'Informer l’acheteur'], ['autre', 'Autre (préciser)']],
  // Axe d'amélioration proposé au fournisseur pour chaque NC (encadré du PDF et du mail, à partager avec lui).
  ameliorations: {
    b0_camion: 'Livrer avec un camion propre, sans odeur ni trace de nuisibles (nettoyage du plateau avant chargement).',
    b1_code: 'Coller sur chaque carton une étiquette avec le code produit.',
    b1_qte: 'Respecter la quantité par carton convenue (PCB), sans carton incomplet ni vrac.',
    b1_fab: 'Indiquer le nom du fabricant sur l’étiquette de chaque carton.',
    b1_cb: 'Imprimer un code-barres lisible sur chaque carton.',
    b1_cert: 'Indiquer sur l’étiquette le n° d’attestation sanitaire, identique à celui transmis à EJEM.',
    b2_sleeve: 'Conditionner le produit en sleeves / sacs comme convenu, avec la quantité habituelle par sleeve.',
    b2_cbsleeve: 'Imprimer un code-barres sur chaque sleeve / sac.',
    b2_etat: 'Mieux protéger les cartons pendant le transport (cartons plus solides, film, cornières, palettes stables).',
    b2_qte: 'Livrer exactement la quantité inscrite sur le BL et la facture.',
    b3_palette: 'Garder le même nombre de cartons par palette que les livraisons précédentes.'
  },
  // Libellés des lignes des anciennes versions (fiches déjà faites).
  anciennes: { b3_carton: 'Quantité par carton conforme au système (anciens arrivages)' },
  anciennesActions: { etiquette: 'Étiquette ajoutée', achat: 'Signalé à l’achat' }
};

/* ===================== Téléphone ===================== */

/** Début d'une fiche : la fiche, les fournisseurs (Odoo, mis en cache 6 h) et le mode. */
var REC_JOURS_VALIDEES = 7, REC_NUIT_JOURS = 2, REC_NUIT_RECUL = 30;

/** Réceptions Odoo du dépôt pour ce fournisseur : en attente, puis validées depuis 7 jours (sans les retours clients).
 *  Chaque article porte ses infos Odoo et la quantité commandée (unités), pour être proposé d'office au magasinier. */
function receptionsOdooFournisseur_(fid) {
  fid = parseInt(fid, 10);
  if (!fid) return [];
  var base = [['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['partner_id', 'child_of', [fid]]];
  var champs = { fields: ['name', 'origin', 'state', 'scheduled_date', 'date_done', 'partner_id'], order: 'scheduled_date asc', limit: 30 };
  var lot = odooLot_([['stock.picking', 'search_read', [base.concat([['state', 'in', ['assigned', 'confirmed', 'waiting']]])], champs],
    ['stock.picking', 'search_read', [base.concat([['state', '=', 'done'], ['date_done', '>=', utcOdoo_(new Date(Date.now() - REC_JOURS_VALIDEES * 86400000))]])], champs]]);
  var l = lu_(lot[0]).concat(lu_(lot[1])).filter(function (p) { return !/^retour/i.test(String(p.origin || '')); });
  var arts = {}, infos = {};
  if (l.length) {
    var mvs = odoo_('stock.move', 'search_read', [[['picking_id', 'in', l.map(function (p) { return p.id; })], ['state', '!=', 'cancel']]], { fields: ['picking_id', 'product_id', 'product_qty'] });
    var pids = mvs.map(function (mv) { return m2o_(mv.product_id); }).filter(function (id, i, x) { return id && x.indexOf(id) === i; });
    if (pids.length) odoo_('product.product', 'read', [pids], { fields: CHAMPS_ARTICLE }).forEach(function (p) { infos[p.id] = article_(p); });
    mvs.forEach(function (mv) {
      var pk = m2o_(mv.picking_id), pid = m2o_(mv.product_id), la = arts[pk] = arts[pk] || [];
      var a = la.filter(function (x) { return x.pid === pid; })[0], i = infos[pid] || {};
      if (!a) la.push(a = { pid: pid, ref: i.ref || '', nom: i.nom || String((mv.product_id || [])[1] || ''), pcb: i.pcb || 0, upp: i.upp || 0, alim: !!i.alim, att: i.att || '', qte: 0 });
      a.qte += Number(mv.product_qty || 0);
    });
  }
  return l.map(function (p) {
    return { id: p.id, name: p.name, origine: p.origin || '', etat: p.state, prevue: isoOdoo_(p.scheduled_date), validee: p.date_done ? isoOdoo_(p.date_done) : '',
      articles: arts[p.id] || [] };
  });
}

/** Appli : liste des réceptions Odoo du fournisseur choisi (étape 1 bis). */
function recOdoo_(m, q) { return { receptions: receptionsOdooFournisseur_(q.fournisseur_id) }; }

/** Vérifie qu'une réception Odoo appartient bien au dépôt et au fournisseur de la fiche. */
function receptionDeFiche_(pickingId, fid) {
  var id = parseInt(pickingId, 10);
  if (!id) return null;
  var dom = [['id', '=', id], ['picking_type_id', '=', TYPE_RECEPTION_DEPOT]];
  if (parseInt(fid, 10)) dom.push(['partner_id', 'child_of', [parseInt(fid, 10)]]);
  var p = odoo_('stock.picking', 'search_read', [dom], { fields: ['name'] })[0];
  if (!p) throw new Error('Cette réception Odoo n\'est pas une réception de ce fournisseur au dépôt');
  return { id: p.id, name: p.name };
}

/** Joint le PDF de la fiche à la réception Odoo (RÉEL) ou note seulement le lien (ESSAI). Renvoie les champs du journal. */
function joindreFiche_(r, p, blob) {
  var etat = 'essai : lien noté';
  if (!essai_()) {
    try { joindreOdoo_('stock.picking', p.id, blob.getName() || (r.id + '.pdf'), Utilities.base64Encode(blob.getBytes())); etat = 'joint à la réception'; }
    catch (e) { return { odoo: 'erreur : ' + e.message }; }
  }
  return { reception: p.name, reception_id: p.id, rattache_le: new Date().toISOString(), odoo: etat };
}

/**
 * Chaque nuit (appelé par haccpQuotidien) : une fiche des 30 derniers jours sans réception Odoo est rattachée
 * s'il existe UNE seule réception validée du même fournisseur à ± 2 jours, pas déjà liée à une autre fiche.
 */
function rattacherNuit_() {
  var fiches = lire_('Receptions'), prises = {}, faits = [];
  fiches.forEach(function (r) { if (r.reception_id) prises[String(r.reception_id)] = 1; });
  var limite = Date.now() - REC_NUIT_RECUL * 86400000;
  fiches.filter(function (r) { return !r.reception_id && r.fournisseur_id && r.pdf_id && new Date(r.fin).getTime() >= limite; }).forEach(function (r) {
    try {
      var fin = new Date(r.fin).getTime(), j = REC_NUIT_JOURS * 86400000;
      var l = odoo_('stock.picking', 'search_read', [[['picking_type_id', '=', TYPE_RECEPTION_DEPOT], ['partner_id', 'child_of', [Number(r.fournisseur_id)]], ['state', '=', 'done'],
        ['date_done', '>=', utcOdoo_(new Date(fin - j))], ['date_done', '<', utcOdoo_(new Date(fin + j))]]], { fields: ['name', 'origin'] })
        .filter(function (p) { return !prises[String(p.id)] && !/^retour/i.test(String(p.origin || '')); });
      if (l.length !== 1) return;
      var ch = joindreFiche_(r, l[0], DriveApp.getFileById(r.pdf_id).getBlob());
      if (!ch.reception_id) return;
      ch.odoo += ' (automatique la nuit)';
      majLigne_('Receptions', 'id', r.id, ch); prises[String(l[0].id)] = 1; faits.push(r.id);
    } catch (e) { /* on réessaie la nuit suivante */ }
  });
  return faits;
}

function recDebut_(m) {
  return { fiche: FICHE_RECEPTION, fournisseurs: fournisseurs_(), essai: essai_() };
}

var CHAMPS_ARTICLE = ['default_code', 'name', 'x_studio_pcb', 'x_studio_unites_par_palette', 'x_studio_article_alimentaire', 'description_sale'];
function article_(p) {
  return { id: p.id, ref: p.default_code || '', nom: p.name || '', pcb: Number(p.x_studio_pcb || 0), upp: Number(p.x_studio_unites_par_palette || 0),
    alim: p.x_studio_article_alimentaire === true, att: attestationTexte_(p.description_sale) };
}
/** N° d'attestation sanitaire attendu, lu dans la description de vente (« ATTESTATION SANITAIRE 2024/034 EA/51/2024 »). */
function attestationTexte_(d) {
  return String(d || '').split(/\r?\n/).filter(function (l) { return /attestation/i.test(l); })
    .map(function (l) { return l.trim().replace(/\s+/g, ' '); }).join(' · ').slice(0, 200);
}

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
  if (!ids.length) return r;
  var lot = odooLot_([['product.product', 'read', [ids], { fields: CHAMPS_ARTICLE }], demCodes_(ids)]), lignes = lu_(lot[1]);
  lu_(lot[0]).forEach(function (p) { r[p.id] = article_(p); r[p.id].codes = { carton: [], palette: [] }; });
  var tous = conditionnementsDe_(lignes, lu_(odooLot_([demUnites_(lignes.map(function (x) { return m2o_(x.uom_id); }))])[0]));
  // Un sac ou un sleeve dans le carton ne prouve pas le code du carton : il doit porter au moins le PCB (fardeau, sac d'expédition).
  Object.keys(tous).forEach(function (code) {
    var x = tous[code], a = r[x.p]; if (!a) return;
    if (x.k === 'palette' || x.g === 'palette') a.codes.palette.push(code);
    else if (/^\s*carton/i.test(x.n) || (x.u > 1 && x.u >= a.pcb)) a.codes.carton.push(code);
  });
  return r;
}
/** Appli : codes-barres Odoo des articles de la fiche, pour contrôler le bip sur le téléphone. */
function recCodes_(m, q) {
  var infos = infosArticles_((q.pids || []).slice(0, 40).map(function (p) { return { pid: p }; })), r = {};
  Object.keys(infos).forEach(function (p) { r[p] = infos[p].codes; });
  return { codes: r };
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
  var picking = q.picking_id ? receptionDeFiche_(q.picking_id, v.fournisseur.id) : null;
  var photos = v.photos.map(function (p) {
    var b = DriveApp.getFileById(p.id).getBlob();
    return { type: p.type, produit: p.produit, data: 'data:image/jpeg;base64,' + Utilities.base64Encode(b.getBytes()) };
  });
  var r = { id: recId, fournisseur_id: v.fournisseur.id || '', fournisseur: v.fournisseur.nom, magasinier_id: m.id, nom: m.nom,
    mode: essai_() ? 'essai' : 'reel', debut: q.debut || new Date().toISOString(), fin: new Date().toISOString(),
    signalement: v.signalement, remarque: v.remarque, nc: v.nc, reponses: JSON.stringify(v.reponses),
    produits: v.produits, docs: v.docs, score: v.score.pct === null ? '' : v.score.pct, points: nombreFr_(v.score.points) + '/' + v.score.max, cartons: v.ctx.cartons, version: FICHE_RECEPTION.version,
    detail: JSON.stringify(v.detail), pdf_id: '', reception: picking ? picking.name : '', reception_id: '', controle_id: '', rattache_le: '', odoo: '' };
  var pdf = pdfReception_(r, photos), erreur = '';
  r.pdf_id = dossierReceptions_().createFile(pdf).getId();
  if (picking) { var ch = joindreFiche_(r, picking, pdf); Object.keys(ch).forEach(function (k) { r[k] = ch[k]; }); if (!ch.reception_id) r.reception = ''; }
  try { mailReception_(r, pdf); } catch (e) { erreur = 'mail non envoyé : ' + e.message; }
  ajouter_('Receptions', r);
  // Les photos sont dans le PDF : le dossier temporaire part à la corbeille (récupérable 30 jours).
  try {
    var pp = PropertiesService.getScriptProperties(), dk = 'RECPH_' + recId, did = pp.getProperty(dk);
    if (did) { DriveApp.getFolderById(did).setTrashed(true); pp.deleteProperty(dk); }
  } catch (e) { /* sans gravité */ }
  return { id: recId, score: v.score.pct, points: nombreFr_(v.score.points) + '/' + v.score.max, couleur: couleurScore_(v.score.pct, FICHE_RECEPTION.seuils),
    signale: !!v.signalement, alertes: v.detail.reduce(function (s, d) { return s + d.alertes.length; }, 0), erreur: erreur,
    reception: r.reception_id ? r.reception : '', odoo: r.odoo };
}

function scoreTexte_(r) { return r.score === '' || r.score === undefined || r.score === null ? 'sans score' : String(r.score).replace('.', ',') + ' %'; }
var COULEURS_SCORE = { vert: '#1e8449', orange: '#d68910', rouge: '#c0392b', gris: '#7f8c8d' };

function sujetReception_(r) {
  return (r.mode !== 'reel' ? '[ESSAI] ' : '') + (r.signalement ? 'À SIGNALER – ' : '') + 'Réception fournisseur ' + r.fournisseur +
    ' terminée, faite par ' + r.nom + ' le ' + Utilities.formatDate(new Date(r.fin), TZ, 'dd/MM/yyyy') + ' – score ' + scoreTexte_(r);
}

/** Codes-barres d'un produit dans le PDF et le mail : bipé, pas bipé, ou pas encore créé dans Odoo. */
function codesTexte_(cb) {
  if (!cb) return '–';
  return cb.att.map(function (k) { return cb.ok.indexOf(k) >= 0 ? '<span style="color:#1e8449">' + k + ' : bipé' + (cb.colle.indexOf(k) >= 0 ? ' (étiquette EJEM collée)' : '') + '</span>' : '<span style="color:#c0392b">' + k + ' : pas bipé' + ((cb.sans || {})[k] ? ' (' + esc_(SANS_BIP[cb.sans[k]] || '') + ')' : '') + '</span>'; })
    .concat(cb.manque.map(function (k) { return k + ' : pas de code dans Odoo'; })).join('<br>') || '–';
}

/** Tableau des produits : article, quantité, cartons, palettes, infos à corriger dans Odoo. */
function tableProduits_(detail) {
  return '<table><tr><th>N°</th><th>Article Odoo</th><th>Quantité (unités)</th><th>Cartons / palettes</th><th>Codes-barres bipés</th><th>À corriger dans Odoo</th></tr>' +
    (detail || []).map(function (d) {
      return '<tr><td>' + d.n + '</td><td>' + (d.libre ? '<b style="color:#c0392b">' + esc_(d.ref) + ' (introuvable)</b>' : '<b>' + esc_(d.ref) + '</b> ' + esc_(d.nom)) + '</td>' +
        '<td style="text-align:right">' + String(d.qte).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + '</td><td>' + esc_(texteColisage_(d)) +
        (d.pcb ? '<br><small>PCB ' + d.pcb + (d.upp ? ' · ' + d.upp + ' u/palette' : '') + '</small>' : '') + '</td><td>' + codesTexte_(d.cb) + '</td>' +
        '<td style="color:#c0392b">' + (d.alertes.length ? d.alertes.map(esc_).join('<br>') : '<span style="color:#1e8449">OK</span>') + '</td></tr>';
    }).join('') + '</table>';
}

function mailReception_(r, pdf) {
  var dest = reglage_('destinataires', DESTINATAIRES_DEFAUT);
  if (!dest) return;
  var rep = JSON.parse(r.reponses || '{}'), nc = [], detail = JSON.parse(r.detail || '[]');
  var coul = COULEURS_SCORE[couleurScore_(r.score, FICHE_RECEPTION.seuils)];
  var ctx = { cartons: Number(r.cartons || 0) };
  FICHE_RECEPTION.blocs.forEach(function (b) { b.lignes.forEach(function (l) { var x = rep[l[0]]; if (x && x.v === 'NC') nc.push(texteNC_(l, x, ctx, detail) + ' (−' + nombreFr_(perteLigne_(l, x, ctx)) + ' pt)'); }); });
  MailApp.sendEmail({
    to: dest, subject: sujetReception_(r), name: 'EJEM Réception',
    htmlBody: '<p>Réception du fournisseur <b>' + esc_(r.fournisseur) + '</b> terminée par <b>' + esc_(r.nom) + '</b> le ' + dateFr_(r.fin) + '.</p>' +
      '<p style="font-size:16px">Score de la fiche : <b style="color:' + coul + '">' + scoreTexte_(r) + '</b> (' + esc_(r.points || '') + ' points)</p>' +
      (r.signalement ? '<p style="color:#c0392b"><b>À signaler à l\'achat :</b> ' + esc_(r.remarque) + '</p>' : (r.remarque ? '<p>Remarque : ' + esc_(r.remarque) + '</p>' : '')) +
      '<p><b>Produits reçus</b></p>' + tableProduits_(detail).replace(/<table>/, '<table border="1" cellpadding="4" style="border-collapse:collapse;font-size:13px">') +
      (nc.length ? '<p>Points non conformes (l\'acheteur est informé par ce mail) :</p><ul>' + nc.map(function (x) { return '<li>' + esc_(x) + '</li>'; }).join('') + '</ul>' : '') +
      '<p>' + r.docs + ' photo(s) de documents, ' + r.produits + ' produit(s). Tout est dans le PDF joint (' + docIso_('reception').code + ' v' + docIso_('reception').version + ').</p>' +
      (r.reception_id ? '<p>Fiche jointe à la réception Odoo <b>' + esc_(r.reception) + '</b>' + (r.mode !== 'reel' ? ' (mode essai : lien seulement noté)' : '') + '.</p>' :
        '<p><b>Aucune réception Odoo choisie par le magasinier.</b> L\'appli la rattachera cette nuit si une seule réception de ce fournisseur est validée à ± 2 jours ; sinon, glisser ce PDF dans la réception Odoo.</p>') +
      '<p><b>Achat :</b> vérifier les produits avec les documents et les photos, compléter dans Odoo les infos signalées en rouge ; toute NC à traiter devient une alerte qualité (PRO-MAN-02).</p>' +
      ameliorationsHtml_(rep) + (r.mode !== 'reel' ? '<p>Mode ESSAI.</p>' : '') + alerteCle_(),
    attachments: [pdf]
  });
}

/** Actions faites sur une NC, en texte (« Carton changé + Informer l’acheteur », « Autre – … »). */
function libelleAction_(x) {
  var lib = {};
  FICHE_RECEPTION.blocs.forEach(function (b) { b.lignes.forEach(function (l) { ((l[3] || {}).fix || []).forEach(function (a) { lib[a[0]] = a[1]; }); }); });
  FICHE_RECEPTION.actions.forEach(function (a) { lib[a[0]] = a[1]; });
  Object.keys(FICHE_RECEPTION.anciennesActions).forEach(function (k) { if (!lib[k]) lib[k] = FICHE_RECEPTION.anciennesActions[k]; });
  return actionsNC_(x).map(function (a) { return a === 'autre' ? 'Autre' + (x.texte ? ' – ' + x.texte : '') : lib[a] || a; }).join(' + ') ||
    (x && x.texte ? x.texte : '');
}
/** Détail d'une NC : cartons touchés, cartons BL / reçus par produit, actions. */
function texteNC_(l, x, ctx, detail) {
  var o = l[3] || {}, t = l[1] + ' : ';
  if (o.nb && x.nb) t += x.nb + ' carton(s) sur ' + (ctx.cartons || '?') + ', ';
  if (o.parProduit && x.bl) t += (detail || []).map(function (d) { return (d.ref || ('produit ' + d.n)) + ' : ' + (d.cartons === null ? '?' : d.cartons) + ' carton(s) reçu(s) / ' + (x.bl[d.n] === undefined ? '?' : x.bl[d.n]) + ' sur le BL'; }).join(' ; ') + ', ';
  return t + libelleAction_(x) + (corrigeSurPlace_(l, x) && !o.nb ? ' (corrigé sur place)' : '');
}
/** Encadré « Axes d'amélioration pour le fournisseur » : une ligne par contrôle non conforme. */
function ameliorationsHtml_(rep) {
  var l = [];
  FICHE_RECEPTION.blocs.forEach(function (b) { b.lignes.forEach(function (x) { if ((rep[x[0]] || {}).v === 'NC' && FICHE_RECEPTION.ameliorations[x[0]]) l.push([x[1], FICHE_RECEPTION.ameliorations[x[0]]]); }); });
  if (!l.length) return '';
  return '<div style="border:2px solid #714B67;padding:6px 10px;margin:8px 0;page-break-inside:avoid"><b>Axes d’amélioration pour le fournisseur</b><ul style="margin:2px 0">' +
    l.map(function (x) { return '<li><b>' + esc_(x[0]) + '</b> : ' + esc_(x[1]) + '</li>'; }).join('') + '</ul></div>';
}
function reglesHtml_() {
  var F = FICHE_RECEPTION, poids = [];
  F.blocs.forEach(function (b) { b.lignes.forEach(function (x) { poids.push(esc_(x[1]) + ' (' + x[2] + ')'); }); });
  return '<div style="border:1px solid #999;padding:6px 10px;margin:8px 0;font-size:11px;page-break-inside:avoid"><b>Règles de calcul du score (FOR-LOG-02 v' + F.version + ')</b><ul style="margin:2px 0">' +
    '<li>Chaque critère vaut un nombre de points (entre parenthèses) : ' + poids.join(' ; ') + '.</li>' +
    '<li>Conforme (C) = tous les points. Non conforme (NC) = tous les points perdus ; la moitié seulement si le défaut a été corrigé sur place à la réception.</li>' +
    '<li>État du carton et quantité par carton (PCB) : les points perdus sont au prorata des cartons concernés (ex. 1 carton abîmé sur 40, critère à 2 points : −0,05 point).</li>' +
    '<li>N/A (non applicable) ne compte pas et ne baisse pas le score. Score = points obtenus ÷ points possibles.</li>' +
    '<li>Vert ≥ ' + F.seuils.vert + ' % ; orange de ' + F.seuils.orange + ' à ' + F.seuils.vert + ' % ; rouge sous ' + F.seuils.orange + ' %. Une réception est conforme si son score est d’au moins ' + SEUIL_RECEPTION_CONFORME + ' %.</li></ul></div>';
}
function nombreFr_(n) { return String(Math.round(Number(n || 0) * 100) / 100).replace('.', ','); }

function pdfReception_(r, photos) {
  var F = FICHE_RECEPTION, rep = JSON.parse(r.reponses || '{}'), essai = r.mode !== 'reel', ctx = { cartons: Number(r.cartons || 0) };
  var detail0 = JSON.parse(r.detail || '[]');
  var coche = function (x, v) { return '<td style="text-align:center;width:38px">' + (x && x.v === v ? '<b>X</b>' : '') + '</td>'; };
  var fiche = F.blocs.map(function (b) {
    return '<tr><th colspan="7" style="background:#e9e2e7">' + esc_(b.titre) + '</th></tr>' + b.lignes.map(function (l) {
      var x = rep[l[0]] || {}, w = l[2] || 1, pts = x.v === 'C' ? w + '/' + w : x.v === 'NC' ? '<b style="color:#c0392b">' + nombreFr_(w - perteLigne_(l, x, ctx)) + '/' + w + '</b>' : '–';
      var info = x.v === 'NC' ? texteNC_(l, x, ctx, detail0).slice(l[1].length + 3) : x.auto === 'alim' ? 'aucun article alimentaire' : x.auto === 'si' ? 'pas de sleeve' : '';
      return '<tr><td>' + esc_(l[1]) + '</td><td style="text-align:center">' + w + '</td>' + coche(x, 'NA') + coche(x, 'C') + coche(x, 'NC') +
        '<td style="text-align:center">' + pts + '</td><td>' + esc_(info) + '</td></tr>';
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
    ' points ; C = poids ; NC = tous les points perdus, la moitié si corrigé sur place, au prorata des cartons pour l\'état du carton et le PCB ; N/A non compté ; vert ≥ ' + F.seuils.vert + ' %, orange ≥ ' + F.seuils.orange + ' %, rouge en dessous)</small></p>' +
    '<table><thead><tr><th>Contrôles</th><th>Poids</th><th>N/A</th><th>C</th><th>NC</th><th>Points</th><th>Détail et actions (si NC)</th></tr></thead>' + fiche + '</table>' + attestationsPdf_(detail0) + pourquoiScore_(F, rep, r) +
    (r.signalement ? '<p style="color:#c0392b"><b>À signaler à l\'achat :</b> ' + esc_(r.remarque) + '</p>' : (r.remarque ? '<p><b>Remarque :</b> ' + esc_(r.remarque) + '</p>' : '')) +
    '<h2>Produits reçus</h2>' + tableProduits_(detail) +
    '<table><tr><th>Décision de l\'achat (dans Odoo, contrôle qualité de la réception)</th><th>Visa magasinier</th></tr>' +
    '<tr><td style="height:40px">Réussite / Échec et consignes : voir Odoo</td><td>' + esc_(r.nom) + ' (connecté par code personnel)</td></tr></table>' + ameliorationsHtml_(rep) + reglesHtml_() +
    '<div style="page-break-before:always"></div><h2>Documents (facture, BL fournisseur)</h2>' +
    docs.map(function (p) { return '<div style="page-break-inside:avoid;margin-bottom:8px">' + img(p, '90%').replace('max-height:230px', 'max-height:820px') + '</div>'; }).join('') +
    '<div style="page-break-before:always"></div>' + produits + '</body></html>';
  return Utilities.newBlob(html, 'text/html', 'reception.html').getAs('application/pdf')
    .setName('Reception-' + String(r.fournisseur).replace(/[^\w]+/g, '-').slice(0, 40) + '-' + Utilities.formatDate(new Date(r.fin), TZ, 'yyyy-MM-dd') + (essai ? '-ESSAI' : '') + '.pdf');
}

/** N° d'attestation attendus (Odoo) pour les articles alimentaires de la fiche. */
function attestationsPdf_(detail) {
  var l = (detail || []).filter(function (d) { return d.alim; });
  if (!l.length) return '';
  return '<p style="font-size:9pt"><b>N° d’attestation attendus (Odoo) :</b> ' + l.map(function (d) { return esc_(d.ref) + ' : ' + (d.att ? esc_(d.att) : '<span style="color:#c0392b">aucun n° dans Odoo</span>'); }).join(' · ') + '</p>';
}

/** Encadré « Pourquoi ce score » : calcul pas à pas et points perdus. */
function pourquoiScore_(F, rep, r) {
  var ctx = { cartons: Number(r.cartons || 0) }, detail = JSON.parse(r.detail || '[]'), tot = 0, max = 0, perdus = [], na = [];
  F.blocs.forEach(function (b) { b.lignes.forEach(function (l) {
    var x = rep[l[0]] || {}, p = Number(l[2] || 1);
    if (x.v === 'C') { tot += p; max += p; } else if (x.v === 'NC') { var pe = perteLigne_(l, x, ctx); max += p; tot += p - pe; perdus.push([texteNC_(l, x, ctx, detail), pe]); } else na.push(l[1]);
  }); });
  tot = Math.round(tot * 100) / 100;
  if (!max) return '<div style="border:2px solid #999;padding:6px 10px;margin:8px 0"><b>Pourquoi ce score ?</b> Toutes les lignes sont en N/A : pas de score.</div>';
  var pct = Math.round(tot * 1000 / max) / 10;
  return '<div style="border:2px solid ' + COULEURS_SCORE[couleurScore_(pct, F.seuils)] + ';padding:6px 10px;margin:8px 0;page-break-inside:avoid">' +
    '<b>Pourquoi ce score ?</b><br>Points obtenus ' + nombreFr_(tot) + ' sur ' + max + ' points possibles = ' + nombreFr_(tot) + ' ÷ ' + max + ' = <b>' + String(pct).replace('.', ',') + ' %</b>.' +
    (perdus.length ? '<br>Points perdus (' + nombreFr_(max - tot) + ') :<ul style="margin:2px 0">' + perdus.map(function (x) {
      return '<li>' + esc_(x[0]) + ' : −' + nombreFr_(x[1]) + ' point' + (x[1] > 1 ? 's' : '') + '</li>'; }).join('') + '</ul>'
      : '<br>Aucun point perdu : tout est conforme. ') +
    (na.length ? '<small>Non comptés (N/A, ne baissent pas le score) : ' + na.map(esc_).join(', ') + '.</small>' : '') + '</div>';
}

/* ===================== Admin : journal et téléchargement ===================== */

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
  Object.keys(FICHE_RECEPTION.anciennes).forEach(function (k) { if ((rep[k] || {}).v === 'NC') l.push(FICHE_RECEPTION.anciennes[k]); });
  return l;
}

function adminPdfReception(cle, id) {
  admin_(cle);
  var r = trouver_('Receptions', 'id', id);
  if (!r || !r.pdf_id) throw new Error('Fiche introuvable');
  var b = DriveApp.getFileById(r.pdf_id).getBlob();
  return { nom: b.getName() || (id + '.pdf'), base64: Utilities.base64Encode(b.getBytes()) };
}

var ZIP_MAX_OCTETS = 15 * 1024 * 1024;
/**
 * Téléchargement des fiches choisies dans l'admin (filtres Fournisseur, Année, Mois) : ZIP des PDF par parts
 * d'environ 15 Mo. ids = fiches dans l'ordre de l'écran ; debut = première fiche de cette part.
 * Renvoie { nom, base64, n, suivant } (suivant = index de la part suivante, ou null).
 */
function adminZipReceptions(cle, ids, debut, titre) {
  admin_(cle);
  ids = (ids || []).map(String); debut = Math.max(0, parseInt(debut, 10) || 0);
  if (!ids.length) throw new Error('Aucune fiche à télécharger');
  var par = {}; lire_('Receptions').forEach(function (r) { par[r.id] = r; });
  var blobs = [], taille = 0, i = debut, noms = {};
  for (; i < ids.length; i++) {
    var r = par[ids[i]];
    if (!r || !r.pdf_id) continue;
    var b = DriveApp.getFileById(r.pdf_id).getBlob(), n = b.getBytes().length;
    if (blobs.length && taille + n > ZIP_MAX_OCTETS) break;
    var nom = b.getName() || (r.id + '.pdf');
    if (noms[nom]) nom = nom.replace(/\.pdf$/i, '') + '-' + r.id + '.pdf';
    noms[nom] = 1; b.setName(nom); blobs.push(b); taille += n;
  }
  if (!blobs.length) throw new Error('Aucun PDF trouvé pour ces fiches');
  var part = Math.floor(debut) === 0 && i >= ids.length ? '' : '-part' + (debut + 1) + '-' + i;
  var base = String(titre || 'Receptions').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'Receptions';
  var zip = Utilities.zip(blobs, base + part + '.zip');
  return { nom: base + part + '.zip', base64: Utilities.base64Encode(zip.getBytes()), n: blobs.length, suivant: i < ids.length ? i : null };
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

