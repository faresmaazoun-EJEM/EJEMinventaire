// Onglet HACCP de l'admin dans Chromium (relais simulé) : novembre clôturé, décembre en cours.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const google = require('./google-simule');
(async () => {
  const g = google(); g.installer(); g.props.ADMIN_KEY = 'abc123';
  g.adminMagasinier('abc123', { nom: 'Fares Maazoun', email: 'qualite@ejem.tn', pin: '9999', role: 'qualite' });
  const PH = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(__dirname, 'photo-test.jpg')).toString('base64');
  const r = g.appel({ action: 'connexion', email: 'depot.ejem@gmail.com', pin: '11111111' }).jeton;
  const l = g.appel({ action: 'connexion', email: 'depot.ejem@gmail.com', pin: '22222222' }).jeton;
  const f = g.appel({ action: 'connexion', email: 'qualite@ejem.tn', pin: '9999' }).jeton;
  // novembre : 20 photos, une anomalie corrigée, clôturé
  g.HACCP_HORLOGE = '2026-11-12T09:00:00Z';
  g.HACCP_POINTS.slice(0, 20).forEach((x, i) => g.appel({ action: 'haccp_photo', jeton: i % 2 ? r : l, point: x[0], data: PH }));
  const a = g.appel({ action: 'haccp_signaler', jeton: f, zone: 'SS3', note: 'film déchiré', data: PH }).anomalie;
  g.appel({ action: 'haccp_corriger', jeton: l, id: a.id, data: PH });
  g.appel({ action: 'haccp_passage', jeton: r, type: 'nuisibles', date: '2026-11-10', technicien: 'M. Ben Salah', criteres: { tel: 'oui', dates: 'oui', taches: 'oui', rapport: 'oui', changer: 'non' }, pages: [PH], photos: [] });
  g.appel({ action: 'haccp_contrat', jeton: r, type: 'nuisibles', prestataire: 'Hygiène Services (exemple)', numero: 'N-07', debut: '2026-01-01', pages: [PH] });
  g.haccpQuotidien('2026-12-01T06:00:00Z');
  // décembre en cours
  g.HACCP_HORLOGE = '2026-12-14T09:00:00Z';
  g.HACCP_POINTS.slice(0, 9).forEach((x, i) => g.appel({ action: 'haccp_photo', jeton: i % 3 ? r : l, point: x[0], data: PH }));
  const b2 = g.appel({ action: 'haccp_signaler', jeton: r, zone: 'Production', note: 'chutes au sol', data: PH }).anomalie;
  g.appel({ action: 'haccp_corriger', jeton: l, id: b2.id, data: PH });
  g.appel({ action: 'haccp_signaler', jeton: l, zone: 'Abords extérieurs', note: 'palettes vides', data: PH });
  g.appel({ action: 'haccp_economie', jeton: l, quoi: 'porte du quai réparée', montant: 180, data: PH });
  g.appel({ action: 'haccp_malus', jeton: f, valeur: 5, zone: 'Bureau dépôt', mot: 'repas sur le bureau', data: PH });
  const out = process.argv[2] || '/tmp', dir = path.join(__dirname, '..');
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const erreurs = []; p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (x) => x.accept());
  await p.route('**/*', async (rt) => {
    const u = new URL(rt.request().url());
    if (u.hostname === 'relais.test') return rt.fulfill({ body: JSON.stringify(g.appel(JSON.parse(rt.request().postData()))), contentType: 'application/json' });
    if (u.hostname === 'app.test') {
      if (u.pathname === '/config.js') return rt.fulfill({ body: "window.RELAY_URL='https://relais.test/exec';", contentType: 'text/javascript' });
      return rt.fulfill({ path: path.join(dir, u.pathname) });
    }
    rt.abort();
  });
  await p.goto('https://app.test/admin.html#k=' + g.props.ADMIN_KEY);
  // code PIN admin obligatoire depuis la v4
  await p.waitForSelector('#pin-in2', { state: 'visible' }); await p.fill('#pin-in', '4821'); await p.fill('#pin-in2', '4821'); await p.click('#pin-ok');
  await p.click('[data-o="haccp"]'); await p.waitForSelector('#h-mois');
  await p.screenshot({ path: `${out}/a1-haccp-decembre.png`, fullPage: true });
  await p.click('.btn.mini'); await p.waitForSelector('.fenetre img'); await p.screenshot({ path: `${out}/a2-photo.png` }); await p.click('.fenetre');
  await p.selectOption('#h-mois', '2026-11'); await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/a3-haccp-novembre.png`, fullPage: true });
  await p.click('[data-o="scores"]'); await p.waitForTimeout(600); await p.screenshot({ path: `${out}/a5-scores-primes.png`, fullPage: true });
  await p.click('[data-o="mag"]'); await p.click('text=Modifier >> nth=3'); await p.screenshot({ path: `${out}/a4-profil.png`, fullPage: true });
  console.log('erreurs :', erreurs.length ? erreurs : 'aucune');
  await b.close();
})();
