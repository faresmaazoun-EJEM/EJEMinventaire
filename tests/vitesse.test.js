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
