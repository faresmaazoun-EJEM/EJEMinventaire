/**
 * EJEM Stock – notifications sur les téléphones de l'équipe du dépôt (OneSignal, gratuit) et page « Notifications ».
 * Propriétés du script : ONESIGNAL_APP_ID et ONESIGNAL_KEY (même appli OneSignal que Carburant), jamais dans le code.
 * Choix de Fares (20/12/2026) :
 *  - message du bureau et nouvelle version : toujours à tous les utilisateurs actifs, gardés 3 mois dans la page Notifications
 *    (même sans notifications activées), pastille de non lus ; « reçu par X sur Y » dans l'admin ;
 *  - nouvelle version : texte préparé dans VERSION_APPLI / VERSION_NOTES à chaque mise en ligne, relu et envoyé par l'admin ;
 *  - rappels automatiques, et seulement ceux-là : HACCP au profil Contrôle qualité (campagne photo 7 jours avant sa limite, le 18,
 *    passage prestataire 7 jours avant l'échéance et le jour du retard) ; zones d'inventaire pas encore comptées le 18 et le 24
 *    à tous les magasiniers (date limite le 27). Les e-mails au bureau continuent.
 */

var VERSION_APPLI = '7.3';
var VERSION_NOTES = 'SS3 : on compte zone par zone, une seule personne par zone. L\'appli montre ce qui reste, demande un deuxième comptage par un collègue et signale les nouveaux produits. Caméra plus grande partout : place tout le code-barres dans le cadre. Lac : la liste du mois n\'est plus par zone.';
var PUSH_MAX = 200, VERSION_MAX = 300, NOTIFS_JOURS = 90;
var PUSH_API = 'https://api.onesignal.com/notifications';
var PUSH_APPLI = 'https://faresmaazoun-ejem.github.io/EJEMinventaire/';
var RAPPEL_INV_JOURS = [18, 24], INVENTAIRE_LIMITE = 27;

function pushCles_() {
  var p = PropertiesService.getScriptProperties();
  return { app: p.getProperty('ONESIGNAL_APP_ID') || '', cle: p.getProperty('ONESIGNAL_KEY') || '' };
}
function pushIdValide_(id) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || '')); }
/** Équipe du dépôt seulement : l'équipe du magasin Lac ne reçoit ni messages ni rappels du dépôt. */
function actifsPush_() { return lire_('Magasiniers').filter(function (m) { return m.actif !== 'non' && siteDe_(m) === 'depot'; }); }

/** Ce que l'accueil du téléphone reçoit : l'appli OneSignal, l'abonnement connu et le nombre de non lus. */
function pushAccueil_(m) {
  var vu = String(m.notifs_vu || '');
  return { app: pushCles_().app, id: String(m.push_id || ''), nonLus: notifsDe_(m).filter(function (n) { return n.le > vu; }).length };
}

/** Notifications d'une personne sur 3 mois (plus récente d'abord) : messages et versions pour tous, rappels pour elle seule. */
function notifsDe_(m) {
  var depuis = new Date(Date.now() - NOTIFS_JOURS * 86400000).toISOString();
  return lire_('Messages').filter(function (x) {
    if (String(x.envoye_le) < depuis) return false;
    if (x.type === 'manuel' || x.type === 'version') return true;
    return (x.type === 'haccp' || x.type === 'inventaire' || x.type === 'qualite') && (' ' + x.destinataires + ' ').indexOf(' ' + m.id + ' ') >= 0;
  }).map(function (x) { return { le: String(x.envoye_le), type: x.type === 'manuel' ? 'bureau' : String(x.type), texte: String(x.texte) }; })
    .sort(function (a, b) { return a.le < b.le ? 1 : -1; });
}

/** Ouverture de la page Notifications : la liste, et l'heure de lecture est notée (la pastille disparaît). */
function notifs_(m) {
  var vu = String(m.notifs_vu || ''), liste = notifsDe_(m);
  majLigne_('Magasiniers', 'id', m.id, { notifs_vu: new Date().toISOString() });
  return { notifs: liste, vu: vu };
}

