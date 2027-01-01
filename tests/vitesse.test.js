// Vitesse du relais : connexion Odoo gardée, réglages lus une fois par appel, écritures groupées, connexions expirées retirées.
const test = require('node:test');
const assert = require('node:assert');
const google = require('./google-simule');

const MAIL = 'depot.ejem@gmail.com';
function pret() {
  const g = google(); g.installer();
  const jeton = g.appel({ action: 'connexion', email: MAIL, pin: '11111111' }).jeton;
  return { g, jeton };
}
const photos = (g, jeton) => g.appel({ action: 'photos', jeton, pids: [100] });

test('Odoo : une seule connexion pour toutes les actions (identifiant gardé)', () => {
  const { g, jeton } = pret();
  const avant = g.odoo.connexions;
  assert.equal(photos(g, jeton).ok, true);
  assert.equal(g.appel({ action: 'demarrer', jeton, emplacement: 'SS1', zone: 'A' }).ok, true);
  assert.equal(photos(g, jeton).ok, true);
  assert.equal(g.odoo.connexions - avant, 0, 'aucune nouvelle connexion Odoo : l’identifiant est gardé d’un appel à l’autre');
  assert.equal(g.odoo.connexions, 1, 'une seule connexion depuis l’installation');
});

test('Odoo : identifiant gardé d’un compte qui n’existe plus (compte recréé) : une vraie connexion, puis l’appel repart une seule fois', () => {
  const { g, jeton } = pret();
  g.odoo.uid = 77;
  const avant = g.odoo.connexions, lus = g.odoo.appels.length;
  assert.equal(photos(g, jeton).ok, true);
  assert.equal(g.odoo.connexions - avant, 1);
  assert.equal(g.odoo.appels.length - lus, 1, 'la lecture n’est faite qu’une fois');
  assert.equal(photos(g, jeton).ok, true);
  assert.equal(g.odoo.connexions - avant, 1, 'le nouvel identifiant est gardé à son tour');
});

test('Odoo : clé refusée : même message qu’avant, rien n’est lu ni écrit', () => {
  const { g, jeton } = pret();
  g.odoo.cleRefusee = true;
  const lus = g.odoo.appels.length;
  assert.match(photos(g, jeton).erreur, /Connexion Odoo refusée : vérifier ODOO_LOGIN et ODOO_KEY/);
  assert.equal(g.odoo.appels.length, lus);
  g.odoo.cleRefusee = false;
  assert.equal(photos(g, jeton).ok, true, 'la clé revenue, tout repart sans intervention');
});

test('Odoo : clé refusée alors que l’identifiant est gardé : une reconnexion, puis le même message qu’avant', () => {
  const { g, jeton } = pret();
  assert.equal(photos(g, jeton).ok, true);
  g.odoo.cleRefusee = true;
  const avant = g.odoo.connexions, lus = g.odoo.appels.length;
  assert.match(photos(g, jeton).erreur, /Connexion Odoo refusée : vérifier ODOO_LOGIN et ODOO_KEY/);
  assert.equal(g.odoo.connexions - avant, 1);
  assert.equal(g.odoo.appels.length, lus);
  assert.equal(g.cache.odoo_uid_v1, undefined, 'l’identifiant gardé est oublié');
});

test('Odoo : un autre enregistrement introuvable n’est pas pris pour un identifiant perdu (ni reconnexion, ni rejeu)', () => {
  const { g, jeton } = pret();
  assert.equal(photos(g, jeton).ok, true);
  const avant = g.odoo.connexions;
  let n = 0;
  g.odoo.execute = () => { n++; const e = new Error('Odoo Server Error'); e.data = { name: 'odoo.exceptions.MissingError', message: 'Record does not exist or has been deleted.\n(Record: stock.quant(5,), User: 13)' }; throw e; };
  assert.match(photos(g, jeton).erreur, /Record does not exist/);
  assert.equal(n, 1);
  assert.equal(g.odoo.connexions, avant);
});

