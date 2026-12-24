// Comptage ciblé : la direction appelle un employé, qui compte UN article dans UN emplacement. Conforme = mail de confirmation ;
// écart = deuxième comptage, puis mail d'alerte avec de quoi enquêter. La quantité ne part dans Odoo qu'en mode RÉEL.
const { test } = require('node:test');
const assert = require('node:assert');
const google = require('./google-simule');

const TOUS_DEPOT = 'contact@ejem.tn, depot.ejem@gmail.com, emballages@ejem.tn', TOUS_LAC = 'contact@ejem.tn, emballages@ejem.tn';

/** SS3 Central (19) : E = 5000 (ligne 903), F = 2000 (904). Magasin Lac (21) : E = 420 (950). INSSPA (31) : A = 10 (953). Coût de E : 2. */
function monter(mode) {
  const g = google(); g.installer();
  g.odoo.quants.push({ id: 950, product_id: [104, 'E'], location_id: [21, 'LAC'], quantity: 420 }, { id: 953, product_id: [100, 'A'], location_id: [31, 'INSSPA'], quantity: 10 });
  g.odoo.produits[104].standard_price = 2;
  g.importerLac_();
  if (mode) g.setReglage_('cc_mode', mode);
  const entrer = (r) => { assert.ok(r.ok, r.erreur); return (action, q) => g.appel({ action, jeton: r.jeton, ...q }); };
  g.riadh = entrer(g.appel({ action: 'connexion', email: 'depot.ejem@gmail.com', pin: '11111111' }));
  g.louay = entrer(g.appel({ action: 'connexion', email: 'depot.ejem@gmail.com', pin: '22222222' }));
  g.houda = entrer(g.appel({ action: 'connexion_visage', tel: g.cleTel_(), id: 'M2', pin: '33333333' }));
  return g;
}
const ok = (r) => { assert.ok(r.ok, r.erreur); return r; };

test('dépôt, ESSAI, comptage égal au stock : confirmé, rien écrit dans Odoo, mail [ESSAI] à contact@ et aux boîtes du dépôt', () => {
  const g = monter();
  const r = ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5000 }));
  assert.deepEqual([r.conforme, r.q, r.essai], [true, 5000, true]);
  assert.equal(g.odoo.ecritures.length, 0, 'ESSAI : aucune écriture dans Odoo');
  assert.equal(g.mails.length, 1);
  const m = g.mails[0];
  assert.equal(m.to, TOUS_DEPOT); assert.equal(m.name, 'EJEM Inventaire');
  assert.equal(m.subject, '[ESSAI] Comptage ciblé – stock confirmé : REF-E, 5000 unités au SS3 Central');
  assert.match(m.htmlBody, /Stock confirmé/); assert.match(m.htmlBody, /\[REF-E\] Article E/); assert.match(m.htmlBody, /Riadh/);
  assert.match(m.htmlBody, /Mode ESSAI : rien n'a été envoyé dans Odoo/);
});

test('écart au premier comptage : deuxième comptage demandé, pas de mail, et la réponse ne dit rien du stock d\'Odoo', () => {
  const g = monter();
  const r = ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 4990 }));
  assert.deepEqual(r, { ok: true, recompter: true });
  assert.equal(g.mails.length, 0); assert.equal(g.odoo.ecritures.length, 0);
});

test('deuxième comptage encore différent : écart confirmé, mail d\'alerte avec les deux comptages et la valeur, toujours sans le chiffre d\'Odoo au téléphone', () => {
  const g = monter();
  g.riadh('cc_compter', { loc: 19, pid: 104, q: 4985 });
  const r = ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 4990 }));
  assert.deepEqual([r.conforme, r.q1, r.q, r.essai], [false, 4985, 4990, true]);
  assert.ok(!JSON.stringify(r).includes('5000'), 'le stock d\'Odoo ne va jamais au téléphone');
  assert.equal(g.mails.length, 1); assert.equal(g.odoo.ecritures.length, 0);
  const m = g.mails[0];
  assert.equal(m.to, TOUS_DEPOT);
  assert.equal(m.subject, '[ESSAI] Comptage ciblé – ÉCART confirmé : REF-E, 10 unités en moins au SS3 Central');
  assert.match(m.htmlBody, /Écart confirmé après deux comptages : 10 unités en moins/);
  assert.match(m.htmlBody, /Stock Odoo<\/td><td[^>]*>5000</); assert.match(m.htmlBody, /1er comptage<\/td><td[^>]*>4985</); assert.match(m.htmlBody, /2e comptage<\/td><td[^>]*>4990</);
  assert.match(m.htmlBody, /−20,000 TND \(coût 2,000\)/);
  assert.match(m.htmlBody, /les deux comptages ne donnent pas le même chiffre/);
  assert.match(m.htmlBody, /Mode ESSAI : rien n'a été envoyé dans Odoo/);
});

