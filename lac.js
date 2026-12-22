/* EJEM Stock – écrans du magasin Lac : zones, comptage en unités (scan ou recherche), recomptage, articles introuvables.
 * Reçoit les outils de app.js (caméra, appels, sons) ; ne montre jamais le stock Odoo ni un écart à l'équipe. */
window.Lac = (o) => {
  const { A, L, api, attendre, esc, nf, stock, vignette, confirmer, activerSon, activite, bipOk, bipAlerte, fete, demarrerCamera, arreterCamera } = o;
  const $ = (id) => document.getElementById(id);
  const PAS = [1, 10, 25, 50, 100];
  let D = null;            // accueil
  let R = null;            // articles : { p: {pid: [ref, nom, unité]}, code(fn), mots: [[pid, texte]] }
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
    const codes = {}; Object.keys(r.codes).forEach((k) => { codes[k] = { p: r.codes[k][0], u: r.codes[k][1] }; });
    R = { p: r.produits, code: L.indexCodes(codes), mots: Object.keys(r.produits).map((k) => [Number(k), mots(r.produits[k][0] + ' ' + r.produits[k][1]).join(' ')]) };
  }
  async function chargerRef(force) {
    const garde = JSON.parse(stock.get('lac_ref') || 'null');
    if (!R && garde) poserRef(garde);
    if (R && !force && Date.now() - Number(stock.get('lac_ref_le') || 0) < 30 * 60000) return;
    const lu = api('lac_ref').then((r) => { const x = { produits: r.produits, codes: r.codes }; poserRef(x); stock.set('lac_ref', JSON.stringify(x)); stock.set('lac_ref_le', String(Date.now())); });
    if (R) lu.catch(() => { }); else await lu;       // déjà une liste : mise à jour en arrière-plan
  }
  function chercher(t, max) {
    const m = mots(t); if (!m.length) return [];
    const r = R.mots.filter((x) => m.every((w) => x[1].includes(w))).map((x) => x[0]);
    const vu = new Set(C ? C.derniers : []);
    return r.sort((a, b) => (vu.has(b) - vu.has(a)) || ref(a).localeCompare(ref(b))).slice(0, max || 40);
  }

  /* ---------- Enregistrement : sur le téléphone tout de suite, sur le serveur toutes les 15 s ---------- */
  function garder() {
    if (!C) return;
    stock.set('lac_c', JSON.stringify({ id: C.id, zone: C.zone, nom: C.nom, mode: C.mode, statut: C.statut, comptes: C.comptes, rec: C.rec, recomptes: C.recomptes, derniers: C.derniers, signaux: C.signaux, cur: C.cur, sale: C.sale }));
  }
  function change() { C.sale = true; C.v++; garder(); voyant(); }
  function sync(force) {
    if (!C || (!C.sale && !force)) return Promise.resolve();
    if (envoi) return envoi;
    const c = C, v = c.v, sig = c.signaux.slice();
    const q = { id: c.id, signaux: sig }; if (c.statut === 'a_recompter') q.recomptes = c.recomptes; else q.comptes = c.comptes;
    envoi = api('lac_sauver', q).then(() => {
      c.hl = false; c.signaux = c.signaux.filter((s) => !sig.includes(s)); if (c.v === v) c.sale = false;
      if (C === c) garder();
    }).catch((e) => { if (!perdu(e)) c.hl = true; }).finally(() => { envoi = null; voyant(); });
    return envoi;
  }
  setInterval(() => sync(), 15000);
  window.addEventListener('online', () => sync());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { garder(); sync(); } });
  /** Zone reprise par quelqu'un d'autre : ce téléphone arrête ce comptage. */
  function perdu(e) {
    const m = /^REPRISE:(.*)/.exec(e.message || ''); if (!m) return false;
    C = null; stock.set('lac_c', null); fermerFeuille();
    if (ecran !== 'accueil') info('Zone reprise', m[1] + ' Ce qui était enregistré est gardé.', () => zones(true));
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
  const art = (pid, plus) => `<div class="lart"><span class="lv" data-ph="${pid}">${vignette(pid, () => photos(pid))}</span><div><b>${esc(ref(pid))}</b><small>${esc(nomA(pid))}</small>${plus || ''}</div></div>`;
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
  const texteErreur = (e) => /fetch|network|load failed/i.test(e.message || '') ? 'Pas de réseau. Ton comptage est gardé sur ce téléphone : réessaie dans un moment.' : e.message;
  const essai = () => (C ? C.mode === 'essai' : D && D.essai) ? '<div class="alert warn">MODE ESSAI : rien ne sera envoyé dans Odoo.</div>' : '';

  /* ---------- Accueil et zones ---------- */
  function accueil(d) {
    D = d; C = null; fermerFeuille();
    const miennes = d.zones.filter((z) => z.moi);
    page('accueil', tete('Bonjour ' + d.magasinier.nom.split(' ')[0], 'Magasin Lac', 'Quitter') + `<div class="scr">${essai()}
      ${miennes.map((z) => `<div class="c"><b>${esc(z.nom)}</b><div class="mut">${z.etat === 'a_recompter' ? 'Articles à recompter' : nArt(z.n) + (z.n > 1 ? ' comptés' : ' compté')}</div><button class="btn" data-z="${esc(z.k)}" style="margin-top:10px">Reprendre cette zone</button></div>`).join('')}
      <button class="btn grand choix sec" id="linv"><span>📋</span>Inventaire<small>${miennes.length ? 'Compter une autre zone' : 'Compter une zone'}</small></button>
      <button class="btn grand choix sec" id="lver"><span>🔍</span>Vérificateur de code-barres<small>Voir quel article correspond à un code</small></button></div>`,
    () => confirmer('Se déconnecter ?', 'Tu devras retoucher ton visage et retaper ton numéro.', 'Me déconnecter', 'Annuler', (oui) => { if (oui) o.quitter(); }));
    A.querySelectorAll('[data-z]').forEach((b) => b.onclick = () => ouvrir(b.dataset.z));
    $('linv').onclick = () => zones();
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
    const l = JSON.parse(stock.get('lac_c') || 'null'), mien = l && l.id === c.id && l.sale && l.statut === c.statut;
    C = { id: c.id, zone: c.zone, nom: c.nom, mode: c.mode, statut: c.statut, comptes: {}, rec: c.aRecompter || c.rec || [], recomptes: mien ? l.recomptes : c.recomptes || {}, derniers: derniers || [],
      signaux: mien ? l.signaux : c.signaux || [], cur: null, der: '', hist: [], sale: !!mien, v: 0, hl: false, r: null };
    const src = mien ? l.comptes : c.comptes; Object.keys(src).forEach((p) => { C.comptes[p] = src[p].n ? { q: src[p].q, n: src[p].n } : { q: src[p].q }; });
    const ks = Object.keys(C.comptes); C.cur = mien && l.cur && C.comptes[l.cur] ? l.cur : ks.length ? Number(ks[ks.length - 1]) : null;
    garder();
    if (C.statut === 'a_recompter') aRecompter(); else compter();
  }

  /* ---------- Comptage ---------- */
  const table = () => C.r ? C.r.t : C.comptes;            // C.r = article en cours de recomptage
  const nCpt = () => Object.keys(C.comptes).filter((p) => C.comptes[p].q > 0).length;
  function memo() { C.hist.push(JSON.stringify([C.cur, table(), C.der])); if (C.hist.length > 40) C.hist.shift(); }
  function mettre(pid, q, der) {
    memo(); const t = table(); t[pid] = { ...(t[pid] || {}), q: arr(Math.max(0, Math.min(9999999, q))) };
    C.cur = pid; C.der = der; if (!C.r) change(); carte();
  }
  function compter() {
    const rec = C.r;
    page('compter', tete(rec ? 'Deuxième comptage' : C.nom, rec ? esc(C.nom) : '<span id="lvoy"></span>') + `<div class="scr comptage">
      <div class="cam bas"><video id="video" playsinline muted></video><div class="viseur"></div><button id="torche" class="torche" hidden aria-label="Lampe">🔦</button></div>
      <div id="msg"></div>${rec ? '' : '<button class="in lrech" id="lcher">🔍 Ou cherche un article</button>'}<div id="der"></div></div>
      <div class="lpied">${rec ? '<button class="btn" id="lval">Valider ce comptage</button>' : '<button class="btn sec" id="llis"></button><button class="btn sec" id="lfin">Terminer la zone</button>'}</div>`,
    () => {
      if (rec) return confirmer('Quitter ce comptage ?', 'Cet article restera à recompter.', 'Quitter', 'Rester', (oui) => { if (oui) { C.r = null; aRecompter(); } });
      quitterZone();
    });
    if (rec) $('lval').onclick = validerRec;
    else { $('lcher').onclick = recherche; $('llis').onclick = liste; $('lfin').onclick = verifier; }
    filtre = L.filtreLecture({ absentMs: 1800, rapideMs: 0 });
    demarrerCamera($('video'), scan);
    carte(); voyant();
  }
  async function quitterZone() {
    const c = C; garder();
    if (!Object.keys(c.comptes).length) { try { await attendre('Un instant…', () => api('lac_sauver', { id: c.id, abandon: true })); } catch { } stock.set('lac_c', null); }
    else await attendre('Enregistrement…', () => sync(true));
    zones(true);
  }
  /** Un code lu : son contenu s'ajoute. Le même code compte à nouveau quand il a quitté l'image. */
  function scan(code, douchette) {
    if (!C || ecran !== 'compter' || document.querySelector('.modal')) return;
    if (!douchette) { if (!filtre || filtre.lire(code, Date.now()) === 'present') return; }
    activite(); poserSaisie();
    const x = R.code(code);
    if (C.r) {
      if (!x || x.p !== C.r.pid) { bipAlerte(); return dire('bad', 'Ce n\'est pas cet article', x ? ref(x.p) : code); }
    } else if (!x) { bipAlerte(); return inconnu(code); }
    bipOk(); dire('');
    mettre(x.p, ((table()[x.p] || {}).q || 0) + x.u, 'Scanné : +' + nf(x.u, 3));
  }
  function dire(type, titre, texte) { const m = $('msg'); if (m) m.innerHTML = type ? `<div class="alert ${type}"><b>${esc(titre)}</b><br>${esc(texte)}</div>` : ''; }
  function inconnu(code) {
    const f = feuille(`<b>Code inconnu</b><p>Le code <b>${esc(code)}</b> n'existe pas dans Odoo. Cherche l'article pour le compter quand même : le code sera signalé.</p><label for="lq2">Quel est cet article ?</label><input class="in" id="lq2" autocomplete="off" placeholder="Exemple : jarre 350"><div id="lres2"></div>`);
    brancherRecherche(f, 'lq2', 'lres2', (pid) => {
      f.remove(); C.signaux.push({ code, pid, ref: ref(pid) }); change(); toast('Code signalé au bureau');
      if (C.comptes[pid]) { C.cur = pid; C.der = ''; carte(); } else mettre(pid, 0, 'Mets la quantité');
    });
  }
  /** Chiffre tapé dans la case : il remplace la quantité. */
  function poserSaisie() {
    const i = $('lqte'); if (!i || i.dataset.touche !== '1') return true;
    i.dataset.touche = ''; const n = lire(i.value), pid = Number(i.dataset.pid);
    if (n === null || n > 9999999) { i.value = nf((table()[pid] || {}).q || 0, 3); toast('Tape un nombre, par exemple 140'); return false; }
    if (n !== (table()[pid] || {}).q) mettre(pid, n, 'Chiffre tapé : ' + nf(n, 3)); else carte();
    return true;
  }
  function carte() {
    const z = $('der'); if (!z || !C) return;
    if ($('llis')) { const n = Object.keys(C.comptes).length; $('llis').textContent = 'Voir la liste (' + n + ')'; $('lfin').disabled = !nCpt(); $('llis').disabled = !n; }
    const pid = C.cur, x = pid && table()[pid];
    if (!x) { z.innerHTML = `<div class="c mut centre">Scanne un code ou cherche un article pour commencer.</div>${C.hist.length ? '<button class="btn sec" id="lann">↶ Annuler</button>' : ''}`; if ($('lann')) $('lann').onclick = annuler; return; }
    const u = un(pid);
    z.innerHTML = `<div class="c lcarte">${art(pid)}
      <label for="lqte">${u ? 'Quantité comptée (' + esc(u) + ')' : 'Unités comptées'}</label>
      <input class="lqte" id="lqte" data-pid="${pid}" inputmode="decimal" autocomplete="off" value="${nf(x.q, 3)}">
      <div class="row"><span class="mut">${esc(C.der)}</span>${C.hist.length ? '<button class="btn sec petit" id="lann">↶ Annuler</button>' : ''}</div>
      <div class="lpm">${PAS.map((n) => `<button class="p" data-pm="${n}">+${n}</button>`).join('')}${PAS.map((n) => `<button data-pm="-${n}">−${n}</button>`).join('')}</div>
      ${C.r ? '' : `<div class="g2"><button class="btn sec" id="lnote">${x.n ? 'Changer la note' : 'Ajouter une note'}</button><button class="btn sec rougebord" id="lote">Enlever</button></div>${x.n ? `<div class="mut">Note : ${esc(x.n)}</div>` : ''}`}</div>`;
    const i = $('lqte');
    i.onfocus = () => i.select(); i.oninput = () => { i.dataset.touche = '1'; };
    i.onkeydown = (e) => { if (e.key === 'Enter') i.blur(); };
    i.onblur = (e) => { if (!(e.relatedTarget && e.relatedTarget.tagName === 'BUTTON')) poserSaisie(); };
    A.querySelectorAll('[data-pm]').forEach((b) => b.onclick = () => { activite(); if (!poserSaisie()) return; const n = Number(b.dataset.pm), q = table()[pid].q; if (n < 0 && !q) return; mettre(pid, q + n, n > 0 ? 'Ajouté : +' + n : 'Enlevé : −' + Math.min(-n, q)); });
    if ($('lann')) $('lann').onclick = annuler;
    if ($('lnote')) $('lnote').onclick = () => { if (poserSaisie()) note(pid); };
    if ($('lote')) $('lote').onclick = () => oter(pid);
  }
  function annuler() {
    const h = C.hist.pop(); if (!h) return;
    const [cur, t, der] = JSON.parse(h); if (C.r) C.r.t = t; else C.comptes = t;
    C.cur = cur; C.der = 'Dernier geste annulé'; void der; if (filtre) filtre.oublier(); if (!C.r) change(); carte();
  }
  function oter(pid) {
    memo(); delete C.comptes[pid]; C.der = '';
    if (Number(C.cur) === Number(pid)) { const k = Object.keys(C.comptes); C.cur = k.length ? Number(k[k.length - 1]) : null; }
    change(); toast(ref(pid) + ' enlevé'); carte();
  }
  function note(pid) {
    const f = feuille(`<b>Note sur l'article</b><label for="lnt">Par exemple : 2 abîmés. Le bureau la verra.</label><textarea class="in" id="lnt" rows="3" maxlength="140">${esc(C.comptes[pid].n || '')}</textarea><button class="btn" id="lnok">Enregistrer la note</button>`);
    $('lnok').onclick = () => { const t = $('lnt').value.trim(); if (t) C.comptes[pid].n = t; else delete C.comptes[pid].n; f.remove(); change(); carte(); };
  }

  /* ---------- Recherche et liste ---------- */
  function brancherRecherche(racine, idIn, idRes, choix) {
    const i = $(idIn), d = $(idRes);
    const voir = () => {
      const l = chercher(i.value);
      d.innerHTML = !mots(i.value).length ? '' : l.length ? l.map((p) => `<button class="lres" data-p="${p}">${art(p, C.comptes[p] ? `<span class="pill ok">${nf(C.comptes[p].q, 3)} déjà comptées</span>` : '')}</button>`).join('') + (l.length === 40 ? '<p class="mut">Tape un mot de plus pour réduire la liste.</p>' : '') : '<p class="mut">Aucun article trouvé. Essaie un autre mot.</p>';
      d.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => choix(Number(b.dataset.p)));
    };
    i.oninput = voir; i.focus(); voir();
  }
  function recherche() {
    if (!poserSaisie()) return;
    page('recherche', tete('Chercher un article', esc(C.nom)) + '<div class="scr"><label for="lq">Référence ou nom</label><input class="in" id="lq" autocomplete="off" placeholder="Exemple : jarre 350"><div id="lres"></div></div>', compter);
    brancherRecherche(A, 'lq', 'lres', (pid) => { if (C.comptes[pid]) { C.cur = pid; C.der = ''; } else mettre(pid, 0, 'Mets la quantité'); compter(); });
  }
  function liste() {
    if (!poserSaisie()) return;
    page('liste', tete('Articles comptés', esc(C.nom) + ' · ' + nArt(Object.keys(C.comptes).length)) + '<div class="scr"><input class="in" id="lfil" aria-label="Chercher dans la liste" placeholder="Chercher dans la liste" autocomplete="off"><div id="lli" class="lpile"></div></div><div class="lpied"><button class="btn" id="lcont">Continuer à compter</button></div>', compter);
    $('lcont').onclick = compter;
    const voir = () => {
      const m = mots($('lfil').value), l = Object.keys(C.comptes).filter((p) => { const x = mots(ref(p) + ' ' + nomA(p)).join(' '); return m.every((w) => x.includes(w)); }).sort((a, b) => ref(a).localeCompare(ref(b)));
      $('lli').innerHTML = l.map((p) => `<div class="c lli">${art(p, C.comptes[p].n ? `<small>Note : ${esc(C.comptes[p].n)}</small>` : '')}<button class="btn sec" data-c="${p}"><strong>${nf(C.comptes[p].q, 3)}</strong>Changer</button><button class="btn sec rougebord" data-o="${p}" aria-label="Enlever ${esc(ref(p))}">🗑</button></div>`).join('') || '<p class="mut centre">Aucun article.</p>';
      $('lli').querySelectorAll('[data-c]').forEach((b) => b.onclick = () => { C.cur = Number(b.dataset.c); C.der = ''; compter(); });
      $('lli').querySelectorAll('[data-o]').forEach((b) => b.onclick = () => confirmer('Enlever cet article ?', ref(b.dataset.o) + ' : ' + nf(C.comptes[b.dataset.o].q, 3) + ' comptées.', 'Enlever', 'Garder', (oui) => { if (oui) { oter(b.dataset.o); if (Object.keys(C.comptes).length) voir(); else compter(); } }));
    };
    $('lfil').oninput = voir; voir();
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
    $('lcont').onclick = compter; $('lok').onclick = finir;
    A.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => { const p = Number(b.dataset.p); if (C.comptes[p]) { C.cur = p; C.der = 'Mets la quantité'; } else mettre(p, 0, 'Mets la quantité'); compter(); });
  }
  async function finir() {
    activite(); if (envoi) await envoi; if (!C) return;
    let r; try { r = await attendre('Vérification…', () => api('lac_finir', { id: C.id, comptes: C.comptes, signaux: C.signaux })); }
    catch (e) { if (!perdu(e)) info('Pas encore terminé', texteErreur(e)); return; }
    if (r.fini) return termine(r);
    stock.set('lac_c', null); poser(r.comptage, C.derniers);
  }
  function aRecompter() {
    const n = C.rec.filter((p) => !C.recomptes[p]).length, l = C.rec.length;
    page('recompter', tete(C.nom, 'À recompter') + `<div class="scr"><div class="alert info">Recompte ${l > 1 ? 'ces ' + l + ' articles' : 'cet article'} une deuxième fois. Ensuite, la zone est terminée.</div>
      ${C.rec.map((p) => { const f = C.recomptes[p]; return `<div class="c lli">${art(p, f ? `<span class="pill ok">✓ Recompté : ${nf(f.q, 3)}</span>` : '')}<button class="btn ${f ? 'sec' : ''}" data-p="${p}">${f ? 'Refaire' : 'Recompter'}</button></div>`; }).join('')}</div>
      <div class="lpied"><button class="btn" id="lenv" ${n ? 'disabled' : ''}>${n ? 'Encore ' + nArt(n) + ' à recompter' : 'Terminer la zone'}</button></div>`,
    async () => { garder(); await attendre('Enregistrement…', () => sync()); zones(true); });
    A.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => { const p = Number(b.dataset.p); activerSon(); C.r = { pid: p, t: { [p]: { q: 0 } } }; C.cur = p; C.hist = []; C.der = 'Repars de zéro'; compter(); });
    $('lenv').onclick = envoyer;
  }
  function validerRec() {
    if (!poserSaisie()) return;
    const { pid, t } = C.r, q = t[pid].q;
    const ok = () => { C.recomptes[pid] = { q }; C.r = null; C.hist = []; change(); sync(); aRecompter(); };
    if (q > 0) return ok();
    confirmer('Aucun dans cette zone ?', ref(pid) + ' : tu confirmes qu\'il n\'y en a pas ici.', 'Oui, 0', 'Continuer', (oui) => { if (oui) ok(); });
  }
  async function envoyer() {
    activite(); if (envoi) await envoi; if (!C) return;
    let r; try { r = await attendre('Envoi de la zone…', () => api('lac_envoyer', { id: C.id, recomptes: C.recomptes })); }
    catch (e) { if (!perdu(e)) info('Pas encore envoyé', texteErreur(e)); return; }
    termine(r);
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
    accueil, scan, scanActif: () => ecran === 'compter' && !!C,
    /** Comptage gardé sur le téléphone quand l'accueil ne se charge pas (pas de réseau). */
    horsLigne() { const l = JSON.parse(stock.get('lac_c') || 'null'); return l && stock.get('lac_ref') ? { nom: l.nom, reprendre() { if (!R) poserRef(JSON.parse(stock.get('lac_ref'))); poser({ ...l, aRecompter: l.rec }, l.derniers); C.sale = true; } } : null; },
    async fermer() { if (C && !C.r) poserSaisie(); garder(); try { await sync(); } catch { } C = null; ecran = ''; fermerFeuille(); },
    oublier() { ecran = ''; }
  };
};