test('Odoo : une erreur ordinaire n’est jamais rejouée (pas de double écriture)', () => {
  const { g, jeton } = pret();
  let n = 0; g.odoo.execute = () => { n++; throw new Error('panne Odoo'); };
  assert.match(photos(g, jeton).erreur, /panne Odoo/);
  assert.equal(n, 1);
});

test('réglages Odoo : lus une seule fois par appel, relus à l’appel suivant', () => {
  const { g } = pret();
  g.neuf(); g.compte.props = 0;
  const c = g.cfg_(); g.cfg_(); g.cfgSans_(); g.cfg_();
  assert.equal(g.compte.props, 1, 'une seule lecture des propriétés pour tout l’appel');
  c.key = 'abîmée';
  assert.notEqual(g.cfg_().key, 'abîmée', 'modifier l’objet rendu ne change pas les réglages gardés');
  g.props.ODOO_KEY = 'nouvelle'; g.neuf();
  assert.equal(g.cfg_().key, 'nouvelle');
  delete g.props.ODOO_KEY; g.neuf();
  assert.throws(() => g.cfg_(), /Clé API Odoo absente/);
  assert.equal(g.cfgSans_().key, null);
});

test('nouvelle clé collée dans l’admin : la suite du même appel utilise déjà la nouvelle clé', () => {
  const { g, jeton } = pret(); g.props.ADMIN_KEY = 'K';
  const j = g.pinAdminEntrer_('4821').jeton;   // code PIN de la page admin
  g.neuf();
  g.adminAppel_({ fn: 'cle', k: 'K', j, args: [{ key: 'nouvelle', login: 'autre@ejem.tn' }] });
  assert.equal(g.cfg_().key, 'nouvelle');
  assert.equal(g.cfg_().login, 'autre@ejem.tn');
  assert.equal(g.cache.odoo_uid_v1, undefined, 'l’identifiant gardé est oublié');
  assert.equal(photos(g, jeton).ok, true);
});

test('majLigne_ : une écriture par suite de colonnes voisines, seules les cellules modifiées sont écrites', () => {
  const { g } = pret();
  g.ajouter_('Inventaires', { id: 'INV-T', emplacement: 'SS1', nom: 'Riadh', statut: 'en_cours', attendu: '4' });
  const t = g.feuilles.Inventaires.d[0], col = (k) => t.indexOf(k) + 1, rang = g.feuilles.Inventaires.d.length;
  g.ecrits.length = 0;
  assert.equal(g.majLigne_('Inventaires', 'id', 'INV-T', { odoo: 'ok', statut: 'termine', fin: 'F', debut: 'D', maj: 'M', recap: '{"a":1}', pdf_id: null, erreur: undefined }), true);
  assert.deepEqual(g.ecrits.map((e) => [e.nom, e.r, e.c, e.n]), [
    ['Inventaires', rang, col('statut'), 4],     // statut, debut, fin, maj
    ['Inventaires', rang, col('recap'), 4]       // recap, pdf_id, odoo, erreur
  ]);
  const l = g.lire_('Inventaires').find((i) => i.id === 'INV-T');
  assert.deepEqual([l.statut, l.debut, l.fin, l.maj, l.recap, l.pdf_id, l.odoo, l.erreur], ['termine', 'D', 'F', 'M', '{"a":1}', '', 'ok', '']);
  assert.deepEqual([l.emplacement, l.nom, l.attendu], ['SS1', 'Riadh', '4'], 'les autres cellules ne sont pas touchées');
  // Une seule cellule, puis des cellules éloignées.
  g.ecrits.length = 0; g.majLigne_('Inventaires', 'id', 'INV-T', { maj: 'M2' });
  assert.deepEqual(g.ecrits.map((e) => [e.c, e.n]), [[col('maj'), 1]]);
  g.ecrits.length = 0; g.majLigne_('Inventaires', 'id', 'INV-T', { nom: 'Louay', zones: '["A"]' });
  assert.deepEqual(g.ecrits.map((e) => [e.c, e.n]), [[col('nom'), 1], [col('zones'), 1]]);
  // Ligne absente : rien n’est écrit.
  g.ecrits.length = 0;
  assert.equal(g.majLigne_('Inventaires', 'id', 'INCONNU', { statut: 'x' }), false);
  assert.equal(g.ecrits.length, 0);
  // Champ inconnu : la colonne est créée en bout d’onglet, puis écrite.
  const n = t.length;
  assert.equal(g.majLigne_('Inventaires', 'id', 'INV-T', { nouveau_champ: 'v' }), true);
  assert.equal(g.feuilles.Inventaires.d[0][n], 'nouveau_champ');
  assert.equal(g.lire_('Inventaires').find((i) => i.id === 'INV-T').nouveau_champ, 'v');
});

