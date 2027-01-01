// Fiabilité dans Chromium, relais simulé : réponse perdue, serveur muet, page d'erreur de Google, pointage BL repris sur un autre téléphone, téléphone plein ; admin : Renvoyer et journal.
const { chromium } = require('playwright'), path = require('path'), assert = require('assert'), google = require('./google-simule');
(async () => {
  const g = google(); g.installer();
  const dir = path.join(__dirname, '..'), out = process.argv[2] || '/tmp', b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
  const erreurs = [], dialogues = []; let panne = null; const recus = [];
  async function tel(largeur = 360) {
    const c = await b.newContext({ viewport: { width: largeur, height: 740 }, deviceScaleFactor: 2 }), p = await c.newPage();
    p.on('pageerror', (e) => erreurs.push(e.message)); p.on('dialog', (d) => { dialogues.push(d.message()); d.accept(); });
    await p.route('**/*', async (r) => {
      const u = new URL(r.request().url());
      if (u.hostname === 'relais.test') {
        const q = JSON.parse(r.request().postData()); recus.push(q);
        const quoi = panne && panne.a === q.action && panne.n-- > 0 ? panne.t : '';
        if (quoi === 'coupe') return r.abort();
        const rep = quoi === 'html' ? '<html>Erreur Google</html>' : JSON.stringify(g.appel(q));
        if (quoi === 'perdu') return r.abort();          // fait sur le serveur, réponse jamais arrivée
        if (quoi === 'muet') return;                     // fait sur le serveur, aucune réponse
        return r.fulfill({ body: rep, contentType: 'application/json' });
      }
      if (u.hostname === 'app.test') return u.pathname === '/config.js' ? r.fulfill({ body: "window.RELAY_URL='https://relais.test/exec';window.DELAI_API={envoi:3000,autre:1500,reprise:200,attente:300};", contentType: 'text/javascript' }) : r.fulfill({ path: path.join(dir, u.pathname === '/' ? 'index.html' : u.pathname) });
      r.abort();
    });
    return p;
  }
  const entrer = async (p, pin) => { await p.goto('https://app.test/'); for (const k of pin) await p.click(`[data-k="${k}"]`); await p.waitForSelector('#bl'); };
  const chercher = async (p) => { await p.waitForSelector('#ch'); await p.fill('#ch', '4305'); await p.click('#go'); await p.click('[data-bl="500"]'); };
  const scan = async (p, c) => { await p.keyboard.type(c, { delay: 5 }); await p.keyboard.press('Enter'); await p.waitForTimeout(1100); };
  const fini = async (p) => { await p.click('#fin'); await p.click('.modal [data-r="1"]'); };
  const nb = (a) => recus.filter((q) => q.action === a).length;

  // 1. Page d'erreur de Google à l'ouverture du BL : redemandé tout seul.
  const p = await tel(); await entrer(p, '11111111'); await p.click('#bl');
  panne = { a: 'bl_ouvrir', n: 1, t: 'html' }; await chercher(p); await p.waitForSelector('#lbl .ligne'); assert.equal(nb('bl_ouvrir'), 2); assert.equal(dialogues.length, 0);
  await scan(p, '6191111111111'); await p.fill('#nbct', '2'); await p.keyboard.press('Enter');

  // 2. Téléphone quitté : le pointage est sur le serveur. Un collègue l'ouvre sur un autre téléphone et le continue.
  await p.click('#ret'); await p.waitForTimeout(300); assert.equal(nb('bl_sauver'), 1);
  const p2 = await tel(); await entrer(p2, '22222222'); await p2.click('#bl'); await chercher(p2); await p2.waitForSelector('.modal');
  assert.match(await p2.textContent('.boite'), /Riadh Sassi a déjà pointé 1 ligne de ce BL.*Continuer ce pointage/); await p2.screenshot({ path: out + '/f1-reprise.png' });
  await p2.click('.modal [data-r="1"]'); await p2.waitForSelector('#lbl .ligne'); assert.match(await p2.textContent('#lbl .ligne >> nth=0'), /2 cartons \/ 3/);
  await scan(p2, '6191111111111'); await scan(p2, 'Carton de 200 F'); await p2.fill('#nbct', '2'); await p2.keyboard.press('Enter'); await p2.waitForTimeout(300);

  // 3. Réponse perdue à la fin : renvoyé tout seul avec le même numéro, un seul contrôle, aucun message.
  panne = { a: 'bl_terminer', n: 1, t: 'perdu' }; await fini(p2); await p2.waitForSelector('.ok-rond'); assert.equal(dialogues.length, 0);
  g.neuf(); assert.equal(g.lire_('Controles').length, 1); const ids = recus.filter((q) => q.action === 'bl_terminer').map((q) => q.envoi_id); assert.equal(ids.length, 2); assert.equal(ids[0], ids[1]);

  // 4. Serveur muet : message clair après le délai, puis le nouvel essai réussit sans deuxième contrôle, et l'incident est noté.
  const p3 = await tel(); await entrer(p3, '11111111'); await p3.click('#bl'); await chercher(p3); await p3.waitForSelector('.modal'); await p3.click('.modal [data-r="1"]'); await p3.waitForSelector('#lbl .ligne');
  await scan(p3, '6191111111111'); await p3.fill('#nbct', '3'); await p3.keyboard.press('Enter'); await scan(p3, 'Carton de 200 F'); await p3.fill('#nbct', '2'); await p3.keyboard.press('Enter'); await p3.waitForTimeout(300);
  panne = { a: 'bl_terminer', n: 1, t: 'muet' }; await fini(p3); await p3.waitForTimeout(3600); assert.match(dialogues.pop(), /Le serveur met trop de temps à répondre.*réessayer ne fait pas de doublon/);
  await p3.waitForSelector('#fin'); await fini(p3); await p3.waitForSelector('.ok-rond'); g.neuf(); assert.equal(g.lire_('Controles').length, 2);
  assert.deepEqual(g.lire_('Journal').map((x) => [x.action, x.type, x.qui]), [['bl_terminer', 'attente', 'Riadh Sassi']]); assert.equal(g.mails.filter((m) => /problème/.test(m.subject)).length, 0);

  // 5. Sans réseau : message court, rien de noté comme panne du serveur.
  await p3.click('#acc'); await p3.waitForSelector('#bl'); await p3.click('#bl'); panne = { a: 'bl_chercher', n: 2, t: 'coupe' }; await p3.waitForSelector('#ch'); await p3.fill('#ch', '4306'); await p3.click('#go');
  await p3.waitForFunction(() => /Pas de réseau : réessaie/.test(document.body.textContent)); await p3.screenshot({ path: out + '/f2-reseau.png' }); assert.equal(await p3.evaluate(() => localStorage.getItem('incidents')), null);

  // 6. Téléphone plein : les listes d'articles laissent la place au pointage en cours.
  await p3.evaluate(() => { localStorage.setItem('ss3_ref', 'x'.repeat(2000000)); let n = 2900000; while (n > 0) { try { localStorage.setItem('bourre', 'y'.repeat(n)); break; } catch { n -= 50000; } } for (let i = 0, t = 20000; t > 0; i++) { try { localStorage.setItem('b' + i, 'z'.repeat(t)); } catch { t = Math.floor(t / 2); } } });
  panne = null; await p3.fill('#ch', '4306'); await p3.click('#go'); await p3.click('[data-bl="501"]'); await p3.waitForSelector('#lbl .ligne'); await scan(p3, 'Carton de 200 F');
  assert.ok(await p3.evaluate(() => !!localStorage.getItem('bl_501') && !localStorage.getItem('ss3_ref'))); assert.equal(dialogues.length, 0);

  // 7. Admin : envoi Odoo en échec, bouton Renvoyer, journal.
  g.setReglage_('mode', 'reel'); const jeton = g.appel({ action: 'connexion', email: 'depot.ejem@gmail.com', pin: '11111111' }).jeton; let inv;
  ['A', 'B', 'C'].forEach((zone) => { const d = g.appel({ action: 'demarrer', jeton, emplacement: 'SS1', zone }); inv = d.inventaire.id; g.appel({ action: 'finir_zone', jeton, part_id: d.inventaire.part_id, comptes: zone === 'A' ? { 100: { u: 96000, n: 2 } } : {} }); });
  const ex = g.odoo.execute; g.odoo.execute = (m, me, a, k) => { if (me === 'write') throw new Error('Serveur arrêté'); return ex(m, me, a, k); };
  g.appel({ action: 'terminer', jeton, inventaire_id: inv, comptes2: { 101: { u: 0, n: 0, x: 1 } } });
  const a = await tel(1280); await a.goto('https://app.test/admin.html#k=' + g.props.ADMIN_KEY); await a.waitForSelector('#pin input, #p-pin, input[type=password]');
  await a.evaluate((j) => { sessionStorage.setItem('admj', j); }, g.pinAdminEntrer_('2468').jeton); await a.reload(); const bouton = a.locator('button:has-text("Renvoyer")'); await bouton.waitFor(); await a.screenshot({ path: out + '/f3-renvoyer.png' });
  await bouton.click(); await a.waitForFunction(() => /Serveur arrêté/.test(document.getElementById('msg').textContent)); assert.ok(await bouton.isEnabled());
  g.odoo.execute = ex; await bouton.click(); await a.waitForFunction(() => /envoyé dans Odoo et contrôlé/.test(document.getElementById('msg').textContent)); assert.equal(await bouton.count(), 0); assert.equal(g.odoo.comptes[900].inventory_quantity, 96000);
  await a.evaluate(() => { document.getElementById('o-reg').hidden = false; journal(); }); await a.waitForSelector('#journal table'); assert.match(await a.textContent('#journal'), /Envoi Odoo en échec : 1.*terminer/s);
  await a.locator('#journal').scrollIntoViewIfNeeded(); await a.screenshot({ path: out + '/f4-journal.png' });
  assert.deepEqual(erreurs, []); await b.close(); console.log('fiabilité écran : OK');
})().catch((e) => { console.error(e); process.exit(1); });
