// Notifications EJEM Stock (OneSignal simulé) : abonnement, page Notifications et pastille, message du bureau, nouvelle version,
// rappels HACCP au contrôle qualité et rappels d'inventaire le 18 et le 24.
const test = require('node:test');
const assert = require('node:assert');
const google = require('./google-simule');

const MAIL = 'depot.ejem@gmail.com';
const ABO = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
const ok = (r) => { assert.ok(r.ok, r.erreur); return r; };

/** Riadh et Louay (magasiniers), Fares (contrôle qualité), OneSignal simulé. */
function pret(sansCles) {
  const g = google(); g.installer();
  g.props.ADMIN_KEY = 'K';
  g.HACCP_HORLOGE = '2026-12-10T09:00:00Z';
  g.adminMagasinier('K', { nom: 'Fares Maazoun', email: 'qualite@ejem.tn', pin: '9999', role: 'qualite' });
  if (!sansCles) { g.props.ONESIGNAL_APP_ID = 'app-ejem'; g.props.ONESIGNAL_KEY = 'cle-secrete'; }
  g.envois = []; g.lus = [];
  g.reponse = () => ({ id: 'notif-' + g.envois.length });
  g.onesignal = (u, o) => {
    if (u === 'https://api.onesignal.com/notifications') { g.envois.push({ corps: JSON.parse(o.payload), o }); return { getResponseCode: () => 200, getContentText: () => JSON.stringify(g.reponse()) }; }
    g.lus.push(u); return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ successful: 1 }) };
  };
  const j = (email, pin) => ok(g.appel({ action: 'connexion', email, pin })).jeton;
  return { g, riadh: j(MAIL, '11111111'), louay: j(MAIL, '22222222'), fares: j('qualite@ejem.tn', '9999') };
}