test('fin d’inventaire : moins d’écritures qu’avant dans le classeur', () => {
  const { g, jeton } = pret();
  const d = g.appel({ action: 'demarrer', jeton, emplacement: 'SS2BIS', zone: 'Bloc' });
  assert.equal(d.ok, true);
  const f = g.appel({ action: 'finir_zone', jeton, part_id: d.inventaire.part_id, comptes: {} });
  assert.equal(f.ok, true);
  g.ecrits.length = 0;
  const r = g.appel({ action: 'terminer', jeton, inventaire_id: d.inventaire.id });
  assert.equal(r.ok, true, r.erreur);
  assert.ok(g.ecrits.length <= 8, 'écritures pour terminer : ' + g.ecrits.length + ' (15 avant)');
});

test('connexions expirées retirées de l’onglet « Sessions », les autres gardées', () => {
  const { g, jeton } = pret();
  const louay = g.appel({ action: 'connexion', email: MAIL, pin: '22222222' }).jeton;
  const vieux = g.appel({ action: 'connexion', email: MAIL, pin: '11111111' }).jeton;
  const illisible = g.appel({ action: 'connexion', email: MAIL, pin: '11111111' }).jeton;
  g.majLigne_('Sessions', 'jeton', vieux, { expire: new Date(Date.now() - 60000).toISOString() });
  g.majLigne_('Sessions', 'jeton', louay, { expire: '2000-01-01T00:00:00.000Z' });   // « Déconnecter » de la page admin
  g.majLigne_('Sessions', 'jeton', illisible, { expire: 'pas une date' });
  assert.equal(g.lire_('Sessions').length, 4);
  assert.equal(g.purgerSessions_(), 2);
  assert.deepEqual(g.lire_('Sessions').map((s) => s.jeton), [jeton, illisible], 'une date illisible est gardée : cette connexion est encore acceptée');
  assert.equal(g.appel({ action: 'accueil', jeton }).ok, true);
  assert.equal(g.appel({ action: 'accueil', jeton: vieux }).erreur, 'SESSION');
  assert.equal(g.appel({ action: 'accueil', jeton: louay }).erreur, 'SESSION');
  assert.equal(g.purgerSessions_(), 0);
  assert.equal(g.lire_('Sessions').length, 2);
});

test('le passage quotidien de 7 h retire les connexions expirées', () => {
  const { g, jeton } = pret();
  const vieux = g.appel({ action: 'connexion', email: MAIL, pin: '22222222' }).jeton;
  g.majLigne_('Sessions', 'jeton', vieux, { expire: '2000-01-01T00:00:00.000Z' });
  g.haccpQuotidien('2026-12-19T06:00:00Z');
  assert.deepEqual(g.lire_('Sessions').map((s) => s.jeton), [jeton]);
});

/* ---------- Lot 2 : verrou compté, connexion et réglages gardés, lectures Odoo en même temps ---------- */

