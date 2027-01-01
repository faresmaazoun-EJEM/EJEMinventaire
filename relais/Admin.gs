/**
 * EJEM Inventaire – page d'administration PC (ouverte depuis le bouton Odoo, lien avec clé secrète).
 * Aucune fonction ici ne touche au stock Odoo.
 */

function admin_(cle) {
  var k = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!k || cle !== k) throw new Error('Lien d\'administration invalide');
}

function adminDonnees(cle) {
  admin_(cle);
  var invs = lire_('Inventaires').map(function (i) {
    var r = resume_(i); r.magasinier_id = i.magasinier_id;
    var d = i.recap ? JSON.parse(i.recap) : null;
    r.nb = d ? { ecarts: (d.nb || {}).ecarts || d.ecarts.length, manquants: (d.nb || {}).manquants || d.manquants.length, hors: (d.nb || {}).hors || d.hors.length, mouvements: (d.nb || {}).mouvements || d.mouvements.length, conformes: d.conformes } : null;
    if (i.statut === 'en_cours') r.zonesEtat = etatZones_(i);
    return r;
  }).reverse();
  var controles = lire_('Controles').map(function (c) {
    return { id: c.id, bl: c.bl, client: c.client, nom: c.nom, fin: c.fin, statut: c.statut, motif: libelleMotif_(c), manuel: Number(c.manuel || 0), mode: c.mode, pdf: true };
  }).reverse().slice(0, 300);
  return {
    inventaires: invs, controles: controles, receptions: receptionsListe_(),
    zones: EMPLACEMENTS.map(function (z) { return { code: z.code, zones: zonesDe_(z), rangement: !!z.rangeParZone }; }),
    magasiniers: lire_('Magasiniers').map(function (m) {
      return { id: m.id, nom: m.nom, email: m.email, pin: m.pin_hash ? (m.pin_source === 'CIN' ? 'CIN (Odoo)' : 'personnalisé') : 'aucun', actif: m.actif !== 'non', role: m.role === 'qualite' ? 'qualite' : '', alertes: m.alertes_qa === 'oui', site: siteDe_(m), odoo: !!m.employe_id, parti: m.actif === 'non' ? m.parti || '' : '',
        bloque: Date.now() < Number(PropertiesService.getScriptProperties().getProperty('BLOQUE_' + m.id) || 0) };
    }),
    personnelLe: reglage_('personnel_le', ''),
    alertes: aqListe_(),
    reglages: { mode: essai_() ? 'essai' : 'reel', destinataires: reglage_('destinataires', DESTINATAIRES_DEFAUT), manuel: manuelAutorise_(),
      aqEmails: reglage_('aq_emails', AQ_EMAIL_DEFAUT),
      bilanDernier: reglage_('bilan_dernier', ''),
      docs: Object.keys(DOCS_ISO_DEFAUT).map(function (c) { var d = docIso_(c); d.cle = c; return d; }) },
    odoo: etatCle_(), compteurInventaire: (function () { try { return compteurInventaire_(); } catch (e) { return null; } })()
  };
}

var CLE_JOURS = 90;

/** État de la clé API Odoo, sans jamais la renvoyer. */
function etatCle_() {
  var p = PropertiesService.getScriptProperties(), d = p.getProperty('ODOO_KEY_DATE');
  var r = { login: p.getProperty('ODOO_LOGIN') || '', presente: !!p.getProperty('ODOO_KEY'), date: d || '', expire: '', jours: null };
  if (d) {
    var exp = new Date(new Date(d).getTime() + CLE_JOURS * 86400000);
    r.expire = exp.toISOString(); r.jours = Math.ceil((exp - new Date()) / 86400000);
  }
  return r;
}

/**
 * Enregistre une nouvelle clé API Odoo (et le login du compte si donné), après l'avoir testée
 * par une connexion et une lecture. La clé n'est jamais renvoyée ni affichée.
 */
function adminCleOdoo(cle, x) {
  admin_(cle);
  var p = PropertiesService.getScriptProperties();
  var key = String(x.key || '').trim(), login = String(x.login || p.getProperty('ODOO_LOGIN') || '').trim();
  if (!key || !login) throw new Error('Login et clé API obligatoires');
  var c = cfgSans_(); c.login = login; c.key = key;
  var uid = rpc_(c, 'common', 'login', [c.db, login, key]);
  if (!uid) throw new Error('Odoo refuse cette clé pour ' + login + ' : rien n\'a été changé');
  rpc_(c, 'object', 'execute_kw', [c.db, uid, key, 'stock.location', 'search_count', [[['id', 'in', [5, 15, 16]]]]]);
  p.setProperty('ODOO_LOGIN', login); p.setProperty('ODOO_KEY', key); p.setProperty('ODOO_KEY_DATE', new Date().toISOString());
  oublierOdoo_();
  var r = adminDonnees(cle);
  if (!lire_('Magasiniers').length) r.importes = importerMagasiniers_(), r.magasiniers = adminDonnees(cle).magasiniers;
  return r;
}

