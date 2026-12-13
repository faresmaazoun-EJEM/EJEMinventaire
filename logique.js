/* EJEM Inventaire – règles du téléphone (sans écran), testées à part avec node. */
(function (racine) {
  const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toUpperCase();

  /** Index des codes : exact d'abord, puis sans casse ni espaces en trop (si ce n'est pas ambigu). */
  function indexCodes(codes) {
    const souple = {}, doublons = {};
    Object.keys(codes || {}).forEach((k) => {
      const n = norm(k);
      if (souple[n] && souple[n].p !== codes[k].p) doublons[n] = true;
      souple[n] = codes[k];
    });
    Object.keys(doublons).forEach((n) => delete souple[n]);
    return (texte) => (codes || {})[texte] || souple[norm(texte)] || null;
  }

  /**
   * Anti double-lecture caméra : un code n'est relu qu'après avoir quitté l'image (absence >= absentMs).
   * Renvoie 'nouveau' (à compter), 'present' (même palette encore visible : ignorer) ou 'rapide'
   * (même code revenu moins de rapideMs après le dernier comptage : demander confirmation).
   */
  function filtreLecture(opts) {
    const absentMs = (opts && opts.absentMs) || 1000, rapideMs = (opts && opts.rapideMs) || 3000;
    let vu = null, vuA = 0, compte = null, compteA = 0;
    return {
      lire(code, t) {
        const encore = code === vu && t - vuA < absentMs;
        vu = code; vuA = t;
        if (encore) return 'present';
        if (code === compte && t - compteA < rapideMs) return 'rapide';
        return 'nouveau';
      },
      compte(code, t) { compte = code; compteA = t; },
      oublier() { compte = null; }
    };
  }

  /** Ajoute (+1) ou retire (-1) une palette d'un article. */
  function bouger(comptes, pid, u, sens) {
    const c = comptes[pid] || { u: 0, n: 0 };
    const n = Math.max(0, c.n + sens), uu = Math.max(0, Math.round((c.u + sens * u) * 1000) / 1000);
    // m = nombre de corrections à la main : gardé même si l'article retombe à 0 (traçabilité dans le récap).
    if (!n && !c.m) delete comptes[pid]; else comptes[pid] = c.m ? { u: n ? uu : 0, n, m: c.m } : { u: n ? uu : 0, n };
    return comptes;
  }

  function totalPalettes(comptes) { return Object.keys(comptes || {}).reduce((s, k) => s + (comptes[k].n || 0), 0); }

  /** Palettes par minute sur les 10 dernières minutes et heure de fin estimée. */
  function cadence(horodatages, reste, maintenant) {
    const recents = (horodatages || []).filter((t) => maintenant - t <= 600000);
    if (recents.length < 5) return null;
    const minutes = Math.max(1, (maintenant - recents[0]) / 60000);
    const parMin = recents.length / minutes;
    return { parMin: Math.round(parMin * 10) / 10, fin: reste > 0 ? new Date(maintenant + reste / parMin * 60000) : null };
  }

  /** Colisage d'une réception : même calcul que colisage_ du relais (Metier.gs). */
  function colisage(qte, pcb, upp) {
    qte = Number(qte) || 0; pcb = Number(pcb) || 0; upp = Number(upp) || 0;
    const r = { qte, pcb, upp, cartons: null, hors: 0, palettes: null, vrac: null, alertes: [] };
    if (pcb > 0) {
      r.cartons = Math.floor(qte / pcb); r.hors = qte - r.cartons * pcb;
      if (r.hors) r.alertes.push('Quantité non multiple du PCB (' + pcb + ') : vérifier le PCB dans Odoo ou la quantité');
    } else r.alertes.push('PCB (unités par carton) manquant dans Odoo');
    if (upp > 0) {
      if (pcb > 0) {
        const cpp = Math.floor(upp / pcb);
        if (upp % pcb) r.alertes.push('Unités par palette (' + upp + ') non multiple du PCB (' + pcb + ') : à vérifier dans Odoo');
        if (cpp > 0) { r.palettes = Math.floor(r.cartons / cpp); r.vrac = r.cartons - r.palettes * cpp; }
      } else r.palettes = Math.floor(qte / upp);
    } else r.alertes.push('Unités par palette manquant dans Odoo');
    return r;
  }
  function texteColisage(c) {
    const s = [];
    if (c.cartons !== null) s.push(c.cartons + ' carton' + (c.cartons > 1 ? 's' : '') + (c.hors ? ' + ' + c.hors + ' unité(s) hors carton' : ''));
    if (c.palettes !== null) s.push(c.palettes + ' palette' + (c.palettes > 1 ? 's' : '') + (c.vrac !== null ? ' + ' + c.vrac + ' carton(s) en vrac' : ''));
    return s.join(' · ');
  }

  const api = { norm, indexCodes, filtreLecture, bouger, totalPalettes, cadence, colisage, texteColisage };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else racine.Logique = api;
})(this);