test('abonnement du téléphone, message du bureau à toute l\'équipe, page Notifications et pastille', () => {
  const { g, riadh, louay, fares } = pret();
  const acc = ok(g.appel({ action: 'accueil', jeton: riadh }));
  assert.deepEqual(acc.push, { app: 'app-ejem', id: '', nonLus: 0 });
  assert.equal(g.appel({ action: 'push', jeton: riadh, id: 'faux' }).erreur, 'Abonnement aux notifications invalide');
  ok(g.appel({ action: 'push', jeton: riadh, id: ABO[0] }));
  ok(g.appel({ action: 'push', jeton: fares, id: ABO[1] }));
  // Téléphone repris par Louay : l'abonnement ne reste qu'à lui.
  ok(g.appel({ action: 'push', jeton: louay, id: ABO[0] }));
  let m = g.adminMessages('K');
  assert.deepEqual(m.equipe.map((x) => [x.nom.split(' ')[0], x.role, x.actif]), [['Riadh', 'Magasinier', false], ['Louay', 'Magasinier', true], ['Ahmed', 'Magasinier', false], ['Fares', 'Contrôle qualité', true]]);
  assert.throws(() => g.adminMessage('K', ' '), /Écris d'abord/);
  assert.throws(() => g.adminMessage('K', 'x'.repeat(201)), /200 caractères/);
  assert.throws(() => g.adminMessage('mauvaise-cle', 'x'), /Lien d'administration invalide/);
  m = g.adminMessage('K', 'Camion conteneur demain 9 h, quai 2 libre.');
  assert.equal(g.envois.length, 1);
  const { corps, o } = g.envois[0];
  assert.equal(o.headers.Authorization, 'Key cle-secrete'); assert.equal(corps.headings.fr, 'Message du bureau');
  assert.deepEqual(corps.include_subscription_ids, [ABO[0], ABO[1]]);
  assert.match(corps.web_url, /EJEMinventaire\/#notifs$/);
  assert.deepEqual([m.messages[0].nb, m.messages[0].envoyes, m.messages[0].recus, m.messages[0].type], [4, 2, 1, 'bureau']);
  // Riadh n'a pas activé : il le voit quand même dans sa page, avec la pastille.
  assert.equal(ok(g.appel({ action: 'accueil', jeton: riadh })).push.nonLus, 1);
  const n = ok(g.appel({ action: 'notifs', jeton: riadh }));
  assert.deepEqual(n.notifs.map((x) => [x.type, x.texte]), [['bureau', 'Camion conteneur demain 9 h, quai 2 libre.']]);
  assert.equal(n.vu, '');
  assert.equal(ok(g.appel({ action: 'accueil', jeton: riadh })).push.nonLus, 0);
  // Par la porte de la page admin (lien + PIN).
  assert.equal(g.appel({ action: 'admin', fn: 'messages', k: 'K', args: [] }).erreur, 'PIN_REQUIS');
});

test('OneSignal en échec ou personne d\'abonné : le message reste dans la page, l\'admin est prévenu', () => {
  const { g, riadh } = pret();
  ok(g.appel({ action: 'push', jeton: riadh, id: ABO[0] }));
  g.reponse = () => ({ id: '', errors: ['All included players are not subscribed'] });
  assert.match(g.adminMessage('K', 'Premier').avertissement, /aucune notification n'est partie.*not subscribed/);
  assert.equal(g.adminMessages('K').equipe[0].actif, false, 'abonnement refusé : ✗');
  const avant = g.envois.length;
  assert.match(g.adminMessage('K', 'Deuxième').avertissement, /Aucun téléphone abonné/);
  assert.equal(g.envois.length, avant);
  const h = pret(true);
  ok(h.g.appel({ action: 'push', jeton: h.riadh, id: ABO[0] }));
  assert.match(h.g.adminMessage('K', 'Troisième').avertissement, /OneSignal non configuré/);
  assert.equal(h.g.adminMessages('K').configure, false);
  assert.deepEqual(ok(g.appel({ action: 'notifs', jeton: riadh })).notifs.map((x) => x.texte), ['Deuxième', 'Premier']);
});

test('nouvelle version : texte préparé, relu, annoncé une seule fois à tous', () => {
  const { g, louay } = pret();
  ok(g.appel({ action: 'push', jeton: louay, id: ABO[2] }));
  const v = g.adminMessages('K').version;
  assert.equal(v.annoncee, false); assert.equal(v.max, 300); assert.ok(v.notes.length <= 300);
  assert.throws(() => g.adminVersion('K', 'x'.repeat(301)), /300 caractères/);
  const r = g.adminVersion('K', 'Version ' + v.num + ' : cloche des notifications.');
  assert.equal(g.envois[0].corps.headings.fr, 'Nouvelle version');
  assert.equal(r.version.annoncee, true); assert.equal(r.messages[0].type, 'version');
  assert.throws(() => g.adminVersion('K', 'encore'), /déjà annoncée/);
  assert.equal(ok(g.appel({ action: 'notifs', jeton: louay })).notifs[0].type, 'version');
});

test('nouvelle version annoncée depuis l’éditeur Apps Script : texte préparé, une seule fois', () => {
  const { g, louay } = pret();
  ok(g.appel({ action: 'push', jeton: louay, id: ABO[2] }));
  const r = g.annoncerVersionEditeur();
  assert.equal(g.envois[0].corps.contents.fr, g.VERSION_NOTES);
  assert.equal(r.version.annoncee, true);
  assert.throws(() => g.annoncerVersionEditeur(), /déjà annoncée/);
});

test('rappels automatiques : HACCP au seul contrôle qualité, zones d\'inventaire le 18 et le 24, une seule fois', () => {
  const { g, riadh, louay, fares } = pret();
  [riadh, louay, fares].forEach((j, i) => ok(g.appel({ action: 'push', jeton: j, id: ABO[i] })));
  // 18 décembre : aucune zone comptée → rappel à toute l'équipe (pas de mail en plus).
  const mails = g.mails.length;
  g.haccpQuotidien('2026-12-18T06:00:00Z');
  const inv = g.envois.filter((e) => e.corps.headings.fr === 'Rappel inventaire');
  assert.equal(inv.length, 1);
  assert.deepEqual(inv[0].corps.include_subscription_ids, ABO);
  assert.match(inv[0].corps.contents.fr, /^Il reste 12 zones à compter avant le 27 : SS1 A, SS1 B/);
  assert.ok(!g.mails.slice(mails).some((x) => /zone|inventaire/i.test(x.subject)), 'pas d\'e-mail d\'inventaire en plus');
  g.haccpQuotidien('2026-12-18T09:00:00Z');
  assert.equal(g.envois.filter((e) => e.corps.headings.fr === 'Rappel inventaire').length, 1, 'une fois par jour de rappel');
  g.haccpQuotidien('2026-12-20T06:00:00Z');
  assert.equal(g.envois.filter((e) => e.corps.headings.fr === 'Rappel inventaire').length, 1, 'rien le 20');
  // Le 24 : aussi la campagne photo HACCP (31 − 24 = 7 jours) pour Fares seulement.
  g.haccpQuotidien('2026-12-24T06:00:00Z');
  const inv24 = g.envois.filter((e) => e.corps.headings.fr === 'Rappel inventaire');
  assert.equal(inv24.length, 2); assert.match(inv24[1].corps.contents.fr, /^Plus que 3 jours : il reste 12 zones/);
  const h = g.envois.filter((e) => e.corps.headings.fr === 'Rappel HACCP');
  assert.equal(h.length, 1);
  assert.deepEqual(h[0].corps.include_subscription_ids, [ABO[2]]);
  assert.match(h[0].corps.contents.fr, /^Dans 7 jours : limite de la campagne photo de décembre 2026 \(0 photos sur 24\)/);
  // Les rappels sont dans la page de la personne concernée seulement, pas dans la liste de l'admin.
  assert.deepEqual(ok(g.appel({ action: 'notifs', jeton: fares })).notifs.map((x) => x.type).sort(), ['haccp', 'inventaire', 'inventaire']);
  assert.deepEqual(ok(g.appel({ action: 'notifs', jeton: riadh })).notifs.map((x) => x.type), ['inventaire', 'inventaire']);
  assert.equal(g.adminMessages('K').messages.length, 0);
  // Passages prestataires : 7 jours avant l'échéance puis le jour du retard, une fois par échéance.
  g.etatPassages_ = (t) => ({ echeance: '2027-01-12T00:00:00.000Z', retard: false, jours: 7 });
  g.haccpQuotidien('2027-01-05T06:00:00Z');
  let p = g.envois.filter((e) => /passage/.test(e.corps.contents.fr));
  assert.equal(p.length, 2); assert.match(p[0].corps.contents.fr, /^Dans 7 jours : passage/);
  g.haccpQuotidien('2027-01-06T06:00:00Z');
  assert.equal(g.envois.filter((e) => /passage/.test(e.corps.contents.fr)).length, 2, 'pas deux fois le même rappel');
  g.etatPassages_ = (t) => ({ echeance: '2027-01-12T00:00:00.000Z', retard: true, jours: -1 });
  g.haccpQuotidien('2027-01-13T06:00:00Z');
  p = g.envois.filter((e) => /passage/.test(e.corps.contents.fr));
  assert.equal(p.length, 4); assert.match(p[3].corps.contents.fr, /^En retard : passage .* attendu le 12\/01\/2027/);
  // OneSignal injoignable : le contrôle quotidien continue (e-mails).
  delete g.onesignal;
  assert.doesNotThrow(() => g.haccpQuotidien('2027-01-18T06:00:00Z'));
});
