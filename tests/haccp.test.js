const test = require('node:test');
const assert = require('node:assert');
const google = require('./google-simule');

const MAIL = 'depot.ejem@gmail.com';
const PHOTO = 'data:image/jpeg;base64,' + Buffer.from('photo').toString('base64');

/** Riadh (magasinier), Louay (magasinier), Fares (contrôle qualité). Horloge au 10 décembre 2026. */
function pret() {
  const g = google(); g.installer();
  g.props.ADMIN_KEY = 'K';
  g.HACCP_HORLOGE = '2026-12-10T09:00:00Z';
  g.adminMagasinier('K', { nom: 'Fares Maazoun', email: 'qualite@ejem.tn', pin: '9999', role: 'qualite' });
  const j = (email, pin) => { const r = g.appel({ action: 'connexion', email, pin }); assert.ok(r.ok, r.erreur); return r; };
  const riadh = j(MAIL, '11111111'), louay = j(MAIL, '22222222'), fares = j('qualite@ejem.tn', '9999');
  return { g, riadh: riadh.jeton, louay: louay.jeton, fares: fares.jeton, accFares: fares, accRiadh: riadh };
}
const ok = (r) => { assert.ok(r.ok, r.erreur); return r; };
const horloge = (g, iso) => { g.HACCP_HORLOGE = iso; };

test('HACCP : profil qualité, 24 points, 23 pour l’ISO, aucun point visible sur le téléphone', () => {
  const { g, riadh, accFares, accRiadh } = pret();
  assert.equal(accFares.magasinier.qualite, true);
  assert.equal(accRiadh.magasinier.qualite, false);
  const a = ok(g.appel({ action: 'haccp_accueil', jeton: riadh }));
  assert.equal(a.campagne.total, 24);
  assert.equal(a.campagne.points.filter((p) => p.iso).length, 23);
  assert.equal(a.campagne.joursRestants, 21);
  assert.equal(a.qualite, false);
  assert.equal(a.aValider, undefined, 'la liste à valider est réservée au contrôle qualité');
  assert.ok(!/score|prime|"part"/.test(JSON.stringify(a)), 'aucun score ni prime pendant le mois');
});

test('HACCP : photo de campagne, pas deux fois, refus = à refaire avec mail, validation auto après 3 jours', () => {
  const { g, riadh, louay, fares } = pret();
  ok(g.appel({ action: 'haccp_photo', jeton: riadh, point: 'ss1a', data: PHOTO }));
  assert.match(g.appel({ action: 'haccp_photo', jeton: louay, point: 'ss1a', data: PHOTO }).erreur, /déjà prise.*Riadh/);
  assert.match(g.appel({ action: 'haccp_juger', jeton: riadh, type: 'photo', id: 'x', ok: true }).erreur, /contrôle qualité/);
  const av = ok(g.appel({ action: 'haccp_accueil', jeton: fares })).aValider;
  assert.equal(av.length, 1);
  assert.match(g.appel({ action: 'haccp_juger', jeton: fares, type: 'photo', id: av[0].id, ok: false }).erreur, /un mot/);
  ok(g.appel({ action: 'haccp_juger', jeton: fares, type: 'photo', id: av[0].id, ok: false, motif: 'carton au sol' }));
  assert.ok(g.mails.some((m) => /\[ESSAI\] HACCP dépôt – Photo à refaire : SS1 – Zone A/.test(m.subject)));
  let c = ok(g.appel({ action: 'haccp_accueil', jeton: louay })).campagne;
  assert.equal(c.points[0].statut, 'r'); assert.equal(c.points[0].motif, 'carton au sol'); assert.equal(c.faites, 0);
  ok(g.appel({ action: 'haccp_photo', jeton: louay, point: 'ss1a', data: PHOTO }));
  horloge(g, '2026-12-13T09:30:00Z');
  c = ok(g.appel({ action: 'haccp_accueil', jeton: louay })).campagne;
  assert.equal(c.points[0].statut, 'v', 'validée automatiquement après 3 jours');
  assert.equal(c.faites, 1);
});

