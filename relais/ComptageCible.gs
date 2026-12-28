/**
 * Comptage ciblé : la direction appelle un employé, qui ouvre « Comptage ciblé » et compte UN article dans UN emplacement,
 * sans voir le stock d'Odoo.
 *  - comptage égal au stock d'Odoo : « stock confirmé », mail de confirmation ;
 *  - sinon un deuxième comptage est demandé tout de suite, et c'est lui qui est gardé. S'il reste différent : « écart confirmé »,
 *    mail d'alerte avec de quoi enquêter (mouvements depuis le dernier comptage appliqué, documents en cours).
 * En mode RÉEL la quantité comptée est remplie dans Odoo (« Compté ») ; le stock ne change qu'après « Appliquer », fait par la direction.
 * Mode ESSAI (réglage « cc_mode », valeur de départ) : rien n'est écrit dans Odoo et les mails portent [ESSAI].
 */
var CC_DIRECTION = 'contact@ejem.tn';
var CC_MENU_ODOO = 'Inventaire > Opérations > Ajustements > Inventaire physique';

function ccEssai_() { return reglage_('cc_mode', 'essai') !== 'reel'; }
/** Emplacements ouverts au comptage ciblé : le SS3 Central pour le dépôt, le magasin et INSSPA pour le Lac. */
function ccLieux_(m) {
  return siteDe_(m) === 'lac'
    ? [{ id: LAC_LOC, nom: 'Magasin Lac', ou: 'au magasin Lac', dans: 'le magasin Lac, sauf INSSPA', odoo: 'LAC/SHOWROOM LAC' },
      { id: LAC_INSSPA, nom: 'INSSPA', ou: 'à INSSPA', dans: 'le stock INSSPA', odoo: 'LAC/SHOWROOM LAC/INSSPA' }]
    : [{ id: ss3_().id, nom: 'SS3 Central', ou: 'au SS3 Central', dans: 'le SS3 Central', odoo: 'SS/Stock/Stockage (SS3) CENTRAL' }];
}
/** Pour l'accueil du téléphone : les emplacements proposés (« dans » finit la consigne « Compte … dans … ») et le mode. */
function ccAccueil_(m) { return { essai: ccEssai_(), lieux: ccLieux_(m).map(function (l) { return { id: l.id, nom: l.nom, dans: l.dans }; }) }; }
/** Produits en écart à recompter, pour l'accueil du dépôt : ni quantité, ni écart. */
function ccRecompter_() {
  try { return recomptages_().map(function (e) { return { loc: e.loc, lieu: ccLieuDepot_(e.loc), pid: e.pid, ref: e.ref, nom: e.nom, zone: e.zone, le: e.date }; }); } catch (e) { return []; }
}
/** Un emplacement du dépôt, ouvert seulement pour recompter un article en écart. pal = rangé en palettes. */
function ccLieuDepot_(loc) {
  var z = emplacement_(loc), s = ccLieux_({}).filter(function (l) { return l.id === z.id; })[0];
  return s || { id: z.id, nom: z.code, ou: 'au ' + z.code, dans: 'le ' + z.code, odoo: 'SS/Stock (' + z.code + ')', pal: true };
}
/** contact@ et la boîte du site (choix de la direction du 24/12/2026), sans doublon. */
function ccDestinataires_(m) {
  var site = siteDe_(m) === 'lac' ? reglage_('lac_destinataires', LAC_DESTINATAIRES) : reglage_('destinataires', DESTINATAIRES_DEFAUT), vus = {};
  return [CC_DIRECTION].concat(String(site || '').split(/[,;\s]+/)).filter(function (a) { var k = norm_(a); if (!k || vus[k]) return false; return (vus[k] = true); }).join(', ');
}
/** Stock d'un article dans un emplacement : quantité, dont réservée, et lignes de stock (la plus grosse d'abord). */
function demCcStock_(loc, pid) { return ['stock.quant', 'search_read', [[['location_id', 'in', [loc]], ['product_id', 'in', [pid]]]], { fields: ['product_id', 'quantity', 'reserved_quantity'], order: 'quantity desc' }]; }
function ccStockDe_(lignes) {
  var r = { q: 0, reserve: 0, ids: [] }, a = function (x, y) { return Math.round((x + Number(y || 0)) * 1000) / 1000; };
  lignes.forEach(function (x) { r.q = a(r.q, x.quantity); r.reserve = a(r.reserve, x.reserved_quantity); r.ids.push(x.id); });
  return r;
}