/** Le téléphone signale son abonnement OneSignal (ou sa fin, id vide). Un téléphone ne sert qu'une personne. */
function push_(m, q) {
  var id = String(q.id || '').trim();
  if (id && !pushIdValide_(id)) throw new Error('Abonnement aux notifications invalide');
  if (String(m.push_id || '') !== id) {
    if (id) lire_('Magasiniers').forEach(function (x) { if (x.id !== m.id && String(x.push_id) === id) majLigne_('Magasiniers', 'id', x.id, { push_id: '', push_le: '' }); });
    majLigne_('Magasiniers', 'id', m.id, { push_id: id, push_le: id ? new Date().toISOString() : '' });
  }
  return { id: id };
}

/** Envoie une notification aux abonnements donnés. Renvoie { id, envoyes, erreur } ; les abonnements refusés par OneSignal passent en ✗. */
function envoyerPush_(abos, titre, texte) {
  var k = pushCles_();
  if (!k.app || !k.cle) return { id: '', envoyes: 0, erreur: 'OneSignal non configuré' };
  var ids = abos.filter(pushIdValide_);
  if (!ids.length) return { id: '', envoyes: 0, erreur: 'Aucun téléphone abonné' };
  var rep = UrlFetchApp.fetch(PUSH_API, {
    method: 'post', contentType: 'application/json; charset=utf-8', muteHttpExceptions: true, headers: { Authorization: 'Key ' + k.cle },
    payload: JSON.stringify({ app_id: k.app, target_channel: 'push', include_subscription_ids: ids,
      headings: { en: titre, fr: titre }, contents: { en: texte, fr: texte }, web_url: PUSH_APPLI + '#notifs', chrome_web_icon: PUSH_APPLI + 'icon-192.png' })
  });
  var code = rep.getResponseCode(), r = {};
  try { r = JSON.parse(rep.getContentText() || '{}'); } catch (e) { r = {}; }
  var err = r.errors, invalides = err && !Array.isArray(err) ? (err.invalid_player_ids || err.invalid_subscription_ids || []) : [];
  if (invalides.length) retirerAbos_(invalides);
  else if (Array.isArray(err) && !r.id && /not subscribed/i.test(err.join(' '))) retirerAbos_(ids);
  if (code >= 300 || !r.id) {
    var t = Array.isArray(err) ? err.join(' ; ') : err ? JSON.stringify(err) : 'réponse ' + code;
    return { id: '', envoyes: 0, erreur: t.slice(0, 200) };
  }
  return { id: r.id, envoyes: ids.length - invalides.length, erreur: '' };
}
function retirerAbos_(ids) {
  lire_('Magasiniers').forEach(function (m) { if (m.push_id && ids.indexOf(String(m.push_id)) >= 0) majLigne_('Magasiniers', 'id', m.id, { push_id: '', push_le: '' }); });
}
function coupe_(t, n) { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; }

/** Garde le message pour les personnes données (page Notifications) et l'envoie sur leurs téléphones abonnés. */
function diffuser_(gens, type, par, titre, texte, version) {
  var abos = gens.filter(function (m) { return m.push_id; }).map(function (m) { return String(m.push_id); });
  var r = { id: '', envoyes: 0, erreur: abos.length ? 'OneSignal non configuré' : 'Aucun téléphone abonné' };
  if (abos.length && pushCles_().cle) {
    try { r = envoyerPush_(abos, titre, texte); } catch (e) { r = { id: '', envoyes: 0, erreur: String(e.message || e).slice(0, 200) }; }
  }
  ajouter_('Messages', { id: Utilities.getUuid(), envoye_le: new Date().toISOString(), par: par, type: type, texte: texte,
    destinataires: gens.map(function (m) { return m.id; }).join(' '), nb: gens.length, envoyes: r.envoyes, recus: '', onesignal_id: r.id, erreur: r.erreur, version: version || '' });
  return r;
}

/* ---------- Rappels automatiques (appelés par haccpQuotidien, tous les jours vers 7 h) ---------- */

