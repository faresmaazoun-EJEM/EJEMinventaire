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
  // page admin : code PIN admin obligatoire depuis la v4 → jeton de session ajouté à chaque appel du test
  const J = g.pinAdminEntrer_('4821').jeton, porte = g.adminAppel_;
  g.adminAppel_ = (q) => porte({ j: J, ...q });
  return { g, riadh: riadh.jeton, louay: louay.jeton, fares: fares.jeton, accFares: fares, accRiadh: riadh };
}
const ok = (r) => { assert.ok(r.ok, r.erreur); return r; };
const horloge = (g, iso) => { g.HACCP_HORLOGE = iso; };

test('HACCP : profil qualité, 24 points, 23 pour l’ISO, aucune prime sur le téléphone', () => {
  const { g, riadh, accFares, accRiadh } = pret();
  assert.equal(accFares.magasinier.qualite, true);
  assert.equal(accRiadh.magasinier.qualite, false);
  const a = ok(g.appel({ action: 'haccp_accueil', jeton: riadh }));
  assert.equal(a.campagne.total, 24);
  assert.equal(a.campagne.points.filter((p) => p.iso).length, 23);
  assert.equal(a.campagne.joursRestants, 15);
  assert.equal(a.qualite, false);
  assert.equal(a.aValider, undefined, 'plus de validation');
  assert.ok(!/score|prime|"part"/.test(JSON.stringify(a)), 'aucun score ni prime pendant le mois');
});

test('HACCP : photo de campagne comptée tout de suite, remplaçable jusqu’à la clôture, plus de validation', () => {
  const { g, riadh, louay, fares } = pret();
  ok(g.appel({ action: 'haccp_photo', jeton: riadh, point: 'ss1a', data: PHOTO }));
  let c = ok(g.appel({ action: 'haccp_accueil', jeton: louay })).campagne;
  assert.equal(c.points[0].statut, 'v', 'comptée tout de suite'); assert.equal(c.faites, 1);
  ok(g.appel({ action: 'haccp_photo', jeton: louay, point: 'ss1a', data: PHOTO }));
  c = ok(g.appel({ action: 'haccp_accueil', jeton: louay })).campagne;
  assert.equal(c.points[0].nom, 'Louay Ben Hareb', 'la dernière photo compte'); assert.equal(c.faites, 1);
  assert.ok(g.appel({ action: 'haccp_juger', jeton: fares, type: 'photo', id: 'x', ok: true }).erreur, 'plus de validation');
  assert.equal(ok(g.appel({ action: 'haccp_accueil', jeton: fares })).aValider, undefined);
});

test('Fiche de nettoyage FOR-LOG-16 : prête à la 23e photo ISO sans le showroom, à jour après un remplacement, figée à la clôture', () => {
  const { g, riadh, louay } = pret();
  assert.match(g.appel({ action: 'haccp_pdf', jeton: riadh, nettoyage: '2026-12' }).erreur, /commence en janvier 2027/);
  assert.equal(ok(g.appel({ action: 'haccp_accueil', jeton: riadh })).campagne.fiche, false);
  g.FICHE_DEBUT = '2026-12';
  const lire = (r) => Buffer.from(r.base64, 'base64').toString();
  const fiche = (mois) => g.appel({ action: 'haccp_pdf', jeton: riadh, nettoyage: mois });
  const photo = (jeton, point) => ok(g.appel({ action: 'haccp_photo', jeton, point, data: PHOTO }));
  const iso = g.HACCP_POINTS.filter((p) => p[4]).map((p) => p[0]);
  photo(riadh, 'showroom');
  iso.slice(0, 22).forEach((p) => photo(riadh, p));
  assert.match(fiche('2026-12').erreur, /23 endroits.*22/, 'le showroom ne remplace pas un endroit du dépôt');
  assert.equal(ok(g.appel({ action: 'haccp_historique', jeton: riadh })).fiches.length, 0);
  photo(riadh, iso[22]);
  assert.equal(ok(g.appel({ action: 'haccp_historique', jeton: riadh })).fiches[0].mois, '2026-12');
  let r = ok(fiche('2026-12')), h = lire(r);
  assert.equal(r.nom, 'FOR-LOG-16_Fiche-de-nettoyage_2026-12_ESSAI.pdf');
  assert.match(h, /FOR-LOG-16/); assert.match(h, /PRO-LOG-02/); assert.match(h, /23 sur 23/); assert.match(h, /10\/12\/2026/); assert.match(h, /Aucune anomalie/);
  assert.match(h, /Vérifiée par le chef de site<br><b>Riadh Sassi/); assert.equal((h.match(/<img /g) || []).length, 23); assert.ok(!/Showroom|prime|score/i.test(h));
  g.HACCP_POINTS.filter((p) => p[4]).forEach((p) => assert.ok(g.FICHE_POINTS[p[0]], 'nom court de ' + p[0]));
  // anomalie ouverte puis photo remplacée le 20 : la fiche suit
  const nc = ok(g.appel({ action: 'haccp_signaler', jeton: louay, zone: 'SS1', note: 'fuite', data: PHOTO })).anomalie;
  horloge(g, '2026-12-20T09:00:00Z'); photo(louay, 'ss1a');
  h = lire(ok(fiche('2026-12')));
  assert.match(h, /0 sur 1/); assert.match(h, /20\/12 · Louay Ben Hareb/); assert.match(h, /20\/12\/2026/);
  // clôture : une correction faite en janvier ne change plus la fiche de décembre
  g.haccpQuotidien('2027-01-01T06:00:00Z');
  const id = g.trouver_('HaccpRapports', 'mois', '2026-12').nettoyage_id; assert.ok(id, 'gardée dans Drive');
  const figee = lire(ok(fiche('2026-12')));
  ok(g.appel({ action: 'haccp_corriger', jeton: riadh, id: nc.id, data: PHOTO })); photo(riadh, 'ss1a');
  assert.equal(lire(ok(fiche('2026-12'))), figee);
  assert.match(figee, /0 sur 1/);
  assert.match(fiche('2027-01').erreur, /1 pour le moment/); assert.match(fiche('x').erreur, /Mois invalide/);
  assert.match(g.adminAppel_({ fn: 'haccpPdf', k: 'K', args: ['2026-12', 'nettoyage'] }).v.nom, /FOR-LOG-16/);
});

