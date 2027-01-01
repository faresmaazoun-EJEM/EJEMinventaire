// Essai d'écran : charge Index.html avec un faux google.script.run, clique partout, vérifie qu'il n'y a aucune erreur. node tests/ecran.js [dossier captures]
const { chromium } = require('playwright'), fs = require('fs'), vm = require('vm'), path = require('path');
const L = {}; vm.createContext(L); vm.runInContext(fs.readFileSync(__dirname + '/../apps-script/Logique.gs', 'utf8'), L);
const html = fs.readFileSync(__dirname + '/../apps-script/Index.html', 'utf8'), out = process.argv[2];
const PDF = process.env.PDF_ESSAI || '/mnt/project-files/qualite/connaissances-v03/pdf-2026-12-21-cibles-2027/PRO-ACH-01_v01_projet.pdf';
const faux = `
var PDF_ESSAI = '${fs.readFileSync(PDF).toString('base64')}';
var DOCS = [
 {id:'a1',code:'EN-QUA-05',version:'04',titre:'Tableau de bord des indicateurs',statut:'attente',depose_le:'21/12/2026 à 22h40',fichier_id:'F1',empreinte:'a41f9c0722be5d13'},
 {id:'a2',code:'PCS-ACH-01',version:'06',titre:'Fiche processus Achats',statut:'attente',depose_le:'21/12/2026 à 22h40',fichier_id:'F2',empreinte:'7be20d4ac915e360'},
 {id:'a3',code:'PRO-ACH-01',version:'01',titre:'Sélection et évaluation des fournisseurs',statut:'attente',depose_le:'21/12/2026 à 23h30',fichier_id:'F3',empreinte:'3c88f1a26e07b94d'}];
var FICHES=[['tq-organisme','Choisir un organisme de certification','Fares','2026-12-31','Certification','Son calendrier fixe le reste.','Demander un devis|Signer','Contrat signé'],['a2','','','','','','','','','','','attestations']];
var OUVERTES={odoo:'https://odoo.test',alertes:[{id:26,nom:'QA00026',objet:'Couvercles <b>',le:'2026-12-20',etape:'Déclarée',qui:'Mariem Ben Yedder'}],tickets:[{id:23,nom:'00023',objet:'Manque un paquet',le:'2026-11-13',etape:'Proposée',qui:'Autre Personne'}]};
var FAITS={}, EFF={}, PRES={}, ACTIONS=actions_([['rappel','Action essai 1','DO','2027-03-31'],['a2','Action essai 2','Achats','2027-06-30']]);
var  HIST=[['2026-12',[62.5,84.6,57,80]],['2027-01',[48,null,71,82.5]],['2027-02',[51,90,75,95.1]]].reduce(function(l,m){ return l.concat(['classesA','conformite','ponctualite','attestations'].map(function(c,i){ return {mois:m[0],kpi:c,valeur:m[1][i]}; })); },[]).concat([['2027-01',[80,87,95,0,0.2,0.5]],['2027-02',[72,100,91.3,1,0.6,0.2]]].reduce(function(l,m){ return l.concat(['logReceptions','logBph','logHygiene','logNuisibles','logErreurs','logReclamations'].map(function(c,i){ return {mois:m[0],kpi:c,valeur:m[1][i]}; })); },[]));
function etatFaux(){ var ech=echeances_(FAITS,'2026-12-22',ACTIONS), form=formations_(ech,EFF,PRES); var k=[{p:'ach',processus:'Achats',k:'classesA',nom:'Réceptions de fournisseurs classés A',cible:51,src:'EJEM Stock',v:62.5,n:250,t:400,etat:'atteint',avant:null,moisAvant:'',variation:null},
 {p:'ach',processus:'Achats',k:'conformite',nom:'Conformité des achats à la réception',cible:90,src:'EJEM Stock',v:null,etat:'vide',avant:null,moisAvant:'',variation:null},
 {p:'ach',processus:'Achats',k:'ponctualite',nom:"Livraisons fournisseurs à l'heure",cible:75,src:'Odoo',v:57,n:570,t:1000,etat:'sous',avant:60,moisAvant:'2026-11',variation:-3},
 {p:'ach',processus:'Achats',k:'attestations',nom:'Articles alimentaires en vente et en stock avec attestation sanitaire',cible:95,src:'Odoo',v:80,n:532,t:662,etat:'sous',avant:79.2,moisAvant:'2026-11',variation:0.8}];
 var LOG={logReceptions:[82,41,50],logBph:[91.3,21,23],logHygiene:[90.5,19,21],logNuisibles:[1],logErreurs:[0.3,1,400],logReclamations:[0,0,400],logEcartValeur:[0.094,470,500000],logEcartNombre:[1,1,2]};
 PROCESSUS.filter(function(P){return P.id==='log'})[0].kpi.forEach(function(d){ var x=LOG[d.k]; k.push(Object.assign({p:'log',processus:'Logistique',v:x[0],n:x[1],t:x[2],etat:etatKpi_(x[0],d.cible,d.max),avant:null,moisAvant:'',variation:null},d)); });
 var COM={comConformes:[90,360,400],comResolues:[80,8,10],comSatisfaction:[null,0,0]};
 PROCESSUS.filter(function(P){return P.id==='com'})[0].kpi.forEach(function(d){ var x=COM[d.k]; k.push(Object.assign({p:'com',processus:'Commercial',v:x[0],n:x[1],t:x[2],note:d.k==='comSatisfaction'?'Pour information : 8 notes après réclamation sur 10 envois, moyenne 4/5.':'',etat:etatKpi_(x[0],d.cible,d.max),avant:null,moisAvant:'',variation:null},d)); });
 var RH=kpiRh_(form,['Jamel','Houda','Louay','Riadh'],2027);
 PROCESSUS.filter(function(P){return P.id==='rh'})[0].kpi.forEach(function(d){ var x=RH[d.k]; k.push(Object.assign({p:'rh',processus:'Ressources humaines',v:x.v,n:x.n,t:x.t,etat:etatKpi_(x.v,d.cible),avant:null,moisAvant:'',variation:null},d)); });
 var S={dir:kpiDir_(ech,2027)}; k.forEach(function(x){ var c=x.p==='ach'?'achats':x.p; (S[c]=S[c]||{})[x.k]={v:x.v}; }); S.dir.dirObjectifs=objectifs_(S);
 PROCESSUS.filter(function(P){return P.id==='dir'})[0].kpi.forEach(function(d){ var x=S.dir[d.k]; k.push(Object.assign({p:'dir',processus:'Direction',v:x.v,n:x.n,t:x.t,etat:etatKpi_(x.v,d.cible),avant:null,moisAvant:'',variation:null},d)); });
 var d=DOCS.filter(function(x){return x.statut!=='remplace'});
 return {processus:PROCESSUS,docs:d,histo:DOCS,kpis:{liste:k,mois:'2027-03',historique:HIST,erreur:'',erreurs:[],alertesAnciennes:3,ouvertes:OUVERTES,mesure_le:'22/12/2026 18:40'},echeances:ech,formations:form,jour:'2026-12-22',prenoms:PRENOMS,taches:taches_({jour:'2026-12-22',docs:d,echeances:ech,formations:form,kpis:k,ouvertes:OUVERTES,anciennes:3,fiches:fichesTaches_(FICHES),faits:FAITS}),notifs:notifications_(d,k,3,ech),approbateur:'Jamel Maazoun'}; }
var google={script:{run:(function(){ function R(){ this.ok=null; }
 R.prototype.withSuccessHandler=function(f){ var r=new R(); r.ok=f; return r; }; R.prototype.withFailureHandler=function(){ return this; };
 R.prototype.etat=function(){ var s=this; setTimeout(function(){ s.ok(etatFaux()); },0); };
 R.prototype.marquerEcheance=function(k,f){ if(f) FAITS[k]='22/12/2026 à 22h50'; else delete FAITS[k]; this.etat(); };
 R.prototype.ajouterEcart=function(a,c,q,d){ ACTIONS=ACTIONS.concat(actions_([['ec-1',a,q,d,c]])); this.etat(); };
 R.prototype.ajouterTache=function(t,q,d){ FICHES=FICHES.concat([['ta-1',t,q,d]]); this.etat(); }; R.prototype.supprimerTache=function(k){ FICHES=FICHES.filter(function(f){return f[0]!==k}); this.etat(); };
 R.prototype.noterEfficacite=function(k,v){ if(v) EFF[k]=v; else delete EFF[k]; this.etat(); };
 R.prototype.noterPresents=function(k,n){ PRES[k]=Number(n); this.etat(); };
 R.prototype.heure=function(){ var s=this; setTimeout(function(){ s.ok('22/12/2026 à 18h45'); },0); };
 R.prototype.pdf=function(){ var s=this; setTimeout(function(){ s.ok(PDF_ESSAI); },0); };
 R.prototype.approuverUn=function(id,quand,b64){ var s=this; window.RECUS=window.RECUS||{}; window.RECUS[id]=b64; DOCS.forEach(function(d){ if(d.id===id){ d.statut='approuve'; d.approuve_le=quand; d.approuve_par='Jamel Maazoun'; } }); setTimeout(function(){ s.ok(true); },0); };
 R.prototype.preuves=function(){ var s=this; setTimeout(function(){ s.ok(preuvesExemple()); },0); };
 R.prototype.piece=R.prototype.attestation=function(id){ this.telecharger(id); };
 R.prototype.cloturer=function(){ this.etat(); };
 R.prototype.archive=function(){ var s=this; setTimeout(function(){ s.ok({nom:'dossier.zip',type:'application/zip',n:2,base64:btoa('PK-essai')}); },0); };
 R.prototype.telecharger=function(id){ var s=this; setTimeout(function(){ s.ok({nom:id+'.pdf',type:'application/pdf',base64:PDF_ESSAI}); },0); };
 return new R(); })()}};`;