/** Rappel automatique : ne bloque jamais le reste du contrôle quotidien. */
function rappelPush_(gens, type, texte) {
  try { if (gens.length) diffuser_(gens, type, 'auto', type === 'haccp' ? 'Rappel HACCP' : 'Rappel inventaire', coupe_(texte, PUSH_MAX)); }
  catch (e) { /* le rappel suivant réessaiera ; l'e-mail au bureau part de toute façon */ }
}
function qualitePush_() { return actifsPush_().filter(function (m) { return m.role === 'qualite'; }); }

/** Le 18 et le 24 du mois : zones d'inventaire pas encore comptées → tous les magasiniers. Rien si tout est compté. */
function rappelInventaire_(now) {
  var jour = jourDuMois_(now), cle = 'push_inv_' + moisDe_(now) + '_' + jour;
  if (RAPPEL_INV_JOURS.indexOf(jour) < 0 || reglage_(cle, '')) return false;
  var c = compteurInventaire_(moisDe_(now)), reste = c.zones.filter(function (z) { return !z.fait; });
  setReglage_(cle, 'fait');
  if (!reste.length) return false;
  var liste = reste.map(function (z) { return z.code + ' ' + z.zone; }).join(', ');
  rappelPush_(actifsPush_(), 'inventaire', (jour >= 24 ? 'Plus que ' + (INVENTAIRE_LIMITE - jour) + ' jours : il ' : 'Il ') + 'reste ' + reste.length +
    (reste.length > 1 ? ' zones' : ' zone') + ' à compter avant le ' + INVENTAIRE_LIMITE + ' : ' + liste + '.');
  return true;
}

/** HACCP au profil Contrôle qualité : campagne photo 7 jours avant sa limite (le 18) ; passages prestataires 7 jours avant et le jour du retard. */
function rappelsHaccp_(now) {
  var qui = qualitePush_(), fait = [];
  if (!qui.length) return fait;
  var mois = moisDe_(now), c = campagne_(mois);
  if (HACCP_LIMITE - jourDuMois_(now) === 7 && c.faites < c.total && !reglage_('push_campagne_' + mois, '')) {
    setReglage_('push_campagne_' + mois, 'fait');
    rappelPush_(qui, 'haccp', 'Dans 7 jours : limite de la campagne photo de ' + c.libelle + ' (' + c.faites + ' photos sur ' + c.total + '). Ouvre « HACCP dépôt ».');
    fait.push('campagne');
  }
  Object.keys(HACCP_PRESTA).forEach(function (t) {
    var e = etatPassages_(t), nom = t === 'nuisibles' ? 'Lutte contre les nuisibles' : 'Contrôle des extincteurs';
    if (!e.echeance) return;
    var etape = e.retard ? 'retard' : e.jours !== null && e.jours <= 7 ? 'j7' : '', cle = 'push_presta_' + t + '_' + etape;
    if (!etape || reglage_(cle, '') === e.echeance) return;
    setReglage_(cle, e.echeance);
    rappelPush_(qui, 'haccp', etape === 'retard' ? 'En retard : passage ' + HACCP_PRESTA[t].court.toLowerCase() + ' attendu le ' + dateCourte_(e.echeance) + '. Ouvre « ' + nom + ' » après le passage.'
      : 'Dans ' + e.jours + ' jours : passage ' + HACCP_PRESTA[t].court.toLowerCase() + ' (échéance ' + dateCourte_(e.echeance) + '). Ouvre « ' + nom + ' » pour le noter.');
    fait.push(t + '-' + etape);
  });
  return fait;
}

/* ---------- Administration (onglet Messages) ---------- */