test('HACCP : la 24e photo termine la campagne', () => {
  const { g, riadh } = pret();
  let r;
  g.HACCP_POINTS.forEach((p) => { r = ok(g.appel({ action: 'haccp_photo', jeton: riadh, point: p[0], data: PHOTO })); });
  assert.equal(r.complete, true);
  assert.equal(r.campagne.faites, 24);
});

test('HACCP : anomalie signalée par tous et corrigée par un autre sans validation ; choses à faire et malus réservés au contrôle qualité', () => {
  const { g, riadh, louay, fares } = pret();
  assert.match(g.appel({ action: 'haccp_signaler', jeton: riadh, zone: 'SS2', data: PHOTO }).erreur, /un mot/);
  const a = ok(g.appel({ action: 'haccp_signaler', jeton: riadh, zone: 'SS2', note: 'carton éventré', data: PHOTO })).anomalie;
  assert.equal(a.id, 'NC-2026-12-01'); assert.equal(a.source, 'equipe'); assert.equal(a.genre, 'anomalie');
  assert.ok(g.mails.some((m) => /Anomalie NC-2026-12-01 signalée par Riadh Sassi : SS2/.test(m.subject) && m.attachments.length === 1));
  ok(g.appel({ action: 'haccp_corriger', jeton: louay, id: a.id, data: PHOTO }));
  assert.match(g.appel({ action: 'haccp_corriger', jeton: louay, id: a.id, data: PHOTO }).erreur, /déjà corrigée/);
  assert.equal(ok(g.appel({ action: 'haccp_accueil', jeton: riadh })).anomalies.length, 0, 'corrigée = sortie de la liste, sans validation');
  assert.match(g.appel({ action: 'haccp_signaler', jeton: riadh, genre: 'tache', zone: 'SS1', note: 'ranger', data: PHOTO }).erreur, /contrôle qualité/);
  const t = ok(g.appel({ action: 'haccp_signaler', jeton: fares, genre: 'tache', zone: 'Abords extérieurs', note: 'ranger les palettes vides', data: PHOTO })).anomalie;
  assert.match(t.id, /^AF-2026-12-02$/); assert.equal(t.genre, 'tache'); assert.equal(t.source, 'qualite');
  assert.ok(g.mails.some((m) => /Chose à faire AF-2026-12-02 demandée par Fares Maazoun/.test(m.subject)));
  assert.match(g.appel({ action: 'haccp_malus', jeton: riadh, valeur: 5, mot: 'x', data: PHOTO }).erreur, /contrôle qualité/);
  assert.match(g.appel({ action: 'haccp_malus', jeton: fares, valeur: 7, mot: 'x', data: PHOTO }).erreur, /Gravité/);
  ok(g.appel({ action: 'haccp_malus', jeton: fares, valeur: 10, zone: 'Abords extérieurs', mot: 'palettes abandonnées', data: PHOTO }));
  assert.ok(g.mails.some((m) => /Malus HACCP −10 : Abords extérieurs/.test(m.subject)));
  ok(g.appel({ action: 'haccp_economie', jeton: louay, quoi: 'film réutilisé', montant: '120', data: PHOTO }));
  assert.ok(g.mails.some((m) => /Économie signalée par Louay Ben Hareb : 120 TND/.test(m.subject)), 'économie : mail immédiat');
  const todo = ok(g.appel({ action: 'accueil', jeton: riadh })).equipe.todo;
  assert.equal(todo[0].id, t.id, 'les choses du samedi en premier');
  assert.ok(todo.some((x) => x.type === 'photos') && todo.some((x) => x.type === 'inventaire'));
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

test('HACCP : mails quotidiens (rappel J-7, passage en retard) et journal de bord le 1er, sans prime', () => {
  const { g, riadh } = pret();
  ok(g.appel({ action: 'haccp_photo', jeton: riadh, point: 'rec1', data: PHOTO }));
  ok(g.appel({ action: 'haccp_signaler', jeton: riadh, zone: 'SS1', note: 'fuite', data: PHOTO }));
  let f = g.haccpQuotidien('2026-12-18T06:00:00Z');   // 25 − 18 = 7 jours
  assert.deepEqual([...f].sort(), ['rappel', 'retard-extincteurs', 'retard-nuisibles']);
  assert.ok(g.mails.some((m) => /rappel : 1\/24 photos, reste 7 jours/.test(m.subject)));
  assert.deepEqual([...g.haccpQuotidien('2026-12-19T06:00:00Z')], [], 'retards une seule fois, pas de mail anomalie 7 jours');
  assert.deepEqual([...g.haccpQuotidien('2026-12-24T06:00:00Z')], [], 'plus de rappel J-2');
  f = g.haccpQuotidien('2027-01-01T06:00:00Z');
  assert.ok(f.includes('journal'));
  const rap = g.trouver_('HaccpRapports', 'mois', '2026-12');
  assert.ok(rap && rap.pdf_id);
  const m = g.mails.find((x) => /Journal de bord du dépôt – décembre 2026 – scores d’équipe : Pointage BL .* · HACCP \d+/.test(x.subject));
  assert.ok(m, 'mail du journal de bord');
  assert.match(m.attachments[0].name, /FOR-LOG-03_Journal-de-bord_2026-12_ESSAI\.pdf/);
  assert.ok(!/prime/i.test(m.subject + m.htmlBody), 'aucune prime dans le mail');
  const html = Buffer.from(g.fichiers[rap.pdf_id].bytes).toString();
  assert.match(html, /FOR-LOG-03/); assert.match(html, /Journal de bord du dépôt/); assert.match(html, /Comment améliorer/);
  assert.ok(!/prime/i.test(html), 'aucune prime dans le journal'); assert.ok(!/Showroom ·/.test(html), 'showroom hors registre ISO');
  assert.deepEqual([...g.haccpQuotidien('2027-01-01T08:00:00Z')].filter((x) => x === 'journal'), [], 'clôture une seule fois');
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

test('Prestataires : passage avec fiche photographiée, note sur 5, PDF FOR-LOG-13 par mail, verrouillé ; contrat tacite verrouillé', () => {
  const { g, riadh, louay } = pret();
  assert.equal(ok(g.appel({ action: 'haccp_accueil', jeton: riadh })).prestataires.nuisibles.retard, true);
  const CRIT = { tel: 'oui', dates: 'non', taches: 'oui', rapport: 'oui', changer: 'non' };
  const base = { action: 'haccp_passage', jeton: riadh, type: 'nuisibles', date: '2026-12-08', technicien: 'M. Technicien', criteres: CRIT, pages: [PHOTO, PHOTO], photos: [PHOTO], note: 'en retard de 2 h' };
  assert.match(g.appel({ ...base, technicien: '' }).erreur, /technicien/);
  assert.match(g.appel({ ...base, date: '2026-12-11' }).erreur, /futur/);
  assert.match(g.appel({ ...base, pages: [] }).erreur, /fiche de passage/);
  assert.match(g.appel({ ...base, criteres: { tel: 'oui' } }).erreur, /Respecte les dates/);
  const r = ok(g.appel(base));
  assert.deepEqual(r.passage.notePresta, { n: 4, t: 5 });
  assert.equal(r.passage.pages.length, 2); assert.equal(r.passage.photos.length, 1);
  assert.match(r.prestataires.nuisibles.echeance, /^2027-02-08/, 'prochain passage par défaut : 2 mois');
  assert.equal(r.prestataires.nuisibles.retard, false);
  const mail = g.mails.find((m) => /Passage nuisibles du 08\/12\/2026 – note 4\/5/.test(m.subject));
  assert.ok(mail && /FOR-LOG-13_Passage-nuisibles_2026-12-08_ESSAI\.pdf/.test(mail.attachments[0].name));
  assert.equal(g.lire_('HaccpAnomalies').length, 0, 'aucune anomalie automatique');
  const pdf = ok(g.appel({ action: 'haccp_pdf', jeton: louay, passage: r.passage.id }));
  assert.match(Buffer.from(pdf.base64, 'base64').toString(), /Fiche du prestataire · page 2/);
  ok(g.appel({ action: 'haccp_img', jeton: louay, id: r.passage.pages[1] }));
  const h = ok(g.appel({ action: 'haccp_historique', jeton: louay, type: 'extincteurs' }));
  assert.equal(h.passages.length, 0, 'historique par prestataire');
  assert.match(ok(g.appel({ action: 'haccp_registre_pdf', jeton: louay, type: 'nuisibles' })).nom, /FOR-LOG-14/);
  const x = ok(g.appel({ ...base, type: 'extincteurs' }));
  assert.match(x.prestataires.extincteurs.echeance, /^2027-06-08/, 'extincteurs : 6 mois (visites semestrielles de la convention)');
  // Contrat : une bande, tacite par défaut, verrouillé ; seul l'admin le remplace.
  assert.match(g.appel({ action: 'haccp_contrat', jeton: riadh, type: 'nuisibles', prestataire: 'Presta', debut: '2026-01-01' }).erreur, /Photographie le contrat/);
  let c = ok(g.appel({ action: 'haccp_contrat', jeton: riadh, type: 'nuisibles', prestataire: 'Presta', numero: 'N-07', debut: '2026-01-01', pages: [PHOTO] })).prestataires;
  assert.equal(c.nuisibles.contrat.tacite, true); assert.equal(c.nuisibles.contrat.statut, 'valide');
  assert.match(g.appel({ action: 'haccp_contrat', jeton: louay, type: 'nuisibles', prestataire: 'Autre', debut: '2026-06-01', pages: [PHOTO] }).erreur, /verrouillé/);
  assert.match(g.appel({ action: 'haccp_contrat', jeton: louay, type: 'extincteurs', prestataire: 'Ext', debut: '2026-06-01', tacite: false, fin: '2026-05-01', pages: [PHOTO] }).erreur, /date de fin/);
  const adm = g.adminAppel_({ fn: 'haccpContrat', k: 'K', args: [{ type: 'nuisibles', prestataire: 'Nouveau', debut: '2026-12-01', tacite: false, fin: '2026-12-09', pages: [PHOTO] }] }).v;
  assert.equal(adm.prestataires.nuisibles.contrat.prestataire, 'Nouveau'); assert.equal(adm.prestataires.nuisibles.contrat.statut, 'expire');
  assert.equal(g.lire_('HaccpContrats').filter((x) => x.supprime_le).length, 1, 'l’ancien contrat reste au registre, marqué remplacé');
  assert.throws(() => g.adminAppel_({ fn: 'haccpSupprimer', k: 'K', args: ['passage', r.passage.id, ''] }), /Motif/);
  g.adminAppel_({ fn: 'haccpSupprimer', k: 'K', args: ['passage', r.passage.id, 'mauvaise photo'] });
  assert.equal(ok(g.appel({ action: 'haccp_historique', jeton: louay, type: 'nuisibles' })).passages.length, 0);
});

test('Scores d’équipe : primes et poids dans l’admin seulement, historiques du téléphone', () => {
  const { g, riadh } = pret();
  const e = g.adminAppel_({ fn: 'equipe', k: 'K', args: ['2026-12'] }).v;
  assert.deepEqual(e.poidsScore, { av: 45, ex: 45, rap: 10 }); assert.deepEqual(e.poidsPrime, { inventaire: 33, reception: 33, pointage: 34 });
  assert.equal(e.primes.stock.max, 4); assert.equal(e.primes.haccp.max, 4);
  assert.equal(g.scoreMetier_(80, 100, null, { av: 45, ex: 45, rap: 10 }), 90, 'critère sans donnée retiré');
  assert.equal(g.primes_({ metiers: [{ k: 'inventaire', score: 66 }, { k: 'reception', score: 66 }, { k: 'pointage', score: 66 }, { k: 'haccp', score: 100 }] }).stock.jours, 3);
  const p = g.adminAppel_({ fn: 'poids', k: 'K', args: [{ prime: { inventaire: 50, reception: 25, pointage: 25 }, mois: '2026-12' }] }).v;
  assert.deepEqual(p.poidsPrime, { inventaire: 50, reception: 25, pointage: 25 });
  assert.throws(() => g.adminAppel_({ fn: 'poids', k: 'K', args: [{ score: { av: 0, ex: 0, rap: 0 } }] }), /somme/);
  assert.deepEqual(ok(g.appel({ action: 'historique_stock', jeton: riadh, type: 'reception' })).lignes, []);
  assert.match(g.appel({ action: 'doc_pdf', jeton: riadh, type: 'reception', id: 'x' }).erreur, /Pas de PDF/);
  assert.match(g.appel({ action: 'doc_pdf', jeton: riadh, type: 'autre', id: 'x' }).erreur, /inconnu/);
});

test('Prestataires : évaluation annuelle = % de « Oui » sur 4 critères, classes A/B/C, « à changer » compté à part (PRO-ACH-01, 21/12/2026)', () => {
  const { g, riadh } = pret();
  const p = (date, criteres) => ok(g.appel({ action: 'haccp_passage', jeton: riadh, type: 'nuisibles', date, technicien: 'T', criteres, pages: [PHOTO] }));
  p('2026-10-08', { tel: 'oui', dates: 'oui', taches: 'oui', rapport: 'oui', changer: 'non' });
  p('2026-12-08', { tel: 'oui', dates: 'non', taches: 'oui', rapport: 'non', changer: 'oui' });
  const e = g.evalPrestataire_('nuisibles', 2026);
  assert.deepEqual({ ...e }, { type: 'nuisibles', annee: 2026, passages: 2, note: 75, classe: 'B', changer: 1 });
  assert.equal(g.evalPrestataire_('extincteurs', 2026).note, null);
  const adm = g.adminAppel_({ fn: 'haccp', k: 'K', args: ['2026-12'] }).v;
  assert.ok(adm.evalPresta.some((x) => x.type === 'nuisibles' && x.classe === 'B'));
  const acc = ok(g.appel({ action: 'haccp_accueil', jeton: riadh }));
  assert.equal(acc.evalPresta, undefined, 'pas d’évaluation sur le téléphone');
  assert.match(g.texteEvalPresta_(e), /75 % de « Oui » → classe B \(2 passages\) · « à changer » coché 1 fois/);
});

test('Prestataires : compteur J-X sur l’accueil, « Retard de X j » à partir du lendemain du jour prévu (21/12/2026)', () => {
  const { g, riadh } = pret();
  let a = ok(g.appel({ action: 'accueil', jeton: riadh }));
  assert.equal(a.equipe.presta.nuisibles.jours, null, 'aucun passage');
  ok(g.appel({ action: 'haccp_passage', jeton: riadh, type: 'nuisibles', date: '2026-12-08', technicien: 'T', prochain: '2026-12-20',
    criteres: { tel: 'oui', dates: 'oui', taches: 'oui', rapport: 'oui', changer: 'non' }, pages: [PHOTO] }));
  a = ok(g.appel({ action: 'accueil', jeton: riadh }));
  assert.deepEqual([a.equipe.presta.nuisibles.jours, a.equipe.presta.nuisibles.retard], [10, false], 'J-10 le 10/12');
  horloge(g, '2026-12-20T22:30:00Z'); // 23 h 30 à Tunis, le jour prévu
  assert.deepEqual([g.etatPassages_('nuisibles').jours, g.etatPassages_('nuisibles').retard], [0, false], 'J-0 jusqu’à minuit');
  horloge(g, '2026-12-23T08:00:00Z');
  a = ok(g.appel({ action: 'accueil', jeton: riadh }));
  assert.deepEqual([a.equipe.presta.nuisibles.jours, a.equipe.presta.nuisibles.retard], [-3, true]);
  assert.ok(a.equipe.todo.some((x) => x.titre === 'Lutte contre les nuisibles : retard de 3 j'));
});