test('deuxième comptage égal au stock : confirmé, et le mail dit que le premier comptage était différent', () => {
  const g = monter();
  g.riadh('cc_compter', { loc: 19, pid: 104, q: 4990 });
  const r = ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5000 }));
  assert.deepEqual([r.conforme, r.q1, r.q], [true, 4990, 5000]);
  assert.match(g.mails[0].subject, /stock confirmé : REF-E, 5000 unités/);
  assert.match(g.mails[0].htmlBody, /au deuxième comptage/); assert.match(g.mails[0].htmlBody, /1er comptage<\/td><td[^>]*>4990</);
});

test('surplus : « en plus » dans le mail d\'alerte, une seule unité au singulier', () => {
  const g = monter();
  g.riadh('cc_compter', { loc: 19, pid: 104, q: 5001 }); ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5001 }));
  assert.match(g.mails[0].subject, /ÉCART confirmé : REF-E, 1 unité en plus au SS3 Central$/);
  assert.match(g.mails[0].htmlBody, /\+2,000 TND/); assert.doesNotMatch(g.mails[0].htmlBody, /ne donnent pas le même chiffre/);
});

test('le serveur décide seul du deuxième comptage : par personne, par article, par emplacement et par jour', () => {
  const g = monter();
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 4990, second: true })).recompter, true, 'un « deuxième » annoncé par le téléphone sans premier ne compte pas');
  assert.equal(ok(g.louay('cc_compter', { loc: 19, pid: 104, q: 4990 })).recompter, true, 'Louay commence son propre comptage');
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 105, q: 1 })).recompter, true, 'autre article');
  assert.equal(g.mails.length, 0);
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 4990 })).conforme, false, 'Riadh : deuxième comptage');
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 4990 })).recompter, true, 'ensuite, un nouveau comptage repart du début');
  // Le lendemain, le premier comptage laissé sans suite par Louay est oublié.
  g.HACCP_HORLOGE = new Date(Date.now() + 86400000).toISOString();
  assert.equal(ok(g.louay('cc_compter', { loc: 19, pid: 104, q: 4990 })).recompter, true);
});

test('deuxième comptage par emplacement : un premier comptage au magasin Lac ne sert pas de premier comptage à INSSPA', () => {
  const g = monter();
  assert.equal(ok(g.houda('cc_compter', { loc: 21, pid: 104, q: 400 })).recompter, true, 'magasin : premier comptage en écart');
  assert.equal(ok(g.houda('cc_compter', { loc: 31, pid: 104, q: 400 })).recompter, true, 'INSSPA : c\'est un premier comptage aussi');
  assert.equal(g.mails.length, 0);
  assert.equal(ok(g.houda('cc_compter', { loc: 21, pid: 104, q: 420 })).conforme, true, 'magasin : deuxième comptage');
  assert.deepEqual(g.lire_('ComptagesCibles').map((x) => [Number(x.loc), x.statut, Number(x.q1)]), [[21, 'conforme', 400], [31, 'attente', 400]]);
});

test('RÉEL : la quantité comptée va dans « Compté » d\'Odoo au comptage final seulement, jamais dans le stock', () => {
  const g = monter('reel');
  const r = ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5000 }));
  assert.deepEqual([r.conforme, r.essai], [true, false]);
  assert.equal(g.odoo.comptes[903].inventory_quantity, 5000);
  assert.equal(g.mails[0].subject, 'Comptage ciblé – stock confirmé : REF-E, 5000 unités au SS3 Central');
  assert.match(g.mails[0].htmlBody, /est remplie dans Odoo : Inventaire &gt; Opérations &gt; Ajustements &gt; Inventaire physique/);
  assert.match(g.mails[0].htmlBody, /« Appliquer »/); assert.doesNotMatch(g.mails[0].htmlBody, /ESSAI/);
  const n = g.odoo.ecritures.length;
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 105, q: 1990 })).recompter, true);
  assert.equal(g.odoo.ecritures.length, n, 'premier comptage en écart : rien dans Odoo');
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 105, q: 1980 })).conforme, false);
  assert.equal(g.odoo.comptes[904].inventory_quantity, 1980, 'le deuxième comptage est celui qui part');
  assert.ok(g.odoo.ecritures.length > n);
  g.odoo.ecritures.forEach((e) => {
    assert.equal(e.model, 'stock.quant');
    Object.keys(e.method === 'write' ? e.args[1] : e.args[0]).forEach((k) => assert.ok(['inventory_quantity', 'inventory_date', 'user_id', 'product_id', 'location_id'].includes(k), 'champ écrit : ' + k));
  });
  assert.deepEqual(g.lire_('ComptagesCibles').map((x) => x.odoo), ['envoye', 'envoye']);
});

