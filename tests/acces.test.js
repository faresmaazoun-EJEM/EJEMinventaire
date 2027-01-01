// Une page HtmlService donne à celui qui la reçoit toutes les fonctions du relais sans « _ » à la fin, sans connexion ni code PIN.
// Deux règles, vérifiées ici : l'adresse du relais ne rend que du texte, et une fonction sans « _ » contrôle la clé admin ou figure dans la liste.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const google = require('./google-simule');
const DIR = path.join(__dirname, '../relais');

/** Sans contrôle : points d'entrée, déclencheurs et fonctions à lancer dans l'éditeur. */
const PERMISES = ['doPost', 'doGet', 'bilanSoir', 'bilanSecours', 'haccpQuotidien', 'haccpSuite', 'suitesEnvois', 'verifierCle',
  'installer', 'lienAdmin', 'activerBilan', 'activerHaccp', 'activerRappel', 'annoncerVersionEditeur', 'creerCleQualite'];

test('l’adresse du relais ne rend que du texte, avec ou sans la clé', () => {
  const g = google(); g.installer();
  for (const e of [undefined, {}, { parameter: {} }, { parameter: { k: 'faux' } }, { parameter: { k: g.props.ADMIN_KEY } }]) {
    const r = g.doGet(e); assert.equal(typeof r.t, 'string'); assert.equal(r.html, undefined);
  }
  assert.doesNotMatch(g.doGet({ parameter: { k: 'faux' } }).t, new RegExp(g.props.ADMIN_KEY));
});

test('aucune page HtmlService rendue au navigateur dans tout le relais', () => {
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.gs'))) {
    for (const l of fs.readFileSync(path.join(DIR, f), 'utf8').split('\n')) if (/HtmlService\./.test(l)) assert.match(l, /\.getBlob\(\)|\.getAs\(|getContent\(\)/, f + ' : ' + l.trim().slice(0, 120));
  }
});

test('toute fonction sans « _ » contrôle la clé admin, ou figure dans la liste', () => {
  const ouvertes = [];
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.gs'))) {
    const s = fs.readFileSync(path.join(DIR, f), 'utf8');
    for (const m of s.matchAll(/^(?:async )?function\s*\*?\s*(\w*[^_\W])\s*\(/gm)) {
      if (!/\badmin_\(cle\)/.test(s.slice(m.index).split('\n').slice(0, 3).join('\n'))) ouvertes.push(m[1]);
    }
  }
  assert.deepEqual(ouvertes.sort(), [...PERMISES].sort());
});

test('ancienne connexion par e-mail fermée', () => {
  const g = google(); g.installer();
  const r = g.appel({ action: 'connexion', email: 'depot.ejem@gmail.com', pin: '11111111' });
  assert.equal(r.ok, false); assert.equal(r.jeton, undefined);
});