test('HACCP : la 24e photo termine la campagne', () => {
  const { g, riadh } = pret();
  let r;
  g.HACCP_POINTS.forEach((p) => { r = ok(g.appel({ action: 'haccp_photo', jeton: riadh, point: p[0], data: PHOTO })); });
  assert.equal(r.complete, true);
  assert.equal(r.campagne.faites, 24);
});

test('HACCP : anomalie signalée par tous, corrigée par un autre, rouverte puis validée ; malus réservé au contrôle qualité', () => {
  const { g, riadh, louay, fares } = pret();
  assert.match(g.appel({ action: 'haccp_signaler', jeton: riadh, zone: 'SS2', data: PHOTO }).erreur, /un mot/);
  const a = ok(g.appel({ action: 'haccp_signaler', jeton: riadh, zone: 'SS2', note: 'carton éventré', data: PHOTO })).anomalie;
  assert.equal(a.id, 'NC-2026-12-01'); assert.equal(a.source, 'equipe');
  assert.ok(g.mails.some((m) => /Anomalie NC-2026-12-01 signalée par Riadh Sassi : SS2/.test(m.subject) && m.attachments.length === 1));
  ok(g.appel({ action: 'haccp_corriger', jeton: louay, id: a.id, data: PHOTO }));
  assert.match(g.appel({ action: 'haccp_corriger', jeton: louay, id: a.id, data: PHOTO }).erreur, /déjà corrigée/);
  ok(g.appel({ action: 'haccp_juger', jeton: fares, type: 'anomalie', id: a.id, ok: false, motif: 'toujours sale' }));
  assert.equal(g.trouver_('HaccpAnomalies', 'id', a.id).statut, 'open');
  ok(g.appel({ action: 'haccp_corriger', jeton: louay, id: a.id, data: PHOTO }));
  ok(g.appel({ action: 'haccp_juger', jeton: fares, type: 'anomalie', id: a.id, ok: true }));
  assert.equal(g.trouver_('HaccpAnomalies', 'id', a.id).statut, 'done');
  assert.match(g.appel({ action: 'haccp_malus', jeton: riadh, valeur: 5, mot: 'x', data: PHOTO }).erreur, /contrôle qualité/);
  assert.match(g.appel({ action: 'haccp_malus', jeton: fares, valeur: 7, mot: 'x', data: PHOTO }).erreur, /Gravité/);
  ok(g.appel({ action: 'haccp_malus', jeton: fares, valeur: 10, zone: 'Abords extérieurs', mot: 'palettes abandonnées', data: PHOTO }));
  assert.ok(g.mails.some((m) => /Malus HACCP −10 : Abords extérieurs/.test(m.subject)));
});