function adminDetail(cle, id) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i) throw new Error('Inventaire introuvable');
  return { inventaire: resume_(i), recap: i.recap ? JSON.parse(i.recap) : null };
}

function adminPdf(cle, id) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i) throw new Error('Inventaire introuvable');
  return pdfBase64_(i);
}

/** Crée ou modifie un magasinier. pin vide = inchangé. Changer le PIN ou l'e-mail déconnecte ses téléphones. */
function adminMagasinier(cle, x) {
  admin_(cle);
  var nom = String(x.nom || '').trim(), email = norm_(x.email), pin = String(x.pin || '').replace(/\D/g, '');
  var lac = x.site === 'lac' || (x.site === undefined && x.id && siteDe_(trouver_('Magasiniers', 'id', x.id) || {}) === 'lac');
  if (!lac && !email && x.id) email = EMAIL_DEFAUT;   // passage du Lac au dépôt : e-mail commun du dépôt
  if (!nom || (!email && !lac)) throw new Error('Nom et e-mail obligatoires');
  if (x.pin && pin.length < 4) throw new Error('Le code PIN doit avoir au moins 4 chiffres');
  var autres = lire_('Magasiniers').filter(function (m) { return m.id !== x.id && m.actif !== 'non' && norm_(m.email) === email; });
  if (pin && email && autres.some(function (m) { return m.pin_hash && hash_(m.sel, pin) === m.pin_hash; }))
    throw new Error('Ce code PIN est déjà utilisé par une autre personne avec le même e-mail');
  var moi = { id: x.id || '', nom: nom, employe_id: x.id ? (trouver_('Magasiniers', 'id', x.id) || {}).employe_id : '' };
  if (pin && lire_('Magasiniers').some(function (m) { return m.id !== x.id && m.actif !== 'non' && m.pin_hash && memePersonne_(m, moi) && hash_(m.sel, pin) === m.pin_hash; }))
    throw new Error('Ce code ouvre déjà l\'autre accès de cette personne : choisis un code différent');
  if (!x.id) {
    if (!pin) throw new Error('Code PIN obligatoire pour un nouveau magasinier');
    var sel = Utilities.getUuid();
    ajouter_('Magasiniers', { id: 'M' + Date.now(), employe_id: '', nom: nom, email: email, sel: sel, pin_hash: hash_(sel, pin), pin_source: 'perso', actif: 'oui', role: x.role === 'qualite' && !lac ? 'qualite' : '', alertes_qa: x.alertes === true && !lac ? 'oui' : '', site: lac ? 'lac' : '' });
    return adminDonnees(cle);
  }
  var m = trouver_('Magasiniers', 'id', x.id);
  if (!m) throw new Error('Magasinier introuvable');
  var ch = { nom: nom, email: email, actif: x.actif === false ? 'non' : 'oui' };
  if (x.site !== undefined) ch.site = lac ? 'lac' : '';
  if (x.role !== undefined || lac) ch.role = x.role === 'qualite' && !lac ? 'qualite' : '';
  if (x.alertes === true || x.alertes === false) ch.alertes_qa = x.alertes && !lac ? 'oui' : '';
  if (pin) { ch.sel = Utilities.getUuid(); ch.pin_hash = hash_(ch.sel, pin); ch.pin_source = 'perso'; }
  majLigne_('Magasiniers', 'id', x.id, ch);
  if (pin || email !== norm_(m.email) || ch.actif === 'non' || (ch.site !== undefined && siteDe_(ch) !== siteDe_(m))) deconnecter_(x.id);
  return adminDonnees(cle);
}

function deconnecter_(mid) {
  var f = feuille_('Sessions'), d = f.getDataRange().getValues(), t = d[0].map(String), ic = t.indexOf('magasinier_id');
  for (var i = 1; i < d.length; i++) if (String(d[i][ic]) === String(mid)) majLigne_('Sessions', 'jeton', d[i][0], { expire: '2000-01-01T00:00:00.000Z' });
}

function adminImporter(cle) {
  admin_(cle);
  var n = importerMagasiniers_();
  var r = adminDonnees(cle); r.importes = n;
  return r;
}

function adminReglages(cle, x) {
  admin_(cle);
  if (x.mode === 'essai' || x.mode === 'reel') setReglage_('mode', x.mode);
  if (x.destinataires !== undefined) setReglage_('destinataires', String(x.destinataires).trim());
  if (x.aqEmails !== undefined) setReglage_('aq_emails', String(x.aqEmails).trim());
  if (x.manuel === true || x.manuel === false) setReglage_('pointage_manuel', x.manuel ? 'oui' : 'non');
  if (x.docs) {
    var docs = {};
    Object.keys(DOCS_ISO_DEFAUT).forEach(function (c) {
      var d = x.docs[c] || {}, o = {};
      ['titre', 'code', 'version', 'procedure', 'date'].forEach(function (k) { var v = String(d[k] || '').trim().slice(0, 80); if (v && v !== DOCS_ISO_DEFAUT[c][k]) o[k] = v; });
      if (Object.keys(o).length) docs[c] = o;
    });
    setReglage_('docs_iso', JSON.stringify(docs));
  }
  if (x.zones) {
    var cfg = {};
    EMPLACEMENTS.forEach(function (z) {
      var l = String(x.zones[z.code] || '').split(',').map(function (s) { return s.trim(); }).filter(function (s, i, t) { return s && t.indexOf(s) === i; });
      if (!l.length) throw new Error(z.code + ' : il faut au moins une zone');
      var enCours = lire_('Inventaires').filter(function (i) { return Number(i.emplacement_id) === z.id && i.statut === 'en_cours' && i.zones; })[0];   // les comptages d'avant les zones (sans « zones ») sont ignorés
      if (enCours && l.join(',') !== zonesDe_(z).join(',')) throw new Error(z.code + ' : comptage en cours, zones modifiables après sa fin');
      cfg[z.code] = l;
    });
    setReglage_('zones', JSON.stringify(cfg));
  }
  return adminDonnees(cle);
}

