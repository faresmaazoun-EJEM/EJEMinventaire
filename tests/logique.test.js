const test = require('node:test');
const assert = require('node:assert');
const L = require('../logique.js');

test('codes : exact, puis souple (casse/espaces) sauf ambiguïté', () => {
  const f = L.indexCodes({ 'Palette de 48 CARTONS': { p: 1, u: 48 }, 'palette X': { p: 2, u: 1 }, 'PALETTE X': { p: 3, u: 1 } });
  assert.deepEqual(f('Palette de 48 CARTONS'), { p: 1, u: 48 });
  assert.deepEqual(f(' palette  de 48 cartons '), { p: 1, u: 48 });
  assert.deepEqual(f('PALETTE X'), { p: 3, u: 1 });
  assert.equal(f('Palette x'), null, 'ambigu → refusé');
  assert.equal(f('inconnu'), null);
});

test('anti double-lecture caméra', () => {
  const f = L.filtreLecture();
  assert.equal(f.lire('A', 0), 'nouveau'); f.compte('A', 0);
  assert.equal(f.lire('A', 120), 'present');
  assert.equal(f.lire('A', 900), 'present', 'toujours dans l\'image');
  assert.equal(f.lire('A', 2500), 'nouveau', 'sortie puis revenue > 1 s : comptée (délai de sécurité 1 s)');
  f.compte('A', 2500);
  assert.equal(f.lire('B', 2600), 'nouveau');
  const g = L.filtreLecture({ absentMs: 300 });
  assert.equal(g.lire('C', 0), 'nouveau'); g.compte('C', 0);
  assert.equal(g.lire('C', 800), 'rapide', 'revenue < 1 s après le comptage : confirmation');
  assert.equal(f.lire('A', 9000), 'nouveau');
});

test('palettes +/- et total', () => {
  const c = {};
  L.bouger(c, 7, 1000, 1); L.bouger(c, 7, 1000, 1); L.bouger(c, 8, 500, 1);
  assert.deepEqual(c[7], { u: 2000, n: 2 });
  assert.equal(L.totalPalettes(c), 3);
  L.bouger(c, 8, 500, -1); L.bouger(c, 8, 500, -1);
  assert.equal(c[8], undefined);
});

test('cadence et fin estimée', () => {
  const t0 = 1e9, temps = Array.from({ length: 20 }, (_, i) => t0 + i * 30000);
  const c = L.cadence(temps, 100, t0 + 600000);
  assert.equal(c.parMin, 2);
  assert.equal(L.cadence(temps.slice(0, 3), 10, t0 + 60000), null);
});

test('bouger : la marque « corrigé à la main » reste, même à 0 palette', () => {
  const L = require('../logique.js');
  const c = { 7: { u: 100, n: 2, m: 1 } };
  L.bouger(c, 7, 50, -1); assert.deepEqual(c[7], { u: 50, n: 1, m: 1 });
  L.bouger(c, 7, 50, -1); assert.deepEqual(c[7], { u: 0, n: 0, m: 1 });
  const d = { 8: { u: 50, n: 1 } }; L.bouger(d, 8, 50, -1); assert.equal(d[8], undefined);
});

test('compteur d\'échéance : inventaire le 27, HACCP idéal le 15 puis limite le 25', () => {
  const k = (j, fini, limite, ideal) => { const x = L.compteurMois(new Date(2026, 11, j, 23, 30), fini, limite, ideal); return x.c + ' ' + x.t; };
  assert.deepEqual([19, 20, 25, 27, 28].map((j) => k(j, false, 27)), ['ok J-8', 'warn J-7', 'bad J-2', 'bad Dernier jour', 'bad Retard de 1 j']);
  assert.deepEqual([1, 15, 16, 22, 23, 25, 31].map((j) => k(j, false, 25, 15)), ['ok J-14', 'ok Aujourd’hui', 'warn J-9', 'warn J-3', 'bad J-2', 'bad Dernier jour', 'bad Retard de 6 j']);
  const n = (r, f) => { const x = L.compteurJours(r, f, '2027-03-31'); return x.c + ' ' + x.t; };
  assert.deepEqual([n(89), n(14), n(2), n(0), n(-3), n(5, true)], ['ok J-89', 'warn J-14', 'bad J-2', 'bad Dernier jour', 'bad Retard de 3 j', 'ok ✓ Terminé']);
  const t = (r) => { const x = L.compteurJours(r, false, '2027-12-31', '2027-12-30'); return x.c + ' ' + x.t + ' ' + x.s; };
  assert.deepEqual([t(30), t(2), t(1), t(0)], ['ok J-29 Les 30 et 31 décembre', 'bad J-1 Les 30 et 31 décembre', 'bad Aujourd’hui Les 30 et 31 décembre', 'bad Dernier jour Les 30 et 31 décembre']);
  assert.equal(L.compteurMois(new Date(2026, 11, 31), true, 27).s, 'Prochaine limite : 27 janvier');
});
