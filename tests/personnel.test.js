const { test } = require('node:test');
const assert = require('node:assert');
const google = require('./google-simule');
const plain = (x) => JSON.parse(JSON.stringify(x));
function monter() {
  const g = google(); g.installer(); g.cle = g.PropertiesService.getScriptProperties().getProperty('ADMIN_KEY'); g.tel = g.cleTel_();
  g.co = (id, pin) => g.appel({ action: 'connexion_visage', tel: g.tel, id, pin });
  g.f = (id) => g.lire_('Magasiniers').find((m) => m.id === id);
  return g;
}

test('arrivée : proposée avec l\'équipe de son département, ajoutée en un clic, connectée avec le numéro d\'Odoo', () => {
  const g = monter(), r = g.adminPersonnel(g.cle, 'comparer');
  assert.deepEqual(plain(r.personnel.ajouter.map((e) => [e.nom, e.equipe, e.code])), [['Fares Test', 'lac', false], ['Houda Test', 'lac', true], ['Mariem Test', 'lac', true]]);
  assert.ok(!JSON.stringify(r).includes('33333333'), 'le numéro ne sort jamais');
  assert.deepEqual(plain(g.adminPersonnel(g.cle, 'ajouter', 2, 'lac').personnel.ajouter.map((e) => e.id)), [15, 4]);
  assert.equal(g.co('M2', '33333333').site, 'lac');
  assert.throws(() => g.adminPersonnel(g.cle, 'ajouter', 4, ''), /équipe/);
});

test('départ : fiche archivée dans Odoo = accès coupé le matin, session fermée ; retour = même fiche', () => {
  const g = monter(), jeton = g.co('M3', '11111111').jeton;
  assert.ok(g.appel({ action: 'accueil', jeton }).ok);
  g.odoo.employes[0].active = false;
  assert.ok(g.haccpQuotidien().includes('departs'));
  assert.equal(g.appel({ action: 'accueil', jeton }).erreur, 'SESSION');
  assert.match(g.co('M3', '11111111').erreur, /inconnue/);
  assert.ok(!g.appel({ action: 'visages', tel: g.tel }).gens.some((x) => x.id === 'M3'));
  assert.ok(g.adminDonnees(g.cle).magasiniers.find((m) => m.id === 'M3').parti);
  assert.deepEqual(plain(g.comparerPersonnel_().partis), []);
  g.odoo.employes[0].active = true;
  assert.ok(g.adminPersonnel(g.cle, 'comparer').personnel.ajouter.some((e) => e.id === 3));
  assert.equal(g.f('M3').actif, 'non', 'jamais rouvert tout seul');
  g.adminPersonnel(g.cle, 'ajouter', 3, 'depot'); assert.ok(g.co('M3', '11111111').ok); assert.equal(g.lire_('Magasiniers').filter((m) => m.employe_id == 3).length, 1);
});

test('coupé à la main : ni rouvert ni reproposé ; employé absent d\'Odoo ou Odoo en panne : rien ne change', () => {
  const g = monter(), m = g.f('M8');
  g.adminMagasinier(g.cle, { id: 'M8', nom: m.nom, email: m.email, actif: false });
  assert.ok(!g.comparerPersonnel_().ajouter.some((e) => e.id === 8)); assert.equal(g.f('M8').actif, 'non');
  g.odoo.employes = []; g.comparerPersonnel_(); assert.equal(g.f('M3').actif, 'oui');
  g.odoo.execute = () => { throw new Error('panne'); };
  assert.throws(() => g.comparerPersonnel_(), /panne/); assert.equal(g.f('M3').actif, 'oui'); assert.doesNotThrow(() => g.haccpQuotidien());
});

test('codes : corrigé ou ajouté dans Odoo = repris ; personnalisé = gardé jusqu\'à « Reprendre »', () => {
  const g = monter();
  g.odoo.employes[0].identification_id = '99999999'; g.odoo.employes[2].identification_id = '66666666';
  assert.deepEqual(plain(g.comparerPersonnel_().codes), ['Riadh Sassi', 'Ahmed Soussi']);
  assert.ok(g.co('M3', '99999999').ok && g.co('M18', '66666666').ok);
  const m = g.f('M3'); g.adminMagasinier(g.cle, { id: 'M3', nom: m.nom, email: m.email, pin: '1234' });
  assert.deepEqual(plain(g.comparerPersonnel_().codes), []); assert.ok(g.co('M3', '1234').ok);
  g.adminPersonnel(g.cle, 'code', 'M3'); assert.ok(g.co('M3', '99999999').ok);
  g.odoo.pasRH = true; assert.deepEqual(plain(g.comparerPersonnel_().codes), [], 'sans les droits RH, les codes restent'); assert.ok(g.co('M3', '99999999').ok);
});

test('bloqué après 5 erreurs : visible et débloqué dans l\'admin', () => {
  const g = monter(); for (let i = 0; i < 5; i++) g.co('M3', '0000');
  assert.ok(g.adminDonnees(g.cle).magasiniers.find((m) => m.id === 'M3').bloque);
  g.adminPersonnel(g.cle, 'debloquer', 'M3'); assert.ok(g.co('M3', '11111111').ok);
});

test('fiche faite à la main : reliée à l\'employé Odoo de même nom, deux accès coupés au départ', () => {
  const g = monter();
  g.ajouter_('Magasiniers', { id: 'MX', employe_id: '', nom: 'Fares Test', email: 'x@y.tn', sel: 's', pin_hash: g.hash_('s', '12345678'), pin_source: 'perso', actif: 'oui' });
  g.adminPersonnel(g.cle, 'comparer'); assert.equal(Number(g.f('MX').employe_id), 15);
  g.ajouterPersonnel_(15, 'lac'); assert.equal(g.f('M15').site, 'lac');
  g.odoo.employesLac[2].identification_id = '12345678'; assert.deepEqual(plain(g.comparerPersonnel_().codes), [], 'code déjà pris par son autre accès');
  g.odoo.employesLac[2].active = false; assert.equal(g.comparerPersonnel_().partis.length, 2);
});

test('changer d\'équipe : même visage et même code, l\'autre interface ; une exception au département est proposée au bon endroit', () => {
  const g = monter(); g.adminPersonnel(g.cle, 'ajouter', 2, 'lac');
  g.adminMagasinier(g.cle, { id: 'M2', nom: 'Houda Test', email: '', site: 'depot' });
  assert.ok(g.co('M2', '33333333').emplacements); assert.equal(g.appel({ action: 'visages', tel: g.tel }).gens.find((x) => x.id === 'M2').site, 'depot');
  g.odoo.employesLac.push({ id: 12, name: 'NOUR TEST', identification_id: '12121212' });
  assert.equal(g.comparerPersonnel_().ajouter.find((e) => e.id === 12).equipe, 'depot');
});