/** Premier comptage en écart, du même employé, le même jour, pour cet article à cet emplacement : son comptage suivant est le deuxième. */
function ccAttente_(m, loc, pid, mode, now) {
  var jour = function (d) { return Utilities.formatDate(new Date(d), TZ, 'yyyy-MM-dd'); }, j = jour(now);
  return lire_('ComptagesCibles').filter(function (x) {
    return x.statut === 'attente' && Number(x.loc) === loc && Number(x.pid) === pid && String(x.par_id) === String(m.id) && x.mode === mode && jour(x.date1) === j;
  }).pop();
}

/**
 * q : {loc, pid, q, zero, note, cle}. Le serveur décide seul si c'est le premier ou le deuxième comptage, et ne donne jamais le stock d'Odoo.
 * Réponses : {recompter: true} (premier comptage différent d'Odoo), sinon {conforme, q, q1, essai, odoo, mail},
 * où odoo dit où est la quantité comptée : 'essai', 'envoye', 'rien' (0 compté sans ligne de stock) ou 'anomalie'.
 */
function ccCompter_(m, q) {
  var loc = Number(q.loc), lieu = ccLieux_(m).filter(function (l) { return l.id === loc; })[0];
  if (!lieu && siteDe_(m) !== 'lac' && recomptages_().some(function (e) { return e.loc === loc && e.pid === Number(q.pid); })) lieu = ccLieuDepot_(loc);
  if (!lieu) throw new Error('Cet emplacement n\'est pas ouvert au comptage ciblé');
  var pid = parseInt(q.pid, 10), n = Math.round(Number(q.q) * 1000) / 1000;
  if (!(pid > 0)) throw new Error('Choisis un article');
  if (q.q === null || q.q === undefined || q.q === '' || !isFinite(n) || n < 0 || n > 9999999) throw new Error('Tape la quantité');
  if (!n && !q.zero) throw new Error('Confirme 0 avant d\'enregistrer');
  // Même envoi reçu deux fois (le téléphone n'a pas eu la réponse) : même réponse, sans rien refaire. La clé change à chaque comptage.
  var cle = q.cle ? 'k' + String(q.cle).replace(/[^A-Za-z0-9]/g, '').slice(0, 40) : '';
  var deja = cle ? lire_('ComptagesCibles').filter(function (x) { return String(x.par_id) === String(m.id) && (String(x.cle) === cle || String(x.cle1) === cle); }).pop() : null;
  if (deja) return String(deja.cle) === cle ? ccReponse_(deja) : { recompter: true };
  var arts, s;
  try { var lot = odooLot_([demArticles_([pid]), demCcStock_(loc, pid)]); arts = articlesLus_(lot[0], [pid]); s = ccStockDe_(lu_(lot[1])); } catch (e) { throw new Error('Odoo ne répond pas : rien n\'est enregistré, réessaie (' + (e.message || e) + ')'); }
  var art = arts[pid];
  if (!art) throw new Error('Article introuvable dans Odoo');
  var ecart = Math.round((n - s.q) * 1000) / 1000, mode = ccEssai_() ? 'essai' : 'reel', now = hNow_().toISOString();
  var att = ccAttente_(m, loc, pid, mode, now), note = String(q.note || '').trim().slice(0, 300);
  var qui = { site: siteDe_(m), loc: loc, lieu: lieu.nom, pid: pid, ref: art.ref, nom: art.nom, par_id: m.id, par: m.nom, mode: mode };
  if (ecart && !att) {
    ajouter_('ComptagesCibles', Object.assign({ id: Utilities.getUuid(), date1: now, q1: n, statut: 'attente', note: note, cle1: cle }, qui));
    return { recompter: true };
  }
  // Comptage final. En RÉEL, Odoo d'abord : s'il refuse, rien n'est gardé et le premier comptage reste en attente.
  var odoo = 'essai', anomalies = [];
  if (mode === 'reel') {
    if (!n && !s.ids.length) odoo = 'rien';   // 0 compté, aucune ligne de stock : rien à remplir
    else {
      try { anomalies = lacEcrire_(loc, [{ pid: pid, total: n, ids: s.ids }], m, arts); }
      catch (e) { throw new Error('Odoo ne répond pas : rien n\'est enregistré, réessaie (' + (e.message || e) + ')'); }
      odoo = anomalies.length ? 'anomalie' : 'envoye';
    }
  }
  var c = { lieu: lieu, site: qui.site, pid: pid, art: art, par: m.nom, date1: att ? att.date1 : '', q1: att ? Number(att.q1) : null, date: now, q: n, odoo_q: s.q, reserve: s.reserve,
    ecart: ecart, valeur: Math.round(ecart * (art.cout || 0) * 1000) / 1000, mode: mode, odoo: odoo, anomalies: anomalies, note: note || (att ? att.note : '') };
  var erreur = anomalies.join(' ; '), mail = true;
  try { ccMail_(m, c); } catch (e) { mail = false; erreur = (erreur ? erreur + ' ; ' : '') + 'mail non envoyé : ' + (e.message || e); }
  var fin = { date: now, q: n, odoo_q: s.q, ecart: ecart, valeur: c.valeur, statut: ecart ? 'ecart' : 'conforme', odoo: odoo, erreur: erreur.slice(0, 2000), note: c.note, cle: cle };
  if (att) majLigne_('ComptagesCibles', 'id', att.id, fin);
  else ajouter_('ComptagesCibles', Object.assign({ id: Utilities.getUuid() }, qui, fin));
  return { conforme: !ecart, q: n, q1: c.q1, essai: mode === 'essai', odoo: odoo, mail: mail };
}
/** La réponse d'un comptage final déjà enregistré, relue dans l'historique. */
function ccReponse_(x) {
  return { conforme: x.statut === 'conforme', q: Number(x.q), q1: x.q1 === '' || x.q1 === undefined || x.q1 === null ? null : Number(x.q1), essai: x.mode === 'essai', odoo: String(x.odoo),
    mail: String(x.erreur || '').indexOf('mail non envoyé') < 0 };
}

