/* EJEM Stock – écran de comptage du magasin Lac (zones, unités, scan ou recherche, recomptage, articles introuvables),
 * repris pour le SS3 du dépôt (o.ss3), zone par zone : les boutons comptent en cartons et la quantité reste en unités.
 * Reçoit les outils de app.js (caméra, appels, sons) ; ne montre jamais le stock Odoo ni un écart à l'équipe. */
window.Lac = (o) => {
  const { A, L, api, attendre, esc, nf, stock, vignette, confirmer, activerSon, activite, bipOk, bipAlerte, fete, feteMascotte, demarrerCamera, arreterCamera, camera } = o;
  const $ = (id) => document.getElementById(id);
  const PAS = [1, 10, 25, 50, 100], PAS_CARTON = [1, 5, 10];
  const ss3 = !!o.ss3, P = ss3 ? 'ss3_' : 'lac_';          // préfixe des actions du relais et des clés du téléphone
  let D = null;            // accueil
  let R = null;            // articles : { p: {pid: [ref, nom, unité]}, code(fn), mots: [[pid, texte]], c: {pid: [tailles de carton]} (SS3) }
  let C = null;            // comptage ouvert
  let ecran = '', filtre = null, envoi = null;

  const un = (pid) => (R.p[pid] || [])[2] || '';
  const ref = (pid) => (R.p[pid] || [])[0] || 'Article ' + pid;
  const nomA = (pid) => (R.p[pid] || [])[1] || '';
  const pluriel = (n, a, b) => nf(n) + ' ' + (n > 1 ? b : a);
  const nArt = (n) => pluriel(n, 'article', 'articles');
  const jour = (iso) => iso ? iso.split('-').reverse().join('/') : '';
  const lire = (v) => { const t = String(v).replace(/[\s\u00a0\u202f]/g, '').replace(',', '.'); return /^\d+(\.\d{1,3})?$/.test(t) ? Number(t) : null; };
  const arr = (x) => Math.round(x * 1000) / 1000;

  /* ---------- Articles : sur le téléphone, la recherche et le scan marchent sans réseau ---------- */
  const mots = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ø/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  function poserRef(r) {
    const codes = {}; Object.keys(r.codes).forEach((k) => { codes[k] = { p: r.codes[k][0], u: r.codes[k][1], g: r.codes[k][2] || '' }; });
    R = { p: r.produits, c: r.cartons || {}, avec: new Set(Object.values(codes).filter((x) => x.g !== 'palette').map((x) => x.p)), code: L.indexCodes(codes), mots: Object.keys(r.produits).map((k) => [Number(k), mots(r.produits[k][0] + ' ' + r.produits[k][1]).join(' ')]) };
  }
  async function chargerRef(force) {
    const garde = JSON.parse(stock.get(P + 'ref') || 'null');
    if (!R && garde) poserRef(garde);
    if (R && !force && Date.now() - Number(stock.get(P + 'ref_le') || 0) < 30 * 60000) return;
    const lu = api(P + 'ref').then((r) => { const x = { produits: r.produits, codes: r.codes, cartons: r.cartons }; poserRef(x); stock.set(P + 'ref', JSON.stringify(x)); stock.set(P + 'ref_le', String(Date.now())); });
    if (R && !force) lu.catch(() => { }); else await lu;       // déjà une liste : mise à jour en arrière-plan
  }
  function chercher(t, max) {
    const m = mots(t); if (!m.length) return [];
    const r = R.mots.filter((x) => m.every((w) => x[1].includes(w))).map((x) => x[0]);
    const vu = new Set(C ? C.derniers : []);
    return r.sort((a, b) => (vu.has(b) - vu.has(a)) || ref(a).localeCompare(ref(b))).slice(0, max || 40);
  }

  /* ---------- Enregistrement : sur le téléphone tout de suite, sur le serveur toutes les 15 s ---------- */
  function garder() {
    if (!C || C.tour || C.cible) return;
    stock.set(cleC(C.id), JSON.stringify({ id: C.id, zone: C.zone, nom: C.nom, mode: C.mode, statut: C.statut, comptes: C.comptes, rec: C.rec, recomptes: C.recomptes, derniers: C.derniers, signaux: C.signaux, cur: C.cur, sale: C.sale, places: C.places, memo: C.memo, appris: C.appris, finies: C.finies, souvent: C.souvent, premier: C.premier, introuv: C.introuv, tropOk: C.tropOk }));
    if (ss3) stock.set('ss3_der', C.id);
  }
  // Au SS3, chaque zone a sa place dans le téléphone : prendre une autre zone sans réseau n'efface pas la première.
  const cleC = (id) => ss3 ? 'ss3_c_' + id : 'lac_c';
  const local = (id) => JSON.parse(stock.get(cleC(id)) || 'null');
  function effacer(id) { stock.set(cleC(id), null); if (ss3 && stock.get('ss3_der') === id) stock.set('ss3_der', null); }
  const sortir = () => { if (ss3) { C = null; ecran = ''; fermerFeuille(); zonesSs3(); } else zones(true); };
  function change() { C.sale = true; C.v++; garder(); voyant(); }
  function sync(force) {
    if (!C || (!C.sale && !force)) return Promise.resolve();
    if (envoi) return envoi;
    const c = C, v = c.v, sig = c.signaux.slice(), pl = c.places.slice();
    const q = { id: c.id, signaux: sig }; if (pl.length) q.places = pl; if (c.statut === 'a_recompter') q.recomptes = c.recomptes; else q.comptes = c.comptes;
    envoi = api(P + 'sauver', q).then((r) => {
      if (ss3 && r.recomptes) fusionner(c, r.recomptes);
      c.hl = false; c.signaux = c.signaux.filter((s) => !sig.includes(s)); c.places = c.places.filter((x) => !pl.includes(x)); if (c.v === v) c.sale = false;
      // SS3 : un produit rangé ailleurs par un collègue quitte la liste de cette zone.
      if (r.ici && !c.places.length) c.derniers = c.derniers.filter((x) => r.ici.includes(x) || c.comptes[x]);
      if (r.trop) c.trop = r.trop;
      if (C === c) { garder(); enPieces(); }
    }).catch((e) => { if (!perdu(e)) c.hl = true; }).finally(() => { envoi = null; voyant(); });
    return envoi;
  }
  /** Second comptage repris sur un autre téléphone : le plus récent de chaque article est gardé. */
  function fusionner(c, l) { Object.keys(l).forEach((p) => { if (!c.recomptes[p] || (l[p].t || 0) > (c.recomptes[p].t || 0)) c.recomptes[p] = l[p]; }); }
  setInterval(() => sync(), 15000);
  window.addEventListener('online', () => sync());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { garder(); sync(); } });
  /** Zone reprise par quelqu'un d'autre : ce téléphone arrête ce comptage. */
  function perdu(e) {
    const m = /^REPRISE:(.*)/.exec(e.message || ''); if (!m) return false;
    effacer(C ? C.id : ''); C = null; fermerFeuille();
    if (ecran !== 'accueil') info('Zone reprise', m[1] + ' Ce qui était enregistré est gardé.', sortir);
    return true;
  }
  function voyant() {
    const v = $('lvoy'); if (!v || !C) return;
    v.textContent = C.hl ? 'Pas de réseau : gardé sur le téléphone' : C.sale ? 'Enregistré sur le téléphone' : 'Enregistré';
  }

  /* ---------- Petits morceaux d'écran ---------- */
  const tete = (t, s, r) => `<div class="top lac"><button id="ret">‹ ${r || 'Retour'}</button><div><b>${esc(t)}</b><small>${s}</small></div><img src="logo-ejem.jpg" alt="EJEM"></div>`;
  function page(nom, html, retour) {
    arreterCamera(); filtre = null; ecran = nom; A.innerHTML = html; window.scrollTo(0, 0);
    $('ret').onclick = () => { activite(); retour(); };
  }
  // Longue liste (second comptage du SS3) : sans photos, sinon une demande au serveur par article.
  const art = (pid, plus, leger) => `<div class="lart">${leger ? '' : `<span class="lv" data-ph="${pid}">${vignette(pid, () => photos(pid))}</span>`}<div><b>${esc(ref(pid))}</b><small>${esc(nomA(pid))}</small>${plus || ''}</div></div>`;
  function photos(pid) { document.querySelectorAll(`[data-ph="${pid}"]`).forEach((x) => { x.innerHTML = vignette(pid); }); }
  function feuille(html) {
    fermerFeuille(); const f = document.createElement('div'); f.className = 'modal lf';
    f.innerHTML = `<div class="boite liste" role="dialog" aria-modal="true">${html}<button class="btn sec" data-r="0">Fermer</button></div>`;
    document.body.append(f); f.querySelector('[data-r="0"]').onclick = () => f.remove();
    return f;
  }
  function fermerFeuille() { document.querySelectorAll('.modal.lf').forEach((f) => f.remove()); }
  function info(titre, texte, suite) {
    const f = feuille(`<b>${esc(titre)}</b><p>${esc(texte)}</p>`); const b = f.querySelector('[data-r="0"]'); b.textContent = 'OK'; b.className = 'btn';
    b.onclick = () => { f.remove(); suite && suite(); };
  }
  function toast(t) { document.querySelectorAll('.toast.l').forEach((x) => x.remove()); const d = document.createElement('div'); d.className = 'toast l'; d.setAttribute('role', 'status'); d.textContent = t; document.body.append(d); setTimeout(() => d.remove(), 2600); }
  const texteErreur = (e) => e.reseau || /fetch|network|load failed/i.test(e.message || '') ? 'Pas de réseau. Ton comptage est gardé sur ce téléphone : réessaie dans un moment.' : e.message;
  const essai = () => (C ? C.mode === 'essai' : D && D.essai) ? '<div class="alert warn">MODE ESSAI : rien ne sera envoyé dans Odoo.</div>' : '';

  /* ---------- Accueil et zones ---------- */
  function accueil(d) {
    D = d; C = null; fermerFeuille();
    const miennes = d.zones.filter((z) => z.moi), ta = d.totalAnnee;
    page('accueil', tete('Bonjour ' + d.magasinier.nom.split(' ')[0], 'Magasin Lac', 'Quitter') + `<div class="scr">${essai()}
      ${miennes.map((z) => `<div class="c"><b>${esc(z.nom)}</b><div class="mut">${z.etat === 'a_recompter' ? 'Articles à recompter' : nArt(z.n) + (z.n > 1 ? ' comptés' : ' compté')}</div><button class="btn" data-z="${esc(z.k)}" style="margin-top:10px">Reprendre cette zone</button></div>`).join('')}
      ${boutonTournant(d.tournant)}
      ${tourTrimestre(d.tournant)}
      ${ta ? `<button class="btn grand choix sec" id="linv"><span>📋</span>Inventaire${d.produits ? `<small class="lnb"><b>${nf(d.produits)}</b> produits au total</small>` : ''}<small>${pluriel(ta.faites, 'zone comptée', 'zones comptées')} sur ${ta.total}</small>${echeance(ta)}</button>` : ''}
      ${d.cible ? boutonCible('lcib') : ''}
      <button class="btn grand choix sec" id="lver"><span>🔍</span>Vérificateur de code-barres<small>Voir quel article correspond à un code</small></button></div>`,
    () => confirmer('Se déconnecter ?', 'Tu devras retoucher ton visage et retaper ton numéro.', 'Me déconnecter', 'Annuler', (oui) => { if (oui) o.quitter(); }));
    A.querySelectorAll('[data-z]').forEach((b) => b.onclick = () => ouvrir(b.dataset.z));
    if ($('ltour')) $('ltour').onclick = tournant;
    if ($('linv')) $('linv').onclick = () => zones();   // comptage par zone : en décembre seulement (Fares, 01/01/2027)
    if ($('lcib')) $('lcib').onclick = () => cible(d.cible);
    $('lver').onclick = () => o.verificateur();
    chargerRef().catch(() => { });
  }
  async function recharger() { D = await attendre('Chargement…', () => api('accueil')); o.memoriser(D); }
  async function zones(relire) {
    C = null; fermerFeuille();
    if (relire) { try { await recharger(); } catch (e) { return info('Impossible de charger les zones', texteErreur(e), () => zones(true)); } }
    const ligne = (z) => {
      const occ = z.etat === 'occupee', s = occ ? z.par + ' la compte en ce moment' : z.etat === 'a_recompter' ? 'Articles à recompter' : z.etat === 'en_cours' ? (z.moi ? 'Commencée par toi' : 'En pause, commencée par ' + z.par) + ' · ' + nArt(z.n)
        : z.dernier ? 'Dernier comptage : ' + jour(z.dernier) : 'Jamais comptée';
      const p = occ ? ['', 'Occupée'] : z.etat === 'a_recompter' ? ['warn', 'À recompter'] : z.etat === 'en_cours' ? ['info', 'En cours'] : null;
      return (z.apart ? '<b class="mut">Stock à part</b>' : '') + `<button class="c lz" data-z="${esc(z.k)}" ${occ ? 'disabled' : ''}><span><b>${esc(z.nom)}</b><small>${esc(s)}</small></span>${p ? `<span class="pill ${p[0]}">${p[1]}</span>` : ''}</button>`;
    };
    const i = D.introuvables;
    page('zones', tete('Choisis ta zone', 'Magasin Lac') + `<div class="scr">${essai()}
      ${i.ouvert ? `<button class="c lz orange" id="lint"><span><b>Articles introuvables${i.n ? ' (' + i.n + ')' : ''}</b><small>Les zones sont comptées : il reste ces articles à chercher</small></span></button>` : ''}
      ${D.zones.map(ligne).join('')}<button class="lien" id="maj">Actualiser</button></div>`, () => o.accueil(true));
    A.querySelectorAll('[data-z]').forEach((b) => b.onclick = () => choisir(D.zones.find((z) => z.k === b.dataset.z)));
    $('maj').onclick = () => zones(true);
    if ($('lint')) $('lint').onclick = introuvables;
  }
  function choisir(z) {
    const auj = new Date().toLocaleDateString('sv-SE');
    if (z.etat === 'en_cours' && !z.moi) return confirmer('Continuer cette zone ?', z.par + ' l\'a commencée (' + nArt(z.n) + '). Tu continues le même comptage, rien n\'est perdu.', 'Continuer', 'Annuler', (oui) => { if (oui) ouvrir(z.k); });
    if (z.etat === 'libre' && z.dernier === auj) return confirmer('Recompter cette zone ?', 'Elle a déjà été comptée aujourd\'hui. Le nouveau comptage remplacera l\'ancien.', 'Recompter', 'Annuler', (oui) => { if (oui) ouvrir(z.k); });
    ouvrir(z.k);
  }
  async function ouvrir(k) {
    activerSon(); activite();
    let r; try { r = await attendre('Ouverture de la zone…', async () => { await chargerRef(); return api('lac_ouvrir', { zone: k }); }); }
    catch (e) { return info('Zone non ouverte', texteErreur(e), () => zones(true)); }
    poser(r.comptage, r.derniers);
  }
  function poser(c, derniers) {
    const l = local(c.id), mien = l && l.id === c.id && l.sale && l.statut === c.statut;
    C = { id: c.id, zone: c.zone, nom: c.nom, mode: c.mode, statut: c.statut, comptes: {}, rec: c.aRecompter || c.rec || [], recomptes: mien ? l.recomptes : c.recomptes || {}, derniers: derniers || [],
      signaux: mien ? l.signaux : c.signaux || [], cur: null, der: '', hist: [], sale: !!mien, v: 0, hl: false, r: null,
      // SS3 : zones connues, réponses « a-t-il changé de place ? » à envoyer, articles introuvables, quantités confirmées malgré l'alerte.
      places: mien ? l.places || [] : [], memo: c.memo || {}, appris: !!c.appris, finies: c.finies || [], souvent: c.souvent || [], premier: c.premier || '', introuv: l && l.id === c.id && l.introuv || {}, tropOk: l && l.id === c.id && l.tropOk || {}, trop: [] };
    C.places.forEach((x) => { if (!x.remis) C.memo[x.pid] = C.zone; });
    if (ss3) C.nom = nomZone(C.zone);
    if (ss3 && c.recomptes) fusionner(C, c.recomptes);
    const src = mien ? l.comptes : c.comptes; Object.keys(src).forEach((p) => { C.comptes[p] = { q: src[p].q }; if (src[p].n) C.comptes[p].n = src[p].n; if (src[p].c) C.comptes[p].c = src[p].c; });
    const ks = Object.keys(C.comptes); C.cur = mien && l.cur && C.comptes[l.cur] ? l.cur : ks.length ? Number(ks[ks.length - 1]) : null;
    garder();
    if (C.statut === 'a_recompter') aRecompter(); else if (ss3 && C.derniers.length) listeZone(); else compter();
  }

  /* ---------- Comptage ---------- */
  const table = () => C.r ? C.r.t : C.comptes;            // C.r = article en cours de recomptage
  const nCpt = () => Object.keys(C.comptes).filter((p) => C.comptes[p].q > 0).length;
  function memo() { C.hist.push(JSON.stringify([C.cur, table(), C.der])); if (C.hist.length > 40) C.hist.shift(); }
  function mettre(pid, q, der, carton) {
    memo(); const t = table(); t[pid] = { ...(t[pid] || {}), q: arr(Math.max(0, Math.min(9999999, q))) }; if (carton) t[pid].c = carton;
    C.cur = pid; C.der = der; if (!C.r) change(); dire(''); carte();   // la quantité change : le message du scan d'avant n'a plus cours
  }
  /** SS3 : unités par carton de l'article. Plusieurs cartons dans Odoo : celui scanné ou touché, sinon rien. */
  const taille = (pid) => { const l = (ss3 && R.c[pid]) || [], x = table()[pid]; return x && l.includes(x.c) ? x.c : l.length === 1 ? l[0] : 0; };
  /** « 10 cartons de 250 = 2 500 unités », « 10 cartons de 250 + 30 = 2 530 unités ». */
  function enCartons(q, t) {
    if (!t) return '';
    const n = Math.floor(q / t + 1e-9), r = arr(q - n * t);
    return n ? pluriel(n, 'carton', 'cartons') + ' de ' + nf(t, 3) + (r ? ' + ' + nf(r, 3) : '') + ' = ' + nf(q, 3) + ' unités' : 'Moins d\'un carton (carton de ' + nf(t, 3) + ')';
  }
  /** Article fini : la carte se vide pour le suivant. Jamais obligatoire, tout est déjà enregistré. */
  function suivant() {
    if (!poserSaisie()) return;
    const pid = C.cur, q = (table()[pid] || {}).q;
    if (!q) { toast('Mets la quantité, ou touche Enlever'); return $('lqte').focus(); }
    memo(); C.cur = null; C.der = ''; dire(''); garder(); carte(); toast('✓ ' + ref(pid) + ' : ' + nf(q, 3)); window.scrollTo(0, 0);
    if (ss3) { delete C.introuv[pid]; C.sale = true; sync(); }
  }
  const sansCode = (pid) => ss3 && !(C && C.cible) && !R.avec.has(pid);
  function compter() {
    const rec = C.r;
    const cc = C.cible;
    page('compter', tete(cc && !C.second ? titreCible() : C.tour && !C.second ? 'Compter ce produit' : rec ? 'Deuxième comptage' : ss3 ? 'Compter ce produit' : C.nom, cc ? sousCible() : (ss3 && C.mode === 'essai' ? 'MODE ESSAI · ' : '') + (ss3 || rec ? esc(C.nom) : '') + (rec ? '' : (ss3 ? ' · ' : '') + '<span id="lvoy"></span>')) + `<div class="scr comptage">
      ${camera()}
      <div id="msg"></div>${cc ? '<div class="alert info">Compte tout ce qu\'il y a de cet article dans ' + esc(K.lieu.dans) + '.' + (K.lieu.pal ? ' Scanne chaque palette, ou tape le total en unités.' : '') + '</div>' : C.tour ? '<div class="alert info">Compte-le partout où il est rangé dans le magasin, sauf INSSPA et l\'appartement 1.</div>' : rec ? (ss3 ? `<div class="alert info">Compte-le dans toute la ${esc(petit(C.nom))}.</div>` : '') : '<button class="in lrech" id="lcher">🔍 Ou cherche un article</button>'}<div id="der"></div></div>
      <div class="lpied">${rec ? '<button class="btn" id="lval">' + (cc ? 'Valider mon comptage' : C.tour ? 'Valider ce produit' : 'Valider ce comptage') + '</button>' : (ss3 ? '<button class="btn" id="lsuiv">Valider ce produit</button>' : '') + '<button class="btn sec" id="llis"></button><button class="btn sec" id="lfin">' + (ss3 ? 'Finir la zone' : 'Terminer la zone') + '</button>'}</div>`,
    () => {
      if (rec) return confirmer('Quitter ce comptage ?', cc ? (C.second ? 'Le deuxième comptage restera à faire.' : 'Rien n\'est enregistré tant que tu n\'as pas validé.') : C.tour ? 'Ce produit restera à compter.' : 'Cet article restera à recompter.', 'Quitter', 'Rester',
        (oui) => { if (!oui) return; if (cc) return retourCible(); if (C.tour) return listeTournant(); C.r = null; aRecompter(); });
      if (ss3 && C.derniers.length) { if (poserSaisie()) listeZone(); return; }
      quitterZone();
    });
    if (rec) { $('lval').onclick = validerRec; $('lval').disabled = !!(C.tour && T.scan && !C.code); }
    else { $('lcher').onclick = recherche; $('llis').onclick = ss3 ? () => { if (poserSaisie()) listeZone(); } : liste; $('lfin').onclick = ss3 ? finirZone : verifier; }
    filtre = L.filtreLecture({ absentMs: 1800, rapideMs: 0 });
    demarrerCamera($('video'), scan);
    carte(); voyant();
  }
  async function quitterZone() {
    const c = C; garder();
    if (!Object.keys(c.comptes).length) { try { await attendre('Un instant…', () => api(P + 'sauver', { id: c.id, abandon: true, places: c.places })); } catch { } effacer(c.id); }
    else await attendre('Enregistrement…', () => sync(true));
    sortir();
  }
  /** Un code lu : son contenu s'ajoute. Le même code compte à nouveau quand il a quitté l'image. */
  function scan(code, douchette) {
    if (ecran === 'tour' || ecran === 'tourscan') return codeTournant(code, douchette);
    if (ecran === 'ccscan') return codeCible(code, douchette);
    if (!C || ecran !== 'compter' || document.querySelector('.modal')) return;
    // Comptage ciblé : le code qui a servi à trouver l'article est encore dans l'image de la caméra. Il ne compte pas.
    if (C.vu) { const v = C.vu; C.vu = null; if (!douchette && v.code === code && Date.now() - v.t < 4000) { filtre.lire(code, Date.now()); return; } }
    if (!douchette) { if (!filtre || filtre.lire(code, Date.now()) === 'present') return; }
    activite(); poserSaisie();
    const x = R.code(code);
    if (C.r) {
      if (!x || x.p !== C.r.pid) { bipAlerte(); return dire('bad', 'Ce n\'est pas cet article', x ? ref(x.p) : code + (C.tour && !R.avec.has(C.r.pid) ? ' : ce code n\'est pas encore dans Odoo' : '')); }
      if (C.tour && T.scan && !C.code) { C.code = code; bipOk(); dire('ok', 'Bon article', 'Compte-le maintenant : scanne ou tape la quantité.'); $('lval').disabled = false; return carte(); }
    } else if (!x) { bipAlerte(); return inconnu(code); }
    if ((x.g === 'palette' && !(C.cible && K.lieu.pal && x.u > 1)) || x.g === 'autre') {
      bipAlerte();
      if (ss3 && !C.r && aPlacer(x.p)) return placer(x.p, () => prendre(x.p));
      if (!table()[x.p]) mettre(x.p, 0, 'Mets la quantité'); else { C.cur = x.p; C.der = ''; carte(); }
      return x.g === 'palette' ? dire('warn', 'Étiquette de palette', 'Rien n\'est ajouté. Scanne les cartons, ou tape la quantité.') : dire('warn', 'Ce code n\'est ni un carton ni un sac', 'Rien n\'est ajouté. Tape la quantité, le bureau verra la fiche à corriger.');
    }
    if (ss3 && !C.r && aPlacer(x.p)) return placer(x.p, () => { compterCode(x); });
    compterCode(x);
  }
  function compterCode(x) {
    bipOk(); dire('');
    mettre(x.p, ((table()[x.p] || {}).q || 0) + x.u, 'Scanné : ' + (x.g ? '1 ' + x.g + ', ' : '') + '+' + nf(x.u, 3), x.g === 'carton' ? x.u : 0);
  }
  function dire(type, titre, texte) { const m = $('msg'); if (m) m.innerHTML = type ? `<div class="alert ${type}"><b>${esc(titre)}</b><br>${esc(texte)}</div>` : ''; }
  function inconnu(code) {
    const f = feuille(`<b>Code inconnu</b><p>Le code <b>${esc(code)}</b> n'existe pas dans Odoo. Cherche l'article pour le compter quand même : le code sera signalé.</p><label for="lq2">Quel est cet article ?</label><input class="in" id="lq2" autocomplete="off" placeholder="Exemple : jarre 350"><div id="lres2"></div>`);
    brancherRecherche(f, 'lq2', 'lres2', (pid) => {
      f.remove(); C.signaux.push({ code, pid, ref: ref(pid) }); change(); toast('Code signalé au bureau');
      if (ss3) return placer(pid, () => prendre(pid));
      if (C.comptes[pid]) { C.cur = pid; C.der = ''; carte(); } else mettre(pid, 0, 'Mets la quantité');
    });
  }
  /** SS3 : total en unités pour un nombre de cartons tapé. Les unités à part restent. */
  const enUnites = (pid, n, t) => { const q = (table()[pid] || {}).q || 0; return arr(n * t + (q - Math.floor(q / t + 1e-9) * t)); };
  /** Nombre tapé dans une case : il devient le total de l'article. */
  function poserSaisie() {
    const i = [$('lqct'), $('lqte')].find((x) => x && x.dataset.touche === '1'); if (!i) return true;
    i.dataset.touche = ''; const v = lire(i.value), pid = Number(i.dataset.pid), t = taille(pid), ct = i.id === 'lqct', n = v === null || (ct && v % 1) ? null : ct ? enUnites(pid, v, t) : v;
    if (n === null || n > 9999999) { toast(ct ? 'Tape un nombre entier de cartons' : 'Tape un nombre, par exemple 140'); carte(); return false; }
    if (n !== (table()[pid] || {}).q) mettre(pid, n, (ss3 ? 'Total' : 'Chiffre') + ' tapé : ' + (ct ? pluriel(v, 'carton', 'cartons') : nf(n, 3)), ct ? t : 0); else carte();
    return true;
  }
  function carte() {
    const z = $('der'); if (!z || !C) return;
    if (ss3 && $('llis')) { const x = C.cur && table()[C.cur]; $('lsuiv').hidden = !x; $('llis').hidden = $('lfin').hidden = $('lcher').hidden = !!x; if (x) $('lsuiv').onclick = suivant; $('llis').textContent = 'Voir la liste (' + nCpt() + ')'; }
    else if ($('llis')) { const n = Object.keys(C.comptes).length; $('llis').textContent = 'Voir la liste (' + n + ')'; $('lfin').disabled = !nCpt(); $('llis').disabled = !n; }
    const pid = C.cur, x = pid && table()[pid];
    if (C.tour && T.scan && !C.code) return aScanner(z, pid);
    const ca = A.querySelector('.cam'); if (ca) ca.classList.toggle('court', !!x && sansCode(pid));
    if (!x) { z.innerHTML = `<div class="c mut centre">Scanne un code ou cherche ${Object.keys(C.comptes).length ? 'l\'article suivant' : 'un article pour commencer'}.</div>${C.hist.length ? '<button class="btn sec" id="lann">↶ Annuler</button>' : ''}`; if ($('lann')) $('lann').onclick = annuler; return; }
    const u = un(pid), t = taille(pid), pas = t ? PAS_CARTON : PAS, tailles = (ss3 && R.c[pid]) || [];
    const uv = !ss3 && L.uniteVente(nomA(pid));
    z.innerHTML = `<div class="c lcarte">${art(pid, C.tour ? codeBarre(pid) : ss3 && !C.cible ? (sansCode(pid) ? '<span class="pill warn">Code à faire</span>' : '<span class="pill ok">Code disponible</span>') : '')}${sansCode(pid) ? '<div class="alert warn lsc"><b>Ce produit n\'a pas de code-barres.</b><br>Appelle Asma pour le lui dire.</div>' : ''}${uv ? `<div class="lunite">Compte en <b>${uv.pl.toUpperCase()}</b><small>1 ${uv.m} = ${nf(uv.n)} pièces</small></div>` : ''}
      ${t ? `<div class="ltot deux"><div><label for="lqct">Total cartons</label><input class="lqte" id="lqct" data-pid="${pid}" inputmode="numeric" enterkeyhint="done" autocomplete="off" value="${nf(Math.floor(x.q / t + 1e-9))}"></div><div>` : ''}<label for="lqte">${ss3 ? 'Total unités' : u ? 'Quantité comptée (' + esc(u) + ')' : uv ? 'Nombre de ' + uv.pl : 'Unités comptées'}</label>
      <input class="lqte" id="lqte" data-pid="${pid}" inputmode="decimal" enterkeyhint="done" autocomplete="off" value="${nf(x.q, 3)}">${t ? '</div></div>' : ''}
      ${t ? `<div class="lcart" id="lcart">${enCartons(x.q, t)}</div>` : ''}
      <div class="row"><span class="mut">${esc(C.der)}</span>${C.hist.length && !ss3 ? '<button class="btn sec petit" id="lann">↶ Annuler</button>' : ''}</div>
      ${tailles.length > 1 ? `<div class="ltail"><span>Quel carton ?</span>${tailles.map((n) => `<button class="btn ${n === t ? '' : 'sec'} petit" data-tc="${n}" aria-pressed="${n === t}">${nf(n, 3)}</button>`).join('')}</div>` : ''}
      ${ss3 ? `<div class="lsur">${t ? 'Cartons de ' + nf(t, 3) : 'Unités'}</div>` : ''}
      <div class="lpm ${t ? 'trois' : ''}">${pas.map((n) => `<button class="p" data-pm="${n}">+${n}</button>`).join('')}${pas.map((n) => `<button data-pm="-${n}">−${n}</button>`).join('')}</div>
      ${ss3 ? `<button class="btn sec" id="lann" ${C.hist.length ? '' : 'disabled'}>↶ Annuler</button>` : C.r ? '' : '<button class="btn" id="lsuiv">Suivant ›</button>'}
      ${C.r && !C.cible ? '' : `${C.cible ? '' : '<div class="g2">'}<button class="btn sec" id="lnote">${x.n ? 'Changer la note' : 'Ajouter une note'}</button>${C.cible ? '' : '<button class="btn sec rougebord" id="lote">Enlever</button></div>'}${x.n ? `<div class="mut">Note : ${esc(x.n)}</div>` : ''}`}</div>`;
    const un1 = $('lqte'), ct1 = $('lqct');
    [un1, ct1].forEach((i) => {
      if (!i) return;
      i.onfocus = () => i.select();
      i.oninput = () => {
        i.dataset.touche = '1'; if (!ct1) return;   // SS3 : l'autre case suit pendant la frappe
        const o = i === ct1 ? un1 : ct1, v = lire(i.value), q = v === null ? x.q : i === ct1 ? enUnites(pid, v, t) : v;
        o.dataset.touche = ''; o.value = nf(i === ct1 ? q : Math.floor(q / t + 1e-9), 3); $('lcart').textContent = enCartons(q, t);
      };
      i.onkeydown = (e) => { if (e.key === 'Enter') i.blur(); };
      i.onblur = (e) => {
        const vers = e.relatedTarget; if (vers && vers.tagName === 'BUTTON') return;
        const autre = vers && ['lqte', 'lqct'].includes(vers.id) && i.dataset.touche === '1' ? vers.id : '';
        poserSaisie(); if (autre) setTimeout(() => { if ($(autre)) $(autre).focus(); }, 0);
      };
    });
    A.querySelectorAll('[data-pm]').forEach((b) => b.onclick = () => { activite(); if (!poserSaisie()) return; const n = Number(b.dataset.pm), q = table()[pid].q; if (n < 0 && !q) return; if (t) return cartons(pid, n, t); mettre(pid, q + n, n > 0 ? 'Ajouté : +' + n : 'Enlevé : −' + Math.min(-n, q)); });
    A.querySelectorAll('[data-tc]').forEach((b) => b.onclick = () => { if (!poserSaisie()) return; memo(); table()[pid].c = Number(b.dataset.tc); if (!C.r) change(); carte(); });
    if ($('lsuiv')) $('lsuiv').onclick = suivant;
    if ($('lann')) $('lann').onclick = annuler;
    if ($('lnote')) $('lnote').onclick = () => { if (poserSaisie()) note(pid); };
    if ($('lote')) $('lote').onclick = () => oter(pid);
  }
  /** Boutons du SS3 : des cartons entiers. On n'enlève jamais plus de cartons qu'il n'y en a : les unités à part restent. */
  function cartons(pid, n, t) {
    const q = table()[pid].q, k = n > 0 ? n : -Math.min(-n, Math.floor(q / t + 1e-9));
    if (!k) return toast('Moins d\'un carton : tape les unités');
    mettre(pid, q + k * t, (k > 0 ? 'Ajouté : +' : 'Enlevé : −') + pluriel(Math.abs(k), 'carton', 'cartons'), t);
  }
  function annuler() {
    const h = C.hist.pop(); if (!h) return;
    const [cur, t, der] = JSON.parse(h); if (C.r) C.r.t = t; else C.comptes = t;
    C.cur = cur; C.der = 'Dernier geste annulé'; void der; if (filtre) filtre.oublier(); if (!C.r) change(); carte();
  }
  function oter(pid) {
    memo(); delete C.comptes[pid]; C.der = '';
    if (Number(C.cur) === Number(pid)) { const k = Object.keys(C.comptes); C.cur = k.length && !ss3 ? Number(k[k.length - 1]) : null; }
    change(); toast(ref(pid) + ' enlevé'); carte();
  }
  function note(pid) {
    const f = feuille(`<b>Note sur l'article</b><label for="lnt">Par exemple : 2 abîmés. Le bureau la verra.</label><textarea class="in" id="lnt" rows="3" maxlength="140">${esc(table()[pid].n || '')}</textarea><button class="btn" id="lnok">Enregistrer la note</button>`);
    $('lnok').onclick = () => { const t = $('lnt').value.trim(), x = table()[pid]; if (t) x.n = t; else delete x.n; f.remove(); if (!C.r) change(); carte(); };
  }

  /* ---------- Recherche et liste ---------- */
  function brancherRecherche(racine, idIn, idRes, choix) {
    const i = $(idIn), d = $(idRes);
    const voir = () => {
      const l = chercher(i.value);
      d.innerHTML = !mots(i.value).length ? '' : l.length ? l.map((p) => `<button class="lres" data-p="${p}">${art(p, C && C.comptes[p] ? `<span class="pill ok">${nf(C.comptes[p].q, 3)} déjà comptées</span>` : '')}</button>`).join('') + (l.length === 40 ? '<p class="mut">Tape un mot de plus pour réduire la liste.</p>' : '') : '<p class="mut">Aucun article trouvé. Essaie un autre mot.</p>';
      d.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => choix(Number(b.dataset.p)));
    };
    i.oninput = voir; i.focus(); voir();
  }
  function recherche() {
    if (!poserSaisie()) return;
    page('recherche', tete('Chercher un article', esc(C.nom)) + '<div class="scr"><label for="lq">Référence ou nom</label><input class="in" id="lq" autocomplete="off" placeholder="Exemple : jarre 350"><div id="lres"></div></div>', compter);
    brancherRecherche(A, 'lq', 'lres', (pid) => { if (ss3) return placer(pid, () => prendre(pid)); if (C.comptes[pid]) { C.cur = pid; C.der = ''; } else mettre(pid, 0, 'Mets la quantité'); compter(); });
  }
  function liste() {
    if (!poserSaisie()) return;
    page('liste', tete('Articles comptés', esc(C.nom) + ' · ' + nArt(Object.keys(C.comptes).length)) + '<div class="scr"><input class="in" id="lfil" aria-label="Chercher dans la liste" placeholder="Chercher dans la liste" autocomplete="off"><div id="lli" class="lpile"></div></div><div class="lpied"><button class="btn" id="lcont">Continuer à compter</button></div>', compter);
    $('lcont').onclick = compter;
    const voir = () => {
      const m = mots($('lfil').value), l = Object.keys(C.comptes).filter((p) => { const x = mots(ref(p) + ' ' + nomA(p)).join(' '); return m.every((w) => x.includes(w)); }).sort((a, b) => ref(a).localeCompare(ref(b)));
      $('lli').innerHTML = l.map((p) => `<div class="c lli">${art(p, (taille(p) && C.comptes[p].q ? `<small>${enCartons(C.comptes[p].q, taille(p))}</small>` : '') + (C.comptes[p].n ? `<small>Note : ${esc(C.comptes[p].n)}</small>` : ''), ss3 && l.length > 30)}<button class="btn sec" data-c="${p}"><strong>${nf(C.comptes[p].q, 3)}</strong>Changer</button><button class="btn sec rougebord" data-o="${p}" aria-label="Enlever ${esc(ref(p))}">🗑</button></div>`).join('') || '<p class="mut centre">Aucun article.</p>';
      $('lli').querySelectorAll('[data-c]').forEach((b) => b.onclick = () => { C.cur = Number(b.dataset.c); C.der = ''; compter(); });
      $('lli').querySelectorAll('[data-o]').forEach((b) => b.onclick = () => confirmer('Enlever cet article ?', ref(b.dataset.o) + ' : ' + nf(C.comptes[b.dataset.o].q, 3) + ' comptées.', 'Enlever', 'Garder', (oui) => { if (oui) { oter(b.dataset.o); if (Object.keys(C.comptes).length) voir(); else compter(); } }));
    };
    $('lfil').oninput = voir; voir();
  }

  /* ---------- Produits à compter (inventaire tournant) ---------- */
  let T = null, onglet = 0, filtreT = '';       // T = liste de la période
  function echeance(x) { const k = L.compteurJours(x.reste, x.faites >= x.total, x.limite, x.debut); return `<div class="ech"><b class="${k.c}">${k.t}</b><i>${k.s}</i></div>`; }
  const jourMois = (iso) => { const [a, m, j] = iso.split('-').map(Number); return (j === 1 ? '1er' : j) + ' ' + new Date(a, m - 1, j).toLocaleDateString('fr-FR', { month: 'long' }); };
  const nomMois = (cle, n) => new Date(Number(cle.slice(0, 4)), Number(cle.slice(5, 7)) - 1 + (n || 0), 1).toLocaleDateString('fr-FR', { month: 'long' });
  const deMois = (m) => (/^[aoé]/i.test(m) ? 'd\'' : 'de ') + m;
  function boutonTournant(x) {
    if (!x) return '';
    const titre = '<span>🔄</span>Produits à compter', fini = x.total && x.faites >= x.total;
    if (x.ferme) return `<button class="btn grand choix" id="ltour" disabled>${titre}<small>La prochaine liste arrive le ${jourMois(x.suite)}</small></button>`;
    return `<button class="btn grand choix" id="ltour">${titre}<small class="lnb"><b>${nf(x.total)}</b> à faire · reste <b>${nf(x.total - x.faites)}</b></small>${fini ? `<div class="ech"><b class="ok">✓ Terminé</b><i>prochaine liste le ${jourMois(x.suite)}</i></div>` : echeance(x)}</button>`;
  }
  function tourTrimestre(x) {
    const t = x && x.tour; if (!t) return '';
    return `<div class="c"><div class="row"><b>Tour du showroom</b><span class="mut">fin le ${jourMois(t.limite)}</span></div><div class="bar"><span style="width:${Math.round(t.faits / t.total * 100)}%"></span></div><div class="mut">${pluriel(t.faits, 'article', 'articles')} sur ${nf(t.total)} ${t.faits > 1 ? 'déjà comptés' : 'déjà compté'} ce trimestre</div></div>`;
  }
  async function tournant() {
    activerSon();
    try { T = await attendre('Liste des produits…', async () => { await chargerRef(); return api('lac_tour'); }); }
    catch (e) { return info('Liste non chargée', texteErreur(e), () => o.accueil(true)); }
    onglet = 0; filtreT = ''; listeTournant();
  }
  const RANG = { R: 0, E: 1, N: 2, S: 3 }, janvier = () => T.mois.slice(5) === '01';
  const marque = (c) => { const m = { R: ['bad', 'En retard'], E: ['warn', janvier() ? 'Écart' : 'Écart en ' + nomMois(T.mois, -1)], N: ['info', 'Jamais compté'], S: ['info', 'Sort souvent'] }[c]; return m ? `<span class="pill ${m[0]}">${m[1]}</span>` : ''; };
  const codeBarre = (pid) => R.avec.has(pid) ? '<span class="pill ok">Code-barres disponible</span>' : '<span class="pill warn">Code-barres à faire</span>';
  function listeTournant() {
    C = null;
    const fait = (x) => x.q !== null, rang = (x) => x.c in RANG ? RANG[x.c] : 9,
      l = T.produits.filter((x) => fait(x) === !!onglet).sort((a, b) => rang(a) - rang(b) || ref(a.pid).localeCompare(ref(b.pid)));
    // Janvier : tri par raison. Jamais par zone : les zones servent seulement à l'inventaire des 30 et 31 décembre (Fares, 01/01/2027).
    const choix = janvier() ? [['E', 'Avec écart'], ['N', 'Jamais comptés']] : [];
    const sans = (x) => !R.avec.has(x.pid), nSans = l.filter(sans).length;
    const garde = (x, k) => !k || (k === 'X' ? sans(x) : x.c === k);
    if (nSans) choix.push(['X', 'Code-barres à faire']);
    page('tour', tete('Produits à compter', nomMois(T.mois).replace(/^./, (x) => x.toUpperCase()) + ' · magasin Lac') + `<div class="scr">${T.mode === 'essai' ? '<div class="alert warn">MODE ESSAI : rien ne sera envoyé dans Odoo.</div>' : ''}
      <div class="c centre"><b>${T.faites} sur ${T.total}</b><progress class="lprog" max="${T.total}" value="${T.faites}" aria-label="Produits comptés"></progress>${echeance(T)}</div>
      <button class="btn" id="lscan">📷 Scanner un produit</button>
      <div class="g2">${['À compter (' + (T.total - T.faites) + ')', 'Comptés (' + T.faites + ')'].map((t, i) => `<button class="btn ${i === onglet ? '' : 'sec'}" data-o="${i}" aria-pressed="${i === onglet}">${t}</button>`).join('')}</div>
      ${choix.length ? `<div class="chips">${[['', 'Tous']].concat(choix).map(([k, t]) => `<button class="chip ${filtreT === k ? 'on' : ''}" data-f="${esc(k)}" aria-pressed="${filtreT === k}">${esc(t)}${k ? ' (' + l.filter((x) => garde(x, k)).length + ')' : ''}</button>`).join('')}</div>` : ''}
      <input class="in" id="lfil" aria-label="Chercher dans la liste" placeholder="Chercher dans la liste" autocomplete="off"><div id="lli" class="lpile"></div></div>`, () => o.accueil(true));
    const voir = () => {
      const m = mots($('lfil').value), v = l.filter((x) => { if (!garde(x, filtreT)) return false; const t = mots(ref(x.pid) + ' ' + nomA(x.pid)).join(' '); return m.every((w) => t.includes(w)); });
      $('lli').innerHTML = v.map((x) => `<button class="c lres" data-p="${x.pid}">${art(x.pid, `${fait(x) ? '<small>Compté : ' + nf(x.q, 3) + ', par ' + esc(x.par) + '</small>' : x.der ? '<small>Dernier comptage : ' + jour(x.der) + '</small>' : ''}${fait(x) ? '' : marque(x.c)}${codeBarre(x.pid)}`, l.length > 30)}</button>`).join('') || `<p class="mut centre">${m.length ? 'Aucun produit trouvé.' : filtreT ? 'Rien ici.' : onglet ? 'Aucun produit compté pour le moment.' : 'Tout est compté. Merci !'}</p>`;
      $('lli').querySelectorAll('[data-p]').forEach((b) => b.onclick = () => ficheTournant(Number(b.dataset.p)));
    };
    A.querySelectorAll('[data-o]').forEach((b) => b.onclick = () => { onglet = Number(b.dataset.o); listeTournant(); });
    A.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { filtreT = b.dataset.f; listeTournant(); });
    $('lscan').onclick = scanTournant; $('lfil').oninput = voir; voir();
  }
  function scanTournant() {
    page('tourscan', tete('Scanner un produit', 'Produits à compter') + '<div class="scr comptage">' + camera('plein') + '<div id="msg"></div></div>', listeTournant);
    filtre = L.filtreLecture({ absentMs: 1800, rapideMs: 0 }); demarrerCamera($('video'), scan);
  }
  function codeTournant(code, douchette) {
    if (document.querySelector('.modal') || (!douchette && (!filtre || filtre.lire(code, Date.now()) === 'present'))) return;
    activite();
    const x = R.code(code), ici = x && T.produits.some((p) => p.pid === x.p);
    if (ici) { bipOk(); return ficheTournant(x.p, false, code); }
    bipAlerte(); const t = x ? ref(x.p) + ' n\'est pas dans la liste' : 'Code inconnu : ' + code;
    if ($('msg')) dire('warn', t, 'Scanne un autre produit.'); else toast(t);
  }
  /** Même écran que le recomptage d'une zone : un seul produit, départ de zéro, scan ou boutons. */
  function ficheTournant(pid, second, code) {
    activerSon();
    C = { tour: true, code: code || '', vu: code ? { code, t: Date.now() } : null, second: !!second, id: '', nom: 'Produits à compter', mode: T.mode, comptes: {}, rec: [], recomptes: {}, derniers: [], signaux: [], places: [], hist: [], sale: false, v: 0, cur: pid, der: second ? 'Repars de zéro' : '', r: { pid, t: { [pid]: { q: 0 } } } };
    compter();
  }
  /** Scan obligatoire (T.scan, réglage de la page admin, éteint tant que tous les articles n'ont pas leur code) : pas de quantité tant que le code-barres de l'article n'est pas scanné. Seul « il n'y en a plus » s'en passe. */
  function aScanner(z, pid) {
    const sans = !R.avec.has(pid);
    z.innerHTML = `<div class="c lcarte">${art(pid)}<div class="alert ${sans ? 'bad' : 'warn'}">${sans ? '<b>Pas de code-barres dans Odoo</b><br>Mets-le sur la fiche de l\'article dans Odoo, colle l\'étiquette, puis touche « Code ajouté ».' : '<b>Scanne d\'abord cet article</b><br>La quantité s\'ouvre après le scan.'}</div>
      ${sans ? '<button class="btn" id="lmaj">Code ajouté : vérifier</button>' : ''}<button class="btn sec" id="lzero">Il n'y en a plus au magasin</button></div>`;
    if ($('lmaj')) $('lmaj').onclick = async () => {
      try { await attendre('Lecture des codes…', () => chargerRef(true)); } catch (e) { return info('Codes non lus', texteErreurTour(e)); }
      if (R.avec.has(pid)) { toast('Code trouvé. Scanne-le.'); carte(); } else info('Toujours pas de code', 'Odoo n\'a pas encore de code-barres pour ' + ref(pid) + '.');
    };
    $('lzero').onclick = validerTournant;
  }
  async function validerTournant() {
    const { pid, t } = C.r, q = t[pid].q, code = C.code;
    const ok = async () => {
      let r; try { r = await attendre('Enregistrement…', () => api('lac_tour_compter', { pid, q, code, zero: !q, second: C.second })); } catch (e) { return info('Pas encore enregistré', texteErreurTour(e)); }
      if (r.unite) return sacsOuPieces(pid, q, code);
      if (r.recompter) return info('Compte une deuxième fois', 'Vérifie bien tout le magasin, puis recompte ce produit depuis zéro.', () => ficheTournant(pid, true, code));
      T = r; onglet = 0; listeTournant(); feterTournant(pid, q);
    };
    if (q > 0) return ok();
    confirmer('Confirmer 0 ?', ref(pid) + ' : tu l\'as cherché partout et il n\'y en a plus dans le magasin.', 'Confirmer 0', 'Continuer', (oui) => { if (oui) ok(); });
  }
  /** Liste finie (toujours avant le 28 compris : elle ferme ensuite) : la mascotte saute. */
  function feterTournant(pid, q) {
    const n = T.reste;
    if (T.faites >= T.total) return feteMascotte('Liste ' + deMois(nomMois(T.mois)) + ' finie !', (n ? pluriel(n, 'jour', 'jours') + ' avant le ' + Number(T.limite.slice(8)) + '. ' : '') + 'Bravo à toute l’équipe !');
    toast('✓ ' + ref(pid) + ' : ' + nf(q, 3));
  }
  /** Quantité très loin d'Odoo : sans donner le chiffre, on demande l'unité, puis on recompte. */
  function sacsOuPieces(pid, q, code) {
    const u = L.uniteVente(nomA(pid)), f = feuille(`<b>${u ? 'As-tu compté en ' + u.pl + ' ou en pièces ?' : 'As-tu compté en sacs ou en pièces ?'}</b><p>Tu as tapé <b>${nf(q, 3)}</b>.${u ? ` Cet article se compte en <b>${u.pl} de ${nf(u.n)} pièces</b>.` : ''}</p><p>Vérifie, puis recompte depuis zéro.</p>`);
    const b = f.querySelector('[data-r="0"]'); b.textContent = 'Recompter'; b.className = 'btn'; b.onclick = () => { f.remove(); ficheTournant(pid, true, code); };
  }
  const texteErreurTour = (e) => e.reseau || /fetch|network|load failed/i.test(e.message || '') ? 'Pas de réseau : reste sur cet écran et réessaie dans un moment.' : e.message;

  /* ---------- Comptage ciblé : la direction appelle, l'employé compte UN article tout de suite, sans voir le stock d'Odoo ---------- */
  let K = null;            // { essai, lieux: [{id, nom, dans}], lieu }
  const boutonCible = (id) => `<button class="btn grand choix sec" id="${id}"><span>🎯</span>Comptage ciblé<small>Compter un seul article, tout de suite</small></button>`;
  const sousCible = () => K.essai ? 'MODE ESSAI · ' + esc(K.lieu.nom) : esc(K.lieu.nom) + ' · un seul article';
  const menuCible = () => { const frais = !!(K && K.fait); C = null; K = null; ecran = ''; fermerFeuille(); (o.menu || o.accueil)(frais || undefined); };
  const titreCible = () => K && K.ss3 ? 'Compter ce produit' : K && K.liste ? 'À recompter' : 'Comptage ciblé', retourCible = () => K.ss3 ? finSs3() : K.liste ? listeRecompter() : scanCible();
  async function cible(c) {
    activerSon(); activite();
    try { await attendre('Liste des articles…', () => chargerRef()); } catch (e) { return info('Liste des articles non chargée', texteErreur(e)); }
    K = { essai: !!c.essai, lieux: c.lieux, lieu: null };
    if (c.lieux.length === 1) { K.lieu = c.lieux[0]; scanCible(); } else lieuCible();
  }
  /** Dépôt : les produits encore en écart après l'inventaire. Même comptage, même mail, à l'emplacement de l'écart. */
  async function recompter(c, liste) {
    activerSon(); activite();
    try { await attendre('Liste des articles…', () => chargerRef()); } catch (e) { return info('Liste des articles non chargée', texteErreur(e)); }
    K = { essai: !!c.essai, lieux: [], lieu: null, liste: liste.slice() }; listeRecompter();
  }
  function listeRecompter() {
    C = null; K.lieu = null; const l = K.liste;
    page('ccliste', tete('À recompter', (K.essai ? 'MODE ESSAI · ' : '') + pluriel(l.length, 'produit', 'produits')) + `<div class="scr">${l.length ? '<div class="alert info">Recompte chaque produit dans tout son emplacement. La zone rapporte ses points quand le compte est juste.</div>' : '<div class="alert ok"><b>Tout est recompté.</b><br>Il n\'y a plus de produit avec écart.</div>'}
      ${l.map((x, i) => `<button class="c lz" data-rc="${i}"><span><b>${esc(x.ref)}</b><small>${esc(x.nom)}</small><small><b>${esc(x.lieu.nom)}${x.zone && x.zone !== 'Bloc' ? ' · zone ' + esc(x.zone) : ''}</b></small></span></button>`).join('')}</div>`, menuCible);
    A.querySelectorAll('[data-rc]').forEach((b) => b.onclick = () => { const x = l[Number(b.dataset.rc)]; K.lieu = x.lieu; if (!R.p[x.pid]) return info('Article introuvable', 'Cet article n\'est plus dans la liste d\'Odoo. Préviens la direction.'); ficheCible(x.pid); });
  }
  function lieuCible() {
    C = null; K.lieu = null;
    page('cclieu', tete('Comptage ciblé', 'Choisis l\'emplacement') + `<div class="scr">${K.essai ? '<div class="alert warn">MODE ESSAI : rien ne sera envoyé dans Odoo.</div>' : ''}
      ${K.lieux.map((l) => `<button class="c lz" data-l="${l.id}"><span><b>${esc(l.nom)}</b><small>Compter un article dans ${esc(l.dans)}</small></span></button>`).join('')}</div>`, menuCible);
    A.querySelectorAll('[data-l]').forEach((b) => b.onclick = () => { K.lieu = K.lieux.find((l) => String(l.id) === b.dataset.l); scanCible(); });
  }
  /** Trouver l'article demandé : scan ou recherche. Ce scan ne compte rien. */
  function scanCible() {
    C = null;
    page('ccscan', tete('Comptage ciblé', sousCible()) + `<div class="scr comptage">
      ${camera('plein')}
      <div id="msg"></div><button class="in lrech" id="lcher">🔍 Ou cherche un article</button>
      <div class="c mut centre">Scanne le code de l'article demandé, ou cherche-le par son nom.</div></div>`, () => K.lieux.length > 1 ? lieuCible() : menuCible());
    $('lcher').onclick = rechercheCible;
    filtre = L.filtreLecture({ absentMs: 1800, rapideMs: 0 }); demarrerCamera($('video'), scan);
  }
  function codeCible(code, douchette) {
    if (document.querySelector('.modal') || (!douchette && (!filtre || filtre.lire(code, Date.now()) === 'present'))) return;
    activite();
    const x = R.code(code);
    if (!x) { bipAlerte(); return dire('warn', 'Code inconnu : ' + code, 'Scanne un autre code, ou cherche l\'article par son nom.'); }
    bipOk(); ficheCible(x.p, false, code, douchette);
  }
  function rechercheCible() {
    page('ccrech', tete('Chercher un article', sousCible()) + '<div class="scr"><label for="lq">Référence ou nom</label><input class="in" id="lq" autocomplete="off" placeholder="Exemple : jarre 350"><div id="lres"></div></div>', scanCible);
    brancherRecherche(A, 'lq', 'lres', (pid) => ficheCible(pid));
  }
  /** Même écran que le recomptage d'une zone : un seul article, départ de zéro. code = celui qui a servi à trouver l'article.
   *  cle : propre à ce comptage. Si la réponse du relais se perd, le même envoi repart avec la même clé et n'est pas pris pour un deuxième comptage. */
  function ficheCible(pid, second, code, douchette) {
    activerSon();
    C = { cible: true, second: !!second, cle: Date.now().toString(36) + Math.random().toString(36).slice(2, 10), id: '', nom: K.lieu.nom, mode: K.essai ? 'essai' : 'reel', comptes: {}, rec: [], recomptes: {}, derniers: [], signaux: [], places: [], hist: [], sale: false, v: 0, cur: pid,
      der: second ? 'Repars de zéro' : code ? 'Rien n\'est encore compté' : '', vu: code && !douchette ? { code, t: Date.now() } : null, r: { pid, t: { [pid]: { q: 0 } } } };
    compter();
  }
  /** Le serveur compare à Odoo et décide : confirmé, deuxième comptage, ou écart confirmé. Il ne donne jamais le stock. */
  async function validerCible() {
    const { pid, t } = C.r, q = t[pid].q;
    const ok = async () => {
      let r; try { r = await attendre('Enregistrement…', () => api('cc_compter', { loc: K.lieu.id, pid, q, zero: !q, note: t[pid].n || '', cle: C.cle })); } catch (e) { return info('Pas encore enregistré', texteErreurTour(e)); }
      if (r.recompter) return info('Compte une deuxième fois', 'Recompte cet article depuis zéro, dans tout ' + K.lieu.dans + '.', () => ficheCible(pid, true));
      resultatCible(pid, r);
    };
    if (q > 0) return ok();
    confirmer('Confirmer 0 ?', ref(pid) + ' : tu l\'as cherché partout et il n\'y en a pas. Emplacement : ' + K.lieu.nom + '.', 'Confirmer 0', 'Continuer', (oui) => { if (oui) ok(); });
  }
  function resultatCible(pid, r) {
    if (K.liste) { K.fait = true; if (r.conforme) K.liste = K.liste.filter((x) => !(x.pid === pid && x.lieu.id === K.lieu.id)); }
    C = null; K.essai = !!r.essai;
    const u = (n) => nf(n, 3) + (n >= 2 ? ' unités' : ' unité'), deux = r.q1 !== null && r.q1 !== undefined;
    page('ccfin', tete(titreCible(), sousCible()) + `<div class="scr"><div class="c centre ccfin">
      <div class="ok-rond ${r.conforme ? '' : 'non'}">${r.conforme ? '✓' : '!'}</div><div class="big ${r.conforme ? 'oui' : 'non'}">${r.conforme ? 'Stock confirmé' : 'Écart confirmé'}</div>
      <p><b>${esc(ref(pid))}</b><br><span class="mut">${esc(nomA(pid))}</span></p>
      <p>${deux ? `Tes deux comptages : <b>${nf(r.q1, 3)}</b> puis <b>${u(r.q)}</b>.` : `Ton comptage : <b>${u(r.q)}</b>.`}${r.conforme ? '<br>' + (deux ? 'Le deuxième est le chiffre d\'Odoo.' : 'C\'est le chiffre d\'Odoo.') : ''}</p>
      <p class="mut">${r.essai ? 'Mode essai : rien n\'est parti dans Odoo.' : r.odoo === 'rien' ? 'Rien à envoyer dans Odoo.' : 'La quantité est envoyée dans Odoo.'}${r.mail === false ? '' : '<br>Un mail ' + (r.conforme ? 'de confirmation' : 'd\'alerte') + ' est parti.'}</p></div>
      ${r.mail === false ? '<div class="alert bad"><b>Le mail n\'est pas parti.</b> Ton comptage est enregistré : préviens la direction.</div>' : ''}
      <button class="btn grand" id="ccautre">${K.ss3 ? 'Continuer' : K.liste ? 'Voir la liste à recompter' : 'Compter un autre article'}</button><button class="btn grand sec" id="ccmenu">Retour au menu</button></div>`, menuCible);
    $('ccautre').onclick = retourCible; $('ccmenu').onclick = menuCible;
  }

  /* ---------- SS3, zone par zone : une personne par zone, chaque produit a une seule zone (Fares, 01/01/2027) ---------- */
  let Z = null;            // état des zones du mois
  const nomZone = (z) => ({ Carton: 'Chambre Carton & Hygiène', Blanche: 'Chambre Blanche' })[z] || 'Zone ' + z;
  const petit = (t) => t.charAt(0).toLowerCase() + t.slice(1), enZone = (z) => 'en ' + petit(nomZone(z)), laZone = (z) => 'la ' + petit(nomZone(z));
  const jj = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7), barre = (n, t) => `<div class="bar"><span style="width:${t ? Math.round(n / t * 100) : 0}%"></span></div>`;
  const fermerZones = () => { const frais = !!Z; C = null; Z = null; K = null; ecran = ''; fermerFeuille(); o.menu(frais || undefined); };
  /** Feuille à deux réponses. Le geste « retour » d'Android répond « non ». */
  function question(titre, html, oui, non, suite) {
    fermerFeuille(); const f = document.createElement('div'); f.className = 'modal lf';
    f.innerHTML = `<div class="boite" role="dialog" aria-modal="true"><b class="gt">${esc(titre)}</b>${html}<button class="btn" data-r="1">${esc(oui)}</button><button class="btn sec" data-r="0">${esc(non)}</button></div>`;
    document.body.append(f); f.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => { activite(); f.remove(); suite(b.dataset.r === '1'); });
  }
  async function lireZones() { Z = await attendre('Zones du SS3…', async () => { await chargerRef(); return api('ss3_etat'); }); }
  async function zonesSs3() {
    activerSon();
    try { await lireZones(); } catch (e) { return info('Zones non chargées', texteErreur(e), o.retour); }
    pageZones();
  }
  function pageZones() {
    C = null; fermerFeuille();
    const d = new Date(), limite = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(Z.limite).padStart(2, '0');
    const ligne = (z, i) => {
      const s = { comptee: ['Comptée le ' + jj(z.date || '') + ' · ' + nArt(z.n), 'ok', 'Comptée'], en_cours: z.moi ? ['Commencée par toi · ' + nArt(z.n), 'info', 'En cours'] : [z.nom + (z.second ? ' fait le deuxième comptage' : ' compte · ' + nArt(z.n)), 'info', 'Occupée'],
        pause: [z.moi ? 'Commencée par toi · ' + nArt(z.n) : 'En pause, commencée par ' + z.nom + ' · ' + nArt(z.n), 'info', 'En cours'],
        a_recompter: [!z.n ? 'Comptée, pas encore envoyée' : z.peut ? nArt(z.n) + ' à recompter, comptée par ' + z.nom : 'Une autre personne doit faire le deuxième comptage', 'warn', z.n ? 'À recompter' : 'À envoyer'], libre: ['Libre', '', 'À compter'] }[z.statut];
      const bloque = (z.statut === 'en_cours' && !z.moi) || (z.statut === 'a_recompter' && !z.peut);
      return `<button class="c lz" data-i="${i}" ${bloque ? 'disabled' : ''}><span><b>${esc(nomZone(z.zone))}</b><small>${esc(s[0])}</small></span><span class="pill ${s[1]}">${s[2]}</span></button>`;
    };
    const neufs = (Z.reste || []).filter((x) => x.nouveau), chercher = Z.toutes && !Z.fini;
    page('zones', tete('SS3 : choisis ta zone', 'Dépôt · ' + d.toLocaleDateString('fr-FR', { month: 'long' })) + `<div class="scr">${Z.essai ? '<div class="alert warn">MODE ESSAI : rien ne sera envoyé dans Odoo.</div>' : ''}
      <div class="c centre"><b>${pluriel(Z.faites, 'zone', 'zones')} sur ${Z.total}</b>${barre(Z.faites, Z.total)}${echeance({ reste: Z.limite - d.getDate(), faites: Z.fini ? 1 : 0, total: 1, limite })}</div>
      ${chercher ? `<button class="c lz orange" id="lfs"><span><b>Finir le SS3</b><small>${Z.reste && !Z.reste.length ? 'Tous les produits sont comptés' : 'Il reste des produits à chercher'}</small></span>${Z.reste && Z.reste.length ? `<span class="pill warn">${Z.reste.length}</span>` : ''}</button>` : ''}
      ${Z.zones.map(ligne).join('')}
      ${!Z.toutes && neufs.length ? `<button class="c lz orange" id="lneuf"><span><b>🆕 Produits sans zone</b><small>Nouveaux produits, pas encore comptés</small></span><span class="pill warn">${neufs.length}</span></button>` : ''}
      ${Z.toutes ? '' : '<div class="alert info">Une seule personne par zone. Prends une zone libre.</div>'}<button class="lien" id="maj">Actualiser</button></div>`, o.retour);
    A.querySelectorAll('[data-i]').forEach((b) => b.onclick = () => {
      const z = Z.zones[Number(b.dataset.i)];
      if (z.statut === 'pause' && !z.moi) return confirmer('Continuer cette zone ?', z.nom + ' l\'a commencée (' + nArt(z.n) + '). Tu continues le même comptage, rien n\'est perdu.', 'Continuer', 'Annuler', (oui) => { if (oui) ouvrirSs3(z.zone, true); });
      if (z.statut === 'comptee') return confirmer('Recompter cette zone ?', 'Elle a été comptée le ' + jj(z.date) + '. Le nouveau comptage remplacera l\'ancien.', 'Recompter', 'Annuler', (oui) => { if (oui) ouvrirSs3(z.zone); });
      ouvrirSs3(z.zone);
    });
    $('maj').onclick = zonesSs3; if ($('lneuf')) $('lneuf').onclick = () => sansZone(neufs); if ($('lfs')) $('lfs').onclick = pageFin;
  }
  async function ouvrirSs3(zone, reprendre) {
    activite();
    let r; try { r = await attendre('Ouverture de la zone…', () => api('ss3_ouvrir', { zone, reprendre: !!reprendre })); }
    catch (e) {
      if (e.message === 'REPRISE') return confirmer('Zone en pause', 'Un collègue a commencé cette zone. Continuer son comptage ?', 'Continuer', 'Annuler', (oui) => { if (oui) ouvrirSs3(zone, true); });
      return info('Zone non ouverte', texteErreur(e), zonesSs3);
    }
    poser(r.comptage, r.derniers);
  }
  /** Nouveaux produits que personne n'a encore comptés ni rangés dans une zone. */
  function sansZone(l) {
    page('sanszone', tete('Produits sans zone', nf(l.length) + ' pas encore ' + (l.length > 1 ? 'comptés' : 'compté')) + `<div class="scr"><div class="alert warn"><b>${l.length > 1 ? 'Ces produits sont arrivés' : 'Ce produit est arrivé'} depuis le dernier inventaire.</b><br>${l.length > 1 ? 'Trouve-les et scanne-les dans leur' : 'Trouve-le et scanne-le dans sa'} zone.</div>
      ${l.slice().sort((a, b) => String(b.le || '').localeCompare(a.le || '') || ref(a.pid).localeCompare(ref(b.pid))).map((x) => `<div class="c lres">${art(x.pid, (x.le ? `<small><b>Arrivé le ${jj(x.le)}</b></small>` : '') + '<span class="pill info">Nouveau</span>', l.length > 30)}</div>`).join('')}</div>`, pageZones);
  }

  /* ----- Liste de la zone ----- */
  let ongletZ = 0, filtreZ = '';
  const fait = (p) => !!C.comptes[p] && C.comptes[p].q > 0;
  /** Produits de la zone : ceux de la dernière fois encore en stock, et ceux trouvés aujourd'hui. */
  const produitsZone = () => C.derniers.filter((p) => !C.memo[p] || C.memo[p] === C.zone).concat(Object.keys(C.comptes).map(Number).filter((p) => !C.derniers.includes(p)));
  function listeZone() {
    C.cur = null;
    const tous = produitsZone(), n = tous.filter(fait).length, connue = C.derniers.length > 0; if (!connue) ongletZ = 1;
    const l = tous.filter((p) => fait(p) === !!ongletZ), rang = (p) => C.souvent.includes(p) ? C.souvent.indexOf(p) : 1e6, sans = l.filter((p) => !R.avec.has(p)).length; if (!sans) filtreZ = '';
    l.sort((a, b) => rang(a) - rang(b) || ref(a).localeCompare(ref(b)));
    page('liste', tete(C.nom, connue ? nf(n) + (n > 1 ? ' comptés' : ' compté') + ' · il en reste ' + nf(tous.length - n) : nArt(n) + (n > 1 ? ' comptés' : ' compté')) + `<div class="scr">${essai()}
      ${connue ? `<div class="c"><div class="row"><b>${nf(n)} sur ${nf(tous.length)}</b><span class="mut">${esc(petit(C.nom))}</span></div>${barre(n, tous.length)}</div>` : ''}
      <button class="btn" id="lscan">📷 Scanner un carton</button>
      ${connue ? `<div class="g2">${['À compter (' + nf(tous.length - n) + ')', 'Comptés (' + nf(n) + ')'].map((t, i) => `<button class="btn ${i === ongletZ ? '' : 'sec'}" data-o="${i}" aria-pressed="${i === ongletZ}">${t}</button>`).join('')}</div>` : ''}
      ${sans ? `<div class="chips">${[['', 'Tous'], ['X', 'Code à faire (' + nf(sans) + ')']].map(([k, t]) => `<button class="chip ${filtreZ === k ? 'on' : ''}" data-f="${k}" aria-pressed="${filtreZ === k}">${t}</button>`).join('')}</div>` : ''}
      <input class="in" id="lfil" aria-label="Chercher dans la liste" placeholder="Chercher dans la liste" autocomplete="off"><div id="lli" class="lpile"></div></div><div class="lpied"><button class="btn sec" id="lfin">Finir la zone</button></div>`, quitterZone);
    const voir = () => {
      const m = mots($('lfil').value), v = l.filter((p) => { if (filtreZ && R.avec.has(p)) return false; const t = mots(ref(p) + ' ' + nomA(p)).join(' '); return m.every((w) => t.includes(w)); });
      $('lli').innerHTML = v.map((p) => `<button class="c lres" data-p="${p}">${art(p, (fait(p) ? `<small><b>${taille(p) ? enCartons(C.comptes[p].q, taille(p)) : nf(C.comptes[p].q, 3) + ' unités'}</b></small>${C.comptes[p].n ? `<small>Note : ${esc(C.comptes[p].n)}</small>` : ''}` : C.introuv[p] ? '<small><b>Introuvable</b></small>' : C.souvent.includes(p) ? '<small><b>Sort souvent</b></small>' : '') + (R.avec.has(p) ? '<span class="pill ok">Code disponible</span>' : '<span class="pill warn">Code à faire</span>'), l.length > 30)}</button>`).join('')
        || `<p class="mut centre">${m.length ? 'Aucun produit trouvé.' : ongletZ ? 'Aucun produit compté pour le moment.' : 'Tout est compté. Tu peux finir la zone.'}</p>`;
      $('lli').querySelectorAll('[data-p]').forEach((b) => b.onclick = () => prendre(Number(b.dataset.p)));
    };
    A.querySelectorAll('[data-o]').forEach((b) => b.onclick = () => { ongletZ = Number(b.dataset.o); listeZone(); });
    A.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => { filtreZ = b.dataset.f; listeZone(); });
    $('lscan').onclick = () => { activerSon(); C.cur = null; C.der = ''; compter(); }; $('lfin').onclick = finirZone; $('lfil').oninput = voir; voir(); enPieces();
  }
  function prendre(pid) { if (C.comptes[pid]) { C.cur = pid; C.der = fait(pid) ? '' : 'Mets la quantité'; } else mettre(pid, 0, 'Mets la quantité'); if (ecran === 'compter') carte(); else compter(); }

  /* ----- Nouveau produit, ou produit qui a changé de zone ----- */
  const aPlacer = (pid) => !C.comptes[pid] && C.memo[pid] !== C.zone && !!(C.memo[pid] || C.appris);
  function placer(pid, suite) {
    if (!aPlacer(pid)) return suite();
    const vieille = C.memo[pid], ici = C.zone, comptee = vieille && C.finies.includes(vieille), range = () => { C.memo[pid] = ici; C.places.push({ pid }); change(); };
    bipAlerte(); dire('');
    if (!vieille) return question('Nouveau produit', `<p><b>${esc(ref(pid))}</b> n'a pas encore de zone.</p><p>Est-il bien rangé ici, <b>${esc(enZone(ici))}</b> ?</p>`, 'Oui, sa place est ' + enZone(ici), 'Non, il est mal rangé', (oui) => {
      if (oui) { range(); return suite(); }
      info('Range-le à sa place', 'Il n\'est pas compté ici. Scanne-le quand il sera dans sa zone.');
    });
    question('Changement de zone', `<p><b>${esc(ref(pid))}</b> était rangé <b>${esc(enZone(vieille))}</b>.</p><p>Tu es <b>${esc(enZone(ici))}</b>. A-t-il changé de place ?</p>`, 'Oui, sa place est ' + enZone(ici), 'Non, je le remets ' + enZone(vieille), (oui) => {
      if (oui) { range(); if (!comptee) return suite(); return info('Compte tout ce produit ici', 'L\'ancienne zone (' + petit(nomZone(vieille)) + ') est déjà comptée. Vérifie qu\'il n\'y en reste pas, puis compte ici tout le stock de ce produit.', suite); }
      C.places.push({ pid, remis: true }); change();
      info('Remets-le à sa place', 'Il n\'est pas compté ici. ' + (comptee ? laZone(vieille).replace(/^l/, 'L') + ' est déjà comptée : ce produit sera à compter à la fin du SS3.' : 'Il sera compté ' + enZone(vieille) + '.'));
    });
  }
  /** Quantité 5 fois plus grande que le stock d'Odoo (le relais le dit sans donner le chiffre). Une fois confirmée, plus de question pour cette quantité. */
  function enPieces(suite) {
    if (!C || !ss3 || C.r || document.querySelector('.modal')) return false;
    const pid = (C.trop || []).find((p) => C.comptes[p] && Number(C.cur) !== p && C.tropOk[p] !== C.comptes[p].q); if (!pid) return false;
    const q = C.comptes[pid].q, t = taille(pid), n = t ? Math.floor(q / t + 1e-9) : 0, dit = n ? pluriel(n, 'carton', 'cartons') : nf(q, 3) + ' unités';
    bipAlerte();
    question('Cartons ou pièces ?', `<p><b>${esc(ref(pid))}</b></p><p>Tu as tapé <b>${dit}</b>${n ? ', soit ' + nf(q, 3) + ' pièces' : ''}.</p><p>Cela paraît beaucoup. Regarde bien : as-tu compté les pièces ?</p>`, 'Corriger', 'C\'est bien ' + dit, (corriger) => {
      if (corriger) return prendre(pid);
      C.tropOk[pid] = q; garder(); if (!enPieces(suite) && suite) suite();
    });
    return true;
  }

  /* ----- Finir la zone : aucun article oublié ----- */
  async function finirZone() {
    if (!poserSaisie()) return;
    C.cur = null; if (C.sale) await attendre('Enregistrement…', () => sync(true)); if (!C) return;
    if (enPieces(pageFinir)) return;
    pageFinir();
  }
  function pageFinir() {
    const n = nCpt(), l = produitsZone().filter((p) => !fait(p)).sort((a, b) => !!C.introuv[a] - !!C.introuv[b] || ref(a).localeCompare(ref(b))), reste = l.filter((p) => !C.introuv[p]).length;
    page('verifier', tete('Finir ' + petit(laZone(C.zone)), nf(n) + (n > 1 ? ' comptés' : ' compté') + (reste ? ' · il en reste ' + nf(reste) : '')) + `<div class="scr">
      ${reste ? `<div class="alert warn"><b>${reste > 1 ? nf(reste) + ' articles ne sont pas encore comptés.' : '1 article n\'est pas encore compté.'}</b><br>${reste > 1 ? 'Cherche-les' : 'Cherche-le'} avant de finir.</div>` : `<div class="c centre"><div class="big">${nf(n)}</div>${n > 1 ? 'articles comptés' : 'article compté'}</div>`}
      ${l.map((p) => `<div class="c">${art(p, C.introuv[p] ? '<span class="pill warn">Introuvable</span>' : '', l.length > 30)}<div class="g2 lrep"><button class="btn ${C.introuv[p] ? 'sec' : ''}" data-t="${p}">Je l'ai trouvé</button>${C.introuv[p] ? '' : `<button class="btn sec" data-i="${p}">Introuvable</button>`}</div></div>`).join('')}
      ${l.length ? '<div class="alert info"><b>Introuvable ?</b> On le cherchera dans les autres zones. Il n\'est pas envoyé à zéro.</div>' : ''}</div>
      <div class="lpied"><button class="btn sec" id="lcont">Continuer</button><button class="btn" id="lok" ${reste ? 'disabled' : ''}>Finir la zone</button></div>`, () => C.derniers.length ? listeZone() : compter());
    $('lcont').onclick = () => C.derniers.length ? listeZone() : compter();
    A.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => { delete C.introuv[b.dataset.t]; prendre(Number(b.dataset.t)); });
    A.querySelectorAll('[data-i]').forEach((b) => b.onclick = () => {
      const p = Number(b.dataset.i), y = scrollY; activite();
      if (C.derniers.includes(p)) { C.introuv[p] = 1; garder(); } else { delete C.comptes[p]; change(); }   // ajouté aujourd'hui sans quantité : il sort de la liste
      pageFinir(); window.scrollTo(0, y);
    });
    $('lok').onclick = () => {
      if (!n) return confirmer('Zone vide ?', 'Tu n\'as compté aucun article dans cette zone.', 'Oui, zone vide', 'Continuer', (oui) => { if (oui) finir(); });
      if (!reel()) return finir();
      confirmer('Finir ' + petit(laZone(C.zone)) + ' ?', 'S\'il n\'y a rien à recompter, les quantités comptées seront envoyées à Odoo tout de suite et tu ne pourras plus les modifier. Sinon, une autre personne recompte d\'abord les articles demandés.', 'Approuver et finir', 'Revenir au comptage', (oui) => { if (oui) finir(); }, true);
    };
  }
  /** Zone finie : à recompter par un collègue, ou partie pour de bon. Ni stock Odoo, ni chiffre d'écart. */
  function zoneFinie(r) {
    const mode = C.mode, nom = nomZone(r.zone); effacer(C.id); C = null; Z = r.etat; K = null; ongletZ = 0; filtreZ = '';
    const e = r.etat, suite = e.fini ? ['Retour au menu', fermerZones] : e.toutes ? ['Finir le SS3', pageFin] : ['Prendre une autre zone', zonesSs3];
    page('termine', tete(nom + (r.recompter ? ' : premier comptage fini' : ' terminée'), 'SS3', 'Accueil') + `<div class="scr"><div class="c centre"><div class="ok-rond">✓</div><b class="gt">${nArt(r.n)} ${r.n > 1 ? 'comptés' : 'compté'}</b><div class="mut">${r.recompter ? 'Merci !' : r.odoo === 'erreur' ? 'Le comptage est enregistré. L\'envoi à Odoo n\'a pas marché : le bureau est prévenu, tu n\'as rien à refaire.' : 'Merci ! Le bureau est prévenu.'}${mode === 'essai' ? '<br>Mode essai : rien n\'est parti dans Odoo.' : ''}</div></div>
      ${r.recompter ? `<div class="alert warn"><b>${nArt(r.recompter)} à recompter.</b><br>Une autre personne doit faire le deuxième comptage de ${esc(laZone(r.zone))}. Appelle un collègue.</div>` : ''}
      <div class="c"><div class="row"><b>Zones du SS3</b><span>${e.faites} sur ${e.total}</span></div>${barre(e.faites, e.total)}</div>
      ${e.fini ? '<div class="alert ok"><b>L\'inventaire du SS3 est terminé.</b> Aucun produit oublié.</div>' : ''}
      ${r.sansCode ? `<div class="c"><div class="row"><b>Articles sans code-barres</b><span class="pill warn" style="margin:0">${nf(r.sansCode)}</span></div><div class="mut">La liste est envoyée au bureau, pour Asma.</div></div>` : ''}
      <button class="btn ${e.toutes ? '' : 'sec'}" id="lsuite">${suite[0]}</button></div>`, fermerZones);
    $('lsuite').onclick = suite[1];
    if (e.fini) feteMascotte('SS3 terminé !', 'Toutes les zones sont comptées. Bravo à toute l’équipe !'); else if (!r.recompter) fete(nom + ' terminée, bravo !', nArt(r.n) + (r.n > 1 ? ' comptés' : ' compté'));
  }

  /* ----- Finir le SS3 : aucun produit compté nulle part ----- */
  async function finSs3() { C = null; try { await lireZones(); } catch (e) { return info('Liste non chargée', texteErreur(e), zonesSs3); } Z.fini || !Z.toutes ? pageZones() : pageFin(); }
  function pageFin() {
    C = null; const l = Z.reste || [], n = l.length;
    page('finss3', tete('Finir le SS3', pluriel(Z.faites, 'zone', 'zones') + ' sur ' + Z.total) + `<div class="scr"><div class="c centre"><b>Toutes les zones sont comptées</b>${barre(1, 1)}</div>
      ${!Z.reste ? '<div class="alert warn"><b>Odoo ne répond pas.</b> La liste des produits oubliés n\'a pas pu être lue.</div><button class="btn sec" id="maj">Réessayer</button>' : n ? `<div class="alert bad"><b>${n > 1 ? nf(n) + ' produits n\'ont été comptés' : '1 produit n\'a été compté'} dans aucune zone.</b><br>L'inventaire ne peut pas être terminé.</div>` : '<div class="alert ok"><b>Tous les produits ont été cherchés.</b> Tu peux terminer.</div>'}
      ${l.map((x) => `<div class="c">${art(x.pid, x.zone ? `<small>D'habitude ${esc(enZone(x.zone))}</small>` : '<span class="pill info">Nouveau</span>', n > 30)}<div class="g2 lrep"><button class="btn" data-t="${x.pid}">Je l'ai trouvé</button><button class="btn sec" data-i="${x.pid}">Introuvable</button></div></div>`).join('')}</div>
      <div class="lpied"><button class="btn" id="lok" ${n || !Z.reste ? 'disabled' : ''}>Terminer l'inventaire du SS3</button></div>`, pageZones);
    if ($('maj')) $('maj').onclick = finSs3;
    A.querySelectorAll('[data-i]').forEach((b) => b.onclick = () => confirmer('Introuvable ?', ref(b.dataset.i) + ' : tu l\'as cherché dans toutes les zones du SS3. Le bureau sera prévenu. Rien ne sera mis à 0 dans Odoo.', 'Introuvable', 'Continuer', async (oui) => {
      if (!oui) return; try { Z = await attendre('Enregistrement…', () => api('ss3_produit', { pid: Number(b.dataset.i), introuvable: true })); pageFin(); } catch (e) { info('Pas encore enregistré', texteErreurTour(e)); }
    }));
    A.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => {
      const pid = Number(b.dataset.t), f = feuille(`<b class="gt">Où l'as-tu trouvé ?</b><div>${esc(ref(pid))}</div><p class="mut">Sa zone sera gardée pour la prochaine fois. Compte-le ensuite.</p>${Z.zones.map((z) => `<button class="btn sec" data-zt="${esc(z.zone)}">${esc(nomZone(z.zone))}</button>`).join('')}`);
      f.querySelectorAll('[data-zt]').forEach((x) => x.onclick = async () => {
        f.remove(); try { await attendre('Enregistrement…', () => api('ss3_produit', { pid, zone: x.dataset.zt })); } catch (e) { return info('Pas encore enregistré', texteErreurTour(e)); }
        K = { ss3: true, essai: Z.cible.essai, lieux: [], lieu: Z.cible.lieu }; ficheCible(pid);
      });
    });
    $('lok').onclick = async () => {
      try { Z = await attendre('Fin de l\'inventaire…', () => api('ss3_terminer')); } catch (e) { return info('Pas encore terminé', texteErreurTour(e), finSs3); }
      pageZones(); feteMascotte('SS3 terminé !', 'Aucun produit oublié. Bravo à toute l’équipe !');
    };
  }

  /* ---------- Fin de zone ---------- */
  function verifier() {
    if (!poserSaisie()) return;
    const n = nCpt(), vides = Object.keys(C.comptes).filter((p) => !(C.comptes[p].q > 0)), oublis = C.derniers.filter((p) => !C.comptes[p]);
    const bloc = (l) => l.map((p) => `<button class="c lres" data-p="${p}">${art(p)}</button>`).join('');
    page('verifier', tete('Terminer la zone ?', esc(C.nom)) + `<div class="scr"><div class="c centre"><div class="big">${n}</div>${n > 1 ? 'articles comptés' : 'article compté'}</div>
      ${vides.length ? `<div class="alert warn"><b>${vides.length > 1 ? 'Ces articles n\'ont' : 'Cet article n\'a'} pas de quantité.</b> Touche pour la mettre, sinon il ne compte pas.</div>${bloc(vides)}` : ''}
      ${oublis.length ? `<div class="alert warn"><b>${pluriel(oublis.length, 'article oublié', 'articles oubliés')} ?</b> ${oublis.length > 1 ? 'Ils étaient' : 'Il était'} dans cette zone la dernière fois. Touche pour compter.</div>${bloc(oublis)}` : ''}</div>
      <div class="lpied v"><button class="btn ${oublis.length || vides.length ? '' : 'sec'}" id="lcont">Continuer à compter</button><button class="btn ${oublis.length || vides.length ? 'sec' : ''}" id="lok">J'ai tout compté</button></div>`, compter);
    $('lcont').onclick = compter; $('lok').onclick = () => n ? (!reel() ? finir() : confirmer('Terminer ' + C.nom + ' ?', 'S\'il n\'y a rien à recompter, les quantités comptées seront envoyées à Odoo tout de suite et tu ne pourras plus les modifier. Sinon, tu recomptes d\'abord les articles demandés.', 'Approuver et terminer', 'Revenir au comptage', (oui) => { if (oui) finir(); }, true)) : confirmer('Zone vide ?', 'Tu n\'as compté aucun article dans cette zone.', 'Oui, zone vide', 'Continuer', (oui) => { if (oui) finir(); });
    A.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => { const p = Number(b.dataset.p); if (C.comptes[p]) { C.cur = p; C.der = 'Mets la quantité'; } else mettre(p, 0, 'Mets la quantité'); compter(); });
  }
  async function finir() {
    activite(); if (envoi) await envoi; if (!C) return;
    let r; try { r = await attendre('Vérification…', () => api(P + 'finir', { id: C.id, comptes: C.comptes, signaux: C.signaux, places: C.places })); }
    catch (e) { if (!perdu(e)) info('Pas encore terminé', texteErreur(e)); return; }
    if (r.fini) return ss3 ? zoneFinie(r) : termine(r);
    stock.set('lac_c', null); poser(r.comptage, C.derniers);
  }
  function aRecompter() {
    if (ss3) return second();
    const n = C.rec.filter((p) => !C.recomptes[p]).length, l = C.rec.length;
    page('recompter', tete(C.nom, 'À recompter') + `<div class="scr"><div class="alert info">Recompte ${l > 1 ? 'ces ' + l + ' articles' : 'cet article'} une deuxième fois. Ensuite, la zone est terminée.</div>
      ${C.rec.map((p) => { const f = C.recomptes[p]; return `<div class="c lli">${art(p, f ? `<span class="pill ok">✓ Recompté : ${nf(f.q, 3)}</span>` : '')}<button class="btn ${f ? 'sec' : ''}" data-p="${p}">${f ? 'Refaire' : 'Recompter'}</button></div>`; }).join('')}</div>
      <div class="lpied"><button class="btn ${reel() ? 'rougebtn' : ''}" id="lenv" ${n ? 'disabled' : ''}>${n ? 'Encore ' + nArt(n) + ' à recompter' : reel() ? 'Envoyer à Odoo' : 'Terminer la zone'}</button></div>`,
    async () => { garder(); await attendre('Enregistrement…', () => sync()); zones(true); });
    A.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => { const p = Number(b.dataset.p); activerSon(); C.r = { pid: p, t: { [p]: { q: 0 } } }; C.cur = p; C.hist = []; C.der = 'Repars de zéro'; compter(); });
    $('lenv').onclick = approuver;
  }
  /** Second comptage d'une zone du SS3, par une autre personne que le premier. */
  function second() {
    const reste = C.rec.filter((p) => !C.recomptes[p]), n = reste.length, l = C.rec.slice().sort((x, y) => !!C.recomptes[x] - !!C.recomptes[y] || ref(x).localeCompare(ref(y)));
    page('recompter', tete('Deuxième comptage', esc(C.nom)) + `<div class="scr">${essai()}
      <div class="alert ${n ? 'info' : 'ok'}">${n ? `<b>${nArt(n)} à recompter.</b><br>${esc(C.premier || 'Un collègue')} a fait le premier comptage. Une autre personne doit faire le deuxième.` : '<b>Tout est recompté.</b> Tu peux terminer la zone.'}</div>
      ${l.map((p) => { const f = C.recomptes[p]; return `<button class="c lres" data-p="${p}">${art(p, f ? `<span class="pill ok">✓ ${f.q ? nf(f.q, 3) + ' unités' : 'Pas trouvé'}</span>` : '<span class="pill warn">À recompter</span>', l.length > 30)}</button>`; }).join('')}</div>
      <div class="lpied"><button class="btn ${!n && reel() ? 'rougebtn' : ''}" id="lenv">${n ? (n === C.rec.length ? 'Commencer' : 'Continuer (' + n + ')') : reel() ? 'Envoyer à Odoo' : 'Terminer la zone'}</button></div>`,
    async () => { garder(); await attendre('Enregistrement…', () => sync()); sortir(); });
    const faire = (p) => { activerSon(); C.r = { pid: p, t: { [p]: { q: 0 } } }; C.cur = p; C.hist = []; C.der = 'Repars de zéro'; compter(); };
    A.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => faire(Number(b.dataset.p)));
    $('lenv').onclick = () => n ? faire(l[0]) : approuver();
  }
  function validerRec() {
    if (!poserSaisie()) return;
    if (C.cible) return validerCible();
    if (C.tour) return validerTournant();
    const { pid, t } = C.r, q = t[pid].q;
    const ok = () => { C.recomptes[pid] = ss3 ? { q, t: Date.now() } : { q }; C.r = null; C.hist = []; change(); sync(); aRecompter(); };
    if (q > 0) return ok();
    confirmer(ss3 ? 'Article pas trouvé ?' : 'Aucun dans cette zone ?', ref(pid) + (ss3 ? ' : tu l\'as cherché dans toute la ' + petit(C.nom) + '. Rien ne sera mis à 0 dans Odoo.' : ' : tu confirmes qu\'il n\'y en a pas ici.'), ss3 ? 'Pas trouvé' : 'Oui, 0', 'Continuer', (oui) => { if (oui) ok(); });
  }
  const reel = () => C && C.mode !== 'essai';
  /** En réel, rien ne part dans Odoo sans l'accord affiché en rouge. En essai, pas d'étape en plus. */
  function approuver() { reel() ? o.approuverEnvoi(C.nom, false, () => { if (C) envoyer(); }) : envoyer(); }
  async function envoyer() {
    activite(); if (envoi) await envoi; if (!C) return;
    let r; try { r = await attendre('Envoi de la zone…', () => api(P + 'envoyer', { id: C.id, recomptes: C.recomptes })); }
    catch (e) { if (!perdu(e)) info('Pas encore envoyé', texteErreur(e)); return; }
    ss3 ? zoneFinie(r) : termine(r);
  }
  function termine(r) {
    const nom = C.nom, mode = C.mode; C = null; stock.set('lac_c', null);
    page('termine', tete('Zone terminée', esc(nom)) + `<div class="scr"><div class="c centre"><div class="ok-rond">✓</div><div class="big" style="font-size:24px">Merci !</div>
      <p>${mode === 'essai' ? 'Mode essai : rien n\'est parti dans Odoo.' : r.odoo === 'erreur' ? 'Le comptage est enregistré. L\'envoi à Odoo n\'a pas marché : le bureau est prévenu, tu n\'as rien à refaire.' : 'La zone est partie dans Odoo.'}</p></div>
      ${r.introuvables ? `<button class="btn grand" id="lint">Chercher les articles introuvables (${r.introuvables})</button>` : ''}<button class="btn grand ${r.introuvables ? 'sec' : ''}" id="lsuite">Compter une autre zone</button></div>`, () => zones(true));
    if ($('lint')) $('lint').onclick = introuvables;
    $('lsuite').onclick = () => zones(true);
    fete('Zone terminée', nom);
  }

  /* ---------- Articles introuvables ---------- */
  async function introuvables() {
    let l; try { l = (await attendre('Recherche…', async () => { await chargerRef(); return api('lac_introuvables'); })).liste; }
    catch (e) { return info('Liste non chargée', texteErreur(e), () => zones(true)); }
    l.forEach((x) => { if (!R.p[x.pid]) R.p[x.pid] = [x.ref, x.nom]; });
    voirIntrouvables(l.map((x) => x.pid));
  }
  function voirIntrouvables(l) {
    page('introuvables', tete('Articles introuvables', 'Toutes les zones sont comptées') + `<div class="scr">${l.length ? `<div class="alert warn">Odoo a du stock pour ${l.length > 1 ? 'ces articles' : 'cet article'}, mais personne ne ${l.length > 1 ? 'les a comptés' : 'l\'a compté'}. Cherche avant de confirmer 0.</div>`
      : '<div class="alert ok"><b>C\'est fini.</b> Tous les articles ont été comptés ou confirmés.</div><button class="btn" id="lsuite">Retour aux zones</button>'}
      ${l.map((p) => `<div class="c">${art(p)}<div class="g2" style="margin-top:10px"><button class="btn" data-t="${p}">Je l'ai trouvé</button><button class="btn sec" data-0="${p}">Confirmer 0</button></div></div>`).join('')}</div>`, () => zones(true));
    if ($('lsuite')) $('lsuite').onclick = () => zones(true);
    const poster = async (q) => { try { const r = await attendre('Enregistrement…', () => api('lac_introuvable', q)); fermerFeuille(); voirIntrouvables(r.restants); return true; } catch (e) { toast(texteErreur(e)); return false; } };
    A.querySelectorAll('[data-0]').forEach((b) => b.onclick = () => confirmer('Confirmer 0 ?', ref(b.dataset[0]) + ' : tu l\'as cherché partout et il n\'y en a plus dans le magasin.', 'Confirmer 0', 'Annuler', (oui) => { if (oui) poster({ pid: Number(b.dataset[0]) }); }));
    A.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => {
      const p = Number(b.dataset.t); let z = '';
      feuille(`<b>Où l'as-tu trouvé ?</b><div>${esc(ref(p))}</div><div class="g2">${D.zones.filter((x) => !x.apart).map((x) => `<button class="btn sec" data-zt="${esc(x.k)}" aria-pressed="false">${esc(x.nom)}</button>`).join('')}</div><label for="lqt">Unités comptées</label><input class="lqte" id="lqt" inputmode="decimal" autocomplete="off"><button class="btn" id="lqok">Enregistrer</button>`);
      document.querySelectorAll('[data-zt]').forEach((x) => x.onclick = () => { z = x.dataset.zt; document.querySelectorAll('[data-zt]').forEach((y) => { y.className = 'btn ' + (y === x ? '' : 'sec'); y.setAttribute('aria-pressed', y === x); }); });
      $('lqok').onclick = () => { const q = lire($('lqt').value); if (!z) return toast('Choisis la zone'); if (!q) return toast('Tape la quantité trouvée'); poster({ pid: p, zone: z, q }); };
    });
  }

  return {
    zones: zonesSs3,
    accueil, scan, cible, recompter, boutonCible, scanActif: () => ecran === 'tour' || ecran === 'tourscan' || ecran === 'ccscan' || (ecran === 'compter' && !!C),
    /** Comptage gardé sur le téléphone quand l'accueil ne se charge pas (pas de réseau). */
    horsLigne() { const l = local(stock.get('ss3_der')); return l && stock.get(P + 'ref') ? { nom: l.nom, reprendre() { if (!R) poserRef(JSON.parse(stock.get(P + 'ref'))); poser({ ...l, aRecompter: l.rec }, l.derniers); C.sale = true; } } : null; },
    async fermer() { if (C && !C.r) poserSaisie(); garder(); try { await sync(); } catch { } C = null; ecran = ''; fermerFeuille(); },
    oublier() { ecran = ''; }
  };
};