function envoiTous_(type, titre, texte, max, version) {
  texte = String(texte || '').trim();
  if (!texte) throw new Error('Écris d\'abord le message');
  if (texte.length > max) throw new Error('Message trop long : ' + max + ' caractères au maximum');
  var gens = actifsPush_();
  if (!gens.length) throw new Error('Aucun utilisateur actif');
  var r = diffuser_(gens, type, 'admin', titre, texte, version), m = messagesAdmin_();
  if (r.erreur) m.avertissement = 'Gardé dans la page Notifications de l\'équipe, mais aucune notification n\'est partie : ' + r.erreur;
  return m;
}
function adminMessage(cle, texte) { admin_(cle); return envoiTous_('manuel', 'Message du bureau', texte, PUSH_MAX); }
function adminVersion(cle, texte) {
  admin_(cle);
  if (lire_('Messages').some(function (m) { return m.type === 'version' && String(m.version) === VERSION_APPLI; })) throw new Error('La version ' + VERSION_APPLI + ' est déjà annoncée');
  return envoiTous_('version', 'Nouvelle version', texte, VERSION_MAX, VERSION_APPLI);
}
function adminMessages(cle) { admin_(cle); return messagesAdmin_(); }
/** À lancer depuis l'éditeur Apps Script (Exécuter) : annonce VERSION_APPLI à toute l'équipe avec VERSION_NOTES, comme le bouton « Annoncer à tous ». Une seule fois par version. */
function annoncerVersionEditeur() {
  if (lire_('Messages').some(function (m) { return m.type === 'version' && String(m.version) === VERSION_APPLI; })) throw new Error('La version ' + VERSION_APPLI + ' est déjà annoncée');
  var r = envoiTous_('version', 'Nouvelle version', VERSION_NOTES, VERSION_MAX, VERSION_APPLI);
  Logger.log('Version ' + VERSION_APPLI + ' annoncée' + (r.avertissement ? ' : ' + r.avertissement : ''));
  return r;
}

/** Version à annoncer, ✓/✗ par personne et 20 derniers envois (messages et versions) avec « reçu par X sur Y » relu chez OneSignal (3 jours). */
function messagesAdmin_() {
  var k = pushCles_(), tous = lire_('Messages');
  var lignes = tous.filter(function (m) { return m.type === 'manuel' || m.type === 'version'; })
    .sort(function (a, b) { return String(a.envoye_le) < String(b.envoye_le) ? 1 : -1; }).slice(0, 20);
  var limite = new Date(Date.now() - 3 * 86400000).toISOString();
  var arelire = lignes.filter(function (m) { return m.onesignal_id && String(m.envoye_le) > limite && String(m.recus) !== String(m.envoyes); });
  if (k.cle && arelire.length) {
    try {
      UrlFetchApp.fetchAll(arelire.map(function (m) {
        return { url: PUSH_API + '/' + encodeURIComponent(m.onesignal_id) + '?app_id=' + encodeURIComponent(k.app), headers: { Authorization: 'Key ' + k.cle }, muteHttpExceptions: true };
      })).forEach(function (rep, i) {
        if (rep.getResponseCode() !== 200) return;
        var s = {}; try { s = JSON.parse(rep.getContentText() || '{}'); } catch (e) { s = {}; }
        var n = s.successful == null ? '' : String(+s.successful || 0);
        if (n !== '' && n !== String(arelire[i].recus)) { arelire[i].recus = n; majLigne_('Messages', 'id', arelire[i].id, { recus: n }); }
      });
    } catch (e) { /* liste affichée sans mise à jour */ }
  }
  return {
    configure: !!(k.app && k.cle),
    version: { num: VERSION_APPLI, notes: VERSION_NOTES, max: VERSION_MAX, annoncee: tous.some(function (m) { return m.type === 'version' && String(m.version) === VERSION_APPLI; }) },
    equipe: actifsPush_().map(function (m) { return { nom: m.nom, role: m.role === 'qualite' ? 'Contrôle qualité' : 'Magasinier', actif: !!m.push_id, depuis: m.push_le ? String(m.push_le).slice(0, 10) : '' }; }),
    messages: lignes.map(function (m) {
      return { le: String(m.envoye_le), type: m.type === 'version' ? 'version' : 'bureau', texte: String(m.texte), nb: +m.nb || 0, envoyes: +m.envoyes || 0,
        recus: m.recus === '' ? null : +m.recus, erreur: String(m.erreur || '') };
    })
  };
}