test('RÉEL : 0 confirmé sur un article absent de l\'emplacement : conforme, aucune ligne de stock créée ; article absent mais trouvé : ligne créée', () => {
  const g = monter('reel');
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 100, q: 0, zero: true })).conforme, true);
  assert.equal(g.odoo.ecritures.length, 0); assert.match(g.mails[0].htmlBody, /aucune ligne de stock/);
  g.riadh('cc_compter', { loc: 19, pid: 100, q: 3 }); ok(g.riadh('cc_compter', { loc: 19, pid: 100, q: 3 }));
  assert.deepEqual(g.odoo.ecritures.filter((e) => e.method === 'create').map((e) => [e.args[0].product_id, e.args[0].location_id, e.args[0].inventory_quantity]), [[100, 19, 3]]);
});

test('RÉEL : si la relecture d\'Odoo ne retrouve pas la quantité, le mail le dit en rouge et l\'historique garde l\'anomalie', () => {
  const g = monter('reel'); g.odoo.ignorerEcritures = true;
  ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5000 }));
  assert.match(g.mails[0].htmlBody, /Anomalie après l'envoi/); assert.match(g.mails[0].htmlBody, /rien trouvé dans Odoo/);
  const l = g.lire_('ComptagesCibles')[0]; assert.equal(l.odoo, 'anomalie'); assert.match(l.erreur, /rien trouvé dans Odoo/);
});

test('Lac : magasin ou INSSPA, mails à contact@ et emballages@ ; chaque site reste chez lui', () => {
  const g = monter();
  ok(g.houda('cc_compter', { loc: 21, pid: 104, q: 420 }));
  assert.equal(g.mails[0].to, TOUS_LAC); assert.equal(g.mails[0].name, 'EJEM Inventaire Lac');
  assert.equal(g.mails[0].subject, '[ESSAI] Comptage ciblé – stock confirmé : REF-E, 420 unités au magasin Lac');
  ok(g.houda('cc_compter', { loc: 31, pid: 100, q: 10 }));
  assert.match(g.mails[1].subject, /REF-A, 10 unités à INSSPA$/); assert.match(g.mails[1].htmlBody, /LAC\/SHOWROOM LAC\/INSSPA/);
  assert.match(g.houda('cc_compter', { loc: 19, pid: 104, q: 5000 }).erreur, /pas ouvert au comptage ciblé/);
  assert.match(g.riadh('cc_compter', { loc: 21, pid: 104, q: 420 }).erreur, /pas ouvert au comptage ciblé/);
  assert.match(g.riadh('cc_compter', { loc: 5, pid: 100, q: 96000 }).erreur, /pas ouvert au comptage ciblé/);
  assert.equal(g.mails.length, 2);
});

test('destinataires : contact@ une seule fois, puis les boîtes réglées dans la page admin', () => {
  const g = monter(); g.setReglage_('destinataires', 'Contact@ejem.tn; depot.ejem@gmail.com');
  ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5000 }));
  assert.equal(g.mails[0].to, 'contact@ejem.tn, depot.ejem@gmail.com');
});

test('saisie refusée : quantité absente ou fausse, 0 non confirmé, article inconnu ; rien n\'est gardé', () => {
  const g = monter();
  [{}, { q: -1 }, { q: 'abc' }, { q: '' }, { q: null }].forEach((x) => assert.match(g.riadh('cc_compter', { loc: 19, pid: 104, ...x }).erreur, /Tape la quantité/));
  assert.match(g.riadh('cc_compter', { loc: 19, pid: 104, q: 0 }).erreur, /Confirme 0/);
  assert.match(g.riadh('cc_compter', { loc: 19, pid: 9999, q: 1 }).erreur, /Article introuvable/);
  assert.match(g.riadh('cc_compter', { loc: 19, q: 1 }).erreur, /Choisis un article/);
  assert.equal(g.mails.length, 0); assert.equal(g.lire_('ComptagesCibles').length, 0);
});

