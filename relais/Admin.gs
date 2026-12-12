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
    r.nb = d ? { ecarts: d.ecarts.length, manquants: d.manquants.length, hors: d.hors.length, mouvements: d.mouvements.length, conformes: d.conformes } : null;
    return r;
  }).reverse();
  return {
    inventaires: invs,
    magasiniers: lire_('Magasiniers').map(function (m) {
      return { id: m.id, nom: m.nom, email: m.email, pin: m.pin_hash ? (m.pin_source === 'CIN' ? 'CIN (Odoo)' : 'personnalisé') : 'aucun', actif: m.actif !== 'non' };
    }),
    reglages: { mode: essai_() ? 'essai' : 'reel', destinataires: reglage_('destinataires', DESTINATAIRES_DEFAUT) },
    odoo: etatCle_()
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
  ODOO_UID_ = null;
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
  if (!nom || !email) throw new Error('Nom et e-mail obligatoires');
  if (x.pin && pin.length < 4) throw new Error('Le code PIN doit avoir au moins 4 chiffres');
  var autres = lire_('Magasiniers').filter(function (m) { return m.id !== x.id && m.actif !== 'non' && norm_(m.email) === email; });
  if (pin && autres.some(function (m) { return m.pin_hash && hash_(m.sel, pin) === m.pin_hash; }))
    throw new Error('Ce code PIN est déjà utilisé par une autre personne avec le même e-mail');
  if (!x.id) {
    if (!pin) throw new Error('Code PIN obligatoire pour un nouveau magasinier');
    var sel = Utilities.getUuid();
    ajouter_('Magasiniers', { id: 'M' + Date.now(), employe_id: '', nom: nom, email: email, sel: sel, pin_hash: hash_(sel, pin), pin_source: 'perso', actif: 'oui' });
    return adminDonnees(cle);
  }
  var m = trouver_('Magasiniers', 'id', x.id);
  if (!m) throw new Error('Magasinier introuvable');
  var ch = { nom: nom, email: email, actif: x.actif === false ? 'non' : 'oui' };
  if (pin) { ch.sel = Utilities.getUuid(); ch.pin_hash = hash_(ch.sel, pin); ch.pin_source = 'perso'; }
  majLigne_('Magasiniers', 'id', x.id, ch);
  if (pin || email !== norm_(m.email) || ch.actif === 'non') deconnecter_(x.id);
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
  return adminDonnees(cle);
}

/** Met un comptage en pause tout de suite : l'emplacement peut être repris par un autre magasinier, rien n'est perdu. */
function adminLiberer(cle, id) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i || i.statut !== 'en_cours') throw new Error('Seul un inventaire en cours peut être libéré');
  majLigne_('Inventaires', 'id', id, { maj: new Date(Date.now() - (PAUSE_MIN + 1) * 60000).toISOString() });
  return adminDonnees(cle);
}

/** Annule un comptage abandonné (rien n'est envoyé dans Odoo). */
function adminAnnuler(cle, id) {
  admin_(cle);
  var i = trouver_('Inventaires', 'id', id);
  if (!i || i.statut !== 'en_cours') throw new Error('Seul un inventaire en cours peut être annulé');
  majLigne_('Inventaires', 'id', id, { statut: 'annule', fin: new Date().toISOString() });
  return adminDonnees(cle);
}