test('HACCP : score de l’équipe, part de chacun et prime arrondie au jour supérieur', () => {
  const { g, riadh, louay, fares } = pret();
  // 20 photos ISO validées sur 23 (Riadh 12, Louay 8) + showroom (hors score)
  const iso = g.HACCP_POINTS.filter((p) => p[4]);
  iso.slice(0, 20).forEach((p, i) => ok(g.appel({ action: 'haccp_photo', jeton: i < 12 ? riadh : louay, point: p[0], data: PHOTO })));
  ok(g.appel({ action: 'haccp_photo', jeton: riadh, point: 'showroom', data: PHOTO }));
  // anomalie équipe (Riadh signale, Louay corrige) +5 ; anomalie qualité corrigée par Riadh +2 ; économie Louay +5
  const a1 = ok(g.appel({ action: 'haccp_signaler', jeton: riadh, zone: 'SS1', note: 'fuite', data: PHOTO })).anomalie;
  ok(g.appel({ action: 'haccp_corriger', jeton: louay, id: a1.id, data: PHOTO }));
  const a2 = ok(g.appel({ action: 'haccp_signaler', jeton: fares, zone: 'SS3', note: 'film déchiré', data: PHOTO })).anomalie;
  assert.equal(a2.source, 'qualite');
  ok(g.appel({ action: 'haccp_corriger', jeton: riadh, id: a2.id, data: PHOTO }));
  assert.match(g.appel({ action: 'haccp_economie', jeton: louay, quoi: 'film réutilisé', data: PHOTO }).erreur, /TND/);
  ok(g.appel({ action: 'haccp_economie', jeton: louay, quoi: 'film réutilisé', montant: '120', data: PHOTO }));
  // anomalie jamais corrigée : −5 une fois
  ok(g.appel({ action: 'haccp_signaler', jeton: louay, zone: 'Production', note: 'chutes au sol', data: PHOTO }));
  horloge(g, '2026-12-20T09:00:00Z');
  const s = g.scoreMois_('2026-12', false);
  // 50×20/23 = 43,48 + 5 + 2 + 5 − 5 = 50,48 → 50 ; prime 50 % × 4 = 2 jours
  assert.equal(s.blocs.photosValidees, 20);
  assert.equal(s.blocs.anoEquipe, 1); assert.equal(s.blocs.anoQualite, 1); assert.equal(s.blocs.economies, 1); assert.equal(s.blocs.retards, 1);
  assert.equal(s.score, 50); assert.equal(s.prime, 2);
  assert.equal(s.kpi.bph.v, 87); assert.equal(s.kpi.anos.v, 67);
  assert.ok(!s.parts.some((p) => p.nom === 'Fares Maazoun'), 'le contrôle qualité n’a pas de part');
  const louayP = s.parts.find((p) => p.nom === 'Louay Ben Hareb'), riadhP = s.parts.find((p) => p.nom === 'Riadh Sassi');
  assert.equal(louayP.anoEquipe, 1, 'les points de l’anomalie vont au correcteur'); assert.equal(louayP.eco, 1);
  assert.equal(riadhP.anoEquipe, 0, 'signaler ne rapporte rien personnellement'); assert.equal(riadhP.anoQualite, 1);
  // malus 25 puis totalité
  ok(g.appel({ action: 'haccp_malus', jeton: fares, valeur: 25, mot: 'déchets', data: PHOTO }));
  assert.equal(g.scoreMois_('2026-12', false).score, 25);
  assert.equal(g.scoreMois_('2026-12', false).prime, 1);
  ok(g.appel({ action: 'haccp_malus', jeton: fares, valeur: 'tout', mot: 'grave', data: PHOTO }));
  const s0 = g.scoreMois_('2026-12', false);
  assert.equal(s0.score, 0); assert.equal(s0.prime, 0);
});

test('HACCP : exemple du cahier, 66/100 donne 3 jours ; 100 donne 4 jours', () => {
  const { g } = pret();
  assert.equal(Math.ceil(66 * 4 / 100 - 1e-9), 3);
  assert.equal(Math.ceil(100 * 4 / 100 - 1e-9), 4);
  assert.equal(Math.ceil(50 * 4 / 100 - 1e-9), 2);
  assert.equal(g.scoreMois_('2026-12', false).score, 0);
});

