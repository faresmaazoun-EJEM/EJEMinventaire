/* EJEM Inventaire – appli magasinier : connexion, inventaire par zone (palettes SS1/SS2/SS2 BIS, SS3 zone par zone dans lac.js), récap, 2e comptage, pointage des BL, réception, HACCP dépôt. */
(() => {
  const L = window.Logique;
  const A = document.getElementById('app');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = (x, d = 0) => x == null || x === '' ? '–' : Number(x).toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: d });
  const heure = (d) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const stock = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => {
      if (v == null) { try { localStorage.removeItem(k); } catch { } return; }
      try { localStorage.setItem(k, v); } catch {
        // Téléphone plein : les listes d'articles se rechargent toutes seules, le comptage non. Elles laissent la place.
        try { ['lac_ref', 'lac_ref_le', 'ss3_ref', 'ss3_ref_le'].filter((x) => x !== k).forEach((x) => localStorage.removeItem(x)); localStorage.setItem(k, v); } catch { if (!/_ref(_le)?$/.test(k)) plein(); }
      }
    }
  };
  let pleinDit = false;
  function plein() { if (pleinDit) return; pleinDit = true; alert('La mémoire de ce téléphone est pleine : le travail en cours n\'y est plus gardé. Ne ferme pas l\'application avant d\'avoir terminé, puis supprime des photos ou des vidéos du téléphone.'); }
  const LONG_PIN = 8;

  let jeton = stock.get('jeton'), mail = stock.get('mail') || 'depot.ejem@gmail.com', pin = '', err = '';
  let accueilData = null;
  // Comptage en cours
  let S = null;        // { inv, cle, codes(fn), autres(fn), cartons, produits, attendus:Set, ailleurs, zonesArticles, comptes, comptes2, phase, liste2, histo, temps, sauveA, sale, zones }
  let B = null;        // pointage BL en cours : { bl, lignes, codes(fn), pointes, histo, debut, manuel, dernier, message }
  const motU = (u) => u === 'unite' ? 'articles' : u === 'carton' ? 'cartons' : 'palettes';
  const U = (n) => S && S.inv.unite === 'carton' ? (n > 1 ? 'cartons' : 'carton') : (n > 1 ? 'palettes' : 'palette');
  const UC = (n) => S && S.inv.unite === 'carton' ? (n > 1 ? 'cartons' : 'carton') : (n > 1 ? 'pal.' : 'pal.');
  let V = null;        // vérificateur ouvert : { dernier, quand, occupe }
  let cam = null;      // { stream, video, timer, detecteur, zxing, torche }
  let filtre = L.filtreLecture();

  /* ---------- Serveur ---------- */
  // Envois qui créent quelque chose (même liste que ENVOIS dans relais/Fiabilite.gs) : ils portent un numéro. Renvoyé avec le même numéro, un envoi
  // n'est fait qu'une fois. Lectures : redemandées une fois. Le reste (enregistrements réguliers, photos) a déjà son propre nouvel essai.
  const ENVOIS = ['terminer', 'bl_terminer', 'rec_terminer', 'aq_envoyer', 'finir_zone', 'ss3_finir', 'ss3_envoyer', 'lac_finir', 'lac_envoyer', 'lac_tour_compter', 'lac_introuvable',
    'haccp_signaler', 'haccp_corriger', 'haccp_economie', 'haccp_malus', 'haccp_passage', 'haccp_contrat'];
  const LECTURES = ['accueil', 'visages', 'recap', 'ss3_ref', 'ss3_etat', 'lac_ref', 'lac_tour', 'lac_introuvables', 'bl_chercher', 'bl_ouvrir', 'rec_debut', 'rec_produits', 'rec_codes', 'rec_odoo', 'rec_chercher',
    'aq_receptions', 'verifier', 'haccp_accueil', 'haccp_historique', 'historique_stock', 'notifs'];
  const DELAI = window.DELAI_API || { envoi: 180000, autre: 75000, reprise: 1500, attente: 5000 };   // ms ; les envois font un PDF, un mail et Odoo
  const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const numeros = new Map();   // envoi sans réponse : son numéro, pour le même envoi refait à la main
  function panne(texte, type) { const e = new Error(texte); e.type = type; e.reseau = type === 'reseau'; return e; }
  /** Un seul aller au serveur, avec un temps maximum. Erreurs : reseau (pas passé), delai (pas de réponse à temps), serveur (réponse illisible de Google). */
  async function aller(corps, ms) {
    const a = new AbortController(), t = setTimeout(() => a.abort(), ms);
    try {
      let r; try { r = await fetch(window.RELAY_URL, { method: 'POST', body: JSON.stringify(corps), signal: a.signal }); } catch (e) { if (a.signal.aborted) throw e; throw panne('Pas de réseau : réessaie dans un moment', 'reseau'); }
      let x; try { x = await r.text(); } catch (e) { if (a.signal.aborted) throw e; throw panne('Pas de réseau : réessaie dans un moment', 'reseau'); }
      try { return JSON.parse(x); } catch { throw panne('Le serveur n\'a pas répondu correctement : réessaie dans un moment', 'serveur'); }
    } catch (e) { throw e.type ? e : panne('Le serveur met trop de temps à répondre : réessaie dans un moment', 'delai'); }
    finally { clearTimeout(t); }
  }
  async function api(action, q = {}) {
    if (!window.RELAY_URL) throw new Error('Serveur non configuré : prévenir l\'administrateur');
    const envoi = ENVOIS.includes(action), debut = Date.now(), fin = debut + (envoi ? DELAI.envoi : DELAI.autre), corps = { action, jeton, ...q };
    const empreinte = envoi ? action + JSON.stringify(q) : '', refait = numeros.has(empreinte);
    if (envoi) corps.envoi_id = numeros.get(empreinte) || (Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));
    const incidents = jeton && action !== 'visages' ? JSON.parse(stock.get('incidents') || '[]') : []; if (incidents.length) corps.incidents = incidents;
    let j;
    for (let n = 0; ; n++) {
      let e = null;
      try { j = await aller(corps, Math.max(1000, fin - Date.now())); } catch (x) { e = x; }
      if (!e && !(envoi && !j.ok && /^Envoi déjà en cours/.test(j.erreur))) break;
      // Réponse perdue : on redemande une fois. Un envoi encore en travail sur le serveur : on attend sa réponse au lieu de tout refaire.
      const attendre = e ? (!n && (envoi || LECTURES.includes(action)) && e.type !== 'delai' && navigator.onLine !== false ? DELAI.reprise : 0) : n || refait ? DELAI.attente : 0;
      if (attendre && Date.now() + attendre < fin) { await pause(attendre); continue; }
      if (!e) break;
      if (envoi) { numeros.set(empreinte, corps.envoi_id); if (numeros.size > 5) numeros.delete(numeros.keys().next().value); }
      if (e.type !== 'reseau') stock.set('incidents', JSON.stringify([...JSON.parse(stock.get('incidents') || '[]'), { a: action, s: Math.round((Date.now() - debut) / 1000), t: e.type === 'delai' ? 'délai dépassé' : 'réponse illisible' }].slice(-5)));
      throw e;
    }
    if (incidents.length && j.erreur !== 'SESSION') stock.set('incidents', null);
    if (envoi && !/^Envoi déjà en cours/.test(j.erreur || '')) numeros.delete(empreinte);
    if (!j.ok) {
      if (j.erreur === 'SESSION') { jeton = null; stock.set('jeton', null); arreterCamera(); S = null; B = null; V = null; LAC.oublier(); SS3.oublier(); document.querySelector('.wait')?.remove(); login(); throw new Error('Session expirée : reconnecte-toi'); }
      throw new Error(j.erreur);
    }
    return j;
  }
  async function attendre(texte, f) {
    const w = document.createElement('div'); w.className = 'wait'; w.textContent = texte; document.body.append(w);
    try { return await f(); } finally { w.remove(); }
  }

  /* ---------- Sons et vibration ---------- */
  let audio = null;
  function ton(freq, debut, duree, vol = 0.25) {
    if (!audio) return;
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'square'; o.frequency.value = freq; g.gain.value = vol;
    o.connect(g); g.connect(audio.destination);
    o.start(audio.currentTime + debut); o.stop(audio.currentTime + debut + duree);
  }
  function activerSon() {
    try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended') audio.resume(); } catch { }
  }
  // Flash plein écran : se voit même si le son est coupé (iPhone en mode silencieux) ou dans le bruit du dépôt.
  function flash(couleur) {
    const f = document.createElement('div'); f.className = 'flash ' + couleur; document.body.append(f);
    setTimeout(() => f.remove(), 550);
  }
  const bipOk = () => { ton(1760, 0, 0.12, 0.6); ton(2350, 0.14, 0.16, 0.6); flash('vert'); navigator.vibrate?.(60); };
  /** Tâche terminée : petite mélodie joyeuse + message plein écran (2,5 s). */
  function fete(titre, sous) {
    activerSon();
    if (audio) [[523, 0], [659, 0.12], [784, 0.24], [1047, 0.36], [784, 0.52], [1047, 0.64]].forEach(([f, t]) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0.5, audio.currentTime + t); g.gain.exponentialRampToValueAtTime(0.01, audio.currentTime + t + 0.3);
      o.connect(g); g.connect(audio.destination); o.start(audio.currentTime + t); o.stop(audio.currentTime + t + 0.32);
    });
    navigator.vibrate?.([80, 60, 80, 60, 160]);
    const f = document.createElement('div'); f.className = 'fete';
    f.innerHTML = `<div class="confettis">${'🎉✨🎊⭐'.repeat(6).match(/./gu).map((c, i) => `<span style="left:${(i * 37) % 100}%;animation-delay:${(i % 8) * 0.12}s">${c}</span>`).join('')}</div>
      <div class="fete-boite"><div class="fete-emoji">🎉</div><b>${esc(titre)}</b>${sous ? `<div>${esc(sous)}</div>` : ''}</div>`;
    f.onclick = () => f.remove(); document.body.append(f);
    setTimeout(() => f.remove(), 2600);
  }
  const bipAlerte = () => { ton(220, 0, 0.32, 0.7); ton(180, 0.36, 0.42, 0.7); flash('rouge'); navigator.vibrate?.([300, 120, 300]); };

  /* ---------- Déconnexion après 8 h sans activité ---------- */
  const INACTIF_MS = 8 * 3600000;
  let derniereAct = Number(stock.get('act') || Date.now());
  function activite() { derniereAct = Date.now(); stock.set('act', String(derniereAct)); }
  ['pointerdown', 'keydown'].forEach((t) => document.addEventListener(t, activite, true));
  async function deconnexionAuto() {
    garderLocal(); garderBL(); try { await sauverServeur(true); } catch { }
    if (accueilData && accueilData.site === 'lac') await LAC.fermer(); else await SS3.fermer();
    arreterCamera(); S = null; B = null; V = null; jeton = null; stock.set('jeton', null); accueilData = null; pin = ''; qui = null;
    err = 'Déconnecté après 8 heures sans activité. Ton comptage est sauvegardé : reconnecte-toi pour le reprendre.';
    document.querySelectorAll('.modal').forEach((m) => m.remove());
    login();
  }
  setInterval(() => { if (jeton && Date.now() - derniereAct > INACTIF_MS) deconnexionAuto(); }, 30000);
  if (jeton && Date.now() - derniereAct > INACTIF_MS) { jeton = null; stock.set('jeton', null); }

  /* ---------- Miniatures des produits (chargées au premier scan, gardées en mémoire) ---------- */
  // Une seule demande au serveur pour toutes les miniatures d’un écran (avant : une demande par article, 51 à la fois sur une longue liste).
  // Les miniatures restent sur le téléphone (cache « photos ») : la fois suivante, aucune demande.
  const photos = {}, photosEnCours = {}, PHOTOS_LOT = 60;
  let photosTimer = null;
  const cachePhotos = () => (window.caches ? caches.open('photos').catch(() => null) : Promise.resolve(null));
  async function chargerPhotos() {
    photosTimer = null;
    const pids = Object.keys(photosEnCours).filter((k) => !photosEnCours[k].parti);
    if (!pids.length) return;
    pids.forEach((k) => { photosEnCours[k].parti = true; });
    const fini = (liste) => { const s = new Set(); liste.forEach((k) => { (photosEnCours[k] ? photosEnCours[k].suites : []).forEach((f) => s.add(f)); delete photosEnCours[k]; }); s.forEach((f) => { try { f(); } catch (e) { /* écran fermé */ } }); };
    const c = await cachePhotos(), manque = [];
    for (const k of pids) {
      const r = c && await c.match('/photo/' + k).catch(() => null);
      if (r) photos[k] = await r.text(); else manque.push(k);
    }
    fini(pids.filter((k) => k in photos));
    for (let i = 0; i < manque.length; i += PHOTOS_LOT) {
      const lot = manque.slice(i, i + PHOTOS_LOT);
      try {
        const r = await api('photos', { pids: lot.map(Number) });
        lot.forEach((k) => { photos[k] = r.imgs[k] ? 'data:image/png;base64,' + r.imgs[k] : ''; if (c && photos[k]) c.put('/photo/' + k, new Response(photos[k])).catch(() => {}); });
      } catch (e) { lot.forEach((k) => { photos[k] = ''; }); }
      fini(lot);
    }
  }
  function photo(pid, suite) {
    if (pid in photos) return photos[pid];
    const x = photosEnCours[pid] || (photosEnCours[pid] = { suites: [] });
    if (suite && x.suites.indexOf(suite) < 0) x.suites.push(suite);
    if (!photosTimer) photosTimer = setTimeout(chargerPhotos, 60);
    return null;
  }
  const vignette = (pid, suite) => { const p = photo(pid, suite); return p ? `<img class="vign" src="${p}" alt="">` : (p === '' ? '' : '<span class="vign vide"></span>'); };

  /* ---------- Connexion : on touche son visage, puis on tape son numéro. L'e-mail ne sert qu'à activer un téléphone. ---------- */
  let gens = null, qui = null, parMail = false;
  /** Lien d'activation du téléphone (page admin) : …/#tel=<clé>. */
  function lireActivation(texte) {
    const m = /#tel=([0-9a-f]{32})/.exec(texte || ''); if (!m) return false;
    // Même lien rouvert : les visages déjà gardés dans le téléphone restent (pas de nouveau chargement).
    if (stock.get('tel') !== m[1]) { stock.set('tel', m[1]); stock.set('visages', null); gens = null; }
    parMail = false;
    return true;
  }
  const image64 = (b) => 'data:image/' + (b.startsWith('/9j') ? 'jpeg' : b.startsWith('UklG') ? 'webp' : b.startsWith('PHN2') || b.startsWith('PD94') ? 'svg+xml' : 'png') + ';base64,' + b;
  const pave = (actif) => `<div class="dots" role="img" aria-label="${pin.length} chiffres sur ${LONG_PIN}">${Array.from({ length: LONG_PIN }, (_, i) => `<span class="${i < pin.length ? 'f' : ''}"></span>`).join('')}</div>
      <div class="err">${esc(err)}</div>
      <div class="pad">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'].map((k) => `<button data-k="${k}" class="${k === 'OK' ? 'go' : ''}" aria-label="${k === '⌫' ? 'Effacer' : k === 'OK' ? 'Entrer' : k}" ${actif ? '' : 'disabled'}>${k}</button>`).join('')}</div>`;
  const brancherPave = () => A.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => touche(b.dataset.k));
  function login() {
    stock.set('accueil', null); if (nouvelle) setTimeout(versionPrete, 1500);
    if (!stock.get('tel') || parMail) return loginMail();
    if (!gens) gens = JSON.parse(stock.get('visages') || 'null');
    loginVisages(); majVisages();
  }
  let visagesLe = 0;
  async function majVisages() {
    if (gens && Date.now() - visagesLe < 600000) return;
    visagesLe = Date.now();
    try {
      const recus = (await api('visages', { tel: stock.get('tel') })).gens, change = JSON.stringify(recus) !== JSON.stringify(gens);
      gens = recus; stock.set('visages', JSON.stringify(gens));
      if (change && !jeton && !parMail) loginVisages();
    } catch (e) {
      visagesLe = 0;
      if (e.message === 'TELEPHONE') { stock.set('tel', null); stock.set('visages', null); gens = null; err = 'Ce téléphone n\'est plus activé : demande le nouveau lien.'; if (!jeton) loginMail(); }
      else if (!gens && !jeton) { err = 'Pas de réseau : réessaie.'; loginVisages(); }
    }
  }
  /** Deux temps : les visages rangés par lieu (ceux qui ont les deux accès en bas, au milieu), puis le code de la personne touchée. Le code décide de l'interface (dépôt ou Lac). */
  function loginVisages() {
    const l = gens || [], g = l.find((x) => x.id === qui), tete = (x) => x.photo ? `<img src="${image64(x.photo)}" alt="">` : `<span class="ini">${esc(x.nom.charAt(0))}</span>`;
    if (!g) { qui = null; pin = ''; }
    const bouton = (x) => `<button data-v="${esc(x.id)}">${tete(x)}${esc(x.nom)}</button>`, de = (s) => l.filter((x) => x.site === s).map(bouton).join('');
    const marque = '<div class="marque"><img src="logo-ejem.jpg" alt="EJEM"><b>EJEM Stock</b></div>';
    A.innerHTML = g
      ? `<div class="login visages">${marque}<div class="vis un"><div>${tete(g)}</div></div><b class="centre">${esc(g.nom)}, tape ton numéro de carte d’identité</b>${pave(true)}<button class="btn sec" id="ret">‹ Retour aux visages</button></div>`
      : `<div class="login visages">${marque}<b>Touche ton visage</b>
      <div class="lieux">${[['depot', 'Dépôt'], ['lac', 'Magasin Lac']].map(([s, t]) => de(s) ? `<section><h2>${t}</h2><div class="vis">${de(s)}</div></section>` : '').join('')}</div>${de('deux') ? `<div class="vis deux">${de('deux')}</div>` : ''}
      ${gens ? (l.length ? '' : '<p class="mut centre">Personne pour le moment.</p>') : `<p class="mut centre">${err ? '<button class="btn sec" id="re">Réessayer</button>' : 'Chargement des visages…'}</p>`}
      <div class="err">${esc(err)}</div><button class="lien discret" id="parmail">Mon visage n'est pas là</button></div>`;
    A.querySelectorAll('[data-v]').forEach((b) => b.onclick = () => { activerSon(); qui = b.dataset.v; pin = ''; err = ''; loginVisages(); scrollTo(0, 0); });
    const sur = (id, fn) => { const b = document.getElementById(id); if (b) b.onclick = fn; };
    sur('ret', () => { qui = null; pin = ''; err = ''; loginVisages(); });
    sur('re', () => { err = ''; loginVisages(); majVisages(); });
    sur('parmail', () => { parMail = true; qui = null; pin = ''; err = ''; loginMail(); });
    brancherPave();
  }
  function loginMail() {
    A.innerHTML = `<div class="login"><img src="logo-ejem.jpg" alt="EJEM"><b class="titre">EJEM Stock</b>
      <label class="mut" for="mail">E-mail</label>
      <input class="in" id="mail" type="email" autocomplete="username" value="${esc(mail)}">
      <span class="mut">Code PIN : ton numéro de CIN (8 chiffres)</span>
      ${pave(true)}
      ${stock.get('tel') ? '<button class="lien" id="parvis">Revenir aux visages</button>' : '<button class="lien" id="act">J\'ai reçu un lien pour ce téléphone</button>'}
      <span class="mut centre">Code oublié ou bloqué ? Demande à l'administrateur.</span></div>`;
    const m = document.getElementById('mail');
    m.oninput = () => { mail = m.value.trim().toLowerCase(); };
    if (document.getElementById('parvis')) document.getElementById('parvis').onclick = () => { parMail = false; pin = ''; err = ''; login(); };
    if (document.getElementById('act')) document.getElementById('act').onclick = () => {
      const f = document.createElement('div'); f.className = 'modal';
      f.innerHTML = '<div class="boite"><b>Activer ce téléphone</b><label for="lienTel">Colle ici le lien reçu du bureau</label><input class="in" id="lienTel" autocomplete="off"><div class="err" id="lienErr"></div><div class="g2"><button class="btn sec" data-r="0">Annuler</button><button class="btn" id="lienOk">Activer</button></div></div>';
      document.body.append(f); f.querySelector('[data-r="0"]').onclick = () => f.remove();
      f.querySelector('#lienOk').onclick = () => { if (lireActivation(f.querySelector('#lienTel').value)) { f.remove(); err = ''; login(); } else f.querySelector('#lienErr').textContent = 'Ce n\'est pas le bon lien'; };
    };
    brancherPave();
  }
  /** Retient l'accueil reçu, la clé du téléphone et l'équipe ; charge d'avance les visages pour la prochaine connexion. */
  function memoriser(d) { accueilData = d; garderAccueil(d); if (d.tel) { stock.set('tel', d.tel); stock.set('tel_site', d.site === 'lac' ? 'lac' : 'depot'); if (!stock.get('visages')) setTimeout(majVisages, 3000); } }
  let connexionEnCours = false;
  async function touche(k) {
    if (connexionEnCours) return;
    activerSon(); err = '';
    if (k === '⌫') pin = pin.slice(0, -1);
    else if (k !== 'OK' && pin.length < LONG_PIN) pin += k;
    if (k === 'OK' || (k !== '⌫' && pin.length === LONG_PIN)) {
      if (!qui && !mail) err = 'Entre d\'abord ton e-mail';
      else if (pin.length < 4) err = 'Code PIN trop court';
      else {
        connexionEnCours = true;
        try {
          const d = await attendre('Connexion…', () => qui ? api('connexion_visage', { tel: stock.get('tel'), id: qui, pin }) : api('connexion', { email: mail, pin }));
          jeton = d.jeton; stock.set('jeton', jeton); if (!qui) stock.set('mail', mail); pin = ''; qui = null; parMail = false; activite();
          memoriser(d); return accueil();
        } catch (e) { err = e.reseau ? 'Pas de réseau : réessaie.' : e.message; }
        finally { connexionEnCours = false; }
        pin = '';
      }
    }
    if (qui) loginVisages(); else login();
  }

  /* ---------- Choix de l'emplacement ---------- */
  function entete(titre, sous, bouton) {
    return `<div class="top"><img src="logo-ejem.jpg" alt="EJEM"><div><b>${esc(titre)}</b><small>${esc(sous || '')}</small></div>${bouton || ''}</div>`;
  }
  async function chargerAccueil(recharger) {
    // Accueil d'avant affiché, le nouveau arrive : une action attend le nouveau, jamais des chiffres périmés.
    if (!recharger && accueilData && accueilData === provisoire && enVol) await attendre('Chargement…', () => enVol);
    if (recharger || !accueilData || accueilData === provisoire) memoriser(await attendre('Chargement…', () => api('accueil')));
    return accueilData;
  }

  /* ---------- Accueil affiché tout de suite ---------- */
  // Le dernier accueil du dépôt est gardé dans le téléphone. À l'ouverture il s'affiche aussitôt, avec « Mise à jour… », puis le vrai le remplace.
  let provisoire = null, enVol = null;
  function garderAccueil(d) { stock.set('accueil', d.site === 'lac' || !d.emplacements ? null : JSON.stringify({ j: jeton, le: Date.now(), d })); }
  /** Le même employé, le même mois et moins de 3 jours : sinon rien. */
  function accueilGarde() {
    try {
      const x = JSON.parse(stock.get('accueil') || 'null'), m = (t) => new Date(t).toLocaleDateString('sv-SE').slice(0, 7);
      return x && jeton && x.j === jeton && Date.now() - x.le < 3 * 86400000 && m(x.le) === m(Date.now()) ? x.d : null;
    } catch { return null; }
  }
  const surAccueilProvisoire = () => !!provisoire && accueilData === provisoire && !!document.getElementById('cloche');
  async function accueilVite(d) {
    if (!d || !d.emplacements || d.site === 'lac') return accueil(true);
    const p = accueilData = provisoire = { ...d }, demande = enVol = api('accueil');
    demande.catch(() => { });
    await accueil();
    demande.then((r) => { if (accueilData === p) { memoriser(r); provisoire = null; remplacer(); } }, (e) => { if (jeton && surAccueilProvisoire()) { accueilData = null; provisoire = null; erreurEcran(e, () => accueil(true)); } })
      .finally(() => { if (enVol === demande) enVol = null; });
  }
  /** Le nouvel accueil prend la place de l'ancien, au même endroit de la page. Une question ouverte est laissée finir. */
  function remplacer() {
    if (!document.querySelector('.top small[data-maj]')) return;
    if (document.querySelector('.modal')) return setTimeout(remplacer, 400);
    const y = window.scrollY; accueil().then(() => window.scrollTo(0, y));
  }

  /* ---------- Nouvelle version : l'appli se recharge seule, jamais pendant un travail ---------- */
  let nouvelle = false;
  const rechargerPage = () => { nouvelle = false; location.reload(); };
  function versionPrete() {
    nouvelle = true;
    const libre = document.getElementById('cloche') || (document.querySelector('.login') && !pin && !connexionEnCours && !document.getElementById('mail'));
    if (libre && !enVol && !document.querySelector('.modal, .wait')) rechargerPage();
  }
  function erreurEcran(e, refaire) {
    if (!jeton) { err = e.message; return login(); }      // session expirée : l'écran de connexion, pas « Réessayer »
    A.innerHTML = entete('EJEM Stock', '') + `<div class="scr"><div class="alert bad">${esc(e.message)}</div><button class="btn" id="re">Réessayer</button><div id="hl"></div></div>`;
    document.getElementById('re').onclick = refaire;
    const h = (stock.get('tel_site') === 'lac' ? LAC : SS3).horsLigne();
    if (h) { document.getElementById('hl').innerHTML = `<button class="btn sec" id="rehl">Continuer ${esc(h.nom)} sans réseau</button>`; document.getElementById('rehl').onclick = h.reprendre; }
  }

  /** Jauge en demi-cercle : remplie selon le réalisé, verte si l'objectif est atteint, orange si proche, rouge sinon. */
  function jauge(v, cible, force, suffixe = '%') {
    const p = v === null || v === undefined ? 0 : Math.max(0, Math.min(100, v));
    const coul = force ? force : v === null || v === undefined ? '#bbb' : cible === null || cible === undefined ? 'var(--p)' : v >= cible ? '#1e8449' : v >= cible * 0.8 ? '#d68910' : '#c0392b';
    const arc = (a) => { const r = 40, x = 50 - r * Math.cos(a * Math.PI), y = 50 - r * Math.sin(a * Math.PI); return `${x.toFixed(1)} ${y.toFixed(1)}`; };
    const rep = cible === null || cible === undefined ? '' : `<line x1="${50 - 34 * Math.cos(cible / 100 * Math.PI)}" y1="${50 - 34 * Math.sin(cible / 100 * Math.PI)}" x2="${50 - 48 * Math.cos(cible / 100 * Math.PI)}" y2="${50 - 48 * Math.sin(cible / 100 * Math.PI)}" stroke="#222" stroke-width="2.5"/>`;
    return `<svg viewBox="0 0 100 56" class="jg"><path d="M ${arc(0)} A 40 40 0 0 1 ${arc(1)}" fill="none" stroke="#e6e1e5" stroke-width="10" stroke-linecap="round"/>
      ${p > 0 ? `<path d="M ${arc(0)} A 40 40 0 0 1 ${arc(p / 100)}" fill="none" stroke="${coul}" stroke-width="10" stroke-linecap="round"/>` : ''}${rep}
      <text x="50" y="50" text-anchor="middle" font-size="17" font-weight="700" fill="${coul}">${v === null || v === undefined ? '–' : Math.round(v) + suffixe}</text></svg>`;
  }
  const couleurScore = (v) => v === null || v === undefined ? '#bbb' : v >= 85 ? '#1e8449' : v >= 65 ? '#d68910' : '#c0392b';
  /** Les 4 scores d’équipe (provisoires) : une jauge chacun ; touche pour voir comment l’améliorer. */
  function scoresHtml(l, kpi) {
    // Règles de janvier 2027 : le chiffre, ce qui le fait bouger, puis « Nos progrès ». Avant (ou relais pas encore à jour) : les jauges.
    if (l.some((j) => j.lignes)) return `<div class="c"><h3>Score d’équipe ce mois-ci</h3>${l.map((j) => `<button class="score" data-sc="${j.k}"><strong style="color:${couleurTexte(j.score)}">${j.score === null ? '–' : j.score}</strong><span><b>${esc(j.nom)}</b><small>${esc(j.res || '').replace(/ %/g, '\u00a0%')}</small></span></button>`).join('')}
      <small class="mut">Touche un score pour voir les points gagnés, les points perdus et comment faire mieux.</small></div>
      ${kpi ? `<div class="c"><h3>Nos progrès</h3>${kpi.map((k) => `<div class="row prog"><span>${esc(k.nom)}<small>${esc(k.aide)}</small></span><b>${k.v === null ? '–' : esc(k.v)}</b></div>`).join('')}</div>` : ''}`;
    return `<div class="c"><h3>Score d’équipe ce mois-ci</h3><div class="jauges">${l.map((j) => `<button class="jauge" data-sc="${j.k}">${jauge(j.score, null, couleurScore(j.score), '')}<b>${esc(j.nom)}</b>
      <small>Touche pour l’améliorer</small></button>`).join('')}</div><small class="mut">Scores provisoires : ils montent au fil du mois.</small></div>`;
  }
  const couleurTexte = (v) => v === null || v === undefined ? '#5d6470' : v >= 85 ? '#1b7a3d' : v >= 65 ? '#8a5a00' : '#b3261e';
  /** Détail d'un score (règles de janvier 2027) : chaque règle, les points, et comment faire mieux. */
  function ecranScore(j) {
    const c = { perte: '#b3261e', moyen: '#8a5a00', bon: '#1b7a3d' };
    const k = j.compteurs;
    A.innerHTML = entete(j.nom, 'Score d’équipe', '<button id="ret">Accueil</button>') + `<div class="scr"><div class="c centre"><div class="note" style="color:${couleurTexte(j.score)}">${j.score === null ? '–' : j.score}</div><div class="mut">sur 100, provisoire</div></div>
      ${k ? `<div class="g2"><div class="c centre"><div class="big">${k.n}</div><b>Réceptions ce mois</b><div class="mut">dont ${k.avec} avec fiche</div></div><div class="c centre"><div class="big" style="color:${couleurTexte(k.qualite)}">${k.qualite === null ? '–' : k.qualite + ' %'}</div><b>Qualité des réceptions</b><div class="mut">${k.att ? `${k.ok} codes-barres prouvés sur ${k.att}` : 'aucun code-barres à biper'}</div></div></div>` : ''}
      <div class="c"><h3>Comment il est calculé</h3>${j.lignes.map((l) => `<div class="regle"><div><b>${esc(l.a)}</b><small>${esc(l.b)}</small>${l.d ? `<small>${esc(l.d)}</small>` : ''}</div><b style="color:${c[l.c] || '#5d6470'}">${esc(l.p)}</b></div>`).join('') || `<p class="mut">${esc(j.res)}</p>`}</div>
      ${j.conseils.length ? `<div class="alert info"><b>Pour faire mieux</b><br>${j.conseils.map(esc).join('<br>')}</div>` : ''}
      ${k && k.note !== null ? `<div class="c"><h3>Note des fournisseurs : ${k.note} sur 100</h3><div class="mut">Elle vient des contrôles de vos fiches. Elle est à part : signaler un défaut du fournisseur ne coûte aucun point à l’équipe.</div></div>` : ''}<button class="btn grand" id="okS">Compris</button></div>`;
    document.getElementById('ret').onclick = document.getElementById('okS').onclick = () => accueil(); window.scrollTo(0, 0);
  }
  function detailScore(j) {
    if (j.lignes) return ecranScore(j);
    const f = document.createElement('div'); f.className = 'modal';
    f.innerHTML = `<div class="boite"><b>Score d’équipe ${esc(j.nom)} : ${j.score === null ? '–' : j.score + '/100'}</b>
      ${(j.criteres || []).map((c) => `<div class="row"><span>${esc(c.lib)}</span><b>${c.v === null ? '–' : Math.round(c.v) + ' %'}</b></div>`).join('')}
      <div class="consigne"><span>Comment l’améliorer</span>${j.conseils.map(esc).join('<br>')}</div><button class="btn" id="okS">Compris</button></div>`;
    document.body.append(f); f.querySelector('#okS').onclick = () => f.remove();
  }
  /** Compteur ludique avant la visite du samedi : visage selon les anomalies encore ouvertes. */
  function samediHtml(ouvertes) {
    const j = (6 - new Date().getDay() + 7) % 7, face = ouvertes === 0 ? '😄' : ouvertes <= 2 ? '🙂' : '😬';
    return `<div class="c samedi"><div class="face">${face}</div><div><b>Fares passe samedi${j === 0 ? ' : aujourd’hui !' : ' · dans ' + j + ' jour' + (j > 1 ? 's' : '')}</b>
      <div>Détecte et corrige les anomalies avant la venue de Fares : il sera fier de toi !</div><small class="mut">${ouvertes ? ouvertes + ' anomalie' + (ouvertes > 1 ? 's' : '') + ' encore ouverte' + (ouvertes > 1 ? 's' : '') : 'Aucune anomalie ouverte, bravo !'}</small></div></div>`;
  }
  function todoHtml(l) {
    return `<div class="c"><h3>À faire</h3>${l.length ? l.map((x, i) => `<button class="todo ${x.retard ? 'retard' : ''}" data-td="${i}"><b>${x.qualite ? '⭐ ' : ''}${esc(x.titre)}</b><small>${esc(x.texte || '')}${x.par ? ' · ' + esc(x.par) : ''}${x.retard ? ' · en retard' : ''}</small></button>`).join('')
      : '<p class="mut">Rien à faire pour le moment. Bravo l’équipe !</p>'}</div>`;
  }
  async function ouvrirTodo(x) {
    if (x.type === 'fiche') return receptionDebut();
    if (x.type === 'inventaire') return ecranInventaire();
    if (x.type === 'presta') return ecranPresta(x.presta, true);
    try { await chargerH(true); } catch (e) { return erreurEcran(e, () => accueil(true)); }
    return x.type === 'photos' ? haccpGroupes() : haccpAnomalies();
  }

  /** Compteur d'échéance sur un bouton de l'accueil. x = { faites, total, limite, ideal } du relais ; rien si le relais ne l'envoie pas. */
  function echeance(x) {
    if (!x || !x.limite) return '';
    const k = L.compteurMois(new Date(), x.faites >= x.total, x.limite, x.ideal);
    return `<div class="ech"><b class="${k.c}">${k.t}</b><i>${k.s}</i></div>`;
  }

  /** Compteur de réceptions du mois (règles de janvier 2027) sous le bouton Réception. */
  function textReceptions(scores) {
    const k = ((scores || []).find((s) => s.k === 'reception') || {}).compteurs;
    return k && k.n ? k.n + ' réception' + (k.n > 1 ? 's' : '') + ' ce mois, dont ' + k.avec + ' avec fiche' : 'Fiche de contrôle d\'une livraison fournisseur';
  }

  /** Accueil : les métiers en haut, puis le compteur du samedi et « À faire », puis les scores d’équipe en bas. */
  async function accueil(recharger) {
    arreterCamera(); S = null; B = null; V = null;
    if (nouvelle) setTimeout(versionPrete, 1500);      // le temps de finir un envoi en route
    const vite = accueilData && accueilData === provisoire && !recharger && enVol;
    let d; try { d = vite ? accueilData : await chargerAccueil(recharger); } catch (e) { return erreurEcran(e, () => accueil(true)); }
    if (d.site === 'lac') return LAC.accueil(d);
    const ec = d.emplacements.filter((z) => z.enCours || (z.ss3 && z.ss3.enCours)), eq = d.equipe || { scores: null, todo: [], ouvertes: 0 }, ci = d.compteurInventaire, cp = eq.campagne;
    const pr = (t) => compteurPresta((eq.presta || {})[t]);
    A.innerHTML = entete('Bonjour ' + d.magasinier.nom.split(' ')[0], vite ? 'Mise à jour…' : 'Que veux-tu faire ?', cloche() + '<button id="sortir" class="q">Quitter</button>').replace('<small>', vite ? '<small data-maj="1">' : '<small>') +
      `<div class="scr">${d.essai ? '<div class="alert warn">MODE ESSAI : rien ne sera envoyé dans Odoo.</div>' : ''}
      <button class="btn grand choix" id="inv"><span>📦</span>Inventaire<small>${ec.length ? ec.map((z) => z.code).join(', ') + ' en cours' : ci ? ci.faites + ' zones sur ' + ci.total + ' comptées ce mois' : 'SS1, SS2, SS2 BIS, SS3'}</small>${echeance(ci)}</button>
      ${d.cible && (d.recompter || []).length ? `<button class="btn grand choix rougebtn" id="rcpt"><span>🔁</span>À recompter<small>${d.recompter.length} produit${d.recompter.length > 1 ? 's' : ''} avec écart. La zone rapporte ses points quand le compte est juste.</small></button>` : ''}
      ${d.cible ? SS3.boutonCible('cib') : ''}
      <button class="btn grand choix sec" id="bl"><span>🚚</span>Pointage BL<small>Contrôle d'une commande avant le départ</small></button>
      <button class="btn grand choix sec" id="rec"><span>📥</span>Réception<small>${stock.get('rec_courant') ? 'Une fiche est en cours' : textReceptions(eq.scores)}</small></button>
      <button class="btn grand choix sec" id="haccp"><span>🧹</span>HACCP dépôt<small>${cp ? cp.faites + ' photos sur ' + cp.total + ' prises ce mois' : 'Photos du mois, anomalies, hygiène'}</small>${echeance(cp)}</button>
      <div class="g2"><button class="btn sec" id="nui">🐀 Lutte contre les nuisibles${pr('nuisibles')}</button><button class="btn sec" id="ext">🧯 Contrôle des extincteurs${pr('extincteurs')}</button></div>
      <button class="btn sec" id="verif">🔍 Vérificateur de code-barres</button>
      <button class="btn grand choix rougebtn" id="aq"><span>⚠</span>Alerte qualité<small>Casse ou défaut trouvé au stockage, à la préparation ou au chargement</small></button>
      ${samediHtml(eq.ouvertes)}${todoHtml(eq.todo)}
      ${eq.scores ? scoresHtml(eq.scores, eq.kpi) : ''}
      <button class="lien" id="maj">Actualiser</button></div>`;
    document.getElementById('inv').onclick = () => ecranInventaire();
    if (document.getElementById('rcpt')) document.getElementById('rcpt').onclick = async () => { let n; try { n = await chargerAccueil(); } catch (e) { return erreurEcran(e, () => accueil(true)); } if ((n.recompter || []).length) SS3.recompter(n.cible, n.recompter); else accueil(); };
    if (document.getElementById('cib')) document.getElementById('cib').onclick = () => SS3.cible(d.cible);
    document.getElementById('bl').onclick = () => ecranBL();
    document.getElementById('rec').onclick = () => receptionDebut();
    document.getElementById('verif').onclick = () => ecranVerif();
    document.getElementById('aq').onclick = () => alerteQualite(null);
    document.getElementById('haccp').onclick = () => haccp(true);
    document.getElementById('nui').onclick = () => ecranPresta('nuisibles', true);
    document.getElementById('ext').onclick = () => ecranPresta('extincteurs', true);
    A.querySelectorAll('[data-td]').forEach((b) => b.onclick = () => ouvrirTodo(eq.todo[Number(b.dataset.td)]));
    A.querySelectorAll('[data-sc]').forEach((b) => b.onclick = () => detailScore(eq.scores.find((x) => x.k === b.dataset.sc)));
    document.getElementById('maj').onclick = () => accueil(true);
    document.getElementById('cloche').onclick = () => notifications();
    brancherPush();
    document.getElementById('sortir').onclick = () => confirmer('Se déconnecter ?', 'Tu devras retaper ton code PIN.', 'Me déconnecter', 'Annuler', (oui) => { if (oui) { jeton = null; stock.set('jeton', null); accueilData = null; login(); } });
  }

  const libZone = (x) => x.statut === 'terminee' ? '✓ ' + esc(x.zone) : x.statut === 'libre' ? esc(x.zone) + ' libre' : esc(x.zone) + ' · ' + esc((x.nom || '').split(' → ').pop().split(' ')[0]) + (x.statut === 'pause' ? ' (pause)' : '');

  /** Choix de l'emplacement. */
  async function ecranInventaire(recharger) {
    arreterCamera(); S = null;
    let d; try { d = await chargerAccueil(recharger); } catch (e) { return erreurEcran(e, () => ecranInventaire(true)); }
    A.innerHTML = entete('Inventaire', 'Choisis l\'emplacement', '<button id="ret">Accueil</button>') +
      `<div class="scr"><button class="btn grand" id="scanEmp">📷 Scanner le code de l'emplacement</button>
      <p class="mut centre">ou touche l'emplacement :</p>
      ${d.emplacements.map((z) => {
        const ec = z.enCours, un = motU(z.unite);
        return `<button class="c emp" data-z="${z.id}">
          <div class="row"><b class="code">${esc(z.code)}</b><span class="mut">${z.attendu != null ? nf(z.attendu) + ' palettes' : z.unite === 'unite' ? (z.essai ? 'mode essai' : 'cartons et unités') : ''}</span></div>
          <div class="mut">${esc(z.nom)}${z.zones.length > 1 && !z.ss3 ? ' · zones ' + z.zones.map(esc).join(', ') : ''}</div>
          ${z.ss3 ? `<div class="pill ${z.ss3.faites >= z.ss3.total ? 'ok' : 'info'}">${z.ss3.faites} zone${z.ss3.faites > 1 ? 's' : ''} sur ${z.ss3.total} ce mois${z.ss3.enCours ? ' · ' + z.ss3.enCours + ' en cours' : ''}</div>`
          : ec ? `<div class="pill warn">Inventaire en cours : ${nf(ec.n)} ${un}${ec.attendu ? ' / ' + nf(ec.attendu) : ''}</div>
            <div class="mut zl">${ec.zones.map(libZone).join(' · ')}</div>`
          : `<div class="mut">${z.dernier ? 'Dernier inventaire : ' + z.dernier.split('-').reverse().join('/') : 'Jamais compté avec l\'appli'}</div>`}
        </button>`;
      }).join('')}
      <button class="btn sec" id="histInv">📜 Historique des inventaires</button>
      <button class="lien" id="maj">Actualiser</button></div>`;
    document.getElementById('histInv').onclick = () => histoStock('inventaire', () => ecranInventaire());
    A.querySelectorAll('[data-z]').forEach((b) => b.onclick = () => ouvrirEmplacement(d.emplacements.find((e) => String(e.id) === b.dataset.z)));
    document.getElementById('ret').onclick = () => accueil();
    document.getElementById('maj').onclick = () => ecranInventaire(true);
    document.getElementById('scanEmp').onclick = scannerEmplacement;
  }

  /** Le SS3 se compte zone par zone (écrans dans lac.js) ; les palettes, toutes les zones de l'emplacement. */
  const ouvrirEmplacement = (z) => { if (!z.ss3) return ecranZones(z); arreterCamera(); accueilData = null; SS3.zones(); };
  function ecranZones(z) {
    arreterCamera();
    const ec = z.enCours;
    if (ec && ec.toutesFinies) {
      A.innerHTML = entete(z.code + ' : toutes les zones sont finies', '', '<button id="ret">Retour</button>') +
        `<div class="scr"><div class="c"><div class="mut zl">${ec.zones.map(libZone).join(' · ')}</div><div class="big">${nf(ec.n)} <span class="mut">${motU(z.unite)}${ec.attendu ? ' / ' + nf(ec.attendu) : ''}</span></div></div>
        <button class="btn grand" id="clot">Vérifier et terminer ${esc(z.code)}</button></div>`;
      document.getElementById('ret').onclick = () => ecranInventaire();
      document.getElementById('clot').onclick = () => cloturer(ec.id);
      return;
    }
    if (!ec && z.zones.length === 1) return demarrer(z.id, z.zones[0]);
    const etat = {}; (ec ? ec.zones : []).forEach((x) => { etat[x.zone] = x; });
    const zones = z.zones.filter((n) => !ec || etat[n]);
    A.innerHTML = entete(z.code + (ec ? ' · comptage en cours' : ''), 'Choisis ta zone', '<button id="ret">Retour</button>') +
      `<div class="scr">
      ${zones.map((n) => {
        const x = etat[n] || { statut: 'libre' }, pris = x.statut === 'en_cours' && !x.moi, fini = x.statut === 'terminee';
        const txt = fini ? 'Terminée' + (x.nom ? ' par ' + esc(x.nom) : '') : x.statut === 'libre' ? 'Libre' : x.moi ? 'Ta zone en cours : ' + x.n + ' pal. → reprendre'
          : x.statut === 'pause' ? 'En pause : ' + esc(x.nom) + ', ' + x.n + ' → continuer' : 'En cours par ' + esc(x.nom) + ' (' + x.n + ')';
        return `<button class="c emp zone ${pris || fini ? 'pris' : ''}" data-n="${esc(n)}" ${pris || fini ? 'disabled' : ''}><div class="row"><b class="code">Zone ${esc(n)}</b>${fini ? '<span class="vert">✓</span>' : ''}</div>
          <div class="pill ${fini ? 'ok' : pris ? 'bad' : x.statut === 'libre' ? 'info' : 'warn'}">${txt}</div></button>`;
      }).join('')}</div>`;
    document.getElementById('ret').onclick = () => ecranInventaire(true);
    A.querySelectorAll('[data-n]').forEach((b) => b.onclick = () => {
      const x = etat[b.dataset.n];
      if (x && x.statut === 'pause' && !x.moi) return confirmer('Continuer cette zone ?', 'La zone ' + x.zone + ' a été commencée par ' + x.nom + ' (' + x.n + ') et est en pause. Tu continues le même comptage, rien n\'est perdu.', 'Continuer', 'Annuler', (oui) => { if (oui) demarrer(z.id, x.zone, true); });
      demarrer(z.id, b.dataset.n);
    });
  }

  function scannerEmplacement() {
    A.innerHTML = entete('Scanner l\'emplacement', 'Vise le code SS1, SS2, SS2BIS ou SS3', '<button id="ret">Retour</button>') +
      `<div class="scr">${camera('plein')}<div id="info" class="mut centre">Recherche du code…</div></div>`;
    document.getElementById('ret').onclick = () => ecranInventaire();
    demarrerCamera(document.getElementById('video'), (code) => {
      let c = L.norm(code).replace(/\s/g, ''); if (c === 'SS3CENTRAL') c = 'SS3';
      const z = accueilData.emplacements.find((e) => e.code === c);
      if (z) { bipOk(); arreterCamera(); ouvrirEmplacement(z); }
      else { bipAlerte(); document.getElementById('info').textContent = 'Ce n\'est pas un code d\'emplacement : ' + code; }
    });
  }

  /* ---------- Démarrage / reprise ---------- */
  async function demarrer(empId, zone, reprendre) {
    activerSon(); activite();
    let d;
    try { d = await attendre('Préparation du comptage…', () => api('demarrer', { emplacement: empId, zone, reprendre: !!reprendre })); }
    catch (e) {
      if (e.message === 'REPRISE') return confirmer('Zone en pause', 'Quelqu\'un a commencé cette zone. Continuer son comptage ?', 'Continuer', 'Annuler', (oui) => { if (oui) demarrer(empId, zone, true); else ecranInventaire(true); });
      alert(e.message); return ecranInventaire(true);
    }
    accueilData = null;
    preparer(d, 'part_' + d.inventaire.part_id);
    garderLocal(); ecranComptage();
  }

  /** Clôture : toutes les zones sont finies ; récap, 2e comptage des écarts, puis fin. */
  async function cloturer(invId) {
    activerSon(); activite();
    let d;
    try { d = await attendre('Récap de l\'emplacement…', () => api('cloturer', { inventaire_id: invId })); }
    catch (e) { alert(e.message); return ecranInventaire(true); }
    accueilData = null;
    preparer(d, 'clo_' + d.inventaire.id);
    if (S.phase === 2 && S.liste2) return ecran2();
    recap();
  }

  function preparer(d, cle) {
    const local = JSON.parse(stock.get(cle) || 'null'), cloture = !d.inventaire.part_id;
    S = {
      inv: d.inventaire, cle, cloture, codes: L.indexCodes(d.codes), autres: L.indexCodes(d.autres || {}), cartons: d.cartons || {}, produits: d.produits || {},
      attendus: new Set(d.attendus || []), ailleurs: d.ailleurs || {}, zonesArticles: d.zonesArticles || {}, zones: d.inventaire.zones || [],
      comptes: !cloture && local ? local.comptes : d.inventaire.comptes || {}, comptes2: local ? local.comptes2 || {} : d.inventaire.comptes2 || {},
      phase: cloture ? (local ? local.phase : (Object.keys(d.inventaire.comptes2 || {}).length ? 2 : 1)) : 1,
      liste2: local ? local.liste2 : null, histo: local ? local.histo : [], temps: local ? local.temps : [],
      sauveA: null, sale: false, hl: !navigator.onLine, dernier: null, message: null
    };
  }

  function garderLocal() {
    if (!S) return;
    stock.set(S.cle, JSON.stringify({ comptes: S.comptes, comptes2: S.comptes2, phase: S.phase, liste2: S.liste2, histo: S.histo.slice(-50), temps: S.temps.slice(-200) }));
  }
  let envoiEnCours = false;
  async function sauverServeur(force) {
    if (!S || envoiEnCours || (!S.sale && !force)) return;
    envoiEnCours = true; const s = S;
    try {
      if (s.cloture) { envoiEnCours = false; return; }   // en clôture, le 2e comptage part avec le récap
      const r = await api('sauver', { part_id: s.inv.part_id, comptes: s.comptes });
      s.sale = false; s.sauveA = Date.now(); s.hl = false; if (r.zones) s.zones = r.zones;
    } catch (e) {
      s.hl = true;
      if (/terminée/.test(e.message)) { alert(e.message); ecranInventaire(true); }
      else if (/introuvable/.test(e.message)) { stock.set(s.cle, null); alert('Cette zone a été reprise par un autre magasinier (pause de plus de 15 minutes).'); ecranInventaire(true); }
    }
    finally { envoiEnCours = false; voyant(); }
  }
  setInterval(() => sauverServeur(), 15000);
  window.addEventListener('online', () => sauverServeur(true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { garderLocal(); sauverServeur(); } });

  function voyant() {
    const v = document.getElementById('voyant'); if (!v || !S) return;
    if (S.hl) { v.className = 'voyant hl'; v.textContent = 'Hors ligne : gardé sur le téléphone'; }
    else if (S.sale) { v.className = 'voyant att'; v.textContent = 'À sauvegarder…'; }
    else { v.className = 'voyant ok'; v.textContent = S.sauveA ? 'Sauvegardé à ' + heure(S.sauveA) : 'Sauvegardé'; }
  }

  /* ---------- Traitement d'un code lu ---------- */
  function lu(code, demandeConfirmation = true) {
    if (!S) return;
    const t = Date.now(), etat = filtre.lire(code, t); activite();
    if (etat === 'present') return;
    if (etat === 'rapide' && demandeConfirmation) {
      bipAlerte();
      return confirmer('Même code scanné il y a moins d’1 seconde.', 'Est-ce un AUTRE ' + (S.inv.unite === 'carton' ? 'carton' : 'palette') + ' du même article ?', 'Oui, compter', 'Non, ignorer', (oui) => { if (oui) { filtre.oublier(); lu(code, false); } });
    }
    const pal = S.codes(code);
    if (!pal) {
      bipAlerte();
      const autre = S.autres(code), carton = S.inv.unite === 'carton';
      if (autre && autre.k === 'palette') return message('bad', 'Étiquette PALETTE refusée', 'En ' + S.inv.emplacement.code + ' on compte carton par carton : scanne chaque carton.');
      if (autre || S.cartons[code] || S.cartons[L.norm(code)]) return carton ? message('bad', 'Code pas reconnu comme carton', 'Ce code n\'est pas un conditionnement carton dans Odoo.') : message('bad', 'Code d\'un CARTON, pas de la palette', 'Scanne l\'étiquette palette 10×10.');
      if (['SS1', 'SS2', 'SS2BIS', 'SS3', 'SS3CENTRAL'].includes(L.norm(code).replace(/\s/g, ''))) return message('warn', 'Code d\'emplacement', 'Tu comptes déjà ' + S.inv.emplacement.code + '.');
      return message('bad', 'Code inconnu dans Odoo', code);
    }
    const p = S.produits[pal.p] || { ref: '#' + pal.p, nom: '' };
    if (S.phase === 2) {
      if (!S.liste2.includes(pal.p)) { bipAlerte(); return message('warn', 'Pas à recompter', p.ref + ' n\'est pas dans la liste du 2e comptage.'); }
      L.bouger(S.comptes2, pal.p, pal.u, +1);
    } else L.bouger(S.comptes, pal.p, pal.u, +1);
    filtre.compte(code, t);
    S.histo.push({ pid: pal.p, u: pal.u, phase: S.phase, s: 1, scan: true }); S.temps.push(t); S.sale = true;
    garderLocal();
    const ici = S.attendus.has(pal.p), zh = S.zonesArticles[pal.p];
    if (!ici && S.phase === 1) {
      bipAlerte();
      message('warn', 'Article pas attendu ici (compté quand même)', p.ref + (S.ailleurs[pal.p] ? ' · rangé à ' + S.ailleurs[pal.p] + ' dans Odoo' : ' · pas en stock dans Odoo'));
    } else if (zh && S.inv.zone && zh !== S.inv.zone && S.phase === 1) {
      bipAlerte();
      message('warn', 'D\'habitude en zone ' + zh + ' (compté quand même)', p.ref + ' : vérifie qu\'il n\'est pas aussi compté dans la zone ' + zh + '.');
    } else { bipOk(); S.message = null; }
    S.dernier = { pid: pal.p, t, code, u: pal.u };
    rafraichir();
    if (S.histo.length % 10 === 0) sauverServeur();
  }

  function message(type, titre, texte) { if (!S) return; S.message = { type, titre, texte }; rafraichir(); }

  function confirmer(titre, texte, oui, non, suite, rouge) {
    const f = document.createElement('div'); f.className = 'modal';
    f.innerHTML = `<div class="boite"><b>${esc(titre)}</b><p>${esc(texte)}</p><div class="${rouge ? 'pile' : 'g2'}"><button class="btn sec" data-r="0">${esc(non)}</button><button class="btn ${rouge ? 'rougebtn' : ''}" data-r="1">${esc(oui)}</button></div></div>`;
    document.body.append(f);
    f.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => { f.remove(); suite(b.dataset.r === '1'); });
  }

  /** Dernière étape avant Odoo : bouton rouge et message clair. suite n'est appelée que si la personne approuve. */
  function approuverEnvoi(code, essai, suite) {
    if (essai) return confirmer('Terminer ' + code + ' ?', 'Mode essai : le rapport part par mail, rien ne va dans Odoo.', 'Terminer', 'Annuler', (oui) => { if (oui) suite(); });
    confirmer('Envoyer ' + code + ' à Odoo ?', 'Si tu approuves, les quantités comptées seront envoyées à Odoo et tu ne pourras plus les modifier ici. Les articles non comptés gardent leur quantité. Le stock change seulement quand le responsable clique « Appliquer ».',
      'Approuver et envoyer à Odoo', 'Revenir au comptage', (oui) => { if (oui) suite(); }, true);
  }

  function annulerDernier() {
    const h = S.histo.pop(); if (!h) return;
    L.bouger(h.phase === 2 ? S.comptes2 : S.comptes, h.pid, h.u, -(h.s || 1));
    if (h.scan) S.temps.pop(); S.sale = true; filtre.oublier(); S.dernier = null;
    garderLocal(); S.message = { type: 'info', titre: 'Dernier scan annulé', texte: (S.produits[h.pid] || {}).ref || '' }; rafraichir();
  }

  /* ---------- Écran de comptage (1er passage, à l'aveugle) ---------- */
  function ecranComptage() {
    const zone = S.zones.length > 1 || S.inv.type === 'zone' ? ' · zone ' + S.inv.zone : '';
    A.innerHTML = entete('Comptage ' + S.inv.emplacement.code + zone, (S.inv.mode === 'essai' ? 'MODE ESSAI' : 'Inventaire réel') + (S.inv.type === 'zone' ? ' · zone seule' : ''), '<button id="pause">Pause</button>') +
      `<div class="scr comptage">
        <div class="c compteur"><div class="row"><span class="big" id="nb"></span><span class="mut" id="att"></span></div>
          <div class="bar"><span id="barre"></span></div><div class="row mut"><span id="glob"></span><span id="voyant" class="voyant"></span></div><div class="mut" id="cad"></div></div>
        ${camera()}
        <div id="msg"></div>
        <div id="der"></div>
        <div class="g2"><button class="btn sec" id="annuler">↶ Annuler le dernier scan</button><button class="btn sec" id="liste">Mon comptage</button></div>
        <button class="btn grand" id="fin">J'ai fini ma zone</button>
      </div>`;
    document.getElementById('pause').onclick = () => { garderLocal(); sauverServeur(true); ecranInventaire(true); };
    document.getElementById('annuler').onclick = annulerDernier;
    document.getElementById('liste').onclick = ecranListe;
    document.getElementById('fin').onclick = () => { const n = L.totalPalettes(S.comptes); confirmer('Tu as fini ta zone ?', 'Tu as compté ' + n + ' ' + U(n) + (S.inv.zone ? ' dans la zone ' + S.inv.zone : '') + '. Tu ne pourras plus la modifier.', 'Oui, zone finie', 'Continuer', (oui) => { if (oui) finirZone(); }); };
    demarrerCamera(document.getElementById('video'), lu);
    rafraichir();
  }

  async function finirZone() {
    arreterCamera();
    let r;
    try { r = await attendre('Envoi de ta zone…', () => api('finir_zone', { part_id: S.inv.part_id, comptes: S.comptes })); }
    catch (e) { alert('Envoi impossible : ' + e.message + '. Rien n\'est perdu, réessaie.'); return ecranComptage(); }
    const s = S; stock.set(s.cle, null); S = null; accueilData = null;
    const reste = r.zones.filter((x) => x.statut !== 'terminee');
    fete('Zone ' + s.inv.zone + ' terminée, bravo !', nf(L.totalPalettes(s.comptes)) + ' ' + U(2) + ' comptés');
    A.innerHTML = entete('Zone ' + s.inv.zone + ' terminée', s.inv.emplacement.code) +
      `<div class="scr"><div class="c centre"><div class="ok-rond">✓</div><b>${nf(L.totalPalettes(s.comptes))} ${U(2)} dans la zone ${esc(s.inv.zone)}</b></div>
      <div class="c"><h3>${esc(s.inv.emplacement.code)} : où en sont les zones</h3><div class="mut zl">${r.zones.map(libZone).join(' · ')}</div></div>
      ${r.toutesFinies ? `<button class="btn grand" id="clot">${r.aFaire ? 'Commencer le second comptage' : 'Toutes les zones sont finies : voir le récap'}</button>` : `<p class="mut centre">Le récap s'ouvrira quand ${reste.map((x) => 'la zone ' + esc(x.zone)).join(', ')} ${reste.length > 1 ? 'seront finies' : 'sera finie'}.</p>`}
      <button class="btn ${r.toutesFinies ? 'sec' : ''} grand" id="autre">Prendre une autre zone</button></div>`;
    if (r.toutesFinies) document.getElementById('clot').onclick = () => cloturer(r.inventaire_id);
    document.getElementById('autre').onclick = () => ecranInventaire(true);
    if (r.toutesFinies) setTimeout(() => demanderEnvoi(s.inv.emplacement.code, r), 2700);
  }

  /** Dernière zone finie : second comptage s'il y a quelque chose à recompter, sinon envoi. */
  function demanderEnvoi(code, r) {
    const f = document.createElement('div'); f.className = 'modal';
    const n = r.aFaire, sur = n === 0;   // null (Odoo n'a pas répondu) : le récap refera le calcul
    f.innerHTML = `<div class="boite"><b>${esc(code)} fini</b><p>Toutes les zones sont comptées. ${sur ? 'Aucun écart.' : n ? `<b class="rouge">${n} article${n > 1 ? 's' : ''} à recompter</b> avant ${r.essai ? 'de terminer' : 'l\'envoi à Odoo'}.` : ''}</p>
      ${sur ? `<button class="btn grand ${r.essai ? '' : 'rougebtn'}" data-r="oui">${r.essai ? 'Terminer (essai)' : 'Envoyer à Odoo'}</button>` : `<button class="btn grand" data-r="voir">${n ? 'Commencer le second comptage' : 'Continuer'}</button>`}
      ${sur ? '<button class="btn sec" data-r="tard">Plus tard</button>' : ''}</div>`;
    document.body.append(f);
    f.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => {
      f.remove();
      if (b.dataset.r === 'oui') approuverEnvoi(code, r.essai, () => terminerDirect(r.inventaire_id, r.unite));
      else if (b.dataset.r === 'voir') cloturer(r.inventaire_id);
      else ecranInventaire(true);
    });
  }

  async function terminerDirect(invId, unite) {
    activerSon(); activite();
    let d;
    try { d = await attendre('Envoi du récap…', () => api('terminer', { inventaire_id: invId })); }
    catch (e) { alert('Envoi impossible : ' + e.message + '. Rien n\'est perdu : rouvre l\'emplacement pour réessayer.'); return ecranInventaire(true); }
    stock.set('clo_' + invId, null); accueilData = null;
    ecranTermine(d.inventaire, invId, unite);
  }

  function rafraichir() {
    if (!S) return;
    if (S.phase === 2) return rafraichir2();
    const nb = document.getElementById('nb'); if (!nb) return;
    const n = L.totalPalettes(S.comptes), attZ = S.inv.attenduZone, att = attZ || (S.zones.length <= 1 ? S.inv.attendu : 0);
    nb.textContent = nf(n);
    document.getElementById('att').textContent = att ? '/ ' + (attZ ? '≈ ' : '') + nf(att) + ' ' + U(att) + (S.inv.zone && S.zones.length > 1 ? ' (zone ' + S.inv.zone + ')' : '') : U(n) + (S.inv.zone && S.zones.length > 1 ? ' dans la zone ' + S.inv.zone : '');
    const b = document.getElementById('barre'); b.style.width = att ? Math.min(100, n / att * 100) + '%' : '0'; b.className = n > att && att ? 'trop' : '';
    // Total de l'emplacement : ma zone (à jour) + les autres zones (dernière sauvegarde)
    if (S.zones.length > 1) {
      const autres = S.zones.filter((x) => x.zone !== S.inv.zone).reduce((t, x) => t + (x.n || 0), 0);
      document.getElementById('glob').textContent = S.inv.emplacement.code + ' : ' + nf(autres + n) + (S.inv.attendu ? ' / ' + nf(S.inv.attendu) : '') + ' ' + U(2);
    }
    const c = L.cadence(S.temps, att - n, Date.now());
    document.getElementById('cad').textContent = c ? c.parMin + ' ' + UC(2) + '/min' + (c.fin ? ' · fin vers ' + heure(c.fin) : '') : '';
    afficherMessage(); afficherDernier(); voyant();
  }
  function afficherMessage() {
    const m = document.getElementById('msg'); if (!m) return;
    m.innerHTML = S.message ? `<div class="alert ${S.message.type}"><b>${esc(S.message.titre)}</b><br>${esc(S.message.texte)}</div>` : '';
  }
  function afficherDernier() {
    const d = document.getElementById('der'); if (!d) return;
    if (!S.dernier) { d.innerHTML = '<div class="c mut centre">' + (S.inv.unite === 'carton' ? 'Vise le code-barres du carton.' : 'Vise l\'étiquette de la palette.') + ' Le bip confirme.</div>'; return; }
    const p = S.produits[S.dernier.pid] || {}, c = (S.phase === 2 ? S.comptes2 : S.comptes)[S.dernier.pid] || { n: 0 };
    const scan = S.dernier.code ? `<div class="scanne">Scanné : <b>${esc(S.dernier.code)}</b> = ${nf(S.dernier.u)} unités</div>` : '';
    d.innerHTML = `<div class="c dernier"><div class="mut">Dernier scan · ${heure(S.dernier.t)}</div>
      <div class="art">${vignette(S.dernier.pid, afficherDernier)}<div><b class="ref">${esc(p.ref)}</b><div class="nom">${esc(p.nom)}</div></div></div>
      ${scan}<div class="total">Total de l'article : <b>${c.n} ${U(c.n)}</b> = <b>${nf(c.u || 0)} unités</b></div>
      <div class="row"><span>Corriger :</span><span class="pm"><button data-s="-1" aria-label="Retirer un">−</button><button data-s="1" aria-label="Ajouter un">+</button></span></div></div>`;
    d.querySelectorAll('[data-s]').forEach((b) => b.onclick = () => corriger(S.dernier.pid, Number(b.dataset.s)));
  }

  /** −/+ manuel : une palette de l'article, avec la quantité de son code palette (le plus courant). */
  function corriger(pid, sens) {
    const cible = S.phase === 2 ? S.comptes2 : S.comptes, c = cible[pid];
    if (sens < 0 && !c) return;
    const h = [...S.histo].reverse().find((x) => x.pid === pid);
    const u = h ? h.u : c && c.n ? c.u / c.n : (S.produits[pid] || {}).upp || 0;
    const m = ((cible[pid] || {}).m || 0) + 1;
    L.bouger(cible, pid, u, sens);
    cible[pid] = { ...(cible[pid] || { u: 0, n: 0 }), m };
    S.histo.push({ pid, u, phase: S.phase, s: sens });
    S.sale = true; garderLocal(); rafraichir();
  }
  /** Retire toutes les palettes d'un article (gardé à 0 et marqué « corrigé à la main » pour le récap). */
  function supprimer(pid) {
    const cible = S.phase === 2 ? S.comptes2 : S.comptes, c = cible[pid]; if (!c) return;
    cible[pid] = { u: 0, n: 0, m: (c.m || 0) + 1 };
    S.histo = S.histo.filter((h) => !(h.pid === pid && h.phase === S.phase));
    if (S.dernier && S.dernier.pid === pid) S.dernier = null;
    S.sale = true; garderLocal(); rafraichir();
  }

  /** « Mon comptage » : tout ce qui a été scanné, avec −/+ et retrait. Les corrections sont marquées dans le récap. */
  function ecranListe() {
    document.querySelectorAll('.modal.mon').forEach((m) => m.remove());
    const cible = S.phase === 2 ? S.comptes2 : S.comptes;
    const l = Object.keys(cible).map(Number).filter((pid) => cible[pid].n > 0)
      .map((pid) => ({ pid, ...(S.produits[pid] || { ref: '#' + pid }), n: cible[pid].n, u: cible[pid].u, m: cible[pid].m }))
      .sort((a, b) => String(a.ref).localeCompare(String(b.ref)));
    const unites = l.reduce((s, x) => s + (x.u || 0), 0);
    const f = document.createElement('div'); f.className = 'modal mon';
    f.innerHTML = `<div class="boite liste"><b>Mon comptage ${esc(S.inv.emplacement.code)}</b>
      <div class="tot">${L.totalPalettes(cible)} ${U(2)}${S.inv.zone ? ' · zone ' + esc(S.inv.zone) : ''} · ${l.length} article${l.length > 1 ? 's' : ''} · ${nf(unites)} unités</div>
      ${l.map((x) => `<div class="ligne">${vignette(x.pid, ecranListeSiOuvert)}<div><b>${esc(x.ref)}</b><div class="mut">${esc(x.nom)}</div>
          <div class="mut">${x.n} ${UC(x.n)} = ${nf(x.u || 0)} unités${x.m ? ' · <span class="corr">corrigé à la main</span>' : ''}</div></div>
        <div class="actions"><span class="pm"><button data-p="${x.pid}" data-s="-1" aria-label="Retirer une palette">−</button><b>${x.n}</b><button data-p="${x.pid}" data-s="1" aria-label="Ajouter une palette">+</button></span>
          <button class="suppr" data-del="${x.pid}" aria-label="Retirer l'article">🗑</button></div></div>`).join('') || '<p class="mut">Rien encore.</p>'}
      <button class="btn" id="fermer">Fermer</button></div>`;
    document.body.append(f);
    f.querySelector('#fermer').onclick = () => { f.remove(); rafraichir(); };
    f.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => { corriger(Number(b.dataset.p), Number(b.dataset.s)); ecranListe(); });
    f.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => {
      const pid = Number(b.dataset.del), p = S.produits[pid] || {};
      confirmer('Retirer cet article ?', (p.ref || '') + ' : tout ce qui a été compté pour cet article sera retiré. Ce sera noté « corrigé à la main » dans le récap.', 'Retirer', 'Garder', (oui) => { if (oui) supprimer(pid); ecranListe(); });
    });
  }
  function ecranListeSiOuvert() { if (document.querySelector('.modal.mon')) ecranListe(); }

  /* ---------- Récap ---------- */
  async function recap() {
    arreterCamera();
    let r;
    try { r = (await attendre('Calcul du récap avec Odoo…', () => api('recap', { inventaire_id: S.inv.id, comptes2: S.comptes2 }))).recap; S.sale = false; S.sauveA = Date.now(); }
    catch (e) { alert('Récap impossible (' + e.message + '). Ton comptage est gardé sur le téléphone.'); return S.phase === 2 ? ecran2() : ecranInventaire(true); }
    const aRecompter = r.aRecompter || [], aFaire = r.aFaire || [];
    // Un écart ouvre directement le second comptage : le récap (et le stock Odoo) ne s'affiche qu'une fois tout recompté.
    const recompter = (liste, zero) => {
      if (zero || S.phase !== 2) { S.phase = 2; S.liste2 = []; S.comptes2 = {}; S.dernier = null; S.message = null; S.sale = true; }
      S.liste2 = [...new Set([...(S.liste2 || []), ...liste])];
      S.produitsRecap = S.produitsRecap || {}; r.ecarts.concat(r.manquants).forEach((x) => { S.produitsRecap[x.pid] = { ref: x.ref, nom: x.nom }; });
      garderLocal(); ecran2();
    };
    if (aFaire.length) return recompter(aFaire);
    const fait2 = S.phase === 2;
    const bloc = (titre, l, cls, aide) => l.length ? `<div class="c"><h3 class="${cls}">${titre} (${l.length})</h3>${aide ? `<p class="mut">${aide}</p>` : ''}
      ${l.map((x) => `<div class="ligne"><div><b>${esc(x.ref)}</b><div class="mut">${esc(x.nom)}</div></div><div class="droite">${x.corrections ? 'gardé : ' + nf(x.comptePal) + ' pal.' : x.rangeA !== undefined ? (x.rangeA ? 'rangé à ' + esc(x.rangeA) : 'pas dans Odoo') : `Odoo ${nf(x.odooPal, 2)} · compté ${nf(x.comptePal, 2)}`}</div></div>`).join('')}</div>` : '';
    const zt = S.inv.type === 'zone' ? ' · zone' + (S.zones.length > 1 ? 's ' : ' ') + S.zones.map((x) => x.zone).join(', ') : '';
    A.innerHTML = entete('Récap ' + S.inv.emplacement.code + zt, fait2 ? 'Après 2e comptage' : 'Aucun écart', '<button id="ret">Retour</button>') +
      `<div class="scr">
        <div class="c"><div class="row"><span class="big">${nf(r.palettes)}</span><span class="mut">/ ${nf(r.attendu)} ${U(2)} attendus</span></div>
          ${(r.parZone || []).length > 1 ? `<div class="mut zl">${r.parZone.map((x) => 'Zone ' + esc(x.zone) + ' : ' + x.n + (x.nom ? ' (' + esc(x.nom) + ')' : '')).join(' · ')}</div>` : ''}
          <div class="g3"><div><b class="vert">${r.conformes}</b><div class="mut">conformes</div></div><div><b class="rouge">${r.ecarts.length}</b><div class="mut">écarts</div></div><div><b class="orange">${r.manquants.length}</b><div class="mut">non comptés</div></div></div></div>
        ${bloc('Écarts', r.ecarts, 'rouge')}
        ${bloc('Non comptés', r.manquants, 'orange', 'Rien ne sera envoyé dans Odoo pour ces articles (Odoo garde sa quantité). S\'ils sont là, va les chercher et scanne-les au 2e comptage.')}
        ${bloc('Scannés ici mais rangés ailleurs', r.hors, 'orange')}
        ${bloc('Mouvements Odoo pendant le comptage', r.mouvements, 'sarcelle', 'Entrée ou sortie validée pendant ton comptage : à vérifier par le responsable.')}
        ${bloc('Corrigés à la main', r.corriges || [], 'warn', 'Tu as modifié ces articles avec − / + ou 🗑 : ce sera noté dans le PDF.')}
        ${!r.points ? '<div class="alert ok">Tout est conforme.</div>' : ''}
        ${r.nonComptes90 ? `<p class="mut centre">${r.nonComptes90} article(s) de ${esc(S.inv.emplacement.code)} pas comptés depuis plus de 90 jours (liste chez le responsable).</p>` : ''}
        ${aRecompter.length && fait2 ? `<button class="btn sec" id="deux">Refaire le 2e comptage</button>` : ''}
        <button class="btn grand ${S.inv.mode === 'essai' ? '' : 'rougebtn'}" id="terminer">${S.inv.mode === 'essai' ? 'Terminer (essai)' : 'Envoyer à Odoo'}</button>
      </div>`;
    document.getElementById('ret').onclick = () => fait2 && (S.liste2 || []).length ? ecran2() : (garderLocal(), ecranInventaire(true));
    const deux = document.getElementById('deux');
    if (deux) deux.onclick = () => recompter(aRecompter, true);
    const t = document.getElementById('terminer');
    t.onclick = () => approuverEnvoi(S.inv.emplacement.code, S.inv.mode === 'essai', terminer);
  }

  /* ---------- 2e comptage des écarts ---------- */
  function ecran2() {
    A.innerHTML = entete('2e comptage ' + S.inv.emplacement.code, 'Obligatoire avant la fin', '<button id="ret">Retour</button>') +
      `<div class="scr comptage">
        ${camera()}
        <div class="alert info">Recompte seulement les articles de la liste, dans tout ${esc(S.inv.emplacement.code)}. Pas trouvé ? Touche « Pas trouvé ».</div>
        <div id="msg"></div><div id="der"></div>
        <div class="c"><h3>À recompter <span id="fait"></span></h3><div id="l2"></div></div>
        <div class="row mut"><span></span><span id="voyant" class="voyant"></span></div>
        <div class="g2"><button class="btn sec" id="annuler">↶ Annuler le dernier scan</button><button class="btn sec" id="liste">Mon comptage</button></div>
        <button class="btn grand" id="fin"></button>
      </div>`;
    document.getElementById('ret').onclick = () => { garderLocal(); api('recap', { inventaire_id: S.inv.id, comptes2: S.comptes2 }).catch(() => {}); ecranInventaire(true); };   // gardé aussi sur le relais
    document.getElementById('fin').onclick = recap;
    document.getElementById('annuler').onclick = annulerDernier;
    document.getElementById('liste').onclick = ecranListe;
    demarrerCamera(document.getElementById('video'), lu);
    rafraichir2();
  }
  function rafraichir2() {
    const l2 = document.getElementById('l2'); if (!l2) return;
    const c2 = (pid) => S.comptes2[pid] || {}, faits = S.liste2.filter((pid) => c2(pid).n > 0 || c2(pid).x).length, reste = S.liste2.length - faits, fin = document.getElementById('fin');
    fin.disabled = reste > 0; fin.textContent = reste ? 'Encore ' + reste + ' article' + (reste > 1 ? 's' : '') + ' à recompter' : 'Fin du 2e comptage : voir le récap';
    document.getElementById('fait').textContent = '(' + faits + ' / ' + S.liste2.length + ')';
    l2.innerHTML = S.liste2.map((pid) => {
      const p = S.produits[pid] || (S.produitsRecap || {})[pid] || { ref: '#' + pid }, n = c2(pid).n || 0;
      return `<div class="ligne"><div><b>${esc(p.ref)}</b><div class="mut">${esc(p.nom)}</div></div>${n ? `<span class="pill ok">${n} ${UC(n)}</span>` : c2(pid).x ? '<span class="pill ok">Pas trouvé</span>' : `<button class="btn sec petit" data-x="${pid}">Pas trouvé</button>`}</div>`;
    }).join('');
    l2.querySelectorAll('[data-x]').forEach((b) => b.onclick = () => { const pid = Number(b.dataset.x), p = S.produits[pid] || (S.produitsRecap || {})[pid] || {};
      confirmer('Article pas trouvé ?', (p.ref || '') + ' : tu l\'as cherché dans tout ' + S.inv.emplacement.code + '. Rien ne sera envoyé à Odoo pour cet article.', 'Pas trouvé', 'Continuer', (oui) => { if (oui) { S.comptes2[pid] = { u: 0, n: 0, x: 1 }; S.sale = true; garderLocal(); rafraichir(); } }); });
    afficherMessage(); afficherDernier(); voyant();
  }

  /* ---------- Fin ---------- */
  async function terminer() {
    let d;
    try { d = await attendre('Envoi du récap…', () => api('terminer', { inventaire_id: S.inv.id, comptes2: S.comptes2 })); }
    catch (e) { alert('Envoi pas confirmé : ' + e.message + '. Rien n\'est perdu, et réessayer ne fait pas de doublon.'); return recap(); }
    const i = d.inventaire, invId = S.inv.id, unite = S.inv.unite;
    stock.set(S.cle, null); S = null; accueilData = null;
    ecranTermine(i, invId, unite);
  }

  function ecranTermine(i, invId, unite) {
    const un = motU(unite);
    fete('Inventaire ' + i.emplacement + ' terminé, champion !', nf(i.palettes) + ' ' + un + ' comptés');
    const odoo = { envoye: '<div class="alert ok">Quantités comptées envoyées dans Odoo. Le responsable doit les vérifier puis cliquer « Appliquer ».</div>',
      anomalie: '<div class="alert warn">Quantités envoyées dans Odoo, mais le contrôle a trouvé une différence : le responsable est prévenu par mail.</div>',
      erreur: `<div class="alert bad">L'envoi dans Odoo a échoué${i.erreur ? ' : ' + esc(i.erreur) : ''}. Préviens le responsable (le récap PDF est bien parti).</div>`,
      essai: '<div class="alert warn">Mode essai : rien n\'a été envoyé dans Odoo.</div>' }[i.odoo] || '';
    A.innerHTML = entete('Inventaire terminé', i.emplacement) +
      `<div class="scr"><div class="c centre"><div class="ok-rond">✓</div><b>${esc(i.emplacement)} terminé</b><div class="mut">${esc(i.nom)} · ${esc(i.duree)}</div>
        <div class="big">${nf(i.palettes)} <span class="mut">/ ${nf(i.attendu)} ${un}</span></div><div class="mut">${i.points ?? 0} point(s) à voir</div></div>
        ${odoo}<p class="mut centre">Le récap PDF a été envoyé par mail au dépôt et aux emballages.</p>
        <button class="btn sec grand" id="pdf">Télécharger le PDF</button>
        <button class="btn grand" id="autre">Compter un autre emplacement</button></div>`;
    document.getElementById('autre').onclick = () => ecranInventaire(true);
    document.getElementById('pdf').onclick = async () => {
      try {
        const p = await attendre('PDF…', () => api('pdf', { inventaire_id: invId }));
        const b = atob(p.base64), a = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) a[k] = b.charCodeAt(k);
        const l = document.createElement('a'); l.href = URL.createObjectURL(new Blob([a], { type: 'application/pdf' })); l.download = p.nom; l.click();
      } catch (e) { alert(e.message); }
    };
  }

  /* ---------- Pointage BL : scan du BL, puis carton par carton ---------- */
  const dateHeure = (d) => d ? new Date(d).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';

  function ecranBL(msg) {
    arreterCamera(); S = null; B = null; V = null;
    A.innerHTML = entete('Pointage BL', 'Scanne le code-barres du BL ou du transfert', '<button id="ret">Accueil</button>') +
      `<div class="scr">${camera('plein')}
      <div id="msg">${msg ? `<div class="alert bad">${esc(msg)}</div>` : ''}</div>
      <div class="c"><label class="mut" for="ch">Papier abîmé ? Tape les derniers chiffres du numéro :</label>
        <div class="g2"><input class="in" id="ch" inputmode="numeric" pattern="[0-9]*" placeholder="ex. 4305"><button class="btn" id="go">Chercher</button></div></div>
      <div id="res"></div></div>`;
    document.getElementById('ret').onclick = () => accueil();
    const go = () => chercherBL({ chiffres: document.getElementById('ch').value });
    document.getElementById('go').onclick = go;
    document.getElementById('ch').onkeydown = (e) => { if (e.key === 'Enter') go(); };
    demarrerCamera(document.getElementById('video'), (code) => { bipOk(); arreterCamera(); chercherBL({ code }); });
  }

  async function chercherBL(q) {
    activerSon(); activite();
    let r;
    try { r = await attendre('Recherche du BL…', () => api('bl_chercher', q)); }
    catch (e) { bipAlerte(); return ecranBL(e.message); }
    if (r.bls.length === 1 && q.code) return ouvrirBL(r.bls[0].id);
    if (!r.bls.length) { bipAlerte(); return ecranBL(q.code ? 'Ce code n\'est ni un BL du dépôt, ni un transfert vers le Lac : ' + q.code + (q.code[0] === '#' ? '. Vérifie dans Odoo que sa destination est bien le Lac.' : '') : 'Aucun BL ni transfert ne finit par ' + q.chiffres + ' (15 derniers jours).'); }
    if (q.code) ecranBL();
    const res = document.getElementById('res');
    res.innerHTML = `<div class="c"><h3>Quel BL ?</h3>${r.bls.map((b) => `<button class="c emp" data-bl="${b.id}"><div class="row"><b>${esc(b.name)}</b><span class="mut">${dateHeure(b.date)}</span></div>
      <div class="mut">${esc(b.client)}</div>${b.controle ? `<div class="pill ${b.controle.statut === 'conforme' ? 'ok' : 'bad'}">Déjà contrôlé (${b.controle.statut === 'conforme' ? 'conforme' : 'non conforme'})</div>` : ''}</button>`).join('')}</div>`;
    res.querySelectorAll('[data-bl]').forEach((b) => b.onclick = () => ouvrirBL(Number(b.dataset.bl)));
  }

  async function ouvrirBL(id, recontrole) {
    let d;
    try { d = await attendre('Ouverture du BL…', () => api('bl_ouvrir', { bl_id: id })); }
    catch (e) { return ecranBL(e.message); }
    if (d.deja && !recontrole) {
      return confirmer('BL déjà contrôlé', d.bl.name + ' a été contrôlé ' + (d.deja.statut === 'conforme' ? 'CONFORME' : 'NON CONFORME') + ' par ' + d.deja.nom + ' le ' + dateHeure(d.deja.fin) + '. Le recontrôler ?', 'Recontrôler', 'Annuler', (oui) => oui ? ouvrirBL(id, true) : ecranBL());
    }
    let local = JSON.parse(stock.get('bl_' + id) || 'null');
    // Ce téléphone n'a rien sur ce BL, mais un pointage y est commencé (téléphone cassé, changé, ou un collègue) : on peut le continuer.
    const b = d.brouillon;
    if (!local && b && !recontrole) {
      const n = Object.values(b.pointes).filter((p) => p.u > 0).length, oui = await new Promise((ok) => confirmer('Pointage déjà commencé', (b.moi ? 'Tu as' : b.par + ' a') + ' déjà pointé ' + n + ' ligne' + (n > 1 ? 's' : '') + ' de ce BL, dernière fois le ' + dateHeure(b.le) + '. Continuer ce pointage ?', 'Continuer', 'Repartir de zéro', ok));
      if (oui) local = { pointes: b.pointes, histo: [], debut: b.debut };
    }
    B = { bl: d.bl, lignes: d.lignes, codes: L.indexCodes(d.codes), manuel: d.manuel, essai: d.essai,
      pointes: local ? local.pointes : {}, histo: local ? local.histo.filter((h) => 'av' in h) : [], debut: local ? local.debut : new Date().toISOString(), cur: null, der: '', pend: null, message: null, erreur: '' };
    const change = local ? alignerBL() : [];
    if (change.length) B.message = { type: 'warn', titre: 'Le BL a changé dans Odoo', texte: 'Recompte : ' + change.join(', ') + '.' };
    else if (local) B.message = { type: 'info', titre: 'Pointage repris', texte: 'Ce que tu avais déjà pointé sur ce BL est gardé.' };
    if (!d.lignes.length) B.message = { type: 'warn', titre: 'BL vide', texte: 'Aucune ligne à contrôler dans ce BL.' };
    ecranPointage();
  }
  /** BL corrigé dans Odoo depuis le dernier passage : une ligne pointée au-dessus du BL, ou qui n’y est plus, est à recompter. */
  function alignerBL() {
    const l = [];
    Object.keys(B.pointes).forEach((k) => {
      const pid = Number(k), x = ligneBL(pid), p = B.pointes[k];
      if (!p.u || (x && p.u <= x.qte + 0.0001)) return;
      l.push(x ? x.ref : (p.ref || 'un article') + ' (retiré du BL)');
      delete B.pointes[k]; B.histo = B.histo.filter((h) => h.pid !== pid);
    });
    if (l.length) garderBL();
    return l;
  }
  function garderBL() { if (B) { B.sale = true; stock.set('bl_' + B.bl.id, JSON.stringify({ pointes: B.pointes, histo: B.histo.slice(-200), debut: B.debut })); } }
  /** Copie sur le serveur, seulement si le pointage a changé : il se continue sur un autre téléphone si celui-ci tombe en panne. */
  function sauverBL() {
    const b = B; if (!b || !b.sale || b.envoi) return;
    b.sale = false; b.envoi = true;
    api('bl_sauver', { bl_id: b.bl.id, pointes: b.pointes, debut: b.debut }).catch(() => { b.sale = true; }).finally(() => { b.envoi = false; });
  }
  setInterval(sauverBL, 20000);
  window.addEventListener('online', sauverBL);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sauverBL(); });
  const ligneBL = (pid) => B.lignes.find((l) => l.pid === pid);
  const unites = (u) => nf(u, 3) + ' unité' + (u > 1 ? 's' : '');
  const entiers = (u, upc) => upc ? Math.floor(u / upc + 1e-9) : 0;
  /** « 48 cartons », « 2 cartons + 500 unités », « 5 unités » (pas de taille de carton). */
  function cartons(u, upc) {
    const n = entiers(u, upc), r = arr3(u - n * (upc || 0));
    return !upc || (!n && r) ? unites(u) : n + ' carton' + (n > 1 ? 's' : '') + (r ? ' + ' + unites(r) : '');
  }
  const arr3 = (x) => Math.round(x * 1000) / 1000;
  /** Change le total d’un article. La part scannée, la part tapée après un scan et la part sans scan sont gardées à part. */
  function poserBL(l, u, scan) {
    const av = B.pointes[l.pid] ? { ...B.pointes[l.pid] } : null, p = B.pointes[l.pid] || (B.pointes[l.pid] = { u: 0, n: 0, man: 0, tape: 0, ref: l.ref });
    let d = arr3(u - p.u);
    B.pend = null; B.erreur = ''; B.message = null; B.cur = l.pid;
    if (!d) return rafraichirBL();
    B.histo.push({ pid: l.pid, av }); if (scan) p.n++;
    if (d > 0) { if (!scan) { const c = p.n ? 'tape' : 'man'; p[c] = arr3((p[c] || 0) + d); } }
    else ['tape', 'man'].forEach((c) => { const x = Math.min(-d, p[c] || 0); p[c] = arr3((p[c] || 0) - x); d = arr3(d + x); });
    p.u = arr3(u); garderBL();
    if (Math.abs(p.u - l.qte) < 0.0001) return msgBL('ok', 'Ligne complète', l.ref + ' : ' + cartons(l.qte, l.upc) + ' ✓');
    rafraichirBL();
  }
  const refusBL = (texte) => { B.erreur = texte; B.message = null; bipAlerte(); rafraichirBL(); return false; };
  const totalBL = (l) => (B.pointes[l.pid] || {}).u || 0;
  /** Nombre lu dans une case : entier, sauf les unités d’un article vendu en quantité à virgule. null si illisible. */
  const lireNombre = (t, l, c) => (c === 'un' && l.qte % 1 ? /^\d+([.,]\d+)?$/ : /^\d+$/).test(t = t.replace(/\s/g, '')) ? Number(t.replace(',', '.')) : null;
  /** Total en unités pour ce qui est tapé dans « cartons » (les unités à part restent) ou dans « unités ». */
  const totalTape = (l, c, v) => arr3(c === 'ct' ? v * l.upc + (totalBL(l) - entiers(totalBL(l), l.upc) * l.upc) : v);
  /** Nombre tapé et pas encore validé : il devient le total de l’article. Faux s’il est refusé. */
  function attenteBL() {
    const e = B.pend, l = e && ligneBL(B.cur); if (!l) return true;
    if (!e.v.trim()) { B.pend = null; B.erreur = ''; rafraichirBL(); return true; }   // case vidée : l’ancien total revient
    const v = lireNombre(e.v, l, e.c), u = v === null ? 0 : totalTape(l, e.c, v), reste = ' Le total reste à ' + cartons(totalBL(l), l.upc) + '.';
    if (v === null) return refusBL('Tape un nombre entier.' + reste);
    if (u > l.qte + 0.0001) return refusBL('Refusé : ' + cartons(u, l.upc) + ', le BL demande ' + cartons(l.qte, l.upc) + '. Recompte.' + reste);
    B.der = 'Total tapé'; poserBL(l, u); bipOk();
    return true;
  }
  /** Boutons + et − : des cartons entiers, ou des unités si Odoo ne connaît pas la taille du carton. */
  function bougerBL(n) {
    activite(); if (!attenteBL()) return;
    const l = ligneBL(B.cur), u = totalBL(l), pas = l.upc || 1, manque = arr3(l.qte - u); B.erreur = '';
    if (n < 0) n = -Math.min(-n, Math.floor(u / pas + 1e-9));
    if (u + n * pas > l.qte + 0.0001) return refusBL(manque > 0.0001 ? 'Pas ajouté : il manque seulement ' + cartons(manque, l.upc) + '.' : 'Pas ajouté : la ligne est déjà complète.');
    if (!n) return rafraichirBL();
    B.der = (n > 0 ? 'Ajouté : +' : 'Enlevé : −') + (l.upc ? cartons(Math.abs(n) * pas, l.upc) : unites(Math.abs(n)));
    poserBL(l, u + n * pas);
  }
  /** Ouvre un article depuis la liste : le changer, ou le compter à la main s’il n’a jamais été scanné. */
  function ouvrirLigneBL(pid) { activite(); if (!attenteBL()) return; B.cur = pid; B.der = ''; B.erreur = ''; B.message = null; rafraichirBL(); document.getElementById('der').scrollIntoView({ block: 'center' }); }

  function ecranPointage() {
    A.innerHTML = entete('BL ' + B.bl.name, B.bl.client + (B.essai ? ' · ESSAI' : ''), '<button id="ret">Quitter</button>') +
      `<div class="scr comptage">
        ${camera('', '<div class="pause" id="pause" hidden>Caméra en pause : touche OK sur le clavier pour continuer.</div>')}
        <div id="msg"></div><div id="der"></div>
        <div class="c"><div class="row"><h3>Lignes du BL</h3><span class="mut"><span id="nbl"></span> <span id="attl"></span></span></div><div class="bar"><span id="barre"></span></div><div id="lbl"></div></div>
      </div><div class="lpied"><button class="btn" id="fin">Terminer le contrôle</button></div>`;
    document.getElementById('ret').onclick = () => { if (!attenteBL()) return; garderBL(); sauverBL(); ecranBL(); };
    document.getElementById('fin').onclick = terminerBL;
    demarrerCamera(document.getElementById('video'), luBL);
    rafraichirBL();
  }

  const caseBL = () => { const a = document.activeElement; return a && ['nbct', 'nbun'].includes(a.id) ? a.id : ''; };
  function luBL(code, demandeConfirmation = true) {
    if (!B || caseBL() || document.querySelector('.modal')) return;   // nombre en cours de saisie : la caméra ne compte pas
    const t = Date.now(), etat = filtre.lire(code, t); activite();
    if (etat === 'present') return;
    if (etat === 'rapide' && demandeConfirmation) {
      bipAlerte();
      return confirmer('Même code scanné il y a moins d’1 seconde.', 'Est-ce un AUTRE carton du même article ?', 'Oui, compter', 'Non, ignorer', (oui) => { if (oui) { filtre.oublier(); luBL(code, false); } });
    }
    if (!attenteBL()) return;
    const c = B.codes(code);
    if (!c) { bipAlerte(); return msgBL('bad', 'Code inconnu pour ce BL', code + ' : ce n\'est ni un carton ni une palette d\'un article du BL.'); }
    const l = ligneBL(c.p);
    if (!l) { bipAlerte(); return msgBL('bad', 'PAS DANS CE BL', 'Cet article n\'est pas commandé sur ' + B.bl.name + '. Ne le charge pas.'); }
    const u = totalBL(l);
    filtre.compte(code, t);
    if (u + c.u > l.qte + 0.0001) {
      B.cur = (B.pointes[c.p] || {}).n ? c.p : null; B.der = ''; B.erreur = ''; bipAlerte();
      return msgBL('bad', 'EN TROP, pas compté', l.ref + ' : ' + cartons(u, l.upc) + ' déjà pointés sur ' + cartons(l.qte, l.upc) + '. Ne charge pas ' + (c.k === 'palette' ? 'cette palette entière.' : 'ce carton.'));
    }
    B.der = 'Scanné : ' + (c.k === 'palette' ? 'palette pleine, ' : '') + '+' + unites(c.u);
    bipOk(); poserBL(l, u + c.u, true);
  }
  function msgBL(type, titre, texte) { if (!B) return; B.message = { type, titre, texte }; rafraichirBL(); }

  function annulerBL() {
    B.pend = null; B.erreur = '';
    const h = B.histo.pop(); if (!h) return rafraichirBL();
    if (h.av) B.pointes[h.pid] = h.av; else delete B.pointes[h.pid];
    filtre.oublier(); B.der = ''; garderBL();
    const l = ligneBL(h.pid) || {}; B.cur = (h.av && h.av.n) || B.manuel ? h.pid : null;
    msgBL('info', 'Dernier geste annulé', (l.ref || '') + ' : ' + cartons(h.av ? h.av.u : 0, l.upc));
  }

  function rafraichirBL() {
    if (!B || !document.getElementById('lbl')) return;
    const ok = B.lignes.filter((l) => Math.abs(((B.pointes[l.pid] || {}).u || 0) - l.qte) < 0.0001).length;
    document.getElementById('nbl').textContent = ok;
    document.getElementById('attl').textContent = 'sur ' + B.lignes.length + ' complète' + (B.lignes.length > 1 ? 's' : '');
    document.getElementById('barre').style.width = B.lignes.length ? ok / B.lignes.length * 100 + '%' : '0';
    const m = document.getElementById('msg');
    m.innerHTML = B.message ? `<div class="alert ${B.message.type}"><b>${esc(B.message.titre)}</b><br>${esc(B.message.texte)}</div>` : '';
    const d = document.getElementById('der'), frappe = caseBL(), l = B.cur && ligneBL(B.cur);
    if (!(frappe && B.pend && !B.erreur)) {   // pendant la frappe, on ne redessine pas la case
      d.innerHTML = l ? compteurBL(l) : `<div class="c mut centre">Scanne un carton, puis mets le total chargé.</div>${B.histo.length ? '<button class="btn sec" id="annuler">↶ Annuler</button>' : ''}`;
      if (document.getElementById('annuler')) document.getElementById('annuler').onclick = annulerBL;
      if (l) brancherCompteur(l, frappe);
    }
    document.getElementById('lbl').innerHTML = B.lignes.map((l) => {
      const p = B.pointes[l.pid] || { u: 0, man: 0 }, diff = arr3(p.u - l.qte);
      const st = Math.abs(diff) < 0.0001 ? ['ok', '✓'] : diff > 0 ? ['bad', 'en trop'] : p.u ? ['warn', 'Partiel'] : ['info', 'à pointer'];
      return `<div class="ligne"><div><b>${esc(l.ref)}</b><div class="mut">${esc(l.nom)}</div>
        <div class="mut">${cartons(p.u, l.upc)} / ${cartons(l.qte, l.upc)}${p.u && diff < -0.0001 ? ' · manque ' + cartons(-diff, l.upc) : ''}</div>
        ${l.upc ? `<div class="mut">${nf(p.u, 3)} / ${unites(l.qte)}</div>` : ''}
        ${p.tape ? `<div class="mut tape">scan + quantité : ${cartons(p.tape, l.upc)}</div>` : ''}${p.man ? `<div class="mut"><span class="corr">${cartons(p.man, l.upc)} sans scan</span></div>` : ''}</div>
        <div class="actions"><span class="pill ${st[0]}">${st[1]}</span>${l.pid === B.cur ? '' : p.n ? `<button class="lien" data-man="${l.pid}">Changer</button>` : B.manuel ? `<button class="lien" data-man="${l.pid}">✍ à la main</button>` : ''}</div></div>`;
    }).join('') || '<p class="mut">Aucune ligne.</p>';
    document.querySelectorAll('[data-man]').forEach((b) => b.onclick = () => ouvrirLigneBL(Number(b.dataset.man)));
  }

  const equivalent = (u, upc) => !upc ? 'Pas de taille de carton dans Odoo : compte en unités.' : !u ? '1 carton = ' + unites(upc) : u < upc ? 'Moins d’un carton (carton de ' + nf(upc, 3) + ')'
    : cartons(entiers(u, upc) * upc, upc) + ' de ' + nf(upc, 3) + (arr3(u % upc) && arr3(u % upc) < upc ? ' + ' + nf(arr3(u % upc), 3) : '') + ' = ' + unites(u);
  /** Compteur de l’article : total en cartons et en unités (les deux cases sont liées), boutons + et −. Même écran qu’au SS3 (lac.js). */
  function compteurBL(l) {
    const p = B.pointes[l.pid] || { u: 0 }, t = l.upc, e = B.pend, pas = t ? [1, 5, 10] : [1, 10, 25, 50, 100], vide = !Math.floor(p.u / (t || 1) + 1e-9);
    const c = (k, nom) => `<div><label for="nb${k}">${nom}</label><input class="lqte${B.erreur && e && e.c === k ? ' faux' : ''}" id="nb${k}" data-c="${k}" inputmode="${k === 'un' && l.qte % 1 ? 'decimal' : 'numeric'}" enterkeyhint="done" autocomplete="off" value="${esc(e && e.c === k ? e.v : nf(k === 'ct' ? entiers(p.u, t) : p.u, 3))}"></div>`;
    return `<div class="c lcarte"><div class="dernier"><div class="art">${vignette(l.pid, rafraichirBL)}<div><b class="ref">${esc(l.ref)}</b><div class="nom">${esc(l.nom)}</div></div></div>
        <div>Le BL demande <b>${cartons(l.qte, t)}</b></div></div>
      <div class="ltot ${t ? 'deux' : ''}">${t ? c('ct', 'Total cartons chargés') : ''}${c('un', 'Total unités chargées')}</div>
      <div class="lcart" id="eqt" ${B.erreur && e ? 'hidden' : ''}>${equivalent(p.u, t)}</div>${B.erreur ? `<div class="alert bad" role="alert"><b>${esc(B.erreur)}</b></div>` : ''}
      ${B.der ? `<div class="mut">${esc(B.der)}</div>` : ''}<div class="lsur">${t ? 'Cartons de ' + nf(t, 3) : 'Unités'}</div>
      <div class="lpm ${t ? 'trois' : ''}">${pas.map((n) => `<button class="p" data-pm="${n}" aria-label="Ajouter ${n}">+${n}</button>`).join('')}${pas.map((n) => `<button data-pm="-${n}" aria-label="Enlever ${n}" ${vide ? 'disabled' : ''}>−${n}</button>`).join('')}</div>
      ${p.n ? '' : '<div class="mut corr">Ce que tu ajoutes ici est noté « sans scan ».</div>'}
      <div class="g2"><button class="btn sec" id="annuler" ${B.histo.length ? '' : 'disabled'}>↶ Annuler</button><button class="btn" id="suivant">Suivant ›</button></div></div>`;
  }
  function brancherCompteur(l, frappe) {
    const $ = (id) => document.getElementById(id);
    document.querySelectorAll('#der [data-c]').forEach((i) => {
      const c = i.dataset.c;
      i.onfocus = () => {
        if (B.pend && B.pend.c !== c && !B.erreur) return void attenteBL();   // l’autre case est validée d’abord
        i.select(); $('pause').hidden = false;
      };
      i.oninput = () => {
        activite(); B.pend = { c, v: i.value }; B.erreur = ''; i.classList.remove('faux'); $('der').querySelector('.alert')?.remove();
        const v = lireNombre(i.value, l, c), u = v === null ? totalBL(l) : totalTape(l, c, v), autre = $(c === 'ct' ? 'nbun' : 'nbct');
        if (autre) autre.value = nf(c === 'ct' ? u : entiers(u, l.upc), 3);
        $('eqt').hidden = false; $('eqt').textContent = equivalent(u, l.upc);
      };
      i.onkeydown = (e) => { if (e.key !== 'Enter') return; e.preventDefault(); i.blur(); if (B.pend && !attenteBL()) $('nb' + c).focus(); };
      // Validé un peu après la sortie de la case, pour ne pas effacer le bouton que le doigt est en train de toucher.
      i.onblur = () => { if ($('pause')) $('pause').hidden = true; const e = B && B.pend; if (e) setTimeout(() => { if (B && B.pend === e && !B.erreur && !caseBL()) attenteBL(); }, 250); };
    });
    document.querySelectorAll('#der [data-pm]').forEach((b) => b.onclick = () => bougerBL(Number(b.dataset.pm)));
    $('suivant').onclick = () => { if (!attenteBL()) return; B.cur = null; B.der = ''; B.erreur = ''; B.message = null; rafraichirBL(); window.scrollTo(0, 0); };
    if (frappe && $(frappe)) $(frappe).focus();
  }

  /** Fin du contrôle : seulement si le BL est chargé à 100 % (règle de Fares, 24/12/2026). */
  function terminerBL() {
    if (!attenteBL()) return;
    const ko = B.lignes.filter((l) => Math.abs(((B.pointes[l.pid] || {}).u || 0) - l.qte) >= 0.0001);
    if (!B.lignes.length) return;
    if (!ko.length) return confirmer('BL conforme', 'Toutes les lignes sont pointées. Terminer le contrôle ?', 'Terminer', 'Continuer', (oui) => { if (oui) envoyerBL(); });
    bipAlerte();
    api('bl_bloquer', { bl_id: B.bl.id, pointes: B.pointes }).catch(() => { /* sans réseau : le BL reste bloqué sur le téléphone, le bilan le montre « sans pointage » */ });
    const f = document.createElement('div'); f.className = 'modal';
    f.innerHTML = `<div class="boite liste blq"><b class="rouge">BL bloqué : chargement incomplet</b><p>Le camion part seulement avec 100 % du BL. Il manque :</p>
      <div>${ko.map((l) => { const u = (B.pointes[l.pid] || {}).u || 0; return `<div class="ligne"><div><b>${esc(l.ref)}</b><div class="mut">${cartons(u, l.upc)} / ${cartons(l.qte, l.upc)}</div></div><div class="actions"><b class="rouge">manque ${cartons(arr3(l.qte - u), l.upc)}</b></div></div>`; }).join('')}</div>
      <p class="mut">Stock manquant ? Préviens le bureau : il corrige le BL dans Odoo, puis tu rescannes le BL.</p>
      <button class="btn" data-r="0">Continuer le pointage</button></div>`;
    document.body.append(f);
    f.querySelector('[data-r]').onclick = () => f.remove();
  }

  async function envoyerBL() {
    arreterCamera();
    let r;
    try { r = await attendre('Envoi du contrôle…', () => api('bl_terminer', { bl_id: B.bl.id, pointes: B.pointes, debut: B.debut })); }
    catch (e) {
      alert('Envoi pas confirmé : ' + e.message + '. Rien n\'est perdu, et réessayer ne fait pas de doublon.');
      return /^BL incomplet/.test(e.message) ? ouvrirBL(B.bl.id, true) : ecranPointage();   // le BL a changé dans Odoo : on relit ses lignes
    }
    const bl = B.bl; stock.set('bl_' + bl.id, null); B = null;
    fete('Pointage BL terminé, super !', bl.name + ' conforme');
    A.innerHTML = entete('Contrôle terminé', bl.name) +
      `<div class="scr"><div class="c centre"><div class="ok-rond">✓</div>
        <b>${esc(bl.name)} CONFORME</b><div class="mut">${esc(bl.client)}</div><div class="mut">Chargement à 100 %, départ autorisé.</div>
        ${r.manuel ? `<div class="mut">${r.manuel} ligne(s) pointée(s) à la main</div>` : ''}</div>
        <button class="btn grand" id="autre">Pointer un autre BL</button><button class="btn sec" id="acc">Accueil</button></div>`;
    document.getElementById('autre').onclick = () => ecranBL();
    document.getElementById('acc').onclick = () => accueil();
  }

  /* ---------- Réception fournisseur (fiche FOR-LOG-02) ---------- */
  // R = { id, debut, fournisseur:{id,nom}, reponses:{cle:{v,actions:[],texte,nb,bl:{n:cartons}}}, photos:[{id,type,produit,mini}], nbProduits,
  //       produits:{n:{pid,ref,nom,pcb,upp,alim,att,libre,qte}}, aSignaler, remarque }
  // Fiche v08 : fournisseur → produits → fiche C/NC/N/A → documents → vérification (le contrôle a besoin des produits :
  // attestation si article alimentaire, cartons reçus pour le prorata).
  let R = null, recRef = null;   // recRef = { fiche, fournisseurs, essai } (lu une fois)
  const garderRec = () => stock.set('rec_courant', R ? JSON.stringify(R) : null);
  const etape = (n, txt) => `<div class="consigne"><span>Étape ${n} sur 6</span>${txt}</div>`;
  const lignesFiche = () => recRef.fiche.blocs.reduce((t, b) => t.concat(b.lignes), []);
  /** Contexte de la fiche : cartons reçus (tous produits) et présence d’un article alimentaire (ou inconnu). */
  function ctxRec() {
    let cartons = 0, alim = false;
    numsProduits().forEach((n) => { const x = R.produits[n] || {}, c = colisageProduit(n); if (c && c.cartons) cartons += c.cartons; if (x.alim || x.libre) alim = true; });
    return { cartons, alim };
  }
  const nouvelId = () => { const d = new Date(), p = (x) => String(x).padStart(2, '0');
    return 'REC-' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '-' + Math.random().toString(36).slice(2, 7); };

  async function receptionDebut() {
    arreterCamera(); S = null; B = null; V = null; activerSon(); activite();
    try { recRef = recRef || await attendre('Chargement des fournisseurs…', () => api('rec_debut')); }
    catch (e) { return erreurEcran(e, receptionDebut); }
    const enCours = JSON.parse(stock.get('rec_courant') || 'null');
    if (enCours) {
      return confirmer('Fiche en cours', 'Une fiche de réception ' + (enCours.fournisseur ? 'pour ' + enCours.fournisseur.nom + ' ' : '') + 'n\'est pas terminée. La continuer ?', 'Continuer', 'Nouvelle fiche', (oui) => {
        if (oui) { R = enCours; return recAller(); }
        R = null; garderRec(); recFournisseur();
      });
    }
    recFournisseur();
  }
  function recAller() {
    if (!R.fournisseur) return recFournisseur();
    R.produits = R.produits || {};
    if (R.cmdVue === false) return recReceptionOdoo();      // fiche reprise avant d'avoir vu la commande
    if (produitsIncomplets()) return recProduits();
    if (problemeFiche()) return recFiche();
    if (!R.photos.some((p) => p.type === 'doc')) return recDocs();
    recRevue();
  }
  /** Score de la fiche, même calcul que le relais (logique.js) : NC = tous les points, la moitié si corrigé sur place, ou au prorata des cartons. */
  function scoreRec() {
    const sc = L.scoreFiche(recRef.fiche, R.reponses, ctxRec()), pct = sc.pct, s = recRef.fiche.seuils || { vert: 90, orange: 70 };
    return { pts: String(sc.points).replace('.', ','), max: sc.max, pct, couleur: pct === null ? 'gris' : pct >= s.vert ? 'vert' : pct >= s.orange ? 'orange' : 'rouge' };
  }
  const COUL = { vert: '#1e8449', orange: '#d68910', rouge: '#c0392b', gris: '#7f8c8d' };
  const pctFr = (v) => v === null || v === undefined ? '–' : String(v).replace('.', ',') + ' %';
  /** Colisage d'un produit de la fiche (null tant que l'article et la quantité ne sont pas donnés). */
  function colisageProduit(n) {
    const x = (R.produits || {})[n];
    if (!x || !(Number(x.qte) > 0) || (!x.pid && !x.libre)) return null;
    if (!x.pid) return { qte: Number(x.qte), cartons: null, hors: 0, palettes: null, vrac: null, alertes: ['Produit introuvable dans Odoo (code saisi : ' + x.libre + ')'] };
    return L.colisage(Number(x.qte), x.pcb, x.upp);
  }
  function enteteRec(sous) { return entete('Réception', sous || (R && R.fournisseur ? R.fournisseur.nom : 'Fiche de contrôle'), '<button id="ret">Accueil</button>'); }
  function retourAccueil() { document.getElementById('ret').onclick = () => accueil(); }

  /** Étape 1 bis : la réception Odoo de cette livraison, TOUJOURS montrée au magasinier (22/12/2026), même s'il n'y en a qu'une.
   *  Une panne (réseau, Odoo) n'est jamais présentée comme « aucune commande » : message et bouton Réessayer.
   *  La fiche PDF y sera jointe à la fin ; sans réception, le relais rattache la nuit. */
  async function recReceptionOdoo() {
    let liste;
    try { liste = (await attendre('Recherche de la commande dans Odoo…', () => api('rec_odoo', { fournisseur_id: R.fournisseur.id }))).receptions || []; }
    catch (e) { if (jeton) recSansCommande(true); return; }      // sans jeton : l'écran de connexion est déjà affiché
    R.odooListe = liste; garderRec();
    if (!liste.length) return recSansCommande(false);
    recChoixReception();
  }
  function recSansCommande(panne) {
    const garder = panne && R.picking, vide = !R.photos.length && !numsProduits().length;   // jamais effacer une fiche déjà remplie
    A.innerHTML = enteteRec() + `<div class="scr">${panne
      ? '<div class="alert bad"><b>Odoo ne répond pas.</b> La commande n’a pas pu être cherchée. Vérifie le réseau puis touche Réessayer.</div>'
      : `<div class="alert warn"><b>Aucune commande en attente</b> dans Odoo pour ${esc(R.fournisseur.nom)}. Vérifie le fournisseur ou appelle l’achat, puis cherche à nouveau.</div>`}
      <button class="btn grand" id="reessayer">${panne ? 'Réessayer' : 'Chercher à nouveau'}</button>
      ${vide ? '<button class="btn sec" id="autreF">Changer de fournisseur</button>' : ''}
      <button class="btn sec" id="sans">${garder ? 'Garder ' + esc(R.picking.name) : 'Continuer sans commande'}</button>
      ${garder ? '' : '<p class="mut centre">Sans commande, la fiche sera rattachée la nuit si c’est possible.</p>'}</div>`;
    retourAccueil();
    document.getElementById('reessayer').onclick = () => recReceptionOdoo();
    if (vide) document.getElementById('autreF').onclick = () => { R = null; garderRec(); recFournisseur(); };
    document.getElementById('sans').onclick = () => garder ? recAller() : choisirReception(null);
  }
  const nombre = (n) => Number(n).toLocaleString('fr-FR');
  const articleTexte = (a) => (a.ref ? a.ref + ' ' : '') + a.nom + (a.qte ? ' : ' + nombre(a.qte) + ' unités commandées' : '');
  function recChoixReception() {
    const liste = R.odooListe || [], une = liste.length === 1;
    const fr = (d) => d ? new Date(d).toLocaleDateString('fr-FR') : '';
    A.innerHTML = enteteRec() + `<div class="scr">${etape(1, une ? '<b>Commande trouvée dans Odoo.</b> Vérifie que c’est bien cette livraison, puis touche-la.'
        : '<b>' + liste.length + ' commandes trouvées dans Odoo.</b> Touche celle de cette livraison (compare les articles avec le BL).')}
      ${liste.map((x, i) => `<button class="c emp" data-i="${i}"><b>${x.origine ? 'Commande ' + esc(x.origine) : esc(x.name)}</b>
        <div class="mut">${x.origine ? 'Réception ' + esc(x.name) + ' · ' : ''}${x.validee ? 'Validée le ' + fr(x.validee) : 'Prévue le ' + fr(x.prevue)}</div>
        ${x.articles.slice(0, 6).map((a) => `<div>${esc(articleTexte(a))}</div>`).join('')}${x.articles.length > 6 ? `<div class="mut">et ${x.articles.length - 6} autre(s) article(s)</div>` : ''}</button>`).join('')}
      <button class="btn sec" id="aucune">${une ? 'Ce n’est pas cette livraison' : 'La livraison n’est pas dans la liste'}</button></div>`;
    retourAccueil();
    A.querySelectorAll('[data-i]').forEach((b) => b.onclick = () => choisirReception(liste[Number(b.dataset.i)]));
    document.getElementById('aucune').onclick = () => choisirReception(null);
  }
  /** Pose l'article dans la fiche (choisi dans la liste, ou proposé d'office depuis la commande). */
  const poserArticle = (n, a, auto) => { const v = R.produits[n] || {}, meme = String(v.pid || '') === String(a.id || a.pid);   // autre article : ses codes sont à biper à nouveau
    R.produits[n] = { ...v, codes: meme ? v.codes : undefined, colle: meme ? v.colle : undefined, pid: a.id || a.pid, ref: a.ref, nom: a.nom, pcb: a.pcb, upp: a.upp, alim: !!a.alim, att: a.att || '', libre: '', auto: !!auto }; };
  /** Articles de la commande pas encore dans la fiche (ref absente = ancien relais : on ne propose rien). */
  function resteCommande() {
    const pris = new Set(Object.values(R.produits || {}).map((x) => String(x.pid || '')));
    return ((R.picking || {}).articles || []).filter((a) => a.ref !== undefined && !pris.has(String(a.pid)));
  }
  function choisirReception(x) {
    R.picking = x; R.cmdVue = true; R.produits = R.produits || {};
    // Un article proposé par la commande précédente et pas touché disparaît avec elle.
    Object.keys(R.produits).forEach((n) => { const y = R.produits[n]; if (y.auto && !y.qte && !R.photos.some((p) => p.produit === Number(n))) delete R.produits[n]; });
    if (!numsProduits().length) { R.nbProduits = 1; const r = resteCommande(); if (r.length === 1) poserArticle(1, r[0], true); }
    garderRec(); recAller();
  }
  /** Produits saisis absents de la réception Odoo choisie (avertissement, ne bloque pas). */
  function horsReception() {
    if (!R.picking || !R.picking.articles) return [];
    const ok = new Set(R.picking.articles.map((a) => String(a.pid)));
    return numsProduits().map((n) => R.produits[n] || {}).filter((x) => x.pid && !ok.has(String(x.pid))).map((x) => x.ref || x.nom);
  }

  /** Étape 1 : le fournisseur. */
  function recFournisseur() {
    A.innerHTML = enteteRec('Nouvelle fiche') + `<div class="scr">${recRef.essai ? '<div class="alert warn">MODE ESSAI : la fiche est marquée ESSAI.</div>' : ''}
      ${etape(1, 'Choisis le fournisseur qui livre. Tape le début de son nom.')}
      <input class="in" id="q" placeholder="Nom du fournisseur" autocomplete="off"><div id="l"></div>
      <button class="btn sec" id="histRec">📜 Historique des réceptions</button></div>`;
    retourAccueil();
    document.getElementById('histRec').onclick = () => histoStock('reception', () => recFournisseur());
    const q = document.getElementById('q'), l = document.getElementById('l');
    const montrer = () => {
      const t = q.value.trim().toLowerCase(), res = recRef.fournisseurs.filter((f) => !t || f.nom.toLowerCase().includes(t)).slice(0, 40);
      l.innerHTML = res.length ? res.map((f) => `<button class="c emp" data-f="${f.id}"><b>${esc(f.nom)}</b></button>`).join('') : '<p class="mut centre">Aucun fournisseur ne correspond. Vérifie l\'orthographe.</p>';
      l.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => {
        const f = recRef.fournisseurs.find((x) => String(x.id) === b.dataset.f);
        const reponses = {}; lignesFiche().forEach((l) => { if ((l[3] || {}).defaut) reponses[l[0]] = { v: l[3].defaut }; });
        R = { id: nouvelId(), debut: new Date().toISOString(), fournisseur: f, reponses, photos: [], nbProduits: 1, produits: {}, aSignaler: false, remarque: '', picking: null, cmdVue: false };
        garderRec(); recReceptionOdoo();
      });
    };
    q.oninput = montrer; montrer();
  }

  /** Étape 3 : la fiche C / NC / N/A (après les produits). */
  function problemeFiche() {
    const ctx = ctxRec(), communes = recRef.fiche.actions.map((a) => a[0]);
    for (const l of lignesFiche()) {
      const [k, lib, , o = {}] = l, x = L.reponseLigne(l, R.reponses, ctx);
      if (x.auto) continue;
      if (!x.v) return { k, t: 'Réponds à : ' + lib };
      if (x.v !== 'NC') continue;
      const acts = L.actionsNC(x).filter((a) => communes.includes(a) || (o.fix || []).some((f) => f[0] === a));
      if (!acts.length) return { k, t: 'Dis ce que tu as fait pour : ' + lib };
      if (acts.includes('autre') && !(x.texte || '').trim()) return { k, t: 'Écris ce que tu as fait pour : ' + lib };
      if (o.nb && !(parseInt(x.nb, 10) >= 1)) return { k, t: 'Indique le nombre de cartons pour : ' + lib };
      if (o.parProduit) for (const n of numsProduits()) { const y = (x.bl || {})[n]; if (y === undefined || y === '' || !(Number(y) >= 0)) return { k, t: 'Produit ' + n + ' : indique les cartons inscrits sur le BL du fournisseur' }; }
    }
    return null;
  }
  function recFiche() {
    const F = recRef.fiche, ctx = ctxRec(), nums = numsProduits();
    const attendus = nums.map((n) => R.produits[n] || {}).filter((x) => x.alim);
    const ligneHtml = (l) => {
      const [k, lib, , o = {}] = l, eff = L.reponseLigne(l, R.reponses, ctx);
      if (eff.auto === 'si') return '';
      if (eff.auto === 'alim') return `<div class="q" id="q-${k}"><div class="q-lib">${esc(lib)}</div><div class="mut">N/A d’office : aucun article alimentaire dans cette réception.</div></div>`;
      const x = R.reponses[k] || {}, acts = L.actionsNC(x), choix = (o.fix || []).concat(F.actions);
      const sous = k === 'b1_cert' && attendus.length ? `<div class="mut">N° attendu (Odoo) : ${attendus.map((a) => `<b>${esc(a.ref)}</b> ${a.att ? esc(a.att) : '<span class="rouge">aucun n° dans Odoo</span>'}`).join(' · ')}</div>`
        : k === 'b1_qte' ? `<div class="mut">PCB attendu (Odoo) : ${nums.map((n) => { const y = R.produits[n] || {}; return `<b>${esc(y.ref || y.libre || '?')}</b> ${y.pcb ? y.pcb + ' u./carton' : 'PCB manquant'}`; }).join(' · ')}</div>` : '';
      return `<div class="q" id="q-${k}"><div class="q-lib">${esc(lib)}</div>${o.aide ? `<div class="mut">${esc(o.aide)}</div>` : ''}${sous}
        <div class="cnc">${[['C', 'C'], ['NC', 'NC'], ['NA', 'N/A']].map(([v, t]) => `<button data-k="${k}" data-v="${v}" class="${x.v === v ? 'on ' + v : ''}">${t}</button>`).join('')}</div>
        ${x.v === 'NC' ? `<div class="nc-act"><div class="mut">Ce que tu as fait (plusieurs choix possibles). L’acheteur est informé par le mail de la fiche.</div>
          <div class="chips">${choix.map(([a, t]) => `<button class="chip ${acts.includes(a) ? 'on' : ''}" data-ak="${k}" data-a="${a}">${esc(t)}</button>`).join('')}</div>
          ${acts.includes('autre') ? `<input class="in" data-txt="${k}" placeholder="Écris ce que tu as fait" value="${esc(x.texte || '')}">` : ''}
          ${o.nb ? `<label class="mut" for="nb-${k}">${esc(o.nb)} (sur ${ctx.cartons || '?'} cartons reçus)</label><input class="in" id="nb-${k}" data-nb="${k}" type="number" inputmode="numeric" min="1" step="1" value="${esc(x.nb || '')}">` : ''}
          ${o.parProduit ? nums.map((n) => { const y = R.produits[n] || {}, c = colisageProduit(n); return `<label class="mut" for="bl-${k}-${n}">Produit ${n} <b>${esc(y.ref || y.libre || '')}</b> : cartons sur le BL du fournisseur (reçus : ${c && c.cartons !== null ? c.cartons : '?'})</label><input class="in" id="bl-${k}-${n}" data-bl="${k}" data-n="${n}" type="number" inputmode="numeric" min="0" step="1" value="${esc((x.bl || {})[n] === undefined ? '' : x.bl[n])}">`; }).join('') : ''}
          ${o.nb ? '' : `<div class="mut">${L.corrigeSurPlace(l, x) ? 'Corrigé sur place : la moitié des points perdus.' : 'Non corrigé sur place : tous les points perdus.'}</div>`}</div>` : ''}</div>`;
    };
    A.innerHTML = enteteRec() + `<div class="scr">${etape(3, 'Pour chaque point, touche <b>C</b> (conforme), <b>NC</b> (non conforme) ou <b>N/A</b> (ne s’applique pas). Si NC, dis ce que tu as fait.')}
      ${F.blocs.map((b) => `<div class="c"><h3>${esc(b.titre)}</h3><p class="mut">${esc(b.aide)}</p>${b.lignes.map(ligneHtml).join('')}</div>`).join('')}
      <div id="err"></div><div class="g2"><button class="btn sec" id="prec">Retour</button><button class="btn" id="suiv">Suivant : documents</button></div></div>`;
    retourAccueil();
    const refaire = () => { garderRec(); const y = scrollY; recFiche(); scrollTo(0, y); };
    A.querySelectorAll('[data-v]').forEach((b) => b.onclick = () => { const k = b.dataset.k; R.reponses[k] = b.dataset.v === 'NC' ? { ...(R.reponses[k] || {}), v: 'NC' } : { v: b.dataset.v }; refaire(); });
    A.querySelectorAll('[data-ak]').forEach((b) => b.onclick = () => {
      const x = R.reponses[b.dataset.ak], l = L.actionsNC(x), a = b.dataset.a;
      x.actions = l.includes(a) ? l.filter((y) => y !== a) : l.concat([a]); delete x.action; refaire();
    });
    A.querySelectorAll('[data-txt]').forEach((x) => x.oninput = () => { R.reponses[x.dataset.txt].texte = x.value; garderRec(); });
    A.querySelectorAll('[data-nb]').forEach((x) => x.oninput = () => { R.reponses[x.dataset.nb].nb = x.value.replace(/[^\d]/g, ''); garderRec(); });
    A.querySelectorAll('[data-bl]').forEach((x) => x.oninput = () => { const y = R.reponses[x.dataset.bl]; y.bl = { ...(y.bl || {}), [x.dataset.n]: x.value.replace(/[^\d]/g, '') }; garderRec(); });
    document.getElementById('prec').onclick = recProduits;
    document.getElementById('suiv').onclick = () => {
      const pb = problemeFiche();
      if (pb) { bipAlerte(); document.getElementById('err').innerHTML = `<div class="alert bad">${esc(pb.t)}</div>`; const e = document.getElementById('q-' + pb.k); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
      recDocs();
    };
  }

  /* Photos : prise avec l'appareil photo du téléphone, réduite (~200 Ko), envoyée tout de suite ; on garde une miniature. */
  // Un seul champ « fichier » gardé dans la page : sur Android, un champ créé à la volée et non attaché
  // peut être perdu pendant que l'appareil photo est ouvert, et « Utiliser » ne fait alors plus rien.
  let champPhoto = null, attentePhoto = null;
  function choisirPhoto() {
    if (!champPhoto) {
      champPhoto = document.createElement('input'); champPhoto.type = 'file'; champPhoto.accept = 'image/*';
      champPhoto.setAttribute('capture', 'environment'); champPhoto.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px;opacity:0';
      document.body.append(champPhoto);
      const rendre = () => { const f = champPhoto.files && champPhoto.files[0]; if (attentePhoto && f) { const ok = attentePhoto; attentePhoto = null; ok(f); } };
      champPhoto.addEventListener('change', rendre); champPhoto.addEventListener('input', rendre);
    }
    if (attentePhoto) attentePhoto(null);
    champPhoto.value = '';
    return new Promise((ok) => { attentePhoto = ok; champPhoto.click(); });
  }
  async function reduire(fichier, max, qualite) {
    const img = await createImageBitmap(fichier);
    const e = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = Math.round(img.width * e); c.height = Math.round(img.height * e);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', qualite);
  }
  async function prendrePhoto(type, produit) {
    const f = await choisirPhoto(); if (!f) return null;
    activite();
    try {
      return await attendre('Envoi de la photo…', async () => {
        const grande = await reduire(f, type === 'doc' ? 1800 : 1400, 0.72), mini = await reduire(f, 220, 0.6);
        let r; try { r = await api('rec_photo', { rec_id: R.id, type, data: grande }); } catch (e) { r = await api('rec_photo', { rec_id: R.id, type, data: grande }); }
        const p = { id: r.id, type, produit: type === 'doc' ? 0 : produit, mini };
        R.photos.push(p); garderRec(); bipOk(); return p;
      });
    } catch (e) { bipAlerte(); alert('Photo non envoyée : ' + e.message + '. Vérifie le réseau et recommence.'); return null; }
  }
  const vig = (p, attr) => `<button class="ph" ${attr}><img src="${p.mini}" alt=""></button>`;

  /** Étape 3 : documents (facture, BL). */
  function recDocs() {
    const docs = R.photos.filter((p) => p.type === 'doc');
    A.innerHTML = enteteRec() + `<div class="scr">${etape(4, 'Prends en photo la <b>facture</b> et le <b>BL du fournisseur</b>. Une photo par page, bien à plat et lisible.')}
      <div class="c"><h3>Documents (${docs.length})</h3><div class="phs">${docs.map((p) => vig(p, `data-id="${p.id}"`)).join('')}
        <button class="ph ajout" id="aj">📷<small>Ajouter une page</small></button></div></div>
      <div id="err"></div><div class="g2"><button class="btn sec" id="prec">Retour</button><button class="btn" id="suiv">Suivant : vérifier</button></div></div>`;
    retourAccueil();
    document.getElementById('aj').onclick = async () => { if (await prendrePhoto('doc')) recDocs(); };
    A.querySelectorAll('[data-id]').forEach((b) => b.onclick = () => editerPhoto(b.dataset.id, recDocs));
    document.getElementById('prec').onclick = recFiche;
    document.getElementById('suiv').onclick = () => {
      if (!docs.length) { bipAlerte(); document.getElementById('err').innerHTML = '<div class="alert bad">Prends au moins une photo de la facture ou du BL.</div>'; return; }
      recRevue();
    };
  }

  const SLOTS = [['etiquette', 'Étiquette', 'l\'étiquette du carton'], ['produit', 'Produit', 'le produit, carton ouvert'], ['palette', 'Palette', 'la palette avec son étiquette EJEM']];
  /** Étape 2 : pour chaque produit, l'article Odoo, la quantité en unités et 3 photos. */
  function recProduits() {
    R.produits = R.produits || {};
    const n = Math.max(R.nbProduits || 1, ...R.photos.filter((p) => p.type !== 'doc').map((p) => p.produit), ...Object.keys(R.produits).map(Number));
    R.nbProduits = n;
    let html = '';
    const cmd = {}, reste = resteCommande();
    ((R.picking || {}).articles || []).forEach((a) => { cmd[a.pid] = a.qte; });
    for (let i = 1; i <= n; i++) {
      const x = R.produits[i] || {}, c = colisageProduit(i);
      const art = x.pid ? `<b>${esc(x.ref)}</b> ${esc(x.nom)}` : x.libre ? `<b class="rouge">${esc(x.libre)}</b> <small>(introuvable dans Odoo)</small>` : '';
      html += `<div class="c"><h3>Produit ${i}</h3>
        <button class="btn sec art" data-art="${i}">${art || '🔎 Choisir l\'article Odoo'}</button>
        ${cmd[x.pid] ? `<div class="mut">Commandé : ${nombre(cmd[x.pid])} unités. Compte ce qui est vraiment arrivé.</div>` : ''}
        <label class="mut" for="qte-${i}">Quantité totale reçue (en unités)</label>
        <input class="in" id="qte-${i}" data-qte="${i}" type="number" inputmode="numeric" min="1" step="1" placeholder="Ex. 45000" value="${esc(x.qte || '')}">
        <div class="colis" id="col-${i}">${colisHtml(c)}</div>
        <div class="phs">${SLOTS.map(([t, lib]) => {
          const p = R.photos.find((y) => y.type === t && y.produit === i), oblig = t !== 'palette' || (c && c.palettes >= 1);
          return p ? `<div class="slot">${vig(p, `data-id="${p.id}"`)}<small>${lib} ✓</small></div>` : `<div class="slot"><button class="ph ajout" data-t="${t}" data-n="${i}">📷</button><small>${lib}${t === 'palette' ? (oblig ? ' (obligatoire)' : ' (si palette)') : ''}</small></div>`;
        }).join('')}</div><div data-cb="${i}">${codesHtml(i)}</div></div>`;
    }
    A.innerHTML = enteteRec() + `<div class="scr">${etape(2, 'Pour <b>chaque produit</b> reçu : 1. choisis l\'<b>article Odoo</b>, 2. tape la <b>quantité totale en unités</b> (l\'appli calcule les cartons et les palettes), 3. prends les photos : étiquette du carton, produit (carton ouvert), et la palette avec son étiquette EJEM s\'il y a au moins une palette, 4. <b>bipe le code-barres</b> d\'un carton, puis de la palette s\'il y en a une.')}
      ${R.picking ? `<div class="mut">Commande <b>${esc(R.picking.origine || R.picking.name)}</b></div>` : ''}
      ${html}${reste.length ? `<div class="c"><h3>Dans la commande, pas encore dans la fiche</h3><div class="mut">Touche un article s’il est arrivé. Laisse les autres.</div>
        ${reste.map((a, i) => `<button class="c emp" data-cmd="${i}">${esc(articleTexte(a))}</button>`).join('')}</div>` : ''}<div id="bilanCb">${bilanCodes()}</div><button class="btn sec grand" id="plus">+ Produit suivant</button>
      <div id="err"></div><button class="btn grand" id="suiv">Suivant : contrôles</button></div>`;
    retourAccueil();
    const garderY = (f) => { const y = scrollY; f(); scrollTo(0, y); };
    A.querySelectorAll('[data-t]').forEach((b) => b.onclick = async () => { if (await prendrePhoto(b.dataset.t, Number(b.dataset.n))) garderY(recProduits); });
    A.querySelectorAll('[data-id]').forEach((b) => b.onclick = () => editerPhoto(b.dataset.id, recProduits));
    A.querySelectorAll('[data-art]').forEach((b) => b.onclick = () => choisirArticle(Number(b.dataset.art)));
    A.querySelectorAll('[data-qte]').forEach((x) => {
      x.oninput = () => { const i = Number(x.dataset.qte); R.produits[i] = { ...(R.produits[i] || {}), qte: x.value.replace(/[^\d]/g, '') }; garderRec(); document.getElementById('col-' + i).innerHTML = colisHtml(colisageProduit(i)); montrerCodes(); };
      x.onchange = () => garderY(recProduits);   // la photo palette peut devenir obligatoire
    });
    montrerCodes(); chargerCodes();
    A.querySelectorAll('[data-cmd]').forEach((b) => b.onclick = () => {
      let i = 1; while (((R.produits[i] || {}).pid) || (R.produits[i] || {}).libre) i++;      // première case sans article
      poserArticle(i, reste[Number(b.dataset.cmd)]); R.nbProduits = Math.max(n, i); garderRec(); garderY(recProduits);
    });
    document.getElementById('plus').onclick = () => {
      const x = R.produits[n] || {}, vide = !R.photos.some((p) => p.produit === n && p.type !== 'doc') && !x.pid && !x.libre;
      if (vide) { bipAlerte(); document.getElementById('err').innerHTML = `<div class="alert warn">Remplis d'abord le produit ${n}.</div>`; return; }
      R.nbProduits = n + 1; garderRec(); recProduits(); scrollTo(0, document.body.scrollHeight);
    };
    document.getElementById('suiv').onclick = () => {
      const pb = produitsIncomplets(true);
      if (pb) { bipAlerte(); document.getElementById('err').innerHTML = `<div class="alert bad">${esc(pb)}</div>`; return; }
      recFiche();
    };
  }
  /* Codes-barres prouvés (choix de Fares, 28/12/2026) : un bip carton et un bip palette par produit, contrôlés avec les codes d'Odoo.
     Obligatoire depuis la 7.1 : sans bip, il faut choisir un motif (x.sans), écrit dans la fiche et le mail ; il ne rapporte pas le point. */
  const NOMS_CB = { carton: 'Carton', palette: 'Palette' };
  /** { att, manque, ok } d'un produit ; null tant que l'article, la quantité ou les codes d'Odoo ne sont pas connus. */
  function codesProduit(n) {
    const x = R.produits[n] || {}, c = colisageProduit(n), codes = (recRef.codes || {})[x.pid];
    if (!x.pid || !c || !codes) return null;
    const r = L.codesAttendus(c, codes); r.ok = r.att.filter((k) => (x.codes || {})[k]); r.sans = r.att.filter((k) => !r.ok.includes(k) && L.SANS_BIP[(x.sans || {})[k]]); r.palette = c.palettes >= 1; return r;
  }
  function codesHtml(n) {
    const x = R.produits[n] || {}, r = codesProduit(n), titre = '<h3 class="cbt">Codes-barres</h3>';
    if (!x.pid || !(Number(x.qte) > 0)) return '';
    if (!r) return titre + (recRef.codesErr ? '<div class="alert warn">Les codes d’Odoo ne sont pas lus. <button class="lien" data-recode="1">Réessayer</button></div>' : '<p class="mut">Lecture des codes dans Odoo…</p>');
    if (!r.att.length && !r.manque.length) return '';
    return titre + (r.att.length ? `<div class="g2">${r.att.map((k) => r.ok.includes(k) ? `<div class="btn vertbtn fait">✓ ${NOMS_CB[k]}<small>Bon code</small></div>` : `<button class="btn${r.sans.includes(k) ? ' sec' : ''}" data-bip="${k}" data-n="${n}">📷 ${NOMS_CB[k]}<small>${r.sans.includes(k) ? 'Pas bipé : ' + esc(L.SANS_BIP[x.sans[k]]) : 'À biper'}</small></button>`).join('')}</div>` : '') +
      ((x.colle || []).some((k) => r.ok.includes(k)) ? '<div class="mut">Étiquette EJEM collée par le dépôt : elle compte autant que celle du fournisseur.</div>' : '') +
      (r.att.length && !r.palette ? '<div class="mut">Pas de palette complète : un seul code à biper.</div>' : '') +
      (r.manque.length ? `<div class="alert warn"><b>Pas encore de code ${r.manque.join(' ni ')} dans Odoo.</b> C’est signalé au bureau. Tu ne perds aucun point.</div>` : '');
  }
  function bilanCodes() {
    const l = numsProduits().map(codesProduit).filter(Boolean), att = l.reduce((s, r) => s + r.att.length, 0), ok = l.reduce((s, r) => s + r.ok.length, 0), motifs = l.reduce((s, r) => s + r.sans.length, 0), reste = att - ok - motifs;
    if (!att) return '';
    return `<div class="alert ${ok === att ? 'ok' : 'info'}"><b>Codes-barres prouvés : ${ok} sur ${att}</b><br>${ok === att ? 'Bravo, la qualité de cette réception est à 100 %.' : (reste ? 'Encore ' + reste + ' à biper avant de continuer. ' : motifs + ' sans bip, avec un motif. ') + 'Chaque code prouvé fait monter le score Réception.'}</div>`;
  }
  /** Redessine seulement les blocs « Codes-barres » (la quantité en cours de frappe n'est pas touchée). */
  function montrerCodes() {
    A.querySelectorAll('[data-cb]').forEach((z) => { z.innerHTML = codesHtml(Number(z.dataset.cb)); });
    const b = document.getElementById('bilanCb'); if (b) b.innerHTML = bilanCodes();
    A.querySelectorAll('[data-bip]').forEach((x) => x.onclick = () => ecranBip(Number(x.dataset.n), x.dataset.bip));
    A.querySelectorAll('[data-recode]').forEach((x) => x.onclick = () => { recRef.codesErr = false; montrerCodes(); chargerCodes(); });
  }
  async function chargerCodes() {
    recRef.codes = recRef.codes || {};
    const pids = [...new Set(Object.keys(R.produits).map((k) => (R.produits[k] || {}).pid).filter((p) => p && !recRef.codes[p]))];
    if (!pids.length || recRef.codesErr || recRef.codesLit) return;
    recRef.codesLit = true;
    try { const r = await api('rec_codes', { pids }); pids.forEach((p) => { recRef.codes[p] = r.codes[p] || { carton: [], palette: [] }; }); }
    catch (e) { recRef.codesErr = true; }
    recRef.codesLit = false;
    if (R && document.querySelector('[data-cb]')) { montrerCodes(); chargerCodes(); }   // un article a pu être ajouté pendant la lecture
  }
  /** Biper le code d'un carton ou d'une palette : le bon code revient tout seul à la fiche. */
  function ecranBip(n, k) {
    const x = R.produits[n], codes = recRef.codes[x.pid], autre = k === 'carton' ? 'palette' : 'carton', y0 = scrollY; let colle = false, dernier = '', quand = 0;
    A.innerHTML = entete('Code-barres ' + k, x.ref, '<button id="ret">Retour</button>') +
      `<div class="scr"><div class="consigne"><span>${esc(x.nom || x.ref)}</span>${k === 'carton' ? 'Bipe le code-barres d’un carton de ce produit.' : 'Bipe l’étiquette de la palette de ce produit.'}</div>
      ${camera('plein')}
      <div id="msg"></div><button class="btn sec grand" id="pasCode">Pas de code-barres</button>
      <div class="c"><label class="mut" for="cv">Code illisible ? Tape-le :</label><div class="g2"><input class="in" id="cv" autocomplete="off" placeholder="Code-barres"><button class="btn" id="go">Vérifier</button></div></div>
      <div id="sansBip"><button class="lien" id="impossible">Impossible de biper</button></div></div>`;
    scrollTo(0, 0);
    const msg = (t, h) => { const z = document.getElementById('msg'); if (z) z.innerHTML = `<div class="alert ${t}">${h}</div>`; };
    const retour = () => { arreterCamera(); recProduits(); scrollTo(0, y0); };
    const lu = (code, tape) => {
      const t = Date.now(); if (!tape && code === dernier && t - quand < 3000) return;
      dernier = code; quand = t; activite();
      const est = (l) => l.some((c) => L.norm(c) === L.norm(code));
      if (est(codes[k])) {
        x.codes = { ...(x.codes || {}), [k]: String(code).trim() }; if (x.sans) delete x.sans[k]; x.colle = (x.colle || []).filter((c) => c !== k).concat(colle ? [k] : []);
        garderRec(); bipOk(); return retour();
      }
      bipAlerte();
      msg('bad', est(codes[autre]) ? `<b>C’est le code ${autre === 'carton' ? 'du carton' : 'de la palette'}.</b><br>${k === 'carton' ? 'Bipe un carton.' : 'Bipe l’étiquette de la palette.'}`
        : '<b>Ce n’est pas le code de cet article.</b><br>Vérifie ' + (k === 'carton' ? 'le carton' : 'la palette') + ', puis bipe à nouveau. Si l’étiquette est fausse, colle l’étiquette EJEM.');
    };
    document.getElementById('ret').onclick = retour;
    document.getElementById('impossible').onclick = () => {
      const z = document.getElementById('sansBip');
      z.innerHTML = `<div class="c"><h3>Pourquoi ?</h3><div class="mut">Le motif est écrit dans la fiche. Le point n’est pas gagné.</div>${Object.keys(L.SANS_BIP).map((m) => `<button class="btn sec grand" data-sans="${m}">${esc(L.SANS_BIP[m])}</button>`).join('')}</div>`;
      z.querySelectorAll('[data-sans]').forEach((b) => b.onclick = () => { x.sans = { ...(x.sans || {}), [k]: b.dataset.sans }; garderRec(); retour(); });
      z.scrollIntoView({ block: 'end' });
    };
    document.getElementById('pasCode').onclick = (e) => { colle = true; e.target.remove(); msg('warn', '<b>Colle l’étiquette EJEM, puis bipe-la.</b><br>Le point est gagné quand le code est lu.'); };
    const go = () => { const v = document.getElementById('cv').value.trim(); if (v) lu(v, true); };
    document.getElementById('go').onclick = go; document.getElementById('cv').onkeydown = (e) => { if (e.key === 'Enter') go(); };
    demarrerCamera(document.getElementById('video'), (code) => lu(code));
  }
  function colisHtml(c) {
    if (!c) return '';
    return `${L.texteColisage(c) ? `<b>= ${esc(L.texteColisage(c))}</b>` : ''}${c.alertes.map((a) => `<div class="rouge">⚠ ${esc(a)}</div>`).join('')}`;
  }
  /** Numéros des produits commencés (photo, article ou quantité). */
  function numsProduits() {
    const s = new Set(R.photos.filter((p) => p.type !== 'doc').map((p) => p.produit));
    Object.keys(R.produits || {}).forEach((k) => { const x = R.produits[k]; if (x && (x.pid || x.libre || x.qte)) s.add(Number(k)); });
    return [...s].sort((a, b) => a - b);
  }
  /** Ce qui manque dans les produits. `etape2` : les codes d'Odoo doivent être lus ; ailleurs, s'ils ne le sont pas, c'est le relais qui contrôle. */
  function produitsIncomplets(etape2) {
    const nums = numsProduits();
    if (!nums.length) return 'Remplis au moins un produit.';
    for (const n of nums) {
      const x = R.produits[n] || {};
      if (!x.pid && !x.libre) return 'Produit ' + n + ' : choisis l\'article Odoo.';
      if (!(Number(x.qte) > 0)) return 'Produit ' + n + ' : tape la quantité totale reçue, en unités.';
      for (const [t, lib] of SLOTS.slice(0, 2)) if (!R.photos.some((p) => p.produit === n && p.type === t)) return 'Produit ' + n + ' : il manque la photo « ' + lib + ' ».';
      const c = colisageProduit(n);
      if (c && c.palettes >= 1 && !R.photos.some((p) => p.produit === n && p.type === 'palette')) return 'Produit ' + n + ' : il manque la photo de la palette (' + c.palettes + ' palette(s) d\'après Odoo).';
      if (!x.pid) continue;
      const cb = codesProduit(n);
      if (!cb) { if (etape2) return 'Produit ' + n + ' : attends la lecture des codes-barres, ou touche « Réessayer ».'; continue; }
      const k = cb.att.find((t) => !cb.ok.includes(t) && !cb.sans.includes(t));
      if (k) return 'Produit ' + n + ' : bipe le code-barres ' + (k === 'carton' ? 'd\'un carton' : 'de la palette') + ' (sous les photos).';
    }
    return '';
  }

  /** Choix de l'article : d'abord ceux déjà reçus de ce fournisseur, puis tout le catalogue, sinon code écrit à la main. */
  async function choisirArticle(n) {
    recRef.prods = recRef.prods || {};
    const fid = R.fournisseur.id;
    if (!recRef.prods[fid]) {
      try { recRef.prods[fid] = (await attendre('Articles du fournisseur…', () => api('rec_produits', { fournisseur_id: fid }))).produits; }
      catch (e) { recRef.prods[fid] = []; }
    }
    const f = document.createElement('div'); f.className = 'modal';
    f.innerHTML = `<div class="boite liste"><b>Produit ${n} : quel article ?</b>
      <input class="in" id="qa" placeholder="Code ou nom de l'article" autocomplete="off"><div id="la"></div>
      <button class="lien" id="ann">Annuler</button></div>`;
    document.body.append(f);
    const qa = f.querySelector('#qa'), la = f.querySelector('#la');
    const choisir = (a) => { poserArticle(n, a); garderRec(); f.remove(); const y = scrollY; recProduits(); scrollTo(0, y); };
    const ligne = (a) => `<button class="c emp" data-a="${a.id}"><b>${esc(a.ref || '—')}</b> <span>${esc(a.nom)}</span><small class="mut">${a.pcb ? 'PCB ' + a.pcb : 'PCB manquant'}${a.upp ? ' · ' + a.upp + ' u/palette' : ''}</small></button>`;
    let catalogue = [], cherche = '', enCours = false, minuteur = null;
    const chercher = async () => {
      const t = qa.value.trim();
      if (t.length < 2 || t === cherche) return;
      enCours = true; montrer();
      let l = [];
      try { l = (await api('rec_chercher', { t })).produits; } catch (e) { l = []; }
      if (qa.value.trim() !== t) return;            // le magasinier a continué de taper
      catalogue = l; cherche = t; enCours = false;
      montrer();
    };
    const montrer = () => {
      const brut = qa.value.trim(), s = brut.toLowerCase(), loc = recRef.prods[fid].filter((a) => !s || (a.ref + ' ' + a.nom).toLowerCase().includes(s)).slice(0, 40);
      const fait = cherche === brut && !enCours, cat = catalogue.filter((a) => !loc.some((b) => b.id === a.id));
      la.innerHTML = (loc.length ? `<p class="mut">Déjà reçus de ${esc(R.fournisseur.nom)} :</p>${loc.map(ligne).join('')}` : `<p class="mut">${recRef.prods[fid].length ? 'Aucun article de ce fournisseur ne correspond.' : 'Aucun article déjà reçu de ce fournisseur.'}</p>`) +
        (brut.length < 2 ? '<p class="mut">Tape au moins 2 lettres ou chiffres : la recherche se fait aussi dans tout le catalogue.</p>'
          : !fait ? '<p class="mut">🔎 Recherche dans tout le catalogue…</p>'
          : cat.length ? `<p class="mut">Tout le catalogue :</p>${cat.map(ligne).join('')}`
          : catalogue.length ? '' : `<div class="alert warn">Rien trouvé dans tout le catalogue pour « ${esc(brut)} ». Essaie un autre mot (ex. seulement le code, ou « sac frite brun »).</div>
            <button class="btn sec" id="lib">Introuvable dans Odoo : garder le code « ${esc(brut)} »</button>`);
      la.querySelectorAll('[data-a]').forEach((b) => b.onclick = () => choisir(recRef.prods[fid].concat(catalogue).find((a) => String(a.id) === b.dataset.a)));
      const lib = la.querySelector('#lib');
      if (lib) lib.onclick = () => { R.produits[n] = { ...(R.produits[n] || {}), codes: undefined, colle: undefined, pid: '', ref: '', nom: '', pcb: 0, upp: 0, alim: false, att: '', libre: brut.slice(0, 60) }; garderRec(); f.remove(); recProduits(); };
    };
    qa.oninput = () => { clearTimeout(minuteur); if (qa.value.trim() !== cherche) { catalogue = []; cherche = ''; } montrer(); minuteur = setTimeout(chercher, 450); };
    f.querySelector('#ann').onclick = () => f.remove();
    montrer(); qa.focus();
  }

  /** Touche une photo : la refaire ou la supprimer. */
  function editerPhoto(id, suite) {
    const p = R.photos.find((x) => x.id === id); if (!p) return suite();
    const f = document.createElement('div'); f.className = 'modal';
    f.innerHTML = `<div class="boite"><img src="${p.mini}" style="width:100%;max-height:45dvh;object-fit:contain;border-radius:8px" alt="">
      <button class="btn" id="refaire">📷 Refaire la photo</button><button class="btn sec" id="suppr" style="color:var(--bad);border-color:var(--bad)">Supprimer</button><button class="lien" id="ann">Annuler</button></div>`;
    document.body.append(f);
    const enlever = () => { R.photos = R.photos.filter((x) => x.id !== id); garderRec(); };
    f.querySelector('#ann').onclick = () => f.remove();
    f.querySelector('#suppr').onclick = () => { enlever(); f.remove(); suite(); };
    f.querySelector('#refaire').onclick = async () => { f.remove(); const n = await prendrePhoto(p.type, p.produit); if (n) enlever(); suite(); };
  }

  /** Étapes 5 et 6 : tout vérifier, signaler, valider. */
  function recRevue() {
    const F = recRef.fiche, nc = [];
    const ctx = ctxRec(); lignesFiche().forEach((l) => { const x = L.reponseLigne(l, R.reponses, ctx); if (x.v === 'NC') nc.push(l[1] + ' (−' + String(L.perteLigne(l, x, ctx)).replace('.', ',') + ')'); });
    const docs = R.photos.filter((p) => p.type === 'doc');
    const nums = numsProduits(), sc = scoreRec();
    A.innerHTML = enteteRec() + `<div class="scr">${etape(5, 'Vérifie tout. <b>Touche une photo</b> pour la refaire ou la supprimer.')}
      <div class="c"><div class="row"><b>${esc(R.fournisseur.nom)}</b><button class="lien" id="fiche">Modifier la fiche</button></div>
        <div class="row"><span class="mut">Réception Odoo : <b>${R.picking ? esc(R.picking.name) : 'aucune (rattachement automatique la nuit)'}</b></span><button class="lien" id="chgRec">${R.picking ? 'Changer' : 'Chercher'}</button></div>
        ${horsReception().length ? `<div class="alert warn">Pas dans la réception ${esc(R.picking.name)} : ${esc(horsReception().join(', '))}. Vérifie l'article ou la réception choisie.</div>` : ''}
        <div class="score" style="color:${COUL[sc.couleur]}">Score ${pctFr(sc.pct)} <small>(${sc.pts}/${sc.max} points)</small></div>
        <div class="mut">${nc.length ? `<span class="rouge">${nc.length} point(s) NC</span> : ${esc(nc.join(', '))}` : 'Tous les points sont C ou N/A.'}</div></div>
      <div class="c"><div class="row"><h3>Documents (${docs.length})</h3><button class="lien" id="docs">Ajouter</button></div><div class="phs">${docs.map((p) => vig(p, `data-id="${p.id}"`)).join('')}</div></div>
      ${nums.map((n) => { const x = R.produits[n] || {}, c = colisageProduit(n); return `<div class="c"><h3>Produit ${n} : ${esc(x.pid ? x.ref : x.libre || '?')}</h3>
        <div class="mut">${esc(x.nom || '')}${x.qte ? ' · ' + esc(x.qte) + ' unités' : ''}</div><div class="colis">${colisHtml(c)}</div><div class="phs">${R.photos.filter((p) => p.produit === n && p.type !== 'doc').map((p) => vig(p, `data-id="${p.id}"`)).join('')}</div></div>`; }).join('')}
      ${bilanCodes()}<button class="lien" id="prods">Ajouter ou compléter un produit</button>
      ${etape(6, 'Si un problème n\'est pas dans la fiche (odeur, nuisibles, produit inconnu…), coche la case et écris-le. Puis valide.')}
      <div class="c"><label class="motif"><input type="checkbox" id="sig" ${R.aSignaler ? 'checked' : ''}> À signaler à l'achat</label>
        <textarea class="in" id="rem" rows="3" placeholder="${R.aSignaler ? 'Écris ce qu\'il faut signaler (obligatoire)' : 'Remarque (facultatif)'}">${esc(R.remarque || '')}</textarea></div>
      <div id="err"></div><button class="btn grand" id="valider">✓ Valider la réception</button>
      <button class="btn grand rougebtn" id="aqRec">⚠ Alerte qualité</button><p class="mut centre">Pour un défaut grave à signaler tout de suite (la fiche reste en cours).</p></div>`;
    retourAccueil();
    A.querySelectorAll('[data-id]').forEach((b) => b.onclick = () => editerPhoto(b.dataset.id, recRevue));
    document.getElementById('fiche').onclick = recFiche;
    document.getElementById('chgRec').onclick = () => recReceptionOdoo();
    document.getElementById('aqRec').onclick = () => { garderRec(); alerteQualite(R); };
    document.getElementById('docs').onclick = recDocs;
    document.getElementById('prods').onclick = recProduits;
    document.getElementById('sig').onchange = (e) => { R.aSignaler = e.target.checked; R.remarque = document.getElementById('rem').value; garderRec(); const y = scrollY; recRevue(); scrollTo(0, y); };
    document.getElementById('rem').oninput = (e) => { R.remarque = e.target.value; garderRec(); };
    document.getElementById('valider').onclick = () => {
      const pf = problemeFiche(), pb = !docs.length ? 'Prends au moins une photo de la facture ou du BL.' : produitsIncomplets() || (pf && pf.t) || (R.aSignaler && !(R.remarque || '').trim() ? 'Écris ce qu\'il faut signaler à l\'achat.' : '');
      if (pb) { bipAlerte(); document.getElementById('err').innerHTML = `<div class="alert bad">${esc(pb)}</div>`; return; }
      recEnvoyer();
    };
  }

  async function recEnvoyer() {
    let r;
    try {
      const produits = {}; numsProduits().forEach((n) => { const x = R.produits[n] || {}; produits[n] = { pid: x.pid || '', libre: x.libre || '', qte: x.qte, codes: x.codes || {}, colle: x.colle || [], sans: x.sans || {} }; });
      r = await attendre('Création de la fiche et envoi du mail…', () => api('rec_terminer', { rec_id: R.id, debut: R.debut, fournisseur: R.fournisseur, reponses: R.reponses,
        produits, picking_id: R.picking ? R.picking.id : '', aSignaler: !!R.aSignaler, remarque: R.remarque, photos: R.photos.map(({ id, type, produit }) => ({ id, type, produit })) }));
    } catch (e) { bipAlerte(); alert('Envoi impossible : ' + e.message + '. Rien n\'est perdu, réessaie.'); return recRevue(); }
    const fournisseur = R.fournisseur.nom; R = null; garderRec();
    const top = r.couleur === 'vert' && !r.signale;
    fete(top ? 'Réception conforme, ouppiiii !' : 'Réception terminée, merci !', 'Score ' + pctFr(r.score) + (r.signale ? ' · l\'achat est prévenu' : ''));
    A.innerHTML = entete('Réception terminée', fournisseur) +
      `<div class="scr"><div class="c centre">${jauge(r.score, null, COUL[r.couleur || 'gris'])}
        <b>${esc(fournisseur)}</b><div class="mut">Score ${pctFr(r.score)} (${esc(r.points || '')} points)${r.signale ? ' · signalé à l\'achat' : ''}</div>
        ${r.reception ? `<div class="mut">Fiche jointe à la réception Odoo <b>${esc(r.reception)}</b></div>` : ''}
        ${r.alertes ? `<div class="rouge">${r.alertes} info(s) Odoo à corriger signalée(s) à l'achat</div>` : ''}</div>
        ${r.erreur ? `<div class="alert warn">Attention : ${esc(r.erreur)}</div>` : '<p class="mut centre">La fiche PDF a été envoyée par mail au dépôt et aux emballages.</p>'}
        <button class="btn grand" id="autre">Nouvelle réception</button><button class="btn sec" id="acc">Accueil</button></div>`;
    document.getElementById('autre').onclick = () => receptionDebut();
    document.getElementById('acc').onclick = () => accueil();
  }

  /* ---------- Alerte qualité (bouton rouge, choix de Fares 20/12/2026) ---------- */
  // Le dépôt n'ouvre jamais de ticket : il signale ici. En mode RÉEL l'appli crée l'alerte dans Odoo (étape « Signalée par le dépôt »),
  // l'acheteuse la valide ou la rejette. Photos réduites sur le téléphone (3 au plus, ~200 Ko chacune).
  const AQ_DEFAUTS = ['Déformé / cassé', 'Percé / fuite', 'Fermeture / couvercle', 'Quantité manquante', 'Mauvais article', 'Impression / étiquette', 'Sale / odeur / corps étranger', 'Abîmé au transport', 'Autre'];
  // Précisions et emplacements : tout en QCM (choix de Fares, 25/12/2026), « Autre » ouvre un champ. Mêmes listes dans relais/AlerteQualite.gs.
  const AQ_PRECISIONS = {
    'Déformé / cassé': ['Produit déformé', 'Produit cassé', 'Carton écrasé', 'Palette effondrée'],
    'Percé / fuite': ['Trou visible', 'Fuite au fond', 'Soudure ouverte', 'Film déchiré'],
    'Fermeture / couvercle': ['Ne ferme pas', 'S’ouvre tout seul', 'Mauvaise taille', 'Couvercle absent'],
    'Quantité manquante': ['Carton incomplet', 'Sachet incomplet', 'Carton entier manquant', 'Palette incomplète'],
    'Mauvais article': ['Autre référence dans le carton', 'Mauvaise taille', 'Mauvaise couleur', 'Articles mélangés'],
    'Impression / étiquette': ['Étiquette absente', 'Étiquette illisible', 'Étiquette fausse', 'Impression ratée', 'Mauvaise couleur ou logo'],
    'Sale / odeur / corps étranger': ['Poussière ou saleté', 'Mauvaise odeur', 'Corps étranger', 'Humidité ou moisissure', 'Trace de nuisible'],
    'Abîmé au transport': ['Carton écrasé', 'Carton mouillé', 'Carton déchiré', 'Palette renversée']
  };
  const AQ_EMPLACEMENTS = ['Zone quarantaine', 'SS1', 'SS2', 'SS2 BIS', 'SS3'];
  const AQ_LIEUX = [['stockage', 'Stockage'], ['preparation', 'Préparation'], ['chargement', 'Chargement']];
  const AQ_ISOLE = [['oui', 'Oui'], ['non', 'Non'], ['aucun', 'Pas de stock']];
  let Q = null;
  const aqId = () => 'AQT-' + nouvelId().slice(4);

  /** Fenêtre obligatoire avant le formulaire. depuis = fiche de réception en cours (ou rien = accueil). */
  function alerteQualite(depuis) {
    activerSon();
    const f = document.createElement('div'); f.className = 'modal';
    f.innerHTML = `<div class="boite aqm"><b class="rouge">⚠ Alerte qualité</b><p><b>Avez-vous appelé l’achat avant ?</b></p>
      <p>La direction générale sera informée et une réclamation officielle va être émise.</p>
      <button class="btn rougebtn" data-r="1">Oui, j’ai appelé l’achat : continuer</button><button class="btn sec" data-r="0">Non, j’appelle d’abord</button></div>`;
    document.body.append(f);
    f.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => {
      f.remove();
      if (b.dataset.r !== '1') return;
      Q = { id: aqId(), appele: true, lieu: depuis ? 'reception' : 'stockage', reception_id: depuis ? depuis.id : '', picking_id: depuis && depuis.picking ? depuis.picking.id : '', fournisseur_id: depuis && depuis.fournisseur ? depuis.fournisseur.id : '',
        retour: depuis ? 'rec' : 'acc', produit: null, defauts: [], details: {}, quantite: '', empl: '', emplAutre: '', recs: null, recErreur: '', rec: '', isole: '', photos: [],
        choix: depuis ? numsProduits().map((n) => depuis.produits[n]).filter((x) => x && x.pid).map((x) => ({ id: x.pid, ref: x.ref, nom: x.nom })) : [] };
      if (Q.choix.length === 1) Q.produit = Q.choix[0];
      aqFormulaire();
    });
  }
  function aqRetour() { const r = Q && Q.retour; Q = null; if (r === 'rec' && R) return recRevue(); accueil(); }

  /** « De quelle réception ? » : dernières réceptions de l'article dans Odoo, demandées dès que le produit est choisi. */
  async function aqChargerRecs() {
    const q = Q, pid = q.produit.id;
    q.recs = null; q.recErreur = ''; aqDessinerRecs();
    let l = [], err = '';
    try { l = (await api('aq_receptions', { produit_id: pid })).receptions || []; } catch (e) { err = e.message; }
    if (Q !== q || !q.produit || q.produit.id !== pid) return;   // formulaire quitté ou autre produit choisi entre-temps
    q.recs = l; q.recErreur = err; aqDessinerRecs();
  }
  function aqDessinerRecs() {
    const z = document.getElementById('recs'); if (!z || !Q) return;
    if (!Q.produit) { z.innerHTML = '<p class="mut">Choisis d’abord le produit.</p>'; return; }
    const chip = (v, t) => `<button class="chip${Q.rec === v ? ' on' : ''}" data-rec="${v}">${t}</button>`;
    z.innerHTML = (Q.recs ? '' : '<p class="mut">Recherche des réceptions dans Odoo…</p>') +
      (Q.recErreur ? `<p class="rouge">Réceptions non lues : ${esc(Q.recErreur)} <button class="lien" id="recsEncore">Réessayer</button></p>` : Q.recs && !Q.recs.length ? '<p class="mut">Aucune réception de cet article dans Odoo.</p>' : '') +
      `<div class="chips">${(Q.recs || []).map((r) => chip(String(r.id), `<b>${esc(r.name)}</b> du ${esc(new Date(r.date).toLocaleDateString('fr-FR'))}<br><small>${nf(r.qte)} unités${r.fournisseur ? ' · ' + esc(r.fournisseur) : ''}</small>`)).join('')}${chip('inconnue', 'Réception inconnue')}</div>`;
    z.querySelectorAll('[data-rec]').forEach((b) => b.onclick = () => { Q.rec = b.dataset.rec; aqDessinerRecs(); });
    const e = document.getElementById('recsEncore'); if (e) e.onclick = aqChargerRecs;
  }
  /** Une précision cochée (ou écrite pour « Autre ») pour ce défaut ? */
  const aqPrecise = (d) => { const x = Q.details[d] || {}; return (x.choix || []).some((c) => c !== 'Autre') || (!AQ_PRECISIONS[d] || (x.choix || []).includes('Autre') ? !!String(x.autre || '').trim() : false); };

  function aqFormulaire(msg) {
    activite();
    const rec = Q.lieu === 'reception', seg = (l, k) => `<div class="chips">${l.map(([v, t]) => `<button class="chip${Q[k] === v ? ' on' : ''}" data-${k}="${v}">${t}</button>`).join('')}</div>`;
    A.innerHTML = entete('⚠ Alerte qualité', rec ? 'Réception · ' + (R && R.fournisseur ? R.fournisseur.nom : '') : 'Dépôt', '<button id="ret">Annuler</button>') + `<div class="scr">
      ${rec ? '' : `<div class="c"><h3>Où ?</h3>${seg(AQ_LIEUX, 'lieu')}</div>`}
      <div class="c"><h3>Produit concerné</h3>
        ${Q.produit ? `<div class="row"><b>[${esc(Q.produit.ref)}] ${esc(Q.produit.nom)}</b><button class="lien" id="chg">Changer</button></div>` : `
        ${Q.choix.length ? `<div class="chips">${Q.choix.map((p, i) => `<button class="chip" data-pc="${i}">${esc(p.ref || p.nom)}</button>`).join('')}</div><p class="mut">ou cherche un autre article :</p>` : ''}
        <div class="row"><input class="in" id="cherche" placeholder="Code ou nom de l’article"><button class="btn sec" id="go">Chercher</button></div><div id="res"></div>`}</div>
      ${rec ? '' : `<div class="c"><h3>Emplacement</h3><div class="chips">${AQ_EMPLACEMENTS.concat('Autre').map((x) => `<button class="chip${Q.empl === x ? ' on' : ''}" data-empl="${x}">${x}</button>`).join('')}</div>
        ${Q.empl === 'Autre' ? `<input class="in aqa" id="emp" maxlength="80" value="${esc(Q.emplAutre)}" placeholder="Écris l’emplacement">` : ''}</div>
      <div class="c"><h3>De quelle réception ?</h3><div id="recs"></div></div>`}
      <div class="c"><h3>Type de défaut <small class="mut">(un ou plusieurs)</small></h3><div class="chips">${AQ_DEFAUTS.map((d, i) => `<button class="chip malus${Q.defauts.includes(d) ? ' on' : ''}" data-df="${i}">${esc(d)}</button>`).join('')}</div>
        ${Q.defauts.map((d, i) => { const l = AQ_PRECISIONS[d], x = Q.details[d] || {}, c = x.choix || []; return `<h3 class="aqp">${l ? 'Précise : ' + esc(d) : 'Autre défaut'}</h3>${l ? `<div class="chips">${l.concat('Autre').map((p, k) => `<button class="chip malus${c.includes(p) ? ' on' : ''}" data-pr="${i}-${k}">${esc(p)}</button>`).join('')}</div>` : ''}${!l || c.includes('Autre') ? `<input class="in aqa" data-px="${i}" maxlength="200" value="${esc(x.autre || '')}" placeholder="Écris en quelques mots">` : ''}`; }).join('')}</div>
      <div class="c"><h3>Quantité concernée (unités)</h3><input class="in" id="qte" inputmode="decimal" value="${esc(Q.quantite)}" placeholder="ex. 100"></div>
      <div class="c"><h3>Photos <small class="mut">(au moins 1, 3 au plus)</small></h3><div class="phs">${Q.photos.map((p, i) => `<button class="ph" data-ph="${i}"><img src="${p.mini}" alt=""></button>`).join('')}
        ${Q.photos.length < 3 ? '<button class="ph ajout" id="photo">📷<small>Ajouter</small></button>' : ''}</div></div>
      <div class="c"><h3>Stock isolé en zone NC ?</h3>${seg(AQ_ISOLE, 'isole')}</div>
      <div id="err">${msg ? `<div class="alert bad">${esc(msg)}</div>` : ''}</div>
      <button class="btn grand rougebtn" id="envoyer">Envoyer l’alerte</button></div>`;
    const lire = () => { const g = (id) => document.getElementById(id); Q.quantite = g('qte').value; if (g('emp')) Q.emplAutre = g('emp').value;
      A.querySelectorAll('[data-px]').forEach((e) => { const d = Q.defauts[+e.dataset.px]; Q.details[d] = { choix: [], ...Q.details[d], autre: e.value }; }); };
    const redessiner = () => { lire(); const y = scrollY; aqFormulaire(); scrollTo(0, y); };
    document.getElementById('ret').onclick = () => confirmer('Annuler l’alerte ?', 'Rien ne sera envoyé.', 'Oui, annuler', 'Non, continuer', (oui) => { if (oui) aqRetour(); });
    A.querySelectorAll('[data-lieu]').forEach((b) => b.onclick = () => { Q.lieu = b.dataset.lieu; redessiner(); });
    A.querySelectorAll('[data-isole]').forEach((b) => b.onclick = () => { Q.isole = b.dataset.isole; redessiner(); });
    A.querySelectorAll('[data-df]').forEach((b) => b.onclick = () => { const d = AQ_DEFAUTS[+b.dataset.df]; Q.defauts = Q.defauts.includes(d) ? Q.defauts.filter((x) => x !== d) : Q.defauts.concat(d); redessiner(); });
    A.querySelectorAll('[data-empl]').forEach((b) => b.onclick = () => { Q.empl = b.dataset.empl; redessiner(); const e = document.getElementById('emp'); if (e) e.focus(); });
    A.querySelectorAll('[data-pr]').forEach((b) => b.onclick = () => {
      lire(); const [i, k] = b.dataset.pr.split('-').map(Number), d = Q.defauts[i], v = AQ_PRECISIONS[d].concat('Autre')[k], x = Q.details[d] || { autre: '' }, c = x.choix || [];
      Q.details[d] = { ...x, choix: c.includes(v) ? c.filter((y) => y !== v) : c.concat(v) }; redessiner();
      const e = v === 'Autre' && A.querySelector(`[data-px="${i}"]`); if (e) e.focus();
    });
    const prendre = (p) => { Q.produit = p; Q.rec = ''; redessiner(); if (!rec) aqChargerRecs(); };
    aqDessinerRecs();
    A.querySelectorAll('[data-pc]').forEach((b) => b.onclick = () => prendre(Q.choix[+b.dataset.pc]));
    A.querySelectorAll('[data-ph]').forEach((b) => b.onclick = () => confirmer('Retirer cette photo ?', '', 'Retirer', 'Garder', (oui) => { if (oui) { Q.photos.splice(+b.dataset.ph, 1); redessiner(); } }));
    const chg = document.getElementById('chg'); if (chg) chg.onclick = () => { Q.produit = null; Q.rec = ''; Q.recs = null; Q.recErreur = ''; redessiner(); };
    const go = document.getElementById('go');
    if (go) {
      const chercher = async () => {
        const t = document.getElementById('cherche').value.trim(); if (!t) return;
        let r; try { r = await attendre('Recherche…', () => api('rec_chercher', { t })); } catch (e) { document.getElementById('res').innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; return; }
        const l = r.produits || [];
        document.getElementById('res').innerHTML = l.length ? l.map((p, i) => `<button class="btn sec art" data-ar="${i}"><b>${esc(p.ref)}</b> ${esc(p.nom)}</button>`).join('') : '<p class="mut">Aucun article trouvé.</p>';
        A.querySelectorAll('[data-ar]').forEach((b) => b.onclick = () => { const p = l[+b.dataset.ar]; prendre({ id: p.id, ref: p.ref, nom: p.nom }); });
      };
      go.onclick = chercher;
      document.getElementById('cherche').onkeydown = (e) => { if (e.key === 'Enter') chercher(); };
    }
    const ph = document.getElementById('photo');
    if (ph) ph.onclick = async () => {
      lire();
      const f = await choisirPhoto(); if (!f) return;
      try {
        await attendre('Envoi de la photo…', async () => {
          const grande = await reduire(f, 1100, 0.62), mini = await reduire(f, 220, 0.6);
          let r; try { r = await api('aq_photo', { aq_id: Q.id, data: grande }); } catch (e) { r = await api('aq_photo', { aq_id: Q.id, data: grande }); }
          Q.photos.push({ id: r.id, mini }); bipOk();
        });
      } catch (e) { bipAlerte(); alert('Photo non envoyée : ' + e.message + '. Vérifie le réseau et recommence.'); }
      aqFormulaire();
    };
    document.getElementById('envoyer').onclick = () => {
      lire();
      const pb = !Q.produit ? 'Choisis le produit concerné.' : !Q.defauts.length ? 'Choisis au moins un type de défaut.' : Q.defauts.some((d) => !aqPrecise(d)) ? (Q.defauts.find((d) => !aqPrecise(d)) === 'Autre' ? 'Précise le défaut : ' : 'Coche une précision pour ') + '« ' + Q.defauts.find((d) => !aqPrecise(d)) + ' ».'
        : !rec && !(Q.empl === 'Autre' ? Q.emplAutre.trim() : Q.empl) ? 'Indique l’emplacement.' : !rec && !Q.rec ? 'Choisis la réception, ou « Réception inconnue ».' : !(Number(String(Q.quantite).replace(',', '.')) > 0) ? 'Indique la quantité concernée.' : !Q.photos.length ? 'Prends au moins une photo.' : !Q.isole ? 'Indique si le stock est isolé en zone NC.' : '';
      if (pb) { bipAlerte(); document.getElementById('err').innerHTML = `<div class="alert bad">${esc(pb)}</div>`; document.getElementById('err').scrollIntoView({ block: 'center' }); return; }
      aqEnvoyer();
    };
  }

  async function aqEnvoyer() {
    let r;
    try {
      r = await attendre('Envoi de l’alerte…', () => api('aq_envoyer', { aq_id: Q.id, appele: true, lieu: Q.lieu, reception_id: Q.reception_id, picking_id: Q.picking_id || (Q.rec !== 'inconnue' ? Q.rec : ''), reception_inconnue: Q.rec === 'inconnue', fournisseur_id: Q.fournisseur_id,
        produit_id: Q.produit.id, defauts: Q.defauts,
        details: Object.fromEntries(Q.defauts.map((d) => { const x = Q.details[d] || {}, c = x.choix || []; return [d, { choix: c.filter((v) => v !== 'Autre'), autre: !AQ_PRECISIONS[d] || c.includes('Autre') ? x.autre || '' : '' }]; })),
        quantite: Q.quantite, emplacement: Q.empl === 'Autre' ? Q.emplAutre : Q.empl, isole: Q.isole, photos: Q.photos.map((p) => p.id) }));
    } catch (e) { bipAlerte(); return aqFormulaire('Envoi impossible : ' + e.message + '. Rien n’est perdu, réessaie.'); }
    const retour = Q.retour; Q = null; bipOk();
    A.innerHTML = entete('✓ Alerte envoyée', r.id) + `<div class="scr"><div class="c centre"><b>Alerte ${esc(r.id)} envoyée</b>
      <p>${r.essai ? 'Mode ESSAI : rien n’est créé dans Odoo.' : r.odoo ? 'NC ' + esc(r.odoo) + ' créée dans Odoo à l’étape « Signalée par le dépôt ».' : ''}</p>
      ${r.gravite ? `<p>Gravité proposée : <b>${esc(r.gravite)}</b> (l’achat confirme).</p>` : ''}
      <p class="mut">La direction générale et l’achat sont informés par mail avec les photos.${r.fournisseur ? ' Fournisseur : ' + esc(r.fournisseur) + '.' : ''}</p>
      <p class="mut">Le dépôt ne décide rien : l’acheteuse valide ou rejette la NC, puis envoie la réclamation officielle au fournisseur.</p></div>
      ${r.erreur ? `<div class="alert warn">Attention : ${esc(r.erreur)}</div>` : ''}
      <button class="btn grand" id="fin">${retour === 'rec' && R ? 'Revenir à la réception' : 'Accueil'}</button></div>`;
    document.getElementById('fin').onclick = () => { if (retour === 'rec' && R) return recRevue(); accueil(); };
  }

  /* ---------- Caméra ---------- */
  /* ---------- Vérificateur de code-barres (lecture seule) ---------- */
  function ecranVerif() {
    arreterCamera(); S = null; B = null; V = { dernier: '', quand: 0, occupe: false };
    A.innerHTML = entete('Vérificateur', 'Scanne un code-barres', '<button id="ret">Accueil</button>') +
      `<div class="scr">${camera('plein')}
      <div id="msg"></div>
      <div class="c"><label class="mut" for="cv">Code illisible ? Tape-le :</label>
        <div class="g2"><input class="in" id="cv" autocomplete="off" placeholder="Code-barres"><button class="btn" id="go">Vérifier</button></div></div>
      <div id="res"><p class="mut" style="text-align:center">Vise un code palette, carton, sac ou le code de l'article.</p></div></div>`;
    document.getElementById('ret').onclick = () => accueil();
    const go = () => { const v = document.getElementById('cv').value.trim(); if (v) verifierCode(v, true); };
    document.getElementById('go').onclick = go;
    document.getElementById('cv').onkeydown = (e) => { if (e.key === 'Enter') go(); };
    demarrerCamera(document.getElementById('video'), (code) => verifierCode(code));
  }

  async function verifierCode(code, tape) {
    if (!V || V.occupe) return;
    const t = Date.now();
    if (!tape && code === V.dernier && t - V.quand < 4000) return;
    V.dernier = code; V.quand = t; V.occupe = true;
    activerSon(); activite();
    const res = document.getElementById('res');
    if (res) res.innerHTML = '<div class="c"><p class="mut">Recherche de « ' + esc(code) + ' »…</p></div>';
    let r;
    try { r = await api('verifier', { code }); }
    catch (e) { if (V) V.occupe = false; bipAlerte(); if (res) res.innerHTML = `<div class="alert bad">${esc(e.message)}</div>`; return; }
    if (!V) return;
    V.occupe = false;
    const z = document.getElementById('res'); if (!z) return;
    if (!r.trouve) { bipAlerte(); z.innerHTML = `<div class="alert bad"><b>Code inconnu dans Odoo</b><br>${esc(r.code)}<br><small>Ni conditionnement, ni code-barres d'article.</small></div>`; return; }
    bipOk();
    const a = r.article;
    z.innerHTML = `<div class="c verif">
        <div class="row" style="gap:10px;align-items:flex-start">
          ${a.img ? `<img src="data:image/png;base64,${a.img}" alt="" style="width:84px;height:84px;object-fit:contain;border-radius:8px;background:#fff;flex:none">` : '<div class="mut" style="width:84px;height:84px;flex:none;display:flex;align-items:center;justify-content:center;border:1px dashed #bbb;border-radius:8px;font-size:12px;text-align:center">pas de photo</div>'}
          <div style="flex:1;min-width:0"><div class="big" style="font-size:22px;line-height:1.1">${esc(a.ref || '—')}</div><div>${esc(a.nom)}</div>${a.archive ? '<div class="pill bad">Article archivé dans Odoo</div>' : ''}</div>
        </div>
        <div class="alert ok" style="margin-top:10px"><b style="font-size:20px">1 scan = ${nf(r.scan.u)} u</b><br>${esc(r.scan.nom)}<br><small>Code : ${esc(r.code)}</small></div>
        <h3>Conditionnements</h3>
        ${r.conditionnements.length ? r.conditionnements.map((c) => `<div class="row" style="${c.scanne ? 'font-weight:bold' : ''}"><span>${c.scanne ? '▶ ' : ''}${esc(c.nom)}</span><span>${nf(c.u)} u${c.code ? '' : ' <small class="mut">(sans code)</small>'}</span></div>`).join('') : '<p class="mut">Aucun conditionnement dans Odoo.</p>'}
        <div class="row"><span>PCB</span><b>${a.pcb ? nf(a.pcb) + ' u / carton' : '?'}</b></div>
        ${a.upp ? `<div class="row"><span>Par palette</span><b>${nf(a.upp)} u</b></div>` : ''}
        <h3>Emplacements</h3>
        ${r.emplacements.length ? r.emplacements.map((e) => `<div class="pill info" style="margin:2px">${esc(e)}</div>`).join(' ') : '<p class="mut">Aucun stock de cet article dans Odoo.</p>'}
        ${r.manque.length ? `<div class="alert warn" style="margin-top:10px"><b>À compléter dans Odoo</b><br>${r.manque.map(esc).join('<br>')}</div>` : ''}
      </div>`;
  }

  /** Ouvre la caméra : celle qui a marché la dernière fois, sinon la caméra arrière par défaut. */
  async function ouvrirFlux(devId) {
    const taille = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    const gum = (v) => navigator.mediaDevices.getUserMedia({ audio: false, video: v });
    const essais = [];
    if (devId) essais.push({ ...taille, deviceId: { exact: devId } });
    essais.push({ ...taille, facingMode: { ideal: 'environment' } }, { facingMode: 'environment' }, true);
    let err = null;
    // Android : une caméra fermée juste avant peut rester « occupée » un court instant → on réessaie (3 tours).
    for (let tour = 0; tour < 3; tour++) {
      for (const v of essais) {
        try { return await gum(v); }
        catch (e) {
          if (e.name === 'NotAllowedError' || e.name === 'SecurityError') throw e;
          if (v.deviceId) stock.set('cam_id', null);
          err = e;
        }
      }
      // dernière chance : chaque caméra arrière une par une
      for (const d of await camerasArriere()) { try { return await gum({ deviceId: { exact: d.deviceId } }); } catch (e) { err = e; } }
      await new Promise((r) => setTimeout(r, 900));
    }
    throw err || new Error('Caméra');
  }
  function texteErreurCamera(e) {
    const n = (e && e.name) || '';
    if (n === 'NotAllowedError' || n === 'SecurityError') return ['Caméra refusée', /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone : Réglages › Safari › Caméra › Autoriser, puis recharge la page.' : 'Autorise la caméra pour ce site (cadenas à côté de l\'adresse › Autorisations › Caméra), puis touche Réessayer.'];
    if (n === 'NotReadableError' || n === 'AbortError' || n === 'TrackStartError') return ['Caméra occupée', 'Une autre appli utilise la caméra (Appareil photo, WhatsApp, scanner…). Ferme-la complètement (bouton carré › glisser), puis touche Réessayer.'];
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return ['Caméra introuvable', 'Le téléphone ne propose aucune caméra à l\'appli. Redémarre le téléphone puis touche Réessayer.'];
    return ['Caméra indisponible', 'Erreur ' + (n || (e && e.message) || '?') + '. Ferme les autres applis puis touche Réessayer.'];
  }
  /** Image noire pendant 2 s (ex. capteur de profondeur de certains Android, Infinix) : ce n'est pas la bonne caméra. */
  async function cameraNoire(video, c) {
    const t = document.createElement('canvas'); t.width = 24; t.height = 24;
    const x = t.getContext('2d', { willReadFrequently: true });
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 600));
      if (cam !== c) return false;
      if (!video.videoWidth) continue;
      try {
        x.drawImage(video, 0, 0, 24, 24);
        const d = x.getImageData(0, 0, 24, 24).data; let max = 0;
        for (let k = 0; k < d.length; k += 4) max = Math.max(max, d[k], d[k + 1], d[k + 2]);
        if (max > 14) return false;
      } catch { return false; }
    }
    return true;
  }
  async function camerasArriere() {
    try {
      const l = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      const arr = l.filter((d) => !/front|avant|user|face/i.test(d.label));
      return arr.length ? arr : l;
    } catch { return []; }
  }
  async function camSuivante(video, surCode, essais) {
    const l = await camerasArriere(), cur = stock.get('cam_id') || (cam && cam.devId) || '';
    if (l.length < 2) return false;
    const i = l.findIndex((d) => d.deviceId === cur), suiv = l[(i + 1) % l.length];
    stock.set('cam_id', suiv.deviceId);
    demarrerCamera(video, surCode, essais);
    return true;
  }

  /** Image de la caméra, la même sur tous les écrans : le cadre, la lampe, la consigne. « plein » : écran qui ne fait que scanner. */
  const camera = (cls = '', plus = '') => `<div class="cam ${cls}"><video id="video" playsinline muted></video><div class="viseur"></div><button id="torche" class="torche" hidden aria-label="Lampe">🔦</button><div class="aide">${AIDE_CAM}</div>${plus}</div>`;
  const AIDE_CAM = 'Place tout le code-barres dans le cadre';
  /** Le cadre blanc, en pixels de la vidéo (l'image est coupée pour remplir l'écran). Seuls les codes dans ce cadre sont lus. */
  function cadreVideo(video) {
    const v = video.getBoundingClientRect(), k = video.parentElement && video.parentElement.querySelector('.viseur'), w = video.videoWidth, h = video.videoHeight;
    if (!k || !v.width || !w) return { x: 0, y: 0, l: w, h };
    const c = k.getBoundingClientRect(), e = Math.max(v.width / w, v.height / h), x0 = (v.width - w * e) / 2, y0 = (v.height - h * e) / 2;
    const x = Math.max(0, (c.left - v.left - x0) / e), y = Math.max(0, (c.top - v.top - y0) / e);
    return { x, y, l: Math.min(w - x, c.width / e), h: Math.min(h - y, c.height / e) };
  }
  /** Cadre vert et code affiché pendant 1,5 s. */
  function codeVu(c, code) {
    const k = c.video.parentElement, a = k && k.querySelector('.aide');
    if (a) { k.classList.add('lu'); a.textContent = '✓ Code lu : ' + code; clearTimeout(c.vert); c.vert = setTimeout(() => { k.classList.remove('lu'); a.textContent = AIDE_CAM; }, 1500); }
    c.surCode(code);
  }

  async function demarrerCamera(video, surCode, essais = 0) {
    arreterCamera();
    filtre = L.filtreLecture();
    const c = cam = { video, surCode, timer: null, stream: null };
    try {
      c.stream = await ouvrirFlux(stock.get('cam_id'));
    } catch (e) {
      if (cam !== c) return;
      const [titre, texte] = texteErreurCamera(e), z = document.getElementById('msg');
      if (S) message('bad', titre, texte); else if (z) z.innerHTML = '<div class="alert bad"><b>' + esc(titre) + '</b><br>' + esc(texte) + '</div>';
      // bouton « Réessayer » directement sur l'image de la caméra
      if (video.parentElement && !video.parentElement.querySelector('.recam')) {
        const b = document.createElement('button'); b.className = 'btn recam'; b.textContent = '🔄 Réessayer la caméra';
        b.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:3';
        b.onclick = () => { b.remove(); demarrerCamera(video, surCode, 0); };
        video.parentElement.append(b);
      }
      return;
    }
    if (cam !== c) { c.stream.getTracks().forEach((t) => t.stop()); return; }
    video.srcObject = c.stream; await video.play().catch(() => { });
    c.devId = c.stream.getVideoTracks()[0]?.getSettings?.().deviceId || '';
    // Bouton « changer de caméra » quand le téléphone en a plusieurs à l'arrière.
    camerasArriere().then((l) => {
      if (cam !== c || l.length < 2 || !video.parentElement) return;
      let b = video.parentElement.querySelector('.chcam');
      if (!b) { b = document.createElement('button'); b.className = 'torche chcam'; b.style.right = 'auto'; b.style.left = '10px'; b.textContent = '🔄'; b.title = 'Changer de caméra'; video.parentElement.append(b); }
      b.onclick = () => { if (!stock.get('cam_id') && c.devId) stock.set('cam_id', c.devId); camSuivante(video, surCode, 0); };
    });
    // Image noire : on essaie automatiquement la caméra arrière suivante (une fois chacune).
    cameraNoire(video, c).then(async (noire) => {
      if (cam !== c) return;
      if (!noire) { if (c.devId) stock.set('cam_id', c.devId); return; }
      const l = await camerasArriere();
      if (essais + 1 < l.length) { if (!stock.get('cam_id') && c.devId) stock.set('cam_id', c.devId); camSuivante(video, surCode, essais + 1); }
      else {
        const t = 'Aucune caméra ne donne d\'image. Touche 🔄 pour changer de caméra, ou ferme les autres applis qui utilisent la caméra.', z = document.getElementById('msg');
        if (S) message('bad', 'Image noire', t); else if (z) z.innerHTML = '<div class="alert bad"><b>Image noire</b><br>' + t + '</div>';
      }
    });
    try { navigator.wakeLock?.request('screen').then((w) => { c.wake = w; }).catch(() => { }); } catch { }
    const piste = c.stream.getVideoTracks()[0], cap = piste.getCapabilities?.() || {};
    const bt = document.getElementById('torche');
    if (cap.torch && bt) { bt.hidden = false; let on = false; bt.onclick = () => { on = !on; piste.applyConstraints({ advanced: [{ torch: on }] }).catch(() => { }); }; }
    let detecteur = null;
    if ('BarcodeDetector' in window) {
      try {
        const ok = await BarcodeDetector.getSupportedFormats();
        if (ok.includes('code_128')) detecteur = new BarcodeDetector({ formats: ['code_128', 'code_39', 'ean_13', 'qr_code', 'data_matrix'].filter((f) => ok.includes(f)) });
      } catch { }
    }
    if (detecteur) {
      const boucle = async () => {
        if (cam !== c) return;
        try { if (video.readyState >= 2) { 
          // Un seul code par image : celui du cadre, le plus près du centre. Un carton voisin visible au bord n'est plus compté.
          const k = cadreVideo(video), mx = k.x + k.l / 2, my = k.y + k.h / 2, loin = (x) => Math.hypot(x.cx - mx, x.cy - my);
          const r = (await detecteur.detect(video)).filter((x) => x.rawValue).map((x) => { const b = x.boundingBox || { x: mx, y: my, width: 0, height: 0 }; return { code: x.rawValue, cx: b.x + b.width / 2, cy: b.y + b.height / 2 }; })
            .filter((x) => x.cx >= k.x && x.cx <= k.x + k.l && x.cy >= k.y && x.cy <= k.y + k.h).sort((a, b) => loin(a) - loin(b))[0];
          if (r && cam === c) codeVu(c, r.code);
        } } catch { }
        c.timer = setTimeout(boucle, 120);
      };
      boucle();
    } else if (await chargerZxing()) {
      if (cam !== c) return;
      // iPhone (Safari) et autres : pas de lecteur intégré. On lit nous-mêmes l'image : seulement le cadre,
      // décodée par ZXing (Code 128 en priorité), environ 6 fois par seconde.
      const Z = window.ZXing, indices = new Map();
      indices.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.QR_CODE, Z.BarcodeFormat.DATA_MATRIX]);
      indices.set(Z.DecodeHintType.TRY_HARDER, true);
      const lecteur = new Z.MultiFormatReader(); lecteur.setHints(indices);
      const toile = document.createElement('canvas'), ctx = toile.getContext('2d', { willReadFrequently: true });
      const boucle = () => {
        if (cam !== c) return;
        try {
          const w = video.videoWidth, h = video.videoHeight;
          if (w && h) {
            const k = cadreVideo(video), sx = Math.round(k.x), sy = Math.round(k.y), sw = Math.round(k.l), sh = Math.round(k.h);
            const echelle = Math.min(1, 1920 / sw);
            toile.width = Math.round(sw * echelle); toile.height = Math.round(sh * echelle);
            ctx.drawImage(video, sx, sy, sw, sh, 0, 0, toile.width, toile.height);
            const src = new Z.HTMLCanvasElementLuminanceSource(toile);
            const res = lecteur.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(src)));
            if (res && res.getText()) codeVu(c, res.getText());
          }
        } catch (e) { /* pas de code dans cette image */ }
        c.timer = setTimeout(boucle, 150);
      };
      boucle();
    } else message('bad', 'Lecture des codes impossible', 'Vérifie le réseau et rouvre la caméra. Sinon, mets le navigateur à jour.');
  }
  /** Lecteur de codes des iPhone (336 Ko) : chargé à la première caméra ouverte, pas à chaque ouverture de l'appli. sw.js le garde pour les endroits sans réseau. */
  let zxing = null;
  function chargerZxing() {
    if (window.ZXing) return Promise.resolve(true);
    return zxing = zxing || new Promise((ok) => {
      const s = document.createElement('script'); s.src = 'libs/zxing.min.js';
      s.onload = () => ok(!!window.ZXing); s.onerror = () => { zxing = null; s.remove(); ok(false); };
      document.head.append(s);
    });
  }
  function arreterCamera() {
    const c = cam; cam = null; if (!c) return;
    clearTimeout(c.timer); clearTimeout(c.vert);
    c.stream?.getTracks().forEach((t) => t.stop());
    try { c.wake?.release(); } catch { }
  }

  /* ---------- HACCP dépôt : campagne photo du mois, anomalies, économies ; prestataires ; contrôle qualité du samedi ---------- */
  let H = null;   // données HACCP : { campagne, anomalies, prestataires, qualite, zones, malus, essai, inventaire }
  const imgsH = {};
  const jourMois = (d) => d ? new Date(d).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) : '';
  const dateFrC = (d) => d ? String(d).slice(0, 10).split('-').reverse().join('/') : '';
  const enteteH = (sous, titre) => entete(titre || 'HACCP dépôt', sous || 'Hygiène et propreté', '<button id="ret">Retour</button>');
  const conseil = (txt) => `<div class="consigne"><span>Ce que tu dois faire</span>${txt}</div>`;
  /** Photos Drive chargées à la demande (balises data-img), gardées en mémoire. */
  function chargerImgsH() {
    A.querySelectorAll('img[data-img]').forEach((im) => {
      const id = im.dataset.img; if (!id) return;
      if (imgsH[id]) { im.src = imgsH[id]; return; }
      api('haccp_img', { id }).then((r) => { imgsH[id] = r.data; document.querySelectorAll(`img[data-img="${id}"]`).forEach((x) => { x.src = r.data; }); }).catch(() => { });
    });
  }
  const imgH = (id, cls) => id ? `<img class="${cls || 'phh'}" data-img="${esc(id)}" alt="">` : `<div class="${cls || 'phh'} vide">pas de photo</div>`;
  async function chargerH(recharger) {
    if (recharger || !H) H = await attendre('Chargement…', () => api('haccp_accueil'));
    return H;
  }
  /** Choix d’une image dans la galerie (sans appareil photo). */
  let champGalerie = null, attenteGalerie = null;
  function choisirGalerie() {
    if (!champGalerie) {
      champGalerie = document.createElement('input'); champGalerie.type = 'file'; champGalerie.accept = 'image/*';
      champGalerie.style.cssText = 'position:fixed;left:-9999px;width:1px;height:1px;opacity:0';
      document.body.append(champGalerie);
      const rendre = () => { const f = champGalerie.files && champGalerie.files[0]; if (attenteGalerie && f) { const ok = attenteGalerie; attenteGalerie = null; ok(f); } };
      champGalerie.addEventListener('change', rendre); champGalerie.addEventListener('input', rendre);
    }
    if (attenteGalerie) attenteGalerie(null);
    champGalerie.value = '';
    return new Promise((ok) => { attenteGalerie = ok; champGalerie.click(); });
  }
  /** Photo avec aperçu avant l’envoi : Reprendre, Galerie, Supprimer ou Garder. Renvoie le fichier gardé (ou null). */
  async function photoApercu(galerie) {
    let f = await (galerie ? choisirGalerie() : choisirPhoto());
    while (f) {
      const url = URL.createObjectURL(f);
      const choix = await new Promise((ok) => {
        const m = document.createElement('div'); m.className = 'modal';
        m.innerHTML = `<div class="boite"><b>Cette photo est bonne ?</b><img class="phh" src="${url}" alt=""><p class="mut">Vérifie qu’on voit bien l’endroit. Tu peux la reprendre avant l’envoi.</p>
          <button class="btn" data-c="ok">✓ Garder cette photo</button><div class="g2"><button class="btn sec" data-c="cam">📷 Reprendre</button><button class="btn sec" data-c="gal">🖼️ Galerie</button></div>
          <button class="btn sec rougebord" data-c="suppr">🗑️ Supprimer</button></div>`;
        document.body.append(m);
        m.querySelectorAll('[data-c]').forEach((b) => b.onclick = () => { m.remove(); ok(b.dataset.c); });
      });
      URL.revokeObjectURL(url);
      if (choix === 'ok') return f;
      if (choix === 'suppr') return null;
      f = await (choix === 'gal' ? choisirGalerie() : choisirPhoto());
    }
    return null;
  }
  /** Photo prise (aperçu), réduite (~150 Ko) puis envoyée avec l’action donnée. */
  async function photoH(action, q) {
    const f = await photoApercu(); if (!f) return null;
    activite();
    try {
      return await attendre('Envoi de la photo…', async () => {
        const data = await reduire(f, 1200, 0.7);
        let r; try { r = await api(action, { ...q, data }); } catch (e) { if (e.type && !ENVOIS.includes(action)) r = await api(action, { ...q, data }); else throw e; }
        bipOk(); return r;
      });
    } catch (e) { bipAlerte(); alert('Photo non enregistrée : ' + e.message); return null; }
  }
  /** Téléchargement d’un PDF reçu en base64. */
  function telechargerPdf(r) {
    const o = atob(r.base64), b = new Uint8Array(o.length); for (let i = 0; i < o.length; i++) b[i] = o.charCodeAt(i);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([b], { type: 'application/pdf' })); a.download = r.nom || 'document.pdf';
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  }
  async function pdfVers(action, q) {
    try { telechargerPdf(await attendre('Préparation du PDF…', () => api(action, q))); bipOk(); } catch (e) { bipAlerte(); alert(e.message); }
  }
  /** Fin de la campagne : la mascotte EJEM Stock saute, confettis pixel et mélodie. */
  function feteMascotte(titre, sous) {
    activerSon();
    if (audio) [[523, 0], [659, 0.1], [784, 0.2], [1047, 0.3], [988, 0.45], [1047, 0.55], [1319, 0.7], [1568, 0.85]].forEach(([fr, t]) => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = 'square'; o.frequency.value = fr; g.gain.setValueAtTime(0.18, audio.currentTime + t); g.gain.exponentialRampToValueAtTime(0.01, audio.currentTime + t + 0.22);
      o.connect(g); g.connect(audio.destination); o.start(audio.currentTime + t); o.stop(audio.currentTime + t + 0.24);
    });
    navigator.vibrate?.([80, 60, 80, 60, 240]);
    const coul = ['#e8643c', '#714B67', '#017E84', '#f2b134', '#1f8a4c'];
    const f = document.createElement('div'); f.className = 'fete';
    f.innerHTML = `<div class="pixels">${Array.from({ length: 36 }, (_, i) => `<i style="left:${(i * 29) % 100}%;background:${coul[i % 5]};animation-delay:${(i % 9) * 0.11}s"></i>`).join('')}</div>
      <div class="fete-boite"><img class="mascotte" src="mascotte.png" alt=""><b>${esc(titre)}</b>${sous ? `<div>${esc(sous)}</div>` : ''}</div>`;
    f.onclick = () => f.remove(); document.body.append(f);
    setTimeout(() => f.remove(), 4200);
  }

  async function haccp(recharger) {
    arreterCamera(); S = null; B = null; V = null;
    let d; try { d = await chargerH(recharger); } catch (e) { return erreurEcran(e, () => haccp(true)); }
    const c = d.campagne, ouvertes = d.anomalies, k = L.compteurMois(new Date(), c.faites >= c.total, c.limite || 25, c.ideal);
    A.innerHTML = enteteH(c.libelle) + `<div class="scr">${d.essai ? '<div class="alert warn">MODE ESSAI : les mails sont marqués ESSAI.</div>' : ''}
      ${conseil(`Ce mois-ci, l’équipe prend <b>${c.total} photos</b>, une par endroit, avant le <b>${esc(c.fin)}</b>. Répartissez-vous le travail. Si tu vois un problème, signale-le avec une photo ; n’importe qui peut le corriger.`)}
      <div class="c"><div class="row"><b>Campagne photo de ${esc(c.libelle)}</b><span class="pill ${k.c}">${k.t}</span></div>
        <div class="bar"><span style="width:${Math.round(c.faites / c.total * 100)}%"></span></div><div class="mut">${c.faites} photos sur ${c.total}${c.faites === c.total ? ' : campagne complète, bravo !' : ''}</div></div>
      <button class="btn grand choix" id="camp"><span>📷</span>Campagne photos<small>${c.total - c.faites ? (c.total - c.faites) + ' photo' + (c.total - c.faites > 1 ? 's' : '') + ' à prendre' : 'Toutes les photos sont prises'}</small></button>
      <button class="btn grand choix sec" id="anos"><span>🛠️</span>Anomalies et choses à faire<small>${ouvertes.length ? ouvertes.length + ' à corriger' + (ouvertes.some((a) => a.retard) ? ', dont en retard' : '') : 'Rien à corriger'}</small></button>
      <div class="g2"><button class="btn sec" id="sig">🚩 Signaler une anomalie</button><button class="btn sec" id="eco">💡 Signaler une économie</button></div>
      <p class="mut">Signaler une anomalie : un mail part à l’équipe. Signaler une économie : un mail part, elle compte tout de suite.</p>
      ${d.qualite ? `<div class="c qualite"><h3>Contrôle qualité (samedi)</h3><div class="g2"><button class="btn" id="tache">📝 Ajouter une chose à faire</button><button class="btn rougebtn" id="malus">⛔ Donner un malus</button></div>
        <p class="mut">Photo, endroit et un mot : l’équipe reçoit un mail et la retrouve dans « À faire ». Rien à valider.</p></div>` : ''}
      ${c.fiche ? `<button class="btn grand choix sec" id="fiche"><span>🧹</span>Fiche de nettoyage<small>${ficheH(c).prete ? 'Prête : ouvrir la fiche du mois' : ficheH(c).prises + ' endroits en photo sur ' + ficheH(c).total}</small></button>` : ''}
      <button class="btn sec" id="hist">📜 Historique des rapports du mois</button>
      <button class="lien" id="maj">Actualiser</button></div>`;
    document.getElementById('ret').onclick = () => accueilVite(accueilData);
    document.getElementById('camp').onclick = () => haccpGroupes();
    document.getElementById('anos').onclick = () => haccpAnomalies();
    document.getElementById('sig').onclick = () => haccpFormulaire('anomalie');
    document.getElementById('eco').onclick = () => haccpFormulaire('economie');
    if (c.fiche) document.getElementById('fiche').onclick = () => haccpFiche();
    document.getElementById('hist').onclick = () => haccpRapports();
    document.getElementById('maj').onclick = () => haccp(true);
    if (d.qualite) { document.getElementById('tache').onclick = () => haccpFormulaire('tache'); document.getElementById('malus').onclick = () => haccpFormulaire('malus'); }
  }

  const etatPoint = (p) => faitP(p) ? ['ok', '✓ Prise'] : ['warn', 'À prendre'];
  const groupesH = () => { const g = []; H.campagne.points.forEach((p) => { if (!g.includes(p.groupe)) g.push(p.groupe); }); return g; };
  const faitP = (p) => p.statut === 'a' || p.statut === 'v';
  /** Fiche de nettoyage : les endroits du périmètre ISO seulement, sans le showroom. */
  const ficheH = (c) => { const iso = c.points.filter((p) => p.iso), prises = iso.filter(faitP).length; return { prises, total: iso.length, prete: !!c.fiche && prises === iso.length }; };

  function haccpGroupes() {
    const c = H.campagne;
    A.innerHTML = enteteH('Campagne photos · ' + c.faites + '/' + c.total) + `<div class="scr">${conseil('Choisis l’endroit où tu es. <b>Nettoie d’abord, puis prends la photo.</b> Pour chaque photo, regarde la <b>photo modèle</b> et place-toi au même endroit, avec le même angle.')}
      ${groupesH().map((g) => { const ps = c.points.filter((p) => p.groupe === g), f = ps.filter(faitP).length;
        return `<button class="c emp" data-g="${esc(g)}"><div class="row"><b>${esc(g)}</b><span class="pill ${f === ps.length ? 'ok' : 'warn'}">${f === ps.length ? '✓ ' : ''}${f}/${ps.length}</span></div>${g === 'Showroom' ? '<small class="mut">Hors périmètre ISO</small>' : ''}</button>`; }).join('')}</div>`;
    document.getElementById('ret').onclick = () => haccp();
    A.querySelectorAll('[data-g]').forEach((b) => b.onclick = () => haccpPoints(b.dataset.g));
  }

  function haccpPoints(g) {
    const ps = H.campagne.points.filter((p) => p.groupe === g);
    if (ps.length === 1) return haccpPoint(ps[0].id);
    A.innerHTML = enteteH(g) + `<div class="scr">${conseil('Touche une photo à prendre. Les photos déjà prises par un collègue sont cochées.')}
      ${ps.map((p) => { const [cl, t] = etatPoint(p); return `<button class="c emp" data-p="${p.id}"><div class="row"><b>${esc(p.libelle)}</b><span class="pill ${cl}">${t}</span></div>
        <small class="mut">${faitP(p) ? 'par ' + esc(p.nom) + ' le ' + jourMois(p.date) : esc(p.consigne)}</small></button>`; }).join('')}</div>`;
    document.getElementById('ret').onclick = () => haccpGroupes();
    A.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => haccpPoint(b.dataset.p));
  }

  function haccpPoint(id) {
    const p = H.campagne.points.find((x) => x.id === id), [cl, t] = etatPoint(p), seul = H.campagne.points.filter((x) => x.groupe === p.groupe).length === 1;
    A.innerHTML = enteteH(p.groupe + ' · ' + p.libelle) + `<div class="scr">
      ${conseil(faitP(p) ? 'Cette photo est prise et compte déjà. Si l’endroit n’est plus propre, nettoie, puis remplace la photo jusqu’à la fin du mois.' : 'Nettoie d’abord, puis prends la photo. <b>La photo prouve que c’est propre.</b> Place-toi comme sur la photo modèle.')}
      <div class="c"><h3>La photo doit montrer</h3><p>${esc(p.consigne)}</p></div>
      <div class="c"><h3>Photo modèle</h3>${p.modele ? imgH(p.modele) : '<div class="phh vide">Pas encore de photo modèle : prends la photo de l’ensemble de l’endroit</div>'}</div>
      ${faitP(p) ? `<div class="c"><div class="row"><h3>Photo du mois</h3><span class="pill ${cl}">${t}</span></div>${imgH(p.photo_id)}<small class="mut">Prise par ${esc(p.nom)} le ${jourMois(p.date)}</small></div>
        <button class="btn sec" id="prendre">📷 Remplacer la photo</button>` : '<button class="btn grand" id="prendre">📷 Prendre la photo</button>'}
      ${H.qualite ? '<button class="btn sec" id="modele">Contrôle qualité : remplacer la photo modèle</button>' : ''}</div>`;
    chargerImgsH();
    document.getElementById('ret').onclick = () => seul ? haccpGroupes() : haccpPoints(p.groupe);
    if (H.qualite) document.getElementById('modele').onclick = async () => { const r = await photoH('haccp_modele', { point: p.id }); if (r) { p.modele = r.modele; haccpPoint(id); } };
    const deja = faitP(p);
    document.getElementById('prendre').onclick = async () => {
      const r = await photoH('haccp_photo', { point: p.id }); if (!r) return;
      const avant = ficheH(H.campagne).prete; H.campagne = r.campagne;
      const f = ficheH(H.campagne);
      if (deja) { fete('Photo remplacée', 'La nouvelle photo compte'); return haccpPoint(id); }
      if (f.prete && !avant) { feteMascotte('La fiche de nettoyage est prête, bravo l’équipe !', f.total + ' endroits propres sur ' + f.total); accueilData = null; return haccpFiche(); }
      if (r.complete) { feteMascotte('Campagne terminée, bravo l’équipe !', r.campagne.total + ' photos sur ' + r.campagne.total + ' avant la fin du mois'); return haccp(true); }
      const reste = H.campagne.points.filter((x) => x.groupe === p.groupe && !faitP(x));
      fete('Photo enregistrée, merci !', H.campagne.faites + ' photos sur ' + H.campagne.total);
      if (reste.length) haccpPoint(reste[0].id); else haccpGroupes();
    };
  }

  function haccpAnomalies() {
    const l = H.anomalies;
    A.innerHTML = enteteH('Anomalies et choses à faire') + `<div class="scr">${conseil('Corrige le problème (nettoyer, ranger, réparer), puis prends la <b>photo après</b> au même endroit. N’importe quel magasinier peut le faire. À corriger dans les 7 jours : chaque correction fait monter le score d’équipe.')}
      ${l.length ? l.map((a) => `<div class="c"><div class="row"><b>${a.genre === 'tache' ? '📝 ' : '🚩 '}${esc(a.zone)}</b><span class="pill ${a.retard ? 'bad' : 'warn'}">${a.retard ? 'En retard' : 'Avant le ' + jourMois(a.echeance)}</span></div>
        <p>${esc(a.note)}</p><div class="g2"><div class="slot">${imgH(a.avant, 'phh petit')}<small>Avant</small></div><div class="slot"><div class="phh petit vide">—</div><small>Après</small></div></div>
        <small class="mut">${a.genre === 'tache' ? 'Demandée' : 'Signalée'} par ${esc(a.signale)} le ${jourMois(a.date)}</small>
        <button class="btn" data-a="${esc(a.id)}">📷 C’est fait : photo après</button></div>`).join('') : '<p class="mut centre">Rien à corriger. Bravo !</p>'}</div>`;
    chargerImgsH();
    document.getElementById('ret').onclick = () => haccp();
    A.querySelectorAll('[data-a]').forEach((b) => b.onclick = async () => {
      const r = await photoH('haccp_corriger', { id: b.dataset.a }); if (!r) return;
      fete('Corrigé, merci !', 'Le score d’équipe HACCP monte');
      await chargerH(true); accueilData = null; haccpAnomalies();
    });
  }

  /** Formulaires avec photo : anomalie, économie ; contrôle qualité : chose à faire, malus. */
  function haccpFormulaire(type, x = {}) {
    const titres = { anomalie: 'Signaler une anomalie', economie: 'Signaler une économie', tache: 'Ajouter une chose à faire', malus: 'Donner un malus' };
    const aides = {
      anomalie: 'Tu vois un problème d’hygiène ou de rangement ? Choisis l’endroit, écris un mot, puis prends la photo. L’équipe le corrigera dans les 7 jours.',
      economie: 'Tu as évité une dépense (réparation faite par l’équipe, matériel réutilisé…) ? Écris ce qui a été fait, le montant évité en TND, puis la photo. Un mail part.',
      tache: 'Ce que l’équipe doit faire avant samedi prochain : l’endroit, un mot, puis la photo. Elle apparaît dans « À faire » et un mail part.',
      malus: 'Photo de ce que tu as vu, un mot, et la gravité. Le malus est enlevé au score d’équipe HACCP du mois.'
    };
    const zone = type !== 'economie';
    A.innerHTML = enteteH(titres[type]) + `<div class="scr">${conseil(aides[type])}
      ${zone ? `<label class="mut">Endroit</label><div class="chips">${H.zones.map((z) => `<button class="chip ${x.zone === z ? 'on' : ''}" data-z="${esc(z)}">${esc(z)}</button>`).join('')}</div>` : ''}
      ${type === 'malus' ? `<label class="mut">Gravité</label><div class="chips">${H.malus.map((v) => `<button class="chip malus ${String(x.valeur) === String(v) ? 'on' : ''}" data-v="${v}">${v === 'tout' ? 'La totalité' : '−' + v}</button>`).join('')}</div>` : ''}
      ${type === 'economie' ? '<label class="mut" for="mt">Dépense évitée (TND)</label><input class="in" id="mt" type="number" min="1" inputmode="decimal" value="' + esc(x.montant || '') + '">' : ''}
      <label class="mut" for="mot">${type === 'economie' ? 'Ce qui a été fait' : 'Un mot'}</label>
      <input class="in" id="mot" maxlength="200" autocomplete="off" value="${esc(x.mot || '')}" placeholder="${{ anomalie: 'Ex. : carton éventré au sol', economie: 'Ex. : porte du quai réparée par l’équipe', tache: 'Ex. : ranger les palettes vides', malus: 'Ex. : palettes vides abandonnées' }[type]}">
      <div id="err"></div><button class="btn grand ${type === 'malus' ? 'rougebtn' : ''}" id="go">📷 Prendre la photo et envoyer</button><small class="mut centre">Tu verras la photo avant l’envoi : tu pourras la reprendre ou la choisir dans la galerie.</small></div>`;
    document.getElementById('ret').onclick = () => haccp();
    const lire = () => ({ ...x, mot: document.getElementById('mot').value, montant: document.getElementById('mt')?.value });
    A.querySelectorAll('[data-z]').forEach((b) => b.onclick = () => haccpFormulaire(type, { ...lire(), zone: b.dataset.z }));
    A.querySelectorAll('[data-v]').forEach((b) => b.onclick = () => haccpFormulaire(type, { ...lire(), valeur: b.dataset.v }));
    document.getElementById('go').onclick = async () => {
      const v = lire(), err = (t) => { bipAlerte(); document.getElementById('err').innerHTML = `<div class="alert bad">${esc(t)}</div>`; };
      if (zone && !v.zone) return err('Choisis l’endroit');
      if (type === 'malus' && !v.valeur) return err('Choisis la gravité');
      if (type === 'economie' && !(Number(String(v.montant).replace(',', '.')) > 0)) return err('Indique la dépense évitée en TND');
      if (!v.mot.trim()) return err('Écris un mot');
      if (type === 'malus' && !(await new Promise((ok) => confirmer('Donner ce malus ?', (v.valeur === 'tout' ? 'La totalité : le score du mois passe à 0.' : '−' + v.valeur + ' points au score d’équipe.') + ' Un mail part à l’équipe.', 'Oui, prendre la photo', 'Annuler', ok)))) return;
      const action = { anomalie: 'haccp_signaler', tache: 'haccp_signaler', economie: 'haccp_economie', malus: 'haccp_malus' }[type];
      const r = await photoH(action, { genre: type === 'tache' ? 'tache' : 'anomalie', zone: v.zone, note: v.mot, quoi: v.mot, mot: v.mot, montant: v.montant, valeur: v.valeur === 'tout' ? 'tout' : Number(v.valeur) });
      if (!r) return;
      fete({ anomalie: 'Anomalie signalée, merci !', tache: 'Chose à faire ajoutée', economie: 'Économie signalée, bravo !', malus: 'Malus enregistré' }[type],
        { anomalie: 'L’équipe est prévenue par mail', tache: 'L’équipe la voit dans « À faire »', economie: 'Elle fait monter le score d’équipe', malus: 'L’équipe est prévenue par mail' }[type]);
      accueilData = null; await chargerH(true); haccp();
    };
  }

  /** Fiche de nettoyage FOR-LOG-16 : celle du mois dès que tous les endroits sont en photo, puis celles des mois passés. */
  async function haccpFiche() {
    let h; try { h = await attendre('Chargement…', () => api('haccp_historique')); } catch (e) { return erreurEcran(e, haccp); }
    const c = H.campagne, f = ficheH(c), passees = (h.fiches || []).filter((x) => x.mois !== c.mois), reste = f.total - f.prises;
    A.innerHTML = enteteH('Fiche de nettoyage') + `<div class="scr">
      ${conseil('Rien à écrire : l’appli crée la fiche avec vos photos. Une photo remplacée avant la fin du mois met la fiche à jour. Le 1er du mois suivant, elle est figée.')}
      <div class="c"><div class="row"><b>${esc(c.libelle)}</b><span class="pill ${f.prete ? 'ok' : 'warn'}">${f.prete ? '✓ Prête' : 'En cours'}</span></div>
        <div class="bar"><span style="width:${Math.round(f.prises / f.total * 100)}%"></span></div><div class="mut">${f.prises} endroits propres en photo sur ${f.total}${f.prete ? '' : '. Encore ' + reste + ' photo' + (reste > 1 ? 's' : '') + ' et la fiche est prête.'}</div></div>
      ${f.prete ? '<button class="btn grand" id="ouvrir">📄 Ouvrir la fiche</button>' : '<button class="btn grand" id="suite">📷 Continuer les photos</button>'}
      <h3>Fiches des mois passés</h3>
      ${passees.length ? passees.map((x) => `<button class="c emp" data-f="${esc(x.mois)}"><div class="row"><b>${esc(x.libelle)}</b><span class="pill info">PDF</span></div></button>`).join('') : '<p class="mut centre">Aucune fiche pour le moment.</p>'}</div>`;
    document.getElementById('ret').onclick = () => haccp();
    if (f.prete) document.getElementById('ouvrir').onclick = () => pdfVers('haccp_pdf', { nettoyage: c.mois });
    else document.getElementById('suite').onclick = () => haccpGroupes();
    A.querySelectorAll('[data-f]').forEach((b) => b.onclick = () => pdfVers('haccp_pdf', { nettoyage: b.dataset.f }));
  }

  /** Journaux de bord clôturés (PDF), du plus récent au plus ancien. */
  async function haccpRapports() {
    let h; try { h = await attendre('Chargement…', () => api('haccp_historique')); } catch (e) { return erreurEcran(e, haccp); }
    A.innerHTML = enteteH('Historique des rapports') + `<div class="scr">${conseil('Le 1er de chaque mois, le journal de bord du dépôt du mois passé est clôturé et envoyé par mail. Touche un mois pour télécharger le PDF.')}
      ${h.rapports.length ? h.rapports.map((r) => `<button class="c emp" data-m="${esc(r.mois)}"><div class="row"><b>${esc(r.libelle)}</b><span class="pill info">PDF</span></div><small class="mut">Clôturé le ${jourMois(r.cloture_le)}${r.mode === 'essai' ? ' (essai)' : ''}</small></button>`).join('') : '<p class="mut centre">Aucun mois clôturé pour le moment.</p>'}</div>`;
    document.getElementById('ret').onclick = () => haccp();
    A.querySelectorAll('[data-m]').forEach((b) => b.onclick = () => pdfVers('haccp_pdf', { mois: b.dataset.m }));
  }

  /* ---------- Prestataires : lutte contre les nuisibles, contrôle des extincteurs ---------- */
  const PRESTA = { nuisibles: { titre: 'Lutte contre les nuisibles', ico: '🐀', mois: 2 }, extincteurs: { titre: 'Contrôle des extincteurs', ico: '🧯', mois: 6 } };
  const jourIso = (d) => { const p = (x) => String(x).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
  const plusMois = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setMonth(d.getMonth() + n); return jourIso(d); };
  const notePresta = (n) => n && n.t ? n.n + '/' + n.t : '–';

  /** Compteur du prochain passage (bouton de l'accueil, écran du prestataire) : J-X, ou « Retard de X j » en rouge. */
  function compteurPresta(e) {
    if (!e) return '<small class="mut">Passages, contrat, historique</small>';
    if (e.jours === null || e.jours === undefined) return '<small class="cpt bad">Aucun passage enregistré</small>';
    if (e.retard) return `<small class="cpt bad">Retard de ${-e.jours} j</small>`;
    return `<small class="cpt ${e.jours <= 7 ? 'warn' : 'ok'}">J-${e.jours}</small>`;
  }

  async function ecranPresta(t, recharger) {
    arreterCamera(); S = null; B = null; V = null;
    let d; try { d = await chargerH(recharger); } catch (e) { return erreurEcran(e, () => ecranPresta(t, true)); }
    const P = PRESTA[t], e = d.prestataires[t], c = e.contrat;
    A.innerHTML = enteteH('Passages et contrat', P.titre) + `<div class="scr">${d.essai ? '<div class="alert warn">MODE ESSAI : les mails sont marqués ESSAI.</div>' : ''}
      ${conseil('Le jour du passage, photographie la <b>fiche de passage</b> remplie et signée par le technicien, puis réponds à 5 questions. Tu n’as rien à recopier : les contrôles sont sur sa fiche.')}
      <div class="c"><div class="row"><b>Prochain passage</b><span class="pill ${e.retard ? 'bad' : e.jours !== null && e.jours <= 7 ? 'warn' : 'ok'}">${e.dernier ? (e.retard ? 'Retard de ' + (-e.jours) + ' j' : 'J-' + e.jours) : 'Aucun passage'}</span></div>
        <div class="mut">${e.dernier ? 'Dernier passage le ' + dateFrC(e.dernier) + (e.technicien ? ' (' + esc(e.technicien) + ')' : '') + ', note ' + notePresta(e.note) + ' · prochain le ' + dateFrC(e.echeance) : 'Enregistre le premier passage.'}</div></div>
      <button class="btn grand choix" id="pass"><span>${P.ico}</span>Enregistrer un passage<small>Photo de la fiche du prestataire</small></button>
      <div class="c"><h3>Contrat</h3>${c ? `<div><b>${esc(c.prestataire)}</b>${c.numero ? ' · n° ' + esc(c.numero) : ''}</div><div class="mut">${c.tacite ? 'Tacite reconduction depuis le ' + dateFrC(c.debut) : 'Du ' + dateFrC(c.debut) + ' au ' + dateFrC(c.fin)}${c.statut === 'expire' ? ' · <b class="rouge">EXPIRÉ</b>' : ''}</div>
        <div class="vignettes">${c.pages.map((id) => imgH(id, 'phh petit')).join('')}</div><small class="mut">🔒 Verrouillé. Seule l’administration peut le remplacer.</small>`
        : '<p class="mut">Aucun contrat enregistré.</p><button class="btn sec" id="ctr">➕ Ajouter le contrat</button>'}</div>
      <button class="btn sec" id="hist">📜 Historique et PDF</button></div>`;
    chargerImgsH();
    document.getElementById('ret').onclick = () => accueilVite(accueilData);
    document.getElementById('pass').onclick = () => formPassage(t, { date: jourIso(new Date()), pages: [], photos: [], criteres: {} });
    document.getElementById('hist').onclick = () => histoPresta(t);
    if (!c) document.getElementById('ctr').onclick = () => formContrat(t, { tacite: true, pages: [] });
  }

  /** Ajoute une photo (aperçu, réduite) à une liste du formulaire. */
  async function ajouterPhotoListe(liste) {
    const f = await photoApercu(); if (!f) return false;
    try { liste.push(await attendre('Préparation de la photo…', () => reduire(f, 1600, 0.7))); bipOk(); return true; } catch (e) { bipAlerte(); alert(e.message); return false; }
  }
  const vignettesForm = (l, k) => l.length ? `<div class="vignettes">${l.map((src, i) => `<div class="slot"><img class="phh petit" src="${src}" alt=""><button class="lien" data-del="${k}:${i}">🗑️ Retirer</button></div>`).join('')}</div>` : '';

  function formPassage(t, x) {
    const P = PRESTA[t], crit = H.prestataires.criteres, prochain = x.prochain || (x.date ? plusMois(x.date, P.mois) : '');
    A.innerHTML = enteteH('Nouveau passage', P.titre) + `<div class="scr">
      ${conseil('1. Date et nom du technicien. 2. Photo de chaque page de sa fiche. 3. Ta note. Tu peux ajouter des photos et un commentaire.')}
      <label class="mut" for="dt">Date du passage</label><input class="in" id="dt" type="date" max="${jourIso(new Date())}" value="${esc(x.date || '')}">
      <label class="mut" for="tech">Nom du technicien</label><input class="in" id="tech" maxlength="80" autocomplete="off" value="${esc(x.technicien || '')}" placeholder="Ex. : M. Ben Salah">
      <div class="c"><h3>Fiche de passage du prestataire</h3><p class="mut">Obligatoire. Une photo par page, bien lisible, avec la signature.</p>${vignettesForm(x.pages, 'pages')}
        <button class="btn" id="addP">📷 Ajouter une page de la fiche</button></div>
      ${t === 'nuisibles' ? `<div class="c"><h3>Constat du technicien</h3><div class="row"><span>Nuisibles constatés ?</span><span class="chips">${['oui', 'non'].map((v) => `<button class="chip ${x.constat === v ? 'on' : ''}" data-constat="${v}">${v === 'oui' ? 'Oui' : 'Non'}</button>`).join('')}</span></div><small class="mut">Regarde sa fiche : traces, captures ou insectes.</small></div>` : ''}
      <div class="c"><h3>Ta note du prestataire</h3>${crit.map((k) => `<div class="row"><span>${esc(k.q)}</span><span class="chips">${['oui', 'non'].map((v) => `<button class="chip ${x.criteres[k.id] === v ? 'on' : ''}" data-k="${k.id}" data-r="${v}">${v === 'oui' ? 'Oui' : 'Non'}</button>`).join('')}</span></div>`).join('')}</div>
      <label class="mut" for="pr">Prochain passage (modifiable)</label><input class="in" id="pr" type="date" value="${esc(prochain)}">
      <div class="c"><h3>Ajouts (facultatif)</h3>${vignettesForm(x.photos, 'photos')}<button class="btn sec" id="addX">📷 Ajouter une photo</button>
        <label class="mut" for="com">Commentaire</label><textarea class="in" id="com" maxlength="500" rows="3" placeholder="Ex. : arrivé avec 2 h de retard">${esc(x.note || '')}</textarea></div>
      <div id="err"></div><button class="btn grand" id="go">🔒 Enregistrer et verrouiller</button><small class="mut centre">Un mail part avec la fiche de passage en PDF. Après l’enregistrement, plus de modification possible.</small></div>`;
    chargerImgsH();
    const lire = () => ({ ...x, date: document.getElementById('dt').value, technicien: document.getElementById('tech').value, prochain: document.getElementById('pr').value, note: document.getElementById('com').value });
    document.getElementById('ret').onclick = () => confirmer('Abandonner ce passage ?', 'Les photos prises ne seront pas gardées.', 'Abandonner', 'Continuer', (oui) => { if (oui) ecranPresta(t); });
    document.getElementById('dt').onchange = () => { const v = lire(); v.prochain = v.date ? plusMois(v.date, P.mois) : ''; formPassage(t, v); };
    A.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => { const v = lire(); v.criteres = { ...v.criteres, [b.dataset.k]: b.dataset.r }; formPassage(t, v); });
    A.querySelectorAll('[data-constat]').forEach((b) => b.onclick = () => formPassage(t, { ...lire(), constat: b.dataset.constat }));
    A.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { const [k, i] = b.dataset.del.split(':'), v = lire(); v[k] = v[k].filter((_, j) => j !== Number(i)); formPassage(t, v); });
    document.getElementById('addP').onclick = async () => { const v = lire(); if (await ajouterPhotoListe(v.pages)) formPassage(t, v); };
    document.getElementById('addX').onclick = async () => { const v = lire(); if (await ajouterPhotoListe(v.photos)) formPassage(t, v); };
    document.getElementById('go').onclick = async () => {
      const v = lire(), err = (m) => { bipAlerte(); document.getElementById('err').innerHTML = `<div class="alert bad">${esc(m)}</div>`; };
      if (!v.date) return err('Indique la date du passage');
      if (!v.technicien.trim()) return err('Écris le nom du technicien');
      if (!v.pages.length) return err('Photographie la fiche de passage du prestataire');
      if (t === 'nuisibles' && !v.constat) return err('Réponds à la question : des nuisibles ont-ils été constatés ?');
      const manque = crit.find((k) => !v.criteres[k.id]); if (manque) return err('Réponds à la question : ' + manque.q);
      if (!(await new Promise((ok) => confirmer('Enregistrer ce passage ?', 'Il sera verrouillé : seule l’administration pourra le supprimer.', 'Enregistrer', 'Revoir', ok)))) return;
      try {
        const r = await attendre('Envoi du passage…', () => api('haccp_passage', { type: t, date: v.date, technicien: v.technicien, criteres: v.criteres, pages: v.pages, photos: v.photos, note: v.note, prochain: v.prochain, constat: v.constat }));
        H.prestataires = r.prestataires; accueilData = null;
        fete('Passage enregistré, merci !', 'Note ' + notePresta(r.passage.notePresta) + ' · mail envoyé avec la fiche PDF');
        ecranPresta(t);
      } catch (e) { err(e.message); }
    };
  }

  function formContrat(t, x) {
    const P = PRESTA[t];
    A.innerHTML = enteteH('Contrat', P.titre) + `<div class="scr">${conseil('Remplis la bande et photographie le contrat. Une fois enregistré, il est verrouillé.')}
      <label class="mut" for="pn">Prestataire</label><input class="in" id="pn" maxlength="100" autocomplete="off" value="${esc(x.prestataire || '')}">
      <label class="mut" for="nu">N° du contrat (facultatif)</label><input class="in" id="nu" maxlength="50" autocomplete="off" value="${esc(x.numero || '')}">
      <label class="mut" for="db">Date de début</label><input class="in" id="db" type="date" value="${esc(x.debut || '')}">
      <div class="chips"><button class="chip ${x.tacite ? 'on' : ''}" data-tac="1">Tacite reconduction</button><button class="chip ${x.tacite ? '' : 'on'}" data-tac="0">Durée fixe</button></div>
      ${x.tacite ? '' : `<label class="mut" for="fn">Date de fin</label><input class="in" id="fn" type="date" value="${esc(x.fin || '')}">`}
      <div class="c"><h3>Photo du contrat</h3>${vignettesForm(x.pages, 'pages')}<button class="btn sec" id="addP">📷 Ajouter une page</button></div>
      <div id="err"></div><button class="btn grand" id="go">🔒 Enregistrer et verrouiller</button></div>`;
    const lire = () => ({ ...x, prestataire: document.getElementById('pn').value, numero: document.getElementById('nu').value, debut: document.getElementById('db').value, fin: document.getElementById('fn')?.value || x.fin });
    document.getElementById('ret').onclick = () => ecranPresta(t);
    A.querySelectorAll('[data-tac]').forEach((b) => b.onclick = () => formContrat(t, { ...lire(), tacite: b.dataset.tac === '1' }));
    A.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => { const i = Number(b.dataset.del.split(':')[1]), v = lire(); v.pages = v.pages.filter((_, j) => j !== i); formContrat(t, v); });
    document.getElementById('addP').onclick = async () => { const v = lire(); if (await ajouterPhotoListe(v.pages)) formContrat(t, v); };
    document.getElementById('go').onclick = async () => {
      const v = lire(), err = (m) => { bipAlerte(); document.getElementById('err').innerHTML = `<div class="alert bad">${esc(m)}</div>`; };
      if (!v.prestataire.trim()) return err('Écris le nom du prestataire');
      if (!v.debut) return err('Indique la date de début');
      if (!v.tacite && !v.fin) return err('Indique la date de fin');
      if (!v.pages.length) return err('Photographie le contrat');
      try {
        const r = await attendre('Enregistrement…', () => api('haccp_contrat', { type: t, prestataire: v.prestataire, numero: v.numero, debut: v.debut, tacite: v.tacite, fin: v.fin, pages: v.pages }));
        H.prestataires = r.prestataires; fete('Contrat enregistré', 'Il est verrouillé'); ecranPresta(t);
      } catch (e) { err(e.message); }
    };
  }

  async function histoPresta(t) {
    let h; try { h = await attendre('Chargement…', () => api('haccp_historique', { type: t })); } catch (e) { return erreurEcran(e, () => ecranPresta(t)); }
    A.innerHTML = enteteH('Historique', PRESTA[t].titre) + `<div class="scr">${conseil('Touche un passage pour télécharger sa fiche (PDF). Le registre complet est en bas.')}
      ${h.passages.length ? h.passages.map((p) => `<button class="c emp" data-p="${esc(p.id)}"><div class="row"><b>${dateFrC(p.date)}</b><span class="pill info">Note ${notePresta(p.notePresta)}</span></div>
        <small class="mut">Technicien ${esc(p.technicien || '?')} · enregistré par ${esc(p.nom)} · 🔒${p.note ? '<br>« ' + esc(p.note) + ' »' : ''}</small></button>`).join('') : '<p class="mut centre">Aucun passage enregistré.</p>'}
      <button class="btn sec" id="reg">📄 Registre des passages (PDF)</button></div>`;
    document.getElementById('ret').onclick = () => ecranPresta(t);
    A.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => pdfVers('haccp_pdf', { passage: b.dataset.p }));
    document.getElementById('reg').onclick = () => pdfVers('haccp_registre_pdf', { type: t });
  }

  /** Historique des inventaires ou des réceptions (90 jours, lecture seule) avec le PDF de chacun. */
  async function histoStock(type, retour) {
    let h; try { h = await attendre('Chargement…', () => api('historique_stock', { type })); } catch (e) { return erreurEcran(e, retour); }
    const inv = type === 'inventaire';
    A.innerHTML = entete(inv ? 'Inventaire' : 'Réception', 'Historique (90 jours)', '<button id="ret">Retour</button>') + `<div class="scr">
      ${conseil(inv ? 'Les inventaires terminés. Touche une ligne pour télécharger le rapport (PDF).' : 'Les fiches de réception terminées. Touche une ligne pour télécharger la fiche (PDF).')}
      ${h.lignes.length ? h.lignes.map((l) => `<button class="c emp" data-id="${esc(l.id)}" ${l.pdf ? '' : 'disabled'}><div class="row"><b>${esc(l.titre)}</b><span class="pill ${inv ? (l.bureau ? 'info' : l.ecarts ? 'warn' : 'ok') : l.score === null ? 'info' : l.score >= 90 ? 'ok' : l.score >= 70 ? 'warn' : 'bad'}">${inv ? l.bureau ? 'terminé' : l.ecarts + ' écart' + (l.ecarts > 1 ? 's' : '') : l.score === null ? 'sans score' : String(l.score).replace('.', ',') + ' %'}</span></div>
        <small class="mut">${jourMois(l.date)} · ${esc(l.nom)}${l.signale ? ' · signalée à l’achat' : ''}${l.essai ? ' · essai' : ''}${l.bureau ? ' · rapport au bureau' : l.pdf ? '' : ' · pas de PDF'}</small></button>`).join('') : '<p class="mut centre">Rien sur les 90 derniers jours.</p>'}</div>`;
    document.getElementById('ret').onclick = retour;
    A.querySelectorAll('[data-id]').forEach((b) => b.onclick = () => pdfVers('doc_pdf', { type, id: b.dataset.id }));
  }

  /* ---------- Douchette Bluetooth (clavier) : prête pour plus tard ---------- */
  let tampon = '', tamponA = 0;
  document.addEventListener('keydown', (e) => {
    if ((!S && !B && !V && !LAC.scanActif() && !SS3.scanActif()) || ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return;
    const t = e.timeStamp; if (t - tamponA > 100) tampon = ''; tamponA = t;   // heure de frappe : un écran lent à se dessiner ne coupe pas un scan
    if (e.key === 'Enter') { if (tampon.length > 2) { e.preventDefault(); /* sinon Entrée appuie aussi sur le dernier bouton touché */ filtre.oublier(); LAC.scanActif() ? LAC.scan(tampon, true) : SS3.scanActif() ? SS3.scan(tampon, true) : V ? verifierCode(tampon, true) : B ? luBL(tampon) : lu(tampon); } tampon = ''; }
    else if (e.key.length === 1) tampon += e.key;
  });

  /* ---------- Notifications (OneSignal) et page Notifications (cloche) ----------
   * Bandeau « Activer » à chaque ouverture tant que ce n'est pas activé ; la cloche garde 3 mois de messages du bureau,
   * de nouvelles versions et des rappels de la personne, même sans notifications activées (choix de Fares, 20/12/2026). */
  const PUSH = { os: null, chargement: null, attente: false, msg: '' };
  const pushD = () => accueilData && accueilData.push;
  const nonLus = () => (pushD() && +pushD().nonLus) || 0;
  const cloche = () => `<button id="cloche" class="cl" aria-label="Notifications${nonLus() ? ' : ' + nonLus() + ' non lues' : ''}">🔔${nonLus() ? `<em class="dot">${nonLus() > 99 ? '99+' : nonLus()}</em>` : ''}</button>`;
  const estIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installee = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  function etatPush() {
    const p = pushD();
    if (!p || !p.app) return '';
    if (estIos() && !installee()) return 'ios';
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return estIos() ? 'ios-maj' : 'impossible';
    if (Notification.permission === 'denied') return 'refus';
    if (Notification.permission === 'granted' && p.id) return 'ok';
    return 'activer';
  }
  function bandeauPush() {
    const e = etatPush(), m = PUSH.msg ? `<p class="err">${esc(PUSH.msg)}</p>` : '';
    if (e === 'ios') return `<div class="ban" id="ban-push"><b>🔔 Recevoir les messages du bureau</b><p>Sur iPhone, il faut d'abord mettre l'appli sur l'écran d'accueil : touche ⬆︎ (Partager) en bas de Safari, choisis « Sur l'écran d'accueil », puis ouvre l'appli depuis la nouvelle icône. En attendant, tes messages restent ci-dessous.</p></div>`;
    if (e === 'ios-maj') return `<div class="ban" id="ban-push"><b>🔔 Messages du bureau</b><p>Ton iPhone est trop ancien pour recevoir les notifications (iOS 16.4 ou plus). Tes messages restent ci-dessous.</p></div>`;
    if (e === 'impossible') return `<div class="ban" id="ban-push"><b>🔔 Messages du bureau</b><p>Ce navigateur ne reçoit pas les notifications : ouvre l'appli avec Chrome. Tes messages restent ci-dessous.</p></div>`;
    if (e === 'refus') return `<div class="ban bad" id="ban-push"><b>🔕 Messages du bureau bloqués</b><p>Tu as refusé les notifications. Pour les réactiver : appui long sur l'icône de l'appli › Infos sur l'appli › Notifications › Autoriser, puis rouvre l'appli. En attendant, tes messages restent ci-dessous.</p></div>`;
    if (e === 'activer') return `<div class="ban" id="ban-push"><b>🔔 Activer les messages du bureau</b><p>Le bureau t'envoie ici les consignes et tes rappels (HACCP, inventaire).</p>${m}<button class="btn" id="push-act" ${PUSH.attente ? 'disabled' : ''}>${PUSH.attente ? 'Un instant…' : 'Activer'}</button></div>`;
    return '';
  }
  /** Programme OneSignal chargé une fois ; son service est dans push/onesignal/ pour ne pas gêner sw.js. */
  function chargerOneSignal() {
    if (PUSH.chargement) return PUSH.chargement;
    PUSH.chargement = new Promise((ok, ko) => {
      window.OneSignalDeferred = window.OneSignalDeferred || [];
      window.OneSignalDeferred.push(async (OS) => {
        try {
          const base = location.pathname.replace(/[^/]*$/, '');
          await OS.init({ appId: pushD().app, serviceWorkerPath: base.slice(1) + 'push/onesignal/OneSignalSDKWorker.js', serviceWorkerParam: { scope: base + 'push/onesignal/' } });
          PUSH.os = OS; ok(OS);
        } catch (e) { ko(e); }
      });
      const sc = document.createElement('script');
      sc.src = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js'; sc.defer = true;
      sc.onerror = () => { PUSH.chargement = null; ko(new Error('Notifications bloquées sur ce téléphone : vérifie le réseau, puis le « DNS privé » (Paramètres › Connexions) ou un bloqueur de pub. Tes messages restent ci-dessous.')); };
      document.head.append(sc);
    });
    return PUSH.chargement;
  }
  async function synchroPush(id) {
    id = id || '';
    if (id === (pushD().id || '')) return;
    await api('push', { id });
    pushD().id = id;
  }
  const abonnement = (OS) => OS.User.PushSubscription.optedIn && OS.User.PushSubscription.id ? OS.User.PushSubscription.id : '';
  function brancherPush() {
    const e = etatPush();
    if (!e) return;
    if (pushD().id && (e === 'refus' || e === 'activer')) synchroPush('').catch(() => { });
    if (e === 'ok' || (e === 'activer' && Notification.permission === 'granted')) {
      chargerOneSignal().then(async (OS) => { const id = abonnement(OS) || (await OS.User.PushSubscription.optIn(), abonnement(OS)); await synchroPush(id); if (etatPush() !== e) majBandeauPush(); }).catch(() => { });
    } else if (e === 'activer') chargerOneSignal().catch(() => { });
    const b = document.getElementById('push-act'); if (b) b.onclick = () => activerPush();
  }
  function majBandeauPush() {
    const ban = document.getElementById('ban-push'), html = bandeauPush();
    if (ban) { if (html) ban.outerHTML = html; else ban.remove(); }
    const b = document.getElementById('push-act'); if (b) b.onclick = () => activerPush();
  }
  async function activerPush() {
    PUSH.msg = '';
    try {
      const OS = PUSH.os || await chargerOneSignal();
      const accord = await OS.Notifications.requestPermission();
      PUSH.attente = true; majBandeauPush();
      if (accord === false || Notification.permission !== 'granted') { PUSH.attente = false; return majBandeauPush(); }
      let id = abonnement(OS);
      for (let i = 0; !id && i < 20; i++) { await new Promise((r) => setTimeout(r, 500)); id = abonnement(OS); }
      if (!id) throw new Error('Activation pas terminée : réessaie dans un moment');
      await synchroPush(id);
      PUSH.attente = false; majBandeauPush();
      const t = document.createElement('div'); t.className = 'toast'; t.textContent = '✓ Messages du bureau activés'; document.body.append(t); setTimeout(() => t.remove(), 2200);
    } catch (e) { PUSH.attente = false; PUSH.msg = e.message; majBandeauPush(); }
  }
  const TYPES_N = { bureau: ['Message du bureau', 'nb'], version: ['Nouvelle version', 'nv'], haccp: ['Rappel HACCP', 'nh'], inventaire: ['Rappel inventaire', 'ni'], qualite: ['Alerte qualité', 'ni'] };
  let filtreN = 'tout';
  const quandN = (iso) => { const d = new Date(iso); if (isNaN(d)) return ''; const h = heure(d); return d.toLocaleDateString('sv-SE') === new Date().toLocaleDateString('sv-SE') ? 'aujourd\'hui, ' + h : d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) + ', ' + h; };
  async function notifications() {
    arreterCamera(); S = null; B = null; V = null;
    let r;
    try { r = await attendre('Chargement…', () => api('notifs')); } catch (e) { return erreurEcran(e, () => notifications()); }
    if (pushD()) pushD().nonLus = 0;
    const dessiner = () => {
      const liste = r.notifs.filter((n) => filtreN === 'tout' || n.type === filtreN || (filtreN === 'rappel' && (n.type === 'haccp' || n.type === 'inventaire')));
      A.innerHTML = entete('Notifications', 'EJEM Stock', '<button id="ret">Accueil</button>') + `<div class="scr">${bandeauPush()}
        <div class="filtre">${[['tout', 'Tout'], ['bureau', 'Bureau'], ['version', 'Versions'], ['rappel', 'Rappels']].map(([k, t]) => `<button data-fn="${k}" class="${k === filtreN ? 'on' : ''}">${t}</button>`).join('')}</div>
        ${liste.map((n) => { const [lib, k] = TYPES_N[n.type] || TYPES_N.bureau, neuf = n.le > r.vu; return `<div class="c nf ${k}${neuf ? ' neuf' : ''}"><div class="row"><b class="t">${lib}${neuf ? ' <span class="pill bad">nouveau</span>' : ''}</b><span class="mut">${esc(quandN(n.le))}</span></div><div>${esc(n.texte)}</div></div>`; }).join('') || '<div class="c mut">Rien pour l\'instant.</div>'}
        <div class="mut centre">On garde les 3 derniers mois.</div></div>`;
      document.getElementById('ret').onclick = () => accueil();
      brancherPush();
      A.querySelectorAll('[data-fn]').forEach((b) => b.onclick = () => { filtreN = b.dataset.fn; dessiner(); });
      window.scrollTo(0, 0);
    };
    dessiner();
  }
  const ouvrirSiNotif = () => { if (location.hash === '#notifs' && jeton && accueilData && accueilData.site !== 'lac') { history.replaceState(null, '', location.pathname); notifications(); } };
  window.addEventListener('hashchange', ouvrirSiNotif);

  /* ---------- Bouton ou geste « retour » d'Android : comme le bouton Retour de l'écran, l'appli ne se ferme plus ---------- */
  const rangNav = () => (history.state && history.state.ejem) || 0;
  document.addEventListener('click', () => { if (rangNav() < 4) history.pushState({ ejem: rangNav() + 1 }, ''); }, true);
  window.addEventListener('popstate', () => {
    if (location.hash) return;
    const m = [...document.querySelectorAll('.modal')].pop();
    if (document.querySelector('.wait')) return;
    if (m) { const non = m.querySelector('[data-r="0"]'); if (non) non.click(); else m.remove(); return; }
    const b = jeton ? document.querySelector('.top > button:not(#cloche):not(#sortir)') : document.getElementById('ret');
    if (b) b.click(); else if (rangNav()) history.go(-rangNav());      // accueil ou connexion : le retour suivant quitte l'appli
  });

  const outils = { A, L, api, attendre, esc, nf, stock, vignette, confirmer, approuverEnvoi, activerSon, activite, bipOk, bipAlerte, fete, feteMascotte, demarrerCamera, arreterCamera, camera, memoriser };
  const SS3 = window.Lac({ ...outils, ss3: true, retour: () => ecranInventaire(true), menu: (frais) => accueil(frais) });
  const LAC = window.Lac({ ...outils,
    accueil: (recharger) => accueil(recharger), verificateur: () => ecranVerif(), quitter: () => { LAC.oublier(); jeton = null; stock.set('jeton', null); accueilData = null; pin = ''; err = ''; login(); } });
  const activer = () => { if (lireActivation(location.hash)) { history.replaceState(null, '', location.pathname); if (!jeton) login(); } };
  window.addEventListener('hashchange', activer); if (lireActivation(location.hash)) history.replaceState(null, '', location.pathname);

  if ('serviceWorker' in navigator) {
    if (navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', versionPrete);
    navigator.serviceWorker.register('sw.js').catch(() => { });
  }
  // Une notification touchée ouvre l'appli sur #notifs : on montre directement la page Notifications.
  if (jeton) accueilVite(accueilGarde()).then(ouvrirSiNotif); else login();
})();