const demarrer = (g, jeton) => g.appel({ action: 'demarrer', jeton, emplacement: 'SS1', zone: 'A' });
/** Joue l'appel d'un autre téléphone au milieu d'un appel (chaque exécution Apps Script a sa propre mémoire). */
function autreTelephone(g, f) { const m = { ...g.MEMO_ }; const r = f(); Object.assign(g.MEMO_, m); return r; }

test('verrou : deux magasiniers démarrent la même zone au même instant : un seul la prend, une seule ligne', () => {
  const { g, jeton } = pret();
  const louay = g.appel({ action: 'connexion', email: MAIL, pin: '22222222' }).jeton;
  let prises = 0, dedans = false, second = null;
  // Louay appuie dès que le verrou est libre, juste avant que Riadh le reprenne pour écrire sa zone.
  g.verrou.avantPrise = () => { if (dedans || ++prises < 2) return; dedans = true; second = autreTelephone(g, () => demarrer(g, louay)); dedans = false; };
  const premier = demarrer(g, jeton);
  g.verrou.avantPrise = null;
  if (!second) second = demarrer(g, louay);
  assert.equal(premier.ok, true, premier.erreur);
  assert.match(second.erreur || '', /en cours de comptage par Riadh/);
  assert.equal(g.lire_('Parts').filter((p) => p.zone === 'A').length, 1);
  assert.equal(g.lire_('Inventaires').length, 1);
  assert.equal(g.verrou.pris, false, 'le verrou est rendu à la fin');
});

test('verrou : rendu une seule fois, à la fin, après l’envoi des écritures ; rendu aussi après une erreur', () => {
  const { g } = pret(); g.neuf();
  let envois = 0; g.SpreadsheetApp.flush = () => { envois++; assert.equal(g.verrou.pris, true, 'écritures envoyées pendant que le verrou est tenu'); };
  const v = g.verrou_();
  g.ajouter_('Parts', { id: 'P1', zone: 'A' });
  g.majLigne_('Parts', 'id', 'P1', { zone: 'B' });
  assert.equal(g.supprimerLigne_('Parts', 'id', 'P1'), true);
  assert.equal(g.verrou.pris, true, 'encore tenu après trois écritures');
  assert.equal(envois, 0);
  v.releaseLock();
  assert.equal(g.verrou.pris, false);
  assert.equal(envois, 1);
  assert.throws(() => { const w = g.verrou_(); try { throw new Error('panne'); } finally { w.releaseLock(); } }, /panne/);
  assert.equal(g.verrou.pris, false);
});

test('ligne supprimée au même moment : l’enregistrement d’une zone ne tombe pas sur la zone d’à côté', () => {
  const { g } = pret(); g.neuf();
  let pris = 0; const v0 = g.LockService.getScriptLock;
  g.LockService.getScriptLock = () => { const v = v0(); return { waitLock: () => { pris++; v.waitLock(); }, releaseLock: () => v.releaseLock() }; };
  g.ajouter_('Parts', { id: 'P1' }); pris = 0;
  g.majLigne_('Parts', 'id', 'P1', { zone: 'A' });
  assert.equal(pris, 1, 'Parts : une ligne peut y être supprimée, l’écriture prend le verrou');
  g.majLigne_('Inventaires', 'id', 'rien', { zones: '' });
  assert.equal(pris, 1, 'Inventaires : jamais de ligne supprimée, pas de verrou');
});

test('connexion et réglages gardés : le deuxième appel ne lit plus la feuille', () => {
  const { g, jeton } = pret();
  photos(g, jeton);
  const lus = g.compte.lectures, ouverts = g.compte.ouvertures;
  assert.equal(photos(g, jeton).ok, true);
  assert.equal(g.compte.lectures - lus, 0);
  assert.equal(g.compte.ouvertures - ouverts, 0, 'le classeur n’est même pas ouvert');
  const garde = Object.keys(g.cache).filter((k) => k.startsWith('session_')).map((k) => g.cache[k]).join('');
  assert.ok(garde.includes('Riadh'));
  assert.ok(!/pin_hash|"sel"/.test(garde), 'le code PIN brouillé n’est jamais gardé');
});