/* ===================== De quoi enquêter sur un écart ===================== */

var CC_JOURS_SANS_COMPTAGE = 30;   // aucun comptage appliqué connu : mouvements des 30 derniers jours
var CC_MOUVEMENTS_LUS = 300, CC_MOUVEMENTS_MONTRES = 40;

function ccDateOdoo_(d) { return new Date(d).toISOString().replace('T', ' ').slice(0, 19); }   // Odoo stocke en UTC
function ccIsoOdoo_(s) { return String(s).replace(' ', 'T') + 'Z'; }
/**
 * Lit dans Odoo, pour un article à un emplacement : le dernier comptage appliqué, les entrées et sorties validées depuis,
 * et les documents en cours (marchandise réservée ou attendue, pas encore validée). Les quantités portent leur signe vu de l'emplacement.
 */
function ccEnquete_(loc, pid, now) {
  var ici = ['|', ['location_id', '=', loc], ['location_dest_id', '=', loc]], champs = ['date', 'reference', 'quantity_product_uom', 'location_id', 'location_dest_id', 'picking_partner_id'];
  var ligne = function (x) {
    var de = m2o_(x.location_id) === loc, vers = m2o_(x.location_dest_id) === loc;
    if (de === vers) return null;
    var autre = de ? x.location_dest_id : x.location_id;
    return { date: ccIsoOdoo_(x.date), doc: String(x.reference || ''), tiers: Array.isArray(x.picking_partner_id) ? String(x.picking_partner_id[1]) : Array.isArray(autre) ? String(autre[1]) : '',
      partenaire: Array.isArray(x.picking_partner_id), q: (de ? -1 : 1) * Number(x.quantity_product_uom || 0) };
  };
  var dem = function (dom, kw) { return ['stock.move.line', 'search_read', [[['product_id', '=', pid]].concat(dom, ici)], kw]; }, lignes = function (x) { return lu_(x).map(ligne).filter(Boolean); };
  var lot = odooLot_([dem([['state', '=', 'done'], ['move_id.is_inventory', '=', true]], { fields: champs, order: 'date desc', limit: 1 }),
    dem([['state', 'in', ['assigned', 'partially_available']]], { fields: champs, order: 'date asc', limit: 50 })]);
  var der = lignes(lot[0])[0] || null;
  var depuis = der ? ccDateOdoo_(der.date) : ccDateOdoo_(new Date(now).getTime() - CC_JOURS_SANS_COMPTAGE * 86400000);
  var mvts = lignes(odooLot_([dem([['state', '=', 'done'], ['move_id.is_inventory', '=', false], ['date', '>', depuis]], { fields: champs, order: 'date desc', limit: CC_MOUVEMENTS_LUS })])[0]).reverse();
  var enCours = lignes(lot[1]).filter(function (x) { return x.q; });
  return { dernier: der, mouvements: mvts, enCours: enCours };
}
/** L'écart est-il égal à un document en cours, ou au total des documents en cours de même sens ? Renvoie la phrase, ou ''. */
function ccPiste_(e, ecart) {
  var sens = ecart < 0 ? -1 : 1, l = e.enCours.filter(function (x) { return x.q * sens > 0; }), egal = function (a) { return Math.abs(a - ecart) < 0.0005; };
  var un = l.filter(function (x) { return egal(x.q); })[0], total = 0;
  l.forEach(function (x) { total += x.q; });
  var quoi = un ? 'à la quantité de ' + esc_(un.doc) : l.length > 1 && egal(total) ? 'au total des ' + (sens < 0 ? 'sorties' : 'entrées') + ' en cours (' + l.map(function (x) { return esc_(x.doc); }).join(', ') + ')' : '';
  if (!quoi) return '';
  return '<p style="background:#fbefe0;border-radius:8px;padding:8px 10px"><b>Piste :</b> l\'écart est égal ' + quoi + '. Si cette marchandise ' +
    (sens < 0 ? 'a déjà quitté l\'emplacement' : 'est déjà rangée dans l\'emplacement') + ', l\'écart disparaîtra quand ' + (un ? 'ce document sera validé' : 'ces documents seront validés') + '.</p>';
}
function ccEnqueteHtml_(e, ecart) {
  var td = '<td style="border:1px solid #ccc;padding:4px 8px">', tdb = '<td style="border:1px solid #ccc;padding:4px 8px;font-weight:bold;background:#f7f5f8">', tdr = '<td style="border:1px solid #ccc;padding:4px 8px;text-align:right">';
  var n = e.mouvements.length, entrees = 0, sorties = 0;
  e.mouvements.forEach(function (x) { if (x.q > 0) entrees += x.q; else sorties -= x.q; });
  var totaux = n ? n + (n > 1 ? ' mouvements validés' : ' mouvement validé') + ' : ' + [entrees ? ccUnites_(entrees) + ' entrées' : '', sorties ? ccUnites_(sorties) + ' sorties' : ''].filter(Boolean).join(', ') +
    (n > CC_MOUVEMENTS_MONTRES ? ' (les ' + CC_MOUVEMENTS_MONTRES + ' derniers ci-dessous)' : '') + '.' : '';
  var h = '<p style="margin-top:16px"><b>Pour l\'investigation</b></p><p>' + (e.dernier
    ? 'Dernier comptage appliqué dans Odoo : le ' + ccQuand_(e.dernier.date) + (e.dernier.q ? ', avec un écart de ' + ccSigne_(e.dernier.q) : ', sans écart') + '. ' + (n ? 'Depuis, ' + totaux : 'Depuis, aucun mouvement validé.')
    : 'Aucun comptage appliqué trouvé dans Odoo pour cet article à cet emplacement. ' + (n ? 'Sur les ' + CC_JOURS_SANS_COMPTAGE + ' derniers jours, ' + totaux : 'Aucun mouvement validé sur les ' + CC_JOURS_SANS_COMPTAGE + ' derniers jours.')) + '</p>';
  if (n) h += '<table style="border-collapse:collapse"><tr>' + ['Date', 'Document', 'Client, fournisseur ou emplacement', 'Quantité'].map(function (x) { return tdb + x + '</td>'; }).join('') + '</tr>' +
    e.mouvements.slice(-CC_MOUVEMENTS_MONTRES).map(function (x) { return '<tr>' + td + ccQuand_(x.date) + '</td>' + td + esc_(x.doc) + '</td>' + td + esc_(x.tiers) + '</td>' + tdr + ccSigne_(x.q) + '</td></tr>'; }).join('') + '</table>';
  h += e.enCours.length ? '<p>En cours, pas encore validé dans Odoo :</p><ul>' + e.enCours.map(function (x) {
    return '<li><b>' + esc_(x.doc) + '</b>, ' + (x.q < 0 ? (x.partenaire ? 'pour ' : 'vers ') : 'de ') + esc_(x.tiers) + ' : <b>' + ccUnites_(x.q) + '</b> ' + (x.q < 0 ? 'à sortir' : 'à entrer') + ', en préparation depuis le ' + ccQuand_(x.date) + '</li>';
  }).join('') + '</ul>' : '<p>Aucun document en cours sur cet article à cet emplacement.</p>';
  return h + ccPiste_(e, ecart);
}

