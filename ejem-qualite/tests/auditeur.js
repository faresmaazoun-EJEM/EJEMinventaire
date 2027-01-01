// Parcours de l'auditeur : ouvre toutes les pages sur ordinateur, tablette et téléphone, cherche les trous, puis fabrique le dossier PDF. node tests/auditeur.js [dossier captures] ; VUE=pc, tab ou tel : une seule taille
process.on("unhandledRejection", (e) => { console.error(e.message.slice(0, 300)); process.exit(1); });
const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), { page } = require('./ecran.js'), out = process.argv[2], vraies = process.env.PREUVES;
// Les circuits doivent suivre l'appli : codes connus, et chaque règle, résultat ou preuve d'une activité rattaché à une étape.
const src = fs.readFileSync(path.join(__dirname, '../apps-script/Auditeur.html'), 'utf8'), bloc = (n, f) => new Function('return ' + src.split('const ' + n + ' = ')[1].split('\n' + f + ';')[0] + '\n' + f)();
const CIRCUITS = bloc('CIRCUITS', '}'), ACT = bloc('ACT', ']'), KP = [...src.matchAll(/^ *\{ id: '(\w+)', k: '\w+', p: '(\w+)'/gm)].map((m) => ({ id: m[1], p: m[2] })), manque = [];
for (const a of ACT.filter((x) => x.id !== 'base')) {
  const c = CIRCUITS[a.id], tous = (f) => c.e.flatMap((e) => e[f]), docs = new Set(ACT.flatMap((x) => x.d)), listes = new Set(ACT.flatMap((x) => x.l));
  a.d.filter((d) => d !== c.c && !tous('d').includes(d)).forEach((d) => manque.push(a.n + ' : ' + d + ' sans étape')); a.l.filter((l) => !tous('l').includes(l)).forEach((l) => manque.push(a.n + ' : preuve ' + l + ' sans étape')); KP.filter((k) => k.p === a.id && !tous('k').includes(k.id)).forEach((k) => manque.push(a.n + ' : résultat ' + k.id + ' sans étape'));
  tous('d').filter((d) => !docs.has(d)).concat(tous('l').filter((l) => !listes.has(l)), tous('k').filter((k) => !KP.some((x) => x.id === k))).forEach((x) => manque.push(a.n + ' : ' + x + ' inconnu'));
}
if (KP.length !== 19) manque.push(KP.length + ' résultats lus au lieu de 19'); if (manque.length) { console.error(manque.join('\n')); process.exit(1); }
(async () => {
  const b = await chromium.launch(), erreurs = []; process.on("exit", () => { if (erreurs.length && !process.exitCode) console.error([...new Set(erreurs)].join("\n")); });
  for (const [nom, vp] of [['pc', { width: 1280, height: 860 }], ['tab', { width: 820, height: 1100 }], ['tel', { width: 390, height: 844 }]].filter((x) => !process.env.VUE || x[0] === process.env.VUE)) {
    const p = await b.newPage({ viewport: vp, deviceScaleFactor: 1 }).then((q) => { q.setDefaultTimeout(5000); return q; }), vu = new Set(), err = (t) => erreurs.push(nom + ' : ' + t);
    p.on('pageerror', (e) => err(e.stack.slice(0, 300))); p.on('console', (m) => { if (m.type() === 'error' && !/drive\.google|ERR_|frame/.test(m.text())) err(m.text()); });
    await p.route('**/drive.google.com/**', (r) => r.fulfill({ body: '<p>PDF</p>', contentType: 'text/html' })); await p.route('**/fonts.googleapis.com/**', (r) => r.abort());
    await p.setContent(page() + (vraies ? '<script>var VRAIES=' + fs.readFileSync(vraies, 'utf8') + ';preuvesExemple=function(){return VRAIES}</script>' : '')); await p.waitForSelector('#aud .act');
    await p.waitForFunction(() => /Preuves lues le|Une partie des preuves/.test(document.getElementById('aud').textContent));
    const controle = async (ou) => {
      const x = await p.evaluate(() => { const a = document.getElementById('aud'); return { t: a.innerText, l: document.documentElement.scrollWidth - innerWidth, h: a.querySelectorAll('h1').length, vide: [...a.querySelectorAll('button')].filter((q) => !q.textContent.trim() && !q.getAttribute('aria-label')).length }; });
      const m = /undefined|NaN|null|\[object|Invalid|\{\{|Infinity/.exec(x.t); if (m) err(ou + ' : « ' + x.t.slice(Math.max(0, m.index - 60), m.index + 40).replace(/\n/g, ' ') + ' »'); if (x.l > 0) err(ou + ' : page trop large de ' + x.l + ' px'); if (x.h !== 1) err(ou + ' : ' + x.h + ' titres'); if (x.vide) err(ou + ' : bouton sans nom');
      if (out && !vu.has(ou)) await p.screenshot({ path: path.join(out, nom + '-' + String(vu.size).padStart(2, '0') + '-' + ou.replace(/[^\w]+/g, '_').slice(0, 40) + '.png'), fullPage: true }); vu.add(ou);
    };
    const nav = (i) => p.click('#aud .nav button:nth-child(' + (i + 1) + ')'), titre = () => p.textContent('#aud h1');
    await controle('plan'); await nav(1); await controle('graphiques'); await nav(2); await controle('questions');
    const nq = await p.locator('#aud .cl > button').count(); if (nq !== 18) err(nq + ' questions'); for (let i = 0; i < nq; i++) { await p.locator('#aud .cl > button').nth(i).click(); await controle('question ' + i); }
    await nav(3); await controle('lexique'); await nav(4); await controle('dossier vide'); await nav(0);
    // chaque activité, puis chaque règle, résultat et dossier de preuves, et la première preuve de chaque dossier
    for (let a = 0; a < 6; a++) {
      await nav(0); if (a < 5) await p.locator('#aud .act').nth(a).click(); else await p.click('#aud .rac button'); const act = await titre(); await controle('activite ' + act);
      // le circuit : toutes les étapes, et chaque lien ouvre une page puis revient
      if (a < 5) {
        const c = CIRCUITS[ACT[a].id], liens = p.locator('#aud .ctr button'); if (await p.locator('#aud .ce').count() !== c.e.length) err(act + ' : étapes du circuit'); if (!(await p.textContent('#aud .sec p')).includes(c.c)) err(act + ' : fiche du circuit');
        for (let i = 0; i < await liens.count(); i++) { const l = await liens.nth(i).textContent(); await liens.nth(i).click(); if (await titre() === act) err(act + ' : lien mort « ' + l + ' »'); else await p.click('#aud .bk'); if (await titre() !== act) err(act + ' : retour perdu depuis « ' + l + ' »'); }
      }
      const n = await p.locator('#aud .side section button.row').count();
      for (let i = 0; i < n; i++) {
        await p.locator('#aud .side section button.row').nth(i).click(); const t = await titre(); await controle(act + ' ' + t);
        if (await p.locator('#aud .side > div > .rows > button.row').count() && !(await p.locator('#aud .phr').count())) { await p.locator('#aud .side > div > .rows > button.row').first().click(); await controle('preuve ' + t); await p.click('#aud .bk'); }
        else if (await p.locator('#aud .fra button').count()) { await p.locator('#aud .fra button').first().click(); await controle('nombre ' + t); await p.click('#aud .bk'); }
        await p.click('#aud .bk'); if (await titre() !== act) err('Retour perdu depuis ' + t);
      }
    }
    // recherche : le curseur reste dans la case ; visite guidée ; dossier
    await nav(0); await p.type('#rech', 'hygiene'); if (await p.inputValue('#rech') !== 'hygiene' || !(await p.locator('#aud .row').count())) err('recherche'); await controle('recherche'); await p.fill('#rech', '');
    await p.click('#aud .act1 .bt'); for (let i = 0; i < 4; i++) { await controle('visite ' + i); await p.click('#aud .vis .bt'); } await controle('visite 4'); if (!(await p.isVisible('.doc iframe'))) err('document pas affiché');
    await p.evaluate(() => { window.IFR = document.querySelector('.doc iframe'); }); await p.click('#aud .bts .bt:nth-child(3)'); if (!(await p.evaluate(() => window.IFR.isConnected))) err('l’aperçu se recharge'); await p.click('#aud .vis .bt');
    await p.locator('#aud .act').first().click(); await p.locator('#aud button.row', { hasText: 'Livraisons fournisseurs' }).click(); await p.click('#aud .bts .bt'); await p.locator('#aud .fra button').first().click(); await p.locator('#aud button.row', { hasText: 'FOURNISSEUR' }).first().click().catch(() => {}); await p.click('#aud .bts .bt');
    await nav(4); if ((await p.locator('#aud .row').count()) !== 3) err('dossier : 3 éléments attendus'); await controle('dossier'); const d = p.waitForEvent('download'); await p.click('#aud .bts .bt'); const f = await (await d).path(), o = fs.readFileSync(f); if (o.slice(0, 4).toString() !== '%PDF' || o.length < 20000) err('dossier PDF'); if (out && nom === 'pc') fs.copyFileSync(f, path.join(out, 'dossier.pdf'));
    await p.click('#aud .nav button:last-child'); if (!(await p.isVisible('#ges .carte')) || await p.isVisible('#aud .top')) err('Gérer'); await p.click('[data-a="auditeur"]'); if (!(await p.isVisible('#aud .top'))) err('retour à la vue auditeur');
    console.log(nom + ' : ' + vu.size + ' écrans'); await p.close();
  }
  // aucun comptage fini dans l'année : ce n'est pas une preuve illisible
  for (const [panne, attendu] of [[[], 'Aucun comptage fini'], [['Écarts de stock : essai'], 'Pas lisible pour le moment']]) {
    const p = await b.newPage({ viewport: { width: 1280, height: 860 } }); await p.route(/^https?:/, (r) => r.abort());
    await p.setContent(page() + '<script>{const f=preuvesExemple;preuvesExemple=function(){const r=f();r.ecarts=null;r.erreurs=' + JSON.stringify(panne) + ';return r}}</script>'); await p.waitForFunction(() => /Preuves lues le|Une partie des preuves/.test(document.getElementById('aud').textContent));
    await p.locator('#aud .act', { hasText: 'Stocker et livrer' }).click(); await p.locator('#aud .side section button.row', { hasText: 'Écarts de stock' }).first().click();
    if (!(await p.textContent('#aud')).includes(attendu)) erreurs.push('écarts de stock : « ' + attendu + ' » attendu'); await p.close();
  }
  await b.close(); if (erreurs.length) { console.error([...new Set(erreurs)].join('\n')); process.exit(1); } console.log('Parcours de l’auditeur : aucune erreur.');
})();