test('connexion gardée : téléphone déconnecté, personne désactivée ou connexion expirée = refusés tout de suite', () => {
  const { g, jeton } = pret(); photos(g, jeton);
  const louay = g.appel({ action: 'connexion', email: MAIL, pin: '22222222' }).jeton; photos(g, louay);
  g.neuf(); g.majLigne_('Magasiniers', 'nom', 'Louay Ben Hareb', { actif: 'non' });
  assert.equal(photos(g, louay).erreur, 'SESSION');
  assert.equal(photos(g, jeton).ok, true);
  g.neuf(); g.majLigne_('Sessions', 'jeton', jeton, { expire: '2000-01-01T00:00:00.000Z' });
  assert.equal(photos(g, jeton).erreur, 'SESSION');
  // Expirée pendant qu’elle est gardée, sans aucune écriture dans la feuille.
  const j = g.appel({ action: 'connexion', email: MAIL, pin: '11111111' }).jeton; photos(g, j);
  const k = 'session_' + j, x = JSON.parse(g.cache[k]); x.d.expire = new Date(Date.now() - 1000).toISOString(); g.cache[k] = JSON.stringify(x);
  assert.equal(photos(g, j).erreur, 'SESSION');
});

test('réglages gardés : un changement dans l’admin compte dès l’appel suivant', () => {
  const { g, jeton } = pret();
  assert.equal(g.appel({ action: 'accueil', jeton }).essai, true);
  g.neuf(); g.setReglage_('mode', 'reel');
  assert.equal(g.appel({ action: 'accueil', jeton }).essai, false);
  g.neuf(); g.setReglage_('mode', 'essai');
  assert.equal(g.appel({ action: 'accueil', jeton }).essai, true);
});

test('réglages gardés : si quelqu’un écrit pendant la lecture, l’ancienne valeur n’est pas gardée', () => {
  const { g } = pret(); g.setReglage_('mode', 'essai'); g.neuf();
  const f = g.feuilles.Reglages, lire = f.getDataRange; let fait = false;
  f.getDataRange = () => { const v = lire().getValues(); return { getValues: () => {
    if (!fait) { fait = true; autreTelephone(g, () => { g.neuf(); g.setReglage_('mode', 'reel'); }); }
    return v;
  } }; };
  g.essai_();   // lit l’ancienne feuille pendant que l’admin passe en réel
  g.neuf();
  assert.equal(g.essai_(), false);
});

test('mémoire de Google en panne : tout marche, en relisant la feuille', () => {
  const { g, jeton } = pret();
  g.CacheService.getScriptCache = () => ({ get() { return null; }, getAll() { throw new Error('panne'); }, put() { throw new Error('panne'); }, remove() {} });
  assert.equal(photos(g, jeton).ok, true);
  g.neuf(); g.setReglage_('mode', 'reel'); g.neuf();
  assert.equal(g.essai_(), false);
});

test('lot Odoo : une seule attente, réponses dans l’ordre, chaque erreur ressort là où elle sert', () => {
  const { g } = pret(); g.neuf();
  const avant = g.compte.allers;
  const l = g.odooLot_([['product.product', 'read', [[100]], {}], null, ['modele.inconnu', 'read', [[1]], {}], ['uom.uom', 'read', [[35]], {}]]);
  assert.equal(g.compte.allers - avant, 1);
  assert.equal(g.lu_(l[0])[0].default_code, 'REF-A');
  assert.equal(g.lu_(l[1]).length, 0);
  assert.throws(() => g.lu_(l[2]), /modele.inconnu/);
  assert.equal(g.lu_(l[3])[0].factor, 1000);
  assert.equal(g.odooLot_([null]).length, 1);
  assert.equal(g.compte.allers - avant, 1, 'rien à demander : Odoo n’est pas appelé');
});