/** Met en pause tout de suite les zones en cours d'un inventaire : elles peuvent être reprises par un autre magasinier, rien n'est perdu. */
function adminLiberer(cle, id) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i || i.statut !== 'en_cours') throw new Error('Seul un inventaire en cours peut être libéré');
  partsDe_(id).forEach(function (p) {
    if (p.statut === 'terminee' && i.second) majLigne_('Inventaires', 'id', id, { maj: new Date(Date.now() - (PAUSE_MIN + 1) * 60000).toISOString() });   // SS3 : second comptage à reprendre
    if (p.statut !== 'terminee') majLigne_('Parts', 'id', p.id, { maj: new Date(Date.now() - (PAUSE_MIN + 1) * 60000).toISOString() });
  });
  return adminDonnees(cle);
}

/** Rouvre une zone terminée par erreur (le comptage de la zone est gardé). */
function adminRouvrirZone(cle, id, zone) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i || i.statut !== 'en_cours') throw new Error('Seul un inventaire en cours peut être modifié');
  var p = partsDe_(id).filter(function (x) { return x.zone === zone; })[0];
  if (!p) throw new Error('Zone pas commencée');
  if (i.a_recompter) majLigne_('Inventaires', 'id', id, { a_recompter: '', comptes2: '{}', second: '', second_id: '' });   // SS3 : la liste à recompter sera refaite
  majLigne_('Parts', 'id', p.id, { statut: 'en_cours', fin: '', maj: new Date(Date.now() - (PAUSE_MIN + 1) * 60000).toISOString() });
  return adminDonnees(cle);
}

/** Articles en stock non comptés avec l'appli depuis plus de 90 jours, par emplacement (lecture Odoo). */
function adminNonComptes(cle) {
  admin_(cle);
  return EMPLACEMENTS.map(function (z) {
    var ref = referentielOdoo_(z.id, z.unite), l = nonComptes_(z, ref);
    return { code: z.code, total: ref.attendusDetail.length, liste: l };
  });
}

function adminPdfControle(cle, id) {
  admin_(cle);
  var c = trouver_('Controles', 'id', id);
  if (!c) throw new Error('Contrôle introuvable');
  if (!c.pdf_id) {   // BL conforme : le PDF est fait à la demande, rien n'est enregistré
    var l = JSON.parse(c.lignes || '[]'), p = pdfControle_(c, { conforme: c.statut === 'conforme', lignes: l, manuel: Number(c.manuel || 0) });
    return { nom: p.getName(), base64: Utilities.base64Encode(p.getBytes()) };
  }
  var b = DriveApp.getFileById(c.pdf_id).getBlob();
  return { nom: b.getName() || (c.bl + '.pdf'), base64: Utilities.base64Encode(b.getBytes()) };
}

/** Annule un comptage abandonné (rien n'est envoyé dans Odoo). */
function adminAnnuler(cle, id) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i || i.statut !== 'en_cours') throw new Error('Seul un inventaire en cours peut être annulé');
  majLigne_('Inventaires', 'id', id, { statut: 'annule', fin: new Date().toISOString() });
  return adminDonnees(cle);
}

/**
 * Go live (15/12, demande de Fares) : efface les inventaires d'essai (faits ou commencés) pour repartir de zéro.
 * À lancer UNE fois depuis l'éditeur. Chaque onglet est d'abord copié en « Sauvegarde … » (rien n'est perdu),
 * puis vidé (en-têtes gardés). Ne touche ni aux réceptions, ni aux pointages BL, ni aux magasiniers, ni à Odoo.
 */
function remiseAZeroInventaires() {
  var ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
  var jour = Utilities.formatDate(new Date(), TZ, 'dd-MM-yyyy HH.mm'), r = {};
  ['Inventaires', 'Parts', 'DernierComptage', 'ZonesArticles'].forEach(function (nom) {
    var f = feuille_(nom), n = f.getLastRow() - 1;
    if (n > 0) { f.copyTo(ss).setName('Sauvegarde ' + nom + ' ' + jour); f.deleteRows(2, n); }
    r[nom] = Math.max(n, 0);
  });
  Logger.log('Lignes effacées (copie gardée dans les onglets « Sauvegarde … ») : ' + JSON.stringify(r));
  return r;
}
