/**
 * EJEM Stock – arrivées et départs de l'équipe (v6.0). Lecture seule dans Odoo (fiches employé).
 * Départ : une fiche employé archivée dans Odoo coupe l'accès toute seule (chaque matin, et à chaque « Comparer avec Odoo »).
 * Arrivée : une personne présente dans Odoo et absente de l'appli est proposée ; l'administrateur choisit l'équipe et clique « Ajouter ».
 * Code : le numéro d'identification de la fiche Odoo. Corrigé dans Odoo, il est repris ici ; un code personnalisé n'est jamais remplacé.
 */

/** Équipe proposée selon le département Odoo : Logistique & Magasinage, Marketing & Design, VENTE. */
var PERSONNEL_EQUIPES = { 5: 'depot', 7: 'lac', 8: 'lac' };
var PERSONNEL_CAS = { 12: 'depot' };   // employé Odoo dont l'équipe n'est pas celle de son département (choix de Fares, 22/12/2026)

/** Toutes les fiches employé, archivées comprises. rh = false : le compte ne voit pas les numéros d'identification. */
function personnelOdoo_() {
  var dom = [[['active', 'in', [true, false]]]], ch = ['name', 'active', 'department_id', 'user_id'], l, rh = true;
  try { l = odoo_('hr.employee', 'search_read', dom, { fields: ch.concat(['identification_id']) }); }
  catch (e) { rh = false; l = odoo_('hr.employee.public', 'search_read', dom, { fields: ch }); }
  return l.map(function (e) {
    var d = m2o_(e.department_id);
    return { id: e.id, nom: titre_(e.name), actif: e.active !== false, dep: Array.isArray(e.department_id) ? e.department_id[1] : '', equipe: PERSONNEL_CAS[e.id] || PERSONNEL_EQUIPES[d] || '',
      code: String(e.identification_id || '').replace(/\D/g, ''), user: m2o_(e.user_id) || '', rh: rh };
  });
}
function codeOdoo_(e) { var sel = Utilities.getUuid(); return e.code ? { sel: sel, pin_hash: hash_(sel, e.code), pin_source: 'CIN' } : null; }

/** Compare l'appli avec Odoo : coupe les départs, reprend les codes corrigés, renvoie les personnes à ajouter. */
function comparerPersonnel_() {
  var emp = personnelOdoo_(), par = {}, r = { partis: [], codes: [], ajouter: [] };
  emp.forEach(function (e) { par[e.id] = e; });
  // Fiche créée à la main : reliée à l'employé Odoo de même nom, pour suivre son départ et montrer sa photo.
  lire_('Magasiniers').forEach(function (m) {
    if (m.employe_id) return;
    var l = emp.filter(function (e) { return norm_(e.nom) === norm_(m.nom); });
    if (l.length === 1) majLigne_('Magasiniers', 'id', m.id, { employe_id: l[0].id });
  });
  var la = {};
  lire_('Magasiniers').forEach(function (m) {
    var e = par[m.employe_id]; if (!e) return;
    if (m.actif !== 'non') la[e.id] = true;
    if (!e.actif) {
      if (m.actif === 'non') return;
      majLigne_('Magasiniers', 'id', m.id, { actif: 'non', parti: new Date().toISOString() });
      deconnecter_(m.id); r.partis.push(m.nom); return;
    }
    if (m.actif === 'non') { if (!m.parti) la[e.id] = true; return; }   // coupé à la main : on ne le repropose pas
    if (e.code && (!m.pin_hash || (m.pin_source === 'CIN' && hash_(m.sel, e.code) !== m.pin_hash)) && !codePris_(m, e.code)) {
      majLigne_('Magasiniers', 'id', m.id, codeOdoo_(e)); r.codes.push(m.nom);
    }
  });
  r.ajouter = emp.filter(function (e) { return e.actif && !la[e.id]; }).map(function (e) { return { id: e.id, nom: e.nom, dep: e.dep, equipe: e.equipe, code: e.rh ? !!e.code : null }; })
    .sort(function (a, b) { return (b.equipe ? 1 : 0) - (a.equipe ? 1 : 0) || a.nom.localeCompare(b.nom); });
  setReglage_('personnel_le', new Date().toISOString());
  return r;
}
/** Le même code sur les deux accès d'une personne ne permettrait plus de choisir entre le dépôt et le Lac. */
function codePris_(moi, code) {
  return lire_('Magasiniers').some(function (m) { return m.id !== moi.id && m.actif !== 'non' && m.pin_hash && memePersonne_(m, moi) && hash_(m.sel, code) === m.pin_hash; });
}