/* ===================== Mails ===================== */

function ccLigne_(a, v) {
  return '<tr><td style="border:1px solid #ccc;padding:4px 8px;font-weight:bold;background:#f7f5f8">' + a + '</td><td style="border:1px solid #ccc;padding:4px 8px">' + v + '</td></tr>';
}
function ccQuand_(iso) { return dateFr_(iso).replace(' ', ' à '); }
/** « 10 unités », « 1 unité ». */
function ccUnites_(x) { var a = Math.abs(x); return nb_(a) + (a >= 2 ? ' unités' : ' unité'); }
/** Nombre avec son signe : « −10 », « +3 », « 0 ». */
function ccSigne_(x) { return (x < 0 ? '−' : x > 0 ? '+' : '') + nb_(Math.abs(x)); }
function ccTnd_(x) { return (x < 0 ? '−' : x > 0 ? '+' : '') + Math.abs(x).toFixed(3).replace('.', ','); }
/** Phrase de fin : où est la quantité comptée, et ce qui reste à faire par la direction. */
function ccSuite_(c) {
  if (c.mode !== 'reel') return '<p><b>Mode ESSAI : rien n\'a été envoyé dans Odoo.</b> Pour que la quantité comptée y soit remplie, passer le comptage ciblé en RÉEL : page admin, onglet « Comptage ciblé ».</p>';
  if (c.odoo === 'rien') return '<p>Odoo n\'a aucune ligne de stock pour cet article à cet emplacement : rien à remplir.</p>';
  return (c.anomalies.length ? '<p style="color:#c0392b"><b>Anomalie après l\'envoi :</b> l\'appli a relu Odoo et trouvé une différence avec ce qui a été compté. ' +
      c.anomalies.map(esc_).join(' ; ') + '. Ne pas cliquer « Appliquer » sur cet article avant de vérifier.</p>' : '') +
    '<p>La quantité comptée (' + nb_(c.q) + ') est remplie dans Odoo : ' + esc_(CC_MENU_ODOO) + '. Le stock ne change pas tant que la direction n\'a pas cliqué « Appliquer ».</p>';
}
/** L'alerte part même si Odoo ne donne pas l'historique : elle le dit. */
function ccEnqueteDe_(c) {
  try { return ccEnqueteHtml_(ccEnquete_(c.lieu.id, c.pid, c.date), c.ecart); }
  catch (e) { return '<p style="margin-top:16px"><b>Pour l\'investigation</b></p><p>L\'historique des mouvements n\'a pas pu être lu dans Odoo (' + esc_(e.message || e) + ').</p>'; }
}
function ccMail_(m, c) {
  var ref = c.art.ref || c.art.nom, article = (c.art.ref ? '[' + esc_(c.art.ref) + '] ' : '') + esc_(c.art.nom), deux = c.q1 !== null, sens = c.ecart < 0 ? 'en moins' : 'en plus';
  var sujet = c.ecart ? 'Comptage ciblé – ÉCART confirmé : ' + ref + ', ' + ccUnites_(c.ecart) + ' ' + sens + ' ' + c.lieu.ou
    : 'Comptage ciblé – stock confirmé : ' + ref + ', ' + ccUnites_(c.q) + ' ' + c.lieu.ou;
  var titre = c.ecart ? '<p style="font-size:16px;color:#c0392b"><b>Écart confirmé après deux comptages : ' + ccUnites_(c.ecart) + ' ' + sens + '.</b></p>'
    : '<p style="font-size:16px;color:#1f8a4c"><b>Stock confirmé' + (deux ? ' au deuxième comptage' : '') + ' : le comptage est égal au stock d\'Odoo.</b></p>';
  var corps = titre + '<table style="border-collapse:collapse">' + ccLigne_('Article', article) + ccLigne_('Emplacement', esc_(c.lieu.odoo)) +
    ccLigne_('Compté par', esc_(c.par) + ', le ' + ccQuand_(deux ? c.date1 : c.date) + (deux ? ', puis le ' + ccQuand_(c.date) : '')) +
    ccLigne_('Stock Odoo', nb_(c.odoo_q) + (c.reserve ? ' (dont ' + nb_(c.reserve) + ' réservées)' : '')) +
    (deux ? ccLigne_('1er comptage', nb_(c.q1)) + ccLigne_('2e comptage', nb_(c.q)) : ccLigne_('Compté', nb_(c.q))) +
    ccLigne_('Écart', c.ecart ? '<b style="color:#c0392b">' + ccSigne_(c.ecart) + (Math.abs(c.ecart) >= 2 ? ' unités' : ' unité') + '</b>' : '0') +
    (c.ecart ? ccLigne_('Valeur de l\'écart', c.art.cout ? ccTnd_(c.valeur) + ' TND (coût ' + c.art.cout.toFixed(3).replace('.', ',') + ')' : 'coût inconnu') : '') +
    (c.note ? ccLigne_('Note de l\'employé', esc_(c.note)) : '') + '</table>' +
    (c.ecart && deux && c.q1 !== c.q ? '<p><b>Attention :</b> les deux comptages ne donnent pas le même chiffre. Le deuxième est gardé.</p>' : '') +
    (c.ecart ? ccEnqueteDe_(c) : '') + ccSuite_(c);
  MailApp.sendEmail({ to: ccDestinataires_(m), name: c.site === 'lac' ? 'EJEM Inventaire Lac' : 'EJEM Inventaire', subject: (c.mode === 'reel' ? '' : '[ESSAI] ') + sujet,
    htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">' + corps + '</div>' });
}

/* ===================== Page admin ===================== */

var CC_ADMIN_LIGNES = 100;
/** Mode et derniers comptages ciblés, du plus récent au plus ancien. Un premier comptage resté sans suite garde le statut « attente ». */
function adminCc(cle) {
  admin_(cle);
  var num = function (v) { return v === '' || v === undefined ? null : Number(v); };
  return { mode: ccEssai_() ? 'essai' : 'reel', liste: lire_('ComptagesCibles').slice(-CC_ADMIN_LIGNES).reverse().map(function (x) {
    return { id: x.id, date: x.date || x.date1, lieu: x.lieu, ref: x.ref, nom: x.nom, par: x.par, q1: num(x.q1), q: num(x.q), odoo_q: num(x.odoo_q), ecart: num(x.ecart), valeur: num(x.valeur),
      mode: x.mode, statut: x.statut, odoo: x.odoo, erreur: x.erreur, note: x.note };
  }) };
}
function adminCcAction(cle, quoi, x) {
  admin_(cle);
  if (quoi === 'mode' && (x === 'essai' || x === 'reel')) setReglage_('cc_mode', x);
  else throw new Error('Action inconnue');
  return adminCc(cle);
}
