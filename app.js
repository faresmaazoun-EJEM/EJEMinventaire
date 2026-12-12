/* EJEM Inventaire – appli magasinier : connexion, choix de l'emplacement, scan des palettes, récap, 2e comptage. */
(() => {
  const L = window.Logique;
  const A = document.getElementById('app');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = (x, d = 0) => x == null || x === '' ? '–' : Number(x).toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: d });
  const heure = (d) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const stock = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { } }
  };
  const LONG_PIN = 8;

  let jeton = stock.get('jeton'), mail = stock.get('mail') || 'depot.ejem@gmail.com', pin = '', err = '';
  let accueilData = null;
  // Comptage en cours
  let S = null;        // { inv, codes(fn), cartons, produits, attendus:Set, ailleurs, comptes, comptes2, phase, liste2, histo, temps, sauveA, sale }
  let cam = null;      // { stream, video, timer, detecteur, zxing, torche }
  let filtre = L.filtreLecture();

  /* ---------- Serveur ---------- */
  async function api(action, q = {}) {
    if (!window.RELAY_URL) throw new Error('Serveur non configuré : prévenir l\'administrateur');
    const r = await fetch(window.RELAY_URL, { method: 'POST', body: JSON.stringify({ action, jeton, ...q }) });
    const j = await r.json();
    if (!j.ok) {
      if (j.erreur === 'SESSION') { jeton = null; stock.set('jeton', null); arreterCamera(); login(); throw new Error('Session expirée : reconnecte-toi'); }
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
  const bipAlerte = () => { ton(220, 0, 0.32, 0.7); ton(180, 0.36, 0.42, 0.7); flash('rouge'); navigator.vibrate?.([300, 120, 300]); };

  /* ---------- Déconnexion après 15 min sans activité ---------- */
  const INACTIF_MS = 15 * 60000;
  let derniereAct = Number(stock.get('act') || Date.now());
  function activite() { derniereAct = Date.now(); stock.set('act', String(derniereAct)); }
  ['pointerdown', 'keydown'].forEach((t) => document.addEventListener(t, activite, true));
  async function deconnexionAuto() {
    garderLocal(); try { await sauverServeur(true); } catch { }
    arreterCamera(); S = null; jeton = null; stock.set('jeton', null); accueilData = null; pin = '';
    err = 'Déconnecté après 15 minutes sans activité. Ton comptage est sauvegardé : reconnecte-toi pour le reprendre.';
    document.querySelectorAll('.modal').forEach((m) => m.remove());
    login();
  }
  setInterval(() => { if (jeton && Date.now() - derniereAct > INACTIF_MS) deconnexionAuto(); }, 30000);
  if (jeton && Date.now() - derniereAct > INACTIF_MS) { jeton = null; stock.set('jeton', null); }

  /* ---------- Miniatures des produits (chargées au premier scan, gardées en mémoire) ---------- */
  const photos = {}, photosEnCours = {};
  function photo(pid, suite) {
    if (pid in photos) return photos[pid];
    if (!photosEnCours[pid]) {
      photosEnCours[pid] = api('photo', { pid }).then((r) => { photos[pid] = r.img ? 'data:image/png;base64,' + r.img : ''; })
        .catch(() => { photos[pid] = ''; }).finally(() => { delete photosEnCours[pid]; suite && suite(); });
    }
    return null;
  }
  const vignette = (pid, suite) => { const p = photo(pid, suite); return p ? `<img class="vign" src="${p}" alt="">` : (p === '' ? '' : '<span class="vign vide"></span>'); };

  /* ---------- Connexion ---------- */
  function login() {
    A.innerHTML = `<div class="login"><img src="logo-ejem.jpg" alt="EJEM"><b class="titre">EJEM Inventaire</b>
      <label class="mut" for="mail">E-mail</label>
      <input class="in" id="mail" type="email" autocomplete="username" value="${esc(mail)}">
      <span class="mut">Code PIN : ton numéro de CIN (8 chiffres)</span>
      <div class="dots">${Array.from({ length: LONG_PIN }, (_, i) => `<span class="${i < pin.length ? 'f' : ''}"></span>`).join('')}</div>
      <div class="err">${esc(err)}</div>
      <div class="pad">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'OK'].map((k) => `<button data-k="${k}" class="${k === 'OK' ? 'go' : ''}" aria-label="${k === '⌫' ? 'Effacer' : k === 'OK' ? 'Entrer' : k}">${k}</button>`).join('')}</div>
      <span class="mut centre">Code oublié ou bloqué ? Demande à l'administrateur.</span></div>`;
    const m = document.getElementById('mail');
    m.oninput = () => { mail = m.value.trim().toLowerCase(); };
    A.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => touche(b.dataset.k));
  }
  async function touche(k) {
    activerSon(); err = '';
    if (k === '⌫') pin = pin.slice(0, -1);
    else if (k !== 'OK' && pin.length < LONG_PIN) pin += k;
    if (k === 'OK' || (k !== '⌫' && pin.length === LONG_PIN)) {
      if (!mail) err = 'Entre d\'abord ton e-mail';
      else if (pin.length < 4) err = 'Code PIN trop court';
      else {
        try {
          const d = await attendre('Connexion…', () => api('connexion', { email: mail, pin }));
          jeton = d.jeton; stock.set('jeton', jeton); stock.set('mail', mail); pin = ''; activite();
          accueilData = d; return accueil();
        } catch (e) { err = e.message; }
        pin = '';
      }
    }
    login();
  }

  /* ---------- Choix de l'emplacement ---------- */
  function entete(titre, sous, bouton) {
    return `<div class="top"><img src="logo-ejem.jpg" alt="EJEM"><div><b>${esc(titre)}</b><small>${esc(sous || '')}</small></div>${bouton || ''}</div>`;
  }
  async function accueil(recharger) {
    arreterCamera(); S = null;
    if (recharger || !accueilData) {
      try { accueilData = await attendre('Chargement…', () => api('accueil')); }
      catch (e) { A.innerHTML = entete('EJEM Inventaire', '') + `<div class="scr"><div class="alert bad">${esc(e.message)}</div><button class="btn" id="re">Réessayer</button></div>`; document.getElementById('re').onclick = () => accueil(true); return; }
    }
    const d = accueilData;
    A.innerHTML = entete('Bonjour ' + d.magasinier.nom.split(' ')[0], 'Choisis l\'emplacement à compter', '<button id="sortir">Quitter</button>') +
      `<div class="scr">${d.essai ? '<div class="alert warn">MODE ESSAI : rien ne sera envoyé dans Odoo.</div>' : ''}
      <button class="btn grand" id="scanEmp">📷 Scanner le code de l'emplacement</button>
      <p class="mut centre">ou touche l'emplacement :</p>
      ${d.emplacements.map((z) => {
        const ec = z.enCours, pris = ec && !ec.moi && !ec.pause, repris = ec && !ec.moi && ec.pause;
        return `<button class="c emp ${pris ? 'pris' : ''}" data-z="${z.id}" ${repris ? 'data-rep="1"' : ''} ${pris ? 'disabled' : ''}>
          <div class="row"><b class="code">${esc(z.code)}</b><span class="mut">${z.attendu != null ? nf(z.attendu) + ' palettes' : ''}</span></div>
          <div class="mut">${esc(z.nom)}</div>
          ${ec ? `<div class="pill ${pris ? 'bad' : 'warn'}">${pris ? 'En cours par ' + esc(ec.nom) : repris ? 'En pause : commencé par ' + esc(ec.nom) + ', ' + ec.palettes + ' palettes → continuer' : 'Ton comptage en cours : ' + ec.palettes + ' / ' + ec.attendu + ' → reprendre'}</div>`
          : `<div class="mut">${z.dernier ? 'Dernier inventaire : ' + z.dernier.split('-').reverse().join('/') : 'Jamais compté avec l\'appli'}</div>`}
        </button>`;
      }).join('')}
      <button class="lien" id="maj">Actualiser</button></div>`;
    A.querySelectorAll('[data-z]').forEach((b) => b.onclick = () => {
      if (!b.dataset.rep) return demarrer(b.dataset.z);
      const z = d.emplacements.find((e) => String(e.id) === b.dataset.z);
      confirmer('Continuer ce comptage ?', z.code + ' a été commencé par ' + z.enCours.nom + ' (' + z.enCours.palettes + ' palettes) et est en pause. Tu continues le même comptage, rien n\'est perdu.', 'Continuer', 'Annuler', (oui) => { if (oui) demarrer(b.dataset.z, true); });
    });
    document.getElementById('maj').onclick = () => accueil(true);
    document.getElementById('sortir').onclick = () => { if (confirm('Se déconnecter ?')) { jeton = null; stock.set('jeton', null); accueilData = null; login(); } };
    document.getElementById('scanEmp').onclick = scannerEmplacement;
  }

  function scannerEmplacement() {
    A.innerHTML = entete('Scanner l\'emplacement', 'Vise le code SS1, SS2 ou SS2BIS', '<button id="ret">Retour</button>') +
      `<div class="scr"><div class="cam"><video id="video" playsinline muted></video><div class="viseur"></div></div><div id="info" class="mut centre">Recherche du code…</div></div>`;
    document.getElementById('ret').onclick = () => accueil();
    demarrerCamera(document.getElementById('video'), (code) => {
      const c = L.norm(code).replace(/\s/g, '');
      const z = accueilData.emplacements.find((e) => e.code === c);
      if (z) { bipOk(); arreterCamera(); demarrer(z.id); }
      else { bipAlerte(); document.getElementById('info').textContent = 'Ce n\'est pas un code d\'emplacement : ' + code; }
    });
  }

  /* ---------- Démarrage / reprise ---------- */
  async function demarrer(empId, reprendre) {
    activerSon(); activite();
    let d;
    try { d = await attendre('Préparation du comptage…', () => api('demarrer', { emplacement: empId, reprendre: !!reprendre })); }
    catch (e) { alert(e.message); return accueil(true); }
    const local = JSON.parse(stock.get('inv_' + d.inventaire.id) || 'null');
    S = {
      inv: d.inventaire, codes: L.indexCodes(d.codes), cartons: d.cartons || {}, produits: d.produits || {},
      attendus: new Set(d.attendus || []), ailleurs: d.ailleurs || {},
      comptes: local ? local.comptes : d.inventaire.comptes || {}, comptes2: local ? local.comptes2 : d.inventaire.comptes2 || {},
      phase: local ? local.phase : (Object.keys(d.inventaire.comptes2 || {}).length ? 2 : 1),
      liste2: local ? local.liste2 : null, histo: local ? local.histo : [], temps: local ? local.temps : [],
      sauveA: null, sale: false, hl: !navigator.onLine, dernier: null, message: null
    };
    // Une reprise de 2e comptage sans la liste : on refait le récap pour la retrouver.
    if (S.phase === 2 && !S.liste2) return recap();
    garderLocal();
    if (S.phase === 2) ecran2(); else ecranComptage();
  }

  function garderLocal() {
    if (!S) return;
    stock.set('inv_' + S.inv.id, JSON.stringify({ comptes: S.comptes, comptes2: S.comptes2, phase: S.phase, liste2: S.liste2, histo: S.histo.slice(-50), temps: S.temps.slice(-200) }));
  }
  let envoiEnCours = false;
  async function sauverServeur(force) {
    if (!S || envoiEnCours || (!S.sale && !force)) return;
    envoiEnCours = true; const s = S;
    try {
      await api('sauver', { inventaire_id: s.inv.id, comptes: s.comptes, comptes2: s.comptes2 });
      s.sale = false; s.sauveA = Date.now(); s.hl = false;
    } catch (e) {
      s.hl = true;
      if (/terminé/.test(e.message)) { alert(e.message); accueil(true); }
      else if (/introuvable/.test(e.message)) { stock.set('inv_' + s.inv.id, null); alert('Ce comptage a été repris par un autre magasinier (pause de plus de 15 minutes).'); accueil(true); }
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
      return confirmer('Même code scanné il y a moins de 3 secondes.', 'Est-ce une AUTRE palette du même article ?', 'Oui, compter', 'Non, ignorer', (oui) => { if (oui) { filtre.oublier(); lu(code, false); } });
    }
    const pal = S.codes(code);
    if (!pal) {
      bipAlerte();
      if (S.cartons[code] || S.cartons[L.norm(code)]) return message('bad', 'Code d\'un CARTON, pas de la palette', 'Scanne l\'étiquette palette 10×10.');
      if (['SS1', 'SS2', 'SS2BIS'].includes(L.norm(code).replace(/\s/g, ''))) return message('warn', 'Code d\'emplacement', 'Tu comptes déjà ' + S.inv.emplacement.code + '.');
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
    const ici = S.attendus.has(pal.p);
    if (!ici && S.phase === 1) {
      bipAlerte();
      message('warn', 'Article pas attendu ici (compté quand même)', p.ref + (S.ailleurs[pal.p] ? ' · rangé à ' + S.ailleurs[pal.p] + ' dans Odoo' : ' · pas en stock dans Odoo'));
    } else { bipOk(); S.message = null; }
    S.dernier = { pid: pal.p, t, code, u: pal.u };
    rafraichir();
    if (S.histo.length % 10 === 0) sauverServeur();
  }

  function message(type, titre, texte) { if (!S) return; S.message = { type, titre, texte }; rafraichir(); }

  function confirmer(titre, texte, oui, non, suite) {
    const f = document.createElement('div'); f.className = 'modal';
    f.innerHTML = `<div class="boite"><b>${esc(titre)}</b><p>${esc(texte)}</p><div class="g2"><button class="btn sec" data-r="0">${esc(non)}</button><button class="btn" data-r="1">${esc(oui)}</button></div></div>`;
    document.body.append(f);
    f.querySelectorAll('[data-r]').forEach((b) => b.onclick = () => { f.remove(); suite(b.dataset.r === '1'); });
  }

  function annulerDernier() {
    const h = S.histo.pop(); if (!h) return;
    L.bouger(h.phase === 2 ? S.comptes2 : S.comptes, h.pid, h.u, -(h.s || 1));
    if (h.scan) S.temps.pop(); S.sale = true; filtre.oublier(); S.dernier = null;
    garderLocal(); S.message = { type: 'info', titre: 'Dernier scan annulé', texte: (S.produits[h.pid] || {}).ref || '' }; rafraichir();
  }

  /* ---------- Écran de comptage (1er passage, à l'aveugle) ---------- */
  function ecranComptage() {
    A.innerHTML = entete('Comptage ' + S.inv.emplacement.code, S.inv.mode === 'essai' ? 'MODE ESSAI' : 'Inventaire réel', '<button id="pause">Pause</button>') +
      `<div class="scr comptage">
        <div class="c compteur"><div class="row"><span class="big" id="nb"></span><span class="mut" id="att"></span></div>
          <div class="bar"><span id="barre"></span></div><div class="row mut"><span id="cad"></span><span id="voyant" class="voyant"></span></div></div>
        <div class="cam"><video id="video" playsinline muted></video><div class="viseur"></div><button id="torche" class="torche" hidden>🔦</button></div>
        <div id="msg"></div>
        <div id="der"></div>
        <div class="g2"><button class="btn sec" id="annuler">↶ Annuler le dernier scan</button><button class="btn sec" id="liste">Mon comptage</button></div>
        <button class="btn grand" id="fin">J'ai fini : voir le récap</button>
      </div>`;
    document.getElementById('pause').onclick = () => { garderLocal(); sauverServeur(true); accueil(true); };
    document.getElementById('annuler').onclick = annulerDernier;
    document.getElementById('liste').onclick = ecranListe;
    document.getElementById('fin').onclick = () => confirmer('Fin du comptage ?', 'Tu as compté ' + L.totalPalettes(S.comptes) + ' palettes sur ' + (S.inv.attendu || '?') + ' attendues.', 'Voir le récap', 'Continuer', (oui) => { if (oui) recap(); });
    demarrerCamera(document.getElementById('video'), lu);
    rafraichir();
  }

  function rafraichir() {
    if (!S) return;
    if (S.phase === 2) return rafraichir2();
    const nb = document.getElementById('nb'); if (!nb) return;
    const n = L.totalPalettes(S.comptes), att = S.inv.attendu || 0;
    nb.textContent = nf(n);
    document.getElementById('att').textContent = att ? '/ ' + nf(att) + ' palettes attendues' : 'palettes';
    const b = document.getElementById('barre'); b.style.width = att ? Math.min(100, n / att * 100) + '%' : '0'; b.className = n > att && att ? 'trop' : '';
    const c = L.cadence(S.temps, att - n, Date.now());
    document.getElementById('cad').textContent = c ? c.parMin + ' pal./min' + (c.fin ? ' · fin vers ' + heure(c.fin) : '') : '';
    afficherMessage(); afficherDernier(); voyant();
  }
  function afficherMessage() {
    const m = document.getElementById('msg'); if (!m) return;
    m.innerHTML = S.message ? `<div class="alert ${S.message.type}"><b>${esc(S.message.titre)}</b><br>${esc(S.message.texte)}</div>` : '';
  }
  function afficherDernier() {
    const d = document.getElementById('der'); if (!d) return;
    if (!S.dernier) { d.innerHTML = '<div class="c mut centre">Vise l\'étiquette de la palette. Le bip confirme.</div>'; return; }
    const p = S.produits[S.dernier.pid] || {}, c = (S.phase === 2 ? S.comptes2 : S.comptes)[S.dernier.pid] || { n: 0 };
    const scan = S.dernier.code ? `<div class="scanne">Scanné : <b>${esc(S.dernier.code)}</b> = ${nf(S.dernier.u)} unités</div>` : '';
    d.innerHTML = `<div class="c dernier"><div class="mut">Dernière palette · ${heure(S.dernier.t)}</div>
      <div class="art">${vignette(S.dernier.pid, afficherDernier)}<div><b class="ref">${esc(p.ref)}</b><div class="nom">${esc(p.nom)}</div></div></div>
      ${scan}<div class="total">Total de l'article : <b>${c.n} palette${c.n > 1 ? 's' : ''}</b> = <b>${nf(c.u || 0)} unités</b></div>
      <div class="row"><span>Corriger :</span><span class="pm"><button data-s="-1" aria-label="Retirer une palette">−</button><button data-s="1" aria-label="Ajouter une palette">+</button></span></div></div>`;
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
      <div class="tot">${L.totalPalettes(cible)} palettes${S.inv.attendu ? ' / ' + nf(S.inv.attendu) + ' attendues' : ''} · ${l.length} article${l.length > 1 ? 's' : ''} · ${nf(unites)} unités</div>
      ${l.map((x) => `<div class="ligne">${vignette(x.pid, ecranListeSiOuvert)}<div><b>${esc(x.ref)}</b><div class="mut">${esc(x.nom)}</div>
          <div class="mut">${x.n} pal. = ${nf(x.u || 0)} unités${x.m ? ' · <span class="corr">corrigé à la main</span>' : ''}</div></div>
        <div class="actions"><span class="pm"><button data-p="${x.pid}" data-s="-1" aria-label="Retirer une palette">−</button><b>${x.n}</b><button data-p="${x.pid}" data-s="1" aria-label="Ajouter une palette">+</button></span>
          <button class="suppr" data-del="${x.pid}" aria-label="Retirer l'article">🗑</button></div></div>`).join('') || '<p class="mut">Rien encore.</p>'}
      <button class="btn" id="fermer">Fermer</button></div>`;
    document.body.append(f);
    f.querySelector('#fermer').onclick = () => { f.remove(); rafraichir(); };
    f.querySelectorAll('[data-p]').forEach((b) => b.onclick = () => { corriger(Number(b.dataset.p), Number(b.dataset.s)); ecranListe(); });
    f.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => {
      const pid = Number(b.dataset.del), p = S.produits[pid] || {};
      confirmer('Retirer cet article ?', (p.ref || '') + ' : toutes ses palettes comptées seront retirées. Ce sera noté « corrigé à la main » dans le récap.', 'Retirer', 'Garder', (oui) => { if (oui) supprimer(pid); ecranListe(); });
    });
  }
  function ecranListeSiOuvert() { if (document.querySelector('.modal.mon')) ecranListe(); }

  /* ---------- Récap ---------- */
  async function recap() {
    arreterCamera();
    let r;
    try { r = (await attendre('Calcul du récap avec Odoo…', () => api('recap', { inventaire_id: S.inv.id, comptes: S.comptes, comptes2: S.comptes2 }))).recap; S.sale = false; S.sauveA = Date.now(); }
    catch (e) { alert('Récap impossible (' + e.message + '). Ton comptage est gardé sur le téléphone.'); return S.phase === 2 ? ecran2() : ecranComptage(); }
    const fait2 = S.phase === 2;
    const aRecompter = r.aRecompter || [];
    const bloc = (titre, l, cls, aide) => l.length ? `<div class="c"><h3 class="${cls}">${titre} (${l.length})</h3>${aide ? `<p class="mut">${aide}</p>` : ''}
      ${l.map((x) => `<div class="ligne"><div><b>${esc(x.ref)}</b><div class="mut">${esc(x.nom)}</div></div><div class="droite">${x.corrections ? 'gardé : ' + nf(x.comptePal) + ' pal.' : x.rangeA !== undefined ? (x.rangeA ? 'rangé à ' + esc(x.rangeA) : 'pas dans Odoo') : `Odoo ${nf(x.odooPal, 2)} · compté ${nf(x.comptePal, 2)}`}</div></div>`).join('')}</div>` : '';
    A.innerHTML = entete('Récap ' + S.inv.emplacement.code, fait2 ? 'Après 2e comptage' : '1er comptage', '<button id="ret">Retour</button>') +
      `<div class="scr">
        <div class="c"><div class="row"><span class="big">${nf(r.palettes)}</span><span class="mut">/ ${nf(r.attendu)} palettes attendues</span></div>
          <div class="g3"><div><b class="vert">${r.conformes}</b><div class="mut">conformes</div></div><div><b class="rouge">${r.ecarts.length}</b><div class="mut">écarts</div></div><div><b class="rouge">${r.manquants.length}</b><div class="mut">non scannés</div></div></div></div>
        ${bloc('Écarts', r.ecarts, 'rouge')}
        ${bloc('Attendus mais non scannés', r.manquants, 'rouge', 'Seront envoyés à 0. Va les chercher et scanne-les.')}
        ${bloc('Scannés ici mais rangés ailleurs', r.hors, 'orange')}
        ${bloc('Mouvements Odoo pendant le comptage', r.mouvements, 'sarcelle', 'Entrée ou sortie validée pendant ton comptage : à vérifier par le responsable.')}
        ${bloc('Corrigés à la main', r.corriges || [], 'warn', 'Tu as modifié ces articles avec − / + ou 🗑 : ce sera noté dans le PDF.')}
        ${!r.points ? '<div class="alert ok">Tout est conforme.</div>' : ''}
        ${aRecompter.length && !fait2 ? `<button class="btn grand" id="deux">Recompter les ${aRecompter.length} écart(s) (2e comptage)</button>
          <p class="mut centre">Le 2e comptage est obligatoire avant de terminer.</p>` : ''}
        ${aRecompter.length && fait2 ? `<button class="btn sec" id="deux">Refaire le 2e comptage</button>` : ''}
        ${!aRecompter.length || fait2 ? `<button class="btn grand" id="terminer">Terminer ${S.inv.mode === 'essai' ? '(essai)' : 'et envoyer dans Odoo'}</button>` : ''}
      </div>`;
    document.getElementById('ret').onclick = () => fait2 ? ecran2() : ecranComptage();
    const deux = document.getElementById('deux');
    if (deux) deux.onclick = () => {
      S.phase = 2; S.liste2 = aRecompter; S.comptes2 = {}; S.dernier = null; S.message = null; S.sale = true;
      S.produitsRecap = {}; r.ecarts.concat(r.manquants).forEach((x) => { S.produitsRecap[x.pid] = x; });
      garderLocal(); ecran2();
    };
    const t = document.getElementById('terminer');
    if (t) t.onclick = () => confirmer('Terminer l\'inventaire ?', S.inv.mode === 'essai' ? 'Mode essai : le PDF sera envoyé par mail, rien dans Odoo.' : 'Les quantités comptées vont dans Odoo (colonne « Compté »). Le stock ne change qu\'au clic « Appliquer » du responsable.', 'Terminer', 'Annuler', (oui) => { if (oui) terminer(); });
  }

  /* ---------- 2e comptage des écarts ---------- */
  function ecran2() {
    A.innerHTML = entete('2e comptage ' + S.inv.emplacement.code, 'Recompte seulement les articles de la liste', '<button id="ret">Récap</button>') +
      `<div class="scr comptage">
        <div class="cam"><video id="video" playsinline muted></video><div class="viseur"></div><button id="torche" class="torche" hidden>🔦</button></div>
        <div id="msg"></div><div id="der"></div>
        <div class="c"><h3>À recompter <span id="fait"></span></h3><div id="l2"></div></div>
        <div class="row mut"><span></span><span id="voyant" class="voyant"></span></div>
        <div class="g2"><button class="btn sec" id="annuler">↶ Annuler le dernier scan</button><button class="btn sec" id="liste">Mon comptage</button></div>
        <button class="btn grand" id="fin">Fin du 2e comptage : voir le récap</button>
      </div>`;
    document.getElementById('ret').onclick = recap;
    document.getElementById('fin').onclick = recap;
    document.getElementById('annuler').onclick = annulerDernier;
    document.getElementById('liste').onclick = ecranListe;
    demarrerCamera(document.getElementById('video'), lu);
    rafraichir2();
  }
  function rafraichir2() {
    const l2 = document.getElementById('l2'); if (!l2) return;
    const faits = S.liste2.filter((pid) => (S.comptes2[pid] || {}).n > 0).length;
    document.getElementById('fait').textContent = '(' + faits + ' / ' + S.liste2.length + ')';
    l2.innerHTML = S.liste2.map((pid) => {
      const p = S.produits[pid] || (S.produitsRecap || {})[pid] || { ref: '#' + pid }, n = (S.comptes2[pid] || {}).n || 0;
      return `<div class="ligne"><div><b>${esc(p.ref)}</b><div class="mut">${esc(p.nom)}</div></div><span class="pill ${n ? 'ok' : 'warn'}">${n ? n + ' pal.' : 'à faire'}</span></div>`;
    }).join('');
    afficherMessage(); afficherDernier(); voyant();
  }

  /* ---------- Fin ---------- */
  async function terminer() {
    let d;
    try { d = await attendre('Envoi du récap…', () => api('terminer', { inventaire_id: S.inv.id, comptes: S.comptes, comptes2: S.comptes2 })); }
    catch (e) { alert('Envoi impossible : ' + e.message + '. Rien n\'est perdu, réessaie quand le réseau revient.'); return recap(); }
    const i = d.inventaire, invId = S.inv.id;
    stock.set('inv_' + invId, null); S = null;
    const odoo = { envoye: '<div class="alert ok">Quantités comptées envoyées dans Odoo. Le responsable doit les vérifier puis cliquer « Appliquer ».</div>',
      erreur: `<div class="alert bad">L'envoi dans Odoo a échoué : ${esc(i.erreur)}. Préviens le responsable (le récap PDF est bien parti).</div>`,
      essai: '<div class="alert warn">Mode essai : rien n\'a été envoyé dans Odoo.</div>' }[i.odoo] || '';
    A.innerHTML = entete('Inventaire terminé', i.emplacement) +
      `<div class="scr"><div class="c centre"><div class="ok-rond">✓</div><b>${esc(i.emplacement)} terminé</b><div class="mut">${esc(i.nom)} · ${esc(i.duree)}</div>
        <div class="big">${nf(i.palettes)} <span class="mut">/ ${nf(i.attendu)} palettes</span></div><div class="mut">${i.points ?? 0} point(s) à voir</div></div>
        ${odoo}<p class="mut centre">Le récap PDF a été envoyé par mail au dépôt et aux emballages.</p>
        <button class="btn sec grand" id="pdf">Télécharger le PDF</button>
        <button class="btn grand" id="autre">Compter un autre emplacement</button></div>`;
    document.getElementById('autre').onclick = () => accueil(true);
    document.getElementById('pdf').onclick = async () => {
      try {
        const p = await attendre('PDF…', () => api('pdf', { inventaire_id: invId }));
        const b = atob(p.base64), a = new Uint8Array(b.length);
        for (let k = 0; k < b.length; k++) a[k] = b.charCodeAt(k);
        const l = document.createElement('a'); l.href = URL.createObjectURL(new Blob([a], { type: 'application/pdf' })); l.download = p.nom; l.click();
      } catch (e) { alert(e.message); }
    };
  }

  /* ---------- Caméra ---------- */
  async function demarrerCamera(video, surCode) {
    arreterCamera();
    filtre = L.filtreLecture();
    const c = cam = { video, surCode, timer: null, stream: null };
    try {
      c.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, focusMode: { ideal: 'continuous' } } });
    } catch (e) {
      if (cam === c) message('bad', 'Caméra indisponible', /iPhone|iPad/.test(navigator.userAgent) ? 'iPhone : Réglages › Safari › Caméra › Autoriser, puis recharge la page.' : 'Autorise la caméra pour ce site (cadenas à côté de l\'adresse), puis recharge la page.');
      return;
    }
    if (cam !== c) { c.stream.getTracks().forEach((t) => t.stop()); return; }
    video.srcObject = c.stream; await video.play().catch(() => { });
    try { navigator.wakeLock?.request('screen').then((w) => { c.wake = w; }).catch(() => { }); } catch { }
    const piste = c.stream.getVideoTracks()[0], cap = piste.getCapabilities?.() || {};
    const bt = document.getElementById('torche');
    // Zoom x2 quand le téléphone le permet : les barres fines deviennent lisibles à 25-30 cm.
    if (cap.zoom && cap.zoom.max >= 2) piste.applyConstraints({ advanced: [{ zoom: Math.min(2, cap.zoom.max) }] }).catch(() => { });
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
        try { if (video.readyState >= 2) { const r = await detecteur.detect(video); r.forEach((x) => x.rawValue && c.surCode(x.rawValue)); } } catch { }
        c.timer = setTimeout(boucle, 120);
      };
      boucle();
    } else if (window.ZXing) {
      // iPhone (Safari) et autres : pas de lecteur intégré. On lit nous-mêmes l'image : zone du viseur, agrandie,
      // décodée par ZXing (Code 128 en priorité), environ 6 fois par seconde.
      const Z = window.ZXing, indices = new Map();
      indices.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.CODE_39, Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.QR_CODE, Z.BarcodeFormat.DATA_MATRIX]);
      indices.set(Z.DecodeHintType.TRY_HARDER, true);
      const lecteur = new Z.MultiFormatReader(); lecteur.setHints(indices);
      const toile = document.createElement('canvas'), ctx = toile.getContext('2d', { willReadFrequently: true });
      let tour = 0;
      const boucle = () => {
        if (cam !== c) return;
        try {
          const w = video.videoWidth, h = video.videoHeight;
          if (w && h) {
            // une fois sur deux : bande centrale (comme le viseur) ; sinon image entière
            const bande = tour++ % 2 === 0;
            const sx = bande ? Math.round(w * 0.05) : 0, sw = bande ? Math.round(w * 0.9) : w;
            const sy = bande ? Math.round(h * 0.25) : 0, sh = bande ? Math.round(h * 0.5) : h;
            const echelle = Math.min(1, 1920 / sw);
            toile.width = Math.round(sw * echelle); toile.height = Math.round(sh * echelle);
            ctx.drawImage(video, sx, sy, sw, sh, 0, 0, toile.width, toile.height);
            const src = new Z.HTMLCanvasElementLuminanceSource(toile);
            const res = lecteur.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(src)));
            if (res && res.getText()) c.surCode(res.getText());
          }
        } catch (e) { /* pas de code dans cette image */ }
        c.timer = setTimeout(boucle, 150);
      };
      boucle();
    } else message('bad', 'Lecture des codes impossible', 'Mets le navigateur à jour.');
  }
  function arreterCamera() {
    const c = cam; cam = null; if (!c) return;
    clearTimeout(c.timer);
    c.stream?.getTracks().forEach((t) => t.stop());
    try { c.wake?.release(); } catch { }
  }

  /* ---------- Douchette Bluetooth (clavier) : prête pour plus tard ---------- */
  let tampon = '', tamponA = 0;
  document.addEventListener('keydown', (e) => {
    if (!S || e.target.tagName === 'INPUT') return;
    const t = Date.now(); if (t - tamponA > 100) tampon = ''; tamponA = t;
    if (e.key === 'Enter') { if (tampon.length > 2) { filtre.oublier(); lu(tampon); } tampon = ''; }
    else if (e.key.length === 1) tampon += e.key;
  });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
  if (jeton) accueil(true); else login();
})();