test('Odoo ne répond pas : rien n\'est enregistré, aucun mail, le comptage se refait', () => {
  const g = monter('reel'), vrai = g.odoo.execute;
  g.odoo.execute = () => { throw new Error('panne'); };
  assert.match(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5000 }).erreur, /Odoo ne répond pas : rien n'est enregistré, réessaie/);
  g.odoo.execute = (model, method, args, kw) => { if (method === 'write' || method === 'create') throw new Error('panne'); return vrai(model, method, args, kw); };
  assert.match(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5000 }).erreur, /Odoo ne répond pas : rien n'est enregistré, réessaie/);
  assert.equal(g.lire_('ComptagesCibles').length, 0); assert.equal(g.mails.length, 0);
  // Panne au moment du deuxième comptage : le premier reste en attente, le comptage suivant est bien le deuxième.
  g.odoo.execute = vrai; assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 105, q: 1990 })).recompter, true);
  g.odoo.execute = (model, method, args, kw) => { if (method === 'write' || method === 'create') throw new Error('panne'); return vrai(model, method, args, kw); };
  assert.match(g.riadh('cc_compter', { loc: 19, pid: 105, q: 1990 }).erreur, /réessaie/);
  g.odoo.execute = vrai; assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 105, q: 1990 })).conforme, false);
  assert.equal(g.mails.length, 1);
});

test('le mail ne part pas : le comptage est gardé quand même, et le téléphone le sait', () => {
  const g = monter(); g.MailApp.sendEmail = () => { throw new Error('quota dépassé'); };
  const r = ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5000 }));
  assert.deepEqual([r.conforme, r.mail], [true, false]);
  assert.match(g.lire_('ComptagesCibles')[0].erreur, /mail non envoyé : quota dépassé/);
});

test('historique : une ligne par comptage, avec les deux chiffres, le stock d\'Odoo, l\'écart, sa valeur et la note', () => {
  const g = monter();
  g.riadh('cc_compter', { loc: 19, pid: 104, q: 4990, note: 'carton <ouvert>' }); ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 4995 }));
  ok(g.houda('cc_compter', { loc: 21, pid: 104, q: 420 }));
  const l = g.lire_('ComptagesCibles'), v = (x, k) => k.map((c) => x[c]);
  assert.equal(l.length, 2);
  assert.deepEqual(v(l[0], ['site', 'lieu', 'loc', 'pid', 'ref', 'q1', 'q', 'odoo_q', 'ecart', 'valeur', 'mode', 'statut', 'odoo', 'note']),
    ['depot', 'SS3 Central', '19', '104', 'REF-E', '4990', '4995', '5000', '-5', '-10', 'essai', 'ecart', 'essai', 'carton <ouvert>']);
  assert.match(l[0].par, /Riadh/); assert.ok(l[0].date1 && l[0].date);
  assert.deepEqual(v(l[1], ['site', 'lieu', 'q1', 'q', 'statut']), ['lac', 'Magasin Lac', '', '420', 'conforme']);
  assert.match(g.mails[0].htmlBody, /Note de l'employé<\/td><td[^>]*>carton &lt;ouvert&gt;</);
  assert.equal(g.mails[1].mail, undefined); assert.equal(ok(g.houda('cc_compter', { loc: 21, pid: 104, q: 420 })).mail, true);
});

