// Notifications dans Chromium (relais simulé, OneSignal simulé) : bandeau « Activer », cloche et pastille, page Notifications,
// ouverture par #notifs, onglet Messages de l'admin (message et nouvelle version).
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { chromium } = require('playwright');
const google = require('./google-simule');

const DIR = path.join(__dirname, '..');
const ABO = '11111111-1111-4111-8111-111111111111';
// Faux programme OneSignal : même interface que le vrai (init, Notifications.requestPermission, User.PushSubscription).
const FAUX_SDK = `(() => {
  const sub = { id: null, optedIn: false, async optIn() { if (Notification.permission === 'granted') { sub.id = '${ABO}'; sub.optedIn = true; } } };
  const OS = { async init(o) { window.__init = o; if (Notification.permission === 'granted') await sub.optIn(); },
    Notifications: { async requestPermission() { window.__perm = 'granted'; setTimeout(() => sub.optIn(), 200); return true; } },
    User: { PushSubscription: sub } };
  (window.OneSignalDeferred || []).forEach((f) => f(OS));
  window.OneSignalDeferred = { push: (f) => f(OS) };
})();`;

function relais() {
  const g = google(); g.installer();
  g.props.ADMIN_KEY = 'abc123'; g.props.ONESIGNAL_APP_ID = 'app-ejem'; g.props.ONESIGNAL_KEY = 'cle';
  g.HACCP_HORLOGE = '2026-12-10T09:00:00Z';
  g.envois = [];
  g.onesignal = (u, o) => { if (o.payload) g.envois.push(JSON.parse(o.payload)); return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ id: 'n' + g.envois.length, successful: 1 }) }; };
  return g;
}
async function page(b, g, appareil) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, ...(appareil || {}) });
  await ctx.addInitScript(() => {
    window.__perm = window.__perm || 'default';
    window.Notification = { get permission() { return window.__perm; } };
    if (!window.PushManager) window.PushManager = function () { };
  });
  const p = await ctx.newPage(), erreurs = [];
  p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === 'relais.test') return r.fulfill({ body: JSON.stringify(g.appel(JSON.parse(r.request().postData()))), contentType: 'application/json' });
    if (u.hostname === 'cdn.onesignal.com') return r.fulfill({ body: FAUX_SDK, contentType: 'text/javascript' });
    if (u.hostname === 'app.test') {
      if (u.pathname === '/config.js') return r.fulfill({ body: "window.RELAY_URL='https://relais.test/exec';", contentType: 'text/javascript' });
      return r.fulfill({ path: path.join(DIR, u.pathname === '/' ? 'index.html' : u.pathname) });
    }
    return r.abort();
  });
  return { ctx, p, erreurs };
}

test('téléphone : activer, cloche avec pastille, page Notifications, ouverture par #notifs', async () => {
  const g = relais(), b = await chromium.launch();
  try {
    g.adminMessage('abc123', 'Camion conteneur demain 9 h.');
    let { ctx, p, erreurs } = await page(b, g);
    await p.goto('https://app.test/');
    for (const k of '11111111') await p.click(`[data-k="${k}"]`);
    await p.waitForSelector('#cloche');
    assert.equal(await p.textContent('#cloche .dot'), '1');
    assert.equal(await p.$('#ban-push'), null, 'pas de bandeau sur l\'accueil');
    await p.click('#cloche'); await p.waitForSelector('.nf');
    await p.waitForSelector('#ban-push');
    await p.screenshot({ path: process.env.CAPTURE_A || '/dev/null' }).catch(() => { });
    await p.click('#push-act');
    await p.waitForSelector('.toast');
    await p.waitForFunction(() => !document.getElementById('ban-push'));
    assert.equal(g.lire_('Magasiniers').find((m) => m.nom === 'Riadh Sassi').push_id, ABO);
    const init = await p.evaluate(() => window.__init);
    assert.equal(init.appId, 'app-ejem'); assert.equal(init.serviceWorkerPath, 'push/onesignal/OneSignalSDKWorker.js'); assert.equal(init.serviceWorkerParam.scope, '/push/onesignal/');
    assert.match(await p.textContent('.scr'), /Message du bureau.*nouveau.*Camion conteneur demain 9 h/s);
    await p.screenshot({ path: process.env.CAPTURE_N || '/dev/null' }).catch(() => { });
    await p.click('#ret'); await p.waitForSelector('#cloche');
    assert.equal(await p.$('#cloche .dot'), null, 'pastille disparue');
    assert.deepEqual(erreurs, []);
    await ctx.close();
    // Notification touchée : l'appli s'ouvre directement sur la page.
    g.adminVersion('abc123', 'Version 5.0 : la cloche.');
    ({ ctx, p, erreurs } = await page(b, g));
    await p.goto('https://app.test/');
    for (const k of '22222222') await p.click(`[data-k="${k}"]`);
    await p.waitForSelector('#cloche');
    await p.goto('https://app.test/#notifs'); await p.waitForSelector('.nf.nv');
    assert.match(await p.textContent('.scr'), /Nouvelle version.*Version 5.0 : la cloche/s);
    await p.click('[data-fn="rappel"]'); assert.equal(await p.locator('.nf').count(), 0);
    assert.deepEqual(erreurs, []);
    await ctx.close();
  } finally { await b.close(); }
});

test('admin : onglet Messages (nouvelle version préparée, message, ✓/✗, reçu)', async () => {
  const g = relais(), b = await chromium.launch();
  try {
    const { ctx, p, erreurs } = await page(b, g, { viewport: { width: 1280, height: 900 } });
    const j = g.appel({ action: 'connexion', email: 'depot.ejem@gmail.com', pin: '11111111' }).jeton;
    g.appel({ action: 'push', jeton: j, id: ABO });
    await p.goto('https://app.test/admin.html#k=abc123');
    await p.waitForSelector('#pin-in2', { state: 'visible' });
    await p.fill('#pin-in', '4821'); await p.fill('#pin-in2', '4821'); await p.click('#pin-ok');
    await p.waitForSelector('#t-inv');
    await p.click('[data-o="msg"]'); await p.waitForSelector('#m-txt');
    let t = await p.textContent('#m-page');
    const V = g.VERSION_APPLI;   // version en cours (Push.gs), pas une valeur figée
    assert.ok(t.includes('Nouvelle version à annoncer · v' + V), t.slice(0, 80));
    assert.match(t, /Riadh Sassi.*✓ activé.*Louay.*✗ pas activé/s);
    await p.fill('#m-txt', 'Inventaire SS2 B lundi avant 10 h');
    await p.click('#m-env'); await p.waitForSelector('text=Message envoyé.');
    assert.equal(g.envois.length, 1); assert.deepEqual(g.envois[0].include_subscription_ids, [ABO]);
    await p.fill('#m-vtxt', 'Version 5.0 : la cloche garde tout.');
    await p.click('#m-venv'); await p.waitForSelector('text=Version ' + V + ' annoncée');
    t = await p.textContent('#m-page');
    assert.match(t, /Nouvelle version.*Version 5.0 : la cloche garde tout.*reçu par 1 sur 3.*Message du bureau.*Inventaire SS2 B/s);
    await p.screenshot({ path: process.env.CAPTURE_M || '/dev/null', fullPage: true }).catch(() => { });
    assert.deepEqual(erreurs, []);
    await ctx.close();
  } finally { await b.close(); }
});