test('lot Odoo : lectures seulement ; une écriture est refusée avant tout envoi', () => {
  const { g } = pret(); g.neuf();
  const avant = g.compte.allers;
  assert.throws(() => g.odooLot_([['product.product', 'read', [[100]], {}], ['stock.quant', 'write', [[900], { inventory_quantity: 1 }], {}]]), /interdite dans un lot/);
  assert.equal(g.compte.allers, avant);
  assert.equal(g.odoo.ecritures.length, 0);
});

test('lot Odoo : identifiant gardé perdu : une reconnexion, puis le lot repart une seule fois', () => {
  const { g, jeton } = pret(); photos(g, jeton);
  g.odoo.uid = 77; const c = g.odoo.connexions;
  assert.equal(g.appel({ action: 'bl_ouvrir', jeton, bl_id: 500 }).ok, true);
  assert.equal(g.odoo.connexions - c, 1);
  g.odoo.cleRefusee = true;
  assert.match(g.appel({ action: 'bl_ouvrir', jeton, bl_id: 500 }).erreur, /Connexion Odoo refusée/);
});

test('comptage ciblé : coût interdit au compte Odoo : l’article est relu sans le coût, comme avant', () => {
  const { g } = pret(); g.neuf();
  const ex = g.odoo.execute;
  g.odoo.execute = (m, me, a, kw) => { if (m === 'product.product' && kw.fields.includes('standard_price')) throw new Error('accès refusé'); return ex(m, me, a, kw); };
  const x = g.odooLot_([g.demArticles_([104])])[0];
  assert.equal(g.articlesLus_(x, [104])[104].ref, 'REF-E');
});

test('attentes d’Odoo par action, à ne pas laisser remonter', () => {
  const { g, jeton } = pret(); photos(g, jeton);
  const n = (q) => { const a = g.compte.allers; const r = g.appel({ jeton, ...q }); assert.equal(r.ok, true, r.erreur); return g.compte.allers - a; };
  assert.equal(n({ action: 'demarrer', emplacement: 'SS1', zone: 'A' }), 2);       // 5 avant
  assert.equal(n({ action: 'bl_ouvrir', bl_id: 500 }), 3);                          // 6 avant
  assert.equal(n({ action: 'bl_ouvrir', bl_id: 700 }), 3);                          // 7 avant (transfert vers le Lac)
  assert.equal(n({ action: 'verifier', code: '6191111111111' }), 3);                // 6 avant
  assert.equal(n({ action: 'ss3_ref' }), 2);                                        // 4 avant
});

/* ---------- Lot 3 : accueil de janvier 2027 ---------- */