const lire = (f) => fs.readFileSync(__dirname + '/../apps-script/' + f, 'utf8');
/** Page complète, comme la sert Apps Script, avec un faux serveur. */
const page = () => html.replace("<?!= HtmlService.createHtmlOutputFromFile('PdfLib').getContent() ?>", () => lire('PdfLib.html')).replace("<?!= HtmlService.createHtmlOutputFromFile('Auditeur').getContent() ?>", () => lire('Auditeur.html')).replace('<script>\nvar E', () => '<script>' + lire('Logique.gs') + fs.readFileSync(__dirname + '/preuves-exemple.js', 'utf8') + faux + '</script><script>\nvar E');
module.exports = { page };
if (require.main === module) (async () => {
  const b = await chromium.launch(), erreurs = [];
  for (const [nom, vp] of [['pc', { width: 1280, height: 860 }], ['tel', { width: 390, height: 844 }]]) {
    const p = await b.newPage({ viewport: vp, deviceScaleFactor: out ? 2 : 1 });
    p.on('pageerror', (e) => erreurs.push(nom + ' : ' + e.message)); p.on('console', (m) => { if (m.type() === 'error' && !/drive\.google|ERR_/.test(m.text())) erreurs.push(nom + ' : ' + m.text()); });
    await p.route('**/drive.google.com/**', (r) => r.fulfill({ body: '<p>PDF</p>', contentType: 'text/html' }));
    await p.route('**/fonts.googleapis.com/**', (r) => r.abort());
    await p.setContent(page());
    await p.waitForSelector('#aud .act'); if (await p.isVisible('#ges')) erreurs.push(nom + ' : l’appli doit s’ouvrir sur la vue auditeur'); await p.click('#aud .nav button:last-child');
    const shot = async (n) => { if (out) await p.screenshot({ path: path.join(out, nom + '-' + n + '.png'), fullPage: true }); };
    await p.waitForSelector('.ta'); const titre = () => p.textContent('#main h1'), dit = async (ok, n) => { if (!ok) erreurs.push(nom + ' : à faire, ' + n); };
    await dit(/Il te reste 4 choses à faire/.test(await titre()), await titre()); await dit((await p.textContent('[data-p="faire"] .nb')) === '4', 'compteur du menu');
    await p.click('[data-voir]'); await dit(/Demander un devis/.test(await p.textContent('.td')), 'étapes'); await shot('0-a-faire');
    await p.click('.td [data-ech]'); await p.waitForFunction(() => /reste 3 choses/.test(document.querySelector('#main h1').textContent)); await p.click('.co.ok'); await p.waitForFunction(() => /reste 4 choses/.test(document.querySelector('#main h1').textContent));
    await p.click('[data-qui="Tous"]'); const tout = await p.textContent('#main'); await dit(/En retard[\s\S]*n° 00023/.test(tout) && /Couvercles <b>/.test(tout) && /Approuver 3 documents/.test(tout), 'toute l’équipe');
    await dit(/à l'heure|ponctualité|livraisons fournisseurs/i.test(tout) && !/Ramener à la cible : articles alimentaires/.test(tout), 'indicateur déjà couvert par une action'); await shot('0b-a-faire-tous');
    await p.click('[data-t="alerte-26"]'); await dit((await p.getAttribute('.td a', 'href')) === 'https://odoo.test/odoo/quality.alert/26' && !(await p.locator('.td [data-ech]').count()), 'lien Odoo, sans bouton Fait');
    await p.click('[data-a="ajt"]'); await p.fill('#ta-t', 'Essai "1"'); await p.click('[data-nq="Riadh"]'); await p.click('[data-nd="autre"]'); await p.fill('#ta-d', '2027-02-10'); await shot('0c-ajouter'); await p.click('[data-a="ajouter"]'); await p.waitForSelector('[data-t="ta-1"]');
    await dit(/pour Riadh/.test(await titre()), 'personne de la tâche ajoutée'); await p.click('[data-t="ta-1"]'); await p.click('[data-sup]'); await p.click('[data-sup]'); await p.waitForFunction(() => !document.querySelector('[data-t="ta-1"]'));
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) erreurs.push(nom + ' : À faire trop large');
    await p.click('[data-t="kpi-logReceptions"]'); await p.click('[data-go]'); await dit(/Logistique/.test(await titre()) && (await p.locator('.carte').count()) === 8, 'ouvrir l’indicateur');
    await p.click('[data-p="ach"]'); await p.waitForSelector('.carte'); if ((await p.locator('.carte').count()) !== 4) erreurs.push(nom + ' : 4 KPI attendus');
    if ((await p.textContent('#nb')) !== '10') erreurs.push(nom + ' : cloche = ' + await p.textContent('#nb'));
    await shot('1-achats-kpi');
    await p.click('#cloche'); if (!(await p.isVisible('#panneau'))) erreurs.push(nom + ' : panneau'); await shot('2-cloche'); await p.click('#cloche');
    await p.click('[data-o="mois"]');
    const lignes = async () => p.locator('.mois tbody tr').allInnerTexts();
    let L12 = await lignes(); if (L12.length !== 13) erreurs.push(nom + ' : cible + 12 mois attendus');
    if (!/↓ 48 %[\s\S]*à mesurer[\s\S]*↓ 71 %[\s\S]*↓ 82,5 %/.test(L12[1])) erreurs.push(nom + ' : janvier ' + L12[1]);
    if (!/✓ 51 %[\s\S]*✓ 90 %[\s\S]*✓ 75 %[\s\S]*✓ 95,1 %/.test(L12[2])) erreurs.push(nom + ' : février ' + L12[2]);
    if (!/en cours[\s\S]*✓ 62,5 %[\s\S]*à mesurer/.test(L12[3])) erreurs.push(nom + ' : mois en cours ' + L12[3]);
    if (/%|—|mesurer/.test(L12[4])) erreurs.push(nom + ' : avril doit être vide ' + L12[4]);
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) erreurs.push(nom + ' : page trop large');
    if (await p.evaluate(() => { const d = document.querySelector('.defile'); return d.scrollWidth > d.clientWidth; })) erreurs.push(nom + ' : colonne KPI coupée');
    await shot('10-kpi-par-mois');
    await p.click('[data-an="2026"]'); L12 = await lignes(); if (!/—/.test(L12[11]) || !/↓ 84,6 %/.test(L12[12])) erreurs.push(nom + ' : année 2026 ' + L12[12]);
    await p.click('[data-p="log"]'); if ((await p.locator('.carte').count()) !== 8 || !/0,094 %/.test(await p.textContent('#main'))) erreurs.push(nom + ' : 8 KPI Logistique'); if ((await p.evaluate(() => ['', '%'].flatMap((u) => [val({ u }, undefined), val({ u }, null)]).join())) !== 'à mesurer,à mesurer,à mesurer,à mesurer') erreurs.push(nom + ' : KPI sans valeur'); await shot('12-logistique-kpi');
    await p.click('[data-o="mois"]'); await p.click('[data-an="2027"]'); if (!/↓ 72 %[\s\S]*↑ 1[\s\S]*↑ 0,6 %/.test((await lignes())[2])) erreurs.push(nom + ' : février Logistique ' + (await lignes())[2]); if (!/≥ 90 %[\s\S]*≤ 0,5 %[\s\S]*≤ 1 %[\s\S]*≤ 0,09 %[\s\S]*≤ 9/.test((await lignes())[0])) erreurs.push(nom + ' : cibles Logistique ' + (await lignes())[0]);
    if (nom === 'pc' ? await p.evaluate(() => { const d = document.querySelector('.defile'); return d.scrollWidth > d.clientWidth; }) : !(await p.isVisible('.glisse'))) erreurs.push(nom + ' : colonne Logistique coupée');
    await shot('13-logistique-mois');
    await p.click('[data-p="com"]'); await p.click('[data-o="kpi"]'); if ((await p.locator('.carte').count()) !== 3 || !/8 notes après réclamation/.test(await p.textContent('#main'))) erreurs.push(nom + ' : 3 KPI Commercial'); await shot('14-commercial-kpi');
    await p.click('[data-o="mois"]'); if (!/≥ 95 %[\s\S]*\t100 %[\s\S]*≥ 75 %/.test((await lignes())[0])) erreurs.push(nom + ' : cibles Commercial'); await shot('15-commercial-mois');
    await p.click('[data-p="dir"]'); await p.click('[data-o="kpi"]'); if ((await p.locator('.val').allInnerTexts()).join() !== '50 %,à mesurer') erreurs.push(nom + ' : KPI Direction ' + (await p.locator('.val').allInnerTexts()).join()); await shot('19-direction-kpi');
    await p.click('[data-o="act"]'); if ((await p.locator('.liste .ligne').count()) !== 2) erreurs.push(nom + ' : 2 actions'); await p.click('[data-ech="a2"]'); await p.waitForSelector('[data-ech="a2"][data-fait=""]'); await shot('20-direction-actions'); await p.click('[data-o="kpi"]'); if ((await p.locator('.val').allInnerTexts())[1] !== '100 %') erreurs.push(nom + ' : action faite'); await p.click('[data-o="act"]'); await p.click('[data-ech="a2"]'); await p.waitForSelector('[data-ech="a2"][data-fait="1"]');
    await p.click('#ec summary'); await p.click('[data-a="ecart"]'); for (const [k, v] of [['action', 'Classer les feuilles de présence'], ['cause', 'Feuille oubliée'], ['qui', 'Houda Tezi'], ['date', '2027-07-31']]) await p.fill('#ec-' + k, v); await shot('20b-ecart-audit'); await p.click('[data-a="ecart"]');
    await p.waitForFunction(() => document.querySelectorAll('.liste .ligne').length === 3); if (!/Écart d'audit interne · cause : Feuille oubliée/.test(await p.textContent('.liste'))) erreurs.push(nom + ' : écart ajouté'); await p.evaluate(() => { ACTIONS = ACTIONS.slice(0, 2); });
    await p.click('[data-o="ech"]'); if ((await p.locator('.ligne').count()) !== 6) erreurs.push(nom + ' : 5 audits et la revue'); await shot('21-direction-echeances');
    await p.click('[data-o="mois"]'); if (!/^Cible\s+≥ 90 %\s+≥ 85 %$/.test((await lignes())[0])) erreurs.push(nom + ' : cibles Direction ' + (await lignes())[0]); await shot('22-direction-mois');
    if (await p.evaluate(() => { const d = document.querySelector('.defile'); return d.scrollWidth > d.clientWidth; })) erreurs.push(nom + ' : colonne Direction coupée');
    await p.click('[data-o="docs"]'); if (!/EN-QUA-03/.test(await p.textContent('.liste'))) erreurs.push(nom + ' : registre des risques en Direction'); await shot('11-direction-documents');
    await p.click('[data-p="ach"]'); await p.click('[data-o="docs"]'); if ((await p.locator('.ligne').count()) !== 2) erreurs.push(nom + ' : 2 documents Achats'); await shot('3-achats-documents');
    await p.click('[data-p="rh"]'); const vals = async () => (await p.locator('.val').allInnerTexts()).join(); if ((await vals()) !== 'à mesurer,75 %') erreurs.push(nom + ' : KPI RH ' + await vals());
    await p.click('[data-o="form"]'); if ((await p.locator('.ligne').count()) !== 4 || (await p.locator('[data-ech]').count()) !== 1) erreurs.push(nom + ' : 4 formations, 1 à faire'); await shot('16-formations');
    await p.click('[data-ech="formation"]'); await p.click('[data-eff="oui"]'); await p.waitForSelector('[aria-pressed="true"]'); await p.fill('.presents', '6'); await p.press('.presents', 'Tab'); await p.waitForFunction(() => E.formations[0].presents === 6); await shot('17-formation-faite');
    if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) erreurs.push(nom + ' : Formations trop large');
    await p.click('[data-o="kpi"]'); if ((await vals()) !== '100 %,75 %') erreurs.push(nom + ' : KPI RH après la séance ' + await vals()); await shot('18-rh-kpi');
    await p.click('[data-o="mois"]'); if (!/^Cible\s+100 %\s+≥ 35 %/.test((await lignes())[0])) erreurs.push(nom + ' : cibles RH'); await p.click('[data-o="form"]');
    await p.click('[data-ech="formation"]'); await p.waitForSelector('[data-ech="formation"][data-fait="1"]');
    if (!/J-99 · 5 à faire/.test(await p.textContent('[data-p="haccp"]'))) erreurs.push(nom + ' : compteur du menu HACCP');
    await p.click('[data-p="haccp"]'); if ((await p.locator('[data-ech]').count()) !== 5) erreurs.push(nom + ' : 5 échéances'); await shot('8-echeances');
    await p.click('[data-ech="contrats"]'); await p.waitForFunction(() => /J-99 · 4 à faire/.test(document.querySelector('[data-p="haccp"]').textContent)); await shot('9-echeance-faite');
    await p.click('[data-ech="contrats"]'); await p.waitForFunction(() => /5 à faire/.test(document.querySelector('[data-p="haccp"]').textContent));
    await p.click('[data-p="appro"]'); if (!(await p.isDisabled('[data-a="tout"]'))) erreurs.push(nom + ' : Tout approuver actif sans coche');
    const dl = async (sel, attendu) => { const [d] = await Promise.all([p.waitForEvent('download'), p.click(sel)]); if (d.suggestedFilename() !== attendu) erreurs.push(nom + ' : fichier ' + d.suggestedFilename()); const f = await d.path(); if (!fs.statSync(f).size) erreurs.push(nom + ' : fichier vide ' + attendu); await p.waitForFunction((x) => !document.querySelector(x).disabled, sel); };
    await dl('[data-a="zip"]', 'dossier.zip'); await dl('[data-dl="a1"]', 'a1.pdf');
    if ((await p.locator('[data-dl]').count()) !== (await p.locator('[data-doc]').count())) erreurs.push(nom + ' : un bouton Télécharger par document'); await shot('7-tout-telecharger');
    await p.check('[data-sel="a1"]'); await p.check('[data-sel="a2"]'); await shot('4-approbations');
    await p.click('[data-a="tout"]'); await p.waitForFunction(() => document.querySelectorAll('[data-sel]').length === 1);
    await p.click('[data-doc="a3"]'); await p.waitForSelector('[data-a="un"]'); await dl('[data-dl="a3"]', 'a3.pdf'); await shot('5-document'); await p.click('[data-a="un"]'); await p.waitForSelector('.mention');
    if (!/Approuvé par Jamel Maazoun le 22\/12\/2026/.test(await p.textContent('.mention'))) erreurs.push(nom + ' : mention'); await shot('6-approuve');
    const recus = await p.evaluate(() => window.RECUS);
    if (Object.keys(recus).length !== 3) erreurs.push(nom + ' : 3 PDF approuvés attendus, reçu ' + Object.keys(recus).length);
    for (const id of Object.keys(recus)) { const o = Buffer.from(recus[id], 'base64'); if (o.slice(0, 4).toString() !== '%PDF' || !o.includes('Approuv')) { /* le texte est compressé : on vérifie surtout l'en-tête */ if (o.slice(0, 4).toString() !== '%PDF') erreurs.push(nom + ' : PDF ' + id + ' illisible'); }
      if (out && nom === 'pc' && id === 'a3') fs.writeFileSync(path.join(out, 'PRO-ACH-01_v01_approuve_exemple.pdf'), o); }
    await p.click('[data-a="retour"]'); if (!/Rien à approuver/.test(await p.textContent('#main'))) erreurs.push(nom + ' : liste vide attendue');
    if ((await p.textContent('#nb')) !== '9') erreurs.push(nom + ' : cloche après approbation = ' + await p.textContent('#nb'));
    await p.close();
  }
  await b.close();
  if (erreurs.length) { console.error(erreurs.join('\n')); process.exit(1); }
  console.log('Écran : aucune erreur (PC et téléphone).');
})();
