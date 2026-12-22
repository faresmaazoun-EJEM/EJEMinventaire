/* Déconnexion automatique : encore connecté à 7 h 50 sans activité, déconnecté après 8 h. Lancer : node tests/inactivite-ecran.js */
const { chromium } = require('playwright'), fs = require('fs'), path = require('path');
(async () => {
  const b = await chromium.launch(), racine = path.join(__dirname, '..'); let ko = 0;
  const essai = async (nom, min, attendu, enRoute) => {
    const c = await b.newContext({ serviceWorkers: 'block' }), p = await c.newPage();
    await p.clock.install({ time: new Date('2026-12-22T08:00:00Z') });
    await c.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.hostname !== 'app.test') return r.fulfill({ json: { ok: false, erreur: 'Hors ligne' } });
      const f = path.join(racine, u.pathname === '/' ? 'index.html' : u.pathname);
      return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' });
    });
    await p.addInitScript(([m, r]) => { if (sessionStorage.pose) return; sessionStorage.pose = 1; localStorage.setItem('jeton', 'J'); localStorage.setItem('act', String(Date.now() - (r ? 0 : m * 60000))); }, [min, enRoute]);
    await p.goto('https://app.test/');
    if (enRoute) { await p.clock.fastForward(min * 60000); await p.waitForTimeout(400); }
    const la = await p.evaluate(() => { const v = localStorage.getItem('jeton'); return !!v && v !== 'null'; });
    const ok = la === attendu; if (!ok) ko++;
    console.log((ok ? 'ok  ' : 'KO  ') + nom);
    await c.close();
  };
  await essai('rouverte après 7 h 50 : encore connecté', 470, true);
  await essai('rouverte après 8 h 10 : déconnecté', 490, false);
  await essai('restée ouverte 7 h 50 : encore connecté', 470, true, true);
  await essai('restée ouverte 8 h 10 : déconnecté', 490, false, true);
  await b.close(); process.exit(ko ? 1 : 0);
})();