test('Accueil de janvier 2027 : une seule attente d\'Odoo pour les scores, aucune ensuite, pointages relus seulement après un pointage', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-27T12:00:00Z') });   // la connexion garde les scores du mois réel : autre mois que celui du test
  const { g, jeton } = pret(); g.HACCP_HORLOGE = '2027-01-20T09:00:00Z'; g.odoo.tickets = [];
  const ctl = (id, bl, fin, statut, lignes) => g.ajouter_('Controles', { id, bl_id: bl, bl: 'SH' + bl, nom: 'R', mode: 'reel', debut: fin, fin, statut, lignes: JSON.stringify(lignes) });
  g.odoo.pickings = [1, 2, 3, 4].map((i) => ({ id: i, name: 'SH' + i, partner_id: [i, 'CLIENT ' + i], date_done: '2027-01-0' + (3 + i) + ' 08:00:00', state: 'done', picking_type_id: 2 }));
  ctl('A', 1, '2026-12-30T08:00:00Z', 'conforme', [{ pointeU: 50, manU: 0 }]);            // BL pointé en décembre, livré en janvier
  ctl('B', 2, '2027-01-05T07:00:00Z', 'ecart', [{ pointeU: 100, manU: 100 }]); ctl('B2', 2, '2027-01-05T08:00:00Z', 'conforme', [{ pointeU: 100, manU: 25 }]);
  let lus = 0; const f = g.feuille_('Controles'), lire = f.getDataRange; f.getDataRange = () => { lus++; return lire(); };
  const accueil = () => { const a = g.compte.allers, l = lus, r = g.appel({ action: 'accueil', jeton }); assert.equal(r.ok, true, r.erreur); return { allers: g.compte.allers - a, lus: lus - l, p: r.equipe.scores.find((s) => s.k === 'pointage') }; };
  delete g.cache.occupation_v1; const un = accueil(); assert.equal(un.allers, 2, 'occupation, puis tout le reste ensemble'); assert.equal(un.lus, 1);
  assert.match(un.p.res, /2 BL pointés sur 4.*75 % scanné/);
  const deux = accueil(); assert.equal(deux.allers, 0); assert.equal(deux.lus, 0); assert.deepEqual(deux.p, un.p);
  ctl('C', 3, '2027-01-20T08:30:00Z', 'conforme', [{ pointeU: 100, manU: 0 }]);
  const trois = accueil(); assert.equal(trois.lus, 1, 'un nouveau pointage compte tout de suite'); assert.match(trois.p.res, /3 BL pointés sur 4/);
});

test('Résumé des pointages : mêmes chiffres que l\'onglet entier, transferts vers le Lac à part', () => {
  const { g } = pret();
  for (let i = 0; i < 300; i++) g.ajouter_('Controles', { id: 'c' + i, bl_id: 1000 + (i % 220), bl: i % 9 ? 'SH' + i : '#0' + i, mode: 'reel', fin: `2027-0${1 + i % 2}-${String(1 + i % 28).padStart(2, '0')}T0${i % 10}:00:00Z`, statut: i % 5 ? 'conforme' : 'ecart', lignes: JSON.stringify([{ pointeU: i, manU: i % 3 ? 0 : i + 5 }]) });
  g.neuf(); const r = g.resumeControles_('2027-01'), ctl = g.derniersControles_(), l = Object.values(ctl).filter((c) => g.moisDe_(c.fin) === '2027-01');
  assert.equal(r.debut, g.debutPointage_(ctl)); assert.deepEqual(Object.keys(r.vus).sort(), Object.keys(ctl).sort()); assert.equal(r.mois.length, l.length);
  assert.equal(r.mois.filter((x) => x[0]).length, l.filter((c) => c.statut === 'conforme').length);
  assert.equal(r.mois.reduce((s, x) => s + x[1], 0), l.reduce((s, c) => s + JSON.parse(c.lignes)[0].pointeU, 0));
});

test('Tickets d\'assistance refusés par Odoo : le reste du score est calculé', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-27T12:00:00Z') });   // la connexion garde les scores du mois réel : autre mois que celui du test
  const { g, jeton } = pret(); g.HACCP_HORLOGE = '2027-01-20T09:00:00Z'; g.odoo.pasTickets = true; g.odoo.pickings = [{ id: 1, name: 'SH1', partner_id: [1, 'CLIENT'], date_done: '2027-01-05 08:00:00', state: 'done', picking_type_id: 2 }];
  g.ajouter_('Controles', { id: 'A', bl_id: 1, bl: 'SH1', mode: 'reel', fin: '2027-01-05T07:00:00Z', statut: 'conforme', lignes: '[{"pointeU":10,"manU":0}]' });
  const p = g.appel({ action: 'accueil', jeton }).equipe.scores.find((s) => s.k === 'pointage');
  assert.notEqual(p.score, null); assert.ok(p.lignes.some((l) => l.a === 'Erreurs chez le client : –'));
});