/* ===== Mail d'alerte : de quoi enquêter ===== */
const SS3 = [19, 'SS/Stock/Stockage (SS3) CENTRAL'], CLIENTS = [5, 'Partners/Customers'], AJUST = [11, 'Inventory adjustment'], LAC = [21, 'LAC/SHOWROOM LAC'], FOURN = [4, 'Partners/Vendors'];
const L = (x) => ({ product_id: [104, 'E'], state: 'done', inventaire: false, picking_partner_id: false, ...x });
/** Dernier comptage appliqué le 23/12 (sans écart) ; depuis : un BL (−20), une réception (+500), un transfert validé (−40) ; en cours : #02296 (−10). */
function histoire(g) {
  g.odoo.lignesCible = [
    L({ inventaire: true, date: '2026-11-14 11:09:47', reference: 'Correction', quantity_product_uom: 30, location_id: SS3, location_dest_id: AJUST }),
    L({ date: '2026-12-01 08:00:00', reference: 'SH-TROP-VIEUX', quantity_product_uom: 999, location_id: SS3, location_dest_id: CLIENTS, picking_partner_id: [70, 'ANCIEN'] }),
    L({ inventaire: true, date: '2026-12-23 10:39:14', reference: 'Physical Inventory', quantity_product_uom: 0, location_id: SS3, location_dest_id: AJUST }),
    L({ date: '2026-12-24 07:40:00', reference: '#02290', quantity_product_uom: 40, location_id: SS3, location_dest_id: LAC }),
    L({ date: '2026-12-23 13:03:00', reference: 'SH2612-04499', quantity_product_uom: 20, location_id: SS3, location_dest_id: CLIENTS, picking_partner_id: [71, 'ITALIAN <ORIGINAL>'] }),
    L({ date: '2026-12-24 07:36:00', reference: 'RCP2612-03100', quantity_product_uom: 500, location_id: FOURN, location_dest_id: SS3, picking_partner_id: [40, 'LARPLAST'] }),
    L({ state: 'assigned', date: '2026-12-24 06:30:00', reference: '#02296', quantity_product_uom: 10, location_id: SS3, location_dest_id: LAC }),
    L({ product_id: [105, 'F'], date: '2026-12-24 08:00:00', reference: 'SH-AUTRE-ARTICLE', quantity_product_uom: 7, location_id: SS3, location_dest_id: CLIENTS }),
    L({ date: '2026-12-24 08:10:00', reference: 'SH-AUTRE-LIEU', quantity_product_uom: 8, location_id: [5, 'SS1'], location_dest_id: CLIENTS }),
    L({ state: 'cancel', date: '2026-12-24 08:20:00', reference: 'SH-ANNULE', quantity_product_uom: 9, location_id: SS3, location_dest_id: CLIENTS })
  ];
}
const ecart = (g, q, qui) => { (qui || g.riadh)('cc_compter', { loc: 19, pid: 104, q }); ok((qui || g.riadh)('cc_compter', { loc: 19, pid: 104, q })); return g.mails[g.mails.length - 1].htmlBody; };
const cellules = (h) => [...h.matchAll(/<tr>(.*?)<\/tr>/g)].map((x) => [...x[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((y) => y[1].replace(/<[^>]+>/g, '')));

test('mail d\'alerte : dernier comptage appliqué, mouvements validés depuis (dans l\'ordre, avec leur sens), documents en cours et piste', () => {
  const g = monter(); histoire(g);
  const h = ecart(g, 4990);
  assert.match(h, /Pour l'investigation/);
  assert.match(h, /Dernier comptage appliqué dans Odoo : le [^.<]*2026-12-23[^.<]*, sans écart\./);
  assert.match(h, /Depuis, 3 mouvements validés : 500 unités entrées, 60 unités sorties\./);
  const t = cellules(h).filter((l) => l.length === 4);
  assert.deepEqual(t.map((l) => l.slice(1)), [['Document', 'Client, fournisseur ou emplacement', 'Quantité'],
    ['SH2612-04499', 'ITALIAN &lt;ORIGINAL&gt;', '−20'], ['RCP2612-03100', 'LARPLAST', '+500'], ['#02290', 'LAC/SHOWROOM LAC', '−40']]);
  ['SH-TROP-VIEUX', 'SH-AUTRE-ARTICLE', 'SH-AUTRE-LIEU', 'SH-ANNULE', 'Correction'].forEach((x) => assert.ok(!h.includes(x), x + ' ne doit pas être cité'));
  assert.match(h, /En cours, pas encore validé dans Odoo/); assert.match(h, /<b>#02296<\/b>, vers LAC\/SHOWROOM LAC : <b>10 unités<\/b> à sortir/);
  assert.match(h, /Piste :<\/b> l'écart est égal à la quantité de #02296\. Si cette marchandise a déjà quitté l'emplacement, l'écart disparaîtra quand ce document sera validé\./);
});

test('mail d\'alerte : pas de piste quand l\'écart ne correspond à aucun document en cours, ni dans le mauvais sens', () => {
  const g = monter(); histoire(g);
  assert.doesNotMatch(ecart(g, 4993), /Piste/);
  assert.doesNotMatch(ecart(g, 5010, g.louay), /Piste/, 'surplus de 10 : le transfert sortant n\'explique rien');
  // Deux sorties en cours (10 et 5) : un manque de 12 n'est égal ni à l'une, ni à l'autre, ni à leur total.
  g.odoo.lignesCible.push(L({ state: 'assigned', date: '2026-12-24 09:00:00', reference: 'SH2612-04600', quantity_product_uom: 5, location_id: SS3, location_dest_id: CLIENTS, picking_partner_id: [72, 'PERI PERI'] }));
  const h = ecart(g, 4988); assert.match(h, /#02296/); assert.match(h, /SH2612-04600/); assert.doesNotMatch(h, /Piste/);
  // Une entrée en cours de 250 : un surplus de 235 (250 moins les deux sorties) ne donne pas de piste, les sens ne se mélangent pas.
  g.odoo.lignesCible.push(L({ state: 'assigned', date: '2026-12-24 09:30:00', reference: 'RCP2612-03200', quantity_product_uom: 250, location_id: FOURN, location_dest_id: SS3, picking_partner_id: [40, 'LARPLAST'] }));
  assert.doesNotMatch(ecart(g, 5235, g.louay), /Piste/);
});

test('mail d\'alerte : piste sur le total de plusieurs documents en cours, et sur une entrée en cours pour un surplus', () => {
  const g = monter(); histoire(g);
  g.odoo.lignesCible.push(L({ state: 'partially_available', date: '2026-12-24 09:00:00', reference: 'SH2612-04600', quantity_product_uom: 5, location_id: SS3, location_dest_id: CLIENTS, picking_partner_id: [72, 'PERI PERI'] }));
  assert.match(ecart(g, 4985), /Piste :<\/b> l'écart est égal au total des sorties en cours \(#02296, SH2612-04600\)/);
  g.odoo.lignesCible.push(L({ state: 'assigned', date: '2026-12-24 09:30:00', reference: 'RCP2612-03200', quantity_product_uom: 250, location_id: FOURN, location_dest_id: SS3, picking_partner_id: [40, 'LARPLAST'] }));
  const h = ecart(g, 5250, g.louay);
  assert.match(h, /<b>RCP2612-03200<\/b>, de LARPLAST : <b>250 unités<\/b> à entrer/);
  assert.match(h, /Piste :<\/b> l'écart est égal à la quantité de RCP2612-03200\. Si cette marchandise est déjà rangée dans l'emplacement, l'écart disparaîtra quand ce document sera validé\./);
});

test('mail d\'alerte : dernier comptage avec écart, aucun comptage connu (30 derniers jours), rien depuis, rien en cours', () => {
  const g = monter(); histoire(g);
  g.odoo.lignesCible = g.odoo.lignesCible.filter((x) => x.reference === 'Correction');
  let h = ecart(g, 4990);
  assert.match(h, /Dernier comptage appliqué dans Odoo : le [^.<]*2026-11-14[^.<]*, avec un écart de −30\./);
  assert.match(h, /Depuis, aucun mouvement validé\./); assert.match(h, /Aucun document en cours/);
  g.odoo.lignesCible = [L({ date: new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 19).replace('T', ' '), reference: 'SH-40-JOURS', quantity_product_uom: 1, location_id: SS3, location_dest_id: CLIENTS }),
    L({ date: new Date(Date.now() - 5 * 86400000).toISOString().slice(0, 19).replace('T', ' '), reference: 'SH-5-JOURS', quantity_product_uom: 2, location_id: SS3, location_dest_id: CLIENTS })];
  h = ecart(g, 4990, g.louay);
  assert.match(h, /Aucun comptage appliqué trouvé dans Odoo pour cet article à cet emplacement\. Sur les 30 derniers jours, 1 mouvement validé : 2 unités sorties\./);
  assert.ok(h.includes('SH-5-JOURS') && !h.includes('SH-40-JOURS'));
});

test('mail d\'alerte : longue histoire raccourcie aux 40 derniers mouvements, totaux sur tous', () => {
  const g = monter();
  g.odoo.lignesCible = [L({ inventaire: true, date: '2026-12-01 08:00:00', reference: 'Inv', quantity_product_uom: 0, location_id: SS3, location_dest_id: AJUST })];
  for (let i = 1; i <= 45; i++) g.odoo.lignesCible.push(L({ date: '2026-12-02 08:' + String(i).padStart(2, '0') + ':00', reference: 'BL-' + String(i).padStart(2, '0'), quantity_product_uom: 1, location_id: SS3, location_dest_id: CLIENTS }));
  const h = ecart(g, 4990);
  assert.match(h, /Depuis, 45 mouvements validés : 45 unités sorties \(les 40 derniers ci-dessous\)\./);
  assert.ok(!h.includes('BL-05') && h.includes('BL-06') && h.includes('BL-45'));
  assert.ok(h.indexOf('BL-06') < h.indexOf('BL-45'), 'du plus ancien au plus récent');
});

test('mail d\'alerte : si Odoo refuse l\'historique, l\'alerte part quand même et le dit ; le mail de confirmation ne cherche pas l\'historique', () => {
  const g = monter(); histoire(g); g.odoo.pasMouvements = true;
  const h = ecart(g, 4990);
  assert.match(h, /Écart confirmé/); assert.match(h, /L'historique des mouvements n'a pas pu être lu dans Odoo \(.*Accès refusé.*\)/);
  ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5000 }));
  assert.doesNotMatch(g.mails[1].htmlBody, /investigation|historique/i);
});

/* ===== Accueil du téléphone et page admin ===== */
const J = (x) => JSON.parse(JSON.stringify(x));

test('accueil : chaque site reçoit ses emplacements de comptage ciblé et le mode', () => {
  const g = monter();
  // « dans » finit la consigne du téléphone : « Compte tout ce qu'il y a de cet article dans … ».
  assert.deepEqual(J(ok(g.riadh('accueil')).cible), { essai: true, lieux: [{ id: 19, nom: 'SS3 Central', dans: 'le SS3 Central' }] });
  assert.deepEqual(J(ok(g.houda('accueil')).cible), { essai: true, lieux: [{ id: 21, nom: 'Magasin Lac', dans: 'le magasin Lac, sauf INSSPA' }, { id: 31, nom: 'INSSPA', dans: 'le stock INSSPA' }] });
  g.setReglage_('cc_mode', 'reel');
  assert.equal(g.riadh('accueil').cible.essai, false); assert.equal(g.houda('accueil').cible.essai, false);
});

test('page admin : ESSAI au départ, bascule en RÉEL et retour, derniers comptages du plus récent au plus ancien', () => {
  const g = monter(), k = g.props.ADMIN_KEY;
  assert.deepEqual(J(g.adminCc(k)), { mode: 'essai', liste: [] });
  ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5000 }));
  g.riadh('cc_compter', { loc: 19, pid: 105, q: 1990 }); ok(g.riadh('cc_compter', { loc: 19, pid: 105, q: 1995, note: 'sac percé' }));
  g.houda('cc_compter', { loc: 21, pid: 104, q: 400 });   // premier comptage laissé sans suite
  const a = J(g.adminCc(k));
  assert.deepEqual(a.liste.map((x) => [x.ref, x.lieu, x.statut, x.q1, x.q, x.odoo_q, x.ecart, x.mode]), [['REF-E', 'Magasin Lac', 'attente', 400, null, null, null, 'essai'],
    ['REF-F', 'SS3 Central', 'ecart', 1990, 1995, 2000, -5, 'essai'], ['REF-E', 'SS3 Central', 'conforme', null, 5000, 5000, 0, 'essai']]);
  assert.match(a.liste[1].par, /Riadh/); assert.equal(a.liste[1].note, 'sac percé'); assert.ok(a.liste[0].date && a.liste[2].date);
  assert.equal(g.adminCcAction(k, 'mode', 'reel').mode, 'reel'); assert.equal(g.reglage_('cc_mode'), 'reel');
  assert.equal(g.adminCcAction(k, 'mode', 'essai').mode, 'essai');
  assert.throws(() => g.adminCcAction(k, 'mode', 'nimporte'), /Action inconnue/);
  assert.throws(() => g.adminCc('mauvaise-cle')); assert.throws(() => g.adminCcAction('mauvaise-cle', 'mode', 'reel')); assert.equal(g.reglage_('cc_mode'), 'essai');
});

test('page admin : le comptage ciblé passe par la même porte que le reste (clé et code PIN)', () => {
  const g = monter(), k = g.props.ADMIN_KEY;
  assert.equal(g.appel({ action: 'admin', fn: 'cc', k }).erreur, 'PIN_REQUIS');
  const j = g.appel({ action: 'admin', fn: 'pinEntrer', k, pin: '1234' }).v.jeton;
  assert.equal(g.appel({ action: 'admin', fn: 'cc', k, j }).v.mode, 'essai');
  assert.equal(g.appel({ action: 'admin', fn: 'ccAction', k, j, args: ['mode', 'reel'] }).v.mode, 'reel');
});

test('passage en RÉEL : un premier comptage fait en ESSAI ne sert pas de premier comptage en RÉEL', () => {
  const g = monter();
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 4990 })).recompter, true);
  g.setReglage_('cc_mode', 'reel');
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 4990 })).recompter, true);
  assert.equal(g.odoo.ecritures.length, 0);
});