/** Ajoute une personne lue dans Odoo ; quelqu'un qui revient retrouve sa fiche, avec le numéro actuel d'Odoo. */
function ajouterPersonnel_(id, site) {
  var e = personnelOdoo_().filter(function (x) { return x.id === Number(id); })[0], l = lire_('Magasiniers'), lac = site === 'lac';
  if (!e || !e.actif) throw new Error('Cette personne n\'est plus active dans Odoo');
  if (site !== 'lac' && site !== 'depot') throw new Error('Choisis l\'équipe');
  var c = codeOdoo_(e) || { pin_hash: '', pin_source: 'aucun' };
  var m = l.filter(function (x) { return String(x.employe_id) === String(e.id) && siteDe_(x) === site; })[0];
  if (m) {
    if (m.actif !== 'non') return;
    c.actif = 'oui'; c.parti = '';
    majLigne_('Magasiniers', 'id', m.id, c); return;
  }
  ajouter_('Magasiniers', { id: (l.some(function (x) { return x.id === 'M' + e.id; }) ? (lac ? 'L' : 'D') : 'M') + e.id, employe_id: e.id, nom: e.nom, email: lac ? '' : EMAIL_DEFAUT,
    sel: c.sel || Utilities.getUuid(), pin_hash: c.pin_hash, pin_source: c.pin_source, actif: 'oui', site: lac ? 'lac' : '', odoo_user: e.user });
}

/** Remet le numéro d'Odoo à la place d'un code personnalisé, et déconnecte ses téléphones. */
function reprendreCode_(m) {
  var e = personnelOdoo_().filter(function (x) { return String(x.id) === String(m.employe_id); })[0];
  if (!e || !e.code) throw new Error('Pas de numéro d\'identification sur sa fiche employé dans Odoo');
  if (codePris_(m, e.code)) throw new Error('Ce code ouvre déjà l\'autre accès de cette personne : choisis un code différent');
  majLigne_('Magasiniers', 'id', m.id, codeOdoo_(e)); deconnecter_(m.id);
}

function clesBlocage_(m) {
  var g = personnes_(lire_('Magasiniers').filter(function (x) { return x.actif !== 'non' || x.id === m.id; })).filter(function (x) { return x.some(function (y) { return y.id === m.id; }); })[0];
  return g.map(function (x) { return x.id; });
}

/** Page admin : comparer | ajouter (id employé, équipe) | code (id fiche) | debloquer (id fiche). */
function adminPersonnel(cle, quoi, id, site) {
  admin_(cle);
  var m = quoi === 'code' || quoi === 'debloquer' ? trouver_('Magasiniers', 'id', id) : null, r = null;
  if ((quoi === 'code' || quoi === 'debloquer') && !m) throw new Error('Personne introuvable');
  if (quoi === 'ajouter') ajouterPersonnel_(id, site);
  if (quoi === 'code') reprendreCode_(m);
  if (quoi === 'debloquer') {
    var p = PropertiesService.getScriptProperties();
    clesBlocage_(m).forEach(function (x) { p.setProperty('BLOQUE_' + x, '0'); p.setProperty('ECHECS_' + x, '0'); });
  }
  if (quoi === 'comparer' || quoi === 'ajouter') r = comparerPersonnel_();
  var d = adminDonnees(cle); d.personnel = r;
  return d;
}