test('HACCP : alertes quotidiennes A1, A4, A5 et clôture A6 avec PDF et mail récap', () => {
  const { g, riadh } = pret();
  ok(g.appel({ action: 'haccp_photo', jeton: riadh, point: 'rec1', data: PHOTO }));
  ok(g.appel({ action: 'haccp_signaler', jeton: riadh, zone: 'SS1', note: 'fuite', data: PHOTO }));
  let f = g.haccpQuotidien('2026-12-24T06:00:00Z');   // 31 − 24 = 7 jours
  assert.deepEqual([...f].sort(), ['A1', 'A4', 'A5']);
  assert.ok(g.mails.some((m) => /rappel : 1\/24 photos, reste 7 jours/.test(m.subject)));
  f = g.haccpQuotidien('2026-12-25T06:00:00Z');
  assert.deepEqual([...f], [], 'A4 et A5 une seule fois');
  f = g.haccpQuotidien('2026-12-29T06:00:00Z');
  assert.deepEqual([...f], ['A1']);
  f = g.haccpQuotidien('2027-01-01T06:00:00Z');
  assert.ok(f.includes('A6'));
  const rap = g.trouver_('HaccpRapports', 'mois', '2026-12');
  assert.ok(rap && rap.pdf_id);
  const recap = g.mails.find((m) => /rapport de décembre 2026 clôturé – score de l'équipe \d+\/100 – prime \d jour/.test(m.subject));
  assert.ok(recap, 'mail récap');
  assert.match(recap.attachments[0].name, /FOR-LOG-03_HACCP-depot_2026-12_ESSAI\.pdf/);
  assert.match(recap.htmlBody, /Riadh Sassi/);
  const html = Buffer.from(g.fichiers[rap.pdf_id].bytes).toString();
  assert.match(html, /FOR-LOG-03/); assert.match(html, /Registre photo hygiène/);
  assert.ok(!/Showroom ·/.test(html), 'le showroom est absent du registre ISO');
  assert.deepEqual([...g.haccpQuotidien('2027-01-01T08:00:00Z')].filter((x) => x === 'A6'), [], 'clôture une seule fois');
});

test('HACCP : admin (score provisoire, journal des rapports, réglages, rôle qualité)', () => {
  const { g, riadh } = pret();
  ok(g.appel({ action: 'haccp_photo', jeton: riadh, point: 'ss1a', data: PHOTO }));
  let r = g.adminAppel_({ fn: 'haccp', k: 'K', args: ['2026-12'] }).v;
  assert.equal(r.score.cloture, false); assert.equal(r.campagne.faites, 1); assert.deepEqual(r.qualite, ['Fares Maazoun']);
  assert.throws(() => g.adminAppel_({ fn: 'haccpCloturer', k: 'K', args: ['2026-12'] }), /mois terminé/);
  r = g.adminAppel_({ fn: 'haccpCloturer', k: 'K', args: ['2026-11'] }).v;
  assert.equal(r.rapports.length, 1); assert.equal(r.rapports[0].mois, '2026-11');
  const pdf = g.adminAppel_({ fn: 'haccpPdf', k: 'K', args: ['2026-12'] }).v;
  assert.match(pdf.nom, /APERCU/);
  r = g.adminAppel_({ fn: 'haccpReglages', k: 'K', args: [{ mode: 'reel', cibles: { bph: 90 }, mois: '2026-12' }] }).v;
  assert.equal(r.essai, false); assert.equal(r.cibles.bph, 90); assert.equal(r.cibles.hyg, 70);
  const img = g.adminAppel_({ fn: 'haccpImg', k: 'K', args: [r.campagne.points[0].photo_id] }).v;
  assert.match(img.data, /^data:image\/jpeg;base64,/);
  assert.throws(() => g.adminAppel_({ fn: 'haccpImg', k: 'K', args: ['FICHIER-ETRANGER'] }), /inconnue/);
  const d = g.adminDonnees('K');
  assert.equal(d.magasiniers.find((m) => m.nom === 'Fares Maazoun').role, 'qualite');
});

test('HACCP : nuisibles, échéance tous les 2 mois', () => {
  const { g, riadh } = pret();
  assert.equal(ok(g.appel({ action: 'haccp_accueil', jeton: riadh })).nuisibles.retard, true);
  const n = ok(g.appel({ action: 'haccp_nuisibles', jeton: riadh, constats: 0, note: 'RAS', data: PHOTO })).nuisibles;
  assert.equal(n.retard, false); assert.match(n.echeance, /^2027-02-10/);
});