test('le téléphone sait où est partie la quantité, sans rien apprendre du stock : essai, envoyée, rien à envoyer, anomalie', () => {
  let g = monter();
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5000 })).odoo, 'essai');
  g = monter('reel');
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5000 })).odoo, 'envoye');
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 101, q: 0, zero: true })).odoo, 'rien');
  g.riadh('cc_compter', { loc: 19, pid: 105, q: 1990 });
  const r = ok(g.riadh('cc_compter', { loc: 19, pid: 105, q: 1990 }));
  assert.deepEqual([r.conforme, r.odoo], [false, 'envoye']);
  g = monter('reel'); g.odoo.ignorerEcritures = true;
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 5000 })).odoo, 'anomalie');
  assert.deepEqual(Object.keys(ok(g.riadh('cc_compter', { loc: 19, pid: 105, q: 2000 }))).sort(), ['conforme', 'essai', 'mail', 'odoo', 'ok', 'q', 'q1']);
});

test('réponse perdue en route : le même envoi répété ne compte pas pour un deuxième comptage, et ne renvoie ni mail ni écriture', () => {
  const g = monter('reel');
  // Premier comptage en écart, envoyé deux fois (le téléphone n'a pas reçu la réponse) : toujours « recompte », un seul premier comptage gardé.
  assert.deepEqual(ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 4990, cle: 'a1' })), { ok: true, recompter: true });
  assert.deepEqual(ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 4990, cle: 'a1' })), { ok: true, recompter: true });
  assert.deepEqual(g.lire_('ComptagesCibles').map((x) => x.statut), ['attente']); assert.equal(g.mails.length, 0); assert.equal(g.odoo.ecritures.length, 0);
  // Deuxième comptage, envoyé deux fois : même réponse, un seul mail, une seule écriture dans Odoo.
  const r = ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 4985, cle: 'a2' })), ecrit = g.odoo.ecritures.length;
  assert.deepEqual([r.conforme, r.q1, r.q, r.odoo, r.mail], [false, 4990, 4985, 'envoye', true]); assert.ok(ecrit > 0);
  assert.deepEqual(ok(g.riadh('cc_compter', { loc: 19, pid: 104, q: 4985, cle: 'a2' })), r);
  assert.equal(g.mails.length, 1); assert.equal(g.odoo.ecritures.length, ecrit); assert.deepEqual(g.lire_('ComptagesCibles').map((x) => x.statut), ['ecart']);
  // Comptage conforme répété : une seule ligne, un seul mail. Le mail en échec reste signalé au téléphone.
  g.MailApp.sendEmail = () => { throw new Error('quota dépassé'); };
  const c = ok(g.riadh('cc_compter', { loc: 19, pid: 105, q: 2000, cle: 'b1' }));
  assert.deepEqual([c.conforme, c.q1, c.mail], [true, null, false]);
  assert.deepEqual(ok(g.riadh('cc_compter', { loc: 19, pid: 105, q: 2000, cle: 'b1' })), c);
  assert.equal(g.lire_('ComptagesCibles').length, 2);
  // La clé d'un collègue ne sert à personne d'autre, et un nouvel envoi (autre clé) est un nouveau comptage.
  assert.deepEqual(ok(g.louay('cc_compter', { loc: 19, pid: 105, q: 1990, cle: 'b1' })), { ok: true, recompter: true });
  assert.equal(ok(g.riadh('cc_compter', { loc: 19, pid: 105, q: 2000, cle: 'b2' })).conforme, true); assert.equal(g.lire_('ComptagesCibles').length, 4);
});
